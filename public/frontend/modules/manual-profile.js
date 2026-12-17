import {state} from '../core/state.js';
import {$,$$,esc,fmt} from '../core/dom.js';
import {api} from '../core/api.js';
import {notice,options,textarea} from '../core/ui.js';

const levels=[['auto','Theo minh chứng tự động'],['needs_support','Cần hỗ trợ thêm'],['building','Đang hình thành'],['secure','Giáo viên xác nhận vững ở phạm vi này']];
export function manualProfileForm(profile) {
  const manual=profile.manual_profile||{revision:0,skills:{}};
  return `<section class="panel"><h2>Thông tin cá nhân hóa do giáo viên cập nhật</h2>
    <p class="muted small">Nội dung này được gửi kèm ở lần chấm Gemini tiếp theo để cá nhân hóa phản hồi. Điểm vẫn dựa vào rubric và bài hiện tại.</p>
    <form id="manual-profile-form" class="stack">
    ${textarea('profile-strengths','Điểm làm được',manual.strengths||'',{maxlength:4000})}
    ${textarea('profile-needs','Khó khăn cần hỗ trợ',manual.needs||'',{maxlength:4000})}
    ${textarea('profile-goals','Mục tiêu học tiếp',manual.goals||'',{maxlength:4000})}
    ${textarea('profile-teaching-notes','Cách phản hồi và lưu ý dạy học',manual.teaching_notes||'',{maxlength:4000})}
    <h3>Nhận định từng kỹ năng</h3><p class="small muted">Nhận định giáo viên được ghi riêng; các bài làm và minh chứng gốc vẫn được giữ. Mức Cần hỗ trợ thêm được ưu tiên khi đề xuất bài.</p>
    ${profile.skills.map(skill=>`<div class="card" data-manual-skill="${esc(skill.id)}"><label for="manual-level-${esc(skill.id)}">${esc(skill.name)}</label>
    <select id="manual-level-${esc(skill.id)}" class="manual-level">${options(levels,manual.skills?.[skill.id]?.level||'auto')}</select>
    <label for="manual-note-${esc(skill.id)}">Căn cứ / phạm vi nhận định</label><input id="manual-note-${esc(skill.id)}" class="manual-note" maxlength="1500" value="${esc(manual.skills?.[skill.id]?.note||'')}"></div>`).join('')}
    <button class="btn primary">Lưu cập nhật cá nhân hóa</button><div class="notice" id="manual-profile-notice" role="status"></div></form>
    <details class="details"><summary>Lịch sử giáo viên cập nhật (${profile.manual_history?.length||0})</summary>
    ${(profile.manual_history||[]).slice().reverse().map(event=>`<div class="evidence-row"><b>${fmt(event.created_at)} · lần ${event.payload.after.revision}</b><pre class="trace-json">${esc(JSON.stringify(event.payload,null,2))}</pre></div>`).join('')}</details></section>`;
}

export function bindManualProfile(profile,rerender) {
  $('#manual-profile-form').onsubmit=async event=>{
    event.preventDefault();event.submitter.disabled=true;
    const payload={revision:profile.manual_profile?.revision||0,skills:{}};
    for(const key of ['strengths','needs','goals','teaching_notes'])payload[key]=$('#profile-'+key.replaceAll('_','-')).value;
    $$('[data-manual-skill]').forEach(row=>payload.skills[row.dataset.manualSkill]={level:$('.manual-level',row).value,note:$('.manual-note',row).value});
    try {await api(`/api/profiles/${encodeURIComponent(profile.student.id)}/manual`,payload);await rerender();notice('manual-profile-notice','Đã lưu nhận định và lịch sử. Các lần chấm sau dùng hồ sơ đã cập nhật.');}
    catch(error){notice('manual-profile-notice',error.message,true);event.submitter.disabled=false;}
  };
}
