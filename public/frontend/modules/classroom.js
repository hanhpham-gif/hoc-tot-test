import {classroomModalsHTML,bindClassroomActions} from './classroom-actions.js';
import {main,state} from '../core/state.js';
import {$,$$,esc,fmt} from '../core/dom.js';
import {bindProfileLinks,download,empty,options,toast} from '../core/ui.js';
import {supportGroups} from '../core/assignment-browser.js';

function initials(name){
 const parts=String(name||'').trim().split(/\s+/).filter(Boolean);
 if(!parts.length)return 'HS';
 if(parts.length===1)return parts[0].slice(0,2).toUpperCase();
 return (parts[0][0]+parts[parts.length-1][0]).toUpperCase();
}

const isMasterAdmin=()=>!!state.user?.is_admin;

function classListView(classes, allStudents){
 const adminMode=isMasterAdmin();
 const cards=classes.map((cls,i)=>{
   const count=allStudents.filter(s=>s.class_name===cls.name).length;
   const menuId='cls-menu-'+i;
   const menu=adminMode?`<div class="ht-dropdown">
         <button type="button" class="ht-dots-btn" data-menu-toggle="${menuId}" aria-label="Tùy chọn lớp ${esc(cls.name)}">⋯</button>
         <div id="${menuId}" class="ht-dropdown-menu hidden">
           <button type="button" class="ht-dropdown-item" data-edit-class="${esc(cls.name)}">✏️ Sửa lớp</button>
           <button type="button" class="ht-dropdown-item danger" data-delete-class="${esc(cls.name)}">🗑️ Xóa lớp</button>
         </div>
       </div>`:'';
   return `<div class="ht-class-card" data-open-class="${esc(cls.name)}" tabindex="0" role="button">
     <div class="ht-class-card-top">
       <h3 class="ht-class-name">${esc(cls.name)}</h3>
       ${menu}
     </div>
     <div class="ht-class-card-meta">
       <span>Sĩ số: <b>${count}</b></span>
       <span>Năm học: ${esc(cls.school_year||'2026 - 2027')}</span>
     </div>
   </div>`;
 }).join('');

 const actions=adminMode
   ? `<div class="ht-dropdown">
       <button type="button" class="btn primary" data-menu-toggle="add-class-menu" style="font-weight:700">+ Thêm lớp</button>
       <div id="add-class-menu" class="ht-dropdown-menu hidden">
         <button type="button" class="ht-dropdown-item" id="open-create-class">＋ Tạo lớp học</button>
         <button type="button" class="ht-dropdown-item" data-open-excel="import">📄 Tạo danh sách lớp bằng excel</button>
       </div>
     </div>`
   : '';

 return `
 <div class="ht-page-bar">
   <h1 style="margin:0">Lớp học</h1>
   ${actions}
 </div>
 <section class="panel">
   <h2 style="margin-top:0">Danh sách lớp (${classes.length})</h2>
   ${classes.length?`<div class="ht-class-grid">${cards}</div>`:empty('Chưa có lớp',adminMode?'Bấm "+ Thêm lớp" ở góc phải để tạo lớp mới hoặc nhập từ Excel.':'Bạn chưa được Quản trị viên phân công lớp giảng dạy nào.')}
 </section>`;
}

