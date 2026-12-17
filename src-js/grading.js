import {
  APIError,
  text,
  finite,
  boolean,
  clone,
  unique,
  sha,
  now,
} from "./core.js";
import { effectiveGrade, learningContext, syncAutoStudentGroup } from "./profiles.js";
import { modelJSON, ModelError, configuredKeys } from "./ai.js";
import { submissionImages, materialAttachments } from "./files.js";
import { ensureOcrSnapshot } from "./ocr.js";
import seed from "./seed.json" with { type: "json" };
import { carryoverGradingPolicy, normalizedCarryoverNote } from "./carryover-policy.js";
export const CROSSED_OUT_GRADING_POLICY =
  "QUY TẮC BẮT BUỘC VỀ PHẦN HỌC SINH ĐÃ GẠCH BỎ:\n" +
  "- Mọi chữ, số, công thức hoặc kết quả nằm trong thẻ `[ĐÃ GẠCH BỎ: ...]` (hoặc nhìn thấy chắc chắn bị học sinh dùng bút gạch ngang/gạch chéo/xóa bỏ trên ảnh bài làm) là phần học sinh đã HỦY BỎ — tuy có ghi nhận trong minh chứng để giáo viên đối chiếu nhưng TUYỆT ĐỐI KHÔNG được tính vào bài làm và KHÔNG được dùng để cộng điểm.\n" +
  "- Khi đối chiếu ảnh bài làm, KHÔNG nhầm đường kẻ in sẵn của giấy (giấy ô li, giấy kẻ ngang, giấy chấm ngang — kể cả khi đường kẻ chạy ngang qua giữa thân chữ/số) là nét gạch bỏ; chỉ loại trừ khi chắc chắn có nét bút gạch bỏ.\n" +
  "- Nếu cùng một ý có 2 phần trả lời, chú ý kiểm tra xem phần phía trên có bị gạch bỏ hay không, nhưng KHÔNG nhầm với trường hợp học sinh viết tiếp hoặc bổ sung từ nội dung đang làm dở.\n" +
  "- Chỉ chấm điểm dựa trên phần bài làm còn hiệu lực (kết quả/bước giải học sinh giữ lại hoặc viết thay thế). Ví dụ: học sinh gạch bỏ `30km` và sửa thành `29 km` thì kết quả của học sinh là `29 km` (KHÔNG coi `29 km` là nháp dư thừa và KHÔNG công nhận `30km` đã gạch bỏ).\n" +
  "- Khi dữ liệu `ocr_snapshot.canonical_expressions` có mặt, đó là biểu thức đã biên dịch cơ học từ phân số 2D trên giấy học sinh sang ngoặc thứ tự phép tính tường minh (ví dụ `6 : ((8)/(60)) = 45` là 6 chia cho phân số 8/60); TUYỆT ĐỐI tuân theo thứ tự ngoặc này, không tự suy diễn thành `(6 : 8) / 60`.\n" +
  "- Trường `evidence` phải trích NGUYÊN VĂN tiếng Việt từ bản chép OCR (giữ nguyên cả công thức LaTeX `$...$` / `\\frac{...}{...}` nếu có), TUYỆT ĐỐI KHÔNG tự dịch hay chèn từ ngoại ngữ (như `atau`, `or`, `and`) và KHÔNG tự dàn phẳng phân số.";

function stripCrossedOut(txt) {
  return String(txt || "")
    .replace(/\[ĐÃ GẠCH BỎ:[^\]]*\]/gi, " ")
    .replace(/~~[^~]*~~/g, " ");
}

