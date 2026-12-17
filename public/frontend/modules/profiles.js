import {loadCurriculum} from './curriculum-picker.js';
import {mountRadar} from './radar.js';
import {manualProfileForm,bindManualProfile} from './manual-profile.js';
// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import { conditions, main, state } from '../core/state.js';
import { bindSubmissionLinks, empty, options, pageHeading } from '../core/ui.js';
import { $, esc, fmt, num } from '../core/dom.js';
import { api } from '../core/api.js';
import { navigate } from '../core/runtime.js';

export async function renderProfiles() {
  const teacher = state.user.role === 'teacher';
  const profileStudents=[...state.data.students,...(teacher?(state.data.archived_students||[]).filter(s=>s.id===state.selectedStudent):[])];
  const studentId = teacher ? state.selectedStudent || state.data.students[0]?.id : state.user.id;
  document.body?.classList.remove('stu-focus-mode');
  main.innerHTML =
    (teacher
      ? `<section class="panel" style="margin-bottom:18px"><div class="field"><label for="profile-student">Chọn học sinh</label><select id="profile-student">${options(
          profileStudents.map((s) => [s.id, `${s.alias} · ${s.class_name}${s.archived_at?' · Đã xóa':''}`]),
          studentId,
        )}</select></div></section><form id="profile-period" class="panel radar-tools"><label>Từ ngày <input type="date" id="profile-since" value="${esc(state.profilePeriod?.since||'')}"></label><label>Đến ngày <input type="date" id="profile-until" value="${esc(state.profilePeriod?.until||'')}"></label><button class="btn compact">Lọc minh chứng</button><button type="button" class="btn compact" data-period-days="30">30 ngày</button><button type="button" class="btn compact" data-period-days="120">Học kỳ</button><button type="button" class="btn compact" data-period-days="300">Năm học</button><button type="button" class="btn compact" id="profile-all-time">Toàn bộ THCS</button></form>`
      : `<h1 class="stu-profile-title">Em đang tiến bộ ở đâu?</h1>`) +
    `<div id="profile-content"><div class="initial-loading"><span class="spinner"></span><p>Đang tập hợp minh chứng…</p></div></div>`;
  $('#profile-student')?.addEventListener('change', (e) => {
    state.selectedStudent = e.target.value;
    renderProfiles();
  });
  if ($('#profile-period')) $('#profile-period').onsubmit=e=>{e.preventDefault();state.profilePeriod={since:$('#profile-since').value,until:$('#profile-until').value};renderProfiles();};
  if ($('#profile-all-time')) $('#profile-all-time').onclick=()=>{state.profilePeriod={};renderProfiles();};
  document.querySelectorAll('[data-period-days]').forEach(btn=>{
    btn.onclick=()=>{
      const days=Number(btn.dataset.periodDays)||30;
      const until=new Date().toISOString().slice(0,10);
      const since=new Date(Date.now()-days*86400000).toISOString().slice(0,10);
      state.profilePeriod={since,until};
      renderProfiles();
    };
  });
  if (!studentId) {
    $('#profile-content').innerHTML = empty(
      'Chưa có hồ sơ',
      'Tạo học sinh và nhận bài làm để bắt đầu.',
    );
    return;
  }
  try {
    const [profile,curriculum]=await Promise.all([api(`/api/profiles/${encodeURIComponent(studentId)}?${new URLSearchParams(state.profilePeriod||{})}`),loadCurriculum()]);
    if (state.route !== 'profiles') return;
    state.profile = profile;
    $('#profile-content').innerHTML =
      `${teacher ? `<div class="panel-heading"><div><h2>${esc(profile.student.alias)} · ${esc(profile.student.class_name)}</h2></div><span class="chip">Nhận định từ minh chứng đã lưu</span></div><p class="muted small">Hồ sơ được tổng hợp từ các bài đã nộp và được chấm; giáo viên quyết định cách hỗ trợ, không có bài luyện tự động.</p>` : ''}${profile.diagnosis ? `<section class="panel diagnosis-card diagnosis-${esc(profile.diagnosis.category)}"><div class="row" style="justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px"><div><span class="eyebrow">Chẩn đoán cá nhân hóa · Radar 2.0</span><h3 style="margin:4px 0 0">${esc(profile.diagnosis.label)}</h3></div><span class="chip ${profile.diagnosis.category==='ready_to_advance'?'green':profile.diagnosis.category==='developing'?'blue':'amber'}">Độ khó đề xuất: Mức ${profile.diagnosis.recommended_difficulty||1}</span></div><p style="margin:0 0 8px">${esc(profile.diagnosis.summary)}</p><div class="row" style="gap:6px;flex-wrap:wrap">${(profile.diagnosis.strong_areas||[]).map(x=>`<span class="chip green">Mạnh: ${esc(x.title)} (${Math.round(x.ratio*100)}%)</span>`).join('')}${(profile.diagnosis.weak_knowledge||[]).map(x=>`<span class="chip amber">Cần ôn: ${esc(x.title)} (${Math.round(x.ratio*100)}%)</span>`).join('')}${(profile.diagnosis.weak_skills||[]).map(x=>`<span class="chip red">Rèn kỹ năng: ${esc(x.name)} (${Math.round(x.ratio*100)}%)</span>`).join('')}</div></section>` : ''}<section class="panel" id="profile-radar"></section><details class="details"><summary>Kỹ năng và minh chứng trước đây</summary><div class="skill-grid">${profile.skills.map((skill) => `<section class="skill-card"><div class="row"><h3>${esc(skill.name)}</h3><span class="space"></span><span class="chip ${skill.label === 'Cần củng cố' ? 'amber' : skill.label === 'Ổn định ở dạng đã luyện' ? 'green' : ''}">${esc(skill.label)}</span></div><div class="skill-meta"><span>${skill.independent_count || 0} minh chứng chưa hỗ trợ</span><span>${skill.assisted_count || 0} minh chứng có hỗ trợ</span></div><p class="small muted">Mỗi bài dùng lần làm hiệu lực gần nhất; sửa cùng một bài không được cộng thành bài độc lập mới.</p><details class="details"><summary>Xem minh chứng (${skill.evidence?.length || 0})</summary>${skill.evidence?.length ? skill.evidence.map((e) => `<div class="evidence-row"><div class="row"><b>${num(e.score)} / ${num(e.max_points)} điểm tiêu chí</b><span class="chip ${e.source === 'teacher' ? 'green' : 'blue'}">${e.source === 'teacher' ? 'Giáo viên' : 'AI · tạm thời'}</span></div><div class="quote">${esc(e.quote || 'Chưa có trích đoạn minh chứng.')}</div><div class="muted small">${fmt(e.created_at)} · ${e.assisted ? 'Có hỗ trợ' : 'Chưa ghi nhận hỗ trợ'} · ${esc(e.assignment_id)}</div><button class="mini-action" data-submission="${esc(e.submission_id)}">Mở bài làm</button></div>`).join('') : '<p class="muted small">Chưa có bài làm phù hợp để nhận định.</p>'}</details></section>`).join('')}</div></details><section class="panel"><h2>Quá trình gần đây</h2>${
        profile.timeline?.length
          ? `<div class="timeline">${profile.timeline
              .slice(0, 20)
              .map(
                (item) =>
                  `<div class="timeline-item"><b>${esc(item.title || item.assignment_title || item.assignment_id || item.type || 'Bài làm')}</b><div class="muted">${fmt(item.created_at)}${item.attempt_no ? ' · Lần ' + item.attempt_no : ''}${item.assisted ? ' · Có hỗ trợ' : ''}</div>${item.feedback ? `<p>${esc(item.feedback)}</p>` : ''}</div>`,
              )
              .join('')}</div>`
          : empty('Chưa có quá trình được ghi nhận')
      }</section>`;
    mountRadar($('#profile-radar'),curriculum,profile);
    if(teacher&&!state.user.teaching_scope){$('#profile-content').insertAdjacentHTML('beforeend',manualProfileForm(profile));bindManualProfile(profile,renderProfiles);}
    bindSubmissionLinks();
  } catch (e) {
    $('#profile-content').innerHTML = `<div class="callout error">${esc(e.message)}</div>`;
  }
}
