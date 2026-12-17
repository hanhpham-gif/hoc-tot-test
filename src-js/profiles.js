import { APIError, clone, omit, text, now, unique } from "./core.js";
import { nodes, curriculum, effective, visible } from "./catalog.js";
import { publicPerson, pseudonym } from "./privacy.js";
const peek = (db, kind, id) =>
  db.peek ? db.peek(kind, id) : db.entity(kind, id);
export function effectiveGrade(s, role = "teacher") {
  if (s.final) return [s.final, "teacher"];
  const g = s.ai;
  return g &&
    !g.needs_review &&
    g.score != null &&
    (role === "teacher" || s.status === "feedback_ready")
    ? [g, "ai"]
    : [null, null];
}
const ascending = (a, b) =>
  a.created_at.localeCompare(b.created_at) ||
  (a.attempt_no || 1) - (b.attempt_no || 1) ||
  a.id.localeCompare(b.id);
export function collect(
  db,
  id,
  role = "teacher",
  since = "",
  until = "",
  prefiltered = null,
) {
  const submissions =
      prefiltered ?? db.view("submission").filter((s) => s.student_id === id),
    byId = new Map(submissions.map((s) => [s.id, s])),
    latest = new Map(),
    first = new Map();
  for (const s of [...submissions].sort(ascending)) {
    const [grade, source] = effectiveGrade(s, role);
    if (!grade) continue;
    const rubric = new Map(s.assignment_snapshot.rubric.map((r) => [r.id, r]));
    for (const row of grade.criteria || []) {
      const r = rubric.get(row.criterion_id);
      if (!r || row.score == null) continue;
      const origin = byId.get(row.source_submission_id) || s;
      if (origin.student_id !== id) continue;
      const key = s.assignment_id + "|" + r.id,
        day = origin.created_at.slice(0, 10);
      if ((since && day < since) || (until && day > until)) continue;
      const value = {
        key,
        submission_id: origin.id,
        latest_submission_id: s.id,
        assignment_id: s.assignment_id,
        assignment_title: s.assignment_title,
        criterion_id: r.id,
        question_id: r.question_id || "ALL",
        skill_id: r.skill_id,
        curriculum_ids: r.curriculum_ids || [],
        criterion:
          role === "teacher" ? r.criterion : "Tiêu chí đã được phản hồi",
        quote: row.evidence || "",
        feedback: row.feedback || "",
        score: row.score,
        max_points: r.max_points,
        source: row.source || source,
        assisted: !!origin.assisted,
        hint_count: origin.hint_count || 0,
        mode: s.assignment_snapshot?.mode || "practice",
        parent_id: origin.parent_id || null,
        created_at: origin.created_at,
        attempt_no: origin.attempt_no || 1,
      };
      if (!first.has(key)) first.set(key, value);
      latest.set(key, value);
    }
  }
  return {
    records: [...latest.values()],
    initial: [...first.values()],
    submissions,
  };
}
const METHOD =
  "Radar 2.0 tính năng lực có trọng số thời gian (bài mới nặng hơn bài cũ) và độ độc lập (kiểm tra tự làm 1,2×; luyện tập tự làm 1,0×; có gợi ý/sửa lại 0,55×). Mỗi tiêu chí của một đề chỉ tính một lần. Thiếu minh chứng để trống; tách riêng Kiến thức và Năng lực.";

function independenceWeight(r) {
  const independent = !r.assisted && !r.parent_id && !(r.hint_count > 0);
  if (!independent) return 0.55;
  return r.mode === "assessment" ? 1.2 : 1.0;
}

function weightedRatio(sortedNewestFirst, isCompetence = false) {
  if (!sortedNewestFirst.length) return null;
  const decay = isCompetence ? 0.85 : 0.92;
  const floor = isCompetence ? 0.35 : 0.5;
  let num = 0, den = 0;
  for (let i = 0; i < sortedNewestFirst.length; i++) {
    const r = sortedNewestFirst[i];
    if (!r.max_points || r.max_points <= 0) continue;
    const recency = Math.max(floor, Math.pow(decay, i));
    const w = r.max_points * independenceWeight(r) * recency;
    num += (r.score / r.max_points) * w;
    den += w;
  }
  return den ? Math.round((num / den) * 10000) / 10000 : null;
}

