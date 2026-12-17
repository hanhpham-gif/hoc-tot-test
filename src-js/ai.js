import { APIError, text, boolean, unique, uid, now } from "./core.js";
import { seal, unseal } from "./crypto.js";
import { externalFetch } from "./files.js";
import { sendTelegram } from "./telegram.js";

import {privateContext} from './personal-ai.js';
export class ModelError extends APIError {
  constructor(message, code = "invalid_response", trace = {}) {
    super(message, 502);
    this.code = code;
    this.trace = trace;
  }
}
const modelName = (v) => {
  v = text(v, 100, true);
  if (!/^[A-Za-z0-9._-]+$/.test(v))
    throw new APIError("Tên mô hình không hợp lệ.");
  return v;
};
const projectId = (v, required = false) => {
  v = text(v || "", 100, required);
  if (v && !/^(?:[A-Za-z][A-Za-z0-9-]{3,99}|[0-9]{6,20})$/.test(v))
    throw new APIError(
      "Project ID cần bắt đầu bằng chữ hoặc Project number gồm 6–20 chữ số.",
    );
  return v;
};
const vnDay = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(
    new Date(),
  );

export async function loadConfig(c) {
  c=privateContext(c);
  if (c.aiConfig) return c.aiConfig;
  let config = {
    gemini_api_key: "",
    primary_project_id: "",
    active_key_id: "primary",
    gemini_extra_keys: [],
    telegram_bot_token: "",
    telegram_chat_id: "",
  };
  const [row] = await c.db.query(
    "SELECT nonce,ciphertext FROM pc_credentials WHERE id=1",
  );
  if (row) config = { ...config, ...JSON.parse(await unseal(c.env, row)) };
  else if (!c.db.get("cloud_keys_managed", false)) {
    let slots = [];
    try {
      slots = JSON.parse(c.env.GEMINI_API_KEYS || "[]");
    } catch {
      throw new APIError("Cấu hình danh sách khóa Gemini không hợp lệ.", 503);
    }
    const saved = await c.db.query(
      "SELECT * FROM gemini_key_vault ORDER BY position,id",
    );
    for (const r of saved)
      slots.push({
        ...r,
        key: await unseal(c.env, r),
        projectId: r.project_id,
        enabled: !!r.enabled,
      });
    if (slots.length > 9)
      throw new APIError(
        "Cần đối chiếu danh sách hơn 9 khóa trước khi chuyển đổi.",
        503,
      );
    const first = slots.find((s) => s.enabled !== false);
    if (first) {
      config.gemini_api_key = String(first.key || "").trim();
      config.primary_project_id = first.projectId || "";
      config.active_key_id = "primary";
    }
    config.gemini_extra_keys = slots
      .filter((s) => s !== first)
      .map((s) => ({
        id: s.id || uid("K"),
        label: s.label || "Khóa đã lưu",
        key: String(s.key || "").trim(),
        project_id: s.projectId || "",
        note: s.note || "",
        enabled: s.enabled !== false,
      }));
  }
  c.aiConfig = config;
  return config;
}
export async function saveConfig(c, config) {
  c=privateContext(c);
  const sealed = await seal(c.env, JSON.stringify(config));
  c.db.extra.push([
    "INSERT OR REPLACE INTO pc_credentials VALUES(1,?,?)",
    [sealed.nonce, sealed.ciphertext],
  ]);
  c.db.set("cloud_keys_managed", true);
  c.aiConfig = config;
}
function allKeyRows(cfg) {
  return [
    ...(cfg.gemini_api_key
      ? [
          {
            id: "primary",
            label: "API key 01",
            project_id: cfg.primary_project_id || "",
            note: cfg.primary_note || "",
            key: String(cfg.gemini_api_key).trim(),
            enabled: true,
          },
        ]
      : []),
    ...(cfg.gemini_extra_keys || []).map((r, i) => ({
      ...r,
      label: r.label || "API key " + String(i + 2).padStart(2, "0"),
      key: String(r.key || "").trim(),
      note: r.note || "",
      enabled: r.enabled !== false,
    })),
  ];
}
export function selectActiveKey(cfg) {
  const keys = allKeyRows(cfg).filter((r) => r.key && r.enabled !== false);
  if (!keys.length) return null;
  return keys.find((k) => k.id === cfg.active_key_id) || keys[0];
}

