import { pseudonym } from "./privacy.js";
const columns = {
  research: [
    "submission_id",
    "student_code",
    "condition",
    "assignment_id",
    "assignment_version",
    "stage",
    "attempt_no",
    "parent_id",
    "assisted",
    "hint_count",
    "ai_score",
    "final_score",
    "max_score",
    "blind_score_mean",
    "blind_rater_count",
    "teacher_active_seconds",
    "ai_latency_ms",
    "model",
    "prompt_version",
    "status",
    "created_at",
  ],
  ratings: [
    "submission_id",
    "rater_code",
    "score",
    "max_score",
    "active_seconds",
    "created_at",
  ],
};
export function csvReport(db, kind) {
  const rows = [],
    headers = columns[kind];
  for (const s of db
    .entities("submission")
    .sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const blind = [
      ...new Map(
        db.events(s.id, "blind_score").map((e) => [e.actor, e]),
      ).values(),
    ];
    if (kind === "ratings") {
      for (const e of blind)
        rows.push({
          submission_id: s.id,
          rater_code: pseudonym(db, e.actor, "R"),
          score: e.payload.grade.score,
          max_score: s.assignment_snapshot.max_score,
          active_seconds: e.payload.active_seconds,
          created_at: e.created_at,
        });
    } else {
      const scores = blind.map((e) => e.payload.grade.score),
        active = db
          .events(s.id, "teacher_review")
          .reduce((n, e) => n + (e.payload.active_seconds || 0), 0);
      rows.push({
        submission_id: s.id,
        student_code: pseudonym(db, s.student_id),
        condition: s.condition,
        assignment_id: s.assignment_id,
        assignment_version: s.assignment_snapshot.version,
        stage: s.assignment_snapshot.stage,
        attempt_no: s.attempt_no,
        parent_id: s.parent_id || "",
        assisted: Number(s.assisted),
        hint_count: s.hint_count,
        ai_score: s.ai?.score,
        final_score: s.final?.score,
        max_score: s.assignment_snapshot.max_score,
        blind_score_mean: scores.length
          ? Math.round(
              (scores.reduce((a, b) => a + b, 0) / scores.length) * 10000,
            ) / 10000
          : null,
        blind_rater_count: scores.length,
        teacher_active_seconds: Math.round(active * 100) / 100,
        ai_latency_ms: s.ai_latency_ms,
        model: s.model,
        prompt_version: s.prompt_version,
        status: s.status,
        created_at: s.created_at,
      });
    }
  }
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s) && typeof v !== "number") s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  };
  return (
    "\uFEFF" +
    [headers, ...rows.map((r) => headers.map((k) => r[k]))]
      .map((r) => r.map(cell).join(","))
      .join("\r\n") +
    "\r\n"
  );
}
