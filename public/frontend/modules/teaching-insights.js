// Teacher-only learning analytics. Read-only: no automatic assignments or practice generation.
import {main,state} from '../core/state.js';
import {$,$$,esc,fmt,num} from '../core/dom.js';
import {api} from '../core/api.js';
import {empty,options,pageHeading} from '../core/ui.js';
import {navigate} from '../core/runtime.js';

function sourceLabel(source){return source==='teacher'?'Giáo viên xác nhận':'AI · cần đối chiếu';}
function mark(value){return value===null||value===undefined?'Chưa có điểm':`${num(value)} điểm`;}

export async function renderTeachingInsights(){
  if(state.user?.role!=='teacher'){
    main.innerHTML=empty('Không có quyền xem phân tích của lớp');return;
  }
  const classes=[...new Set(state.data.students.map(s=>s.class_name).filter(Boolean))].sort();
  const current=state.insightsClass||'';
  main.innerHTML=`<section class="panel stack"><div class="fields three"><div class="field"><label for="insights-class">Lớp</label><select id="insights-class">${options([['','Tất cả lớp'],...classes.map(c=>[c,c])],current)}</select></div>
    <div class="field"><label for="insights-filter">Tình trạng minh chứng</label><select id="insights-filter">${options([
      ['all','Tất cả học sinh'],['pending','Có bài cần xử lý'],['priority','Có tiêu chí cần xem'],['unknown','Chưa đủ minh chứng']],state.insightsFilter||'all')}</select></div>
    <div class="field"><label for="insights-search">Tìm học sinh</label><input id="insights-search" type="search" maxlength="100" placeholder="Nhập tên học sinh…" value="${esc(state.insightsSearch||'')}"></div></div></section>
    <div id="insights-body"><section class="panel">Đang tổng hợp kết quả chấm và các lần nộp…</section></div>`;
  $('#insights-class').onchange=e=>{state.insightsClass=e.target.value;state.insightsStudent=null;renderTeachingInsights();};
  try{
    const data=await api('/api/learning-insights?'+new URLSearchParams({class_name:current}));
    if(state.route!=='insights')return;
    const selected=state.insightsStudent&&data.students.some(s=>s.student_id===state.insightsStudent)?
      state.insightsStudent:data.students[0]?.student_id;
    state.insightsStudent=selected||null;
    const detail=selected?await api('/api/learning-insights/student/'+encodeURIComponent(selected)):null;
    if(state.route!=='insights')return;
    $('#insights-body').innerHTML=`
      <section class="panel stack"><h2>Tổng quan tình hình học tập</h2><div class="row">
        <span class="chip">${num(data.total_students)} học sinh</span>
        <span class="chip green">${num(data.with_evidence)} có minh chứng chấm</span>
        <span class="chip">${num(data.without_evidence)} chưa đủ minh chứng</span>
        <span class="chip amber">${num(data.with_priority)} cần xem tiêu chí</span>
        <span class="chip">${num(data.pending_count)} bài đang chờ xử lý</span></div>
        <p class="small muted">${esc(data.method_note)}</p></section>
      <section class="panel stack"><h2>Gợi ý phân nhóm hỗ trợ theo Radar 2.0</h2>
        <div class="cards">${[
          ['knowledge_gap', 'Cần củng cố kiến thức nền', 'amber', 'Giao bài Mức 1 (Cơ bản) ôn lại khái niệm/ví dụ cốt lõi.'],
          ['skill_gap', 'Yếu kỹ năng thao tác', 'amber', 'Giao bài luyện tập trung kỹ năng (đổi đơn vị, tính toán, trình bày).'],
          ['hint_dependent', 'Phụ thuộc gợi ý', 'blue', 'Giao bài tương tự nhưng luyện tự làm không mở gợi ý.'],
          ['ready_to_advance', 'Vững nền tảng · Sẵn sàng mở rộng', 'green', 'Giao bài Mức 2–3 (Vận dụng / Mở rộng) để phát triển năng lực.'],
        ].map(([cat, title, cls, tip]) => {
          const members = (data.students || []).filter((s) => s.diagnosis?.category === cat);
          return `<article class="card"><div class="row"><b>${esc(title)}</b><span class="space"></span><span class="chip ${cls}">${members.length} em</span></div><p class="small muted" style="margin:6px 0">${members.length ? members.slice(0, 8).map((m) => esc(m.alias)).join(', ') + (members.length > 8 ? '…' : '') : 'Chưa có học sinh trong nhóm này.'}</p><p class="small" style="margin:0">${esc(tip)}</p></article>`;
        }).join('')}</div></section>
      <section class="panel stack"><h2>Tiêu chí cần quan tâm ở cấp lớp</h2>
        ${data.skills.length?`<div class="cards">${data.skills.slice(0,12).map(s=>`<article class="card">
          <div class="row"><b>${esc(s.skill_name)}</b><span class="space"></span><span class="chip amber">${num(s.student_count)} em</span></div>
          <p class="small muted">${num(s.confirmed_student_count)} em có minh chứng giáo viên đã xác nhận · ${num(s.criterion_count)} tiêu chí dưới ngưỡng.</p>
          <p class="small">Gợi ý giáo viên: xem bài và tổ chức hướng dẫn ngắn theo nhóm; kiểm tra lại bằng câu hỏi phù hợp trước khi kết luận.</p>
          </article>`).join('')}</div>`:empty('Chưa có tiêu chí dưới ngưỡng','Có thể lớp chưa đủ bài được chấm, hoặc điểm hiện tại chưa chỉ ra vấn đề cần xem lại.')}</section>
      <section class="panel stack"><h2>Theo dõi từng học sinh</h2><p class="small muted">Lọc, tìm kiếm rồi chọn “Xem minh chứng” để đối chiếu điểm, nhận xét và lịch sử nộp bài.</p>
        <div id="insights-student-table"></div></section>
      <section class="panel stack" id="insights-student-detail"></section>`;
    const renderTable=()=>{
      const filter=state.insightsFilter||'all', query=(state.insightsSearch||'').trim().toLocaleLowerCase('vi');
      const rows=data.students.filter(s=>(!query||`${s.alias} ${s.class_name}`.toLocaleLowerCase('vi').includes(query))&&
        (filter==='all'||filter==='pending'&&s.pending_count>0||filter==='priority'&&s.priority_skills.length>0||filter==='unknown'&&s.evidence_count===0));
      $('#insights-student-table').innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr>
        <th>Học sinh</th><th>Lớp</th><th>Vấn đề cần xem</th><th>Lượt nộp / bài khác nhau</th><th>Chờ xử lý</th><th>Minh chứng</th><th>Chi tiết</th>
        </tr></thead><tbody>${rows.map(s=>`<tr>
        <td><b>${esc(s.alias)}</b></td><td>${esc(s.class_name)}</td>
        <td>${s.priority_skills.length?s.priority_skills.map(x=>esc(x.skill_name)).join(', '):esc(s.status_label)}</td>
        <td>${num(s.attempt_count)} / ${num(s.assignment_count)}</td><td>${num(s.pending_count)}</td><td>${num(s.evidence_count)} tiêu chí
        <span class="muted small">(${num(s.confirmed_criteria)} đã xác nhận)</span></td>
        <td><button class="mini-action" data-select-student="${esc(s.student_id)}" ${s.student_id===selected?'aria-current="true"':''}>Xem minh chứng</button></td>
        </tr>`).join('')}</tbody></table></div>`:empty('Không có học sinh phù hợp','Hãy điều chỉnh bộ lọc hoặc tìm tên khác.');
      $$('[data-select-student]').forEach(button=>button.onclick=()=>{
        state.insightsStudent=button.dataset.selectStudent;renderTeachingInsights();
      });
    };
    const renderDetail=()=>{
      if(!detail){$('#insights-student-detail').innerHTML=empty('Chưa chọn học sinh');return;}
      $('#insights-student-detail').innerHTML=`<div class="row"><h2>Minh chứng cá nhân · ${esc(detail.alias)}</h2><span class="space"></span>
        <button class="btn compact" id="insights-open-profile">Mở hồ sơ học tập</button></div>
        <div class="row"><span class="chip">${num(detail.attempt_count)} lượt nộp</span>
        <span class="chip">${num(detail.assignment_count)} đề khác nhau</span>
        <span class="chip green">${num(detail.confirmed_criteria)} tiêu chí đã chốt</span>
        <span class="chip">${num(detail.provisional_criteria)} tiêu chí AI tạm thời</span>
        <span class="chip amber">${num(detail.pending_count)} bài cần xử lý</span></div>
        <p class="muted small">Lần nộp gần nhất: ${fmt(detail.last_submitted_at)}. ${esc(detail.status_label)}. ${num(detail.corrected_criteria)} tiêu chí vượt ngưỡng sau khi nộp lại; ${num(detail.declined_criteria)} tiêu chí xuống dưới ngưỡng.</p>
        <h3>Tiêu chí cần giáo viên xem</h3>
        ${detail.issues.length?`<div class="cards">${detail.issues.slice(0,18).map(issue=>`<article class="card">
          <div class="row"><b>${esc(issue.skill_name)}</b><span class="space"></span><span class="chip ${issue.is_confirmed?'green':'amber'}">${esc(sourceLabel(issue.source))}</span></div>
          <p><b>${esc(issue.criterion)}</b> · ${num(issue.score)} / ${num(issue.max_points)} điểm</p>
          <p class="small muted">${esc(issue.assignment_title)} · ${issue.question_id==='ALL'?'Toàn bài':'Câu '+esc(issue.question_id)}</p>
          <p>${esc(issue.feedback||'Cần đối chiếu lời giải và rubric gốc trước khi nhận định.')}</p>
          <button class="mini-action" data-review-submission="${esc(issue.submission_id)}">Mở bài chấm để đối chiếu</button>
          </article>`).join('')}</div>`:empty('Chưa có tiêu chí dưới ngưỡng','Nếu chưa có minh chứng thì chưa thể kết luận; tiếp tục theo dõi những bài đã giao.')}
        <h3>Lịch sử làm bài gần đây</h3>${detail.history.length?`<div class="table-wrap"><table><thead><tr>
          <th>Ngày nộp</th><th>Bài làm</th><th>Lần</th><th>Điểm</th><th>Nguồn chấm</th><th>Trạng thái</th>
          </tr></thead><tbody>${detail.history.map(s=>`<tr>
          <td>${fmt(s.created_at)}</td><td><button class="mini-action" data-review-submission="${esc(s.submission_id)}">${esc(s.assignment_title)}</button></td>
          <td>${num(s.attempt_no)}${s.submission_origin==='teacher_photo'?' · GV nộp ảnh':s.assisted?' · có hỗ trợ':''}</td>
          <td>${s.score===null?'Chưa chấm':`${mark(s.score)} / ${num(s.max_score)}`}</td>
          <td>${s.source?esc(sourceLabel(s.source)):'—'}</td><td>${esc(s.status)}</td>
          </tr>`).join('')}</tbody></table></div>`:empty('Chưa có bài nộp','Học sinh chưa gửi bài nào.')}
        <p class="small muted">${esc(detail.method_note)} Điểm giữa các đề có độ khó khác nhau không nên so sánh như cùng một phép đo.</p>`;
      $('#insights-open-profile').onclick=()=>{state.selectedStudent=detail.student_id;navigate('profiles');};
      $$('[data-review-submission]').forEach(button=>button.onclick=()=>{
        state.selectedSubmission=button.dataset.reviewSubmission;navigate('reviews');
      });
    };
    renderTable();renderDetail();
    $('#insights-filter').onchange=e=>{state.insightsFilter=e.target.value;renderTable();};
    $('#insights-search').oninput=e=>{state.insightsSearch=e.target.value;renderTable();};
  }catch(error){
    if(state.route==='insights')$('#insights-body').innerHTML=`<section class="panel"><p>${esc(error.message)}</p></section>`;
  }
}
