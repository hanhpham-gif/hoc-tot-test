import seed from "./seed.json" with { type: "json" };
import { Store } from "./store.js";
import {
  APIError,
  sha,
  equal,
  text,
  code,
  uid,
  omit,
  requireList,
  unique,
  decode64,
} from "./core.js";
import { authChallenge, verifyStudentProof } from "./crypto.js";
import { peopleRoute, rosterRevision, planRoster, GROUP_LABELS_VI } from "./people.js";
import { readRoster, writeRoster } from "./roster.js";
import { csvReport } from "./reports.js";
import {
  assignment,
  delivery,
  effective,
  visible,
  curriculum,
} from "./catalog.js";
import { publicPerson, safeAssignment, safeSubmission } from "./privacy.js";
import { aiStatus, settingsRoute, abortTeacherLiveJob } from "./ai.js";
import { submissionsRoute, deleteSubmissionList } from "./submissions.js";
import {
  getFileRoute,
  uploadMaterial,
  rollbackFiles,
  stageImage,
} from "./files.js";
import {
  buildProfile,
  learningPlan,
  classroomInsights,
  saveManual,
} from "./profiles.js";
import { drainQueue } from "./queue.js";
import { authoringRoute } from "./authoring.js";
import { cleanExpiredUploads } from "./backup.js";
import { dailyTelegramReport } from "./telegram.js";
import { registerPushToken, unregisterPushToken, sendDailyDueReminders } from "./fcm.js";
import { accountsRoute, googleEnabled, googleLogout } from "./accounts.js";
import { account, workspace, membership, scopedEnv, nextWorkspace, one, systemAdmin, legacyAdmin, cookieValue } from "./workspaces.js";
import { authorizeTeachingRoute, scopeLabel } from './teaching-policy.js';
import { promptLibrary, mutatePrompt } from "./prompt-library.js";
import {identityRoute,accountRole,ensureLegacyAccount,LEGACY_ADMIN_ID} from './identity.js';
import {browserSession,requireEmptyBrowser,bindBrowser,logoutBrowser,guardBrowserRequest} from './login-session.js';
import {teacherScopes} from './collaboration.js';
import {attachPersonalAI,privateRun} from './personal-ai.js';
const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'",
};
export const response = (result = { data: {} }, extra = {}) =>
  new Response(
    result.emptyBody
      ? null
      : (result.stream ?? result.bytes ?? JSON.stringify(result.data)),
    {
      status: result.status || 200,
      headers: {
        ...HEADERS,
        ...(result.cacheControl ? { "Cache-Control": result.cacheControl } : {}),
        ...(result.etag ? { ETag: result.etag } : {}),
        ...(result.contentLength ? { "Content-Length": result.contentLength } : {}),
        "Content-Type": result.mime || "application/json; charset=utf-8",
        ...(result.cookie ? { "Set-Cookie": result.cookie } : {}),
        ...(result.filename
          ? {
              "Content-Disposition":
                (String(result.mime || "").startsWith("image/") ? "inline" : "attachment") +
                "; filename*=UTF-8''" +
                encodeURIComponent(result.filename),
            }
          : {}),
        ...extra,
      },
    },
  );
