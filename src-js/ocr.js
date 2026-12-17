import { text, boolean, sha, now } from "./core.js";
import { modelJSON } from "./ai.js";
import { submissionImages } from "./files.js";
import { imageNames } from "./privacy.js";
import { mathContradictions, hasAmbiguousFlatFraction, INLINE_UNCERTAIN_RX } from "../public/frontend/core/review-math.js";
import seed from "./seed.json" with { type: "json" };

export function buildQuestionOnlyContext(a) {
  if (!a || typeof a !== "object") return null;
  const questions = Array.isArray(a.questions)
    ? a.questions
        .filter((q) => q && typeof q.text === "string" && q.text.trim())
        .slice(0, 30)
        .map((q) => ({
          id: text(String(q.id || ""), 40),
          text: text(q.text.trim(), 1200),
        }))
    : [];
  const fallbackQuestion = !questions.length && typeof a.question === "string" && a.question.trim()
    ? text(a.question.trim(), 2500)
    : "";
  if (!a.title && !a.grade && !a.topic && !questions.length && !fallbackQuestion) return null;
  // Strictly Answer-Blind: NEVER include rubric, answer_key, grading_notes, hints, or max_points!
  return {
    ...(a.grade ? { grade: text(String(a.grade), 80) } : {}),
    ...(a.topic ? { topic: text(String(a.topic), 160) } : {}),
    ...(a.title ? { title: text(String(a.title), 200) } : {}),
    ...(questions.length ? { questions } : fallbackQuestion ? { question_text: fallbackQuestion } : {}),
  };
}

