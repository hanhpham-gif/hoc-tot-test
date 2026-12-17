import {$,$$,esc} from '../core/dom.js';
import {state} from '../core/state.js';
import {api,refreshData} from '../core/api.js';
import {notice,options,toast} from '../core/ui.js';
import {supportGroups} from '../core/assignment-browser.js';

export function classroomModalsHTML(selectedClass){
 return `
 <div id="cls-modal-backdrop" class="ht-modal-backdrop hidden" role="dialog" aria-modal="true">
   <div class="ht-modal" id="cls-create-modal">
     <div class="ht-modal-head"><h2 id="cls-modal-title">Tạo lớp học</h2><button type="button" class="ht-icon-btn" data-close-modal aria-label="Đóng">✕</button></div>
     <form id="cls-form" class="stack" style="gap:14px">
       <div class="ht-form-row"><label for="cls-name-input">Tên lớp</label><input id="cls-name-input" required maxlength="80" placeholder="Ví dụ: 7A1 hoặc 8/1"></div>
       <div class="ht-form-row"><label for="cls-year-input">Năm học</label><input id="cls-year-input" maxlength="40" value="2026 - 2027" placeholder="Ví dụ: 2026 - 2027"></div>
       <div id="cls-form-notice" class="notice" role="status"></div>
       <div class="ht-modal-foot"><button type="button" class="btn" data-close-modal>Hủy</button><button type="submit" class="btn primary" id="cls-submit-btn">Lưu lớp</button></div>
     </form>
   </div>

   <div class="ht-modal hidden" id="st-modal">
     <div class="ht-modal-head"><h2 id="st-modal-title">Sửa thông tin học sinh</h2><button type="button" class="ht-icon-btn" data-close-modal aria-label="Đóng">✕</button></div>
     <form id="st-modal-form" class="stack" style="gap:12px">
       <div class="ht-form-row"><label for="st-alias">Nhập họ và tên *</label><input id="st-alias" required maxlength="100" placeholder="Ví dụ: Nguyễn Minh Bảo"></div>
       <div class="ht-form-row"><label for="st-code">Mã học sinh</label><input id="st-code" maxlength="60" placeholder="Để trống để tự tạo"></div>
       <div class="ht-form-row"><label for="st-sbd">Số báo danh</label><input id="st-sbd" maxlength="40" placeholder="Tùy chọn"></div>
       <div class="ht-form-row"><label>Giới tính</label><div class="row" style="gap:18px"><label class="check-label"><input type="radio" name="st-gender" value="Nam"> Nam</label><label class="check-label"><input type="radio" name="st-gender" value="Nữ"> Nữ</label><label class="check-label"><input type="radio" name="st-gender" value="" checked> Chưa chọn</label></div></div>
       <div class="ht-form-row"><label for="st-birth">Ngày sinh</label><input id="st-birth" type="date"></div>
       <div class="ht-form-row"><label for="st-phone">Số điện thoại</label><input id="st-phone" maxlength="30" placeholder="Số điện thoại học sinh"></div>
       <div class="ht-form-row"><label for="st-parent-phone">Số điện thoại phụ huynh</label><input id="st-parent-phone" maxlength="30" placeholder="Số điện thoại phụ huynh"></div>
       <div class="ht-form-row"><label for="st-email">Nhập email</label><input id="st-email" type="email" maxlength="120" placeholder="email@example.com"></div>
       <div class="ht-form-row"><label for="st-group">Nhóm hỗ trợ</label><select id="st-group">${options(supportGroups,'')}</select></div>
       <div class="ht-form-row"><label for="st-class">Lớp *</label><input id="st-class" required maxlength="80" value="${esc(selectedClass||'')}"></div>
       <div class="ht-form-row"><label for="st-note">Ghi chú</label><input id="st-note" maxlength="2000" placeholder="Ghi chú quản lý (chỉ giáo viên xem)"></div>
       <div id="st-form-notice" class="notice" role="status"></div>
       <div class="ht-modal-foot">
         <button type="button" class="btn compact hidden" id="st-reset-pw-btn" style="margin-right:auto">Đặt lại mật khẩu @123</button>
         <button type="button" class="btn" data-close-modal>Hủy</button>
         <button type="submit" class="btn primary" id="st-submit-btn">Cập nhật</button>
       </div>
     </form>
   </div>

   <div class="ht-modal hidden" id="excel-modal">
     <div class="ht-modal-head"><h2 id="excel-modal-title">Nhập danh sách từ Excel</h2><button type="button" class="ht-icon-btn" data-close-modal aria-label="Đóng">✕</button></div>
     <div class="stack" style="gap:12px">
       <p class="small muted" style="margin:0">Các cột mẫu: <b>MaHS, HoTen, Lop, NhomHoTro</b>. Để trống mã để tự tạo (mật khẩu mặc định <code>@123</code>). Cập nhật học sinh cũ giữ nguyên mật khẩu và bài làm. Tối đa 2000 dòng / 3 MB.</p>
       <div class="row" style="gap:10px;flex-wrap:wrap">
         <button type="button" class="btn" id="excel-download-template">Tải mẫu Excel (.xlsx)</button>
         <label class="btn primary" for="roster-file" style="cursor:pointer">Chọn tệp Excel (.xlsx)</label>
         <input id="roster-file" type="file" accept=".xlsx" style="display:none" aria-label="Chọn tệp danh sách Excel">
       </div>
       <div id="roster-notice" role="status" class="notice"></div>
       <div id="roster-preview"></div>
     </div>
   </div>
 </div>`;
}

