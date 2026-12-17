import seed from "./seed.json" with { type: "json" };
import { APIError, clone, now, uid, unique } from "./core.js";
import { filterTeachingStore, prepareTeachingWrite, authorizeTeachingRemove } from './teaching-policy.js';
const LEASE_SECONDS = 30;
export function mergeAiState(base, incoming) {
  if (!base || typeof base !== "object") return clone(incoming);
  if (!incoming || typeof incoming !== "object") return clone(base);
  const nowSec = Date.now() / 1000,
    byKey = new Map();
  for (const q of [...(base.cooldowns || []), ...(incoming.cooldowns || [])]) {
    if (!q?.value || q.value.retry_at <= nowSec) continue;
    const k = q.project + "|" + q.model,
      prev = byKey.get(k);
    if (!prev || q.value.retry_at > prev.value.retry_at)
      byKey.set(k, clone(q));
  }
  const newer = (a, b, field) => {
    const ta = a?.[field] || "",
      tb = b?.[field] || "";
    return tb >= ta ? clone(b || a || {}) : clone(a || {});
  };
  const keyChecks = { ...(base.key_checks || {}) };
  for (const [k, v] of Object.entries(incoming.key_checks || {})) {
    const prev = keyChecks[k];
    if (!prev || (v?.checked_at || "") >= (prev?.checked_at || ""))
      keyChecks[k] = clone(v);
  }
  const usageMap = new Map();
  for (const u of [...(base.daily_usage || []), ...(incoming.daily_usage || [])]) {
    if (!u?.at) continue;
    usageMap.set(u.at + "|" + u.key_id + "|" + u.model + "|" + (u.task || ""), u);
  }
  const usage = [...usageMap.values()]
    .sort((a, b) => (b.at || "").localeCompare(a.at || ""))
    .slice(0, 60);
  const latestDay = usage[0]?.day || "";
  const leaseMap = new Map();
  for (const l of [...(base.active_leases || []), ...(incoming.active_leases || [])]) {
    if (!l?.lease_id || !l?.key_id || (l.expires_at || 0) <= nowSec) continue;
    leaseMap.set(l.lease_id, clone(l));
  }
  const liveA = base.live_job || null;
  const liveB = incoming.live_job || null;
  const live_job =
    liveB && (!liveA || (liveB.updated_at || "") >= (liveA.updated_at || ""))
      ? clone(liveB)
      : liveA
        ? clone(liveA)
        : null;
  return {
    cooldowns: [...byKey.values()],
    invalid: unique([...(base.invalid || []), ...(incoming.invalid || [])]),
    active_leases: [...leaseMap.values()].slice(0, 50),
    ...(live_job ? { live_job } : {}),
    last: newer(base.last, incoming.last, "at"),
    event: newer(base.event, incoming.event, "at"),
    connection: newer(base.connection, incoming.connection, "checked_at"),
    key_checks: keyChecks,
    daily_usage: latestDay ? usage.filter((u) => u.day === latestDay) : usage,
  };
}
// A request snapshot keeps the domain functions synchronous. Only changed rows
// commit, in one guarded D1 transaction. Readers never acquire the writer lease.
export class Store {
  constructor(env) {
    this.env = env;
    this.settings = new Map();
    this.items = new Map();
    this.log = [];
    this.dirty = new Map();
    this.settingWrites = new Map();
    this.newEvents = [];
    this.extra = [];
    this.owner = null;
    this.queries = 0;
  }
  async query(sql, args = []) {
    this.queries++;
    return (
      await this.env.DB.prepare(sql)
        .bind(...args)
        .all()
    ).results;
  }
  async batch(sqls) {
    this.queries++;
    return this.env.DB.batch(
      sqls.map(([sql, args = []]) => this.env.DB.prepare(sql).bind(...args)),
    );
  }
  async acquire() {
    if (this.owner) return;
    const candidate = crypto.randomUUID();
    for (let i = 0; i < 12; i++) {
      const rows = await this.query(
        "UPDATE pc_locks SET token=?,expires_at=? WHERE id=1 AND expires_at<? RETURNING token",
        [candidate, Date.now() / 1000 + LEASE_SECONDS, Date.now() / 1000],
      );
      if (rows.length) {
        this.owner = candidate;
        return;
      }
      const jitter = Math.floor(Math.random() * 45);
      await new Promise((r) => setTimeout(r, 80 + 45 * i + jitter));
    }
    throw new APIError(
      "Một thao tác khác đang cập nhật dữ liệu. Hãy thử lại sau.",
      409,
    );
  }
  async load(write = false, options = {}) {
    if (this.env.TEACHING_SCOPE || this.env.TEACHING_SCOPES) {
      options = { ...options, light: false };
      if (Array.isArray(options.kinds)) {
        const ks = new Set(options.kinds);
        if (ks.has("submission")) {
          ks.add("student");
          if (write) ks.add("assignment");
        }
        if (write && ks.has("assignment")) ks.add("student");
        options.kinds = [...ks];
      } else if (options.entityId && options.entityId[0] === "submission") {
        options.includeStudents = true;
      }
    }
    if (write) await this.acquire();
    const stmts = [["SELECT key,value FROM pc_settings"]];
    let entityIdx = -1,
      eventIdx = -1;
    if (Array.isArray(options.kinds)) {
      if (options.kinds.length) {
        entityIdx = stmts.length;
        stmts.push([
          "SELECT kind,id,data FROM pc_entities WHERE kind IN (" +
            options.kinds.map(() => "?").join(",") +
            ") ORDER BY created_at DESC,id",
          options.kinds,
        ]);
      }
    } else if (options.studentScope) {
      const { studentId, extraKinds = [] } = options.studentScope;
      const extraSql = extraKinds.length
        ? " OR kind IN (" + extraKinds.map(() => "?").join(",") + ")"
        : "";
      entityIdx = stmts.length;
      stmts.push([
        "SELECT kind,id,data FROM pc_entities WHERE (kind IN ('student','manual_profile') AND id=?) OR (kind='submission' AND json_extract(data,'$.student_id')=?)" +
          extraSql +
          " ORDER BY created_at DESC,id",
        [studentId, studentId, ...extraKinds],
      ]);
    } else if (options.entityId) {
      entityIdx = stmts.length;
      stmts.push([
        options.includeStudents
          ? "SELECT kind,id,data FROM pc_entities WHERE (kind=? AND id=?) OR kind='student'"
          : "SELECT kind,id,data FROM pc_entities WHERE kind=? AND id=?",
        options.entityId,
      ]);
    } else {
      const where = options.light
        ? "WHERE kind IN ('student','rater')"
        : options.authoring
          ? ""
          : "WHERE kind!='authoring_run'";
      entityIdx = stmts.length;
      stmts.push([
        "SELECT kind,id,data FROM pc_entities " +
          where +
          " ORDER BY created_at DESC,id",
      ]);
    }
    const wantEvents =
      options.events !== undefined
        ? options.events
        : !options.light;
    if (wantEvents) {
      eventIdx = stmts.length;
      if (wantEvents === "full" || options.history) {
        stmts.push(["SELECT data FROM pc_events ORDER BY rowid"]);
      } else if (typeof wantEvents === "object") {
        const conds = [],
          args = [];
        if (wantEvents.subject) {
          conds.push("subject=?");
          args.push(wantEvents.subject);
        }
        if (wantEvents.kind) {
          conds.push("kind=?");
          args.push(wantEvents.kind);
        }
        const cols = wantEvents.full
          ? "data"
          : "json_remove(data,'$.payload.request','$.payload.response','$.payload.profile_before','$.payload.profile_after') AS data";
        stmts.push([
          "SELECT " +
            cols +
            " FROM pc_events" +
            (conds.length ? " WHERE " + conds.join(" AND ") : "") +
            " ORDER BY rowid",
          args,
        ]);
      } else {
        stmts.push([
          "SELECT json_remove(data,'$.payload.request','$.payload.response','$.payload.profile_before','$.payload.profile_after') AS data FROM pc_events ORDER BY rowid",
        ]);
      }
    }
    const rows = await this.batch(stmts);
    const settingsRows = rows[0].results,
      entityRows = entityIdx >= 0 ? rows[entityIdx].results : [],
      eventRows = eventIdx >= 0 ? rows[eventIdx].results : [];
    this.settings = new Map(
      settingsRows.map((r) => [r.key, JSON.parse(r.value)]),
    );
    this.kindCache = new Map();
    this.items = new Map(
      entityRows.map((r) => [r.kind + "|" + r.id, JSON.parse(r.data)]),
    );
    this.log = eventRows.map((r) => JSON.parse(r.data));
    filterTeachingStore(this);
    this.eventIndex = null;
    if (!write && options.trackOriginals !== false) {
      this.originalItems = new Map(
        entityRows.map((r) => [r.kind + "|" + r.id, r.data]),
      );
      this.originalSettings = new Map(
        settingsRows.map((r) => [r.key, r.value]),
      );
    } else {
      this.originalItems = new Map();
      this.originalSettings = new Map();
    }
    return this;
  }
  async initialize() {
    if (this.settings.get("cloud_initialized")) return;
    const acquired = !this.owner;
    try {
      if (acquired) {
        await this.acquire();
        await this.load(false, { kinds: ["skill", "assignment"], events: false });
        if (this.settings.get("cloud_initialized")) return;
      }
      const [row] = await this.query(
        "SELECT (SELECT COUNT(*) FROM students)+(SELECT COUNT(*) FROM submissions) AS n",
      );
      if (row.n)
        throw new APIError(
          "Cần chuyển dữ liệu Cloudflare hiện có trước khi mở bản đầy đủ.",
          503,
        );
      for (const [k, v] of Object.entries(seed.settings))
        if (!this.settings.has(k)) this.set(k, v);
      this.set("research_salt", crypto.randomUUID());
      for (const kind of ["skill", "assignment"])
        for (const item of seed[kind])
          if (!this.peek(kind, item.id)) this.put(kind, item);
      this.set("cloud_initialized", true);
      this.set("cloud_mvp_imported", true);
      await this.commit();
    } finally {
      if (acquired) await this.release();
    }
  }
  get(key, fallback = null) {
    const v = this.settings.has(key) ? this.settings.get(key) : fallback;
    return clone(v);
  }
  set(key, value) {
    const copy = clone(value);
    this.settings.set(key, copy);
    this.settingWrites.set(key, copy);
  }
  view(kind) {
    this.kindCache ??= new Map();
    if (!this.kindCache.has(kind)) {
      const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
      const list = [];
      const prefix = kind + "|";
      for (const [k, v] of this.items) {
        if (k.startsWith(prefix)) list.push(v);
      }
      list.sort(
        (a, b) =>
          compare(b.created_at || "", a.created_at || "") ||
          compare(a.id, b.id),
      );
      this.kindCache.set(kind, list);
    }
    return this.kindCache.get(kind);
  }
  peek(kind, id) {
    return this.items.get(kind + "|" + id) || null;
  }
  entities(kind) {
    return clone(this.view(kind));
  }
  entity(kind, id) {
    return clone(this.items.get(kind + "|" + id) || null);
  }
  put(kind, value) {
    prepareTeachingWrite(this,kind,value);
    const copy = clone(value);
    this.items.set(kind + "|" + copy.id, copy);
    this.dirty.set(kind + "|" + copy.id, { kind, value: copy });
    this.kindCache?.delete(kind);
  }
  remove(kind, id) {
    authorizeTeachingRemove(this,kind,id);
    const k = kind + "|" + id;
    this.items.delete(k);
    this.dirty.delete(k);
    this.kindCache?.delete(kind);
    this.extra.push(["DELETE FROM pc_entities WHERE kind=? AND id=?", [kind, id]]);
  }
  eventsView(subject = null, kind = null) {
    if (subject !== null) {
      if (!this.eventIndex) {
        this.eventIndex = new Map();
        for (const e of this.log) {
          let arr = this.eventIndex.get(e.subject);
          if (!arr) {
            arr = [];
            this.eventIndex.set(e.subject, arr);
          }
          arr.push(e);
        }
      }
      const list = this.eventIndex.get(subject) || [];
      return kind === null ? list : list.filter((e) => e.type === kind);
    }
    return kind === null ? this.log : this.log.filter((e) => e.type === kind);
  }
  events(subject = null, kind = null) {
    return clone(this.eventsView(subject, kind));
  }
  event(type, actor, subject, payload) {
    const e = {
      id: uid("E"),
      type,
      actor,
      subject,
      payload: clone(payload),
      created_at: now(),
    };
    this.log.push(e);
    this.newEvents.push(e);
    if (this.eventIndex) {
      let arr = this.eventIndex.get(e.subject);
      if (!arr) {
        arr = [];
        this.eventIndex.set(e.subject, arr);
      }
      arr.push(e);
    }
    return e;
  }
  invalidateSessions(studentId) {
    this.extra.push([
      "DELETE FROM pc_sessions WHERE json_extract(data,'$.user.id')=?",
      [studentId],
    ]);
  }
  async commit() {
    if (
      !this.dirty.size &&
      !this.settingWrites.size &&
      !this.newEvents.length &&
      !this.extra.length
    )
      return;
    if (
      !this.owner &&
      this.appendOnly &&
      !this.settingWrites.size &&
      [...this.dirty.keys()].every((k) => !this.originalItems.has(k))
    ) {
      const writes = [];
      for (const { kind, value: v } of this.dirty.values())
        writes.push([
          "INSERT INTO pc_entities VALUES(?,?,?,?)",
          [kind, v.id, JSON.stringify(v), v.created_at || now()],
        ]);
      for (const e of this.newEvents)
        writes.push([
          "INSERT INTO pc_events VALUES(?,?,?,?,?,?)",
          [e.id, e.type, e.actor, e.subject, JSON.stringify(e), e.created_at],
        ]);
      writes.push(...this.extra);
      try {
        await this.batch(writes);
      } catch (err) {
        if (/UNIQUE constraint failed/i.test(String(err?.message || ""))) {
          throw new APIError("Yêu cầu trùng lặp đang được xử lý; vui lòng tải lại.", 409);
        }
        throw err;
      }
      for (const [key, { value }] of this.dirty)
        this.originalItems.set(key, JSON.stringify(value));
      this.dirty.clear();
      this.newEvents = [];
      this.extra = [];
      this.appendOnly = false;
      return;
    }
    if (!this.owner) {
      await this.acquire();
      const checkStmts = [];
      const dirtyKeys = [...this.dirty.keys()];
      const settingKeys = [...this.settingWrites.keys()];
      if (settingKeys.length) {
        checkStmts.push([
          "SELECT key,value FROM pc_settings WHERE key IN (" +
            settingKeys.map(() => "?").join(",") +
            ")",
          settingKeys,
        ]);
      }
      if (dirtyKeys.length) {
        const conds = dirtyKeys.map(() => "(kind=? AND id=?)").join(" OR ");
        const args = dirtyKeys.flatMap((k) => {
          const idx = k.indexOf("|");
          return [k.slice(0, idx), k.slice(idx + 1)];
        });
        checkStmts.push([
          "SELECT kind,id,data FROM pc_entities WHERE " + conds,
          args,
        ]);
      }
      if (checkStmts.length) {
        const results = await this.batch(checkStmts);
        let rIdx = 0;
        const settings = settingKeys.length
          ? new Map(results[rIdx++].results.map((r) => [r.key, r.value]))
          : new Map();
        const items = dirtyKeys.length
          ? new Map(
              results[rIdx++].results.map((r) => [r.kind + "|" + r.id, r.data]),
            )
          : new Map();
        for (const key of dirtyKeys)
          if (items.get(key) !== this.originalItems.get(key))
            throw new APIError(
              "Dữ liệu đã thay đổi trong lúc xử lý. Tải lại trước khi lưu.",
              409,
            );
        for (const key of settingKeys)
          if (settings.get(key) !== this.originalSettings.get(key)) {
            if (key === "cloud_ai_state") {
              const currentVal = settings.has(key)
                ? JSON.parse(settings.get(key))
                : null;
              const merged = mergeAiState(
                currentVal,
                this.settingWrites.get(key),
              );
              this.settings.set(key, merged);
              this.settingWrites.set(key, merged);
              continue;
            }
            throw new APIError(
              "Cài đặt đã thay đổi trong lúc xử lý. Tải lại trước khi lưu.",
              409,
            );
          }
      }
    }
    const [lease] = await this.query(
      "UPDATE pc_locks SET expires_at=? WHERE id=1 AND token=? AND expires_at>? RETURNING token",
      [Date.now() / 1000 + LEASE_SECONDS, this.owner, Date.now() / 1000],
    );
    if (!lease)
      throw new APIError(
        "Thao tác đã hết thời gian giữ dữ liệu. Tải lại và thực hiện lại.",
        409,
      );
    const writes = [
      [
        "INSERT INTO pc_guard(id) SELECT 1 WHERE NOT EXISTS(SELECT 1 FROM pc_locks WHERE id=1 AND token=? AND expires_at>?)",
        [this.owner, Date.now() / 1000],
      ],
    ];
    for (const [k, v] of this.settingWrites)
      writes.push([
        "INSERT OR REPLACE INTO pc_settings VALUES(?,?)",
        [k, JSON.stringify(v)],
      ]);
    for (const { kind, value: v } of this.dirty.values())
      writes.push([
        "INSERT OR REPLACE INTO pc_entities VALUES(?,?,?,?)",
        [kind, v.id, JSON.stringify(v), v.created_at || now()],
      ]);
    for (const e of this.newEvents)
      writes.push([
        "INSERT INTO pc_events VALUES(?,?,?,?,?,?)",
        [e.id, e.type, e.actor, e.subject, JSON.stringify(e), e.created_at],
      ]);
    writes.push(...this.extra);
    await this.batch(writes);
    if (this.originalItems.size || !this.owner) {
      for (const [key, { value }] of this.dirty)
        this.originalItems.set(key, JSON.stringify(value));
      for (const [key, value] of this.settingWrites)
        this.originalSettings.set(key, JSON.stringify(value));
    }
    this.dirty.clear();
    this.settingWrites.clear();
    this.newEvents = [];
    this.extra = [];
  }
  async release() {
    if (this.owner) {
      await this.query(
        "UPDATE pc_locks SET expires_at=0 WHERE id=1 AND token=?",
        [this.owner],
      );
      this.owner = null;
    }
  }
}