function classDetailView(selected, clsInfo, students, submissions){
 const adminMode=isMasterAdmin();
 const subCounts=new Map();
 for(const sub of submissions){
   let c=subCounts.get(sub.student_id);
   if(!c){c={practice:0,assessment:0};subCounts.set(sub.student_id,c);}
   if(sub.assignment_snapshot?.mode==='assessment')c.assessment++;
   else c.practice++;
 }
 const rows=students.map((s,idx)=>{
   const cnt=subCounts.get(s.id)||{practice:0,assessment:0};
   const genderIcon=s.gender==='Nam'?' <span title="Nam" style="color:#2563eb">♂</span>':s.gender==='Nữ'?' <span title="Nữ" style="color:#db2777">♀</span>':'';
   const searchBlob=[s.student_code,s.alias,s.phone,s.parent_phone,s.email,s.exam_number].filter(Boolean).join(' ').toLocaleLowerCase('vi');
   const metaLines=[
     `Mã HS: ${esc(s.student_code||s.id)}`+(s.exam_number?` · SBD: ${esc(s.exam_number)}`:''),
     s.phone?`📞 ${esc(s.phone)}`:'',
     s.birth_date?`📅 ${esc(s.birth_date)}`:'',
     s.created_at?`Tạo: ${esc(fmt(s.created_at))}`:'',
   ].filter(Boolean).join(' · ');
   return `<tr data-student-search="${esc(searchBlob)}">
     ${adminMode?`<td style="width:36px"><input type="checkbox" data-student-check="${esc(s.id)}" aria-label="Chọn ${esc(s.alias)}"></td>`:''}
     <td style="width:48px;text-align:center;font-weight:600;color:#475569">${idx+1}</td>
     <td>
       <div class="ht-student-cell">
         <div class="ht-avatar">${esc(initials(s.alias))}</div>
         <div>
           <div class="ht-student-name">${esc(s.alias)}${genderIcon}</div>
           <div class="small muted">${metaLines}</div>
           ${s.teacher_note?`<div class="small muted" style="color:#0f766e">Ghi chú: ${esc(s.teacher_note)}</div>`:''}
         </div>
       </div>
     </td>
     <td style="min-width:190px">
       <div class="stack tight" style="gap:4px">
         <select aria-label="Nhóm của ${esc(s.alias)}" id="group-${esc(s.id)}" style="margin:0;padding:6px 8px;font-size:.88rem" ${adminMode?'':'disabled'}>${options(supportGroups.slice(1),s.support_group||'good')}</select>
         <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap">
           ${adminMode?`<button type="button" class="mini-action" data-save-student="${esc(s.id)}" style="text-align:left">Lưu nhóm</button>`:''}
           ${s.support_group_manual?`<span class="chip amber" style="font-size:10px;padding:1px 6px">GV giữ tay</span>${adminMode?`<button type="button" class="mini-action" data-unlock-group="${esc(s.id)}" style="font-size:11px">Tự động lại</button>`:''}`:''}
         </div>
         ${s.support_group_manual&&s.auto_group_meta?.suggested_group&&s.auto_group_meta.suggested_group!==(s.support_group||'good')?`<div class="small muted">Gợi ý theo điểm: <b>${esc(supportGroups.find(([k])=>k===s.auto_group_meta.suggested_group)?.[1]||'')}</b>${s.auto_group_meta.avg10!=null?` (TB ${String(s.auto_group_meta.avg10).replace('.',',')})`:''}</div>`:''}
         ${s.auto_group_meta?.attendance_warning?`<span class="chip red" style="font-size:10px;padding:1px 6px;width:fit-content">${esc(s.auto_group_meta.attendance_warning)}</span>`:''}
       </div>
     </td>
     <td style="text-align:center;white-space:nowrap">${cnt.practice} bài</td>
     <td style="text-align:center;white-space:nowrap">${cnt.assessment} đề</td>
     <td style="white-space:nowrap">
       <div class="row" style="gap:6px;align-items:center;flex-wrap:nowrap">
         <button type="button" class="mini-action" data-profile="${esc(s.id)}" style="font-weight:600">Hồ sơ</button>
         ${adminMode?`<button type="button" class="ht-icon-btn" data-edit-student="${esc(s.id)}" title="Sửa thông tin học sinh" aria-label="Sửa ${esc(s.alias)}">✏️</button><button type="button" class="ht-icon-btn danger" data-delete-student="${esc(s.id)}" title="Xóa học sinh" aria-label="Xóa ${esc(s.alias)}">🗑️</button>`:''}
       </div>
     </td>
   </tr>`;
 }).join('');

 const addControls=adminMode
   ? `<div class="ht-dropdown">
       <button type="button" class="btn primary" data-menu-toggle="add-student-menu" style="font-weight:700">+ Thêm</button>
       <div id="add-student-menu" class="ht-dropdown-menu hidden">
         <button type="button" class="ht-dropdown-item" id="open-add-student">👤 Thêm Học Sinh</button>
         <button type="button" class="ht-dropdown-item" data-open-excel="import">📄 Thêm học sinh bằng Excel</button>
         <button type="button" class="ht-dropdown-item" data-open-excel="update">📝 Cập nhật thông tin bằng Excel</button>
       </div>
     </div>`
   : '';

 return `
 <section class="panel stack" style="gap:14px">
   <div class="ht-detail-bar">
     <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
       <button type="button" class="btn compact" id="all-classes">← Danh sách lớp</button>
       <h1 style="margin:0;font-size:1.35rem">${esc(selected)}</h1>
       <span class="ht-year-badge">${esc(clsInfo?.school_year||'2026 - 2027')}</span>
     </div>
     <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
       ${adminMode?'<button type="button" class="btn compact" id="auto-group-class" title="Cập nhật nhóm Tốt/Khá/Đạt/Chưa đạt theo điểm TB và chuyên cần">⚡ Xếp nhóm tự động</button>':''}
       <button type="button" class="btn" id="roster-export">⬇ Xuất danh sách HS</button>
       <button type="button" class="btn" id="scores-export">📊 Xuất bảng điểm</button>
       ${addControls}
     </div>
   </div>

   <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
     <input id="student-search" type="search" placeholder="Tìm theo mã HS, tên, SĐT, email, SBD..." style="flex:1;min-width:220px;margin:0" aria-label="Tìm học sinh">
     ${adminMode?'<button type="button" class="btn danger hidden" id="delete-selected-students" disabled>Xóa đã chọn (0)</button>':''}
   </div>

   ${students.length?`<div class="table-wrap"><table class="classroom-table">
     <thead>
       <tr>
         ${adminMode?'<th><input type="checkbox" id="select-class-students" aria-label="Chọn tất cả"></th>':''}
         <th style="text-align:center">STT</th>
         <th>HỌ VÀ TÊN · Sĩ số ${students.length}</th>
         <th>Nhóm hỗ trợ</th>
         <th style="text-align:center">BÀI TẬP ĐÃ LÀM</th>
         <th style="text-align:center">ĐỀ THI ĐÃ LÀM</th>
         <th>HÀNH ĐỘNG</th>
       </tr>
     </thead>
     <tbody>${rows}</tbody>
   </table></div>`:empty('Lớp chưa có học sinh',adminMode?'Bấm "+ Thêm" ở góc phải để thêm học sinh thủ công hoặc nhập bằng Excel.':'Lớp này chưa có học sinh trong danh sách nhà trường.')}
 </section>`;
}