export function bindClassroomActions(render, downloadFn){
 const backdrop=$('#cls-modal-backdrop');
 const clsModal=$('#cls-create-modal');
 const stModal=$('#st-modal');
 const excelModal=$('#excel-modal');
 let clsMode='create', editingClassName='', editingStudent=null;

 const closeAllMenus=()=>$$('.ht-dropdown-menu').forEach(m=>m.classList.add('hidden'));
 const closeModal=()=>{backdrop?.classList.add('hidden');clsModal?.classList.add('hidden');stModal?.classList.add('hidden');excelModal?.classList.add('hidden');};
 const openModal=(el)=>{closeAllMenus();backdrop.classList.remove('hidden');clsModal.classList.add('hidden');stModal.classList.add('hidden');excelModal.classList.add('hidden');el.classList.remove('hidden');};

 $$('[data-close-modal]').forEach(b=>b.onclick=closeModal);
 backdrop?.addEventListener('click',e=>{if(e.target===backdrop)closeModal();});

 // Dropdown toggles (Thêm lớp, Thêm học sinh, dấu ba chấm ⋯)
 $$('[data-menu-toggle]').forEach(btn=>{
   btn.onclick=e=>{
     e.stopPropagation();
     const id=btn.dataset.menuToggle;
     const target=document.getElementById(id);
     const wasOpen=target&&!target.classList.contains('hidden');
     closeAllMenus();
     if(target&&!wasOpen)target.classList.remove('hidden');
   };
 });
 document.addEventListener('click',closeAllMenus,{once:false});

 // Open create class modal
 $('#open-create-class')?.addEventListener('click',()=>{
   clsMode='create';editingClassName='';
   $('#cls-modal-title').textContent='Tạo lớp học mới';
   $('#cls-name-input').value='';
   $('#cls-year-input').value='2026 - 2027';
   $('#cls-submit-btn').textContent='Tạo lớp';
   notice('cls-form-notice','');
   openModal(clsModal);
   $('#cls-name-input').focus();
 });

 // Open edit class modal from ⋯ menu
 $$('[data-edit-class]').forEach(btn=>{
   btn.onclick=e=>{
     e.stopPropagation();
     clsMode='edit';editingClassName=btn.dataset.editClass;
     const rec=(state.data.classrooms||[]).find(c=>c.name===editingClassName);
     $('#cls-modal-title').textContent='Sửa thông tin lớp';
     $('#cls-name-input').value=editingClassName;
     $('#cls-year-input').value=rec?.school_year||'2026 - 2027';
     $('#cls-submit-btn').textContent='Cập nhật';
     notice('cls-form-notice','');
     openModal(clsModal);
     $('#cls-name-input').focus();
   };
 });

 // Submit create / edit class
 $('#cls-form')?.addEventListener('submit',async e=>{
   e.preventDefault();
   if(state.busy)return;state.busy=true;
   const btn=$('#cls-submit-btn');btn.disabled=true;
   try{
     const name=$('#cls-name-input').value.trim();
     const school_year=$('#cls-year-input').value.trim()||'2026 - 2027';
     if(clsMode==='create'){
       await api('/api/classes',{class_name:name,school_year});
       await refreshData();
       closeModal();render();toast(`Đã tạo lớp ${name}.`);
     }else{
       await api('/api/classes/rename',{class_name:editingClassName,new_name:name,school_year,expected_revision:state.data.roster_revision});
       if(state.selectedClass===editingClassName)state.selectedClass=name;
       await refreshData();
       closeModal();render();toast(`Đã cập nhật lớp ${name}.`);
     }
   }catch(err){notice('cls-form-notice',err.message,true);}
   finally{btn.disabled=false;state.busy=false;}
 });

 // Delete class permanently
 $$('[data-delete-class]').forEach(btn=>{
   btn.onclick=async e=>{
     e.stopPropagation();closeAllMenus();
     const name=btn.dataset.deleteClass;
     const count=(state.data.students||[]).filter(s=>s.class_name===name).length;
     if(!window.confirm(`Xóa vĩnh viễn lớp ${name}${count?` cùng ${count} học sinh`:''}? Thao tác này không thể hoàn tác.`))return;
     if(state.busy)return;state.busy=true;
     try{
       await api('/api/classes/delete',{class_name:name,expected_revision:state.data.roster_revision});
       if(state.selectedClass===name)state.selectedClass=null;
       await refreshData();render();toast(`Đã xóa lớp ${name}.`);
     }catch(err){toast(err.message,true);}
     finally{state.busy=false;}
   };
 });

 // Open Add Student modal
 $('#open-add-student')?.addEventListener('click',()=>{
   editingStudent=null;
   $('#st-modal-title').textContent='Thêm học sinh'+(state.selectedClass?' - '+state.selectedClass:'');
   $('#st-alias').value='';$('#st-code').value='';$('#st-sbd').value='';
   $('#st-birth').value='';$('#st-phone').value='';$('#st-parent-phone').value='';
   $('#st-email').value='';$('#st-group').value='';$('#st-class').value=state.selectedClass||'';
   $('#st-note').value='';
   const rad=stModal.querySelector('input[name="st-gender"][value=""]');if(rad)rad.checked=true;
   $('#st-reset-pw-btn').classList.add('hidden');
   $('#st-submit-btn').textContent='Thêm học sinh';
   notice('st-form-notice','Mật khẩu đăng nhập ban đầu của học sinh mới là @123.');
   openModal(stModal);
   $('#st-alias').focus();
 });

 // Open Edit Student modal
 $$('[data-edit-student]').forEach(btn=>{
   btn.onclick=()=>{
     const s=(state.data.students||[]).find(x=>x.id===btn.dataset.editStudent);if(!s)return;
     editingStudent={...s};
     $('#st-modal-title').textContent='Sửa thông tin học sinh - '+s.class_name;
     $('#st-alias').value=s.alias||'';
     $('#st-code').value=s.student_code||'';
     $('#st-sbd').value=s.exam_number||'';
     $('#st-birth').value=s.birth_date||'';
     $('#st-phone').value=s.phone||'';
     $('#st-parent-phone').value=s.parent_phone||'';
     $('#st-email').value=s.email||'';
     $('#st-group').value=s.support_group||'good';
     $('#st-class').value=s.class_name||'';
     $('#st-note').value=s.teacher_note||'';
     const g=s.gender||'';
     const rad=stModal.querySelector(`input[name="st-gender"][value="${g}"]`)||stModal.querySelector('input[name="st-gender"][value=""]');
     if(rad)rad.checked=true;
     $('#st-reset-pw-btn').classList.remove('hidden');
     $('#st-submit-btn').textContent='Cập nhật';
     notice('st-form-notice','');
     openModal(stModal);
     $('#st-alias').focus();
   };
 });

 // Reset password button inside edit modal
 $('#st-reset-pw-btn')?.addEventListener('click',async()=>{
   if(!editingStudent)return;
   if(!window.confirm(`Đặt mật khẩu của ${editingStudent.alias} (${editingStudent.student_code}) về @123?`))return;
   try{
     await api('/api/students/'+encodeURIComponent(editingStudent.id)+'/reset-password',{});
     toast('Đã đặt lại mật khẩu thành @123.');
   }catch(err){notice('st-form-notice',err.message,true);}
 });

 // Submit Add / Edit Student modal
 $('#st-modal-form')?.addEventListener('submit',async e=>{
   e.preventDefault();
   if(state.busy)return;state.busy=true;
   const btn=$('#st-submit-btn');btn.disabled=true;
   const gender=stModal.querySelector('input[name="st-gender"]:checked')?.value||'';
   const payload={
     alias:$('#st-alias').value.trim(),
     student_code:$('#st-code').value.trim(),
     exam_number:$('#st-sbd').value.trim(),
     gender,
     birth_date:$('#st-birth').value.trim(),
     phone:$('#st-phone').value.trim(),
     parent_phone:$('#st-parent-phone').value.trim(),
     email:$('#st-email').value.trim(),
     support_group:$('#st-group').value,
     class_name:$('#st-class').value.trim(),
     teacher_note:$('#st-note').value.trim(),
   };
   try{
     if(!editingStudent){
       const res=await api('/api/students',{...payload,condition:'personalized'});
       state.selectedClass=res.student.class_name;
       await refreshData();closeModal();render();
       toast(`Đã thêm ${res.student.alias} · Mã HS: ${res.code} · MK: @123`);
     }else{
       const res=await api('/api/students/'+encodeURIComponent(editingStudent.id),{...payload,expected_revision:editingStudent.record_revision});
       state.selectedClass=res.student.class_name;
       await refreshData();closeModal();render();
       toast('Đã cập nhật thông tin học sinh.');
     }
   }catch(err){notice('st-form-notice',err.message,true);}
   finally{btn.disabled=false;state.busy=false;}
 });

 // Save support group inline (marks manual lock)
 $$('[data-save-student]').forEach(b=>b.onclick=async()=>{
   const s=(state.data.students||[]).find(x=>x.id===b.dataset.saveStudent);if(!s)return;
   if(state.busy)return;state.busy=true;b.disabled=true;
   try{
     await api('/api/students/'+encodeURIComponent(s.id),{support_group:$('#group-'+s.id).value,support_group_manual:true,expected_revision:s.record_revision});
     await refreshData();render();toast('Đã lưu nhóm (chế độ GV giữ tay).');
   }catch(err){toast(err.message,true);b.disabled=false;}
   finally{state.busy=false;}
 });

 // Unlock manual override back to automatic grouping
 $$('[data-unlock-group]').forEach(b=>b.onclick=async()=>{
   const s=(state.data.students||[]).find(x=>x.id===b.dataset.unlockGroup);if(!s)return;
   if(state.busy)return;state.busy=true;b.disabled=true;
   try{
     await api('/api/students/'+encodeURIComponent(s.id),{support_group_manual:false,expected_revision:s.record_revision});
     await refreshData();render();toast('Đã bật lại chế độ tự động xếp nhóm cho '+s.alias+'.');
   }catch(err){toast(err.message,true);b.disabled=false;}
   finally{state.busy=false;}
 });

 // Auto-group entire selected class
 $('#auto-group-class')?.addEventListener('click',async()=>{
   const cls=state.selectedClass||'';
   if(state.busy)return;
   const lockedCount=(state.data.students||[]).filter(st=>!st.archived_at&&(!cls||st.class_name===cls)&&st.support_group_manual).length;
   let includeManual=false;
   if(lockedCount>0){
     const resetAll=window.confirm(`Lớp hiện có ${lockedCount} học sinh đang ở chế độ "GV giữ tay".\n\n- Bấm OK: Cập nhật lại TẤT CẢ (gồm cả HS giữ tay).\n- Bấm Hủy: Chỉ cập nhật các HS đang ở chế độ tự động.`);
     includeManual=resetAll;
   }
   state.busy=true;
   try{
     const res=await api('/api/students/auto-group',{class_name:cls,include_manual:includeManual});
     await refreshData();render();
     toast(`Đã xếp nhóm tự động cho ${res.updated} HS${res.locked?` (giữ nguyên ${res.locked} HS GV chọn tay)`:''}.`);
   }catch(err){toast(err.message,true);}
   finally{state.busy=false;}
 });

 // Permanent delete student(s)
 async function deleteStudents(ids){
   if(!ids.length)return;
   const one=(state.data.students||[]).find(s=>s.id===ids[0]);
   const label=ids.length===1?`${one?.alias||''} (${one?.student_code||''})`:`${ids.length} học sinh đã chọn`;
   if(!window.confirm(`Xóa vĩnh viễn ${label}? Thao tác này không thể hoàn tác.`))return;
   if(state.busy)return;state.busy=true;
   try{
     await api('/api/students/delete',{student_ids:ids,expected_revision:state.data.roster_revision});
     await refreshData();render();toast(`Đã xóa ${ids.length} học sinh.`);
   }catch(err){toast(err.message,true);}
   finally{state.busy=false;}
 }
 $$('[data-delete-student]').forEach(b=>b.onclick=()=>deleteStudents([b.dataset.deleteStudent]));

 // Checkboxes & search
 const checks=()=>$$('[data-student-check]');
 const updateSelection=()=>{
   const count=checks().filter(x=>x.checked).length;
   const delBtn=$('#delete-selected-students');
   if(delBtn){delBtn.textContent=`Xóa đã chọn (${count})`;delBtn.classList.toggle('hidden',!count);delBtn.disabled=!count;}
   const visible=checks().filter(x=>!x.closest('tr').hidden),master=$('#select-class-students');
   if(master){master.checked=visible.length>0&&visible.every(x=>x.checked);master.indeterminate=visible.some(x=>x.checked)&&!master.checked;}
 };
 checks().forEach(c=>c.onchange=updateSelection);
 $('#select-class-students')?.addEventListener('change',e=>{checks().filter(x=>!x.closest('tr').hidden).forEach(x=>x.checked=e.target.checked);updateSelection();});
 $('#delete-selected-students')?.addEventListener('click',()=>deleteStudents(checks().filter(x=>x.checked).map(x=>x.dataset.studentCheck)));
 $('#student-search')?.addEventListener('input',e=>{
   const q=e.target.value.trim().toLocaleLowerCase('vi');
   $$('[data-student-search]').forEach(row=>{row.hidden=!row.dataset.studentSearch.includes(q);});
   updateSelection();
 });

 // Excel import modal triggers
 $$('[data-open-excel]').forEach(btn=>{
   btn.onclick=()=>{
     $('#excel-modal-title').textContent=btn.dataset.openExcel==='update'?'Cập nhật thông tin bằng Excel':'Nhập danh sách từ Excel';
     $('#roster-preview').innerHTML='';notice('roster-notice','');$('#roster-file').value='';
     openModal(excelModal);
   };
 });
 $('#excel-download-template')?.addEventListener('click',()=>downloadFn('/api/students/template.xlsx','HocTot_MauHocSinh.xlsx'));
 $('#roster-file')?.addEventListener('change',async e=>{
   const file=e.target.files[0];if(!file)return;$('#roster-preview').innerHTML='';
   if(!file.name.toLowerCase().endsWith('.xlsx')||file.size>3*1024*1024){notice('roster-notice','Chọn tệp .xlsx tối đa 3 MB.',true);return;}
   state.busy=true;e.target.disabled=true;notice('roster-notice','Đang đọc và kiểm tra danh sách…');
   try{
     const bytes=new Uint8Array(await file.arrayBuffer());
     let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
     const preview=await api('/api/students/import-preview',{file:btoa(binary)});
     const created=preview.rows.filter(r=>r.action==='create').length;
     $('#roster-preview').innerHTML=`<p class="small"><b>Xem trước:</b> ${created} mới, ${preview.rows.length-created} cập nhật</p><div class="table-wrap" style="max-height:240px;overflow:auto"><table><thead><tr><th>Mã HS</th><th>Họ tên</th><th>Lớp</th><th>Thao tác</th></tr></thead><tbody>${preview.rows.map(r=>`<tr><td>${esc(r.student_code)}</td><td>${esc(r.alias)}</td><td>${esc(r.class_name)}</td><td>${r.action==='create'?'Thêm mới':'Cập nhật'}</td></tr>`).join('')}</tbody></table></div><div class="ht-modal-foot"><button class="btn primary" id="import-roster">Xác nhận nhập ${preview.rows.length} học sinh</button></div>`;
     notice('roster-notice','Kiểm tra danh sách trước khi bấm xác nhận.');
     $('#import-roster').onclick=async ev=>{
       ev.target.disabled=true;state.busy=true;
       try{
         const result=await api('/api/students/import',preview);
         await refreshData();closeModal();render();
         toast(`Đã thêm ${result.created}, cập nhật ${result.updated} học sinh.`);
       }catch(err){notice('roster-notice',err.message,true);ev.target.disabled=false;}
       finally{state.busy=false;}
     };
   }catch(err){notice('roster-notice',err.message,true);}
   finally{state.busy=false;e.target.disabled=false;}
 });
}