export function evidenceNorm(s) {
  let val = resolveInlineUncertain(s).toLocaleLowerCase();
  for (let pass = 0; pass < 8 && /\\frac\{([^{}]+)\}\{([^{}]+)\}/.test(val); pass++) {
    val = val.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "$1/$2");
  }
  return val
    .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^{}]*)\}/g, "$1")
    .replace(/\\(?:cdot|times)\b/g, "*")
    .replace(/\\div\b/g, "/")
    .replace(/\\(?:left|right)\b/g, "")
    .replace(/[$}{]/g, "")
    .replace(/[×⋅·]/g, "*")
    .replace(/÷/g, "/")
    .replace(/[−–]/g, "-")
    .replace(/(?<=\d)\s+(?=\d)/g, "")
    .replace(/(?<=\d)\s*x\s*(?=\d)/g, "*")
    .replace(/(?<=\d)\s+\.\s+(?=\d)/g, "*")
    .replace(/\s*([=*/+\-():,;])\s*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
export function evidenceMatches(value, source) {
  if (!String(value || "").trim()) return false;
  const src = evidenceNorm(source),
    compact = src.replace(/[\s.,;:]+/g, ""),
    match = (chunk) => {
      const ev = evidenceNorm(chunk),
        s = ev.replace(/[\s.,;:]+/g, "");
      return !ev || src.includes(ev) || (s.length >= 3 && compact.includes(s));
    };
  if (match(value)) return true;
  const parts = String(value)
    .split(/\.{2,}|…|\n+/)
    .map((s) => s.trim())
    .filter((s) => evidenceNorm(s).length >= 3);
  if (parts.length >= 2 && parts.every(match)) return true;
  const ev = evidenceNorm(value),
    nums = ev.match(/\d+(?:[.,]\d+)?/g) || [],
    sourceNums = new Set(src.match(/\d+(?:[.,]\d+)?/g) || []);
  if (nums.some((n) => !sourceNums.has(n))) return false;
  const opMap = { "/": "div", ":": "div", "*": "mul", "+": "add", "-": "sub" },
    ops = (s) =>
      [...s.matchAll(/(\d+(?:[.,]\d+)?)([*/:+\-])(\d+(?:[.,]\d+)?)/g)].map(
        (m) => JSON.stringify([m[1], opMap[m[2]], m[3]]),
      ),
    sourceOps = new Set(ops(src));
  if (ops(ev).some((op) => !sourceOps.has(op))) return false;
  const words = (ev.match(/[a-zà-ỹ0-9]+/g) || []).filter(
      (w) => w.length >= 2 || /^\d+$/.test(w),
    ),
    sourceWords = new Set(src.match(/[a-zà-ỹ0-9]+/g) || []);
  return (
    words.length >= 2 &&
    words.filter((w) => sourceWords.has(w)).length / words.length >= 0.78
  );
}
import { mathContradictions, resolveInlineUncertain, compileLatexMathToAscii } from "../public/frontend/core/review-math.js";
import { normalizeScoreStep, validScoreStep, isStemAssignment } from "../public/frontend/core/review-model.js";
export { mathValue, mathContradictions } from "../public/frontend/core/review-math.js";
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function conversionNote(value) {
  const valueText = String(value || "")
      .toLocaleLowerCase()
      .replace(/−/g, "-")
      .replace(/÷/g, ":"),
    lines = valueText.split("\n");
  for (const m of valueText.matchAll(
    /(?<!\d)(\d+(?:[.,]\d+)?)\s*(?:phút|phut|minutes?|min)(?![\p{L}\p{N}_])/gu,
  )) {
    const n = Number(m[1].replace(",", ".")),
      hours = n / 60;
    if (n <= 0 || n > 240 || hours >= 1) continue;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!/km\s*\/\s*h/.test(line)) continue;
      for (const op of line.matchAll(/[:/]\s*(0?[.,]\d+)(?!\d)/g)) {
        if (Math.abs(Number(op[1].replace(",", ".")) - hours) > 0.0015)
          continue;
        const prior = lines.slice(0, i + 1).join("\n"),
          minute = escape(m[1]),
          dec = escape(op[1]),
          end = "(?![\\p{L}\\p{N}_])";
        const direct = new RegExp(
            minute +
              "\\s*(?:phút|phut|minutes?|min)\\s*(?:=|→|->|:)\\s*(?:" +
              minute +
              "\\s*[:/]\\s*60\\s*=\\s*)?" +
              dec +
              "\\s*(?:giờ|gio|h)" +
              end,
            "u",
          ),
          prepared = new RegExp(
            "(?:^|[^\\p{L}\\p{N}_])(?:t|thời gian)\\s*=\\s*(?:" +
              minute +
              "\\s*[:/]\\s*60\\s*=\\s*)?" +
              dec +
              "\\s*(?:h|giờ|gio)" +
              end,
            "u",
          );
        if (
          direct.test(prior) ||
          prepared.test(prior) ||
          new RegExp("\\b" + minute + "\\s*[:/]\\s*60\\b").test(prior)
        )
          continue;
        return `Bài được nhận diện có phép chia cho ${op[1]} để tính km/h, nhưng chưa thấy trình bày bước đổi ${m[1]} phút = ${m[1]} : 60 ≈ ${op[1]} giờ. Cần kiểm tra ảnh gốc và xác nhận điểm trình bày theo rubric.`;
      }
    }
  }
  return null;
}
const VALID_VERDICTS = new Set(["PASS", "FAIL", "CARRY_OVER", "REVIEW", "PARTIAL"]);
const PREVENTATIVE_TIP_RX = /(?:tránh|đừng|khỏi|kẻo|hạn\s+chế|không\s+bị|chưa\s+bị|không\s+hề)\s+(?:viết\s+|ghi\s+|chép\s+|đổi\s+|tính\s+)?(?:nhầm|sai)[^.!?\n]*/giu;
const SLIP_ACK_RX = /(?:viết|ghi|chép)\s*nhầm|nhầm\s*(?:phân\s*số|chữ\s*số|con\s*số|số|đơn\s*vị|dấu|dòng|khi\s*đổi|ở\s*dòng|ở\s*bước|lẫn)|lỗi\s*(?:nhỏ|bút\s*sa)|bút\s*sa|châm\s*chước|(?:đổi|tính|thay)\s*(?:nhầm|sai)/iu;

