// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import { main, state } from '../core/state.js';
import {
  assignmentOf,
  bindOpen,
  bindProfileLinks,
  bindSubmissionLinks,
  effectiveGrade,
  empty,
  skillName,
  submissionCard,
} from '../core/ui.js';
import { esc } from '../core/dom.js';

export function interventionGroups() {
  const latest = new Map();
  for (const s of [...state.data.submissions].sort(
    (a, b) => new Date(a.created_at) - new Date(b.created_at),
  )) {
    if (effectiveGrade(s)) latest.set(`${s.student_id}:${s.assignment_id}`, s);
  }
  const groups = new Map();
  for (const s of latest.values()) {
    const a = assignmentOf(s),
      g = effectiveGrade(s);
    for (const c of g.criteria || []) {
      const rubric = a.rubric.find((r) => r.id === c.criterion_id);
      if (!rubric || c.score == null || Number(c.score) / Number(rubric.max_points) >= 0.6)
        continue;
      const skill = rubric.skill_id;
      const group = groups.get(skill) || { skill, students: new Map() };
      group.students.set(s.student_id, {
        id: s.student_id,
        alias: s.student_alias || s.student_id,
        source: s.final ? 'teacher' : 'ai',
      });
      groups.set(skill, group);
    }
  }
  return [...groups.values()].sort((a, b) => b.students.size - a.students.size);
}

export function renderDashboard() {
  const submissions = state.data.submissions;
  const pending = submissions.filter((s) =>
    ['queued', 'ai_error', 'needs_review', 'awaiting_teacher'].includes(s.status),
  );
  const groups = interventionGroups();
  main.innerHTML =
    `<div class="stats"><div class="stat"><div class="stat-label">HỌC SINH</div><div class="stat-value">${state.data.students.length}</div><div class="stat-note">Có hồ sơ và mã truy cập riêng</div></div><div class="stat"><div class="stat-label">BÀI CẦN XEM</div><div class="stat-value">${pending.length}</div><div class="stat-note">Chưa có kết quả xác nhận</div></div><div class="stat"><div class="stat-label">PHẢN HỒI TỰ ĐỘNG</div><div class="stat-value">${submissions.filter((s) => s.status === 'feedback_ready').length}</div><div class="stat-note">Bài luyện có phản hồi AI</div></div><div class="stat"><div class="stat-label">BÀI TẬP SẴN SÀNG</div><div class="stat-value">${state.data.assignments.filter((a) => a.approved).length}</div><div class="stat-note">Rubric được giáo viên duyệt</div></div></div>${!state.status.ai_ready ? '<div class="callout warn status-banner">Chưa kết nối Gemini. Bạn vẫn có thể thiết kế bài, nhận bài và chấm theo tiêu chí. '+(state.user.teaching_scope?'Chủ nhóm cấu hình AI trong bàn quản lý chung.':'Mở Cài đặt để bật chức năng AI.')+'</div>' : ''}<div class="grid two"><section class="panel"><div class="panel-heading"><div><h2>Ưu tiên xem hôm nay</h2><p>Bài cần hỗ trợ hoặc chưa xử lý xong.</p></div><button class="btn compact" data-open="reviews">Mở Chấm bài</button></div><div class="cards">${
      pending
        .slice(0, 6)
        .map((s) => submissionCard(s, true))
        .join('') ||
      empty(
        'Chưa có bài cần xử lý',
        'Bài nộp mới và trường hợp cần giáo viên sẽ xuất hiện tại đây.',
      )
    }</div></section><section class="panel"><div class="panel-heading"><div><h2>Tín hiệu cần củng cố</h2><p>Dựa trên lần làm gần nhất của mỗi bài; điểm AI còn là nhận định tạm thời.</p></div></div><div class="cards">${
      groups
        .slice(0, 6)
        .map(
          (group) =>
            `<div class="card"><div class="row"><strong class="card-title">${esc(skillName(group.skill))}</strong><span class="space"></span><span class="chip amber">${group.students.size} học sinh</span></div><p class="card-meta">${[...group.students.values()].map((s) => esc(s.alias)).join(', ')}</p><button class="mini-action" data-profile="${esc([...group.students.keys()][0])}">Xem hồ sơ và minh chứng</button></div>`,
        )
        .join('') ||
      empty(
        'Chưa đủ dữ liệu để nhóm nhu cầu',
        'Hồ sơ sẽ dựa trên bài làm cụ thể, không gắn nhãn năng lực từ một điểm tổng.',
      )
    }</div></section></div><section class="panel"><div class="panel-heading"><div><h2>Chuẩn bị một vòng học</h2><p>Thiết kế mục tiêu và hướng dẫn một lần, sau đó theo dõi các trường hợp cần can thiệp.</p></div></div><div class="row"><button class="btn soft" data-open="students">${state.user.teaching_scope?'Xem lớp được phân công':'Tạo học sinh & cấp mã'}</button><button class="btn soft" data-open="profiles">Xem hồ sơ radar</button><button class="btn soft" data-open="assignments">Tạo bài & hướng dẫn chấm</button></div></section>`;
  bindOpen();
  bindSubmissionLinks();
  bindProfileLinks();
}
