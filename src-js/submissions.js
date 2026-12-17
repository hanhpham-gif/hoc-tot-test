import { APIError, text, finite, uid, sha, now } from "./core.js";
import { visible, effective } from "./catalog.js";
import { submittedImages, persistSubmissionImage, externalFetch } from "./files.js";
import { deleteDrive } from "./drive.js";
import { safeSubmission, imageNames } from "./privacy.js";
import {
  prepareRevision,
  enqueue,
  normalizeGrade,
  mergeGrade,
} from "./grading.js";
import { imageKeyFor } from "./ocr.js";
import { notifyStudentPush, notifyTeachersPush } from "./fcm.js";
import { buildProfile, syncAutoStudentGroup } from "./profiles.js";
import { normalizeScoreStep, validScoreStep } from "../public/frontend/core/review-model.js";

export async function deleteSubmissionList(c, subs) {
  const db = c.db,
    nowSec = Date.now() / 1000;
  for (const s of subs) {
    if (
      s.grading_job?.state === "running" &&
      (s.grading_job.claim_until || 0) > nowSec
    )
      throw new APIError(
        "Bài nộp đang được AI chấm; vui lòng chờ xong rồi xóa.",
        409,
      );
  }
  const paths = [];
  for (const s of subs) {
    for (const name of imageNames(s)) paths.push("submissions/" + name);
    db.remove("submission", s.id);
  }
  if (paths.length) {
    const fileRows = await db.query(
      "SELECT path,drive_id FROM pc_files WHERE path IN (" +
        paths.map(() => "?").join(",") +
        ")",
      paths,
    );
    const driveIds = [...new Set(fileRows.map((r) => r.drive_id))];
    for (const r of fileRows)
      db.extra.push(["DELETE FROM pc_files WHERE path=?", [r.path]]);
    for (const did of driveIds) {
      const refs = await db.query(
        "SELECT path FROM pc_files WHERE drive_id=?",
        [did],
      );
      const remaining = refs.some((r) => !paths.includes(r.path));
      if (!remaining) {
        await deleteDrive(c.env, did, externalFetch(c));
      }
    }
  }
}