function plainRatio(rows) {
  const total = rows.reduce((n, r) => n + r.max_points, 0);
  return total
    ? Math.round((rows.reduce((n, r) => n + r.score, 0) / total) * 10000) / 10000
    : null;
}

export function radar(records, initial) {
  const groups = Object.fromEntries(
      Object.keys(nodes).map((k) => [k, new Map()]),
    ),
    before = Object.fromEntries(Object.keys(nodes).map((k) => [k, new Map()]));
  let unlinked = 0;
  function attach(row, dest) {
    const seen = new Set();
    for (let tag of row.curriculum_ids) {
      while (nodes[tag] && !seen.has(tag)) {
        seen.add(tag);
        dest[tag].set(row.key, row);
        tag = nodes[tag].parent_id;
      }
    }
    return !!seen.size;
  }
  for (const r of records) if (!attach(r, groups)) unlinked++;
  for (const r of initial) attach(r, before);
  const result = {};
  for (const k in nodes) {
    const sorted = [...groups[k].values()].sort(
      (a, b) => b.created_at.localeCompare(a.created_at) || b.attempt_no - a.attempt_no,
    );
    const isComp = nodes[k].kind === "competence";
    const indRows = sorted.filter((r) => !r.assisted && !r.parent_id && !(r.hint_count > 0));
    const assRows = sorted.filter((r) => r.assisted || r.parent_id || r.hint_count > 0);
    const distinctAssignments = unique(sorted.map((r) => r.assignment_id)).length;
    const independentAssignments = unique(indRows.map((r) => r.assignment_id)).length;
    const confidence =
      distinctAssignments >= 4 && independentAssignments >= 2
        ? "high"
        : distinctAssignments >= 2
          ? "medium"
          : sorted.length > 0
            ? "low"
            : "none";
    const ratioVal = weightedRatio(sorted, isComp);
    let trend = sorted.length < 2 ? "new" : "steady";
    let trendDelta = 0;
    if (sorted.length >= 2) {
      const splitAt = Math.min(3, Math.ceil(sorted.length / 2));
      const recentR = plainRatio(sorted.slice(0, splitAt));
      const olderR = plainRatio(sorted.slice(splitAt));
      if (recentR !== null && olderR !== null) {
        trendDelta = Math.round((recentR - olderR) * 10000) / 10000;
        if (trendDelta >= 0.08) trend = "up";
        else if (trendDelta <= -0.08) trend = "down";
      }
    }
    const indRatio = plainRatio(indRows);
    const assRatio = plainRatio(assRows);
    const independenceGap =
      indRatio !== null && assRatio !== null
        ? Math.round((assRatio - indRatio) * 10000) / 10000
        : null;
    result[k] = {
      ratio: ratioVal,
      raw_ratio: plainRatio(sorted),
      initial_ratio: plainRatio([...before[k].values()]),
      evidence_count: sorted.length,
      distinct_assignments: distinctAssignments,
      independent_count: indRows.length,
      independent_assignments: independentAssignments,
      revised_count: sorted.filter((r) => r.parent_id).length,
      confidence,
      trend,
      trend_delta: trendDelta,
      independent_ratio: indRatio,
      assisted_ratio: assRatio,
      independence_gap: independenceGap,
      evidence: sorted.map((r) => omit(r, ["key"])),
    };
  }
  if (result.KHTN) {
    result.KHTN.ratio = null;
    result.KHTN.initial_ratio = null;
  }
  return {
    version: curriculum.version,
    nodes: result,
    unlinked_count: unlinked,
    method: METHOD,
  };
}