export const CROSSED_OUT_OCR_POLICY =
  "QUY TẮC LÕI ĐA MÔN VỀ NGỮ CẢNH CÂU HỎI, VÙNG TOÁN LATEX, THẺ NGHI NGỜ `[? ...]` & PHẦN GẠCH BỎ:\n" +
  "- HIỆU LỰC ƯU TIÊN TỐI CAO: Các quy tắc dưới đây luôn ghi đè mọi chỉ dẫn cũ về dàn phẳng phân số bằng dấu `/` nếu có ở phần prompt phía trên.\n" +
  "- Áp dụng trung thực cho mọi môn học và cấp học; mọi tinh chỉnh riêng theo môn nằm ở phần prompt phía trên.\n" +
  "- SỬ DỤNG NGỮ CẢNH CÂU HỎI ĐỀ BÀI (`question_context` — CHỈ CÓ CÂU HỎI, TUYỆT ĐỐI KHÔNG CÓ ĐÁP ÁN): Dùng nội dung câu hỏi để nhận diện chính xác hệ ký hiệu đại lượng chuyên môn (như `v, s, t, m, M, R, U, I`, công thức Hóa học, đơn vị đo, tên riêng và thuật ngữ bài học) khi nét chữ viết ngoáy hoặc khi học sinh chép lại đề/tóm tắt. TUYỆT ĐỐI KHÔNG tự đoán đáp số và KHÔNG sửa chữ số/phép tính mà học sinh thực sự viết sai trên giấy.\n" +
  "- ĐỌC TỪNG CHỮ SỐ ĐỘC LẬP, CHỐNG TỰ ĐIỀN SỐ ĐÚNG TOÁN HỌC: Nhìn đúng từng ký tự từ trái sang phải trên ảnh (kiểm tra kỹ chữ số đầu tiên là `0,`, `1,` hay số khác; học sinh viết `4,5` thay vì `0,45` thì BẮT BUỘC chép đúng `4,5`).\n" +
  "- KHOANH VÙNG BIỂU THỨC TOÁN & PHÂN SỐ BẰNG `$...$` CHUẨN LATEX HÌNH HỌC (`\\frac{tử}{mẫu}`): Lời văn tiếng Việt giữ nguyên chữ thường; riêng mọi biểu thức Toán có chứa phân số viết dọc nhiều dòng, căn thức (`\\sqrt{...}`) hoặc công thức chữ cái chia nhau BẮT BUỘC bọc trong `$...$` và ghi thẳng cấu trúc hình học `\\frac{tử}{mẫu}` đúng y hệt vị trí trên-dưới trên giấy (tuyệt đối KHÔNG tự dàn phẳng bằng `/` và KHÔNG biến đổi đại số hay nhân nghịch đảo theo kết quả sau dấu `=`):\n" +
  "  + Phân số dọc đứng trước phép toán ngang dòng: `$v = \\frac{s}{t} = \\frac{A}{B} : C = K$`.\n" +
  "  + Số chia cho phân số dọc: `$v = \\frac{S}{t} = C : \\frac{A}{B} = K$` (ví dụ `$6 : \\frac{8}{60} = 45$`, khác hoàn toàn `$\\frac{6}{2} : 15$`).\n" +
  "  + Phân số tầng (2 vạch ngang chồng nhau): `$\\frac{A}{\\frac{B}{C}}$` hoặc `$\\frac{\\frac{A}{B}}{C}$` tùy theo vạch nào nằm ngang hàng dấu `=` chính.\n" +
  "  + Phép đổi đơn vị có phân số dọc: `Đổi $\\frac{A}{B}$ (h) = K phút`.\n" +
  "  + Giữ trọn phương trình trên cùng một dòng logic, không làm rớt mẫu số xuống dòng riêng.\n" +
  "  + KHÔNG lạm dụng `$...$` cho chữ cái đơn lẻ (`V`, `S`, `t`), đơn vị đo thường (`m/s`, `km/h`, `m`, `km`, `s`, `h`), số thường (`3,6 km`, `15 phút`) hay mũi tên (`->`) — chỉ bọc `$...$` cho biểu thức có `\\frac`, `\\sqrt` hoặc lũy thừa/chỉ số phức tạp.\n" +
  "- ĐÁNH DẤU ĐỘ TIN CẬY THẤP BẰNG THẺ NGOẠI LỆ TẠI CHỖ `[? ...]` (SIÊU GỌN, CHỈ DÙNG KHI THỰC SỰ ĐÁNG NGHI):\n" +
  "  + Toàn bộ chữ/số đọc rõ ràng (95–99% bài làm) chép bình thường, KHÔNG bọc thẻ.\n" +
  "  + Chỗ hoàn toàn không đọc nổi (mất góc, nhòe đặc) ghi `[không rõ]`.\n" +
  "  + Chỉ ngay tại từ, con số hoặc biểu thức có nét chữ nhòe, viết đè sửa số, vết gạch xóa lấp lửng hoặc phân vân giữa 2 cách đọc, BẮT BUỘC bọc trực tiếp ngay tại vị trí đó trong `transcription` và `segments[].text` bằng `[? phương_án_đọc]` hoặc `[? phương_án_1 | phương_án_2]` (ví dụ: `[? X₁ | X₂]`).\n" +
  "- PHÂN BIỆT ĐƯỜNG KẺ GIẤY VỚI NÉT GẠCH BỎ: Bài làm học sinh có thể viết trên giấy ô li, giấy kẻ ngang hoặc giấy chấm ngang; mọi đường kẻ ngang/dọc và hàng chấm in sẵn chạy xuyên suốt nền giấy TUYỆT ĐỐI KHÔNG phải nét gạch bỏ. Chỉ bọc `[ĐÃ GẠCH BỎ: ...]` khi chắc chắn thấy nét bút viết tay cố ý hủy chữ (gạch chéo `/`, `\\`, `X`, tô đè nhiều nét, hoặc nét gạch ngang mực bút cục bộ khác hẳn lưới giấy). Nếu có 2 câu trả lời thay thế nhau cho cùng 1 ý, kiểm tra xem phần trên có bị gạch bỏ không, nhưng KHÔNG nhầm với trường hợp học sinh đang làm tiếp từ nội dung còn dở.\n" +
  "- Trong mảng `expressions`, chỉ đưa các đẳng thức/phép tính có dấu `=` còn hiệu lực (giữ nguyên `\\frac{...}{...}` nếu có, không đưa phần đã gạch bỏ).\n" +
  "- ĐỊNH VỊ CÂU HỎI THEO TRANG ẢNH (`segments`): Chia nội dung bài làm theo từng trang ảnh (`1..page_count`) và từng phần/câu hỏi dạng `{\"page\": 1, \"y_pct\": 15, \"label\": \"Câu 1\", \"text\": \"...\"}` (`y_pct` từ `0` đến `95`).\n" +
  "- Trường số thực `confidence` (`0.0` đến `1.0`) đánh giá độ rõ nét chung của trang ảnh.";

