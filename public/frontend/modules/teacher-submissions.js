// Teacher-only paper-photo intake. No student account switching, no task generation.
import {main,state} from '../core/state.js';
import {$,$$,esc,fmt,nowId,num} from '../core/dom.js';
import {api,refreshData} from '../core/api.js';
import {bindSubmissionLinks,empty,notice,options,pageHeading,toast} from '../core/ui.js';
import {imagesForm,bindImages} from './attachments.js';

function draft(){
  return (state.teacherPhotoDraft ||= {
    class_name:'',student_id:'',assignment_id:'',answer:'',intake_note:'',
    images:[],client_request_id:nowId(),last_saved:null,
  });
}
function eligibleStudents(className){
  return state.data.students.filter(s=>!s.archived_at && (!className||s.class_name===className))
    .sort((a,b)=>(a.alias||'').localeCompare(b.alias||'','vi'));
}
export function renderTeacherSubmissions(){
  if(state.user?.role!=='teacher'){
    main.innerHTML=empty('Chỉ giáo viên được nộp ảnh hộ học sinh.');return;
  }
  const d=draft();
  const classes=[...new Set(state.data.students.filter(s=>!s.archived_at).map(s=>s.class_name).filter(Boolean))].sort();
  const students=eligibleStudents(d.class_name);
  const assignments=state.data.assignments.filter(a=>a.approved).sort((a,b)=>(b.updated_at||b.created_at||'').localeCompare(a.updated_at||a.created_at||''));
  if(!students.some(s=>s.id===d.student_id))d.student_id='';
  if(!assignments.some(a=>a.id===d.assignment_id))d.assignment_id='';
  const selected=state.data.students.find(s=>s.id===d.student_id);
  const assignment=assignments.find(a=>a.id===d.assignment_id);

  // Map existing submissions per student for the selected assignment
  const subsByStudent=new Map();
  if(d.assignment_id){
    for(const sub of (state.data.submissions||[])){
      if(sub.assignment_id!==d.assignment_id||!sub.student_id)continue;
      if(!subsByStudent.has(sub.student_id))subsByStudent.set(sub.student_id,[]);
      subsByStudent.get(sub.student_id).push(sub);
    }
  }
  const submittedStudentCount=d.assignment_id?students.filter(s=>(subsByStudent.get(s.id)?.length||0)>0).length:0;
  const unsubmittedStudentCount=d.assignment_id?(students.length-submittedStudentCount):0;
  const existingForSelected=selected&&d.assignment_id?(subsByStudent.get(selected.id)||[]):[];
  const latestExisting=existingForSelected.slice().sort((a,b)=>(b.created_at||'').localeCompare(a.created_at||''))[0]||null;

  const studentOptions=students.map(s=>{
    const base=`${s.alias} · ${s.class_name}`;
    if(!d.assignment_id)return [s.id,base];
    const cnt=subsByStudent.get(s.id)?.length||0;
    return [s.id,cnt>0?`✓ ${base} — Đã nộp (${cnt} lần)`:`○ ${base} — Chưa nộp`];
  });

  const recent=state.data.submissions.filter(s=>s.submission_origin==='teacher_photo').slice(0,8);
  main.innerHTML=`<section class="panel stack">
    ${!state.data.students.length?'<p>Chưa có học sinh. Hãy vào <b>Lớp học</b> để nhập danh sách.</p>':''}
    ${!assignments.length?'<p>Chưa có đề đã duyệt. Hãy duyệt hướng dẫn chấm trong <b>Đề & hướng dẫn chấm</b> trước.</p>':''}
    <form id="teacher-photo-form" class="stack">
      <div class="fields three">
        <div class="field"><label for="photo-class">1. Lớp</label><select id="photo-class">${options([['','Tất cả lớp'],...classes.map(c=>[c,c])],d.class_name)}</select></div>
        <div class="field"><label for="photo-assignment">2. Đề đã duyệt</label><select id="photo-assignment" required>${options([['','— Chọn đề —'],...assignments.map(a=>[a.id,`${a.title} · ${a.mode==='assessment'?'Kiểm tra':'Bài tập'}`])],d.assignment_id)}</select></div>
        <div class="field"><label for="photo-student">3. Học sinh${d.assignment_id?` (Chưa nộp: ${unsubmittedStudentCount} · Đã nộp: ${submittedStudentCount})`:''}</label><select id="photo-student" required>${options([['','— Chọn học sinh —'],...studentOptions],d.student_id)}</select></div>
      </div>
      ${existingForSelected.length?`<div class="callout warn"><b>⚠️ Học sinh ${esc(selected.alias)} đã nộp bài cho đề này (${existingForSelected.length} lần${latestExisting?`, gần nhất lúc ${fmt(latestExisting.created_at)}`:''}).</b> Nếu tiếp tục lưu, hệ thống sẽ tạo bản <b>nộp lại lần ${existingForSelected.length+1}</b>.</div>`:''}
      <p class="small muted">${selected?`Học sinh: <b>${esc(selected.alias)} · ${esc(selected.class_name)}</b>${d.assignment_id?(existingForSelected.length?` (<span style="color:#B45309;font-weight:700">Đã nộp ${existingForSelected.length} lần</span>)`:' (<span style="color:#15803D;font-weight:700">Chưa nộp</span>)'):''}. `:'Chọn đề trước để xem rõ học sinh nào đã nộp / chưa nộp. '}${assignment?`Đề: <b>${esc(assignment.title)}</b> (${assignment.mode==='assessment'?'chấm giáo viên':'chấm AI khi có kết nối'}).`:'Đề phải có rubric được giáo viên duyệt.'}</p>
      ${imagesForm()}
      <div class="field"><label for="photo-answer">Nội dung văn bản đọc thêm (không bắt buộc)</label><textarea id="photo-answer" maxlength="12000" rows="3" placeholder="Có thể gõ lời giải nếu ảnh mờ; không cần nhập tên/mã học sinh vào nội dung">${esc(d.answer)}</textarea></div>
      <div class="field"><label for="photo-note">Ghi chú thu bài (chỉ giáo viên xem, không gửi vào nội dung chấm AI)</label><input id="photo-note" maxlength="500" placeholder="Ví dụ: bài thu ngày ..." value="${esc(d.intake_note)}"></div>
      <div class="callout warn"><b>Kiểm tra trước khi lưu:</b> tên học sinh · lớp · đề · thứ tự các trang ảnh. Ảnh đưa sang Gemini khi AI chấm, vì vậy tránh chụp thông tin cá nhân không cần thiết.</div>
      <button id="submit-work" type="submit" class="btn primary" ${!students.length||!assignments.length?'disabled':''}>${existingForSelected.length?`Xác nhận nộp lại lần ${existingForSelected.length+1}`:'Lưu bài và chuyển sang học sinh tiếp theo'}</button>
      <div class="notice" id="work-notice" role="status"></div>
    </form></section>
    <section class="panel stack"><div class="row"><h2>Ảnh vừa nhập hộ học sinh</h2><span class="space"></span><button class="btn compact" id="photo-refresh" type="button">Làm mới</button></div>
      ${recent.length?`<div class="table-wrap"><table><thead><tr><th>Học sinh</th><th>Đề</th><th>Thời gian</th><th>Trạng thái</th><th></th></tr></thead><tbody>${recent.map(s=>`<tr><td>${esc(s.student_alias)} · ${esc(s.class_name)}</td><td>${esc(s.assignment_title)}</td><td>${fmt(s.created_at)}</td><td>${esc(s.status)}</td><td><button class="mini-action" type="button" data-submission="${esc(s.id)}">Xem bài</button></td></tr>`).join('')}</tbody></table></div>`:empty('Chưa có bài do giáo viên nhập','Những bài vừa lưu sẽ hiện tại đây.')}
    </section>`;
  const save=()=>{
    d.student_id=$('#photo-student')?.value||'';
    d.assignment_id=$('#photo-assignment')?.value||'';
    d.answer=$('#photo-answer')?.value||'';
    d.intake_note=$('#photo-note')?.value||'';
  };
  $('#photo-class').onchange=e=>{save();d.class_name=e.target.value;d.student_id='';renderTeacherSubmissions();};
  $('#photo-student').onchange=e=>{save();d.student_id=e.target.value;renderTeacherSubmissions();};
  $('#photo-assignment').onchange=e=>{save();d.assignment_id=e.target.value;renderTeacherSubmissions();};
  $('#photo-answer').oninput=save;
  $('#photo-note').oninput=save;
  bindImages(d);
  $('#photo-refresh').onclick=async()=>{try{await refreshData();renderTeacherSubmissions();}catch(e){toast(e.message,true);}};
  bindSubmissionLinks();
  $('#teacher-photo-form').onsubmit=async e=>{
    e.preventDefault();save();
    if(!d.student_id||!d.assignment_id){notice('work-notice','Chọn đúng học sinh và đề đã duyệt.',true);return;}
    if(!d.images?.length){notice('work-notice','Chọn ít nhất một ảnh bài làm.',true);return;}
    const prevCount=subsByStudent.get(d.student_id)?.length||0;
    const confirmMsg=prevCount>0
      ? `CẢNH BÁO: Học sinh ${selected?.alias||'này'} (${selected?.class_name||''}) ĐÃ CÓ ${prevCount} bài nộp cho đề “${assignment?.title||''}”.\n\nThầy/cô có chắc chắn muốn nộp lại lần ${prevCount+1} (${d.images.length} trang ảnh) không?`
      : `Xác nhận nộp ${d.images.length} trang ảnh cho ${selected?.alias||'học sinh'} (${selected?.class_name||''}), đề “${assignment?.title||''}”?`;
    if(!window.confirm(confirmMsg))return;
    state.busy=true;$('#submit-work').disabled=true;
    notice('work-notice','Đang lưu ảnh và chuyển vào quy trình chấm…');
    try{
      const result=await api('/api/teacher-submissions',{
        student_id:d.student_id,assignment_id:d.assignment_id,
        images:d.images.map(img=>img.data),answer:d.answer,
        intake_note:d.intake_note,client_request_id:d.client_request_id,
      });
      d.last_saved=result.submission.id;
      d.student_id='';d.answer='';d.intake_note='';d.images=[];
      d.client_request_id=nowId();
      await refreshData();
      state.busy=false;
      renderTeacherSubmissions();
      notice('work-notice',result.duplicate?'Bài đã được lưu trước đó; không tạo bản trùng.':
        `Đã lưu bài cho ${selected?.alias||'học sinh'}. Hãy chọn học sinh tiếp theo.`);
    }catch(error){
      state.busy=false;$('#submit-work').disabled=false;
      notice('work-notice',error.message,true);
    }
  };
}
