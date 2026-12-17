import seed from "./seed.json" with { type: "json" };
import { classInScope } from './teaching-policy.js';
import { normalizeScoreStep } from '../public/frontend/core/review-model.js';
import {
  APIError,
  text,
  finite,
  boolean,
  unique,
  uid,
  now,
  requireList,
} from "./core.js";
export const curriculum = seed.curriculum;
export const nodes = {};
(function visit(node, parent = null, kind = null) {
  nodes[node.id] = { ...node, parent_id: parent, kind: node.kind || kind };
  for (const c of node.children || []) visit(c, node.id, node.kind || kind);
})(curriculum.tree);
export function tags(value = []) {
  if (value === null) return [];
  requireList(value, 4);
  if (value.some((id) => !nodes[id] || nodes[id].children?.length))
    throw new APIError("Chọn tối đa 4 biểu hiện ở tầng cuối của bản đồ KHTN.");
  return unique(value);
}
export function gradeLevel(v) {
  return String(v || "").match(/(?<!\d)(1[0-2]|[1-9])(?!\d)/)?.[1] || "";
}
export function inGrade(s, grade) {
  const g = gradeLevel(grade),
    c = String(s.class_name || "").match(/^\s*(1[0-2]|[1-9])(?!\d)/)?.[1];
  return !g || !c || g === c;
}
export function delivery(store, value, grade) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new APIError("Thông tin giao bài không hợp lệ.");
  const mode = value.mode,
    target = value.target || "all";
  if (mode != null && !["practice", "assessment"].includes(mode))
    throw new APIError("Chọn Bài tập hoặc Kiểm tra.");
  if (!["all", "classes", "students", "groups"].includes(target))
    throw new APIError("Chọn đối tượng giao bài.");
  const classes = unique(
      requireList(value.classes || [], 100).map((v) => text(v, 80, true)),
    ),
    students = unique(requireList(value.students || [])),
    groups = unique(requireList(value.groups || []));
  if (groups.some((g) => !["weak", "average", "good", "excellent"].includes(g)))
    throw new APIError("Nhóm hỗ trợ không hợp lệ.");
  if(value.closes_at&&!Number.isFinite(Date.parse(value.closes_at)))throw new APIError('Thời hạn nhận bài không hợp lệ.',400);
  if (students.some((id) => !store.entity("student", id)))
    throw new APIError("Có học sinh không tồn tại.");
  const published = boolean(value.published ?? false);
  if (
    published &&
    ((target === "classes" && !classes.length) ||
      (target === "students" && !students.length) ||
      (target === "groups" && !groups.length))
  )
    throw new APIError("Chọn ít nhất một lớp, nhóm hoặc học sinh nhận bài.");
  const recipient_ids = store
    .entities("student")
    .filter(
      (s) =>
        !s.archived_at &&
        ((target === "all" && inGrade(s, grade)) ||
          (target === "classes" && classes.includes(s.class_name)) ||
          (target === "students" && students.includes(s.id)) ||
          (target === "groups" &&
            groups.includes(s.support_group) &&
            (classes.length
              ? classes.includes(s.class_name)
              : inGrade(s, grade)))),
    )
    .map((s) => s.id);
  const reveal_results = "reveal_results" in value ? boolean(value.reveal_results) : (mode === "assessment" ? false : true);
  const rawLimit = value.time_limit_minutes;
  const time_limit_minutes =
    mode === "assessment" && rawLimit !== "" && rawLimit != null && Number(rawLimit) > 0
      ? Math.round(finite(Number(rawLimit), 1, 300))
      : 0;
  return {
    ...(mode ? { mode } : {}),
    published,
    reveal_results,
    time_limit_minutes,
    target,
    classes,
    students,
    groups,
    recipient_ids,
    assigned_at: now(),
    closes_at:
      value.closes_at
        ? new Date(value.closes_at).toISOString()
        : published && !("closes_at" in value)
          ? new Date(Date.now() + 7 * 86400000).toISOString()
          : null,
  };
}
export function visible(a, s) {
  if (!s || s.archived_at || !a.approved) return false;
  if(a.teaching_scope&&!classInScope(s.class_name,a.teaching_scope))return false;
  const d = a.delivery;
  if (!d) return inGrade(s, a.grade);
  if (!d.published || d.closed || d.closes_at&&Date.parse(d.closes_at)<=Date.now()) return false;
  // recipient_ids records the original audience, not a perpetual grant.
  // Group/class access follows current authorized roster membership.
  if (d.target === "all") return inGrade(s, a.grade);
  if (d.target === "classes") return (d.classes || []).includes(s.class_name);
  if (d.target === "groups") return (d.groups || []).includes(s.support_group) &&
    ((d.classes || []).length ? d.classes.includes(s.class_name) : inGrade(s, a.grade));
  if (d.target === "students") return (d.students || d.recipient_ids || []).includes(s.id);
  return false;
}
export function effective(a) {
  const mode = a.delivery?.mode || a.mode;
  const time_limit_minutes =
    mode === "assessment"
      ? Number(a.delivery?.time_limit_minutes || a.time_limit_minutes || 0)
      : 0;
  return {
    ...a,
    mode,
    time_limit_minutes,
    stage:
      mode === "practice"
        ? "practice"
        : a.stage === "practice"
          ? "post"
          : a.stage,
  };
}
export function normalizeRubric(store, rows, maxScore) {
  finite(maxScore, 0.01, 100, "Thang điểm");
  if (!Array.isArray(rows) || !rows.length || rows.length > 90)
    throw new APIError("Cần từ 1 đến 90 tiêu chí chấm.");
  const seen = new Set();
  const result = rows.map((r, i) => {
    if (!r || typeof r !== "object")
      throw new APIError("Tiêu chí không hợp lệ.");
    const id = text(r.id || "C" + (i + 1), 60, true),
      q = text(r.question_id || "ALL", 40, true);
    if (!/^[A-Za-z0-9_-]+$/.test(id) || seen.has(id))
      throw new APIError("Mã tiêu chí phải duy nhất.");
    seen.add(id);
    if (!/^[A-Za-z0-9._-]+$/.test(q))
      throw new APIError("Mã câu không hợp lệ.");
    if (!store.entity("skill", r.skill_id))
      throw new APIError("Chọn kỹ năng hợp lệ cho từng tiêu chí.");
    const depends_on = Array.isArray(r.depends_on)
      ? unique(
          r.depends_on
            .map((x) => text(x || "", 60))
            .filter((x) => /^[A-Za-z0-9_-]+$/.test(x) && x !== id),
        ).slice(0, 10)
      : [];
    return {
      id,
      question_id: q,
      curriculum_ids: tags(r.curriculum_ids),
      skill_id: r.skill_id,
      criterion: text(r.criterion || "", 1000, true),
      max_points: finite(r.max_points ?? r.points, 0.001, maxScore),
      ...(depends_on.length ? { depends_on } : {}),
    };
  });
  if (Math.abs(result.reduce((n, r) => n + r.max_points, 0) - maxScore) > 0.001)
    throw new APIError("Tổng điểm tiêu chí phải bằng thang điểm của bài.");
  return result;
}
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function stripPrefix(id, v) {
  return id === "ALL"
    ? v
    : v
        .replace(
          new RegExp(
            "^(?:Câu\\s+" + escapeRe(id) + "\\s*(?:[.:]|(?=[(\\[]))\\s*)+",
            "i",
          ),
          "",
        )
        .trim() || v;
}
export const HINT_GROUPS = ["support", "standard", "stretch"];
export function normalizeQuestionHints(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out = {};
  let total = 0;
  for (const g of HINT_GROUPS) {
    const arr = Array.isArray(raw[g])
      ? raw[g]
          .map((v) => text(v || "", 600))
          .filter(Boolean)
          .slice(0, 2)
      : [];
    if (arr.length) {
      out[g] = arr;
      total += arr.length;
    }
  }
  return total ? out : null;
}
export function hasAssignmentHints(a) {
  if (!a || typeof a !== "object") return false;
  if (Array.isArray(a.questions) && a.questions.some((q) => normalizeQuestionHints(q?.hints_by_group))) {
    return true;
  }
  return Array.isArray(a.hints) && a.hints.some((h) => String(h || "").trim());
}
export function questions(rows, question = "", answer = "") {
  if (rows == null)
    return [
      {
        id: "ALL",
        text: text(question, 30000, true),
        answer_key: text(answer, 30000),
      },
    ];
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 30)
    throw new APIError("Đề cần từ 1 đến 30 câu/phần.");
  const seen = new Set();
  const result = rows.map((r) => {
    const id = text(r.id || "", 40, true);
    if (!/^[A-Za-z0-9._-]+$/.test(id) || seen.has(id))
      throw new APIError("Mã câu phải khác nhau và dùng chữ không dấu.");
    seen.add(id);
    const grading_notes = text(r.grading_notes || "", 5000);
    const hints_by_group = normalizeQuestionHints(r.hints_by_group);
    const qImages = Array.isArray(r.images)
      ? r.images
          .filter((img) => img && typeof img === "object" && typeof img.id === "string" && /^[A-Za-z0-9_-]{2,80}$/.test(img.id))
          .slice(0, 3)
          .map((img) => ({
            id: img.id,
            name: text(img.name || "Hình minh họa", 160),
            caption: text(img.caption || "", 300),
          }))
      : [];
    const qLinks = Array.isArray(r.links)
      ? r.links
          .filter((lnk) => lnk && typeof lnk === "object" && typeof lnk.url === "string" && /^https?:\/\//i.test(lnk.url.trim()))
          .slice(0, 3)
          .map((lnk) => ({
            url: text(lnk.url.trim(), 1000),
            title: text(lnk.title || "Tài liệu / Video tham khảo", 180),
          }))
      : [];
    return {
      id,
      text: stripPrefix(id, text(r.text || "", 15000, true)),
      answer_key: stripPrefix(id, text(r.answer_key || "", 15000)),
      ...(grading_notes ? { grading_notes } : {}),
      ...(hints_by_group ? { hints_by_group } : {}),
      ...(qImages.length ? { images: qImages } : {}),
      ...(qLinks.length ? { links: qLinks } : {}),
      ...(r.points != null && r.points !== ""
        ? { points: finite(r.points, 0.01, 100) }
        : {}),
    };
  });
  if (
    result.reduce((n, q) => n + q.text.length + q.answer_key.length, 0) > 60000
  )
    throw new APIError("Tổng nội dung đề và đáp án vượt 60.000 ký tự.");
  return result;
}
export function composeAnswerKeyFromRubric(q, rubric = []) {
  const rows = (rubric || []).filter((r) => (r.question_id || "ALL") === q.id);
  const lines = rows.map((r) => {
    const pts = String(Math.round(Number(r.max_points || 0) * 10000) / 10000).replace(".", ",");
    return `- ${r.criterion} (${pts} điểm)`;
  });
  const notes = text(q.grading_notes || "", 5000);
  if (notes) lines.push(`Lưu ý chấm: ${notes}`);
  return lines.join("\n");
}
export const joined = (qs, key = "text") =>
  qs
    .filter((q) => q[key])
    .map((q) =>
      q.id === "ALL"
        ? q[key]
        : "Câu " + q.id + (/^[([]/.test(q[key]) ? " " : ". ") + q[key],
    )
    .join("\n\n");
export function checkRubric(qs, rows) {
  const ids = new Set(qs.map((q) => q.id));
  if (
    rows.some((r) => !ids.has(r.question_id)) ||
    qs.some((q) => !rows.some((r) => r.question_id === q.id))
  )
    throw new APIError(
      "Mỗi câu cần có tiêu chí chấm; mã câu trong rubric phải khớp đề.",
    );
}
export function suggestTags(value) {
  const stop = new Set(
      "cua cac cho voi trong mot nhung khi sau hay tinh cau diem bai theo bang tu va la ve co khong duoc nhu de ra tai sao".split(
        " ",
      ),
    ),
    norm = (s) =>
      new Set(
        (
          String(s)
            .toLowerCase()
            .normalize("NFD")
            .replace(/\p{M}/gu, "")
            .match(/[a-z0-9]{2,}/g) || []
        ).filter((w) => !stop.has(w)),
      ),
    query = norm(value),
    best = { knowledge: [0, null], competence: [0, null] };
  for (const [id, n] of Object.entries(nodes)) {
    if (n.children?.length) continue;
    const root = id.split(".")[0],
      kind = ["CHAT", "SONG", "NANG", "DAT"].includes(root)
        ? "knowledge"
        : ["NT", "TH", "VD"].includes(root)
          ? "competence"
          : null;
    if (!kind) continue;
    const words = norm(n.title + " " + (nodes[n.parent_id]?.title || "")),
      score = [...words].filter((w) => query.has(w)).length;
    if (score > best[kind][0]) best[kind] = [score, id];
  }
  return Object.values(best)
    .map((r) => r[1])
    .filter(Boolean);
}
export function inferSkillId(content, skills = []) {
  if (!Array.isArray(skills) || !skills.length) return "";
  const byId = (id) => skills.find((s) => s.id.toUpperCase() === id);
  const t = String(content || "").toLowerCase();
  if (/(?:đổi đơn vị|quy đổi|đơn vị đo|sang giờ|sang giây|sang mét|đổi\s+\d)/u.test(t) && byId("UNIT"))
    return byId("UNIT").id;
  if (/(?:tự kiểm tra|sửa lỗi|kiểm tra tính hợp lý|đối chiếu lại|phát hiện sai)/u.test(t) && byId("SELF"))
    return byId("SELF").id;
  if (/(?:công thức|đại lượng|mối quan hệ|định luật|nguyên lý|xác định dữ kiện|chọn công thức)/u.test(t) && byId("REL"))
    return byId("REL").id;
  if (/(?:phép tính|tính toán|thay số|tính được|tính tốc độ|tính quãng đường|tính thời gian|tính khối lượng|tính thể tích|tính áp suất|đáp số)/u.test(t) && byId("CALC"))
    return byId("CALC").id;
  return (byId("COMM") || skills[0]).id;
}
export function sanitizeRubric(db, rows, maxScore, qs = [], topic = "") {
  if (!Array.isArray(rows)) return normalizeRubric(db, rows, maxScore);
  const skills = db.entities("skill"),
    used = new Set();
  return normalizeRubric(
    db,
    rows
      .filter((r) => r && typeof r === "object")
      .map((r, i) => {
        let id =
          String(r.id || "C" + (i + 1)).replace(/[^A-Za-z0-9_-]/g, "") ||
          "C" + (i + 1);
        while (used.has(id)) id += "_" + (i + 1);
        used.add(id);
        const raw = String(r.skill_id || "")
            .trim()
            .toLowerCase(),
          skill =
            skills.find((s) => s.id.toLowerCase() === raw) ||
            skills.find((s) => s.name.toLowerCase() === raw) ||
            skills.find((s) => s.id === inferSkillId((r.criterion || "") + " " + (qs.find((q) => q.id === String(r.question_id ?? ""))?.text || ""), skills)) ||
            skills[0],
          clean = unique(
            (Array.isArray(r.curriculum_ids) ? r.curriculum_ids : []).filter(
              (k) => nodes[k] && !nodes[k].children?.length,
            ),
          ).slice(0, 4);
        const rawQid = String(r.question_id ?? (qs.length === 1 ? qs[0].id : "ALL"))
          .trim()
          .replace(/^Câu\s+/i, "")
          .replace(/[.:]+$/, "")
          .trim() || "ALL";
        return {
          ...r,
          id,
          question_id: rawQid,
          skill_id: skill?.id || "",
          curriculum_ids: clean.length
            ? clean
            : suggestTags(
                topic +
                  " " +
                  (r.criterion || "") +
                  " " +
                  (qs.find((q) => q.id === r.question_id)?.text || ""),
              ),
        };
      }),
    maxScore,
  );
}
export function materialRefs(store, value = {}) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !["question", "guide", "lesson"].includes(k))
  )
    throw new APIError("Danh sách tài liệu không hợp lệ.");
  const refs = {},
    details = {};
  let size = 0,
    count = 0;
  for (const type of ["question", "guide", "lesson"]) {
    const ids = requireList(value[type] || [], 8);
    if (unique(ids).length !== ids.length)
      throw new APIError("Không lặp lại tài liệu.");
    refs[type] = ids;
    details[type] = ids.map((id) => {
      const m = store.entity("material", id);
      if (!m || m.purpose !== type)
        throw new APIError("Tài liệu không tồn tại hoặc sai loại.", 404);
      size += m.size;
      count++;
      return Object.fromEntries(
        ["id", "name", "purpose", "mime_type", "size", "sha256"].map((k) => [
          k,
          m[k],
        ]),
      );
    });
  }
  if (size > 10 * 1024 * 1024 || count > 12)
    throw new APIError("Tổng tài liệu vượt giới hạn 10 MB hoặc 12 tệp.");
  return { refs, details };
}
export function assignment(store, p, old = {}, user = null) {
  const max = finite(p.max_score ?? 10, 0.01, 100),
    rubric = normalizeRubric(store, p.rubric, max),
    mode = p.mode || "practice",
    stage = p.stage || (mode === "practice" ? "practice" : "post");
  if (
    !["practice", "assessment"].includes(mode) ||
    !["practice", "pre", "post", "delayed"].includes(stage) ||
    (mode === "practice") !== (stage === "practice")
  )
    throw new APIError("Loại bài hoặc giai đoạn thực nghiệm không hợp lệ.");
  const difficulty = finite(p.difficulty ?? 1, 1, 3);
  if (!Number.isInteger(difficulty))
    throw new APIError("Độ khó phải là 1, 2 hoặc 3.");
  const rawTimeLimit = p.time_limit_minutes ?? old.time_limit_minutes ?? 0;
  const time_limit_minutes =
    mode === "assessment" && rawTimeLimit !== "" && rawTimeLimit != null && Number(rawTimeLimit) > 0
      ? Math.round(finite(Number(rawTimeLimit), 1, 300))
      : 0;
  const hints = requireList(p.hints || [], 3).map((v) => text(v, 1200, true)),
    target_skills = unique(
      p.target_skills?.length ? p.target_skills : rubric.map((r) => r.skill_id),
    );
  if (target_skills.some((id) => !store.entity("skill", id)))
    throw new APIError("Kỹ năng mục tiêu không hợp lệ.");
  let question = p.question || "",
    answer_key = p.answer_key || "",
    extra = {};
  if ("questions" in p) {
    const qs = questions(p.questions);
    if (
      unique(rubric.map((r) => r.question_id))
        .sort()
        .join("|") !==
      qs
        .map((q) => q.id)
        .sort()
        .join("|")
    )
      throw new APIError(
        "Rubric cần có tiêu chí cho mỗi câu và dùng đúng mã câu của đề.",
      );
    const syncedQs = qs.map((q) => {
      const qRows = rubric.filter((r) => r.question_id === q.id);
      const qPts = Math.round(qRows.reduce((n, r) => n + r.max_points, 0) * 10000) / 10000;
      const derivedKey = p.ssot_rubric || !q.answer_key
        ? composeAnswerKeyFromRubric(q, qRows)
        : q.answer_key;
      return {
        ...q,
        points: qPts || q.points,
        answer_key: derivedKey,
      };
    });
    extra.questions = syncedQs;
    question = joined(syncedQs);
    answer_key = joined(syncedQs, "answer_key");
  }
  const { refs, details } = materialRefs(
      store,
      p.materials ?? old.materials ?? {},
    ),
    share = boolean(p.share_question_files ?? old.share_question_files ?? true),
    grade = text(p.grade ?? "KHTN 7", 80, true);
  const audience =
    "delivery" in p
      ? delivery(store, p.delivery, grade)
      : old.delivery?.target === "all" && old.grade !== grade
        ? delivery(store, old.delivery, grade)
        : old.delivery;
  const actorId = text(user?.account_id || user?.id || "", 120);
  const actorName = text(user?.alias || user?.email || user?.id || "", 120);
  const isApproved = boolean(p.approved ?? false);
  const score_step = normalizeScoreStep(p.score_step ?? old.score_step ?? 0.25);
  const rawSubGroup = p.subject_group ?? old.subject_group ?? "auto";
  const subject_group = ["auto", "stem", "humanities", "language"].includes(rawSubGroup)
    ? rawSubGroup
    : "auto";
  return {
    ...extra,
    ...(old.teaching_scope_id?{teaching_scope_id:old.teaching_scope_id,teaching_scope:old.teaching_scope}:{}),
    ...(audience ? { delivery: audience } : {}),
    materials: refs,
    material_details: details,
    share_question_files: share,
    question_files: share ? details.question : [],
    id: old.id || uid("A"),
    title: text(p.title || "", 200, true),
    grade,
    topic: text(p.topic || "", 200),
    subject_group,
    score_step,
    question: text(question, 60000, true),
    answer_key: text(answer_key, 60000),
    rubric,
    max_score: max,
    approved: isApproved,
    mode,
    stage,
    difficulty,
    time_limit_minutes,
    hints,
    target_skills,
    version: (old.version || 0) + 1,
    created_at: old.created_at || now(),
    updated_at: now(),
    source: old.source || "teacher",
    created_by_id: old.created_by_id || actorId || "",
    created_by_name: old.created_by_name || actorName || "",
    updated_by_id: actorId || old.updated_by_id || "",
    updated_by_name: actorName || old.updated_by_name || "",
    approved_by_id: isApproved ? (actorId || old.approved_by_id || "") : (old.approved_by_id || ""),
    approved_by_name: isApproved ? (actorName || old.approved_by_name || "") : (old.approved_by_name || ""),
    approved_at: isApproved ? now() : (old.approved_at || null),
    authoring_source: text(p.authoring_source || old.authoring_source || "manual", 40),
    authoring_model: text(p.authoring_model ?? old.authoring_model ?? "", 120),
    authoring_key_label: text(p.authoring_key_label ?? old.authoring_key_label ?? "", 80),
    authoring_fallback_used: Boolean(p.authoring_fallback_used ?? old.authoring_fallback_used ?? false),
    authoring_at: p.authoring_at || old.authoring_at || null,
    hints_model: text(p.hints_model ?? old.hints_model ?? "", 120),
    hints_key_label: text(p.hints_key_label ?? old.hints_key_label ?? "", 80),
    hints_at: p.hints_at || old.hints_at || null,
  };
}