export function selectCandidateKeys(
  cfg,
  state = {},
  { preferredKeyId = "", busyKeyIds = [], multiKeyEnabled = true, nowSec = Date.now() / 1000 } = {},
) {
  const all = allKeyRows(cfg).filter((r) => r.key && r.enabled !== false);
  if (!all.length) return [];
  if (!multiKeyEnabled) {
    const active = all.find((k) => k.id === cfg.active_key_id) || all[0];
    return active ? [active] : [];
  }
  const leasedIds = (state?.active_leases || [])
    .filter((l) => l?.key_id && (l.expires_at || 0) > nowSec)
    .map((l) => l.key_id);
  const busySet = new Set([...(busyKeyIds || []), ...leasedIds]);
  const invalidSet = new Set(state?.invalid || []);
  const cooledSet = new Set(
    (state?.cooldowns || [])
      .filter((q) => q?.value && q.value.retry_at > nowSec)
      .map((q) => q.key_id || q.project),
  );
  // Order: active key first, then remaining keys in vault order
  const active = all.find((k) => k.id === cfg.active_key_id);
  const ordered = active ? [active, ...all.filter((k) => k.id !== active.id)] : all;
  const healthy = ordered.filter((k) => !invalidSet.has(k.id) && !cooledSet.has(k.id));
  const pool = healthy.length ? healthy : ordered.filter((k) => !invalidSet.has(k.id));
  if (!pool.length) return ordered.slice(0, 1);
  // Put explicitly assigned key first, then free (non-busy) keys, then busy keys as last resort
  const preferred = preferredKeyId ? pool.find((k) => k.id === preferredKeyId) : null;
  const free = pool.filter((k) => k.id !== preferred?.id && !busySet.has(k.id));
  const busy = pool.filter((k) => k.id !== preferred?.id && busySet.has(k.id));
  return [...(preferred ? [preferred] : []), ...free, ...busy];
}
export async function configuredKeys(c) {
  const cfg = await loadConfig(c);
  const active = selectActiveKey(cfg);
  return active ? [active] : [];
}
function aiState(c) {
  c=privateContext(c);
  return c.db.get("cloud_ai_state", {
    cooldowns: [],
    invalid: [],
    last: {},
    event: {},
    connection: { state: "missing_key" },
    key_checks: {},
    daily_usage: [],
  });
}
function recordDailyUsage(state, entry) {
  const today = vnDay();
  const list = (state.daily_usage || []).filter((r) => r.day === today);
  list.unshift({ ...entry, day: today, at: now() });
  state.daily_usage = list.slice(0, 60);
}
export async function aiStatus(c) {
  c=privateContext(c);
  const cfg = await loadConfig(c),
    state = aiState(c),
    model = c.db.get("model", "gemini-3.6-flash"),
    ocr_model = c.db.get("ocr_model", ""),
    grading_model = c.db.get("grading_model", ""),
    keys = allKeyRows(cfg),
    active = selectActiveKey(cfg),
    today = vnDay(),
    checks = state.key_checks || {};
  const key_table = keys.map((r, i) => {
    const isActive = active?.id === r.id;
    const check = checks[r.id];
    let status = isActive ? "active" : "configured",
      detail = isActive ? "Đang chọn dùng (" + model + ")" : "Dự trữ trong kho";
    if (check?.state === "failed") {
      status = "failed";
      detail = check.message || "Lỗi ở lượt gần nhất";
    } else if (check?.state === "connected") {
      status = "connected";
      detail = isActive
        ? "Đang dùng · " + (check.message || "hoạt động tốt (" + (check.model || model) + ")")
        : check.message || "Hợp lệ (" + (check.model || model) + ")";
    }
    return {
      stt: i + 1,
      id: r.id,
      label: r.label,
      project_id: r.project_id,
      note: r.note || r.project_id || "",
      masked_key:
        r.key.length >= 12 ? "•••• •••• " + r.key.slice(-4) : "•••• (đã lưu)",
      enabled: r.enabled,
      active: isActive,
      status,
      status_detail: detail,
      quota_models: [],
    };
  });
  const ready = !!active;
  const tgToken = String(cfg.telegram_bot_token || "");
  const tgChat = String(cfg.telegram_chat_id || "");
  return {
    ai_ready: ready,
    ready,
    model,
    ocr_model,
    grading_model,
    ocr_two_tier_enabled: c.db.get("ocr_two_tier_enabled", false),
    ocr_lite_model: c.db.get("ocr_lite_model", "gemini-3.5-flash-lite"),
    ocr_strong_model: c.db.get("ocr_strong_model", ""),
    ocr_peak_enabled: c.db.get("ocr_peak_enabled", true),
    ocr_peak_start: c.db.get("ocr_peak_start", "18:00"),
    ocr_peak_end: c.db.get("ocr_peak_end", "22:30"),
    ocr_confidence_threshold: Number(c.db.get("ocr_confidence_threshold", 0.85)),
    multi_key_pool: c.db.get("multi_key_pool", true),
    teacher_ai_timeout_sec: c.db.get("teacher_ai_timeout_sec", 300),
    live_job: state.live_job && (Date.now() - Date.parse(state.live_job.updated_at || state.live_job.started_at || 0)) < 360000 ? state.live_job : null,
    active_key_id: active?.id || "",
    active_key_label: active?.label || "",
    key_saved: keys.length > 0,
    primary_project_id: cfg.primary_project_id,
    key_slots: (cfg.gemini_extra_keys || []).map(
      ({ id, label, project_id, note, enabled }) => ({
        id,
        label,
        project_id,
        note: note || "",
        enabled,
      }),
    ),
    key_table,
    invalid_key_labels: [],
    connection: state.connection || {
      state: ready ? "connected" : "missing_key",
      message: ready
        ? "Đang dùng " + active.label + " với model " + model
        : "Chưa cấu hình API key.",
      model,
    },
    routing_last: state.last || {},
    routing_event: state.event || {},
    quota_cooldowns: [],
    daily_usage: (state.daily_usage || []).filter((r) => r.day === today),
    fallback_models: c.db.get("fallback_models", []),
    fallback_enabled: c.db.get("fallback_enabled", true),
    model_catalog: c.db.get("model_catalog", { models: [] }),
    telegram_configured: !!(tgToken && tgChat),
    telegram_masked_token:
      tgToken.length >= 8 ? "•••• " + tgToken.slice(-4) : tgToken ? "••••" : "",
    telegram_chat_id: tgChat,
  };
}
function repairJsonString(raw) {
  let text = String(raw || "").trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  const firstObj = text.indexOf("{");
  const firstArr = text.indexOf("[");
  let start = -1;
  let end = -1;
  if (firstObj >= 0 && (firstArr < 0 || firstObj < firstArr)) {
    start = firstObj;
    end = text.lastIndexOf("}");
  } else if (firstArr >= 0) {
    start = firstArr;
    end = text.lastIndexOf("]");
  }
  if (start >= 0 && end > start) text = text.slice(start, end + 1);
  // Escape raw control chars inside JSON strings & fix unescaped LaTeX backslashes
  let out = "";
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) {
        out += ch;
        esc = false;
        continue;
      }
      if (ch === "\\") {
        const next = text[i + 1] || "";
        // Detect LaTeX commands starting with \t, \f, \r, \b, \n (e.g. \text, \times, \frac, \right, \begin, \neq)
        const rest = text.slice(i + 1);
        const isLatex = /^(?:frac|text|times|to\b|neq|ne\b|rightarrow|right|rho|beta|begin|boxed|cdot|circ|sqrt|leq|le\b|geq|ge\b|approx|equiv|pm|mp|div|Delta|Omega|Sigma|alpha|gamma|delta|lambda|mu|pi|sigma|theta|varphi|phi|omega|left|mathrm|mathbf|operatorname|degree|infty|leftrightarrow|Rightarrow|leftarrow|%)/.test(rest);
        if (isLatex || !'"\\/bfnrtu'.includes(next)) {
          out += "\\\\";
        } else {
          out += "\\";
          esc = true;
        }
        continue;
      }
      if (ch === '"') {
        inStr = false;
        out += ch;
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        // drop raw CR inside strings
      } else if (ch === "\t") {
        out += "\\t";
      } else if (ch.charCodeAt(0) < 0x20) {
        out += " ";
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') inStr = true;
      out += ch;
    }
  }
  // Remove trailing commas before } or ]
  return out.replace(/,\s*([}\]])/g, "$1");
}
export function parseAI(output) {
  let value = String(output || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  const repaired = repairJsonString(output);
  let parsed;
  try {
    parsed = JSON.parse(repaired);
  } catch {
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new ModelError(
        "Gemini trả dữ liệu không đúng định dạng JSON; hãy thử bấm chạy lại.",
        "invalid_response",
      );
    }
  }
  if (Array.isArray(parsed) && parsed.length === 1) parsed = parsed[0];
  if (Array.isArray(parsed) && parsed.length > 1 && parsed.every((x) => x && typeof x === "object")) {
    return { items: parsed };
  }
  if (!parsed || Array.isArray(parsed) || typeof parsed !== "object")
    throw new ModelError("Gemini chưa trả về một đối tượng JSON.", "invalid_response");
  return parsed;
}
async function callGeminiOnce(c, model, slot, parts, temperature, responseSchema = null, rawText = false) {
  const config = rawText ? { maxOutputTokens: 4096 } : { responseMimeType: "application/json" };
  if (!rawText && responseSchema) config.responseSchema = responseSchema;
  if (temperature !== null && !model.startsWith("gemini-4-"))
    config.temperature = temperature;
  const body = JSON.stringify({
    contents: [{ role: "user", parts }],
    generationConfig: config,
  });
  if (body.length > 19 * 1024 * 1024)
    throw new ModelError(
      "Tổng tài liệu và ảnh vượt giới hạn gửi AI.",
      "input_too_large",
    );
  let res;
  try {
    res = await externalFetch(c)(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) +
        ":generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": slot.key,
        },
        body,
        signal: AbortSignal.timeout(65000),
      },
    );
  } catch {
    throw new ModelError(
      "Không kết nối được Gemini hoặc hết thời gian chờ.",
      "network",
    );
  }
  if (!res.ok) {
    const raw = (await res.text())
      .slice(0, 65536)
      .replaceAll(slot.key, "[REDACTED]");
    let detail;
    try {
      detail = JSON.parse(raw);
    } catch {
      detail = { text: raw };
    }
    const trace = {
      http_status: res.status,
      error_response: detail,
      quota_ids: [],
      retry_after_seconds: Number(res.headers.get("retry-after")) || null,
    };
    const lower = raw.toLowerCase(),
      apiStatus = String(detail?.error?.status || "").toLowerCase(),
      googleMsg = String(detail?.error?.message || "")
        .replaceAll(slot.key, "[REDACTED]")
        .trim()
        .slice(0, 240);
    let code =
      res.status === 429 || apiStatus === "resource_exhausted"
        ? "rate_limit"
        : res.status >= 500 ||
            ["unavailable", "internal", "deadline_exceeded"].includes(apiStatus)
          ? "service_unavailable"
          : /(api_key_invalid|api key not valid|invalid api key|api key is invalid|api_key_revoked|api key expired|api key has expired|reported as leaked|has been revoked)/.test(
                lower,
              )
            ? "invalid_key"
            : /(user location is not supported|location is not supported)/.test(
                  lower,
                )
              ? "service_unavailable"
              : [403, 404].includes(res.status) &&
                  lower.includes("model") &&
                  /(not available|not found|not enabled|not supported|permission|access to)/.test(
                    lower,
                  )
                ? "model_unavailable"
                : "configuration";
    const friendly =
      code === "rate_limit"
        ? "Hết quota / giới hạn lượt " + model + " (HTTP 429)" + (googleMsg ? ": " + googleMsg : "")
        : code === "invalid_key"
          ? "Khóa không hợp lệ / đã hết hạn (HTTP " + res.status + ")"
          : code === "service_unavailable"
            ? /(location is not supported)/.test(lower)
              ? "Vùng máy chủ tạm không được Gemini hỗ trợ (HTTP 400): " +
                googleMsg
              : "Gemini đang bận (HTTP " + res.status + ")"
            : "Gemini trả HTTP " +
              res.status +
              " (" +
              model +
              ")" +
              (googleMsg ? ": " + googleMsg : "");
    throw new ModelError(friendly, code, trace);
  }
  const raw = await res.json(),
    candidate = raw.candidates?.[0],
    output = (candidate?.content?.parts || [])
      .filter((p) => !p.thought)
      .map((p) => p.text || "")
      .join(""),
    finishReason = candidate?.finishReason || "";
  if (!output.trim()) {
    throw new ModelError(
      finishReason === "MAX_TOKENS"
        ? "Gemini phản hồi quá dài (chạm giới hạn MAX_TOKENS); hãy thử lại."
        : "Gemini trả về phản hồi rỗng (" + (finishReason || "unknown") + "); hãy thử lại.",
      "invalid_response",
      { finish_reason: finishReason },
    );
  }
  let parsed;
  if (rawText) {
    parsed = output;
  } else {
    try {
      parsed = parseAI(output);
    } catch (err) {
      if (finishReason === "MAX_TOKENS") {
        throw new ModelError(
          "Phản hồi JSON của Gemini bị cắt ngang do quá dài (MAX_TOKENS); hãy thử lại.",
          "invalid_response",
          { finish_reason: finishReason, raw_preview: output.slice(0, 300) },
        );
      }
      throw err;
    }
  }
  const actual = String(raw.modelVersion || model).replace(/^models\//, "");
  return { raw, candidate, output, parsed, actual };
}