export function imageKeyFor(s) {
  const names = imageNames(s);
  return names.length ? sha(JSON.stringify(names)) : "";
}

function parseHHMM(str, fallbackMin) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(str || "").trim());
  if (!m) return fallbackMin;
  return Number(m[1]) * 60 + Number(m[2]);
}

/**
 * Checks whether a given Date falls within [startHHMM, endHHMM] in Vietnam time (UTC+7).
 * Supports both normal (18:00-22:30) and overnight (21:00-06:00) windows.
 */
export function isWithinPeakWindow(nowDate = new Date(), startHHMM = "18:00", endHHMM = "22:30") {
  const d = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const utcMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  const vnMinutes = (utcMinutes + 7 * 60) % 1440;
  const start = parseHHMM(startHHMM, 18 * 60);
  const end = parseHHMM(endHHMM, 22 * 60 + 30);
  if (start === end) return true;
  if (start < end) return vnMinutes >= start && vnMinutes < end;
  return vnMinutes >= start || vnMinutes < end;
}

export function cleanOverwrappedLatex(input) {
  let s = String(input || "");
  if (!s || !s.includes("$")) return s;
  // Unwrap trivial $...$ around standalone arrows, single variables, plain numbers, or simple units
  // while strictly preserving any real math expression (\frac, \sqrt, ^, _, =, +, -, *, :, etc.)
  s = s.replace(/\$\s*\\rightarrow\s*\$/g, "->");
  s = s.replace(/\$([^$\n]{1,24})\$/g, (full, inner) => {
    const trimmed = inner.trim();
    if (!trimmed) return full;
    if (/[\\^_=+*:×÷()<>]/.test(trimmed)) return full;
    // Allow unwrapping single letter, simple number+unit, or simple slash unit (m/s, km/h)
    if (/^(?:[A-Za-zÀ-ỹ]{1,4}|\d+(?:[.,]\d+)?(?:\s*[A-Za-zÀ-ỹ]{1,6})?|(?:km|m|cm|mm|g|kg|l|ml|s|h)\/(?:h|s|phút|cm3|m3|l|ml))$/iu.test(trimmed)) {
      return trimmed;
    }
    return full;
  });
  return s;
}

function stripCrossedOutForMath(txt) {
  return String(txt || "")
    .replace(/\[ĐÃ GẠCH BỎ:[^\]]*\]/gi, " ")
    .replace(/~~[^~]*~~/g, " ");
}

/**
 * Objective escalation check after a lightweight OCR pass.
 * Prevents lite-model overconfidence on crossed-out strokes, diagrams, unclear text, or math anomalies.
 */
