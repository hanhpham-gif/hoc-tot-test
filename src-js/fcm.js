import { Store } from "./store.js";
import { visible } from "./catalog.js";
import { now } from "./core.js";

const FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const TOKEN_CACHE = new Map(); // cacheKey -> { accessToken, expiresAt }

function b64url(input) {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function pemToDer(pem) {
  const clean = String(pem || "")
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function parseServiceAccount(env) {
  const raw = String(env?.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim();
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    if (!obj?.project_id || !obj?.client_email || !obj?.private_key) return null;
    return {
      projectId: String(obj.project_id).trim(),
      clientEmail: String(obj.client_email).trim(),
      privateKey: String(obj.private_key),
    };
  } catch {
    return null;
  }
}

export async function signGoogleJwt(sa, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({
      iss: sa.clientEmail,
      scope: FCM_SCOPE,
      aud: OAUTH_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.privateKey),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${b64url(sig)}`;
}

export async function getFcmAccessToken(env, fetchImpl = fetch) {
  const sa = parseServiceAccount(env);
  if (!sa) return null;
  const cacheKey = `${sa.projectId}:${sa.clientEmail}`;
  const cached = TOKEN_CACHE.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return { accessToken: cached.accessToken, projectId: sa.projectId };
  }
  const assertion = await signGoogleJwt(sa);
  const res = await fetchImpl(OAUTH_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`FCM OAuth HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data?.access_token) throw new Error("FCM OAuth missing access_token");
  const ttlSec = Math.max(120, Number(data.expires_in) || 3600);
  TOKEN_CACHE.set(cacheKey, {
    accessToken: data.access_token,
    expiresAt: Date.now() + (ttlSec - 120) * 1000,
  });
  return { accessToken: data.access_token, projectId: sa.projectId };
}

function rootDb(env) {
  return env?.RAW_DB || env?.DB || null;
}

function workspaceKey(env) {
  return String(env?.WORKSPACE_ID || "").trim();
}

export async function registerPushToken(
  env,
  { token, role, userId, accountId = "", platform = "android" },
) {
  const d1 = rootDb(env);
  const cleanToken = String(token || "").trim();
  const cleanRole = role === "teacher" ? "teacher" : role === "student" ? "student" : "";
  const cleanUser = String(userId || "").trim();
  if (!d1 || cleanToken.length < 20 || cleanToken.length > 512 || !cleanRole || !cleanUser) {
    return { ok: false };
  }
  try {
    await d1
      .prepare(
        `INSERT INTO ht_push_tokens (token, workspace_id, role, user_id, account_id, platform, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET
           workspace_id = excluded.workspace_id,
           role = excluded.role,
           user_id = excluded.user_id,
           account_id = excluded.account_id,
           platform = excluded.platform,
           updated_at = excluded.updated_at`,
      )
      .bind(
        cleanToken,
        workspaceKey(env),
        cleanRole,
        cleanUser,
        String(accountId || "").trim(),
        String(platform || "android").slice(0, 32),
        now(),
      )
      .run();
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function unregisterPushToken(env, token) {
  const d1 = rootDb(env);
  const cleanToken = String(token || "").trim();
  if (!d1 || !cleanToken) return { ok: false };
  try {
    await d1.prepare("DELETE FROM ht_push_tokens WHERE token = ?").bind(cleanToken).run();
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function sendFcmToTokens(
  env,
  tokens,
  { title, body, url = "/", kind = "general" },
  fetchImpl = fetch,
) {
  const uniqueTokens = [...new Set((tokens || []).map((t) => String(t || "").trim()).filter(Boolean))];
  if (!uniqueTokens.length) return { ok: true, sent: 0, skipped: true };
  const auth = await getFcmAccessToken(env, fetchImpl);
  if (!auth) return { ok: false, sent: 0, skipped: true };

  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(auth.projectId)}/messages:send`;
  const d1 = rootDb(env);
  let sent = 0;
  let removed = 0;

  for (const token of uniqueTokens.slice(0, 50)) {
    try {
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${auth.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token,
            notification: {
              title: String(title || "học tốt").slice(0, 120),
              body: String(body || "").slice(0, 240),
            },
            android: {
              priority: "HIGH",
              notification: {
                channel_id: "hoctot_alerts",
                sound: "default",
              },
            },
            data: {
              url: String(url || "/").slice(0, 300),
              kind: String(kind || "general").slice(0, 40),
              title: String(title || "học tốt").slice(0, 120),
              body: String(body || "").slice(0, 240),
            },
          },
        }),
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) {
        sent++;
      } else if (res.status === 404 || res.status === 400) {
        let errCode = "";
        try {
          const errBody = await res.json();
          errCode = JSON.stringify(errBody || "");
        } catch {}
        if (
          res.status === 404 ||
          errCode.includes("UNREGISTERED") ||
          errCode.includes("INVALID_ARGUMENT")
        ) {
          if (d1) {
            await d1.prepare("DELETE FROM ht_push_tokens WHERE token = ?").bind(token).run().catch(() => {});
            removed++;
          }
        }
      }
    } catch {
      // Never throw on individual device send failure
    }
  }
  return { ok: true, sent, removed };
}

export async function notifyTeachersPush(env, payload, fetchImpl = fetch) {
  try {
    if (!parseServiceAccount(env)) return { ok: false, skipped: true };
    const d1 = rootDb(env);
    if (!d1) return { ok: false, skipped: true };
    const ws = workspaceKey(env);
    const { results } = await d1
      .prepare("SELECT token FROM ht_push_tokens WHERE workspace_id = ? AND role = 'teacher'")
      .bind(ws)
      .all();
    const tokens = (results || []).map((r) => r.token);
    return await sendFcmToTokens(env, tokens, payload, fetchImpl);
  } catch {
    return { ok: false };
  }
}

export async function notifyStudentPush(env, studentId, payload, fetchImpl = fetch) {
  try {
    if (!parseServiceAccount(env)) return { ok: false, skipped: true };
    const d1 = rootDb(env);
    const sid = String(studentId || "").trim();
    if (!d1 || !sid) return { ok: false, skipped: true };
    const ws = workspaceKey(env);
    const { results } = await d1
      .prepare("SELECT token FROM ht_push_tokens WHERE workspace_id = ? AND role = 'student' AND user_id = ?")
      .bind(ws, sid)
      .all();
    const tokens = (results || []).map((r) => r.token);
    return await sendFcmToTokens(env, tokens, payload, fetchImpl);
  } catch {
    return { ok: false };
  }
}

export function clearFcmTokenCacheForTest() {
  TOKEN_CACHE.clear();
}

const VN_OFFSET_MS = 7 * 3600000;

export function dueReminderAtMs(closesAt) {
  const closesMs = Date.parse(closesAt || "");
  if (!Number.isFinite(closesMs)) return null;
  const targetMs = closesMs - 24 * 3600000;
  const vn = new Date(targetMs + VN_OFFSET_MS);
  const sixAmUtc = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), 6, 0, 0) - VN_OFFSET_MS;
  return sixAmUtc <= targetMs ? sixAmUtc : sixAmUtc - 86400000;
}

function fmtVnShort(iso) {
  const ms = Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms + VN_OFFSET_MS);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} ${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}`;
}

export async function sendDailyDueReminders(env, nowMs = Date.now(), fetchImpl = fetch) {
  if (!parseServiceAccount(env)) return { ok: false, skipped: true, sent: 0 };
  const vnToday = new Date(nowMs + VN_OFFSET_MS).toISOString().slice(0, 10);
  const db = new Store(env);
  let sentTotal = 0;
  try {
    await db.load(false, { kinds: ["assignment", "submission", "person"], events: false });
    const assignments = db.list("assignment");
    const students = db.list("person").filter((p) => p.role === "student" && p.active !== false);
    const submissions = db.list("submission");
    const submittedSet = new Set(submissions.map((s) => `${s.assignment_id}::${s.student_id}`));
    for (const a of assignments) {
      const closesAt = a.delivery?.closes_at || a.closes_at;
      if (!closesAt) continue;
      const closesMs = Date.parse(closesAt);
      if (!Number.isFinite(closesMs) || closesMs <= nowMs) continue;
      const remindMs = dueReminderAtMs(closesAt);
      if (!remindMs) continue;
      const remindDay = new Date(remindMs + VN_OFFSET_MS).toISOString().slice(0, 10);
      if (remindDay !== vnToday) continue;
      const dueStr = fmtVnShort(closesAt);
      for (const stu of students) {
        if (submittedSet.has(`${a.id}::${stu.id}`)) continue;
        if (!visible(db, a, stu)) continue;
        const r = await notifyStudentPush(env, stu.id, {
          title: "Nhắc hạn nộp bài (còn 1 ngày)",
          body: `${a.title || "Bài tập"} · Hạn nộp: ${dueStr}. Em nhớ hoàn thành và nộp bài sớm nhé!`,
          url: "/student/?view=learn",
          tag: `due-${a.id}`,
        }, fetchImpl);
        sentTotal += Number(r?.sent || 0);
      }
    }
    return { ok: true, sent: sentTotal };
  } catch {
    return { ok: false, sent: sentTotal };
  } finally {
    await db.release();
  }
}