async function flushLiveState(c, state) {
  c.db.set("cloud_ai_state", state);
  try {
    if (typeof c.db?.query === "function" && c.db?.env?.DB) {
      await c.db.query(
        "INSERT OR REPLACE INTO pc_settings VALUES('cloud_ai_state',?)",
        [JSON.stringify(state)],
      );
    }
  } catch {}
}
export async function abortTeacherLiveJob(c) {
  c = privateContext(c);
  const state = aiState(c);
  const jobId = state.live_job?.id || "";
  if (jobId) {
    state.active_leases = (state.active_leases || []).filter((l) => l.job_id !== jobId);
  } else {
    state.active_leases = [];
  }
  state.live_job = null;
  c.db.set("cloud_ai_state", state);
  return { ok: true, aborted_job_id: jobId };
}

export async function modelJSON(
  c,
  prompt,
  images = [],
  {
    temperature = null,
    task = "AI",
    overrideModel = null,
    assignedKeyId = "",
    busyKeyIds = [],
    responseSchema = null,
    rawText = false,
  } = {},
) {
  await c.db.release();
  c = privateContext(c);
  await c.db.release();
  const cfg = await loadConfig(c),
    model = overrideModel || c.db.get("model", "gemini-3.6-flash"),
    multiKeyEnabled = c.db.get("multi_key_pool", true),
    state = aiState(c);
  state.key_checks ??= {};
  state.daily_usage ??= [];
  state.cooldowns ??= [];
  state.invalid ??= [];
  const leaseNowSec = Date.now() / 1000;
  state.active_leases = (state.active_leases || []).filter(
    (l) => l?.key_id && (l.expires_at || 0) > leaseNowSec,
  );
  const primaryKeys = selectCandidateKeys(cfg, state, {
    preferredKeyId: assignedKeyId,
    busyKeyIds,
    multiKeyEnabled,
  }).slice(0, multiKeyEnabled ? 5 : 1);
  if (!primaryKeys.length)
    throw new ModelError(
      "Chưa cấu hình Gemini API key; bài làm đã được lưu.",
      "missing_key",
    );
  const fallbackList = c.db.get("fallback_models", []);
  const fallbackEnabled = c.db.get("fallback_enabled", true);
  const fallbackModel =
    fallbackEnabled && Array.isArray(fallbackList) && fallbackList[0] && fallbackList[0] !== model
      ? fallbackList[0]
      : "";
  const plan = primaryKeys.map((slot) => ({ modelName: model, slot, isFallbackModel: false }));
  if (fallbackModel) {
    const fbKeys = selectCandidateKeys(cfg, state, {
      busyKeyIds,
      multiKeyEnabled,
    }).slice(0, multiKeyEnabled ? 3 : 1);
    for (const slot of fbKeys) {
      plan.push({ modelName: fallbackModel, slot, isFallbackModel: true });
    }
  }

  const parts = [{ text: prompt }];
  images.forEach((img, i) =>
    parts.push(
      { text: img.label || "Trang ảnh bài làm học sinh " + (i + 1) },
      { inlineData: { mimeType: img.mime_type, data: img.base64 } },
    ),
  );
  const jobId = uid("JOB");
  const attempts = [];
  let lastError = null;
  const liveStartedAt = now();

  for (let idx = 0; idx < plan.length; idx++) {
    const { modelName: curModel, slot, isFallbackModel } = plan[idx];
    const started = Date.now();
    const leaseId = uid("KL");
    state.active_leases = (state.active_leases || []).filter(
      (l) => (l.expires_at || 0) > Date.now() / 1000 && l.lease_id !== leaseId,
    );
    state.active_leases.push({
      lease_id: leaseId,
      job_id: jobId,
      key_id: slot.id,
      task,
      expires_at: Date.now() / 1000 + 90,
    });
    const runningAttempt = {
      model: curModel,
      key_label: slot.label,
      is_fallback_model: isFallbackModel,
      status: "running",
      error: "",
    };
    state.live_job = {
      id: jobId,
      task,
      model: curModel,
      started_at: liveStartedAt,
      updated_at: now(),
      attempts: [
        ...attempts.map((a) => ({
          model: a.model,
          key_label: a.key_label,
          is_fallback_model: a.is_fallback_model,
          status: a.outcome,
          error: a.error_message || "",
        })),
        runningAttempt,
      ],
    };
    await flushLiveState(c, state);

    try {
      const { raw, candidate, output, parsed, actual } = await callGeminiOnce(
        c,
        curModel,
        slot,
        parts,
        temperature,
        responseSchema,
        rawText,
      );
      const fallbackUsed = idx > 0;
      attempts.push({
        model: curModel,
        key_label: slot.label,
        is_fallback_model: isFallbackModel,
        outcome: "completed",
        latency_ms: Date.now() - started,
      });
      const trace = {
        model: actual,
        requested_model: curModel,
        primary_model: model,
        text: output,
        usage: raw.usageMetadata || {},
        model_version: raw.modelVersion,
        finish_reason: candidate?.finishReason,
        used_key_label: slot.label,
        used_key_id: slot.id,
        used_project_id: slot.project_id,
        fallback_used: fallbackUsed,
        fallback_model_used: isFallbackModel,
        attempts,
      };
      state.last = {
        model: actual,
        requested_model: curModel,
        key_id: slot.id,
        key_label: slot.label,
        project_id: slot.project_id,
        fallback_used: fallbackUsed,
        at: now(),
      };
      state.event = {
        model: curModel,
        key_id: slot.id,
        key_label: slot.label,
        kind: "completed",
        message:
          "Đã xử lý xong bằng " +
          curModel +
          (fallbackUsed ? " (chuyển sang " + slot.label + ")" : ""),
        at: now(),
      };
      state.connection = {
        state: "connected",
        message: "Đang dùng " + slot.label + " với " + actual,
        model: actual,
        checked_at: now(),
      };
      state.key_checks[slot.id] = {
        state: "connected",
        model: actual,
        message: "Hoạt động tốt (" + actual + ")",
        checked_at: now(),
      };
      recordDailyUsage(state, {
        key_id: slot.id,
        key_label: slot.label,
        model: actual,
        task,
        outcome: "ok",
        detail:
          Date.now() - started + " ms" + (fallbackUsed ? " · dự phòng" : ""),
      });
      state.active_leases = (state.active_leases || []).filter(
        (l) => l.lease_id !== leaseId && (l.expires_at || 0) > Date.now() / 1000,
      );
      state.live_job = null;
      await flushLiveState(c, state);
      return { value: parsed, trace };
    } catch (error) {
      state.active_leases = (state.active_leases || []).filter(
        (l) => l.lease_id !== leaseId && (l.expires_at || 0) > Date.now() / 1000,
      );
      const e =
        error instanceof ModelError
          ? error
          : new ModelError(
              "Gemini trả dữ liệu không đúng định dạng; chưa tạo điểm.",
            );
      lastError = e;
      const status = e.trace?.http_status || 0;
      const nowSec = Date.now() / 1000;
      if (status === 401 || status === 403 || e.code === "auth_error" || e.code === "invalid_key") {
        if (!state.invalid.includes(slot.id)) state.invalid.push(slot.id);
      } else if (
        status === 429 ||
        status >= 500 ||
        ["rate_limit", "timeout", "network_error", "network", "upstream_5xx"].includes(e.code)
      ) {
        state.cooldowns = state.cooldowns.filter((q) => (q.key_id || q.project) !== slot.id && q.value?.retry_at > nowSec);
        state.cooldowns.push({
          key_id: slot.id,
          project: slot.project_id || slot.id,
          model: curModel,
          value: { retry_at: nowSec + 120, code: e.code },
        });
      }
      attempts.push({
        model: curModel,
        key_label: slot.label,
        is_fallback_model: isFallbackModel,
        outcome: "failed",
        error_code: e.code,
        error_message: e.message.slice(0, 120),
        http_status: status,
        latency_ms: Date.now() - started,
      });
      state.event = {
        model: curModel,
        key_id: slot.id,
        key_label: slot.label,
        kind: e.code,
        message: e.message,
        at: now(),
      };
      state.connection = {
        state: "failed",
        message: e.message,
        error_code: e.code,
        model: curModel,
        checked_at: now(),
      };
      state.key_checks[slot.id] = {
        state: "failed",
        model: curModel,
        message: e.message,
        checked_at: now(),
      };
      recordDailyUsage(state, {
        key_id: slot.id,
        key_label: slot.label,
        model: curModel,
        task,
        outcome: e.code,
        detail: e.message.slice(0, 120),
      });
      const canFailover =
        idx < plan.length - 1 &&
        (e.code !== "invalid_response" || idx === 0);
      if (!canFailover) {
        state.live_job = null;
        await flushLiveState(c, state);
        e.trace = {
          ...e.trace,
          model: curModel,
          primary_model: model,
          used_key_label: slot.label,
          used_key_id: slot.id,
          attempts,
        };
        throw e;
      }
      state.live_job = {
        id: jobId,
        task,
        model: curModel,
        started_at: liveStartedAt,
        updated_at: now(),
        attempts: attempts.map((a) => ({
          model: a.model,
          key_label: a.key_label,
          is_fallback_model: a.is_fallback_model,
          status: a.outcome,
          error: a.error_message || "",
        })),
      };
      await flushLiveState(c, state);
    }
  }
  state.live_job = null;
  await flushLiveState(c, state);
  throw lastError;
}