export function shouldEscalateOcr(snapshot, { threshold = 0.85 } = {}) {
  const reasons = [];
  if (!snapshot || typeof snapshot !== "object") {
    return { escalate: true, reasons: ["empty_snapshot"] };
  }
  if (snapshot.image_readability !== "clear") {
    reasons.push(`readability:${snapshot.image_readability || "unknown"}`);
  }
  if (typeof snapshot.ocr_confidence === "number" && snapshot.ocr_confidence < threshold) {
    reasons.push(`confidence:${Math.round(snapshot.ocr_confidence * 100)}%<${Math.round(threshold * 100)}%`);
  }
  const trans = String(snapshot.transcription || "");
  if (!trans.trim()) {
    reasons.push("empty_transcription");
  }
  if (/\[không rõ\]/i.test(trans) || new RegExp(INLINE_UNCERTAIN_RX.source, "u").test(trans)) {
    reasons.push("unclear_marker");
  }
  if (/\[ĐÃ GẠCH BỎ:/i.test(trans)) {
    reasons.push("crossed_out_detected");
  }
  if (snapshot.has_drawing) {
    reasons.push("has_drawing");
  }
  const mathText = [
    stripCrossedOutForMath(trans),
    ...(snapshot.expressions || []).map(stripCrossedOutForMath),
  ]
    .filter(Boolean)
    .join("\n");
  if (mathText && hasAmbiguousFlatFraction(mathText)) {
    reasons.push("flat_fraction_ambiguity");
  }
  if (mathText && mathContradictions(mathText).length > 0) {
    reasons.push("math_anomaly_verify");
  }
  return { escalate: reasons.length > 0, reasons };
}

export function normalizeOcrResult(
  raw,
  {
    image_key = "",
    model = "",
    key_label = "",
    fallback_model_used = false,
    tier_used = "",
    escalated_reason = "",
  } = {},
) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const readability = ["clear", "partial", "unreadable"].includes(src.image_readability)
    ? src.image_readability
    : "partial";
  const segments = Array.isArray(src.segments)
    ? src.segments
        .filter((seg) => seg && typeof seg === "object" && typeof seg.text === "string" && seg.text.trim())
        .slice(0, 80)
        .map((seg) => {
          const pNum = Math.round(Number(seg.page));
          const yNum = Number(seg.y_pct);
          return {
            page: Number.isFinite(pNum) && pNum >= 1 ? Math.min(50, pNum) : 1,
            y_pct: Number.isFinite(yNum) ? Math.max(0, Math.min(98, Math.round(yNum))) : null,
            label: text(seg.label || "", 120),
            text: text(cleanOverwrappedLatex(seg.text || ""), 50000),
          };
        })
    : [];
  const transcription = text(
    cleanOverwrappedLatex(src.transcription || (segments.length ? segments.map((seg) => seg.text).join("\n") : "")),
    100000,
  );
  const expressions = Array.isArray(src.expressions)
    ? [...new Set(src.expressions.filter((x) => typeof x === "string" && x.trim()).map((x) => text(x, 500)))].slice(0, 80)
    : [];
  const diagrams = text(src.diagrams || "", 6000);
  const has_drawing = typeof src.has_drawing === "boolean"
    ? src.has_drawing
    : boolean(src.has_drawing ?? Boolean(diagrams.trim()));
  const rawConf = Number(src.confidence ?? src.ocr_confidence);
  const ocr_confidence = Number.isFinite(rawConf)
    ? Math.max(0, Math.min(1, Math.round(rawConf * 100) / 100))
    : null;
  return {
    image_readability: readability,
    transcription,
    segments,
    expressions,
    diagrams,
    has_drawing,
    ocr_confidence,
    ocr_tier_used: text(tier_used || "", 40),
    ocr_escalated_reason: text(escalated_reason || "", 240),
    ocr_model: text(model || "", 120),
    ocr_key_label: text(key_label || "", 80),
    ocr_fallback_used: Boolean(fallback_model_used),
    image_key,
    edited_by_teacher: false,
    created_at: now(),
  };
}