export function diagnoseStudent(chart, skills = []) {
  const leafEntries = Object.entries(chart.nodes || {}).filter(
    ([k, v]) => v.ratio !== null && nodes[k] && !nodes[k].children?.length,
  );
  const knowledgeLeaves = leafEntries
    .filter(([k]) => nodes[k].kind === "knowledge")
    .map(([k, v]) => ({ id: k, title: nodes[k].title, ratio: v.ratio, confidence: v.confidence, independence_gap: v.independence_gap }))
    .sort((a, b) => a.ratio - b.ratio);
  const competenceLeaves = leafEntries
    .filter(([k]) => nodes[k].kind === "competence")
    .map(([k, v]) => ({ id: k, title: nodes[k].title, ratio: v.ratio, confidence: v.confidence, independence_gap: v.independence_gap }))
    .sort((a, b) => a.ratio - b.ratio);
  const observedSkills = (skills || [])
    .filter((s) => s.latest_ratio !== null)
    .map((s) => ({ id: s.id, name: s.name, ratio: s.latest_ratio }))
    .sort((a, b) => a.ratio - b.ratio);

  const weak_knowledge = knowledgeLeaves.filter((x) => x.ratio < 0.7).slice(0, 2);
  const weak_skills = observedSkills.filter((x) => x.ratio < 0.7).slice(0, 2);
  const strong_areas = [...knowledgeLeaves, ...competenceLeaves]
    .filter((x) => x.ratio >= 0.85)
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 2);
  const hintDependentNodes = leafEntries.filter(([, v]) => v.independence_gap !== null && v.independence_gap >= 0.25);

  if (!leafEntries.length && !observedSkills.length) {
    return {
      category: "insufficient",
      label: "Chưa đủ minh chứng",
      summary: "Học sinh chưa có đủ bài đã chấm để phân tích năng lực; cần hoàn thành bài khởi đầu.",
      weak_knowledge: [],
      weak_skills: [],
      strong_areas: [],
      recommended_difficulty: 1,
      hint_dependent: false,
    };
  }

  const avgKnow = knowledgeLeaves.length
    ? knowledgeLeaves.reduce((s, x) => s + x.ratio, 0) / knowledgeLeaves.length
    : null;
  const weakestKnow = knowledgeLeaves[0] || null;
  const weakestSkill = observedSkills[0] || null;
  const highConfStrong = leafEntries.length >= 2 &&
    leafEntries.every(([, v]) => v.ratio >= 0.85) &&
    leafEntries.some(([, v]) => v.confidence === "high" || v.confidence === "medium");

  if (hintDependentNodes.length > 0 && (!weakestKnow || weakestKnow.ratio >= 0.55)) {
    const sample = nodes[hintDependentNodes[0][0]]?.title || "nội dung gần đây";
    return {
      category: "hint_dependent",
      label: "Phụ thuộc gợi ý",
      summary: `Khi có gợi ý em đạt tốt hơn rõ rệt so với khi tự làm ở "${sample}". Nên luyện lại một bài tương tự không mở gợi ý để củng cố tự tin.`,
      weak_knowledge,
      weak_skills,
      strong_areas,
      recommended_difficulty: 2,
      hint_dependent: true,
    };
  }
  if (weakestKnow && weakestKnow.ratio < 0.65) {
    return {
      category: "knowledge_gap",
      label: "Cần củng cố kiến thức nền",
      summary: `Cần ôn lại kiến thức cốt lõi ở "${weakestKnow.title}" (${Math.round(weakestKnow.ratio * 100)}%)${weakestSkill && weakestSkill.ratio < 0.7 ? ` kết hợp rèn "${weakestSkill.name}" (${Math.round(weakestSkill.ratio * 100)}%)` : ""}.`,
      weak_knowledge,
      weak_skills,
      strong_areas,
      recommended_difficulty: 1,
      hint_dependent: false,
    };
  }
  if (weakestSkill && weakestSkill.ratio < 0.65 && (avgKnow === null || avgKnow >= 0.65)) {
    return {
      category: "skill_gap",
      label: "Yếu kỹ năng thao tác",
      summary: `${strong_areas[0] ? `Em đã nắm khá tốt "${strong_areas[0].title}" (${Math.round(strong_areas[0].ratio * 100)}%), nhưng ` : ""}hay mất điểm ở kỹ năng "${weakestSkill.name}" (${Math.round(weakestSkill.ratio * 100)}%). Nên tập trung luyện đúng thao tác này.`,
      weak_knowledge,
      weak_skills,
      strong_areas,
      recommended_difficulty: 1,
      hint_dependent: false,
    };
  }
  if (highConfStrong) {
    return {
      category: "ready_to_advance",
      label: "Vững nền tảng · Sẵn sàng mở rộng",
      summary: `Em đã đạt mức vững (${strong_areas.map((x) => `"${x.title}" ${Math.round(x.ratio * 100)}%`).join(", ")}); có thể chuyển sang bài tập vận dụng cao hoặc mở rộng.`,
      weak_knowledge,
      weak_skills,
      strong_areas,
      recommended_difficulty: 3,
      hint_dependent: false,
    };
  }
  return {
    category: "developing",
    label: "Đang phát triển đều",
    summary: weakestKnow
      ? `Tiến độ ổn định; tiếp tục luyện thêm "${weakestKnow.title}" (${Math.round(weakestKnow.ratio * 100)}%) để đạt mức tin cậy cao.`
      : "Tiến độ ổn định; tiếp tục hoàn thành thêm bài tự làm để tăng độ tin cậy của Radar.",
    weak_knowledge,
    weak_skills,
    strong_areas,
    recommended_difficulty: 2,
    hint_dependent: false,
  };
}
export const manualProfile = (db, id) =>
  db.entity("manual_profile", id) || {
    id,
    revision: 0,
    strengths: "",
    needs: "",
    goals: "",
    teaching_notes: "",
    skills: {},
  };