export async function testApiKeysBatch(c, keyIds = []) {
  c = privateContext(c);
  const cfg = await loadConfig(c);
  const state = aiState(c);
  state.key_checks ??= {};
  state.invalid ??= [];
  state.cooldowns ??= [];
  const all = allKeyRows(cfg);
  const targetIds = Array.isArray(keyIds) && keyIds.length
    ? keyIds.slice(0, 10)
    : all.slice(0, 10).map((k) => k.id);
  const selected = all.filter((k) => targetIds.includes(k.id) && k.key);
  const results = [];
  const nowSec = Date.now() / 1000;

  for (const slot of selected) {
    const started = Date.now();
    try {
      const res = await externalFetch(c)(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
        {
          method: "GET",
          headers: { "x-goog-api-key": slot.key },
          signal: AbortSignal.timeout(12000),
        },
      );
      const latency_ms = Date.now() - started;
      if (res.ok) {
        state.invalid = state.invalid.filter((id) => id !== slot.id);
        state.cooldowns = state.cooldowns.filter((q) => (q.key_id || q.project) !== slot.id);
        state.key_checks[slot.id] = {
          state: "connected",
          model: "models-ping",
          message: `Hợp lệ (${latency_ms} ms)`,
          checked_at: now(),
        };
        results.push({ id: slot.id, label: slot.label, ok: true, status: res.status, latency_ms, message: `Hợp lệ (${latency_ms} ms)` });
      } else {
        const raw = (await res.text()).slice(0, 400).replaceAll(slot.key, "[REDACTED]");
        let msg = `HTTP ${res.status}`;
        try {
          const j = JSON.parse(raw);
          if (j?.error?.message) msg = j.error.message.slice(0, 120);
        } catch {}
        const friendly =
          res.status === 401 || res.status === 403 || /api key not valid|expired|permission/i.test(msg)
            ? `Key sai / hết hạn (${res.status})`
            : res.status === 429
              ? `Hết quota (429)`
              : `Lỗi ${res.status}: ${msg}`;
        if (res.status === 401 || res.status === 403) {
          if (!state.invalid.includes(slot.id)) state.invalid.push(slot.id);
        } else if (res.status === 429 || res.status >= 500) {
          state.cooldowns = state.cooldowns.filter((q) => (q.key_id || q.project) !== slot.id && q.value?.retry_at > nowSec);
          state.cooldowns.push({ key_id: slot.id, project: slot.project_id || slot.id, model: "ping", value: { retry_at: nowSec + 120, code: "rate_limit" } });
        }
        state.key_checks[slot.id] = {
          state: "failed",
          model: "models-ping",
          message: friendly,
          checked_at: now(),
        };
        results.push({ id: slot.id, label: slot.label, ok: false, status: res.status, latency_ms, message: friendly });
      }
    } catch {
      const latency_ms = Date.now() - started;
      const friendly = "Lỗi kết nối / quá thời gian chờ";
      state.key_checks[slot.id] = {
        state: "failed",
        model: "models-ping",
        message: friendly,
        checked_at: now(),
      };
      results.push({ id: slot.id, label: slot.label, ok: false, status: 0, latency_ms, message: friendly });
    }
  }
  c.db.set("cloud_ai_state", state);
  return { results, ...(await aiStatus(c)) };
}

