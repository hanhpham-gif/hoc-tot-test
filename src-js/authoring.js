import {
  APIError,
  text,
  finite,
  requireList,
  unique,
  clone,
  uid,
  now,
  sha,
} from "./core.js";
import {
  materialRefs,
  questions,
  joined,
  normalizeRubric,
  sanitizeRubric,
  checkRubric,
  composeAnswerKeyFromRubric,
  normalizeQuestionHints,
  nodes,
} from "./catalog.js";
import { materialAttachments } from "./files.js";
import { modelJSON, modelText, parseAI } from "./ai.js";
import seed from "./seed.json" with { type: "json" };
import { carryoverAuthoringPolicy } from "./carryover-policy.js";
const hints = (v) =>
  requireList(v || [], 3)
    .map((v) => text(v, 1200))
    .filter(Boolean);
export function parseTaggedHints(rawText, qs = []) {
  const byId = new Map();
  const validIds = new Set((qs || []).map((q) => String(q.id)));
  const cleanId = (v) =>
    String(v || "")
      .trim()
      .replace(/^\[?\s*(?:CAU|CÂU|QUESTION)\s*[:.\-#\s]*/i, "")
      .replace(/[\]*:]+$/g, "")
      .trim();

  const textStr = String(rawText || "").replace(/\r\n?/g, "\n");
  const lines = textStr.split("\n");
  let curId = "";
  let curGroup = "";
  const buckets = new Map();

  const ensureBucket = (id) => {
    if (!buckets.has(id)) buckets.set(id, { support: [], standard: [], stretch: [] });
    return buckets.get(id);
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^```/.test(line)) continue;

    // Detect question header: [CAU:1], [Câu 1], ### Câu 1, **Câu 1:**
    const qMatch =
      line.match(/^\[\s*(?:CAU|CÂU|QUESTION)\s*[:.\-#\s]+([^\]]+)\]$/i) ||
      line.match(/^(?:#{1,4}\s*|\*{1,2})?(?:CÂU|CAU)\s+([A-Za-z0-9._-]+)(?:\*{1,2})?\s*[:.\-]?\s*$/i);
    if (qMatch) {
      curId = cleanId(qMatch[1]);
      curGroup = "";
      if (curId) ensureBucket(curId);
      continue;
    }

    // Detect tagged hint line: SUPPORT_1:, STANDARD_2:, STRETCH_1:, or Vietnamese labels
    const stripped = line.replace(/^[-*•]\s*/, "").replace(/^\*+/, "").replace(/\*+:/g, ":").replace(/:\*+/g, ":");
    const tagMatch = stripped.match(
      /^(SUPPORT|STANDARD|STRETCH|CỦNG\s*CỐ|CUNG\s*CO|CHUẨN|CHUAN|MỞ\s*RỘNG|MO\s*RONG)\s*[_\s.-]*(?:MỨC|MUC)?\s*([12])\s*\**\s*[:\-]\s*(.+)$/i,
    );
    if (tagMatch) {
      if (!curId && qs.length === 1) curId = String(qs[0].id);
      if (!curId) continue;
      const rawTag = tagMatch[1].toUpperCase().replace(/\s+/g, "");
      const group =
        rawTag.startsWith("SUP") || rawTag.startsWith("CỦNG") || rawTag.startsWith("CUNG")
          ? "support"
          : rawTag.startsWith("STR") || rawTag.startsWith("MỞ") || rawTag.startsWith("MO")
            ? "stretch"
            : "standard";
      const val = tagMatch[3].trim();
      if (val) {
        const b = ensureBucket(curId);
        const idx = Number(tagMatch[2]) - 1;
        b[group][idx] = val;
        curGroup = group;
      }
      continue;
    }

    // Multi-line continuation appended to last seen hint
    if (curId && curGroup) {
      const b = buckets.get(curId);
      const arr = b?.[curGroup];
      if (arr && arr.length) {
        arr[arr.length - 1] = (arr[arr.length - 1] + " " + line).trim();
      }
    }
  }

  for (const [id, b] of buckets.entries()) {
    const hbg = normalizeQuestionHints(b);
    if (hbg) {
      const matchedId = validIds.has(id) ? id : [...validIds].find((v) => v.toLowerCase() === id.toLowerCase()) || id;
      byId.set(matchedId, hbg);
    }
  }

  // Backward-compatible fallback if an older custom prompt returned JSON
  if (!byId.size) {
    try {
      const raw = parseAI(textStr);
      const list = Array.isArray(raw.question_hints)
        ? raw.question_hints
        : Array.isArray(raw.questions)
          ? raw.questions
          : Array.isArray(raw.items)
            ? raw.items
            : [];
      for (const item of list) {
        const qid = cleanId(item?.question_id || item?.id || "");
        const hbg = normalizeQuestionHints(item?.hints_by_group || item?.hints || item);
        if (qid && hbg) byId.set(qid, hbg);
      }
      if (!byId.size && raw && typeof raw === "object") {
        for (const [k, v] of Object.entries(raw)) {
          if (["question_hints", "questions", "items", "warnings"].includes(k)) continue;
          const qid = cleanId(k);
          const hbg = normalizeQuestionHints(v?.hints_by_group || v);
          if (qid && hbg) byId.set(qid, hbg);
        }
      }
    } catch {}
  }

  return byId;
}
export async function authoringRoute(c, path, p) {
  const match = path.match(/^\/api\/ai\/(import|suggest|rubric|revise|hints)$/);
  if (!match) return null;
  c.require("teacher");
  const operation = match[1],
    db = c.db;
  const { refs, details } = materialRefs(db, p.materials),
    grade = text(p.grade || "KHTN 7", 80, true),
    maxScore = finite(p.max_score ?? 10, 0.01, 100),
    qs = ["rubric", "revise", "hints"].includes(operation)
      ? questions(p.questions, p.question || "", p.answer_key || "")
      : [];
  let selected = p.selected_question_ids || [],
    instructions = text(p.instructions || "", 6000),
    rows = p.rubric || [],
    hasRubric = false;
  const notes = Object.fromEntries(
      Object.entries(p.question_instructions || {})
        .filter(([, v]) => typeof v === "string" && v.trim())
        .map(([k, v]) => [k, text(v, 3000)]),
    ),
    scope = p.scope || "auto";
  if (operation === "revise") {
    if (!selected.length && Object.keys(notes).length)
      selected = qs.filter((q) => notes[q.id]).map((q) => q.id);
    if (!instructions && Object.keys(notes).length)
      instructions = selected
        .filter((k) => notes[k])
        .map((k) => "Câu " + k + ": " + notes[k])
        .join("\n");
    requireList(selected, 30);
    if (
      !selected.length ||
      unique(selected).length !== selected.length ||
      selected.some((k) => !qs.some((q) => q.id === k))
    )
      throw new APIError("Chọn các câu cần chỉnh sửa.");
    if (!["auto", "question", "rubric", "both"].includes(scope))
      throw new APIError("Phạm vi chỉnh sửa không hợp lệ.");
    if (!instructions)
      throw new APIError("Nhập yêu cầu chỉnh sửa cho câu đã chọn.");
    if (scope !== "question") {
      if (Array.isArray(rows) && rows.some((r) => r?.criterion?.trim()))
        try {
          rows = normalizeRubric(db, rows, maxScore);
          checkRubric(qs, rows);
          hasRubric = true;
        } catch (e) {
          if (scope !== "auto") throw e;
          rows = [];
        }
      else rows = [];
    }
  }
  if (operation === "import" && !refs.question.length)
    throw new APIError("Tải tệp đề lên trước khi đọc bằng AI.");
  const topic = text(p.topic || "", 200),
    requirements = text(p.requirements || "", 6000),
    lessonText = text(p.lesson_text || "", 30000),
    count = finite(p.question_count ?? 3, 1, 30),
    difficulty = finite(p.difficulty ?? 1, 1, 3),
    mode = p.mode || "practice",
    targets = requireList(p.target_skills || []);
  if (
    operation === "suggest" &&
    !topic &&
    !requirements &&
    !lessonText &&
    !refs.lesson.length
  )
    throw new APIError("Nhập chủ đề, yêu cầu hoặc cung cấp nội dung bài học.");
  if (!Number.isInteger(count) || !Number.isInteger(difficulty))
    throw new APIError("Số câu và độ khó phải là số nguyên.");
  if (
    !["practice", "assessment"].includes(mode) ||
    targets.some((k) => !db.entity("skill", k))
  )
    throw new APIError("Loại bài hoặc kỹ năng mục tiêu không hợp lệ.");
  const data = {
    operation,
    grade,
    topic,
    max_score: maxScore,
    mode,
    target_skills: targets,
    difficulty,
    question_count: count,
    duration: text(p.duration || "", 80),
    audience: text(p.audience || "", 200),
    format: text(p.format || "", 200),
    requirements,
    lesson_text: lessonText,
    questions: qs,
    rubric: rows,
    answer_key: text(p.answer_key || "", 30000),
    hints: hints(p.hints),
    selected_question_ids: selected,
    question_instructions: notes,
    scope,
    instructions,
    materials: details,
    skills: db.entities("skill"),
    curriculum_leaves: Object.entries(nodes)
      .filter(([, v]) => !v.children?.length)
      .map(([id, v]) => ({ id, title: v.title })),
  };
  const promptKind = operation === "hints" ? "hints" : "authoring",
    template = (c.privateDb||db).get("prompt." + promptKind, seed.prompts[promptKind]),
    prompt = operation === "hints"
      ? template + "\n\nĐỀ BÀI CẦN TẠO GỢI Ý (" + grade + (topic ? " · " + topic : "") + "):\n" +
        qs.map((q) => {
          const qRubric = (rows || []).filter((r) => (r.question_id || "ALL") === q.id);
          return `[CAU:${q.id}]\nNội dung: ${q.text}` +
            (qRubric.length ? `\nÝ cần đạt (KHÔNG lộ đáp số): ` + qRubric.map((r) => r.criterion).join(" ; ") : "") +
            (q.grading_notes ? `\nLưu ý chấm: ${q.grading_notes}` : "");
        }).join("\n\n")
      : template + "\n\nDỮ LIỆU JSON CHO NHIỆM VỤ:\n" + JSON.stringify(data) + "\n\n" + carryoverAuthoringPolicy,
    run = {
      id: uid("AU"),
      ai_teacher_id:c.user.id,
      created_at: now(),
      operation,
      prompt_version: promptKind + "-" + sha(template).slice(0, 12),
      prompt_library_id: (c.privateDb||db).get("prompt.active." + promptKind, promptKind + "-original"),
      request: data,
      prompt,
      outcome: "failed",
    };
  const shortTitle = (max) => String(p.title || "").trim().replace(/\s+/g, " ").slice(0, max);
  try {
    const response = operation === "hints"
        ? await modelText(c, prompt, [], { task: "Tạo gợi ý: " + (shortTitle(60) || topic || grade), temperature: 0.3 })
        : await modelJSON(
            c,
            prompt,
            await materialAttachments(c, refs),
            { task: ({import:"Đọc đề từ tệp",suggest:"Soạn đề bằng AI",rubric:"Gắn Radar KHTN",revise:"Sửa câu bằng AI"}[operation]||operation) + (shortTitle(50)?": "+shortTitle(50):topic?": "+topic:"") },
          ),
      raw = response.value;
    run.response = raw;
    run.provider = response.trace;
    let result;
    if (operation === "hints") {
      const byId = parseTaggedHints(raw, qs);
      if (!byId.size)
        throw new APIError("AI chưa trả về đúng khuôn thẻ [CAU:...] cho gợi ý. Hãy kiểm tra lại mẫu prompt Tạo gợi ý hoặc thử bấm lại.");
      const updatedQs = qs.map((q) => ({
        ...q,
        ...(byId.has(q.id) ? { hints_by_group: byId.get(q.id) } : {}),
      }));
      result = {
        questions: updatedQs,
        hints_generated: byId.size,
        hints_model: text(response.trace?.model || "", 120),
        hints_key_label: text(response.trace?.used_key_label || "", 80),
        hints_at: now(),
      };
    } else if (operation === "import") {
      const out = questions(
        raw.questions,
        raw.question || "",
        raw.answer_key || "",
      );
      result = {
        questions: out,
        question: joined(out),
        answer_key: joined(out, "answer_key"),
        title: text(raw.title || "Đề nhập từ tài liệu", 200, true),
        warnings: text(raw.warnings || "", 3000),
      };
      if (raw.grade) result.grade = text(raw.grade, 80);
      if (raw.topic) result.topic = text(raw.topic, 200);
      if (Array.isArray(raw.rubric) && raw.rubric.length)
        try {
          const rubricSum = Math.round(
            raw.rubric.reduce((n, r) => {
              const v = Number(r?.max_points ?? r?.points);
              return n + (Number.isFinite(v) && v > 0 ? v : 0);
            }, 0) * 10000,
          ) / 10000;
          const qSum = Math.round(
            out.reduce((n, q) => {
              const v = Number(q?.points);
              return n + (Number.isFinite(v) && v > 0 ? v : 0);
            }, 0) * 10000,
          ) / 10000;
          const effectiveMax =
            rubricSum > 0 && rubricSum <= 100
              ? rubricSum
              : qSum > 0 && qSum <= 100
                ? qSum
                : maxScore;
          const rubric = sanitizeRubric(db, raw.rubric, effectiveMax, out, topic);
          checkRubric(out, rubric);
          result.rubric = rubric;
          result.max_score = effectiveMax;
          result.questions = result.questions.map((q) => {
            const qRows = rubric.filter((r) => r.question_id === q.id);
            const qPts = Math.round(qRows.reduce((n, r) => n + r.max_points, 0) * 10000) / 10000;
            return {
              ...q,
              points: qPts || q.points,
              answer_key: q.answer_key || composeAnswerKeyFromRubric(q, qRows),
            };
          });
          result.answer_key = joined(result.questions, "answer_key");
          result.target_skills = unique(rubric.map((r) => r.skill_id));
        } catch (e) {
          result.warnings += "\nLưu ý rubric tự động: " + e.message;
        }
      if (Array.isArray(raw.hints) && raw.hints.length <= 3)
        result.hints = hints(raw.hints);
    } else if (operation === "revise") {
      result = { questions: clone(qs), rubric: clone(rows) };
      if (scope !== "rubric" && raw.questions) {
        const changed = questions(raw.questions);
        if (
          changed
            .map((q) => q.id)
            .sort()
            .join("|") !== [...selected].sort().join("|")
        )
          throw new APIError(
            "AI chưa trả đúng các câu được chọn; chưa áp dụng thay đổi.",
          );
        const byId = new Map(changed.map((q) => [q.id, q]));
        if (scope === "question")
          for (const q of qs)
            if (byId.has(q.id)) byId.get(q.id).answer_key = q.answer_key;
        result.questions = qs.map((q) => byId.get(q.id) || q);
      } else if (!["rubric", "auto"].includes(scope))
        throw new APIError("AI chưa trả nội dung các câu được chọn.");
      if (scope !== "question") {
        if (hasRubric && (raw.rubric || scope !== "auto")) {
          const old = rows.filter((r) => selected.includes(r.question_id)),
            changed = sanitizeRubric(
              db,
              raw.rubric,
              old.reduce((n, r) => n + r.max_points, 0),
              result.questions,
              topic,
            );
          if (
            unique(changed.map((r) => r.question_id))
              .sort()
              .join("|") !== [...selected].sort().join("|")
          )
            throw new APIError("Rubric AI không khớp các câu đã chọn.");
          const retained = rows.filter(
              (r) => !selected.includes(r.question_id),
            ),
            used = new Set(retained.map((r) => r.id));
          for (const r of changed) {
            if (used.has(r.id)) r.id = uid("C");
            used.add(r.id);
          }
          result.rubric = normalizeRubric(
            db,
            [...retained, ...changed].sort(
              (a, b) =>
                qs.findIndex((q) => q.id === a.question_id) -
                qs.findIndex((q) => q.id === b.question_id),
            ),
            maxScore,
          );
        } else if (!hasRubric && raw.rubric)
          try {
            const candidate = sanitizeRubric(
              db,
              raw.rubric,
              maxScore,
              result.questions,
              topic,
            );
            checkRubric(result.questions, candidate);
            result.rubric = candidate;
          } catch {}
        if (scope === "rubric" && raw.questions) {
          const answers = questions(raw.questions);
          if (
            answers
              .map((q) => q.id)
              .sort()
              .join("|") !== [...selected].sort().join("|")
          )
            throw new APIError("Đáp án AI không khớp câu được chọn.");
          const byId = new Map(answers.map((q) => [q.id, q]));
          result.questions = qs.map((q) => {
            const upd = byId.get(q.id);
            if (!upd) return q;
            return {
              ...q,
              ...(upd.grading_notes !== undefined ? { grading_notes: upd.grading_notes } : {}),
              answer_key: upd.answer_key || composeAnswerKeyFromRubric(upd, result.rubric),
            };
          });
        }
      }
      result.hints = hints(raw.hints ?? p.hints);
      result.question = joined(result.questions);
      result.answer_key = joined(result.questions, "answer_key");
    } else {
      let out =
        operation === "suggest"
          ? questions(raw.questions, raw.question || "", raw.answer_key || "")
          : clone(qs);
      const rubric = sanitizeRubric(db, raw.rubric, maxScore, out, topic);
      if (operation === "rubric" && raw.questions) {
        const answers = questions(raw.questions);
        if (
          answers
            .map((q) => q.id)
            .sort()
            .join("|") !==
          out
            .map((q) => q.id)
            .sort()
            .join("|")
        )
          throw new APIError("AI trả đáp án thiếu hoặc thừa câu.");
        const byId = new Map(answers.map((q) => [q.id, q]));
        out = out.map((q) => {
          const upd = byId.get(q.id);
          return {
            ...q,
            ...(upd?.grading_notes ? { grading_notes: upd.grading_notes } : {}),
            answer_key: upd?.answer_key || composeAnswerKeyFromRubric({ ...q, grading_notes: upd?.grading_notes ?? q.grading_notes }, rubric),
          };
        });
      } else if (operation === "rubric" && out.length === 1)
        out[0].answer_key = text(raw.answer_key || "", 15000) || composeAnswerKeyFromRubric(out[0], rubric);
      checkRubric(out, rubric);
      out = out.map((q) => {
        const qRows = rubric.filter((r) => r.question_id === q.id);
        const qPts = Math.round(qRows.reduce((n, r) => n + r.max_points, 0) * 10000) / 10000;
        return {
          ...q,
          points: qPts || q.points,
          answer_key: q.answer_key || composeAnswerKeyFromRubric(q, qRows),
        };
      });
      result = {
        rubric,
        questions: out,
        question: joined(out),
        answer_key: joined(out, "answer_key"),
        hints: hints(raw.hints),
      };
      if (operation === "suggest") {
        if (out.length !== count)
          throw new APIError("AI chưa tạo đúng số câu yêu cầu.");
        Object.assign(result, {
          title: text(raw.title || "", 200, true),
          grade,
          topic,
          max_score: maxScore,
          mode,
          stage: mode === "practice" ? "practice" : "post",
          difficulty,
          target_skills: unique(rubric.map((r) => r.skill_id)),
        });
      }
    }
    const opSourceMap = {
      suggest: "ai_suggest",
      import: "ai_import",
      revise: "ai_revise",
      rubric: "ai_rubric",
      hints: "ai_hints",
    };
    Object.assign(result, {
      approved: false,
      materials: refs,
      material_details: details,
      authoring_run_id: run.id,
      ...(operation !== "hints" ? {
        authoring_source: opSourceMap[operation] || "ai",
        authoring_model: text(response.trace?.model || "", 120),
        authoring_key_label: text(response.trace?.used_key_label || "", 80),
        authoring_fallback_used: !!response.trace?.fallback_model_used,
        authoring_at: now(),
      } : {}),
      share_question_files:
        operation === "rubric" || (operation === "revise" && scope === "rubric")
          ? !!p.share_question_files
          : false,
      warnings: result.warnings || text(raw.warnings || "", 3000),
    });
    run.outcome = "proposed";
    run.proposal = result;
    return { data: operation === "suggest" ? { proposal: result } : result };
  } catch (e) {
    run.provider = e.trace || {};
    run.error =
      e instanceof APIError ? e.message : "Không xử lý được đề xuất AI.";
    return { status: e.status || 502, data: { error: run.error } };
  } finally {
    db.put("authoring_run", run);
    db.event("authoring_proposal", c.user.id, run.id, {
      operation,
      outcome: run.outcome,
    });
  }
}
