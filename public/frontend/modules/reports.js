import {main,state} from '../core/state.js';
import {$,esc,fmt,num} from '../core/dom.js';
import {bindSubmissionLinks,statusChip,titleOf} from '../core/ui.js';
import {navigate} from '../core/runtime.js';

export function renderReports(){
  const all=state.data.submissions;
  const pending=all.filter(s=>s.status==='queued'||s.grading_job?.state==='waiting_key');
  const manual=all.filter(s=>['needs_review','ai_error','awaiting_teacher'].includes(s.status)&&s.grading_job?.state!=='waiting_key');
  const finished=all.filter(s=>['feedback_ready','finalized'].includes(s.status));
  main.innerHTML=
    `<div class="row"><span class="chip">${all.length} bài đã lưu</span><span class="chip blue">${pending.length} đang chấm / chờ kết nối</span><span class="chip amber">${manual.length} cần giáo viên</span><span class="chip green">${finished.length} đã có phản hồi</span><button class="btn compact" id="refresh-reports">Cập nhật ngay</button></div><div class="panel" style="margin-top:16px"><div class="table-wrap"><table><thead><tr><th>Học sinh · bài nộp</th><th>Kết quả</th><th>Giáo viên cần làm gì?</th><th></th></tr></thead><tbody>${all.map(s=>{const grade=s.final||s.ai;return `<tr><td><b>${esc(s.student_alias)}</b><br>${esc(titleOf(s))}<br><span class="small muted">${fmt(s.created_at)}</span></td><td>${statusChip(s)}<br>${grade?.score!=null?`${num(grade.score)} / ${num(s.assignment_snapshot.max_score)} · ${s.final?'GV xác nhận':'AI tạm thời'}`:'Chưa có điểm kết luận'}</td><td class="small">${esc(s.grading_job?.state==='retrying'?'Lỗi kết nối tạm thời, hệ thống tự thử lại.':s.teacher_action||s.error||s.ai?.reason||'Mở bài để kiểm tra kết quả.')}<br>${grade?.feedback?esc(grade.feedback):''}</td><td><button class="btn compact" data-submission="${esc(s.id)}">Xem bài / chấm</button></td></tr>`;}).join('')||'<tr><td colspan="4">Chưa có bài nộp. Báo cáo sẽ xuất hiện sau khi học sinh gửi bài.</td></tr>'}</tbody></table></div></div>`;
  bindSubmissionLinks();$('#refresh-reports').onclick=()=>navigate('reports');
}