function feedbackAcknowledgesError(feedback) {
  const cleaned = String(feedback || "").replace(PREVENTATIVE_TIP_RX, " ");
  return SLIP_ACK_RX.test(cleaned);
}

function extractContradictionSpan(err) {
  if (err?.span && typeof err.span === "string" && err.span.trim()) {
    return err.span.trim();
  }
  const start = err?.line?.indexOf(err.expression) ?? -1;
  if (start >= 0) {
    const tail = err.line.slice(start + err.expression.length);
    const rhs = tail.match(/^\s*=\s*[-+]?\d+(?:[.,/]\d+)?(?:\s*(?:\([^)]+\)|km\/h|m\/s|km|m|h|s|giờ|phút|kg|g|lít|ml))?(?![\p{L}\d])/iu);
    if (rhs) return (err.expression + rhs[0]).trim();
  }
  return "";
}
export function resolveVerdictScore(verdict, rawScore, maxPoints, step = 0.25) {
  const v = String(verdict || "").trim().toUpperCase();
  if (!VALID_VERDICTS.has(v)) return null;
  if (v === "PASS") return { verdict: v, score: maxPoints, needsReview: false, reason: "" };
  if (v === "FAIL") return { verdict: v, score: 0, needsReview: false, reason: "" };
  const s = normalizeScoreStep(step);
  if (v === "CARRY_OVER") {
    const carry = maxPoints >= s * 2 - 1e-9 ? s : 0;
    return { verdict: v, score: carry, needsReview: false, reason: "" };
  }
  if (v === "REVIEW") return { verdict: v, score: null, needsReview: true, reason: "" };
  if (rawScore == null || !Number.isFinite(Number(rawScore))) {
    return { verdict: v, score: null, needsReview: true, reason: "Trạng thái PARTIAL nhưng chưa có điểm thành phần hợp lệ." };
  }
  const num = Number(rawScore);
  const stepLabel = String(s).replace(".", ",");
  if (num < 0 || num > maxPoints + 1e-8 || !validScoreStep(num, s)) {
    return { verdict: v, score: null, needsReview: true, reason: `Điểm thành phần (${num}) không hợp lệ theo bước ${stepLabel}.` };
  }
  return { verdict: v, score: Math.round(num * 10000) / 10000, needsReview: false, reason: "" };
}
export function normalizeGrade(result, a, s = null, teacher = false) {
  if (!result || Array.isArray(result) || typeof result !== "object")
    throw new APIError("Kết quả chấm phải là một đối tượng.");
  let needs_review = teacher
    ? false
    : boolean(result.needs_review, "Cờ cần xem lại");
  const raw = result.criteria,
    rubric = new Map(a.rubric.map((r) => [r.id, r]));
  if (!Array.isArray(raw) || raw.length !== rubric.size)
    throw new APIError("Kết quả phải có đủ mỗi tiêu chí đúng một lần.");
  const seen = new Set(),
    reasons = [];
  let source = "";
  if (s) {
    source = (s.answer || "") + "\n" + Object.values(s.steps || {}).join("\n");
    if (s.image_file || s.image_files?.length) {
      const ocr = text(s.ocr_snapshot?.transcription || result.transcription || "", 100000);
      const readability = s.ocr_snapshot?.image_readability || result.image_readability;
      source += "\n" + ocr;
      if (!ocr.trim() || readability === "unreadable") {
        needs_review = true;
        reasons.push(
          "Chưa đọc được nội dung ảnh để xác minh; cần giáo viên chấm tay.",
        );
      }
    }
  }
  const scoreStep = normalizeScoreStep(a.score_step);
  const stemAudit = isStemAssignment(a);
  const criteria = raw.map((item) => {
    const id = item.criterion_id ?? item.id,
      r = rubric.get(id);
    if (!r || seen.has(id))
      throw new APIError("Kết quả chứa mã tiêu chí lạ hoặc lặp lại.");
    seen.add(id);
    let score = item.score;
    let verdict = null;
    if (!teacher && typeof item.verdict === "string" && item.verdict.trim()) {
      const resolved = resolveVerdictScore(item.verdict, item.score, r.max_points, scoreStep);
      if (resolved) {
        verdict = resolved.verdict;
        score = resolved.score;
        if (resolved.needsReview) needs_review = true;
        if (resolved.reason) reasons.push(id + ": " + resolved.reason);
      }
    }
    if (verdict === null) {
      if (score == null) {
        if (teacher)
          throw new APIError("Giáo viên cần nhập điểm cho mọi tiêu chí.");
        score = null;
        needs_review = true;
      } else score = finite(score, 0, r.max_points);
    }
    const resolvedSourceForEv = source ? resolveInlineUncertain(source) : "";
    let evidence = text(item.evidence || "", 2000);
    if (!teacher && evidence && resolvedSourceForEv) {
      if (/\batau\b/i.test(evidence) && !/\batau\b/i.test(resolvedSourceForEv) && /\bhoặc\b/i.test(resolvedSourceForEv)) {
        evidence = evidence.replace(/\batau\b/gi, "hoặc");
      }
    }
    const feedback = text(item.feedback || "", 1500);
    let reviewReason = "";
    let forgivenNote = "";
    const autoErrorSpans = [];
    const stemErrors = !teacher && stemAudit && evidence ? mathContradictions(evidence) : [];
    for (const err of stemErrors) {
      const sp = extractContradictionSpan(err);
      if (sp) autoErrorSpans.push(sp);
    }
    const resolvedSource = source ? resolveInlineUncertain(source) : "";
    const inSource = (x) => source.includes(x) || resolvedSource.includes(x);
    const validExplicitSpans = !teacher && evidence && source
      ? (Array.isArray(item.error_spans) ? item.error_spans.slice(0, 30) : []).filter(
          (x) => typeof x === "string" && x.trim() && x.length <= 1000 && evidence.includes(x) && inSource(x),
        )
      : [];
    if (!teacher && score !== null && score > 0) {
      if (!evidence || !evidenceMatches(evidence, source)) {
        needs_review = true;
        reviewReason = "Chưa đối chiếu được dẫn chứng trong bài làm gốc.";
        reasons.push("Chưa đối chiếu được dẫn chứng của " + id);
      } else if (stemAudit && stemErrors.length && score >= r.max_points * 0.75) {
        const e = stemErrors[0];
        const exprLabel = e.span || `${e.expression} = ${e.student_result}`;
        if (feedbackAcknowledgesError(feedback)) {
          // If AI kept FULL marks, show transparent forgiveness note; if AI already deducted partial points
          // (e.g. 1.5/2.0), keep the partial deduction as-is without misleading "châm chước giữ điểm" label.
          if (score >= r.max_points - 1e-9) {
            forgivenNote = `Đã xét & châm chước nhầm lẫn nhỏ: [${exprLabel}] (tính theo biểu thức ≈ ${e.computed}) — AI đã ghi nhận trong nhận xét và đề xuất giữ điểm bản chất.`;
          }
        } else {
          needs_review = true;
          reviewReason = `Phát hiện biểu thức sai/mâu thuẫn toán học: [${exprLabel}] (giá trị thực ≈ ${e.computed}) nhưng AI đang đề xuất điểm cao.`;
          reasons.push(
            `Phát hiện biểu thức sai toán học ở ${id}: [${exprLabel}] (giá trị thực ≈ ${e.computed}) nhưng AI vẫn cho điểm cao`,
          );
        }
      } else if (score >= r.max_points - 1e-9 && validExplicitSpans.length > 0 && feedbackAcknowledgesError(feedback)) {
        forgivenNote = `Đã xét & châm chước nhầm lẫn nhỏ: [${validExplicitSpans[0]}] — AI đã ghi nhận trong nhận xét và đề xuất giữ điểm bản chất.`;
      }
    }
    // Display-only metadata: never affects marks or evidence validation.
    const row = {
      criterion_id: id,
      score,
      evidence,
      feedback,
      ...(verdict ? { verdict } : {}),
      ...(reviewReason ? { review_reason: reviewReason } : {}),
      ...(forgivenNote ? { forgiven_note: forgivenNote } : {}),
    };
    const carryoverNote = !teacher && score !== null ? normalizedCarryoverNote(item.carryover_note) : "";
    if (carryoverNote) row.carryover_note = carryoverNote;
    if (!teacher && evidence && source) {
      row.evidence_positions = evidence.split(/\r?\n/).map(line => {
        const part = line.trim();
        if (!part) return null;
        let pos = source.indexOf(part);
        if (pos >= 0 && source.indexOf(part, pos + 1) < 0) return pos;
        pos = resolvedSource.indexOf(part);
        return pos >= 0 && resolvedSource.indexOf(part, pos + 1) < 0 ? pos : null;
      });
      const validExplicit = (Array.isArray(item.error_spans) ? item.error_spans.slice(0, 30) : []).filter(
        (x) => typeof x === "string" && x.trim() && x.length <= 1000 && evidence.includes(x) && inSource(x),
      );
      const validAuto = autoErrorSpans.filter(
        (x) =>
          typeof x === "string" &&
          x.trim() &&
          x.length <= 1000 &&
          evidence.includes(x) &&
          inSource(x) &&
          !validExplicit.some((ex) => ex.includes(x)),
      );
      row.error_spans = [...new Set([...validExplicit, ...validAuto])];
    }
    return row;
  });
  if (!teacher && s && stemAudit) {
    // A conversion warning must belong to the criterion's own evidence,
    // never every speed criterion in the submission. The full transcription
    // is also checked to avoid penalizing a conversion written elsewhere.
    const globalNote = conversionNote(source);
    if (globalNote) for (const row of criteria) {
      const r = rubric.get(row.criterion_id);
      const criterion = r.criterion.toLocaleLowerCase();
      if (!criterion.includes("km/h") ||
          !["tính", "tốc độ", "vận tốc", "trình bày"].some(x => criterion.includes(x))) continue;
      const note = conversionNote(row.evidence);
      if (!note || !evidenceMatches(row.evidence, source)) continue;
      const originalFeedback = row.feedback.toLocaleLowerCase();
      const acknowledgesMissing = /(?:thiếu|chưa|không)[^.!?\n]{0,120}(?:đổi|quy đổi|0[,.]25|sang giờ|ra giờ)/u.test(originalFeedback);
      // Keep a supported partial AI score when its own feedback already
      // acknowledges the missing step. Do not invent a deduction or assume
      // a full score excludes that step when the rubric combines multiple steps.
      if (row.score !== null) {
        const partial = row.score < r.max_points && acknowledgesMissing &&
          !mathContradictions(row.evidence).length;
        if (!partial) {
          row.score_before_review = row.score;
          row.score = null;
        }
      }
      row.feedback = text((row.feedback + " " + note).trim(), 1500);
      needs_review = true;
      reasons.push(row.criterion_id + ": bước đổi giờ chưa có minh chứng trong bản chép; " +
        (row.score !== null ? "giữ điểm AI tạm tính, giáo viên chỉ kiểm tra phần trình bày chưa đạt" : "chưa đủ căn cứ tách điểm thành phần; giáo viên xác nhận điểm trình bày"));
    }
  }
  let reason = text(result.reason || "", 1500);
  if (reasons.length) reason = [reason, ...reasons].filter(Boolean).join(" · ");
  if (needs_review && !reason)
    reason = "Bài cần giáo viên kiểm tra vì chưa đủ căn cứ chấm.";
  return {
    criteria,
    score: needs_review
      ? null
      : Math.round(criteria.reduce((n, r) => n + r.score, 0) * 10000) / 10000,
    feedback: text(result.feedback || "", 2500, true),
    needs_review,
    reason,
    ...(result.alternative_method ? { alternative_method: true } : {}),
  };
}
export function prepareRevision(db, parent, selected, studentId, a) {
  if (
    !parent ||
    parent.student_id !== studentId ||
    parent.assignment_id !== a.id
  )
    throw new APIError("Không tìm thấy bài trước của em.", 404);
  if (a.mode !== "practice" || parent.assignment_snapshot.mode !== "practice")
    throw new APIError(
      "Chỉ bài tập được nộp bổ sung; bài kiểm tra chờ giáo viên.",
      403,
    );
  const snapshot = clone(parent.assignment_snapshot),
    groups = unique(snapshot.rubric.map((r) => r.question_id || "ALL"));
  selected ??= groups;
  if (
    !Array.isArray(selected) ||
    !selected.length ||
    unique(selected).length !== selected.length ||
    selected.some((q) => !groups.includes(q))
  )
    throw new APIError("Chọn các câu trong bài trước để nộp bổ sung.");
  const partial = selected.length !== groups.length,
    [base, source] = effectiveGrade(parent, "student");
  if (partial) {
    const latest = db
      .entities("submission")
      .filter((s) => s.student_id === studentId && s.assignment_id === a.id)
      .sort(
        (a, b) =>
          (b.attempt_no || 1) - (a.attempt_no || 1) ||
          b.created_at.localeCompare(a.created_at) ||
          b.id.localeCompare(a.id),
      )[0];
    if (latest.id !== parent.id)
      throw new APIError(
        "Đã có lần nộp mới hơn. Mở lần mới nhất để bổ sung.",
        409,
      );
    if (
      !base ||
      base.criteria
        ?.map((r) => r.criterion_id)
        .sort()
        .join("|") !==
        snapshot.rubric
          .map((r) => r.id)
          .sort()
          .join("|") ||
      base.criteria.some((r) => r.score == null)
    )
      throw new APIError(
        "Bài trước cần có kết quả đầy đủ đã công bố để giữ điểm những câu không sửa.",
      );
  }
  return [
    snapshot,
    {
      revision_kind: partial ? "partial" : "full",
      revised_question_ids: selected,
      revision_base_grade: partial ? clone(base) : null,
      revision_base_source: partial ? source : null,
      revision_base_attempt: parent.attempt_no || 1,
    },
  ];
}
export function scopeAssignment(s) {
  const a = clone(s.assignment_snapshot);
  if (s.revision_kind === "partial") {
    a.rubric = a.rubric.filter((r) =>
      s.revised_question_ids.includes(r.question_id || "ALL"),
    );
    a.max_score =
      Math.round(a.rubric.reduce((n, r) => n + r.max_points, 0) * 10000) /
      10000;
  }
  return a;
}
export function mergeGrade(grade, s, source = "ai", teacher = false) {
  const result = clone(grade);
  for (const row of result.criteria)
    Object.assign(row, {
      source_submission_id: s.id,
      source,
      inherited: false,
    });
  if (s.revision_kind !== "partial") return result;
  const original = new Map(
      s.revision_base_grade.criteria.map((r) => [r.criterion_id, r]),
    ),
    selected = new Set(scopeAssignment(s).rubric.map((r) => r.id)),
    latest = new Map(result.criteria.map((r) => [r.criterion_id, r]));
  result.criteria = s.assignment_snapshot.rubric.map((c) => {
    let unchanged = !selected.has(c.id);
    if (teacher && unchanged)
      unchanged = ["score", "evidence", "feedback"].every(
        (k) => latest.get(c.id)?.[k] === original.get(c.id)?.[k],
      );
    if (unchanged) {
      const row = clone(original.get(c.id));
      return {
        ...row,
        source_submission_id: row.source_submission_id || s.parent_id,
        source: row.source || s.revision_base_source || "ai",
        inherited: true,
      };
    }
    return latest.get(c.id);
  });
  result.score =
    result.needs_review || result.criteria.some((r) => r.score == null)
      ? null
      : Math.round(result.criteria.reduce((n, r) => n + r.score, 0) * 10000) /
        10000;
  return result;
}
export function enqueue(db, id, force = false, actor = "system", opts = {}) {
  const s = db.entity("submission", id);
  if (!s) throw new APIError("Không tìm thấy bài nộp.", 404);
  const job = s.grading_job || {};
  if (
    job.state === "running" ||
    (!force && ["queued", "retrying", "waiting_key"].includes(job.state))
  )
    return s;
  if (!force && !["queued", "ai_error"].includes(s.status))
    throw new APIError(
      "Bài đã có kết quả. Dùng chấm lại để tạo lượt mới.",
      409,
    );
  if (force && opts.syncAssignment !== false && s.revision_kind !== "partial") {
    const latestA = db.entity("assignment", s.assignment_id);
    if (latestA && (latestA.version || 1) > (s.assignment_snapshot?.version || 1)) {
      s.assignment_snapshot = clone(latestA);
      s.assignment_title = latestA.title;
    }
  }
  s.grading_job = {
    state: "queued",
    attempts: 0,
    due: 0,
    force,
    force_ocr: !!opts.forceOcr,
    actor,
  };
  if (!s.final) s.status = "queued";
  for (const k of ["error", "error_code", "teacher_action"]) delete s[k];
  db.put("submission", s);
  return s;
}
export async function gradeSubmission(c, s) {
  const db = c.db,
    job = s.grading_job || {},
    a = scopeAssignment(s),
    started = Date.now(),
    run = {
      model: db.get("model", "gemini-3.6-flash"),
      assignment_version: a.version,
      requested_by: job.actor || "gemini",
      ai_teacher_id:c.aiTeacherId||c.user.id,
      regrade: !!job.force,
      outcome: "failed",
    };
  try {
    if(c.aiOwnerError)throw c.aiOwnerError;
    const before = learningContext(db, s.student_id),
      promptDb = c.privateDb || db,
      ocrModel = promptDb.get("ocr_model", "") || null,
      gradingModel = promptDb.get("grading_model", "") || null;
    const hasImages = !!(s.image_file || s.image_files?.length);
    let currentStage = hasImages ? "ocr" : "grade";
    s.grading_stage = hasImages ? "ocr_running" : "grade_running";
    // Phase 1: Question-Aware, Answer-Blind OCR (cached by image_key; skipped for text-only submissions)
    const ocrRun = await ensureOcrSnapshot(c, s, {
      forceOcr: !!job.force_ocr,
      ocrModel,
      assignment: a,
    });
    currentStage = "grade";
    s.grading_stage = "grade_running";
    if (ocrRun) {
      run.ocr = {
        cached: ocrRun.cached,
        model: ocrRun.snapshot.ocr_model,
        has_drawing: ocrRun.snapshot.has_drawing,
        image_readability: ocrRun.snapshot.image_readability,
        prompt_version: ocrRun.prompt_version,
      };
    }
    // Only attach student images to Phase 2 when drawings/diagrams exist.
    let studentImages = [];
    if (ocrRun?.snapshot?.has_drawing) {
      studentImages = ocrRun.images || (await submissionImages(c, s));
    }
    const questionNotes = (a.questions || [])
      .filter((q) => q.grading_notes)
      .map((q) => ({ id: q.id, grading_notes: q.grading_notes }));
    const input = {
      assignment: {
        ...Object.fromEntries(
          [
            "id",
            "version",
            "grade",
            "topic",
            "question",
            "rubric",
            "answer_key",
            "max_score",
          ].map((k) => [k, a[k]]),
        ),
        ...(questionNotes.length ? { grading_notes: questionNotes } : {}),
      },
      student_work: {
        answer: s.answer,
        steps: s.steps,
        image_count: (s.image_files?.length || (s.image_file ? 1 : 0)),
        ...(ocrRun?.snapshot
          ? {
              ocr_snapshot: {
                image_readability: ocrRun.snapshot.image_readability,
                transcription: resolveInlineUncertain(ocrRun.snapshot.transcription),
                expressions: (ocrRun.snapshot.expressions || []).map(resolveInlineUncertain),
                canonical_expressions: (ocrRun.snapshot.expressions || [])
                  .map((expr) => compileLatexMathToAscii(resolveInlineUncertain(expr)))
                  .filter(Boolean),
                has_drawing: !!ocrRun.snapshot.has_drawing,
                diagrams: ocrRun.snapshot.diagrams || "",
              },
            }
          : {}),
      },
      personalization: before,
      revision: s.parent_id
        ? {
            kind: s.revision_kind || "full",
            question_ids: s.revised_question_ids || [],
            previous_feedback: (s.revision_base_grade?.criteria || []).filter(
              (r) => a.rubric.some((c) => c.id === r.criterion_id),
            ),
            instruction:
              "Chỉ chấm các tiêu chí trong assignment.rubric bằng bài/ảnh MỚI. Phần mềm giữ điểm các câu khác.",
          }
        : null,
    };
    // Phase 1.5: Deterministic JS Math Audit on both typed answers & OCR transcription/expressions
    if (isStemAssignment(a)) {
      const mathSource = [
        s.answer,
        ...Object.values(s.steps || {}),
        stripCrossedOut(ocrRun?.snapshot?.transcription),
        ...(ocrRun?.snapshot?.expressions || []).map(stripCrossedOut),
      ]
        .filter(Boolean)
        .join("\n");
      const issues = mathContradictions(mathSource);
      if (issues.length) input.math_verification = { contradictions: issues };
    }
    const refs = a.materials || {},
      reference = await materialAttachments(c, {
        question: a.share_question_files ? refs.question || [] : [],
        guide: refs.guide || [],
      }),
      images = [...studentImages, ...reference];
    input.reference_documents = reference.map((f) => f.label);
    const template = promptDb.get("prompt.grading", seed.prompts.grading),
      templateHash = sha(template),
      version = "grading-" + templateHash.slice(0, 12),
      prompt =
        template +
        "\n\nDỮ LIỆU JSON CHO NHIỆM VỤ:\n" +
        JSON.stringify(input) +
        "\n\n" +
        seed.presentation_policy +
        "\n\nBỔ SUNG ĐỊNH DẠNG HIỂN THỊ (không thay đổi quy tắc chấm hay điểm): Trong mỗi phần tử criteria, bổ sung error_spans là mảng chuỗi. Mỗi chuỗi là đoạn SAI hoặc đoạn VIẾT NHẦM trên cùng một dòng được chép nguyên văn liên tục từ chính evidence và bài làm, giữ nguyên số, dấu, khoảng trắng và đơn vị (kể cả lỗi viết nhầm nhỏ / bút sa đã được châm chước giữ điểm, bắt buộc vẫn đưa vào error_spans để giao diện đánh dấu cho giáo viên thấy). Chỉ chọn đoạn sai/viết nhầm cụ thể; không đánh dấu cả minh chứng nếu chỉ sai một phần, không đánh dấu nội dung thiếu hoặc chưa chắc chắn, không đánh dấu bước đúng bị kéo theo nếu biểu điểm công nhận. Không có đoạn sai/viết nhầm xác định thì trả []. Không thay đổi score vì mục đích tô màu." + "\n\n" + carryoverGradingPolicy + "\n\n" + CROSSED_OUT_GRADING_POLICY;
    Object.assign(run, {
      grading_mode: studentImages.length ? "multimodal" : "text_only",
      prompt_version: version,
      prompt_library_id: promptDb.get("prompt.active.grading", "grading-original"),
      prompt_sha256: sha(prompt),
      profile_before: before,
      request: {
        prompt,
        template_sha256: templateHash,
        input,
        images: images.map((img, i) => ({
          page: i + 1,
          mime_type: img.mime_type,
          sha256: sha(img.base64),
        })),
      },
    });
    const raw = await modelJSON(c, prompt, images, {
      temperature: 0,
      task: "2. Chấm bài: " + (s.student_alias || s.student_id || "HS") + " · " + (a.title || "Bài tập"),
      overrideModel: gradingModel,
      assignedKeyId: c.assignedKeyId || "",
      busyKeyIds: c.busyKeyIds || [],
    });
    run.response = { parsed: raw.value, provider: raw.trace };
    const grade = mergeGrade(normalizeGrade(raw.value, a, s), s),
      actual = raw.trace.model;
    grade.model = text(actual || "", 120);
    grade.key_label = text(raw.trace?.used_key_label || "", 80);
    grade.fallback_model_used = !!raw.trace?.fallback_model_used;
    grade.graded_at = now();
    s.ai = grade;
    s.grading_stage = "completed";
    for (const k of ["error", "error_code", "failed_stage"]) delete s[k];
    s.teacher_action = grade.needs_review
      ? "Cần giáo viên chấm tay / xác minh: " + grade.reason
      : grade.alternative_method
        ? "Học sinh giải theo cách khác đáp án chuẩn (AI đã xác minh đúng) — giáo viên có thể xem nhanh."
        : "Đã có báo cáo AI theo tiêu chí. Giáo viên có thể kiểm tra và sửa.";
    s.model = actual;
    s.prompt_version = version;
    s.ai_latency_ms = Date.now() - started;
    s.status = s.final
      ? "finalized"
      : grade.needs_review
        ? "needs_review"
        : db.get("auto_feedback", true) && a.approved && a.mode === "practice"
          ? "feedback_ready"
          : "awaiting_teacher";
    db.put("submission", s);
    try { syncAutoStudentGroup(db, s.student_id); } catch {}
    const after = learningContext(db, s.student_id);
    Object.assign(run, {
      model: actual,
      latency_ms: s.ai_latency_ms,
      grade,
      outcome: "completed",
      profile_after: after,
      profile_changes: after.skills
        .filter(
          (x) =>
            JSON.stringify(x) !==
            JSON.stringify(
              before.skills.find((y) => y.skill_id === x.skill_id),
            ),
        )
        .map((x) => ({
          skill_id: x.skill_id,
          name: x.name,
          before: before.skills.find((y) => y.skill_id === x.skill_id) || null,
          after: x,
        })),
      curriculum_changes: after.curriculum_evidence
        .filter(
          (x) =>
            JSON.stringify(x) !==
            JSON.stringify(
              before.curriculum_evidence.find((y) => y.id === x.id),
            ),
        )
        .map((x) => ({
          id: x.id,
          before: before.curriculum_evidence.find((y) => y.id === x.id) || null,
          after: x,
        })),
      profile_update_rule:
        "Tự tổng hợp điểm và minh chứng hợp lệ; điểm giáo viên ưu tiên. Đề xuất của AI chưa tự ghi vào ghi chú giáo viên.",
    });
  } catch (e) {
    const message =
        e instanceof APIError
          ? e.message
          : "Không xử lý được dữ liệu trả về; bài vẫn được lưu.",
      code =
        e.code ||
        (e instanceof APIError ? "invalid_response" : "processing_error");
    Object.assign(run, {
      latency_ms: Date.now() - started,
      error: message,
      error_code: code,
      outcome: "failed",
    });
    if (e.trace) run.response = { provider: e.trace };
    const failedStage = s.grading_stage === "ocr_running" ? "ocr" : "grade";
    s.grading_stage = failedStage === "ocr" ? "ocr_error" : "grade_error";
    s.failed_stage = failedStage;
    run.failed_stage = failedStage;
    s.error = message;
    s.error_code = code;
    if (!s.final) s.status = "ai_error";
    s.teacher_action =
      "AI chưa chấm được. Giáo viên kiểm tra kết nối/kết quả hoặc chấm tay.";
    db.put("submission", s);
  }
  db.event("ai_run", "gemini", s.id, run);
  return s;
}
