import {
  APIError,
  code,
  sha,
  fingerprint,
  text,
  uid,
  now,
  requireList,
  unique,
} from "./core.js";
import { setStudentCredentials, verifyStudentProof } from "./crypto.js";
import { publicPerson } from "./privacy.js";
import { logoutBrowser } from './login-session.js';
import { ensureMasterAccount } from './enrollment.js';
import { syncAutoStudentGroup } from './profiles.js';
export const conditions = ["usual", "standard", "personalized"];
export const GROUP_LABELS_VI = {
  excellent: "Tốt",
  good: "Khá",
  average: "Đạt",
  weak: "Chưa đạt",
};
export const groups = {
  "": "good",
  "Chưa đạt": "weak",
  Yếu: "weak",
  "Đạt": "average",
  "Trung bình": "average",
  "Khá": "good",
  "Tốt": "excellent",
  Giỏi: "excellent",
  weak: "weak",
  average: "average",
  good: "good",
  excellent: "excellent",
};
const DEFAULT_YEAR = "2026 - 2027";
export const rosterRevision = (db) =>
  fingerprint([db.view("student"), db.view("classroom")]);
const nextCode = (used) => {
  let n = 1;
  while (used.has("HS" + String(n).padStart(5, "0"))) n++;
  return "HS" + String(n).padStart(5, "0");
};
function ensureClassroom(db, className, schoolYear = DEFAULT_YEAR) {
  const existing = db
    .view("classroom")
    .find(
      (c) => c.name.toLocaleLowerCase() === className.toLocaleLowerCase(),
    );
  if (existing) return existing;
  const cls = {
    id: uid("CL"),
    name: className,
    school_year: text(schoolYear || DEFAULT_YEAR, 40) || DEFAULT_YEAR,
    created_at: now(),
  };
  db.put("classroom", cls);
  return cls;
}
function applyExtraFields(s, p) {
  if ("exam_number" in p) s.exam_number = text(p.exam_number || "", 40);
  if ("gender" in p) {
    const g = text(p.gender || "", 16);
    if (!["", "Nam", "Nữ"].includes(g))
      throw new APIError("Giới tính không hợp lệ.");
    s.gender = g;
  }
  if ("birth_date" in p) s.birth_date = text(p.birth_date || "", 20);
  if ("phone" in p) s.phone = text(p.phone || "", 30);
  if ("parent_phone" in p) s.parent_phone = text(p.parent_phone || "", 30);
  if ("email" in p) s.email = text(p.email || "", 120);
}
export async function credentials(db, s, requested = "") {
  const all = db.view("student"),
    used = new Set(all.filter((x) => x.id !== s.id).map((x) => x.student_code)),
    chosen = code(requested) || nextCode(used);
  if (
    used.has(chosen) ||
    all.some((x) => x.id !== s.id && x.code_hash === sha(chosen))
  )
    throw new APIError("Mã học sinh đã tồn tại.");
  s.student_code = chosen;
  if (!s.password_hash) await setStudentCredentials(db.env, s);
  return s;
}
export function planRoster(db, rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 2000)
    throw new APIError("Tệp cần từ 1 đến 2000 học sinh.");
  const students = db.view("student"),
    byCode = new Map(students.map((s) => [s.student_code, s])),
    used = new Set(byCode.keys()),
    seen = new Set();
  return rows.map((r, i) => {
    if (!r || typeof r !== "object")
      throw new APIError("Dòng nhập không hợp lệ.");
    const alias = text(r.alias || "", 100, true),
      class_name = text(r.class_name || "", 80, true);
    let chosen = code(r.student_code || "");
    if (!chosen) {
      const matches = students.filter(
        (s) =>
          s.alias.toLocaleLowerCase() === alias.toLocaleLowerCase() &&
          s.class_name.toLocaleLowerCase() === class_name.toLocaleLowerCase(),
      );
      if (matches.length > 1)
        throw new APIError(
          "Dòng " + (i + 2) + ": trùng tên trong lớp; hãy điền mã học sinh.",
        );
      chosen = matches[0]?.student_code || nextCode(used);
    }
    if (seen.has(chosen))
      throw new APIError("Mã " + chosen + " xuất hiện nhiều lần trong tệp.");
    seen.add(chosen);
    used.add(chosen);
    const group = text(r.support_group || "", 40);
    if (!Object.hasOwn(groups, group))
      throw new APIError("Nhóm hỗ trợ không hợp lệ.");
    return {
      student_code: chosen,
      alias,
      class_name,
      support_group: groups[group] || "good",
      raw_group_provided: Boolean(group),
      action: byCode.has(chosen) ? "update" : "create",
    };
  });
}
function checkRevision(db, value) {
  if (value !== rosterRevision(db))
    throw new APIError(
      "Danh sách đã thay đổi. Tải lại mục Lớp học rồi thực hiện lại.",
      409,
    );
}
export async function peopleRoute(c, path, p) {
  const db = c.db,
    user = c.user;
  if (path === "/api/students/change-password") {
    c.require("student");
    if(c.user.account_id)throw new APIError('Đổi mật khẩu tại mục Tài khoản chung.',403);
    const s = db.entity("student", user.id);
    if (!(await verifyStudentProof(c, s, s.student_code, p)))
      throw new APIError("Mật khẩu hiện tại không đúng.", 403);
    await setStudentCredentials(db.env, s, p.new_credentials);
    db.put("student", s);
    db.invalidateSessions(s.id);
    db.event("password_changed", s.id, s.id, {});
    await db.commit();
    await (c.env.ROOT_DB||c.env.DB).prepare('DELETE FROM ht_login_sessions WHERE principal=?')
      .bind('legacy:'+(c.env.WORKSPACE_ID||'')+':student:'+user.id).run();
    const result=await logoutBrowser(c.env,c.request);
    result.data.reauthenticate=true;
    return result;
  }
  if (path === "/api/classes") {
    c.require("teacher");
    if (c.env.WORKSPACE_ID && !c.user.is_admin)
      throw new APIError("Chỉ quản trị viên được tạo lớp mới. Hãy dùng chức năng Lấy lớp từ danh sách nhà trường.", 403);
    const name = text(p.class_name || "", 80, true),
      school_year = text(p.school_year || DEFAULT_YEAR, 40) || DEFAULT_YEAR;
    const exists =
      db
        .view("classroom")
        .some((x) => x.name.toLocaleLowerCase() === name.toLocaleLowerCase()) ||
      db
        .view("student")
        .some(
          (x) => x.class_name.toLocaleLowerCase() === name.toLocaleLowerCase(),
        );
    if (exists) throw new APIError("Tên lớp đã tồn tại.");
    const cls = { id: uid("CL"), name, school_year, created_at: now() };
    db.put("classroom", cls);
    db.event("class_created", user.id, cls.id, cls);
    return {
      status: 201,
      data: { classroom: cls, roster_revision: rosterRevision(db) },
    };
  }
  if (path === "/api/students" || path === "/api/raters") {
    c.require("teacher");
    const role = path.endsWith("/raters") ? "rater" : "student",
      s = {
        id: uid(role === "student" ? "ST" : "RT"),
        alias: text(p.alias || "", 100, true),
        created_at: now(),
      };
    let accessCode;
    if (role === "student") {
      if (c.env.WORKSPACE_ID && !c.user.is_admin)
        throw new APIError("Chỉ quản trị viên được tạo học sinh gốc. Hãy dùng chức năng Lấy lớp từ danh sách nhà trường.", 403);
      s.class_name = text(p.class_name || "", 80, true);
      s.condition = p.condition || "personalized";
      if (!conditions.includes(s.condition))
        throw new APIError("Chế độ học không hợp lệ.");
      if ("support_group" in p) {
        if (!["", "weak", "average", "good", "excellent"].includes(p.support_group))
          throw new APIError("Nhóm hỗ trợ không hợp lệ.");
        s.support_group = p.support_group || "good";
        if (p.support_group) s.support_group_manual = true;
      } else {
        s.support_group = "good";
      }
      if ("teacher_note" in p) s.teacher_note = text(p.teacher_note || "", 2000);
      applyExtraFields(s, p);
      await credentials(db, s, p.student_code || "");
      accessCode = s.student_code;
      ensureClassroom(db, s.class_name);
    } else
      accessCode =
        "GV-" +
        crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
    s.code_hash = sha(accessCode);
    db.put(role, s);
    if (role === "student" && !c.env.WORKSPACE_ID)
      await ensureMasterAccount(c.env, s, { db });
    db.event("person_created", user.id, s.id, { role });
    return {
      status: 201,
      data: {
        [role]: publicPerson(db, s, role === "student"),
        code: accessCode,
        roster_revision: role === "student" ? rosterRevision(db) : null,
      },
    };
  }
  let m = path.match(/^\/api\/students\/([A-Za-z0-9_-]+)\/reset-password$/);
  if (m) {
    c.require("teacher");
    if (c.env.WORKSPACE_ID)
      throw new APIError("Chỉ quản trị viên được đặt lại mật khẩu học sinh tại danh sách gốc.", 403);
    const s = db.entity("student", m[1]);
    if (!s) throw new APIError("Không tìm thấy học sinh.", 404);
    await setStudentCredentials(db.env, s);
    db.put("student", s);
    await ensureMasterAccount(c.env, s, { db, resetPassword: true });
    db.invalidateSessions(s.id);
    db.event("password_reset", user.id, s.id, {});
    return { data: { ok: true } };
  }
  if (
    [
      "/api/students/delete",
      "/api/students/archive",
      "/api/classes/delete",
      "/api/classes/archive",
    ].includes(path)
  ) {
    c.require("teacher");
    if (p.expected_revision) checkRevision(db, p.expected_revision);
    const isClass = path.startsWith("/api/classes/"),
      className = isClass ? text(p.class_name || "", 80, true) : null;
    const ids = isClass
      ? db
          .view("student")
          .filter((s) => s.class_name === className)
          .map((s) => s.id)
      : p.student_ids;
    if (!isClass) {
      requireList(ids);
      if (!ids.length || ids.length !== unique(ids).length)
        throw new APIError("Chọn từ 1 đến 2000 học sinh khác nhau.");
    }
    for (const id of ids) {
      if (!db.peek("student", id))
        throw new APIError(
          "Danh sách học sinh đã thay đổi. Tải lại danh sách.",
          409,
        );
      db.remove("student", id);
      db.remove("manual_profile", id);
      db.invalidateSessions(id);
      if (c.env.WORKSPACE_ID)
        db.extra.push(["DELETE FROM ht_student_links WHERE workspace_id=? AND student_id=?", [c.env.WORKSPACE_ID, id]]);
    }
    if (isClass) {
      for (const cls of db.view("classroom")) {
        if (cls.name === className) db.remove("classroom", cls.id);
      }
    }
    db.event(
      isClass ? "class_deleted" : "students_deleted",
      user.id,
      className || "classroom",
      { student_ids: ids, class_name: className, count: ids.length },
    );
    return {
      data: {
        deleted_ids: ids,
        deleted_class: className,
        count: ids.length,
        roster_revision: rosterRevision(db),
      },
    };
  }
  if (path === "/api/classes/rename") {
    c.require("teacher");
    if (p.expected_revision) checkRevision(db, p.expected_revision);
    const name = text(p.class_name || "", 80, true),
      to = text(p.new_name || name, 80, true),
      schoolYear = "school_year" in p ? text(p.school_year || DEFAULT_YEAR, 40) : null,
      all = db.view("student"),
      selected = all.filter((s) => s.class_name === name),
      clsRec = db.view("classroom").find((c) => c.name === name);
    if (!selected.length && !clsRec)
      throw new APIError("Không tìm thấy lớp cần sửa.", 404);
    if (
      to.toLocaleLowerCase() !== name.toLocaleLowerCase() &&
      (all.some(
        (s) =>
          s.class_name !== name &&
          s.class_name.toLocaleLowerCase() === to.toLocaleLowerCase(),
      ) ||
        db
          .view("classroom")
          .some(
            (c) =>
              c.name !== name &&
              c.name.toLocaleLowerCase() === to.toLocaleLowerCase(),
          ))
    )
      throw new APIError("Tên lớp mới đã tồn tại.");
    const updatedStudents = [];
    if (to !== name) {
      for (const raw of selected) {
        const s = { ...raw, class_name: to, updated_at: now() };
        db.put("student", s);
        updatedStudents.push(s);
      }
    }
    const updatedCls = clsRec
      ? {
          ...clsRec,
          name: to,
          school_year: schoolYear ?? clsRec.school_year ?? DEFAULT_YEAR,
          updated_at: now(),
        }
      : {
          id: uid("CL"),
          name: to,
          school_year: schoolYear || DEFAULT_YEAR,
          created_at: now(),
        };
    db.put("classroom", updatedCls);
    const assignments = [];
    if (to !== name) {
      if(c.env.WORKSPACE_ID){
        db.extra.push(['UPDATE ht_teaching_scopes SET class_name=? WHERE workspace_id=? AND lower(class_name)=lower(?)',[to,c.env.WORKSPACE_ID,name]]);
        db.extra.push(['UPDATE ht_group_config SET class_name=? WHERE workspace_id=? AND lower(class_name)=lower(?)',[to,c.env.WORKSPACE_ID,name]]);
        db.extra.push(["UPDATE pc_entities SET data=json_set(data,'$.teaching_scope.class_name',?) WHERE lower(json_extract(data,'$.teaching_scope.class_name'))=lower(?)",[to,name]]);
        db.extra.push(["UPDATE pc_entities SET data=json_set(data,'$.assignment_snapshot.teaching_scope.class_name',?) WHERE lower(json_extract(data,'$.assignment_snapshot.teaching_scope.class_name'))=lower(?)",[to,name]]);
      }
      for (const a of db.entities("assignment"))
        if (a.delivery?.classes?.includes(name)) {
          a.delivery.classes = unique(
            a.delivery.classes.map((v) => (v === name ? to : v)),
          );
          db.put("assignment", a);
          assignments.push(a);
        }
    }
    db.event("class_renamed", user.id, name, {
      before: name,
      after: to,
      school_year: updatedCls.school_year,
      student_ids: updatedStudents.map((s) => s.id),
    });
    return {
      data: {
        class_name: to,
        classroom: updatedCls,
        students: updatedStudents.map((s) => publicPerson(db, s, true)),
        assignments,
        roster_revision: rosterRevision(db),
      },
    };
  }
  if (path === "/api/students/import") {
    c.require("teacher");
    if (c.env.WORKSPACE_ID && !c.user.is_admin)
      throw new APIError("Chỉ quản trị viên được nhập danh sách học sinh gốc. Hãy dùng chức năng Lấy lớp từ danh sách nhà trường.", 403);
    checkRevision(db, p.revision);
    const rows = planRoster(db, p.rows),
      byCode = new Map(db.view("student").map((s) => [s.student_code, s]));
    const result = { created: 0, updated: 0 };
    for (const row of rows) {
      let s = byCode.get(row.student_code);
      if (s) {
        s = { ...s };
        result.updated++;
      } else {
        s = { id: uid("ST"), condition: "personalized", created_at: now() };
        result.created++;
      }
      Object.assign(s, {
        student_code: row.student_code,
        alias: row.alias,
        class_name: row.class_name,
      });
      if (row.support_group) {
        if (!s.support_group || row.raw_group_provided) s.support_group = row.support_group;
      } else if (!s.support_group) {
        s.support_group = "good";
      }
      if (!s.password_hash) await setStudentCredentials(db.env, s);
      ensureClassroom(db, s.class_name);
      db.put("student", s);
      if (!c.env.WORKSPACE_ID) await ensureMasterAccount(c.env, s, { db });
    }
    db.event("roster_import", user.id, "classroom", result);
    return { data: result };
  }
  if (path === "/api/students/auto-group") {
    c.require("teacher");
    const className = text(p.class_name || "", 80),
      includeManual = Boolean(p.include_manual);
    const list = db
      .view("student")
      .filter((st) => !st.archived_at && (!className || st.class_name === className));
    let updated = 0, locked = 0;
    for (const st of list) {
      if (st.support_group_manual && !includeManual) {
        locked++;
        syncAutoStudentGroup(db, st.id, { forceUnlock: false });
        continue;
      }
      const res = syncAutoStudentGroup(db, st.id, { forceUnlock: includeManual });
      if (res) updated++;
    }
    db.event("students_auto_grouped", user.id, className || "all", { updated, locked, include_manual: includeManual });
    return { data: { updated, locked, total: list.length, roster_revision: rosterRevision(db) } };
  }
  m = path.match(/^\/api\/students\/([A-Za-z0-9_-]+)(\/reset-code)?$/);
  if (m && !["import", "import-preview", "change-password", "delete", "auto-group"].includes(m[1])) {
    c.require("teacher");
    const old = db.entity("student", m[1]);
    if (!old) throw new APIError("Không tìm thấy học sinh.", 404);
    if (m[2]) {
      const accessCode = "HS-" + uid();
      old.code_hash = sha(accessCode);
      db.put("student", old);
      db.invalidateSessions(old.id);
      return {
        data: { student: publicPerson(db, old, true), code: accessCode },
      };
    }
    if ("expected_revision" in p && p.expected_revision !== fingerprint(old))
      throw new APIError(
        "Thông tin học sinh đã thay đổi. Mở lại biểu mẫu.",
        409,
      );
    const s = { ...old };
    for (const [k, n, required] of [
      ["alias", 100, true],
      ["class_name", 80, true],
      ["teacher_note", 2000, false],
    ])
      if (k in p) s[k] = text(p[k], n, required);
    applyExtraFields(s, p);
    if ("student_code" in p) {
      if (!code(p.student_code))
        throw new APIError("Không để trống mã học sinh.");
      await credentials(db, s, p.student_code);
    }
    let unlockAutoGroup = false;
    if ("support_group_manual" in p && p.support_group_manual === false) {
      s.support_group_manual = false;
      unlockAutoGroup = true;
    } else if ("support_group" in p) {
      if (
        !["", "weak", "average", "good", "excellent"].includes(p.support_group)
      )
        throw new APIError("Nhóm hỗ trợ không hợp lệ.");
      s.support_group = p.support_group || "good";
      if (s.support_group !== old.support_group || p.support_group_manual === true) {
        s.support_group_manual = true;
      }
    }
    if ("condition" in p) {
      if (!conditions.includes(p.condition))
        throw new APIError("Chế độ học không hợp lệ.");
      s.condition = p.condition;
    }
    ensureClassroom(db, s.class_name);
    const changed = s.student_code !== old.student_code;
    if (changed) {
      s.code_hash = sha(s.student_code);
      db.invalidateSessions(s.id);
    }
    s.updated_at = now();
    db.put("student", s);
    if (unlockAutoGroup) {
      const synced = syncAutoStudentGroup(db, s.id, { forceUnlock: true });
      if (synced) Object.assign(s, synced.student);
    }
    if (!c.env.WORKSPACE_ID) await ensureMasterAccount(c.env, s, { db });
    const changes = {};
    for (const k of [
      "student_code",
      "alias",
      "class_name",
      "support_group",
      "teacher_note",
      "condition",
      "exam_number",
      "gender",
      "birth_date",
      "phone",
      "parent_phone",
      "email",
    ])
      if (s[k] !== old[k])
        changes[k] = { before: old[k] ?? null, after: s[k] ?? null };
    db.event("student_updated", user.id, s.id, { changes });
    return {
      data: {
        student: publicPerson(db, s, true),
        roster_revision: rosterRevision(db),
        login_changed: changed,
      },
    };
  }
  return null;
}
