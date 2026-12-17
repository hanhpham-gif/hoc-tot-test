import {watchSession} from './session.js';
export function mountAccounts(root,{admin=false,navigation=null,noticeNode=null}={}){
if(!root)return;
const base=admin?'/admin/':'/accounts/';
const esc=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
async function api(op,body){const r=await fetch(base+'api/'+op,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const value=await r.json();if(!r.ok)throw Error(value.error||'Không xử lý được yêu cầu.');return value;}
function notice(message,error=false){const node=noticeNode||document.querySelector('#account-notice');if(!node)return;node.textContent=message;node.className=error?'error':'';node.hidden=false;node.scrollIntoView({block:'nearest',behavior:'smooth'});}

let cachedData=null,assignTeacherId=null;

function renderMatrixView(teacher,d){
 const classes=d.school_classes||[];
 let subjects=[...(d.subjects||['KHTN','Toán','Ngữ văn','Tiếng Anh'])];
 const checkedSet=new Set((teacher.assignments||[]).map(x=>x.subject.toLocaleLowerCase('vi')+'|'+x.class_name.toLocaleLowerCase('vi')));
 const draw=()=>{
  root.innerHTML=`<section class="panel stack">
   <div class="assign-matrix-header">
    <div>
     <button type="button" class="btn compact" id="matrix-back">← Quay lại danh sách</button>
     <h2 class="assign-teacher-name" style="margin:10px 0 2px">${esc(teacher.alias)}</h2>
     <p class="small muted" style="margin:0">${esc(teacher.email||'')}</p>
    </div>
    <div class="row">
     <button type="button" class="btn" id="matrix-add-subject">+ Thêm môn</button>
     <button type="button" class="btn primary" id="matrix-save">Lưu</button>
    </div>
   </div>
   ${classes.length?`<div class="table-wrap"><table class="assign-matrix">
    <thead>
     <tr>
      <th class="matrix-corner">Lớp \\ Môn</th>
      ${subjects.map(s=>`<th>${esc(s)}</th>`).join('')}
     </tr>
    </thead>
    <tbody>
     ${classes.map(cls=>`<tr>
      <th class="matrix-class">${esc(cls)}</th>
      ${subjects.map(sub=>{
       const k=sub.toLocaleLowerCase('vi')+'|'+cls.toLocaleLowerCase('vi');
       return `<td><input type="checkbox" data-matrix-cell data-subject="${esc(sub)}" data-class="${esc(cls)}" ${checkedSet.has(k)?'checked':''} aria-label="${esc(cls)} - ${esc(sub)}"></td>`;
      }).join('')}
     </tr>`).join('')}
    </tbody>
   </table></div>`:'<p class="empty-note">Chưa có lớp học nào trong danh sách nhà trường. Hãy tạo lớp tại bàn Giáo viên (Lớp học) trước khi phân công.</p>'}
  </section>`;

  root.querySelector('#matrix-back').onclick=()=>{assignTeacherId=null;render();};
  root.querySelectorAll('[data-matrix-cell]').forEach(cb=>cb.onchange=()=>{
   const k=cb.dataset.subject.toLocaleLowerCase('vi')+'|'+cb.dataset.class.toLocaleLowerCase('vi');
   if(cb.checked)checkedSet.add(k);else checkedSet.delete(k);
  });
  root.querySelector('#matrix-add-subject').onclick=async()=>{
   const name=prompt('Nhập tên môn học mới (ví dụ: Vật lí, Hóa học, Sinh học, Tin học...):');
   if(!name||!name.trim())return;
   const clean=name.trim();
   if(subjects.some(s=>s.toLocaleLowerCase('vi')===clean.toLocaleLowerCase('vi'))){notice('Môn học này đã có trong bảng.',true);return;}
   try{
    const res=await api('add-subject',{subject:clean});
    subjects=res.subjects||[...subjects,clean];
    draw();
   }catch(e){notice(e.message,true);}
  };
  root.querySelector('#matrix-save').onclick=async e=>{
   const btn=e.target;btn.disabled=true;
   const assignments=[];
   root.querySelectorAll('[data-matrix-cell]:checked').forEach(cb=>assignments.push({subject:cb.dataset.subject,class_name:cb.dataset.class}));
   try{
    await api('assign-matrix',{account_id:teacher.id,assignments,subjects});
    assignTeacherId=null;
    await render();
    notice(`Đã lưu phân công cho ${teacher.alias}.`);
   }catch(err){notice(err.message,true);btn.disabled=false;}
  };
 };
 draw();
}

async function render(){
 try{
  const d=await api('data');
  cachedData=d;
  if(!admin){
   location.replace(d.is_admin?'/admin/':d.account?.status==='approved'?'/teacher/':'/');
   return;
  }
  const pageTitle=document.querySelector('#page-title'),pageDesc=document.querySelector('#page-description');
  if(pageTitle)pageTitle.textContent='Quản trị hệ thống';
  if(navigation)navigation.innerHTML='<a class="btn primary admin-back-btn" href="/teacher/" title="Về trang Giáo viên">← Về trang GV</a>';
  if(pageDesc){
   pageDesc.innerHTML=`<label class="admin-policy-toggle"><input type="checkbox" id="policy-approval-toggle" ${d.teacher_approval_required?'checked':''}> Yêu cầu Admin phê duyệt tài khoản giáo viên mới</label>`;
   const toggle=pageDesc.querySelector('#policy-approval-toggle');
   if(toggle)toggle.onchange=async()=>{
    const next=toggle.checked;
    const msg=next
     ?'Xác nhận BẬT yêu cầu Admin phê duyệt cho các tài khoản giáo viên đăng ký mới?'
     :'Xác nhận TẮT yêu cầu phê duyệt? Giáo viên đăng ký mới sẽ được vào ngay (không tự mở khóa tài khoản đang chờ/đã khóa).';
    if(!confirm(msg)){toggle.checked=!next;return;}
    toggle.disabled=true;
    try{await api('registration-policy',{teacher_approval_required:next});notice(next?'Đã bật yêu cầu phê duyệt giáo viên mới.':'Đã tắt yêu cầu phê duyệt giáo viên mới.');}
    catch(e){toggle.checked=!next;notice(e.message,true);}
    finally{toggle.disabled=false;}
   };
  }

  if(assignTeacherId){
   const target=(d.accounts||[]).find(a=>a.id===assignTeacherId);
   if(target){renderMatrixView(target,d);return;}
   assignTeacherId=null;
  }

  const accounts=d.accounts||[];
  const promptSources=d.prompt_sources||[];
  root.innerHTML=`
   <section class="panel">
    <div class="table-wrap">
     <table class="admin-table">
      <thead>
       <tr>
        <th style="width:44px">Duyệt</th>
        <th>Giáo viên</th>
        <th>Môn / lớp được phân công</th>
        <th style="width:190px">Thao tác</th>
       </tr>
      </thead>
      <tbody>
       ${accounts.map(a=>`<tr>
        <td style="text-align:center"><input type="checkbox" data-approve-toggle="${esc(a.id)}" data-alias="${esc(a.alias)}" ${a.status==='approved'?'checked':''} aria-label="Duyệt hoạt động cho ${esc(a.alias)}"></td>
        <td><strong>${esc(a.alias)}</strong><br><span class="small muted">${esc(a.email||'')}</span></td>
        <td><span class="${a.assignment_summary&&a.assignment_summary!=='Chưa phân công'?'assign-summary':'muted'}">${esc(a.assignment_summary||'Chưa phân công')}</span></td>
        <td>
         <div class="row" style="gap:8px;flex-wrap:nowrap">
          <button type="button" class="btn compact" data-open-assign="${esc(a.id)}">Phân công</button>
          <button type="button" class="btn compact btn-delete-outline" data-delete-teacher="${esc(a.id)}" data-alias="${esc(a.alias)}">Xóa</button>
         </div>
        </td>
       </tr>`).join('')}
      </tbody>
     </table>
    </div>
    ${accounts.length?'':'<p class="muted" style="margin-top:12px">Chưa có tài khoản giáo viên nào.</p>'}
   </section>
   <section class="panel">
    <h2>Prompt giáo viên</h2>
    <label>Giáo viên nguồn<select id="prompt-source"><option value="">Chọn giáo viên</option>${promptSources.map(a=>`<option value="${esc(a.id)}">${esc(a.alias)}${a.email?' · '+esc(a.email):''}</option>`).join('')}</select></label>
    <div id="admin-prompt-library"></div>
   </section>`;

  root.querySelectorAll('[data-approve-toggle]').forEach(cb=>cb.onchange=async()=>{
   const id=cb.dataset.approveToggle,alias=cb.dataset.alias,approve=cb.checked;
   const msg=approve
    ?`Xác nhận DUYỆT cho phép giáo viên "${alias}" hoạt động?`
    :`Xác nhận TẠM KHÓA tài khoản giáo viên "${alias}"?`;
   if(!confirm(msg)){cb.checked=!approve;return;}
   cb.disabled=true;
   try{
    await api('status',{id,status:approve?'approved':'locked'});
    await render();
    notice(approve?`Đã duyệt tài khoản ${alias}.`:`Đã tạm khóa tài khoản ${alias}.`);
   }catch(e){cb.checked=!approve;cb.disabled=false;notice(e.message,true);}
  });

  root.querySelectorAll('[data-open-assign]').forEach(btn=>btn.onclick=()=>{
   assignTeacherId=btn.dataset.openAssign;
   const target=(cachedData?.accounts||[]).find(a=>a.id===assignTeacherId);
   if(target)renderMatrixView(target,cachedData);
  });

  root.querySelectorAll('[data-delete-teacher]').forEach(btn=>btn.onclick=async()=>{
   const id=btn.dataset.deleteTeacher,alias=btn.dataset.alias;
   if(!confirm(`Xác nhận XÓA tài khoản giáo viên "${alias}"? (Bài làm và điểm đã chấm của học sinh vẫn được giữ nguyên).`))return;
   btn.disabled=true;
   try{
    await api('delete-teacher',{id});
    await render();
    notice(`Đã xóa tài khoản giáo viên ${alias}.`);
   }catch(e){btn.disabled=false;notice(e.message,true);}
  });

  const sourceSelect=root.querySelector('#prompt-source'),libraryNode=root.querySelector('#admin-prompt-library');
  sourceSelect.onchange=async()=>{
   const source=sourceSelect.value;libraryNode.textContent=source?'Đang tải Prompt...':'';if(!source)return;
   try{
    const data=await api('prompts?id='+encodeURIComponent(source));
    if(sourceSelect.value!==source)return;
    const targets=accounts.filter(a=>a.id!==source&&a.status==='approved');
    libraryNode.innerHTML=data.prompts.map(lib=>`<section class="manage-block"><h3>${lib.kind==='grading'?'Prompt chấm bài':'Prompt soạn đề'}</h3>${lib.versions.map(v=>`<details><summary>${esc(v.name)}${lib.active_id===v.id?' · Đang dùng':''}</summary><textarea readonly rows="10" aria-label="Nội dung Prompt">${esc(v.text)}</textarea><form data-action="share-prompt"><input type="hidden" name="source_id" value="${esc(source)}"><input type="hidden" name="kind" value="${esc(lib.kind)}"><input type="hidden" name="version_id" value="${esc(v.id)}"><input type="hidden" name="expected_revision" value="${esc(v.revision)}"><label>Chia sẻ bản sao cho<select required name="target_id"><option value="">Chọn giáo viên nhận</option>${targets.map(a=>`<option value="${esc(a.id)}">${esc(a.alias)} · ${esc(a.email)}</option>`).join('')}</select></label><button class="btn primary">Chia sẻ Prompt</button></form></details>`).join('')}</section>`).join('');
   }catch(e){if(sourceSelect.value===source)libraryNode.textContent=e.message;}
  };
 }catch(e){root.textContent=e.message;notice(e.message,true);}
}

root.addEventListener('submit',async e=>{
 e.preventDefault();
 const f=e.target,op=f.dataset.action;if(!op)return;
 const b=e.submitter;if(b)b.disabled=true;
 try{
  await api(op,Object.fromEntries(new FormData(f)));
  await render();
  notice('Đã chia sẻ bản sao Prompt thành công.');
 }catch(error){notice(error.message,true);if(b)b.disabled=false;}
});

render();
}
const standalone=document.querySelector('#account-page');
if(standalone)await watchSession();
if(standalone)mountAccounts(standalone,{admin:location.pathname.startsWith('/admin/')||location.pathname.startsWith('/teacher/accounts/'),navigation:document.querySelector('#account-navigation'),noticeNode:document.querySelector('#account-notice')});