export async function ensureOcrSnapshot(
  c,
  s,
  { forceOcr = false, ocrModel = null, assignment = null } = {},
) {
  const names = imageNames(s);
  if (!names.length) return null;
  const image_key = imageKeyFor(s);
  const promptDb = c.privateDb || c.db;
  const template = promptDb.get("prompt.ocr", seed.prompts.ocr);
  const templateHash = sha(template + "\n" + CROSSED_OUT_OCR_POLICY);
  const prompt_version = "ocr-" + templateHash.slice(0, 12);
  const cached = s.ocr_snapshot;
  if (
    !forceOcr &&
    cached &&
    typeof cached === "object" &&
    cached.image_key === image_key &&
    typeof cached.transcription === "string" &&
    (cached.transcription.trim() || cached.image_readability === "unreadable") &&
    (Boolean(cached.edited_by_teacher) || cached.prompt_version === prompt_version)
  ) {
    return {
      snapshot: cached,
      cached: true,
      images: null,
      trace: null,
      prompt_version: cached.prompt_version || "ocr-cached",
    };
  }
  const studentImages = await submissionImages(c, s);
  if (!studentImages.length) return null;
  const assignObj =
    assignment ||
    s?.assignment_snapshot ||
    (s?.assignment_id && typeof c?.db?.entity === "function" ? c.db.entity("assignment", s.assignment_id) : null) ||
    null;
  const question_context = buildQuestionOnlyContext(assignObj);
  const taskPayload = {
    page_count: studentImages.length,
    ...(question_context ? { question_context } : {}),
    instruction:
      "Dùng question_context (nếu có — chỉ gồm câu hỏi, không có đáp án) để nhận diện đúng ký hiệu đại lượng/thuật ngữ bài học mà tuyệt đối không sửa bài sai của học sinh. Khoanh mọi biểu thức Toán có phân số viết dọc hoặc căn thức vào $...$ theo chuẩn hình học \\frac{tử}{mẫu} đúng vị trí trên-dưới trên ảnh (cấm tự nhân nghịch đảo hay biến đổi đại số). Chỗ nét chữ nhòe/viết đè/phân vân bọc thẻ ngắn ngay tại chỗ [? A] hoặc [? A | B] (chữ rõ không bọc). Chỗ chắc chắn bị gạch bỏ bọc [ĐÃ GẠCH BỎ: ...]. Chia segments định vị câu theo trang và y_pct (0-95), trích expressions còn hiệu lực, mô tả hình vẽ nếu có, trả kèm confidence (0.0-1.0). Trả đúng 1 đối tượng JSON hợp lệ.",
  };
  const prompt =
    template +
    "\n\n" +
    CROSSED_OUT_OCR_POLICY +
    "\n\nDỮ LIỆU NHIỆM VỤ:\n" +
    JSON.stringify(taskPayload);

  const twoTierEnabled = boolean(promptDb.get("ocr_two_tier_enabled", false));
  const liteModel = text(promptDb.get("ocr_lite_model", "gemini-3.5-flash-lite") || "", 120);
  const strongModel =
    text(promptDb.get("ocr_strong_model", "") || "", 120) ||
    ocrModel ||
    promptDb.get("ocr_model", "") ||
    promptDb.get("model", "") ||
    null;
  const peakEnabled = boolean(promptDb.get("ocr_peak_enabled", true));
  const peakStart = promptDb.get("ocr_peak_start", "18:00");
  const peakEnd = promptDb.get("ocr_peak_end", "22:30");
  const threshold = Number(promptDb.get("ocr_confidence_threshold", 0.85)) || 0.85;

  const canRunTwoTier = twoTierEnabled && liteModel && strongModel && liteModel !== strongModel;
  const inPeak = !peakEnabled || isWithinPeakWindow(new Date(), peakStart, peakEnd);

  let raw;
  let tier_used = "";
  let escalated_reason = "";

  if (canRunTwoTier && inPeak) {
    const liteRaw = await modelJSON(c, prompt, studentImages, {
      temperature: 0,
      task: "Đọc ảnh OCR (Tầng nhẹ)",
      overrideModel: liteModel,
      assignedKeyId: c.assignedKeyId || "",
      busyKeyIds: c.busyKeyIds || [],
    });
    const liteSnap = normalizeOcrResult(liteRaw.value, {
      image_key,
      model: liteRaw.trace?.model || liteModel,
      key_label: liteRaw.trace?.used_key_label || "",
      fallback_model_used: !!liteRaw.trace?.fallback_model_used,
      tier_used: "lite",
    });
    const check = shouldEscalateOcr(liteSnap, { threshold });
    if (check.escalate) {
      escalated_reason = check.reasons.join(", ");
      tier_used = "strong_escalated";
      raw = await modelJSON(c, prompt, studentImages, {
        temperature: 0,
        task: "Đọc ảnh OCR (Leo thang mạnh)",
        overrideModel: strongModel,
        assignedKeyId: c.assignedKeyId || "",
        busyKeyIds: c.busyKeyIds || [],
      });
    } else {
      raw = liteRaw;
      tier_used = "lite";
    }
  } else {
    tier_used = canRunTwoTier ? "strong_direct" : "";
    raw = await modelJSON(c, prompt, studentImages, {
      temperature: 0,
      task: canRunTwoTier ? "Đọc ảnh OCR (Giờ thấp điểm · Mạnh)" : "Đọc ảnh (OCR)",
      overrideModel: canRunTwoTier ? strongModel : (ocrModel || null),
      assignedKeyId: c.assignedKeyId || "",
      busyKeyIds: c.busyKeyIds || [],
    });
  }

  const snapshot = {
    ...normalizeOcrResult(raw.value, {
      image_key,
      model: raw.trace?.model || (canRunTwoTier ? (tier_used === "lite" ? liteModel : strongModel) : ocrModel) || "",
      key_label: raw.trace?.used_key_label || "",
      fallback_model_used: !!raw.trace?.fallback_model_used,
      tier_used,
      escalated_reason,
    }),
    prompt_version,
  };
  s.ocr_snapshot = snapshot;
  return {
    snapshot,
    cached: false,
    images: studentImages,
    trace: raw.trace,
    prompt_version,
  };
}