export function saveManual(db, id, p, actor) {
  if (!peek(db, "student", id))
    throw new APIError("Không tìm thấy học sinh.", 404);
  const previous = manualProfile(db, id);
  if (p.revision !== previous.revision)
    throw new APIError("Hồ sơ đã đổi. Tải lại trước khi sửa.", 409);
  const value = Object.fromEntries(
      ["strengths", "needs", "goals", "teaching_notes"].map((k) => [
        k,
        text(p[k] || "", 4000),
      ]),
    ),
    raw = p.skills || {},
    skills = {};
  if (
    !raw ||
    typeof raw !== "object" ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => !peek(db, "skill", k))
  )
    throw new APIError("Kỹ năng trong hồ sơ không hợp lệ.");
  for (const [k, r] of Object.entries(raw)) {
    if (
      !r ||
      !["auto", "needs_support", "building", "secure"].includes(r.level)
    )
      throw new APIError("Mức kỹ năng không hợp lệ.");
    const note = text(r.note || "", 1500);
    if (r.level !== "auto" && !note)
      throw new APIError("Ghi căn cứ cho mức kỹ năng do giáo viên nhận định.");
    skills[k] = { level: r.level, note };
  }
  Object.assign(value, {
    id,
    revision: previous.revision + 1,
    skills,
    updated_at: now(),
    source: "teacher",
  });
  db.put("manual_profile", value);
  db.event("manual_profile_updated", actor, id, {
    before: previous,
    after: value,
  });
  return value;
}
export function buildProfile(db, id, role = "teacher", since = "", until = "") {
  const student = peek(db, "student", id);
  if (!student) throw new APIError("Không tìm thấy học sinh.", 404);
  const { records, initial, submissions } = collect(db, id, role, since, until),
    skills = [];
  for (const skill of db.view("skill")) {
    const rows = records.filter((r) => r.skill_id === skill.id),
      attempts = new Map();
    for (const row of rows) {
      let v = attempts.get(row.submission_id);
      if (!v) {
        v = {
          score: 0,
          max: 0,
          assisted: row.assisted,
          assignment_id: row.assignment_id,
          created_at: row.created_at,
        };
        attempts.set(row.submission_id, v);
      }
      v.score += row.score;
      v.max += row.max_points;
    }
    const observed = [...attempts.values()].sort((a, b) =>
        a.created_at.localeCompare(b.created_at),
      ),
      independent = observed.filter((r) => !r.assisted),
      last = observed.at(-1),
      ratio = last ? last.score / last.max : null;
    let label = "Chưa đủ minh chứng";
    if (ratio !== null && ratio < 0.6) label = "Cần củng cố";
    else if (
      unique(independent.map((r) => r.assignment_id)).length >= 3 &&
      independent.slice(-3).every((r) => r.score / r.max >= 0.8)
    )
      label = "Ổn định ở dạng đã luyện";
    else if (observed.length >= 2) label = "Đã có minh chứng";
    skills.push({
      id: skill.id,
      name: skill.name,
      label,
      latest_ratio: ratio === null ? null : Math.round(ratio * 10000) / 10000,
      independent_count: independent.length,
      assisted_count: observed.length - independent.length,
      evidence: rows
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((r) => omit(r, ["key"])),
    });
  }
  const chart = radar(records, initial),
    diagnosis = diagnoseStudent(chart, skills),
    manual = manualProfile(db, id),
    done = new Set(submissions.map((s) => s.assignment_id)),
    targetDiff = diagnosis.recommended_difficulty || 1,
    available = db
      .view("assignment")
      .filter(
        (a) =>
          visible(a, student) &&
          effective(a).mode === "practice" &&
          !done.has(a.id),
      )
      .map(effective)
      .sort(
        (a, b) =>
          Math.abs((a.difficulty || 1) - targetDiff) -
            Math.abs((b.difficulty || 1) - targetDiff) ||
          a.difficulty - b.difficulty ||
          a.created_at.localeCompare(b.created_at) ||
          a.id.localeCompare(b.id),
      );
  const weak = new Set(
      Object.entries(chart.nodes)
        .filter(([, v]) => v.ratio !== null && v.ratio < 0.8)
        .map(([k]) => k),
    ),
    targets = new Set([
      ...Object.entries(manual.skills)
        .filter(([, v]) => v.level === "needs_support")
        .map(([k]) => k),
      ...skills
        .filter((s) => s.latest_ratio !== null && s.latest_ratio < 0.8)
        .map((s) => s.id),
    ]);
  let candidate =
    available.find((a) =>
      a.rubric.some((c) => (c.curriculum_ids || []).some((k) => weak.has(k))),
    ) || available.find((a) => a.target_skills.some((k) => targets.has(k)));
  const reason = candidate
    ? diagnosis.summary
    : "Chọn bài chưa làm để bổ sung minh chứng mới cho Radar năng lực.";
  candidate ||= available[0];
  const recommendation = candidate
    ? {
        assignment_id: candidate.id,
        title: candidate.title,
        reason,
        diagnosis_category: diagnosis.category,
        diagnosis_label: diagnosis.label,
      }
    : {
        title: "Cần bổ sung bài mới đã duyệt",
        reason: diagnosis.summary || "Giáo viên giao thêm bài để luyện tập và kiểm tra vận dụng.",
        diagnosis_category: diagnosis.category,
        diagnosis_label: diagnosis.label,
      };
  const timeline = [...submissions]
    .sort((a, b) => -ascending(a, b))
    .filter(
      (s) =>
        (!since || s.created_at.slice(0, 10) >= since) &&
        (!until || s.created_at.slice(0, 10) <= until),
    )
    .map((s) => {
      const [g, source] = effectiveGrade(s, role);
      return {
        ...Object.fromEntries(
          [
            "assignment_id",
            "assignment_title",
            "created_at",
            "attempt_no",
            "assisted",
            "hint_count",
            "status",
            "parent_id",
            "revised_question_ids",
          ].map((k) => [k, s[k] ?? null]),
        ),
        submission_id: s.id,
        score: g?.score ?? null,
        source,
      };
    });
  return {
    ...(role === "teacher"
      ? {
          manual_profile: manual,
          manual_history: db.events(id, "manual_profile_updated"),
        }
      : {}),
    student: publicPerson(db, student),
    skills,
    radar: chart,
    diagnosis,
    recommendation,
    timeline,
    period: { since, until },
    method_note: METHOD,
  };
}
export function learningContext(db, id) {
  const profile = buildProfile(db, id),
    manual = manualProfile(db, id);
  return {
    student_code: pseudonym(db, id),
    method: profile.method_note,
    skills: profile.skills.map((s) => ({
      skill_id: s.id,
      name: s.name,
      automatic_label: s.label,
      latest_ratio: s.latest_ratio,
      independent_count: s.independent_count,
      assisted_count: s.assisted_count,
      evidence: s.evidence.slice(0, 3),
    })),
    curriculum_evidence: Object.entries(profile.radar.nodes)
      .filter(([k, v]) => v.ratio !== null && !nodes[k].children?.length)
      .map(([k, v]) => ({
        id: k,
        name: nodes[k].title,
        ratio: v.ratio,
        independent_count: v.independent_count,
        revised_count: v.revised_count,
        evidence: v.evidence.slice(0, 2),
      })),
    teacher_notes: Object.fromEntries(
      [
        "revision",
        "strengths",
        "needs",
        "goals",
        "teaching_notes",
        "skills",
      ].map((k) => [k, manual[k]]),
    ),
    usage:
      "Chỉ cá nhân hóa phản hồi; điểm bài hiện tại phải theo rubric và bài làm.",
  };
}
const PENDING = new Set([
  "queued",
  "ai_error",
  "needs_review",
  "awaiting_teacher",
]);
export function learningPlan(db, id, prefiltered = null) {
  const student = peek(db, "student", id);
  if (!student || student.archived_at)
    throw new APIError("Không tìm thấy học sinh đang hoạt động.", 404);
  const { records, initial, submissions } = collect(
      db,
      id,
      "teacher",
      "",
      "",
      prefiltered,
    ),
    first = new Map(initial.map((r) => [r.key, r])),
    byId = new Map(submissions.map((s) => [s.id, s])),
    issues = [];
  let corrected = 0,
    declined = 0;
  for (const row of records) {
    if (!row.max_points || row.score == null) continue;
    const ratio = row.score / row.max_points,
      start = first.get(row.key);
    if (
      start &&
      start.latest_submission_id !== row.latest_submission_id &&
      start.max_points
    ) {
      const prev = start.score / start.max_points;
      if (prev < 0.8 && ratio >= 0.8) corrected++;
      else if (prev >= 0.8 && ratio < 0.8) declined++;
    }
    if (ratio >= 0.8 - 1e-8) continue;
    const confirmed = !!byId.get(row.latest_submission_id)?.final;
    issues.push({
      skill_id: row.skill_id,
      skill_name: peek(db, "skill", row.skill_id)?.name || row.skill_id,
      criterion_id: row.criterion_id,
      criterion: row.criterion,
      question_id: row.question_id,
      assignment_id: row.assignment_id,
      assignment_title: row.assignment_title,
      submission_id: row.latest_submission_id,
      ratio: Math.round(ratio * 10000) / 10000,
      score: row.score,
      max_points: row.max_points,
      feedback: row.feedback.slice(0, 500),
      source: confirmed ? "teacher" : "ai",
      is_confirmed: confirmed,
      created_at: row.created_at,
      first_ratio: start?.max_points
        ? Math.round((start.score / start.max_points) * 10000) / 10000
        : null,
    });
  }
  issues.sort(
    (a, b) =>
      Number(b.is_confirmed) - Number(a.is_confirmed) ||
      a.ratio - b.ratio ||
      a.created_at.localeCompare(b.created_at) ||
      a.skill_name.localeCompare(b.skill_name),
  );
  const priority_skills = unique(issues.map((r) => r.skill_id))
    .map((id) => {
      const rows = issues.filter((r) => r.skill_id === id);
      return {
        skill_id: id,
        skill_name: rows[0].skill_name,
        issue_count: rows.length,
        lowest_ratio: Math.min(...rows.map((r) => r.ratio)),
        confirmed_count: rows.filter((r) => r.is_confirmed).length,
      };
    })
    .sort(
      (a, b) =>
        b.confirmed_count - a.confirmed_count ||
        b.issue_count - a.issue_count ||
        a.lowest_ratio - b.lowest_ratio ||
        a.skill_name.localeCompare(b.skill_name),
    );
  const history = [...submissions]
    .sort((a, b) => -ascending(a, b))
    .slice(0, 8)
    .map((s) => {
      const [g, source] = effectiveGrade(s);
      return {
        submission_id: s.id,
        assignment_title: s.assignment_title || "",
        created_at: s.created_at,
        attempt_no: s.attempt_no || 1,
        status: s.status,
        assisted: !!s.assisted,
        submission_origin: s.submission_origin || "student",
        score: g?.score ?? null,
        max_score: s.assignment_snapshot.max_score || 0,
        source,
      };
    });
  const confirmed = records.filter(
    (r) => byId.get(r.latest_submission_id)?.final,
  ).length;
  const siChart = radar(records, initial);
  const siSkills = db.view("skill").map((sk) => {
    const rws = records.filter((r) => r.skill_id === sk.id);
    return { id: sk.id, name: sk.name, latest_ratio: plainRatio(rws) };
  });
  const siDiagnosis = diagnoseStudent(siChart, siSkills);
  return {
    student_id: id,
    alias: student.alias,
    class_name: student.class_name,
    diagnosis: {
      category: siDiagnosis.category,
      label: siDiagnosis.label,
      summary: siDiagnosis.summary,
      recommended_difficulty: siDiagnosis.recommended_difficulty,
    },
    priority_skills,
    issues,
    threshold: 0.8,
    evidence_count: records.length,
    corrected_criteria: corrected,
    declined_criteria: declined,
    pending_count: submissions.filter((s) => PENDING.has(s.status)).length,
    attempt_count: submissions.length,
    assignment_count: unique(submissions.map((s) => s.assignment_id)).length,
    confirmed_criteria: confirmed,
    provisional_criteria: records.length - confirmed,
    last_submitted_at:
      submissions
        .map((s) => s.created_at)
        .sort()
        .at(-1) || null,
    status_label: !records.length
      ? "Chưa đủ minh chứng"
      : issues.length
        ? "Có tiêu chí cần giáo viên xem"
        : "Có minh chứng; tiếp tục theo dõi",
    history,
    method_note:
      "Tiêu chí dưới 80% điểm được đánh dấu để giáo viên xem xét, không phải kết luận học lực. Kết quả AI chưa giáo viên duyệt chỉ là tạm thời. Mỗi tiêu chí cùng phiên bản đề chỉ tính lần nộp hiệu lực mới nhất.",
  };
}
export function classroomInsights(db, className = "") {
  const students = db
      .view("student")
      .filter(
        (s) => !s.archived_at && (!className || s.class_name === className),
      ),
    subsByStudent = new Map();
  for (const s of db.view("submission")) {
    let list = subsByStudent.get(s.student_id);
    if (!list) {
      list = [];
      subsByStudent.set(s.student_id, list);
    }
    list.push(s);
  }
  const plans = students.map((s) =>
      learningPlan(db, s.id, subsByStudent.get(s.id) || []),
    ),
    groups = new Map();
  for (const p of plans)
    for (const r of p.issues) {
      if (!groups.has(r.skill_id))
        groups.set(r.skill_id, {
          ids: new Set(),
          confirmed: new Set(),
          count: 0,
        });
      const g = groups.get(r.skill_id);
      g.ids.add(p.student_id);
      if (r.is_confirmed) g.confirmed.add(p.student_id);
      g.count++;
    }
  const skills = [...groups]
    .map(([k, v]) => ({
      skill_id: k,
      skill_name: peek(db, "skill", k)?.name || k,
      student_count: v.ids.size,
      confirmed_student_count: v.confirmed.size,
      criterion_count: v.count,
    }))
    .sort(
      (a, b) =>
        b.confirmed_student_count - a.confirmed_student_count ||
        b.student_count - a.student_count ||
        a.skill_name.localeCompare(b.skill_name),
    );
  const overview = plans
    .map((p) => ({
      ...omit(p, ["issues", "threshold", "history", "method_note"]),
      priority_skills: p.priority_skills.slice(0, 3),
    }))
    .sort(
      (a, b) =>
        b.pending_count - a.pending_count ||
        b.priority_skills.length - a.priority_skills.length ||
        a.alias.localeCompare(b.alias),
    );
  return {
    class_name: className,
    total_students: students.length,
    with_evidence: plans.filter((p) => p.evidence_count > 0).length,
    without_evidence: plans.filter((p) => !p.evidence_count).length,
    with_priority: plans.filter((p) => p.priority_skills.length).length,
    pending_count: plans.reduce((n, p) => n + p.pending_count, 0),
    skills,
    students: overview,
    method_note:
      "Thống kê chỉ tính tiêu chí có điểm; một học sinh được tính một lần cho mỗi kỹ năng. Dưới 80% là tín hiệu cần xem lại. Minh chứng AI chưa duyệt phải được giáo viên kiểm tra.",
  };
}

