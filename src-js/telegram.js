import { externalFetch } from "./files.js";
import { unseal } from "./crypto.js";
import { Store } from "./store.js";
import { now } from "./core.js";

export async function sendTelegram(env, token, chatId, text, fetchImpl = fetch) {
  if (!token || !chatId) return { ok: false, error: "Chưa cấu hình Bot Token hoặc Chat ID." };
  let res;
  try {
    res = await fetchImpl(
      "https://api.telegram.org/bot" + encodeURIComponent(token) + "/sendMessage",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: String(chatId).trim(),
          text: String(text).slice(0, 4000),
        }),
        signal: AbortSignal.timeout(10000),
      },
    );
  } catch {
    return { ok: false, error: "Không kết nối được tới api.telegram.org." };
  }
  if (!res.ok) {
    let msg = "HTTP " + res.status;
    try {
      const body = await res.json();
      if (body?.description) msg += ": " + body.description;
    } catch {}
    return { ok: false, error: "Telegram từ chối gửi tin (" + msg + ")." };
  }
  return { ok: true };
}

export async function loadTelegramConfig(env, db) {
  const [row] = await db.query(
    "SELECT nonce,ciphertext FROM pc_credentials WHERE id=1",
  );
  if (!row) return { token: "", chatId: "" };
  try {
    const cfg = JSON.parse(await unseal(env, row));
    return {
      token: String(cfg.telegram_bot_token || "").trim(),
      chatId: String(cfg.telegram_chat_id || "").trim(),
    };
  } catch {
    return { token: "", chatId: "" };
  }
}

export const TELEGRAM_ERROR_COOLDOWN_MS = 30 * 60 * 1000;

export function shouldNotifyTelegramError(aiState = {}, nowMs = Date.now()) {
  const lastMs = aiState?.last_telegram_error_at ? Date.parse(aiState.last_telegram_error_at) : 0;
  const suppressedBefore = Number(aiState?.suppressed_telegram_errors || 0);
  if (lastMs && Number.isFinite(lastMs) && nowMs - lastMs < TELEGRAM_ERROR_COOLDOWN_MS) {
    return { send: false, suppressedCount: suppressedBefore + 1, suppressedBefore };
  }
  return { send: true, suppressedCount: 0, suppressedBefore };
}

export async function notifyGradingError(
  env,
  db,
  submission,
  errorMessage,
  model,
  keyLabel,
  { failedStage = "", suppressedBefore = 0 } = {},
) {
  try {
    const { token, chatId } = await loadTelegramConfig(env, db);
    if (!token || !chatId) return false;
    const stageLabel =
      failedStage === "ocr"
        ? "Bước 1 · Đọc ảnh (OCR)"
        : failedStage === "grade"
          ? "Bước 2 · Chấm bài (đã lưu bản chép OCR nếu có)"
          : "Chấm bài";
    const msg =
      "⚠️ HỌC TỐT · LỖI CHẤM BÀI GEMINI\n" +
      "• Giai đoạn lỗi: " + stageLabel + "\n" +
      "• Học sinh: " + (submission.student_alias || submission.student_id) +
      (submission.class_name ? " (" + submission.class_name + ")" : "") + "\n" +
      "• Đề bài: " + (submission.assignment_title || submission.assignment_id) + "\n" +
      "• Model / Key: " + (model || "?") + " · " + (keyLabel || "?") + "\n" +
      "• Chi tiết lỗi: " + String(errorMessage || "Lỗi không xác định").slice(0, 300) + "\n" +
      (suppressedBefore > 0
        ? "• Gom nhóm: đã ẩn " + suppressedBefore + " cảnh báo lỗi khác trong 30 phút qua.\n"
        : "") +
      "\n👉 Thầy vào mục Cài đặt & dữ liệu để đổi sang API key hoặc model khác rồi bấm lưu/chấm tiếp (chống spam: tối đa 1 cảnh báo mỗi 30 phút).";
    const res = await sendTelegram(env, token, chatId, msg, externalFetch({ env }));
    return res.ok;
  } catch {
    return false;
  }
}

export async function dailyTelegramReport(env) {
  const db = new Store(env);
  await db.load(false, { kinds: ["submission"], events: false, trackOriginals: false });
  const { token, chatId } = await loadTelegramConfig(env, db);
  if (!token || !chatId) return { skipped: true };
  const subs = db.view("submission"),
    sinceIso = new Date(Date.now() - 86400000).toISOString();
  const recent24h = subs.filter((s) => (s.created_at || "") >= sinceIso).length;
  const needReview = subs.filter((s) =>
    ["needs_review", "awaiting_teacher"].includes(s.status),
  ).length;
  const aiError = subs.filter((s) => s.status === "ai_error").length;
  const queued = subs.filter((s) => s.status === "queued").length;
  const finalized = subs.filter((s) => s.status === "finalized").length;
  const msg =
    "📊 HỌC TỐT · BÁO CÁO BÀI NỘP 08:00\n" +
    "• Bài nộp 24h qua: " + recent24h + "\n" +
    "• Chờ giáo viên duyệt: " + needReview + "\n" +
    "• Lỗi chấm Gemini: " + aiError + "\n" +
    "• Đang chờ AI chấm: " + queued + "\n" +
    "• Đã xác nhận điểm: " + finalized + "\n" +
    "• Cập nhật lúc: " + now().slice(0, 16).replace("T", " ") + " UTC";
  return sendTelegram(env, token, chatId, msg, externalFetch({ env }));
}