export function renderStudents(){
 const all=[...(state.data.students||[])].sort((a,b)=>(a.student_code||a.alias).localeCompare(b.student_code||b.alias,'vi',{numeric:true}));
 const classMap=new Map();
 for(const c of state.data.classrooms||[])classMap.set(c.name,c);
 for(const s of all)if(!classMap.has(s.class_name))classMap.set(s.class_name,{name:s.class_name,school_year:'2026 - 2027'});
 const classes=[...classMap.values()].sort((a,b)=>a.name.localeCompare(b.name,'vi',{numeric:true}));
 const selected=state.selectedClass&&classMap.has(state.selectedClass)?state.selectedClass:null;
 if(state.selectedClass&&!selected)state.selectedClass=null;
 const students=selected?all.filter(s=>s.class_name===selected):[];

 main.innerHTML=(selected
   ? classDetailView(selected,classMap.get(selected),students,state.data.submissions||[])
   : classListView(classes,all)) + (isMasterAdmin()?classroomModalsHTML(selected):'');

 $$('[data-open-class]').forEach(card=>{
   card.onclick=e=>{
     if(e.target.closest('.ht-dropdown'))return;
     state.selectedClass=card.dataset.openClass;
     renderStudents();
   };
   card.onkeydown=e=>{
     if(e.key==='Enter'&&!e.target.closest('.ht-dropdown')){state.selectedClass=card.dataset.openClass;renderStudents();}
   };
 });
 $('#all-classes')?.addEventListener('click',()=>{state.selectedClass=null;renderStudents();});

 const downloading=async(path,name)=>{try{await download(path,name);}catch(e){toast(e.message,true);}};
 $('#roster-export')?.addEventListener('click',()=>downloading('/api/students/export.xlsx?class='+encodeURIComponent(selected),`DanhSach_${selected}.xlsx`));
 $('#scores-export')?.addEventListener('click',()=>downloading('/api/export/class-scores.csv?class='+encodeURIComponent(selected),`BangDiem_${selected}.csv`));

 bindClassroomActions(renderStudents, downloading);
 bindProfileLinks();
}
