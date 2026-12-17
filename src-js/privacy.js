import { omit, fingerprint, sha } from "./core.js";
const peek = (db, kind, id) =>
  db.peek ? db.peek(kind, id) : db.entity(kind, id);
export const pseudonym = (db, id, prefix = "HS") =>
  prefix +
  sha(db.get("research_salt", "local") + String(id))
    .slice(0, 12)
    .toUpperCase();
export function publicPerson(db, value, teacher = false) {
  const result = omit(value, [
    "code_hash",
    "password_hash",
    "password_salt",
    "salt",
  ]);
  if (teacher) result.record_revision = fingerprint(value);
  else {
    delete result.support_group;
    delete result.support_group_manual;
    delete result.auto_group_meta;
    delete result.teacher_note;
  }
  if ("condition" in value) result.research_code = pseudonym(db, value.id);
  return result;
}
export function safeAssignment(db, a) {
  const result = omit(a, [
    "answer_key",
    "hints",
    "rubric",
    "delivery",
    "materials",
    "material_details",
    "questions",
    "authoring_run_id",
    "share_question_files",
    "authoring_source",
    "authoring_model",
    "authoring_key_label",
    "authoring_fallback_used",
    "authoring_at",
    "hints_model",
    "hints_key_label",
    "hints_at",
    "created_by_id",
    "created_by_name",
    "updated_by_id",
    "updated_by_name",
    "approved_by_id",
    "approved_by_name",
    "approved_at",
  ]);
  result.rubric = a.rubric.map((r) => ({
    id: r.id,
    question_id: r.question_id || "ALL",
    curriculum_ids: r.curriculum_ids || [],
    skill_id: r.skill_id,
    criterion: peek(db, "skill", r.skill_id)?.name || "Kỹ năng",
    max_points: r.max_points,
  }));
  result.assigned_at = a.delivery?.assigned_at || null;
  result.closes_at = a.delivery?.closes_at || null;
  result.time_limit_minutes = (a.delivery?.mode || a.mode) === "assessment" ? Number(a.delivery?.time_limit_minutes || a.time_limit_minutes || 0) : 0;
  result.reveal_results = a.mode === "assessment" ? Boolean(a.delivery?.reveal_results) : true;
  result.hint_count_available = (a.hints || []).length;
  const pubQs = Array.isArray(a.questions)
    ? a.questions.map((q) => {
        const hbg = q?.hints_by_group || null;
        const maxLevels = hbg
          ? Math.max(
              0,
              ...["support", "standard", "stretch"].map((g) =>
                Array.isArray(hbg[g]) ? hbg[g].filter(Boolean).length : 0,
              ),
            )
          : 0;
        return {
          id: q.id,
          text: q.text,
          ...(q.points != null ? { points: q.points } : {}),
          ...(Array.isArray(q.images) && q.images.length ? { images: q.images } : {}),
          ...(Array.isArray(q.links) && q.links.length ? { links: q.links } : {}),
          hint_levels: Math.min(2, maxLevels),
        };
      })
    : [];
  result.questions_public = pubQs;
  result.has_question_hints = pubQs.some((q) => q.hint_levels > 0);
  return result;
}
export const imageNames = (s) =>
  s.image_files?.length ? s.image_files : s.image_file ? [s.image_file] : [];
export function safeSubmission(db, s, user) {
  const item = omit(s, [
    "client_request_id",
    "revision_base_grade",
    "image_file",
    "image_files",
  ]);
  if (s.image_file) item.image_url = "/api/submissions/" + s.id + "/image";
  item.image_urls = imageNames(s).map(
    (_, i) => "/api/submissions/" + s.id + "/images/" + (i + 1),
  );
  if (user.role === "teacher") {
    if (s.revision_kind === "partial") {
      const selected = new Set(s.revised_question_ids),
        retained = new Set(
          s.assignment_snapshot.rubric
            .filter((r) => !selected.has(r.question_id || "ALL"))
            .map((r) => r.id),
        );
      item.revision_retained = s.revision_base_grade.criteria
        .filter((r) => retained.has(r.criterion_id))
        .map((r) => ({
          ...r,
          inherited: true,
          source_submission_id: r.source_submission_id || s.parent_id,
        }));
    }
    item.history = (db.eventsView ? db.eventsView(s.id) : db.events(s.id))
      .map((e) => ({
        ...e,
        payload: omit(e.payload, [
          "request",
          "response",
          "profile_before",
          "profile_after",
        ]),
      }));
  } else if (user.role === "student") {
    delete item.submitted_by_id;
    delete item.intake_note;
    delete item.ocr_snapshot;
    delete item.model;
    delete item.prompt_version;
    delete item.ai_latency_ms;
    const liveAssign = peek(db, "assignment", s.assignment_id) || s.assignment_snapshot;
    const isAssessment = (s.assignment_snapshot?.mode || liveAssign?.mode) === "assessment";
    const closesAt = liveAssign?.delivery?.closes_at ?? s.assignment_snapshot?.delivery?.closes_at ?? null;
    const deadlinePassed = Boolean(
      liveAssign?.delivery?.closed ||
      (closesAt && Number.isFinite(Date.parse(closesAt)) && Date.parse(closesAt) <= Date.now()),
    );
    const revealResults =
      !isAssessment ||
      deadlinePassed ||
      Boolean(liveAssign?.delivery?.reveal_results ?? s.assignment_snapshot?.delivery?.reveal_results);
    item.assignment_snapshot = safeAssignment(db, {
      ...s.assignment_snapshot,
      delivery: { ...(s.assignment_snapshot?.delivery || {}), reveal_results: revealResults },
    });
    if (!revealResults) {
      item.ai = null;
      item.final = null;
      item.results_hidden = true;
    } else {
      const hasPendingAppeal =
        item.appeal?.status === "pending" ||
        Object.values(item.appeals || {}).some((ap) => ap?.status === "pending");
      if (item.status !== "finalized") {
        if (!(hasPendingAppeal && item.final)) item.final = null;
        if (
          item.status !== "feedback_ready" &&
          !(hasPendingAppeal && item.ai && !item.ai.needs_review)
        )
          item.ai = null;
      }
    }
    if (item.ai && typeof item.ai === "object") {
      item.ai = omit(item.ai, ["model", "key_label", "fallback_model_used", "graded_at"]);
    }
    if (item.final && typeof item.final === "object") {
      item.final = omit(item.final, ["teacher_id", "model", "key_label", "fallback_model_used"]);
    }
    item.history = [];
  } else {
    item.assignment_snapshot = omit(item.assignment_snapshot, ["delivery"]);
    for (const k of [
      "submitted_by_id",
      "intake_note",
      "submission_origin",
      "submitted_by_role",
      "assistance_unverified",
      "ocr_snapshot",
      "ai",
      "final",
      "condition",
      "learning_policy",
      "revision_base_source",
      "error",
      "error_code",
      "teacher_action",
      "grading_job",
      "assisted",
      "hint_count",
      "model",
      "prompt_version",
      "ai_latency_ms",
      "student_alias",
      "class_name",
    ])
      delete item[k];
    item.student_alias = item.student_id = pseudonym(db, s.student_id);
    item.status = "blind_review";
    item.history = [];
    item.own_rating =
      (db.eventsView ? db.eventsView(s.id, "blind_score") : db.events(s.id, "blind_score"))
        .filter((e) => e.actor === user.id)
        .at(-1)?.payload || null;
  }
  return item;
}
