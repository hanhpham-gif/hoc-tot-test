import { Store, mergeAiState } from "./store.js";
import { gradeSubmission } from "./grading.js";
import { learningContext } from "./profiles.js";
import { fingerprint, now } from "./core.js";
import { notifyGradingError, shouldNotifyTelegramError } from "./telegram.js";
import { notifyStudentPush, notifyTeachersPush } from "./fcm.js";
import { loadConfig, selectCandidateKeys } from "./ai.js";
import { filterGradingContext } from './teaching-policy.js';
import {jobTeacher,personalStore} from './personal-ai.js';
const CLAIM_SECONDS = 150;
export const RETRY_DELAYS_SEC = [120, 300, 900];
export const MAX_AUTO_RETRIES = 3;

export function classifyGradingError(errorCode = "", errorMessage = "") {
  const code = String(errorCode || "").toLowerCase();
  const msg = String(errorMessage || "");
  if (
    ["missing_key", "ai_owner_required", "auth_error", "forbidden", "invalid_key", "model_not_found"].includes(code) ||
    /(?:chưa cấu hình|api key không hợp lệ|bị khóa|không có quyền|401|403|404|không tìm thấy model)/iu.test(msg)
  ) {
    return "hard";
  }
  return "transient";
}


export async function drainQueue(env, preferredId = null, studentId = null) {
  const db = new Store(env);
  let item, token, configuration, busyKeyIds = [];
  try {
    await db.load(true, { kinds: ["submission"], events: false });
    await db.initialize();
    const allSubs = db.view("submission");
    const nowSec = Date.now() / 1000;
    const activeRunning = allSubs.filter(
      (s) => s.grading_job?.state === "running" && (s.grading_job.claim_until || 0) > nowSec,
    );
    const aiStateSnap = db.get("cloud_ai_state", {});
    const leasedKeyIds = (aiStateSnap?.active_leases || [])
      .filter((l) => l?.key_id && (l.expires_at || 0) > nowSec)
      .map((l) => l.key_id);
    busyKeyIds = [
      ...new Set([
        ...activeRunning.map((s) => s.grading_job.assigned_key_id).filter(Boolean),
        ...leasedKeyIds,
      ]),
    ];
    const cfg = await loadConfig({ env, db });
    const multiKeyEnabled = db.get("multi_key_pool", true);
    const keyPool = selectCandidateKeys(cfg, aiStateSnap, {
      busyKeyIds,
      multiKeyEnabled,
      nowSec,
    });
    const maxConcurrent = multiKeyEnabled ? Math.max(1, keyPool.length) : 1;
    const freeKey = keyPool.find((k) => !busyKeyIds.includes(k.id)) || null;
    if (activeRunning.length >= maxConcurrent || (keyPool.length > 0 && !freeKey)) {
      return false;
    }
    const candidates = preferredId
      ? [db.peek("submission", preferredId)].filter(Boolean)
      : allSubs;
    const chosen = candidates
      .filter((s) => {
        if (
          (preferredId && s.id !== preferredId) ||
          (studentId && s.student_id !== studentId)
        )
          return false;
        const j = s.grading_job;
        return (
          j &&
          (!s.final || j.force) &&
          ((["queued", "retrying"].includes(j.state) &&
            (!j.due || j.due < Date.now() / 1000)) ||
            (j.state === "running" && j.claim_until < Date.now() / 1000))
        );
      })
      .sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
    if (!chosen) return false;
    item = structuredClone(chosen);
    token = crypto.randomUUID();
    Object.assign(item.grading_job, {
      state: "running",
      claim: token,
      assigned_key_id: freeKey?.id || "",
      claim_until: Date.now() / 1000 + CLAIM_SECONDS,
      attempts: (item.grading_job.attempts || 0) + 1,
    });
    db.put("submission", item);
    const [credential] = await db.query(
      "SELECT nonce,ciphertext FROM pc_credentials WHERE id=1",
    );
    configuration = fingerprint([
      credential,
      db.get("model"),
      db.get("ocr_model"),
      db.get("grading_model"),
      db.get("fallback_models"),
      db.get("fallback_enabled"),
    ]);
    await db.commit();
  } finally {
    await db.release();
  }
  // Network calls do not hold the write lease. A later teacher review wins.
  const gradeDb = new Store(env);
  await gradeDb.load(false, {
    studentScope: {
      studentId: item.student_id,
      extraKinds: ["skill", "assignment", "material"],
    },
    events: false,
    trackOriginals: false,
  });
  filterGradingContext(gradeDb,item);
  const c = {
    env,
    db: gradeDb,
    user: { role: "teacher", id: "gemini" },
    assignedKeyId: item.grading_job?.assigned_key_id || "",
    busyKeyIds,
  };
  try{
    const teacher=await jobTeacher(env,item);
    c.aiTeacherId=teacher||'teacher';
    if(teacher){c.privateDb=await personalStore(env,teacher);}
  }catch(e){e.code='ai_owner_required';c.aiOwnerError=e;}
  try{await gradeSubmission(c, item);if(c.privateDb)await c.privateDb.commit();}
  finally{if(c.privateDb)await c.privateDb.release();}
  const result = gradeDb.entity("submission", item.id),
    events = gradeDb.newEvents,
    aiState = gradeDb.get("cloud_ai_state"),
    latest = new Store(env);
  try {
    await latest.load(true, {
      entityId: ["submission", item.id],
      events: false,
    });
    const current = latest.entity("submission", item.id);
    if (current?.grading_job?.claim !== token) return false;
    for (const key of [
      "ai",
      "ocr_snapshot",
      "assignment_snapshot",
      "grading_stage",
      "failed_stage",
      "model",
      "prompt_version",
      "ai_latency_ms",
      "error",
      "error_code",
      "teacher_action",
      "status",
    ]) {
      if (key in result) current[key] = result[key];
      else delete current[key];
    }
    if (current.final) {
      current.status = "finalized";
      delete current.error;
      delete current.error_code;
      current.teacher_action = "Giáo viên đã xác nhận kết quả.";
    }
    const j = current.grading_job;
    if (!result.error_code) {
      j.state = "completed";
      j.due = 0;
      j.finished_at = now();
    } else if (result.error_code === "missing_key") {
      j.state = "waiting_key";
      j.due = 0;
      j.finished_at = now();
    } else {
      const errKind = classifyGradingError(result.error_code, result.error);
      const attemptNo = j.attempts || 1;
      if (errKind === "transient" && attemptNo <= MAX_AUTO_RETRIES) {
        const delaySec = RETRY_DELAYS_SEC[Math.min(attemptNo - 1, RETRY_DELAYS_SEC.length - 1)];
        const mins = Math.round(delaySec / 60);
        const stageText = current.failed_stage === "ocr" ? "Bước 1 (Đọc ảnh OCR)" : "Bước 2 (Chấm bài)";
        j.state = "retrying";
        j.due = Math.floor(Date.now() / 1000) + delaySec;
        if (!current.final) {
          current.status = "queued";
          current.teacher_action = `AI gặp lỗi tạm thời ở ${stageText}; hệ thống sẽ tự thử lại sau ${mins} phút (lần ${attemptNo}/${MAX_AUTO_RETRIES}).`;
        }
      } else {
        j.state = "failed";
        j.due = 0;
        j.finished_at = now();
      }
    }
    delete j.claim_until;
    delete j.assigned_key_id;
    latest.put("submission", current);
    const finalChanged =
      fingerprint(current.final) !== fingerprint(result.final);
    if (finalChanged && events.length) {
      gradeDb.put("submission", current);
      const updatedAfter = learningContext(gradeDb, current.student_id);
      for (const event of events) {
        event.payload.profile_after = updatedAfter;
        latest.log.push(event);
        latest.newEvents.push(event);
      }
    } else {
      for (const event of events) {
        latest.log.push(event);
        latest.newEvents.push(event);
      }
    }
    const [credential] = await latest.query(
      "SELECT nonce,ciphertext FROM pc_credentials WHERE id=1",
    );
    if (!c.privateDb && !c.aiOwnerError &&
      configuration ===
      fingerprint([
        credential,
        latest.get("model"),
        latest.get("ocr_model"),
        latest.get("grading_model"),
        latest.get("fallback_models"),
        latest.get("fallback_enabled"),
      ])
    )
      latest.set(
        "cloud_ai_state",
        mergeAiState(latest.get("cloud_ai_state"), aiState),
      );
    let notifyPayload = null;
    if (result.error && !current.final && (j.state === "failed" || j.state === "waiting_key")) {
      const stateObj = { ...(latest.get("cloud_ai_state") || {}) };
      const decision = shouldNotifyTelegramError(stateObj, Date.now());
      if (decision.send) {
        stateObj.last_telegram_error_at = now();
        stateObj.suppressed_telegram_errors = 0;
        latest.set("cloud_ai_state", stateObj);
        notifyPayload = {
          failedStage: current.failed_stage || "",
          suppressedBefore: decision.suppressedBefore,
        };
      } else {
        stateObj.suppressed_telegram_errors = decision.suppressedCount;
        latest.set("cloud_ai_state", stateObj);
      }
    }
    await latest.commit();
    if (!current.final) {
      const assignTitle = current.assignment_snapshot?.title || "Bài tập";
      if (current.status === "needs_review" || current.status === "ai_error") {
        await notifyTeachersPush(env, {
          title: `Bài cần GV duyệt · ${current.student_alias || "Học sinh"}`,
          body: `${assignTitle}${current.status === "ai_error" ? " · AI gặp lỗi khi chấm" : " · Cần giáo viên xem lại"}`,
          url: `/teacher/?assignment=${encodeURIComponent(current.assignment_id || "")}&submission=${encodeURIComponent(current.id)}`,
          kind: "needs_review",
        }).catch(() => {});
      } else if (
        current.status === "feedback_ready" &&
        current.student_id &&
        (current.assignment_snapshot?.mode !== "assessment" || current.assignment_snapshot?.delivery?.reveal_results)
      ) {
        const maxS = current.assignment_snapshot?.max_score ?? 10;
        const scoreStr = current.ai?.score != null ? `Điểm AI: ${current.ai.score}/${maxS}` : "Đã có nhận xét AI";
        await notifyStudentPush(env, current.student_id, {
          title: `Đã có kết quả chấm · ${assignTitle}`,
          body: `${scoreStr} · Nhấn để xem nhận xét chi tiết.`,
          url: "/student/?view=submissions",
          kind: "feedback_ready",
        }).catch(() => {});
      }
    }
    if (notifyPayload) {
      await notifyGradingError(
        env,
        latest,
        current,
        result.error,
        aiState?.event?.model || result.model || "",
        aiState?.event?.key_label || "",
        notifyPayload,
      );
    }
    return true;
  } finally {
    await latest.release();
  }
}