export async function submissionsRoute(c, path, p) {
  const db = c.db,
    user = c.user;
  if (path === "/api/hints") {
    c.require("student");
    const student = db.entity("student", user.id),
      a = db.entity("assignment", p.assignment_id);
    if (!a || !visible(a, student))
      throw new APIError("Bài tập chưa được giao hoặc chưa duyệt.", 404);
    if (effective(a).mode !== "practice")
      throw new APIError("Bài kiểm tra không sử dụng gợi ý.", 403);
    const level = finite(p.level, 1, 3);
    if (!Number.isInteger(level))
      throw new APIError("Mức gợi ý phải là số nguyên.");
    const questionId = text(p.question_id || "", 40);
    if (questionId) {
      const q = (a.questions || []).find((x) => x.id === questionId);
      const hbg = q?.hints_by_group;
      if (!q || !hbg)
        throw new APIError("Giáo viên chưa tạo gợi ý riêng cho câu này.");
      let group = "standard";
      let weakSkills = [];
      let isHintDependent = false;
      try {
        const prof = buildProfile(db, student.id, "student");
        const cat = prof?.diagnosis?.category || "";
        weakSkills = (prof?.diagnosis?.weak_skills || []).map((w) => w.id);
        isHintDependent = cat === "hint_dependent";
        if (cat === "insufficient") {
          const sg = student.support_group || "good";
          group = ["excellent", "good"].includes(sg) ? "standard" : "support";
        } else if (["knowledge_gap", "skill_gap"].includes(cat)) {
          group = "support";
        } else {
          group = "standard";
        }
      } catch {}
      const pickArr =
        (Array.isArray(hbg[group]) && hbg[group].length ? hbg[group] : null) ||
        (Array.isArray(hbg.standard) && hbg.standard.length ? hbg.standard : null) ||
        (Array.isArray(hbg.support) && hbg.support.length ? hbg.support : null) ||
        (Array.isArray(hbg.stretch) && hbg.stretch.length ? hbg.stretch : null) ||
        [];
      if (pickArr.length < level)
        throw new APIError("Câu này chỉ có tối đa " + pickArr.length + " mức gợi ý.");
      let hintText = pickArr[level - 1];
      if (level === 1 && weakSkills.length) {
        const qSkills = new Set(
          (a.rubric || [])
            .filter((r) => (r.question_id || "ALL") === questionId)
            .map((r) => r.skill_id),
        );
        if (weakSkills.includes("UNIT") && qSkills.has("UNIT")) {
          hintText += "\n(Lưu ý riêng cho em: kiểm tra kỹ đổi đơn vị trước khi thay số.)";
        } else if (weakSkills.includes("SELF") && qSkills.has("SELF")) {
          hintText += "\n(Lưu ý riêng cho em: thử rà lại phép tính và tính hợp lý của kết quả sau khi làm xong.)";
        }
      }
      if (isHintDependent && level === 1) {
        hintText += "\n(Mẹo rèn tự lập: em hãy thử nháp tiếp từ gợi ý này trước khi mở mức 2 nhé!)";
      }
      if (
        !db
          .events(a.id, "hint")
          .some(
            (e) =>
              e.actor === user.id &&
              e.payload.version === a.version &&
              e.payload.level === level &&
              (e.payload.question_id || "") === questionId,
          )
      ) {
        db.event("hint", user.id, a.id, {
          level,
          question_id: questionId,
          group,
          version: a.version,
          condition: student.condition,
        });
        db.appendOnly = true;
      }
      return {
        data: {
          hint: hintText,
          level,
          question_id: questionId,
          group,
          max_level: pickArr.length,
        },
      };
    }
    if ((a.hints || []).length < level)
      throw new APIError("Giáo viên chưa duyệt gợi ý ở mức này.");
    if (
      !db
        .events(a.id, "hint")
        .some(
          (e) =>
            e.actor === user.id &&
            e.payload.version === a.version &&
            e.payload.level === level &&
            !e.payload.question_id,
        )
    ) {
      db.event("hint", user.id, a.id, {
        level,
        version: a.version,
        condition: student.condition,
      });
      db.appendOnly = true;
    }
    return { data: { hint: a.hints[level - 1], level } };
  }
  const startAssess = path.match(/^\/api\/assignments\/([A-Za-z0-9_-]+)\/start-assessment$/);
  if (startAssess) {
    c.require("student");
    const student = db.entity("student", user.id);
    const rawA = db.entity("assignment", startAssess[1]);
    if (!student || student.archived_at || !rawA || !visible(rawA, student))
      throw new APIError("Đề chưa được duyệt hoặc chưa giao cho học sinh.", 404);
    const a = effective(rawA);
    const limitMin = a.mode === "assessment" ? Number(a.time_limit_minutes || 0) : 0;
    const existing = (db.events(a.id, "assessment_started") || [])
      .find((e) => e.actor === user.id && (e.payload?.version || 1) === (a.version || 1));
    let startedAt = existing?.payload?.started_at || existing?.created_at || null;
    if (!startedAt) {
      startedAt = now();
      db.event("assessment_started", user.id, a.id, {
        started_at: startedAt,
        time_limit_minutes: limitMin,
        version: a.version || 1,
      });
      db.appendOnly = true;
    }
    const startedMs = Date.parse(startedAt) || Date.now();
    const deadlineMs = limitMin > 0 ? startedMs + limitMin * 60000 : null;
    const remainingSec = deadlineMs ? Math.max(0, Math.floor((deadlineMs - Date.now()) / 1000)) : null;
    return {
      data: {
        started_at: startedAt,
        time_limit_minutes: limitMin,
        deadline_at: deadlineMs ? new Date(deadlineMs).toISOString() : null,
        remaining_sec: remainingSec,
        server_now: now(),
      },
    };
  }
  if (["/api/submissions", "/api/teacher-submissions"].includes(path)) {
    const teacher = path === "/api/teacher-submissions";
    c.require(teacher ? "teacher" : "student");
    const studentId = teacher ? text(p.student_id, 80, true) : user.id,
      requestId = text(p.client_request_id || "", 100, true),
      all = db.entities("submission");
    const duplicate = all.find(
      (s) => s.student_id === studentId && s.client_request_id === requestId,
    );
    if (duplicate) {
      if (
        duplicate.assignment_id !== p.assignment_id ||
        (teacher && duplicate.submission_origin !== "teacher_photo")
      )
        throw new APIError(
          "Mã yêu cầu đã dùng cho bài khác. Tải lại biểu mẫu.",
          409,
        );
      return {
        data: {
          submission: safeSubmission(db, duplicate, user),
          duplicate: true,
        },
      };
    }
    const student = db.entity("student", studentId);
    if (!student || student.archived_at)
      throw new APIError("Không tìm thấy học sinh đang hoạt động.", 404);
    let a = db.entity("assignment", p.assignment_id);
    if (!a || (teacher ? !a.approved : !visible(a, student)))
      throw new APIError(
        "Đề chưa được duyệt hoặc chưa giao cho học sinh.",
        404,
      );
    a = effective(a);
    let isBlankAutoSubmit = false;
    if (!teacher && a.mode === "assessment" && Number(a.time_limit_minutes || 0) > 0) {
      const startedEv = (db.events(a.id, "assessment_started") || [])
        .find((e) => e.actor === studentId && (e.payload?.version || 1) === (a.version || 1));
      if (startedEv) {
        const startMs = Date.parse(startedEv.payload?.started_at || startedEv.created_at);
        const submitWindowMs = (Number(a.time_limit_minutes) + 5) * 60000 + 45000;
        if (Number.isFinite(startMs) && Date.now() > startMs + submitWindowMs && !p.blank_submission) {
          throw new APIError("Đã quá 5 phút nộp bài sau khi hết giờ kiểm tra.", 403);
        }
      }
      if (p.blank_submission) isBlankAutoSubmit = true;
    }
    const answer = text(
      p.answer || (isBlankAutoSubmit ? "[Nộp giấy trắng — hết 5 phút nộp bài kiểm tra]" : ""),
      12000,
    ),
      raw = p.steps || {},
      images = await submittedImages(c, p);
    if (typeof raw !== "object" || Array.isArray(raw))
      throw new APIError("Các bước làm bài không hợp lệ.");
    const steps = teacher
      ? {}
      : Object.fromEntries(
          ["understanding", "plan", "reasoning", "check"].map((k) => [
            k,
            text(raw[k] || "", 3000),
          ]),
        );
    if (teacher && !images.length)
      throw new APIError("Giáo viên cần chọn ít nhất một ảnh bài làm.");
    if (!answer && !Object.values(steps).some(Boolean) && !images.length)
      throw new APIError("Nhập lời giải, các bước hoặc ảnh bài làm.");
    const parentId = teacher ? null : p.parent_id || null;
    let revision = {};
    if (parentId !== null && typeof parentId !== "string")
      throw new APIError("Mã bài trước không hợp lệ.");
    if (parentId)
      [a, revision] = prepareRevision(
        db,
        db.entity("submission", parentId),
        p.revised_question_ids,
        studentId,
        a,
      );
    else if (p.revised_question_ids?.length)
      throw new APIError("Cần chọn bài trước khi nộp bổ sung từng câu.");
    const earlier = all.filter(
        (s) => s.student_id === studentId && s.assignment_id === a.id,
      ),
      hints = teacher
        ? []
        : db
            .events(a.id, "hint")
            .filter(
              (e) => e.actor === studentId && e.payload.version === a.version,
            ),
      id = "S" + sha(`${studentId}|${a.id}|${requestId}`).slice(0, 14).toUpperCase(),
      names = images.map((img, i) => id + "-" + (i + 1) + "." + img.extension);
    for (let i = 0; i < images.length; i++)
      await persistSubmissionImage(c, "submissions/" + names[i], images[i]);
    let submission = {
      id,
      student_id: studentId,
      student_alias: student.alias,
      class_name: student.class_name,
      assignment_id: a.id,
      assignment_title: a.title,
      assignment_snapshot: a,
      answer,
      steps,
      image_file: names[0] || null,
      image_files: names,
      parent_id: parentId,
      status: a.mode === "practice" ? "queued" : "awaiting_teacher",
      ai: null,
      final: null,
      assisted: teacher || !!(hints.length || earlier.length),
      hint_count: hints.length,
      attempt_no: earlier.length + 1,
      condition: student.condition,
      created_at: now(),
      client_request_id: requestId,
      learning_policy: "personalized-3.6",
      ...revision,
    };
    if (teacher)
      Object.assign(submission, {
        submission_origin: "teacher_photo",
        submitted_by_role: "teacher",
        submitted_by_id: user.id,
        intake_note: text(p.intake_note || "", 500),
        assistance_unverified: true,
      });
    db.put("submission", submission);
    db.event(
      teacher ? "teacher_photo_submitted" : "submission_saved",
      user.id,
      id,
      {
        assignment_version: a.version,
        parent_id: parentId,
        student_id: studentId,
        assignment_id: a.id,
        image_count: names.length,
        condition: student.condition,
      },
    );
    if (a.mode === "practice") submission = enqueue(db, id, false, user.id);
    if (!teacher && typeof c.defer === "function") {
      const subId = id, assignId = a.id, assignTitle = a.title || "Bài tập", stuAlias = student.alias || "Học sinh", attNo = submission.attempt_no || 1;
      c.defer(() => notifyTeachersPush(c.env, {
        title: `Bài nộp mới · ${stuAlias}`,
        body: `${assignTitle} (Lần ${attNo})`,
        url: `/teacher/?assignment=${encodeURIComponent(assignId)}&submission=${encodeURIComponent(subId)}`,
        kind: "submission",
      }));
    }
    db.appendOnly = true;
    return {
      status: 201,
      data: {
        submission: safeSubmission(db, submission, user),
        duplicate: false,
      },
    };
  }
  const retryFailed = path.match(/^\/api\/assignments\/([A-Za-z0-9_-]+)\/retry-failed$/);
  if (retryFailed) {
    c.require("teacher");
    const aid = retryFailed[1];
    const a = db.entity("assignment", aid);
    if (!a) throw new APIError("Không tìm thấy đề.", 404);
    const targets = db
      .entities("submission")
      .filter(
        (s) =>
          s.assignment_id === aid &&
          !s.final &&
          (s.status === "ai_error" ||
            s.status === "queued" ||
            ["retrying", "failed", "waiting_key"].includes(s.grading_job?.state)),
      );
    const queued_ids = [];
    for (const s of targets) {
      if (s.grading_job?.state === "running") continue;
      enqueue(db, s.id, true, user.id, { forceOcr: false, syncAssignment: false });
      queued_ids.push(s.id);
    }
    db.event("assignment_retry_failed", user.id, aid, { count: queued_ids.length });
    return { data: { assignment_id: aid, queued_ids, count: queued_ids.length } };
  }
  const bulkRegrade = path.match(/^\/api\/assignments\/([A-Za-z0-9_-]+)\/regrade-outdated$/);
  if (bulkRegrade) {
    c.require("teacher");
    const aid = bulkRegrade[1];
    const a = db.entity("assignment", aid);
    if (!a) throw new APIError("Không tìm thấy đề.", 404);
    const targetVer = a.version || 1;
    const forceOcr = !!p.force_ocr;
    const outdated = db
      .entities("submission")
      .filter(
        (s) =>
          s.assignment_id === aid &&
          s.revision_kind !== "partial" &&
          (s.assignment_snapshot?.version || 1) < targetVer,
      );
    const queued_ids = [];
    for (const s of outdated) {
      enqueue(db, s.id, true, user.id, { forceOcr, syncAssignment: true });
      queued_ids.push(s.id);
    }
    db.event("assignment_regrade_outdated", user.id, aid, {
      assignment_version: targetVer,
      count: queued_ids.length,
      force_ocr: forceOcr,
    });
    return {
      data: {
        assignment_id: aid,
        assignment_version: targetVer,
        queued_ids,
        count: queued_ids.length,
      },
    };
  }
  const ocrMatch = path.match(/^\/api\/submissions\/([A-Za-z0-9_-]+)\/ocr$/);
  if (ocrMatch) {
    c.require("teacher");
    const id = ocrMatch[1],
      s = c.submission(id);
    const transcription = text(p.transcription || "", 100000);
    const prev = s.ocr_snapshot && typeof s.ocr_snapshot === "object" ? s.ocr_snapshot : {};
    const diagrams = "diagrams" in p ? text(p.diagrams || "", 6000) : (prev.diagrams || "");
    const has_drawing = "has_drawing" in p ? !!p.has_drawing : !!prev.has_drawing;
    const hasExplicitSegments = Array.isArray(p.segments) && p.segments.length > 0;
    const segments = hasExplicitSegments
      ? p.segments
          .filter((seg) => seg && typeof seg === "object" && typeof seg.text === "string" && seg.text.trim())
          .slice(0, 80)
          .map((seg) => {
            const pNum = Math.round(Number(seg.page));
            const yNum = Number(seg.y_pct);
            return {
              page: Number.isFinite(pNum) && pNum >= 1 ? Math.min(50, pNum) : 1,
              y_pct: Number.isFinite(yNum) ? Math.max(0, Math.min(98, Math.round(yNum))) : null,
              label: text(seg.label || "", 120),
              text: text(seg.text || "", 50000),
            };
          })
      : (Array.isArray(prev.segments) ? prev.segments : []);
    const {
      fraction_layout: _dropFrac,
      uncertain_items: _dropItems,
      uncertain_spans: _dropSpans,
      ...cleanPrev
    } = prev;
    s.ocr_snapshot = {
      ...cleanPrev,
      image_readability: transcription.trim() ? "clear" : (prev.image_readability || "partial"),
      transcription,
      segments,
      segments_synced: Boolean(hasExplicitSegments),
      expressions: Array.isArray(prev.expressions) ? prev.expressions : [],
      diagrams,
      has_drawing,
      image_key: prev.image_key || imageKeyFor(s),
      edited_by_teacher: true,
      edited_at: now(),
      edited_by: user.id,
      edited_by_name: text(user.alias || user.email || user.id || "Giáo viên", 120),
    };
    db.put("submission", s);
    db.event("ocr_edited", user.id, id, {
      length: transcription.length,
      has_drawing,
    });
    return { data: { submission: safeSubmission(db, s, user) } };
  }
  const delMatch = path.match(/^\/api\/submissions\/([A-Za-z0-9_-]+)\/delete$/);
  if (delMatch) {
    c.require("teacher");
    const id = delMatch[1],
      s = c.submission(id);
    if (db.view("submission").some((x) => x.parent_id === id))
      throw new APIError(
        "Bài này có lần nộp bổ sung mới hơn; hãy xóa lần nộp mới nhất trước.",
        409,
      );
    await deleteSubmissionList(c, [s]);
    db.event("submission_deleted", user.id, id, {
      assignment_id: s.assignment_id,
      student_id: s.student_id,
    });
    return { data: { deleted_id: id } };
  }
  const appealMatch = path.match(/^\/api\/submissions\/([A-Za-z0-9_-]+)\/appeal$/);
  if (appealMatch) {
    c.require("student");
    const id = appealMatch[1],
      s = c.submission(id);
    if (s.student_id !== user.id)
      throw new APIError("Không thể thao tác phúc khảo cho bài của học sinh khác.", 403);
    const qid = text(p.question_id || (Array.isArray(p.question_ids) ? p.question_ids[0] : "") || "ALL", 40, true);
    const validQids = new Set((s.assignment_snapshot?.questions || []).map((q) => q.id));
    if (validQids.size && qid !== "ALL" && !validQids.has(qid))
      throw new APIError("Không tìm thấy câu hỏi cần phúc khảo.", 400);
    s.appeals = s.appeals && typeof s.appeals === "object" ? { ...s.appeals } : {};
    if (p.action === "withdraw") {
      const cur = s.appeals[qid];
      if (!cur || cur.status !== "pending")
        throw new APIError("Không có yêu cầu phúc khảo đang chờ để thu hồi ở câu này.", 400);
      delete s.appeals[qid];
      const stillPending = Object.values(s.appeals).some((a) => a?.status === "pending");
      if (!stillPending) {
        if (s.appeal?.status === "pending") delete s.appeal;
        s.status = s.final ? "finalized" : s.ai && !s.ai.needs_review ? "feedback_ready" : s.status;
        if (s.teacher_action === "Học sinh gửi yêu cầu phúc khảo.") delete s.teacher_action;
      }
      db.put("submission", s);
      db.event("student_appeal_withdrawn", user.id, id, { question_id: qid });
      return { data: { submission: safeSubmission(db, s, user) } };
    }
    const hasGrade = Boolean(s.final || (s.ai && !s.ai.needs_review));
    if (!hasGrade)
      throw new APIError("Chỉ có thể gửi phúc khảo sau khi bài đã có điểm phản hồi.", 400);
    const reasonType = text(p.reason_type || "", 120, true);
    const message = text(p.message || "", 1500, true);
    s.appeals[qid] = {
      status: "pending",
      question_id: qid,
      reason_type: reasonType,
      message,
      created_at: now(),
      resolved_at: null,
      teacher_reply: "",
    };
    s.status = "needs_review";
    s.teacher_action = "Học sinh gửi yêu cầu phúc khảo.";
    db.put("submission", s);
    db.event("student_appeal", user.id, id, {
      question_id: qid,
      reason_type: reasonType,
      message,
    });
    if (typeof c.defer === "function") {
      const qLabel = qid === "ALL" ? "Toàn bài" : `Câu ${qid}`;
      c.defer(() => notifyTeachersPush(c.env, {
        title: `Yêu cầu phúc khảo · ${s.student_alias || "Học sinh"}`,
        body: `${s.assignment_snapshot?.title || "Bài tập"} · ${qLabel}`,
        url: `/teacher/?assignment=${encodeURIComponent(s.assignment_id || "")}&submission=${encodeURIComponent(id)}`,
        kind: "appeal",
      }));
    }
    return { data: { submission: safeSubmission(db, s, user) } };
  }
  const match = path.match(
    /^\/api\/submissions\/([A-Za-z0-9_-]+)\/(grade|regrade|review|blind-score)$/,
  );
  if (!match) return null;
  const [, id, action] = match,
    s = c.submission(id);
  if (action === "grade" || action === "regrade") {
    if (action === "regrade") c.require("teacher");
    else if (
      user.role === "rater" ||
      (user.role === "student" && s.assignment_snapshot.mode !== "practice")
    )
      throw new APIError(
        "Bài này không được chấm AI trong chế độ hiện tại.",
        403,
      );
    return {
      data: {
        submission: safeSubmission(
          db,
          enqueue(
            db,
            id,
            action === "regrade" ||
              (user.role === "teacher" &&
                (s.status === "ai_error" ||
                  ["retrying", "failed", "waiting_key"].includes(s.grading_job?.state))),
            user.id,
            action === "regrade"
              ? {
                  forceOcr: !!p.force_ocr,
                  syncAssignment: p.sync_assignment !== false,
                }
              : { forceOcr: false, syncAssignment: false },
          ),
          user,
        ),
      },
    };
  }
  c.require(action === "review" ? "teacher" : "rater");
  const seconds = finite(p.active_seconds ?? 0, 0, 7200),
    normalized = normalizeGrade(
      { ...p, needs_review: false },
      s.assignment_snapshot,
      null,
      true,
    );
  if (action === "blind-score") {
    db.event("blind_score", user.id, id, {
      grade: normalized,
      active_seconds: seconds,
      assignment_version: s.assignment_snapshot.version,
    });
    return { data: { ok: true } };
  }
  // Official teacher scores follow 0.25-point increments; AI and blind scoring
  // keep their existing policies. Do not silently round earlier results.
  const scoreStep = normalizeScoreStep(s.assignment_snapshot?.score_step);
  const stepLabel = String(scoreStep).replace(".", ",");
  if (p.criteria.some((row) => !validScoreStep(row.score, scoreStep)))
    throw new APIError(`Điểm từng tiêu chí phải là bội số của ${stepLabel}. Vui lòng kiểm tra lại.`);
  const grade = mergeGrade(normalized, s, "teacher", true);
  grade.teacher_id = user.id;
  grade.teacher_name = text(user.alias || user.email || user.id || "Giáo viên", 120);
  grade.confirmed_at = now();
  try { syncAutoStudentGroup(db, s.student_id); } catch {}
  db.event("teacher_review", user.id, id, {
    grade,
    active_seconds: seconds,
    reason: text(p.reason || "", 1500),
    assignment_version: s.assignment_snapshot.version,
  });
  s.final = grade;
  s.status = "finalized";
  delete s.error;
  delete s.error_code;
  const replyText = text(p.reason || "", 1500) || "Giáo viên đã xem xét và cập nhật kết quả.";
  if (s.appeal?.status === "pending") {
    s.appeal = { ...s.appeal, status: "resolved", resolved_at: now(), teacher_reply: replyText };
  }
  if (s.appeals && typeof s.appeals === "object") {
    for (const [k, ap] of Object.entries(s.appeals)) {
      if (ap?.status === "pending") {
        s.appeals[k] = { ...ap, status: "resolved", resolved_at: now(), teacher_reply: replyText };
      }
    }
  }
  s.teacher_action = "Giáo viên đã xác nhận kết quả.";
  if (["queued", "retrying", "waiting_key"].includes(s.grading_job?.state))
    s.grading_job.state = "cancelled";
  db.put("submission", s);
  if (typeof c.defer === "function" && s.student_id) {
    const maxS = s.assignment_snapshot?.max_score ?? 10;
    const fb = String(grade.feedback || replyText || "").trim().slice(0, 100);
    c.defer(() => notifyStudentPush(c.env, s.student_id, {
      title: `Giáo viên đã chốt điểm · ${s.assignment_snapshot?.title || "Bài tập"}`,
      body: `Điểm: ${grade.score}/${maxS}${fb ? " · " + fb : ""}`,
      url: "/student/?view=submissions",
      kind: "finalized",
    }));
  }
  return { data: { submission: safeSubmission(db, s, user) } };
}