const GROUP_ORDER = ["weak", "average", "good", "excellent"];
function assignmentTargetedStudent(a, student) {
  if (!a || !student || !a.approved) return false;
  const d = a.delivery;
  if (!d || !d.published) return false;
  const gMatch = String(a.grade || "").match(/(?<!\d)([6-9])(?!\d)/)?.[1] || "";
  const cMatch = String(student.class_name || "").match(/^\s*([6-9])(?!\d)/)?.[1] || "";
  const inGrade = !gMatch || !cMatch || gMatch === cMatch;
  if (d.target === "all") return inGrade;
  if (d.target === "classes") return (d.classes || []).includes(student.class_name);
  if (d.target === "students") return (d.students || d.recipient_ids || []).includes(student.id);
  if (d.target === "groups") {
    return (d.recipient_ids || []).includes(student.id) ||
      ((d.groups || []).includes(student.support_group) &&
        ((d.classes || []).length ? d.classes.includes(student.class_name) : inGrade));
  }
  return false;
}
function isAssignmentClosed(a, nowMs = Date.now()) {
  const d = a?.delivery;
  if (!d || !d.published) return false;
  if (d.closed) return true;
  if (d.closes_at) {
    const t = Date.parse(d.closes_at);
    if (Number.isFinite(t) && t <= nowMs) return true;
  }
  return false;
}
export function computeStudentGroup(db, student, allAssignments = null, allSubmissions = null, nowMs = Date.now()) {
  const assignments = allAssignments || db.view("assignment");
  const subs = (allSubmissions || db.view("submission")).filter((x) => x.student_id === student.id);
  const latestGradedByAssignment = new Map();
  const submittedAssignmentIds = new Set();
  for (const sub of subs) {
    if (sub.assignment_id) submittedAssignmentIds.add(sub.assignment_id);
    const [g] = effectiveGrade(sub, "teacher");
    const maxPts = Number(sub.assignment_snapshot?.max_score || 10);
    if (g && Number.isFinite(Number(g.score)) && maxPts > 0) {
      const prev = latestGradedByAssignment.get(sub.assignment_id);
      if (!prev || (sub.created_at || "") >= (prev.created_at || "")) {
        const mode = sub.assignment_snapshot?.mode || "practice";
        const isAssisted = Boolean(sub.assisted || (sub.hint_count || 0) > 0 || sub.parent_id);
        const weight = mode === "assessment" ? 1.2 : isAssisted ? 0.7 : 1.0;
        latestGradedByAssignment.set(sub.assignment_id, {
          created_at: sub.created_at || "",
          score10: Math.max(0, Math.min(10, (Number(g.score) / maxPts) * 10)),
          weight,
          independent: mode === "assessment" || !isAssisted,
        });
      }
    }
  }
  const gradedList = [...latestGradedByAssignment.values()];
  const graded_count = gradedList.length;
  const totalWeight = gradedList.reduce((acc, x) => acc + x.weight, 0);
  const avg10 = graded_count && totalWeight > 0
    ? Math.round((gradedList.reduce((acc, x) => acc + x.score10 * x.weight, 0) / totalWeight) * 100) / 100
    : null;
  const hasIndependentTop = gradedList.some((x) => x.independent && x.score10 >= 8.0);

  let closed_targeted_count = 0;
  let missed_count = 0;
  for (const a of assignments) {
    if (!assignmentTargetedStudent(a, student)) continue;
    if (!isAssignmentClosed(a, nowMs)) continue;
    closed_targeted_count++;
    if (!submittedAssignmentIds.has(a.id)) missed_count++;
  }

  let baseGroup = student.support_group || "good";
  if (avg10 !== null) {
    if (avg10 >= 8.0) baseGroup = hasIndependentTop ? "excellent" : "good";
    else if (avg10 >= 6.5) baseGroup = "good";
    else if (avg10 >= 5.0) baseGroup = "average";
    else baseGroup = "weak";
  }

  let suggested_group = baseGroup;
  let attendance_warning = "";
  const lowCompletion =
    missed_count >= 2 ||
    (closed_targeted_count >= 2 && (closed_targeted_count - missed_count) / closed_targeted_count < 0.5);
  if (lowCompletion && missed_count > 0) {
    const idx = Math.max(0, GROUP_ORDER.indexOf(baseGroup));
    const stepped = GROUP_ORDER[Math.max(0, idx - 1)];
    // Capped at most "average" (Đạt) when missing >= 2 closed assignments or < 50% completion
    suggested_group = GROUP_ORDER.indexOf(stepped) > 1 ? "average" : stepped;
    attendance_warning = "Thiếu " + missed_count + " bài chưa nộp";
  }

  return {
    suggested_group,
    base_group: baseGroup,
    avg10,
    graded_count,
    missed_count,
    closed_targeted_count,
    attendance_warning,
    updated_at: new Date(nowMs).toISOString(),
  };
}
export function syncAutoStudentGroup(db, studentId, { forceUnlock = false, nowMs = Date.now() } = {}) {
  const s = db.entity("student", studentId);
  if (!s || s.archived_at) return null;
  const meta = computeStudentGroup(db, s, null, null, nowMs);
  const next = { ...s, auto_group_meta: meta };
  if (forceUnlock) next.support_group_manual = false;
  if (!next.support_group_manual) {
    next.support_group = meta.suggested_group;
  } else if (!next.support_group) {
    next.support_group = "good";
  }
  db.put("student", next);
  return { student: next, meta };
}