export class Context {
  constructor(request, env, db, portal) {
    this.request = request;
    this.env = env;
    this.db = db;
    this.portal = portal;
    this.workspacePrefix = env.WORKSPACE_ID ? "/w/" + env.WORKSPACE_ID+(env.TEACHING_SCOPE?'/s/'+env.TEACHING_SCOPE.id:'') : "";
    this.user = null;
    this.cookieName = "hoc_tot_" + (portal || "session");
    this.token =
      request.headers
        .get("Cookie")
        ?.split(";")
        .map((s) => s.trim())
        .find((s) => s.startsWith(this.cookieName + "="))
        ?.slice(this.cookieName.length + 1) || "";
  }
  require(...roles) {
    if (!this.user) throw new APIError("Cần đăng nhập.", 401);
    if (!roles.includes(this.user.role))
      throw new APIError(
        "Tài khoản không có quyền thực hiện thao tác này.",
        403,
      );
    return this.user;
  }
  cookie(token, maxAge = 43200) {
    return (
      this.cookieName +
      "=" +
      token +
      "; HttpOnly; SameSite=Strict; Path=" +
      (!this.workspacePrefix&&this.portal==='teacher'?'/':this.workspacePrefix + (this.portal ? "/" + this.portal + "/" : "/")) +
      "; Max-Age=" +
      maxAge +
      (new URL(this.request.url).protocol === "https:" ? "; Secure" : "")
    );
  }
  async current() {
    if (this.env.WORKSPACE_ID && this.portal === "teacher") {this.user=this.env.WORKSPACE_ACTOR || null;return;}
    const session=await browserSession(this.env,this.request);
    if(!session?.principal)return;
    let u;
    if(session.principal.startsWith('account:')){
      const root=this.env.ROOT_ENV||this.env,a=await account(root,this.request);
      if(!a||a.status!=='approved')return;
      if(this.portal==='teacher'&&!this.env.WORKSPACE_ID&&a.id===LEGACY_ADMIN_ID)u={role:'teacher',id:'teacher',account_id:a.id,alias:a.alias,email:a.email||'',is_admin:true,can_manage_roster:true};
      else if(this.portal==='teacher'&&!this.env.WORKSPACE_ID&&await accountRole(root,a)==='teacher')u={role:'teacher',id:a.id,account_id:a.id,alias:a.alias,email:a.email||'',is_admin:false,teaching_scopes:this.env.TEACHING_SCOPES||[],can_manage_roster:false};
      else if(this.portal==='student'&&await accountRole(root,a)==='student'){
        const link=await one(root.DB,'SELECT student_id FROM ht_student_links WHERE account_id=? AND workspace_id=?',[a.id,this.env.WORKSPACE_ID||'']);
        if(link)u={role:'student',id:link.student_id,account_id:a.id,alias:a.alias,email:a.email||''};
      }
    }else if(session.user?.workspace_id===(this.env.WORKSPACE_ID||'')){
      // Legacy proof login stays bound to its exact workspace and role.
      const [row]=await this.db.query('SELECT data FROM pc_sessions WHERE token=? AND expires_at>?',[session.user.pc_token,Date.now()/1000]);
      if(row)u=JSON.parse(row.data).user;
    }
    if(!u)return;
    if(!this.env.WORKSPACE_ID&&u.role==='teacher'&&u.id==='teacher')u.is_admin=true;
    if (this.portal && u.role !== this.portal) return;
    if (u.role === "student") {
      let s = this.db.peek("student", u.id);
      if (!s) {
        const [sRow] = await this.db.query(
          "SELECT data FROM pc_entities WHERE kind='student' AND id=?",
          [u.id],
        );
        if (sRow) {
          s = JSON.parse(sRow.data);
          this.db.items.set("student|" + u.id, s);
          this.db.kindCache?.delete("student");
        }
      }
      if (!s || s.archived_at) return;
      u.alias = s.alias;
    }
    this.user = u;
  }
  async login(user) {
    const token = crypto.randomUUID() + crypto.randomUUID(),
      expires = Date.now() / 1000 + 43200;
    await requireEmptyBrowser(this.env,this.request);
    await this.db.query("INSERT INTO pc_sessions VALUES(?,?,?)", [
      sha(token),
      JSON.stringify({ user, expires }),
      expires,
    ]);
    await bindBrowser(this.env,this.request,'legacy:'+(this.env.WORKSPACE_ID||'')+':'+user.role+':'+user.id,{...user,workspace_id:this.env.WORKSPACE_ID||'',pc_token:sha(token),home:this.workspacePrefix+'/'+user.role+'/'});
    return { data: { user } };
  }
  submission(id) {
    const s = this.db.entity("submission", id);
    if (!s || (this.user.role === "student" && s.student_id !== this.user.id))
      throw new APIError("Không tìm thấy bài nộp được phép truy cập.", 404);
    return s;
  }
}
function findStudentByIdentity(db, rawId, canonical) {
  const list = db.view("student");
  const rawHash = sha(rawId),
    canonHash = sha(canonical);
  return (
    list.find((s) => s.student_code === canonical) ||
    list.find((s) => s.code_hash === rawHash || s.code_hash === canonHash)
  );
}
async function auth(c, path, p) {
  if (path === "/api/setup")
    throw new APIError("Tài khoản giáo viên được cấu hình trên máy chủ.", 403);
  if (path === "/api/logout") {
    return logoutBrowser(c.env,c.request);
  }
  if (path !== "/api/login") return null;
  await requireEmptyBrowser(c.env,c.request);
  if (c.portal && p.role !== c.portal)
    throw new APIError(
      "Chọn đúng trang giáo viên, học sinh hoặc người chấm.",
      403,
    );
  const acct =
      p.role === "teacher"
        ? "teacher"
        : String(p.code || "")
            .trim()
            .toUpperCase()
            .slice(0, 60),
    ip = sha(
      (c.request.headers.get("CF-Connecting-IP") || "local") +
        "|" +
        (p.role || "") +
        "|" +
        acct,
    ),
    minute = Math.floor(Date.now() / 60000);
  const [attempt] = await c.db.query(
    "INSERT INTO pc_login_attempts VALUES(?,?,1) ON CONFLICT(ip_hash,minute) DO UPDATE SET attempts=attempts+1 RETURNING attempts",
    [ip, minute],
  );
  if (attempt.attempts > 12)
    throw new APIError("Đã thử đăng nhập nhiều lần. Hãy chờ một phút.", 429);
  let user = null;
  if (p.role === "teacher") {
    if (c.env.WORKSPACE_ID) throw new APIError("Giáo viên đăng nhập bằng Google.",403);
    if (!c.env.ADMIN_PASSWORD)
      throw new APIError("Máy chủ chưa cấu hình mật khẩu giáo viên.", 503);
    if (equal(text(p.password || "", 200), c.env.ADMIN_PASSWORD))
      user = { role: "teacher", id: "teacher", alias: "Giáo viên", is_admin:true };
  } else if (p.role === "student") {
    const id = text(p.code || "", 100, true),
      canonical = code(id);
    const found = findStudentByIdentity(c.db, id, canonical);
    if (
      found &&
      !found.archived_at &&
      (await verifyStudentProof(c, { ...found }, canonical, p))
    ) {
      user = { role: "student", id: found.id, alias: found.alias };
      if (c.db.dirty.size) {
        try {
          await c.db.commit();
        } catch (e) {
          if (e instanceof APIError && e.status === 409) {
            c.db.dirty.clear();
          } else throw e;
        }
      }
    }
  } else if (p.role === "rater") {
    const hashed = sha(text(p.code || "", 100));
    const r = c.db.view("rater").find((r) => r.code_hash === hashed);
    if (r) user = { role: "rater", id: r.id, alias: r.alias };
  }
  if (!user) throw new APIError("Mật khẩu hoặc mã truy cập không đúng.", 401);
  if(user.role==='teacher'){
    const id=await ensureLegacyAccount(c.env);
    await bindBrowser(c.env,c.request,'account:'+id,{account_id:id});
    return {data:{user}};
  }
  return c.login(user);
}
export function readPrompt(db, name) {
  if (!Object.hasOwn(seed.prompts, name))
    throw new APIError("Không có mẫu prompt này.", 404);
  const value = db.get("prompt." + name, seed.prompts[name]),
    digest = sha(value);
  return {
    id: name,
    title:
      name === "grading"
        ? "Chấm bài và phản hồi"
        : name === "ocr"
          ? "Đọc ảnh bài làm viết tay (OCR)"
          : name === "hints"
            ? "Tạo gợi ý theo trình độ (2 nhóm HS)"
            : "Soạn đề và hướng dẫn chấm",
    text: value,
    sha256: digest,
    version: name + "-" + digest.slice(0, 12),
  };
}
export function basicStatus(c) {
  return {
    app: "hoc-tot",
    version: "cloud-full-js-0.2",
    project_id: "hoctot-cloud-full",
    password_protocol: "challenge-v1",
    configured: !!(c.env.ADMIN_PASSWORD || c.env.WORKSPACE_ID),
    google_login: googleEnabled(c.env),
    unified_accounts: true,
    workspace_id: c.env.WORKSPACE_ID || null,
    workspace_name: c.env.WORKSPACE_NAME || '',
    teaching_scope: c.env.TEACHING_SCOPE || null,
    ready: false,
    data_file: "Cloudflare D1",
    connected: false,
    has_key: false,
    key_saved: false,
    key_slots: [],
    key_table: [],
    model: c.db.get("model", "gemini-3.6-flash"),
    connection: { state: "missing_key" },
    fallback_models: c.db.get("fallback_models", []),
    fallback_enabled: c.db.get("fallback_enabled", true),
  };
}
async function get(c, path, url) {
  const db = c.db;
  if (path === "/api/auth/challenge") {
    const rawId = text(url.searchParams.get("code") || "", 100, true),
      identity = code(rawId);
    const s = findStudentByIdentity(db, rawId, identity);
    return { data: authChallenge(c.env, s, identity) };
  }
  if (path === "/api/me") return { data: { user: c.user } };
  if (path === "/api/status") {
    const details = c.user?.role==='teacher'?await aiStatus(c):{};
    if (c.user?.role !== "teacher")
      for (const k of [
        "key_slots",
        "primary_project_id",
        "quota_cooldowns",
        "routing_last",
        "routing_event",
        "model_catalog",
        "invalid_key_labels",
        "key_table",
        "daily_usage",
        "telegram_configured",
        "telegram_masked_token",
        "telegram_chat_id",
        "active_key_id",
        "active_key_label",
      ])
        delete details[k];
    return { data: { ...basicStatus(c), ...details } };
  }
  c.require("teacher", "student", "rater");
  const user = c.user;
  if (
    ["/api/students/template.xlsx", "/api/students/export.xlsx"].includes(path)
  ) {
    c.require("teacher");
    const selected = url.searchParams.get("class") || "",
      rows = path.endsWith("export.xlsx")
        ? db
            .view("student")
            .filter(
              (s) => !s.archived_at && (!selected || s.class_name === selected),
            )
            .map((s) => [
              s.student_code || "",
              s.alias,
              s.class_name,
              GROUP_LABELS_VI[s.support_group] || "Khá",
            ])
        : [
            ["HS00001", "Nguyễn Văn An", "7A", "Tốt"],
            ["HS00002", "Trần Thị Bình", "7A", "Khá"],
            ["HS00003", "Lê Hoàng Cường", "7A", "Đạt"],
            ["HS00004", "Phạm Minh Dũng", "7A", "Chưa đạt"],
          ];
    return {
      bytes: writeRoster(rows),
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: "HocTot_DanhSachHS.xlsx",
    };
  }
  if (["/api/export/research.csv", "/api/export/ratings.csv"].includes(path)) {
    c.require("teacher");
    const kind = path.includes("research") ? "research" : "ratings";
    return {
      bytes: csvReport(db, kind),
      mime: "text/csv; charset=utf-8",
      filename: "hoc_tot_" + kind + ".csv",
    };
  }
  if (path === "/api/export/class-scores.csv") {
    c.require("teacher");
    const cls = text(url.searchParams.get("class") || "", 80),
      students = db
        .view("student")
        .filter((st) => !st.archived_at && (!cls || st.class_name === cls)),
      subs = db.view("submission"),
      escCsv = (v) => '"' + String(v ?? "").replaceAll('"', '""') + '"';
    const lines = [
      ["MaHS", "HoTen", "Lop", "NhomHoTro", "BaiTapDaLam", "DeThiDaLam", "DiemTrungBinh"]
        .map(escCsv)
        .join(","),
    ];
    for (const st of students) {
      const own = subs.filter((x) => x.student_id === st.id);
      const practice = own.filter((x) => x.assignment_snapshot?.mode === "practice").length;
      const assess = own.filter((x) => x.assignment_snapshot?.mode === "assessment").length;
      const scores = own
        .map((x) => x.final?.score ?? (x.ai && !x.ai.needs_review ? x.ai.score : null))
        .filter((n) => typeof n === "number");
      const avg = scores.length
        ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2)
        : "";
      lines.push(
        [st.student_code || "", st.alias, st.class_name, st.support_group || "", practice, assess, avg]
          .map(escCsv)
          .join(","),
      );
    }
    return {
      bytes: new TextEncoder().encode("\ufeff" + lines.join("\n")),
      mime: "text/csv; charset=utf-8",
      filename: (cls ? "BangDiem_" + cls : "BangDiem") + ".csv",
    };
  }
  const file = await getFileRoute(c, path);
  if (file) return file;
  let profileMatch = path.match(/^\/api\/profiles\/([A-Za-z0-9_-]+)$/);
  if (profileMatch) {
    if (
      user.role === "rater" ||
      (user.role === "student" && user.id !== profileMatch[1])
    )
      throw new APIError("Không được xem hồ sơ này.", 403);
    const since = url.searchParams.get("since") || "",
      until = url.searchParams.get("until") || "";
    for (const day of [since, until])
      if (
        day &&
        (!/^\d{4}-\d{2}-\d{2}$/.test(day) ||
          !Number.isFinite(Date.parse(day)) ||
          new Date(day).toISOString().slice(0, 10) !== day)
      )
        throw new APIError("Ngày lọc không hợp lệ.");
    if (since && until && since > until)
      throw new APIError("Ngày bắt đầu phải trước ngày kết thúc.");
    return { data: buildProfile(db, profileMatch[1], user.role, since, until) };
  }
  profileMatch = path.match(
    /^\/api\/learning-insights\/student\/([A-Za-z0-9_-]+)$/,
  );
  if (profileMatch) {
    c.require("teacher");
    return { data: learningPlan(db, profileMatch[1]) };
  }
  if (path === "/api/learning-insights") {
    c.require("teacher");
    return {
      data: classroomInsights(
        db,
        text(url.searchParams.get("class_name") || "", 80),
      ),
    };
  }
  if (path === "/api/authoring-runs") {
    c.require("teacher");
    return {
      data: {
        runs: db
          .view("authoring_run")
          .slice(0, 30)
          .map((r) =>
            Object.fromEntries(
              [
                "id",
                "created_at",
                "operation",
                "outcome",
                "error",
                "prompt_version",
                "prompt_library_id",
              ].map((k) => [k, r[k]]),
            ),
          ),
      },
    };
  }
  const authoring = path.match(/^\/api\/authoring-runs\/([A-Za-z0-9_-]+)$/);
  if (authoring) {
    c.require("teacher");
    const run = db.entity("authoring_run", authoring[1]);
    if (!run) throw new APIError("Không tìm thấy lượt soạn đề.", 404);
    return { data: { run:(c.env.GROUP_WORKSPACE||c.env.SHARED_SCHOOL_TEACHER)?privateRun(run,c.user.account_id||c.user.id):run } };
  }
  if (path === "/api/data") {
    const allStudents = db.view("student");
    let assignments = db.view("assignment"),
      students = allStudents.filter((s) => !s.archived_at),
      subs = db.view("submission");
    const archived_students = [];
    if (user.role === "student") {
      const student = db.peek("student", user.id);
      assignments = assignments
        .filter((a) => visible(a, student))
        .map((a) => safeAssignment(db, effective(a)));
      students = student && !student.archived_at ? [student] : [];
      subs = subs.filter((s) => s.student_id === user.id);
    } else if (user.role === "rater") {
      students = [];
      assignments = assignments.map((a) => omit(a, ["delivery"]));
    }
    return {
      data: {
        archived_students,
        classrooms: user.role === "teacher" ? db.view("classroom") : [],
        roster_revision: user.role === "teacher" ? rosterRevision(db) : null,
        skills: db.view("skill"),
        assignments,
        students: students.map((s) =>
          publicPerson(db, s, user.role === "teacher"),
        ),
        submissions: subs.map((s) => safeSubmission(db, s, user)),
        raters:
          user.role === "teacher"
            ? db.view("rater").map((r) => publicPerson(db, r))
            : [],
        settings: {
          auto_feedback: db.get("auto_feedback", true),
          model: db.get("model", "gemini-3.6-flash"),
        },
        dashboard: {
          total_students: students.length,
          pending_count: subs.filter((s) =>
            ["queued", "ai_error", "needs_review", "awaiting_teacher"].includes(
              s.status,
            ),
          ).length,
          feedback_ready_count: subs.filter(
            (s) => s.status === "feedback_ready",
          ).length,
          ai_error_count: subs.filter((s) => s.status === "ai_error").length,
          ...(user.role === "teacher"
            ? { migration_notice: db.get("migration_notice", "") }
            : {}),
        },
      },
    };
  }
  if (path === "/api/prompts") {
    c.require("teacher");
    return {
      data: {
        prompts: Object.keys(seed.prompts).map((n) => ({ ...readPrompt(c.privateDb||db, n), ...promptLibrary(c.privateDb||db, n) })),
      },
    };
  }
  if (path === "/api/curricula/khtn") {
    c.require("teacher", "student");
    return { data: curriculum };
  }
  const runs = path.match(/^\/api\/submissions\/([A-Za-z0-9_-]+)\/ai-runs$/);
  if (runs) {
    c.require("teacher");
    c.submission(runs[1]);
    return { data: { runs: db.events(runs[1], "ai_run").slice(-30).map(r=>(c.env.GROUP_WORKSPACE||c.env.SHARED_SCHOOL_TEACHER)?privateRun(r,c.user.account_id||c.user.id):r) } };
  }
  const subHist = path.match(/^\/api\/submissions\/([A-Za-z0-9_-]+)\/history$/);
  if (subHist) {
    c.require("teacher");
    const s = c.submission(subHist[1]);
    return { data: { submission_id: s.id, history: safeSubmission(db, s, c.user).history || [] } };
  }
  return null;
}
async function post(c, path, p) {
  const a = await auth(c, path, p);
  if (a) return a;
  if (path === "/api/push/unregister") {
    const token = text(p?.token || "", 512);
    if (token) await unregisterPushToken(c.env, token);
    return { data: { ok: true } };
  }
  c.require("teacher", "student", "rater");
  if (path === "/api/push/register") {
    c.require("teacher", "student");
    const token = text(p?.token || "", 512, true);
    const platform = text(p?.platform || "android", 32) || "android";
    const res = await registerPushToken(c.env, {
      token,
      role: c.user.role,
      userId: c.user.id,
      accountId: c.user.account_id || "",
      platform,
    });
    return { data: res };
  }
  const db = c.db;
  const ownerPath=path.match(/^\/api\/assignments\/([A-Za-z0-9_-]+)\/ai-owner$/);
  if(ownerPath){
    c.require('teacher');const a=db.entity('assignment',ownerPath[1]);if(!a)throw new APIError('Không tìm thấy đề trong phạm vi giảng dạy.',404);
    a.ai_teacher_id=c.user.account_id||c.user.id;db.put('assignment',a);
    for(const s of db.entities('submission').filter(s=>s.assignment_id===a.id)){
      if(s.grading_job?.state==='running')throw new APIError('Chờ lượt chấm đang chạy kết thúc trước khi đổi giáo viên phụ trách.',409);
      s.ai_teacher_id=a.ai_teacher_id;db.put('submission',s);
    }
    db.event('ai_owner_assigned',c.user.id,a.id,{teacher_id:a.ai_teacher_id});return {data:{ok:true}};
  }
  if (path === "/api/jobs/process") {
    c.require("teacher", "student");
    const id = text(p.submission_id || "", 80, true);
    c.submission(id);
    await db.release();
    return {
      data: {
        processed: await drainQueue(
          c.env,
          id,
          c.user.role === "student" ? c.user.id : null,
        ),
      },
    };
  }
  if (path === "/api/uploads/image")
    return { status: 201, data: await stageImage(c, p) };
  const proposed = await authoringRoute(c, path, p);
  if (proposed) return proposed;
  if (path === "/api/students/import-preview") {
    c.require("teacher");
    return {
      data: {
        rows: planRoster(
          db,
          p.rows ?? readRoster(decode64(p.file, 3 * 1024 * 1024)),
        ),
        revision: rosterRevision(db),
      },
    };
  }
  if (path === "/api/ai/abort") {
    c.require("teacher");
    return { data: await abortTeacherLiveJob(c) };
  }
  const setting = await settingsRoute(c, path, p);
  if (setting) return setting;
  const submission = await submissionsRoute(c, path, p);
  if (submission) return submission;
  if (path === "/api/materials") {
    c.require("teacher");
    return { status: 201, data: { material: await uploadMaterial(c, p) } };
  }
  const manual = path.match(/^\/api\/profiles\/([A-Za-z0-9_-]+)\/manual$/);
  if (manual) {
    c.require("teacher");
    return {
      data: { manual_profile: saveManual(db, manual[1], p, c.user.id) },
    };
  }

  const person = await peopleRoute(c, path, p);
  if (person) return person;
  const delAssign = path.match(/^\/api\/assignments\/([A-Za-z0-9_-]+)\/delete$/);
  if (delAssign) {
    c.require("teacher");
    const id = delAssign[1],
      a = db.entity("assignment", id);
    if (!a) throw new APIError("Không tìm thấy đề cần xóa.", 404);
    const subs = db.view("submission").filter((s) => s.assignment_id === id);
    if (subs.length && p.force !== true)
      throw new APIError(
        "Đề đã có " +
          subs.length +
          " bài nộp. Xác nhận xóa kèm bài nộp nếu muốn xóa hoàn toàn.",
        409,
      );
    if (subs.length) await deleteSubmissionList(c, subs);
    db.remove("assignment", id);
    db.event("assignment_deleted", c.user.id, id, {
      title: a.title,
      deleted_submissions: subs.length,
    });
    return { data: { deleted_id: id, deleted_submissions: subs.length } };
  }
  if (path === "/api/assignments") {
    c.require("teacher");
    const old = p.id ? db.entity("assignment", p.id) : {};
    if (!old) throw new APIError("Không tìm thấy bài tập cần sửa.", 404);
    const a = assignment(db, p, old, c.user);
    a.ai_teacher_id=old.ai_teacher_id||c.user.account_id||c.user.id;
    db.put("assignment", a);
    db.event("assignment_version", c.user.id, a.id, a);
    return { status: p.id ? 200 : 201, data: { assignment: a } };
  }
  if (path === "/api/skills") {
    c.require("teacher");
    const id = p.id || uid("SK");
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,60}$/.test(id))
      throw new APIError("Mã kỹ năng không hợp lệ.");
    const prerequisites = unique(requireList(p.prerequisites || []));
    if (prerequisites.some((x) => x === id || !db.peek("skill", x)))
      throw new APIError("Kỹ năng tiên quyết không hợp lệ.");
    const graph = Object.fromEntries(
      db.view("skill").map((s) => [s.id, s.prerequisites || []]),
    );
    graph[id] = prerequisites;
    const cycle = (n, seen) =>
      seen.has(n) ||
      (graph[n] || []).some((ch) => cycle(ch, new Set([...seen, n])));
    if (cycle(id, new Set()))
      throw new APIError("Quan hệ tiên quyết không được tạo vòng lặp.");
    const skill = {
      id,
      name: text(p.name || "", 120, true),
      description: text(p.description || "", 2000),
      prerequisites,
    };
    db.put("skill", skill);
    db.event("skill_saved", c.user.id, id, skill);
    return { data: { skill } };
  }
  const libraryAction = path.match(/^\/api\/prompts\/([A-Za-z0-9_-]+)\/(create|duplicate|edit|activate|delete)$/);
  if (libraryAction) {
    c.require("teacher");
    return { data: mutatePrompt(c.privateDb||db, libraryAction[1], libraryAction[2], p, c.user.id) };
  }
  const match = path.match(
    /^\/api\/(assignments|prompts)\/([A-Za-z0-9_-]+)\/(delivery|save)$/,
  );
  if (match) {
    c.require("teacher");
    const [, kind, id, action] = match;
    if (kind === "assignments" && action === "delivery") {
      const a = db.entity("assignment", id);
      if (!a) throw new APIError("Không tìm thấy đề.", 404);
      const d = delivery(db, p, a.grade);
      d.mode = d.mode || a.delivery?.mode || a.mode;
      if (d.published && !a.approved)
        throw new APIError("Duyệt đề và hướng dẫn chấm trước khi giao.");
      a.delivery = d;
      db.put("assignment", a);
      db.event("assignment_delivery", c.user.id, id, d);
      return { data: { assignment: a } };
    }
    if (kind === "prompts" && action === "save") {
      const promptDb=c.privateDb||db;
      const previous = readPrompt(promptDb, id);
      if (p.expected_sha256 !== previous.sha256)
        throw new APIError(
          "Prompt đã thay đổi ở nơi khác. Tải lại trước khi lưu.",
          409,
        );
      const library = promptLibrary(promptDb, id);
      const active = library.versions.find(v => v.id === library.active_id);
      mutatePrompt(promptDb, id, "edit", {version_id: active.id, expected_revision: active.revision, name: active.name, text: p.text}, c.user.id);
      return { data: { prompt: readPrompt(promptDb, id) } };
    }
  }
  return null;
}
function routeLoadPlan(method, path, payload, portal, url = null) {
  if (method === "GET") {
    const base = { trackOriginals: false };
    if (
      [
        "/api/me",
        "/api/status",
        "/api/curricula/khtn",
      ].includes(path)
    )
      return { write: false, options: { ...base, kinds: [], events: false } };
    if (path === "/api/prompts")
      return { write: false, options: { ...base, kinds: ["prompt_version"], events: false } };
    if (path === "/api/auth/challenge")
      return {
        write: false,
        options: { ...base, kinds: ["student"], events: false },
      };
    if (
      ["/api/students/template.xlsx", "/api/students/export.xlsx"].includes(
        path,
      )
    )
      return {
        write: false,
        options: { ...base, kinds: ["student"], events: false },
      };
    if (path === "/api/export/class-scores.csv")
      return {
        write: false,
        options: { ...base, kinds: ["student", "submission"], events: false },
      };
    if (path === "/api/authoring-runs")
      return {
        write: false,
        options: { ...base, kinds: ["authoring_run"], events: false },
      };
    const au = path.match(/^\/api\/authoring-runs\/([A-Za-z0-9_-]+)$/);
    if (au)
      return {
        write: false,
        options: { ...base, entityId: ["authoring_run", au[1]], events: false },
      };
    const img = path.match(
      /^\/api\/submissions\/([A-Za-z0-9_-]+)\/(image|images\/([0-9]+))$/,
    );
    if (img)
      return {
        write: false,
        options: { ...base, entityId: ["submission", img[1]], events: false },
      };
    const runs = path.match(/^\/api\/submissions\/([A-Za-z0-9_-]+)\/ai-runs$/);
    if (runs)
      return {
        write: false,
        options: {
          ...base,
          entityId: ["submission", runs[1]],
          events: { subject: runs[1], kind: "ai_run", full: true },
        },
      };
    const subHist = path.match(/^\/api\/submissions\/([A-Za-z0-9_-]+)\/history$/);
    if (subHist)
      return {
        write: false,
        options: {
          ...base,
          entityId: ["submission", subHist[1]],
          events: { subject: subHist[1] },
        },
      };
    const mat = path.match(/^\/api\/materials\/([A-Za-z0-9_-]+)$/);
    if (mat)
      return {
        write: false,
        options:
          portal === "teacher"
            ? { ...base, entityId: ["material", mat[1]], events: false }
            : {
                ...base,
                kinds: ["material", "assignment", "submission"],
                events: false,
              },
      };
    const prof = path.match(/^\/api\/profiles\/([A-Za-z0-9_-]+)$/);
    if (prof)
      return {
        write: false,
        options: {
          ...base,
          studentScope: {
            studentId: prof[1],
            extraKinds: ["skill", "assignment"],
          },
          events: { subject: prof[1], kind: "manual_profile_updated" },
        },
      };
    const lps = path.match(
      /^\/api\/learning-insights\/student\/([A-Za-z0-9_-]+)$/,
    );
    if (lps)
      return {
        write: false,
        options: {
          ...base,
          studentScope: { studentId: lps[1], extraKinds: ["skill"] },
          events: false,
        },
      };
    if (path === "/api/learning-insights")
      return {
        write: false,
        options: {
          ...base,
          kinds: ["student", "skill", "submission"],
          events: false,
        },
      };
    if (path === "/api/data") {
      const lite = url?.searchParams?.get("lite") === "1";
      return {
        write: false,
        options: {
          ...base,
          kinds:
            portal === "student"
              ? ["student", "skill", "assignment", "submission"]
              : portal === "rater"
                ? ["skill", "assignment", "submission"]
                : ["student", "classroom", "rater", "skill", "assignment", "submission"],
          events:
            lite || portal === "student"
              ? false
              : portal === "rater"
                ? { kind: "blind_score" }
                : true,
        },
      };
    }
    return { write: false, options: base };
  }
  // POST routes
  if (["/api/logout", "/api/setup", "/api/uploads/image", "/api/materials"].includes(path))
    return {
      write: path === "/api/materials",
      options: { kinds: [], events: false },
    };
  if (path === "/api/login") {
    const role = payload?.role;
    return {
      write: false,
      options: {
        kinds: role === "student" ? ["student"] : role === "rater" ? ["rater"] : [],
        events: false,
      },
    };
  }
  if (path === "/api/jobs/process") {
    const id =
      typeof payload?.submission_id === "string"
        ? payload.submission_id.trim()
        : "";
    return {
      write: false,
      options: id
        ? { entityId: ["submission", id], events: false, trackOriginals: false }
        : { kinds: ["submission"], events: false, trackOriginals: false },
    };
  }
  if (/^\/api\/ai\/(import|suggest|rubric|revise)$/.test(path))
    return {
      write: false,
      options: { kinds: ["skill", "material"], events: false },
    };
  if (
    [
      "/api/settings",
      "/api/settings/models",
      "/api/settings/check-connection",
      "/api/settings/test-telegram",
      "/api/settings/resume-grading",
    ].includes(path)
  )
    return {
      write: path === "/api/settings",
      options: {
        kinds: path === "/api/settings/models" ? [] : ["submission"],
        events: false,
      },
    };
  if (path === "/api/students/import-preview")
    return {
      write: false,
      options: { kinds: ["student", "classroom"], events: false, trackOriginals: false },
    };
  if (
    path === "/api/classes" ||
    path === "/api/students" ||
    path === "/api/raters" ||
    path === "/api/students/import" ||
    path === "/api/students/delete" ||
    path === "/api/students/archive" ||
    path === "/api/students/change-password" ||
    path === "/api/students/auto-group" ||
    path === "/api/classes/delete" ||
    path === "/api/classes/archive" ||
    /^\/api\/students\/[A-Za-z0-9_-]+(\/reset-password|\/reset-code)?$/.test(
      path,
    )
  )
    return {
      write: true,
      options: {
        kinds:
          path === "/api/raters"
            ? ["rater"]
            : path === "/api/students/auto-group"
              ? ["student", "classroom", "assignment", "submission"]
              : ["student", "classroom"],
        events: false,
      },
    };
  if (path === "/api/classes/rename")
    return {
      write: true,
      options: { kinds: ["student", "classroom", "assignment"], events: false },
    };
  if (
    path === "/api/assignments" ||
    /^\/api\/assignments\/[A-Za-z0-9_-]+\/delivery$/.test(path)
  )
    return {
      write: true,
      options: {
        kinds: ["assignment", "skill", "material", "student"],
        events: false,
      },
    };
  if (path === "/api/push/register" || path === "/api/push/unregister")
    return { write: false, options: { kinds: [], events: false } };
  if (path === "/api/skills")
    return { write: true, options: { kinds: ["skill"], events: false } };
  if (/^\/api\/prompts\/[A-Za-z0-9_-]+\/(save|create|duplicate|edit|activate|delete)$/.test(path))
    return { write: true, options: { kinds: ["prompt_version"], events: false } };
  if (/^\/api\/profiles\/[A-Za-z0-9_-]+\/manual$/.test(path))
    return {
      write: true,
      options: { kinds: ["student", "skill", "manual_profile"], events: false },
    };
  if (/^\/api\/assignments\/[A-Za-z0-9_-]+\/ai-owner$/.test(path))
    return {
      write: true,
      options: { kinds: ["assignment", "submission"], events: false },
    };
  if (/^\/api\/assignments\/[A-Za-z0-9_-]+\/delete$/.test(path))
    return {
      write: true,
      options: { kinds: ["assignment", "submission"], events: false },
    };
  if (/^\/api\/submissions\/[A-Za-z0-9_-]+\/delete$/.test(path))
    return {
      write: true,
      options: { kinds: ["submission"], events: false },
    };
  if (/^\/api\/assignments\/[A-Za-z0-9_-]+\/(regrade-outdated|retry-failed)$/.test(path))
    return {
      write: true,
      options: { kinds: ["assignment", "submission"], events: false },
    };
  const subOcrAppeal = path.match(/^\/api\/submissions\/([A-Za-z0-9_-]+)\/(ocr|appeal)$/);
  if (subOcrAppeal)
    return {
      write: true,
      options: { kinds: ["submission"], events: { subject: subOcrAppeal[1] } },
    };
  const subAct = path.match(
    /^\/api\/submissions\/([A-Za-z0-9_-]+)\/(grade|regrade|review|blind-score)$/,
  );
  if (subAct)
    return {
      write: true,
      options: {
        kinds: ["submission", "skill", "assignment", "student"],
        events: { subject: subAct[1] },
      },
    };
  if (path === "/api/hints") {
    const aid = typeof payload?.assignment_id === "string" ? payload.assignment_id.trim() : "";
    return {
      write: false,
      options: {
        kinds: ["student", "assignment", "skill", "submission", "manual_profile"],
        events: aid ? { subject: aid, kind: "hint" } : false,
      },
    };
  }
  const startAssessPlan = path.match(/^\/api\/assignments\/([A-Za-z0-9_-]+)\/start-assessment$/);
  if (startAssessPlan)
    return {
      write: false,
      options: {
        kinds: ["student", "assignment"],
        events: { subject: startAssessPlan[1], kind: "assessment_started" },
      },
    };
  if (path === "/api/submissions" || path === "/api/teacher-submissions") {
    const aid = typeof payload?.assignment_id === "string" ? payload.assignment_id.trim() : "";
    return {
      write: false,
      options: {
        kinds: ["student", "assignment", "submission"],
        events: aid ? { subject: aid } : false,
      },
    };
  }
  return { write: true, options: {} };
}
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try{if(url.pathname.includes('/api/'))await guardBrowserRequest(env,request);}catch(e){return response({status:e.status||500,data:{error:e.message}});}
    if(url.pathname.startsWith('/auth/api/'))return identityRoute(request,env);
    if (["/accounts","/teacher/accounts","/admin"].includes(url.pathname)) return Response.redirect(url.origin+url.pathname+"/",302);
    if(url.pathname==='/teacher/accounts/'&&request.method==='GET'&&await legacyAdmin(env,request))return Response.redirect(url.origin+'/admin/',303);
    if(url.pathname==='/accounts/'&&request.method==='GET'){
      const a=await account(env,request);
      if(!a||a.status!=='approved')return Response.redirect(url.origin+'/',303);
      return Response.redirect(url.origin+(a.id===LEGACY_ADMIN_ID?'/admin/':'/teacher/'),303);
    }
    if (/^\/(?:(?:teacher\/)?accounts|admin)(?:\/|$)/.test(url.pathname)) return accountsRoute(request,env,ctx);
    const scoped = url.pathname.match(/^\/w\/([a-f0-9]{32})(?:\/s\/([a-f0-9]{32}))?(\/(?:teacher|student|rater)(?:\/.*)?)$/);
    if(url.pathname.startsWith('/w/')) {
      if(!scoped)return response({status:404,data:{error:'Không gian không tồn tại.'}});
      try {
        const id=scoped[1], w=await workspace(env,id);
        if(!w)return response({status:403,data:{error:'Không gian chưa được kích hoạt hoặc đã khóa.'}});
        const subpath=scoped[3];
        if(scoped[2]&&!/^\/teacher(?:\/|$)/.test(subpath))throw new APIError('Phạm vi giảng dạy chỉ dành cho giáo viên.',403);
        if(/^\/teacher(?:\/|$)/.test(subpath)) {
          const a=await account(env,request), m=await membership(env,id,a);
          if(!m){if(!subpath.includes('/api/'))return Response.redirect(url.origin+'/accounts/',302);return response({status:403,data:{error:'Không có quyền truy cập không gian.'}});}
          const scope=scoped[2]?await one(env.DB,'SELECT * FROM ht_teaching_scopes WHERE id=? AND workspace_id=?',[scoped[2],id]):null;
          if(scoped[2]&&(!scope||w.kind!=='group'||(m.role!=='owner'&&!await one(env.DB,'SELECT scope_id FROM ht_scope_members WHERE scope_id=? AND account_id=?',[scope.id,a.id]))))throw new APIError('Bạn chưa được phân công môn hoặc lớp này.',403);
          if(w.kind==='group'&&!scope&&m.role!=='owner')throw new APIError('Hãy mở môn và lớp được phân công từ trang Nhóm giáo viên.',403);
          if(subpath==='/teacher/api/logout'&&request.method==='POST'){if(request.headers.get('Origin')!==url.origin)return response({status:403,data:{error:'Nguồn yêu cầu không hợp lệ.'}});return googleLogout(env,request);}
          const is_admin=await systemAdmin(env,request,a);
          if(w.kind==='personal'&&!is_admin){
            if(!subpath.includes('/api/'))return Response.redirect(url.origin+'/accounts/',302);
            return response({status:403,data:{error:'Không gian dạy học cá nhân đã tắt. Hãy làm việc trong các lớp được Quản trị viên phân công.'}});
          }
          env={...scopedEnv(env,id),TEACHING_SCOPE:scope,GROUP_WORKSPACE:w.kind==='group',WORKSPACE_NAME:scope?scopeLabel(scope):w.name,WORKSPACE_ACTOR:{id:a.id,role:'teacher',alias:a.alias,email:a.email||'',workspace_role:scope?'member':m.role,is_admin,teaching_scope:scope,can_manage_roster:!scope}};
        } else env=scopedEnv(env,id);
        url.pathname=subpath;
      }catch(e){return response({status:e instanceof APIError?e.status:503,data:{error:e instanceof APIError?e.message:'Không mở được không gian. Kiểm tra cấu hình.'}});}
    }
    const match = url.pathname.match(/^\/(teacher|student|rater)(\/.*)?$/),
      portal = match?.[1] || null,
      path = match?.[2] || url.pathname;
    if (match && !match[2])
      return Response.redirect(url.origin + (scoped ? "/w/"+scoped[1]+(scoped[2]?'/s/'+scoped[2]:'') : "") + "/" + portal + "/", 302);
    if (["/GIAO_VIEN.html", "/HOC_SINH.html"].includes(path))
      return Response.redirect(
        url.origin + (path.includes("GIAO") ? "/teacher/" : "/student/"),
        302,
      );
    if (!path.startsWith("/api/")) {
      const target = new URL(url);
      target.pathname = ["/", "/WEB.html"].includes(path) ? "/" : path;
      return env.ASSETS.fetch(new Request(target, request));
    }
    if(portal==='teacher'&&!env.WORKSPACE_ID){
      const a=await account(env,request);
      if(a&&a.status==='approved'&&a.id!==LEGACY_ADMIN_ID&&(await accountRole(env,a))==='teacher'){
        const scopes=await teacherScopes(env,a.id);
        env={...env,TEACHING_SCOPES:scopes,TEACHER_ACCOUNT_ID:a.id,SHARED_SCHOOL_TEACHER:true};
      }
    }
    const db = new Store(env);
    let c;
    try {
      if(env.TEACHING_SCOPE||env.TEACHING_SCOPES)authorizeTeachingRoute(request.method,path);
      if (!["GET", "POST"].includes(request.method))
        throw new APIError("Phương thức không được hỗ trợ.", 405);
      let payload = null;
      if (request.method === "POST") {
        if (
          request.headers.get("Origin") &&
          request.headers.get("Origin") !== url.origin
        )
          throw new APIError("Không nhận yêu cầu từ trang khác.", 403);
        if (
          request.headers.get("Content-Type")?.split(";")[0].trim() !==
          "application/json"
        )
          throw new APIError("Yêu cầu phải dùng application/json.", 415);
        const raw = await request.text();
        if (
          !raw.length ||
          raw.length > 18 * 1024 * 1024 ||
          (raw.length > 6 * 1024 * 1024 &&
            Buffer.byteLength(raw, "utf8") > 18 * 1024 * 1024)
        )
          throw new APIError("Dữ liệu trống hoặc vượt 18 MB.", 413);
        try {
          payload = JSON.parse(raw);
        } catch {
          throw new APIError("Dữ liệu JSON không hợp lệ.");
        }
        if (!payload || Array.isArray(payload) || typeof payload !== "object")
          throw new APIError("Cần một đối tượng JSON.");
      }
      const plan = routeLoadPlan(request.method, path, payload, portal, url);
      await db.load(plan.write, plan.options);
      await db.initialize();
      c = new Context(request, env, db, portal);
      c.ctx = ctx;
      c.deferred = [];
      c.defer = (fn) => { if (typeof fn === "function") c.deferred.push(fn); };
      await c.current();
      await attachPersonalAI(c,request.method==='POST'&&(/^\/api\/(prompts|settings)/.test(path)));
      const result =
        request.method === "GET"
          ? await get(c, path, url)
          : await post(c, path, payload);
      if (!result) throw new APIError("Không tìm thấy chức năng.", 404);
      if(c.privateDb)await c.privateDb.commit();
      await db.commit();
      c.rollbackFiles = [];
      if (c.deferred?.length) {
        const bg = Promise.allSettled(c.deferred.map((fn) => fn()));
        if (ctx?.waitUntil) ctx.waitUntil(bg);
      }
      return response(
        result,
        ["localhost", "127.0.0.1"].includes(url.hostname)
          ? { "X-Test-D1-Queries": String(db.queries) }
          : {},
      );
    } catch (e) {
      if (c)
        try {
          await rollbackFiles(c);
        } catch {
          console.error("file_rollback_failed");
        }
      if (!(e instanceof APIError))
        console.error("cloud_request_failed", e.name);
      return response({
        status: e.status || 500,
        data: {
          error:
            e instanceof APIError
              ? e.message
              : "Máy chủ chưa xử lý được yêu cầu. Dữ liệu đã lưu được giữ nguyên.",
        },
      });
    } finally {
      if(c?.privateDb)await c.privateDb.release();
      await db.release();
    }
  },
  async scheduled(controller, env, ctx) {
    if(controller.cron!=="0 19 * * *"&&controller.cron!=="0 1 * * *")ctx.waitUntil((async()=>{try{
      const id=await nextWorkspace(env);if(!id)return;
      const scope=scopedEnv(env,id);
      await drainQueue(scope);
      const vn=new Date(Date.now()+7*3600000),day=vn.toISOString().slice(0,10);
      const jobs=[["uploads",2,cleanExpiredUploads],["due_reminders",6,sendDailyDueReminders],["telegram",8,dailyTelegramReport]];
      for(const [job,hour,run] of jobs){if(vn.getUTCHours()<hour)continue;
        const prev=(await env.DB.prepare("SELECT day FROM ht_maintenance WHERE workspace_id=? AND job=?").bind(id,job).all()).results[0];
        if(prev?.day===day)continue;
        await run(scope);
        await env.DB.prepare("INSERT INTO ht_maintenance VALUES(?,?,?) ON CONFLICT(workspace_id,job) DO UPDATE SET day=excluded.day").bind(id,job,day).run();
      }
      await scope.DB.batch([scope.DB.prepare("DELETE FROM pc_auth_challenges WHERE expires_at<?").bind(Date.now()/1000),scope.DB.prepare("DELETE FROM pc_sessions WHERE expires_at<?").bind(Date.now()/1000),scope.DB.prepare("DELETE FROM pc_login_attempts WHERE minute<?").bind(Math.floor(Date.now()/60000)-10)]);
      await env.DB.batch([env.DB.prepare("DELETE FROM ht_sessions WHERE expires_at<?").bind(Date.now()/1000),env.DB.prepare("DELETE FROM ht_oauth WHERE expires_at<?").bind(Date.now()/1000)]);
    }catch(e){console.error('workspace_cron_failed',e.name);}})());
    if (controller.cron === "0 19 * * *")
      ctx.waitUntil(cleanExpiredUploads(env));
    else if (controller.cron === "0 1 * * *")
      ctx.waitUntil(dailyTelegramReport(env).catch(() => {}));
    else {
      ctx.waitUntil(drainQueue(env));
      ctx.waitUntil((async () => {
        try {
          const vn = new Date(Date.now() + 7 * 3600000);
          if (vn.getUTCHours() < 6) return;
          const day = vn.toISOString().slice(0, 10);
          const prev = (await env.DB.prepare("SELECT day FROM ht_maintenance WHERE workspace_id='' AND job='due_reminders'").all()).results[0];
          if (prev?.day === day) return;
          await sendDailyDueReminders(env);
          await env.DB.prepare("INSERT INTO ht_maintenance VALUES('','due_reminders',?) ON CONFLICT(workspace_id,job) DO UPDATE SET day=excluded.day").bind(day).run();
        } catch {}
      })());
    }
    ctx.waitUntil(
      env.DB.batch([
        env.DB.prepare('DELETE FROM ht_login_sessions WHERE expires_at<?').bind(Date.now()/1000),
        env.DB.prepare('DELETE FROM ht_login_limits WHERE window<?').bind(Math.floor(Date.now()/60000)-10),
        env.DB.prepare(
          "DELETE FROM pc_auth_challenges WHERE expires_at<?",
        ).bind(Date.now() / 1000),
        env.DB.prepare("DELETE FROM pc_sessions WHERE expires_at<?").bind(
          Date.now() / 1000,
        ),
        env.DB.prepare("DELETE FROM pc_login_attempts WHERE minute<?").bind(
          Math.floor(Date.now() / 60000) - 10,
        ),
      ]),
    );
  },
};