export async function settingsRoute(c, path, p) {
  if (
    ![
      "/api/settings",
      "/api/settings/check-connection",
      "/api/settings/models",
      "/api/settings/test-telegram",
      "/api/settings/resume-grading",
      "/api/settings/test-keys",
    ].includes(path)
  )
    return null;
  c.require("teacher");
  const original=c;c=privateContext(c);
  const db = c.db,
    cfg = await loadConfig(c);
  if (path === "/api/settings/test-telegram") {
    const token = text(p.telegram_bot_token || "", 200) || cfg.telegram_bot_token;
    const chatId = text(p.telegram_chat_id || "", 80) || cfg.telegram_chat_id;
    const res = await sendTelegram(
      c.env,
      token,
      chatId,
      "✅ HỌC TỐT · Kết nối Bot Telegram thành công!\nHệ thống sẽ báo cáo bài nộp lúc 08:00 hằng ngày và cảnh báo ngay khi có bài chấm Gemini bị lỗi.",
      externalFetch(c),
    );
    if (!res.ok) throw new APIError(res.error, 400);
    return { data: { ok: true } };
  }
  if (path === "/api/settings/test-keys") {
    return { data: await testApiKeysBatch(c, p.key_ids) };
  }
  if (path === "/api/settings/resume-grading") {
    return {
      data: {
        ...(await aiStatus(c)),
        resumed_count: resumeErrors(c.businessContext||c),
      },
    };
  }
  if (path === "/api/settings/models") {
    const key = selectActiveKey(cfg)?.key;
    if (!key)
      throw new APIError("Lưu API key trước khi tải danh sách mô hình.");
    const models = new Map();
    let token = "";
    for (let i = 0; i < 10; i++) {
      const res = await externalFetch(c)(
        "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000" +
          (token ? "&pageToken=" + encodeURIComponent(token) : ""),
        {
          headers: { "x-goog-api-key": key },
          signal: AbortSignal.timeout(20000),
        },
      );
      if (!res.ok)
        throw new APIError(
          "Không lấy được danh sách Gemini (HTTP " + res.status + ").",
          502,
        );
      const raw = await res.json();
      for (const item of raw.models || []) {
        const name = item.name?.replace(/^models\//, "");
        if (
          name?.startsWith("gemini-") &&
          item.supportedGenerationMethods?.includes("generateContent") &&
          !/-(tts|image|live|embedding|transcribe)/.test(name)
        )
          models.set(name, { id: name, label: item.displayName || name });
      }
      token = raw.nextPageToken;
      if (!token) break;
      if (i === 9) throw new APIError("Danh sách mô hình quá dài.");
    }
    const result = {
      models: [...models.values()].sort((a, b) => b.id.localeCompare(a.id)),
      checked_at: now(),
    };
    db.set("model_catalog", result);
    return { data: result };
  }
  if (path === "/api/settings/check-connection") {
    await db.release();
    const slot = selectActiveKey(cfg),
      testModel = p.model ? modelName(p.model) : db.get("model", "gemini-3.6-flash");
    if (!slot) throw new APIError("Chưa chọn hoặc chưa lưu API key.");
    const { parsed, actual } = await callGeminiOnce(
      c,
      testModel,
      slot,
      [{ text: 'Kiểm tra kết nối. Chỉ trả JSON {"ok":true}. Không cần chấm bài.' }],
      null,
    );
    if (parsed.ok !== true)
      throw new ModelError("Gemini trả lời nhưng nội dung kiểm tra chưa đúng.");
    const s = aiState(c);
    s.connection = {
      state: "connected",
      message: "Kết nối thành công với " + actual,
      model: actual,
      checked_at: now(),
    };
    db.set("cloud_ai_state", s);
    return { data: { ...(await aiStatus(c)), resumed_count: resumeErrors(c.businessContext||c) } };
  }

  let credentialsChanged = false;
  if ("model" in p) db.set("model", modelName(p.model));
  if ("multi_key_pool" in p) db.set("multi_key_pool", boolean(p.multi_key_pool));
  if ("ocr_model" in p) {
    const v = text(p.ocr_model || "", 120);
    db.set("ocr_model", v ? modelName(v) : "");
  }
  if ("grading_model" in p) {
    const v = text(p.grading_model || "", 120);
    db.set("grading_model", v ? modelName(v) : "");
  }
  if ("ocr_two_tier_enabled" in p) db.set("ocr_two_tier_enabled", boolean(p.ocr_two_tier_enabled));
  if ("ocr_lite_model" in p) {
    const v = text(p.ocr_lite_model || "", 120);
    db.set("ocr_lite_model", v ? modelName(v) : "gemini-3.5-flash-lite");
  }
  if ("ocr_strong_model" in p) {
    const v = text(p.ocr_strong_model || "", 120);
    db.set("ocr_strong_model", v ? modelName(v) : "");
  }
  if ("ocr_peak_enabled" in p) db.set("ocr_peak_enabled", boolean(p.ocr_peak_enabled));
  const hhmm = (raw, fallback) => {
    const s = text(raw || "", 10).trim();
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : fallback;
  };
  if ("ocr_peak_start" in p) db.set("ocr_peak_start", hhmm(p.ocr_peak_start, "18:00"));
  if ("ocr_peak_end" in p) db.set("ocr_peak_end", hhmm(p.ocr_peak_end, "22:30"));
  if ("ocr_confidence_threshold" in p) {
    const n = Number(p.ocr_confidence_threshold);
    if (Number.isFinite(n)) db.set("ocr_confidence_threshold", Math.max(0.5, Math.min(0.98, Math.round(n * 100) / 100)));
  }
  if ("auto_feedback" in p) db.set("auto_feedback", boolean(p.auto_feedback));
  if ("fallback_enabled" in p) db.set("fallback_enabled", boolean(p.fallback_enabled));
  if ("fallback_models" in p)
    db.set("fallback_models", unique(requireArray(p.fallback_models, 3).map(modelName)));
  if ("primary_project_id" in p) {
    cfg.primary_project_id = projectId(p.primary_project_id);
    credentialsChanged = true;
  }
  if ("primary_note" in p) {
    cfg.primary_note = text(p.primary_note || "", 120);
    credentialsChanged = true;
  }
  if ("api_key" in p) {
    const key = text(p.api_key, 1000);
    if (key) cfg.gemini_api_key = key;
    else {
      cfg.gemini_api_key = "";
      cfg.primary_project_id = "";
      cfg.primary_note = "";
      cfg.gemini_extra_keys = [];
      cfg.active_key_id = "";
    }
    credentialsChanged = true;
  }
  if ("teacher_ai_timeout_sec" in p) {
    const tSec = Number(p.teacher_ai_timeout_sec);
    if (!Number.isFinite(tSec) || tSec < 60 || tSec > 600)
      throw new APIError("Thời gian tối đa mỗi tác vụ GV phải từ 60 đến 600 giây.");
    db.set("teacher_ai_timeout_sec", Math.round(tSec));
  }
  if (Array.isArray(p.bulk_keys)) {
    if (p.bulk_keys.length > 50)
      throw new APIError("Tối đa 50 khóa API trong kho.");
    const existingById = new Map(allKeyRows(cfg).map((k) => [k.id, k]));
    const nextList = [];
    const seenKeys = new Set();
    let requestedActive = text(p.active_key_id || cfg.active_key_id || "", 60);
    for (let i = 0; i < p.bulk_keys.length; i++) {
      const row = p.bulk_keys[i] || {};
      const typed = text(row.key || "", 1000);
      const prev = row.id ? existingById.get(row.id) : null;
      const keyVal = typed || prev?.key || "";
      if (!keyVal) continue;
      if (seenKeys.has(keyVal))
        throw new APIError("Có khóa API bị trùng trong danh sách.");
      seenKeys.add(keyVal);
      const id = prev?.id || (nextList.length === 0 ? "primary" : uid("K"));
      if (row.active) requestedActive = id;
      nextList.push({
        id,
        label: text(row.label || "", 64) || "API key " + String(nextList.length + 1).padStart(2, "0"),
        project_id: projectId(row.project_id || "", false),
        note: text(row.note || "", 120),
        key: keyVal,
        enabled: true,
      });
    }
    if (nextList.length) {
      const first = nextList[0];
      cfg.gemini_api_key = first.key;
      cfg.primary_project_id = first.project_id;
      cfg.primary_note = first.note;
      cfg.gemini_extra_keys = nextList.slice(1).map((r, i) => ({
        id: r.id === "primary" ? uid("K") : r.id,
        label: "API key " + String(i + 2).padStart(2, "0"),
        project_id: r.project_id,
        note: r.note,
        key: r.key,
        enabled: true,
      }));
      const validIds = new Set(["primary", ...cfg.gemini_extra_keys.map((k) => k.id)]);
      cfg.active_key_id = validIds.has(requestedActive) ? requestedActive : "primary";
    } else {
      cfg.gemini_api_key = "";
      cfg.primary_project_id = "";
      cfg.primary_note = "";
      cfg.gemini_extra_keys = [];
      cfg.active_key_id = "";
    }
    credentialsChanged = true;
  } else if ("active_key_id" in p && p.active_key_id) {
    cfg.active_key_id = text(p.active_key_id, 60);
    credentialsChanged = true;
  }
  if ("telegram_bot_token" in p) {
    const tok = text(p.telegram_bot_token || "", 200);
    if (tok) cfg.telegram_bot_token = tok;
    else if (p.clear_telegram) cfg.telegram_bot_token = "";
    credentialsChanged = true;
  }
  if ("telegram_chat_id" in p) {
    cfg.telegram_chat_id = text(p.telegram_chat_id || "", 80);
    credentialsChanged = true;
  }
  if (credentialsChanged) {
    await saveConfig(c, cfg);
  }
  const active = selectActiveKey(cfg);
  const s = aiState(c);
  const currentModel = db.get("model", "gemini-3.6-flash");
  s.connection = {
    state: active ? "connected" : "missing_key",
    message: active
      ? "Đang dùng " + active.label + " với " + currentModel
      : "Chưa cấu hình API key.",
    model: currentModel,
    checked_at: now(),
  };
  s.key_checks = {};
  s.cooldowns = [];
  s.invalid = [];
  db.set("cloud_ai_state", s);
  const resumed_count = p.resume_errors ? resumeErrors(c.businessContext||c) : 0;
  return {
    data: {
      ...(await aiStatus(c)),
      auto_feedback: db.get("auto_feedback", true),
      resumed_count,
    },
  };
}
function requireArray(v, max) {
  if (!Array.isArray(v) || v.length > max)
    throw new APIError("Danh sách mô hình không hợp lệ.");
  return v;
}
export function resumeErrors(c) {
  let count = 0;
  if(c.privateDb&&c.personalContext)c.aiConfig=c.personalContext.aiConfig;
  if (!selectActiveKey(c.aiConfig || {})) return 0;
  for (const s of c.db.entities("submission"))
    if (
      !s.final &&
      (!(c.env.GROUP_WORKSPACE||c.env.SHARED_SCHOOL_TEACHER) || (s.ai_teacher_id||s.assignment_snapshot?.ai_teacher_id)===(c.user.account_id||c.user.id)) &&
      s.assignment_snapshot.mode === "practice" &&
      (["queued", "ai_error"].includes(s.status) ||
        ["retrying", "failed", "waiting_key"].includes(s.grading_job?.state)) &&
      s.grading_job?.state !== "running"
    ) {
      s.grading_job = {
        state: "queued",
        attempts: 0,
        due: 0,
        force: false,
        actor: "resume",
      };
      s.status = "queued";
      delete s.error;
      delete s.error_code;
      c.db.put("submission", s);
      count++;
    }
  return count;
}

export function modelText(c, prompt, images = [], opts = {}) {
  return modelJSON(c, prompt, images, { ...opts, rawText: true });
}
