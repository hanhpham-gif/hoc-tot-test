import {main,state} from '../core/state.js';
import {$,$$,esc,num,fmt} from '../core/dom.js';
import {api,refreshData} from '../core/api.js';
import {empty,notice,options,pageHeading,toast} from '../core/ui.js';
import {navigate} from '../core/runtime.js';
import {newestTasks,taskMatches,supportGroups,groupName,recipients,inAssignmentGrade} from '../core/assignment-browser.js';
import {renderMath} from '../core/math-render.js';

export function examHubToolbar(activeTab = 'saved') {
  const savedCount = (state.data.assignments || []).length;
  return `<div class="row authoring-actions">
    ${activeTab === 'saved' ? '' : `<button type="button" class="btn" id="hub-tab-saved">← Đề (${savedCount})</button>`}
    <button type="button" class="btn${activeTab === 'editor' ? ' primary' : ''}" id="hub-tab-new">Soạn bài mới</button>
    <button type="button" class="btn" id="hub-tab-suggest">Đề xuất bài bằng AI</button>
  </div>`;
}

export function bindExamHubToolbar(onSuggestLocal = null) {
  $('#hub-tab-saved')?.addEventListener('click', () => {
    state.deliveryTab = false;
    navigate('savedAssignments');
  });
  $('#hub-tab-new')?.addEventListener('click', () => {
    state.editingAssignment = null;
    delete state.formDrafts.assignment;
    state.openSuggestOnEditor = false;
    navigate('assignments');
  });
  $('#hub-tab-suggest')?.addEventListener('click', () => {
    if (typeof onSuggestLocal === 'function') {
      onSuggestLocal();
      return;
    }
    state.editingAssignment = null;
    delete state.formDrafts.assignment;
    state.openSuggestOnEditor = true;
    navigate('assignments');
  });
}

function toLocalInputValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function defaultDeadlineLocal() {
  return toLocalInputValue(new Date(Date.now() + 7 * 86400000).toISOString());
}
function localInputToIso(val) {
  if (!val || !String(val).trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
function vnDayStr(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d);
}

function matchesTimeFilter(task, f) {
  if (!f.period) return true;
  const iso = task.delivery?.assigned_at || task.updated_at || task.created_at || '';
  if (!iso) return false;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return false;
  const day = vnDayStr(parsed);
  const today = vnDayStr();
  if (f.period === 'today') return day === today;
  if (f.period === 'month') return day.slice(0, 7) === today.slice(0, 7);
  if (f.period === '7d' || f.period === '30d') {
    const days = f.period === '7d' ? 6 : 29;
    const cutoff = vnDayStr(new Date(Date.now() - days * 86400000));
    return day >= cutoff && day <= today;
  }
  if (f.period === 'custom') {
    if (f.from && day < f.from) return false;
    if (f.to && day > f.to) return false;
    return true;
  }
  return true;
}

export async function confirmAndDeleteAssignment(task, subCount, onSuccess) {
  const isPublished = task.approved && task.delivery?.published !== false;
  const msg = subCount > 0
    ? `CẢNH BÁO: Đề "${task.title}" đã có ${subCount} bài nộp.\n\nXóa đề sẽ XÓA VĨNH VIỄN cả đề và toàn bộ ${subCount} bài nộp đó khỏi hồ sơ học tập & bảng điểm của học sinh.\n\nThầy có chắc chắn muốn xóa?`
    : isPublished
      ? `Đề "${task.title}" đang giao nhưng chưa có học sinh nào nộp.\n\nXóa sẽ thu hồi đề khỏi trang học sinh. Tiếp tục xóa?`
      : `Xóa vĩnh viễn bản nháp "${task.title}"?`;
  if (!window.confirm(msg)) return;
  if (state.busy) return;
  state.busy = true;
  try {
    const res = await api(`/api/assignments/${encodeURIComponent(task.id)}/delete`, { force: subCount > 0 });
    await refreshData();
    toast(res.deleted_submissions ? `Đã xóa đề và ${res.deleted_submissions} bài nộp.` : 'Đã xóa đề.');
    onSuccess?.();
  } catch (err) {
    toast(err.message, true);
  } finally {
    state.busy = false;
  }
}

export async function unpublishAssignment(task, onSuccess) {
  if (!task || state.busy) return;
  if (!window.confirm(`Thu hồi đề "${task.title}" khỏi danh sách nhận bài của học sinh?`)) return;
  state.busy = true;
  try {
    const d = task.delivery || {};
    await api(`/api/assignments/${encodeURIComponent(task.id)}/delivery`, {
      mode: d.mode || task.mode || 'practice',
      target: d.target || 'all',
      classes: d.classes || [],
      groups: d.groups || [],
      students: d.students || [],
      published: false,
    });
    await refreshData();
    toast('Đã thu hồi giao bài khỏi trang học sinh.');
    await onSuccess?.();
  } catch (err) {
    toast(err.message, true);
  } finally {
    state.busy = false;
  }
}

export function openQuickDeliveryModal(assignmentId, onSaved = null) {
  const a = (state.data.assignments || []).find((x) => x.id === assignmentId);
  if (!a) {
    toast('Không tìm thấy đề cần giao. Hãy lưu đề trước.', true);
    return;
  }
  if (!a.approved) {
    toast('Đề chưa được duyệt. Hãy bấm "Lưu đề này" trước khi giao bài.', true);
    return;
  }
  const students = (state.data.students || []).filter((s) => !s.archived_at);
  const classes = [...new Set(students.map((s) => s.class_name).filter(Boolean))].sort();
  const d = state.deliveryDrafts?.[a.id] || a.delivery || { published: true, target: 'all', classes: [], students: [], groups: [] };
  const isPublished = a.approved && a.delivery?.published !== false && a.delivery?.published != null;
  const subCount = (state.data.submissions || []).filter((s) => s.assignment_id === a.id).length;

  document.querySelectorAll('.quick-delivery-dialog').forEach((el) => el.remove());
  const dialog = document.createElement('dialog');
  dialog.className = 'quick-delivery-dialog';
  dialog.setAttribute('aria-labelledby', 'qd-title');
  dialog.innerHTML = `<div class="qd-header">
      <div>
        <div class="eyebrow">Giao bài nhanh</div>
        <h2 id="qd-title" style="margin:4px 0 2px">${esc(a.title)}</h2>
        <p class="small muted" style="margin:0">${esc(a.grade || 'KHTN')} · ${num(a.max_score)} điểm · phiên bản v${a.version || 1} · ${subCount} bài nộp</p>
      </div>
      <button type="button" class="btn compact qd-close" aria-label="Đóng">Đóng ×</button>
    </div>
    <div class="qd-body stack">
      <details class="details">
        <summary>Xem nhanh nội dung đề &amp; biểu điểm</summary>
        <div class="prewrap small math-content" style="margin-top:8px;max-height:200px;overflow:auto">${renderMath(a.question || '')}</div>
      </details>
      <form id="qd-form" class="stack">
        <div class="fields">
          <div class="field">
            <label for="qd-mode">Chế độ giao bài</label>
            <select id="qd-mode">${options([['practice', 'Bài tập (có gợi ý & AI chấm)'], ['assessment', 'Kiểm tra (không gợi ý)']], d.mode || a.mode)}</select>
          </div>
          <div class="field">
            <label for="qd-target">Giao cho</label>
            <select id="qd-target">${options([['all', `Tất cả học sinh trong khối (${a.grade || 'toàn trường'})`], ['classes', 'Các lớp'], ['groups', 'Nhóm hỗ trợ trong lớp / khối'], ['students', 'Từng học sinh']], d.target || 'all')}</select>
          </div>
        </div>
        <div class="field">
          <label for="qd-closes">Hạn nộp bài <span class="small muted">(mặc định 7 ngày · xóa trống nếu không giới hạn)</span></label>
          <input type="datetime-local" id="qd-closes" value="${esc(d.closes_at ? toLocalInputValue(d.closes_at) : (isPublished ? '' : defaultDeadlineLocal()))}">
        </div>
        <div class="field" id="qd-time-limit-wrap" ${(d.mode || a.mode) === 'assessment' ? '' : 'style="display:none"'}>
          <label for="qd-time-limit">Thời gian làm bài kiểm tra (phút) <span class="small muted">(ví dụ: 15, 45 · để trống = không giới hạn; hết giờ tự nộp)</span></label>
          <input type="number" id="qd-time-limit" min="1" max="300" step="1" placeholder="Ví dụ: 15" value="${esc((d.time_limit_minutes || a.time_limit_minutes) > 0 ? String(d.time_limit_minutes || a.time_limit_minutes) : '')}">
        </div>
        <label class="check-label" id="qd-reveal-wrap" ${(d.mode || a.mode) === 'assessment' ? '' : 'style="display:none"'}><input type="checkbox" id="qd-reveal"${d.reveal_results ? ' checked' : ''}>Công bố điểm &amp; nhận xét cho học sinh sau khi chấm (bỏ tích để ẩn kết quả kiểm tra)</label>
        <div id="qd-classes" class="stack tight"><b class="small">Chọn lớp (với nhóm: để trống nghĩa là mọi lớp)</b><div class="row">${classes.map((c) => `<label class="check-label"><input name="qd-class" type="checkbox" value="${esc(c)}" ${(d.classes || []).includes(c) ? 'checked' : ''}>${esc(c)}</label>`).join('') || '<span class="small muted">Chưa có lớp.</span>'}</div></div>
        <div id="qd-groups" class="stack tight">${supportGroups.slice(1).map(([key, label]) => `<label class="check-label"><input name="qd-group" type="checkbox" value="${key}" ${(d.groups || []).includes(key) ? 'checked' : ''}>${label}</label>`).join('')}</div>
        <div id="qd-students" class="stack tight recipient-list" style="max-height:180px;overflow:auto">${students.map((s) => `<label class="check-label"><input name="qd-student" type="checkbox" value="${esc(s.id)}" ${(d.students || []).includes(s.id) ? 'checked' : ''}>${esc(s.alias)} · ${esc(s.class_name)} · ${groupName(s.support_group)}</label>`).join('')}</div>
        <p id="qd-preview" class="callout" aria-live="polite" style="margin:0"></p>
        <div id="qd-notice" class="notice" role="status"></div>
        <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <span class="small muted">Lưu giao bài sẽ tự động mở cho học sinh nhận đề và nộp bài ngay.</span>
          <div class="row" style="gap:8px">
            <button type="button" class="btn qd-cancel">Hủy</button>
            <button type="submit" class="btn primary" id="qd-submit">Lưu giao bài</button>
          </div>
        </div>
      </form>
    </div>`;

  document.body.append(dialog);
  const close = () => dialog.close();
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  $('.qd-close', dialog).onclick = close;
  $('.qd-cancel', dialog).onclick = close;

  const read = (published = true) => ({
    mode: $('#qd-mode', dialog).value,
    target: $('#qd-target', dialog).value,
    published,
    reveal_results: $('#qd-mode', dialog).value === 'assessment' ? Boolean($('#qd-reveal', dialog)?.checked) : true,
    time_limit_minutes: $('#qd-mode', dialog).value === 'assessment' ? Number($('#qd-time-limit', dialog)?.value || 0) : 0,
    closes_at: localInputToIso($('#qd-closes', dialog)?.value || ''),
    classes: $$('[name=qd-class]:checked', dialog).map((x) => x.value),
    groups: $$('[name=qd-group]:checked', dialog).map((x) => x.value),
    students: $$('[name=qd-student]:checked', dialog).map((x) => x.value),
  });

  const preview = () => {
    const v = read(true);
    const revWrap = $('#qd-reveal-wrap', dialog);
    if (revWrap) revWrap.style.display = v.mode === 'assessment' ? '' : 'none';
    const timeWrap = $('#qd-time-limit-wrap', dialog);
    if (timeWrap) timeWrap.style.display = v.mode === 'assessment' ? '' : 'none';
    $('#qd-classes', dialog).classList.toggle('hidden', !['classes', 'groups'].includes(v.target));
    $('#qd-groups', dialog).classList.toggle('hidden', v.target !== 'groups');
    $('#qd-students', dialog).classList.toggle('hidden', v.target !== 'students');
    const ids = students.filter(
      (s) =>
        (v.target === 'all' && inAssignmentGrade(s, a.grade)) ||
        (v.target === 'classes' && v.classes.includes(s.class_name)) ||
        (v.target === 'students' && v.students.includes(s.id)) ||
        (v.target === 'groups' &&
          v.groups.includes(s.support_group) &&
          (v.classes.length ? v.classes.includes(s.class_name) : inAssignmentGrade(s, a.grade))),
    );
    $('#qd-preview', dialog).textContent = `Sẽ giao cho ${ids.length} học sinh. ${ids.slice(0, 8).map((s) => s.alias).join(', ')}${ids.length > 8 ? '…' : ''}`;
  };

  $('#qd-form', dialog).onchange = () => {
    preview();
    state.deliveryDrafts ||= {};
    state.deliveryDrafts[a.id] = read(true);
  };
  preview();

  const submitDelivery = async (published) => {
    const submitBtn = $('#qd-submit', dialog);
    const unpubBtn = $('#qd-unpublish', dialog);
    if (submitBtn) submitBtn.disabled = true;
    if (unpubBtn) unpubBtn.disabled = true;
    state.busy = true;
    try {
      await api(`/api/assignments/${encodeURIComponent(a.id)}/delivery`, read(published));
      if (state.deliveryDrafts) delete state.deliveryDrafts[a.id];
      await refreshData();
      state.busy = false;
      dialog.close();
      toast(published ? 'Đã giao bài! Học sinh có thể nhận đề và nộp bài ngay.' : 'Đã thu hồi giao bài khỏi trang học sinh.');
      if (typeof onSaved === 'function') await onSaved();
    } catch (err) {
      state.busy = false;
      const nEl = $('#qd-notice', dialog);
      if (nEl) { nEl.textContent = err.message; nEl.className = 'notice error'; }
      if (submitBtn) submitBtn.disabled = false;
      if (unpubBtn) unpubBtn.disabled = false;
    }
  };

  $('#qd-form', dialog).onsubmit = (e) => {
    e.preventDefault();
    submitDelivery(true);
  };


  dialog.showModal();
}

function renderDeliveryDetail(a, students) {
  const classes=[...new Set(students.map(s=>s.class_name))].sort();
  const d=a?(state.deliveryDrafts?.[a.id]||a.delivery||{published:true,target:'all',classes:[],students:[],groups:[]}):null;
  if(!a){
    main.innerHTML=pageHeading('Giao bài','Không tìm thấy đề','Đề bạn mở có thể đã bị xóa hoặc chưa được lưu.',examHubToolbar('delivery'))+empty('Không tìm thấy đề cần giao');
    bindExamHubToolbar();
    return;
  }
  const subCount = (state.data.submissions || []).filter((s) => s.assignment_id === a.id).length;
  const isPublished = a.approved && a.delivery?.published !== false && a.delivery?.published != null;
  main.innerHTML=pageHeading('Xem lại đề & giao bài',a.title,
    `${a.grade||'KHTN'} · ${num(a.max_score)} điểm · phiên bản v${a.version} · ${subCount} bài nộp`,
    `<div class="row"><button type="button" class="btn" id="edit-detail-assignment">Sửa đề</button><button type="button" class="btn danger" id="delete-detail-assignment">Xóa đề</button><button class="btn" id="back-delivery-list">Danh sách giao bài</button></div>`)+
    `<div class="grid delivery-detail"><section class="panel stack">
      <h2>Nội dung đề bài</h2>
      <div class="prewrap math-content">${renderMath(a.question||'')}</div>
      <details class="details"><summary>Đáp án và hướng dẫn chấm gửi Gemini</summary>
        <div class="prewrap small math-content" style="margin-top:8px">${renderMath(a.answer_key||'Chưa có đáp án tham khảo.')}</div>
        ${(a.rubric||[]).map(c=>`<p class="small"><b>${esc(c.question_id&&c.question_id!=='ALL'?'Câu '+c.question_id+' · ':'')}${esc(c.id)} · ${num(c.max_points)} điểm</b><br>${renderMath(c.criterion)}</p>`).join('')}
      </details>
    </section>
    <section class="panel stack">
      <h2>Thiết lập giao bài</h2>
      <form id="delivery-form" class="stack">
        <div class="field"><label for="delivery-mode">Chế độ giao bài</label><select id="delivery-mode">${options([['practice','Bài tập'],['assessment','Kiểm tra']],d.mode||a.mode)}</select><p class="small muted">Bài tập: gợi ý và phản hồi luyện tập. Kiểm tra: không mở gợi ý, kết quả chờ giáo viên xác nhận.</p></div>
        <h3>Chọn người nhận</h3>
        <div class="field"><label for="delivery-target">Giao cho</label><select id="delivery-target">${options([['all',`Tất cả học sinh trong khối (${a.grade||'toàn trường'})`],['classes','Các lớp'],['groups','Nhóm hỗ trợ trong lớp / trong khối'],['students','Từng học sinh']],d.target)}</select></div>
        <div id="delivery-classes" class="stack"><b class="small">Chọn lớp (với nhóm: để trống nghĩa là mọi lớp)</b>${classes.map(c=>`<label class="check-label"><input name="delivery-class" type="checkbox" value="${esc(c)}" ${(d.classes||[]).includes(c)?'checked':''}>${esc(c)}</label>`).join('')}</div>
        <div id="delivery-groups" class="stack">${supportGroups.slice(1).map(([key,label])=>`<label class="check-label"><input name="delivery-group" type="checkbox" value="${key}" ${(d.groups||[]).includes(key)?'checked':''}>${label}</label>`).join('')}<p class="small muted">GV chọn nhóm trong Lớp học. Nhóm hỗ trợ không thay đổi nhóm thực nghiệm A/B/C hoặc hồ sơ kỹ năng.</p></div>
        <div id="delivery-students" class="stack recipient-list">${students.map(s=>`<label class="check-label"><input name="delivery-student" type="checkbox" value="${esc(s.id)}" ${(d.students||[]).includes(s.id)?'checked':''}>${esc(s.alias)} · ${esc(s.class_name)} · ${groupName(s.support_group)}</label>`).join('')}</div>
        <p id="recipient-preview" class="callout" aria-live="polite"></p>
        <p class="small muted">Bấm Lưu giao bài sẽ tự động mở cho học sinh nhận đề và nộp bài.</p>
        <div class="row"><button class="btn primary">Lưu giao bài</button>${isPublished?'<button type="button" class="btn danger" id="unpublish-detail">Thu hồi giao bài</button>':''}</div>
        <div id="delivery-notice" class="notice" role="status"></div>
      </form>
    </section></div>`;
  $('#edit-detail-assignment').onclick=()=>{state.editingAssignment=a.id;delete state.formDrafts.assignment;navigate('assignments');};
  $('#back-delivery-list').onclick=()=>{
    state.deliveryTab=false;
    if(typeof window!=='undefined')window.history.replaceState(null,'','../teacher/');
    renderDelivery();
  };
  $('#delete-detail-assignment').onclick=()=>confirmAndDeleteAssignment(a,subCount,()=>{
    state.deliveryTab=false;state.deliveryAssignment=null;
    if(typeof window!=='undefined')window.history.replaceState(null,'','../teacher/');
    renderDelivery();
  });
  const read=(published=true)=>({mode:$('#delivery-mode').value,target:$('#delivery-target').value,published,closes_at:localInputToIso($('#delivery-closes')?.value||''),
    classes:$$('[name=delivery-class]:checked').map(x=>x.value),groups:$$('[name=delivery-group]:checked').map(x=>x.value),students:$$('[name=delivery-student]:checked').map(x=>x.value)});
  const saveDraft=()=>{if(a&&$('#delivery-form')){state.deliveryDrafts||={};state.deliveryDrafts[a.id]=read(true);}};
  const preview=()=>{const v=read(true);$('#delivery-classes').classList.toggle('hidden',!['classes','groups'].includes(v.target));$('#delivery-groups').classList.toggle('hidden',v.target!=='groups');$('#delivery-students').classList.toggle('hidden',v.target!=='students');
    const ids=students.filter(s=>v.target==='all'&&inAssignmentGrade(s,a.grade)||v.target==='classes'&&v.classes.includes(s.class_name)||v.target==='students'&&v.students.includes(s.id)||v.target==='groups'&&v.groups.includes(s.support_group)&&(v.classes.length?v.classes.includes(s.class_name):inAssignmentGrade(s,a.grade)));
    $('#recipient-preview').textContent=`Sẽ giao cho ${ids.length} học sinh. ${ids.slice(0,8).map(s=>s.alias).join(', ')}${ids.length>8?'…':''}`;};
  $('#delivery-form').onchange=()=>{preview();saveDraft();};preview();
  const doSave=async(published,btn)=>{if(btn)btn.disabled=true;state.busy=true;
    try{await api(`/api/assignments/${encodeURIComponent(a.id)}/delivery`,read(published));if(state.deliveryDrafts)delete state.deliveryDrafts[a.id];await renderDelivery();notice('delivery-notice',published?'Đã lưu giao bài và mở cho học sinh nhận đề.':'Đã thu hồi giao bài.');}
    catch(error){notice('delivery-notice',error.message,true);toast(error.message,true);if(btn)btn.disabled=false;}finally{state.busy=false;}};
  $('#delivery-form').onsubmit=e=>{e.preventDefault();doSave(true,e.submitter);};
  $('#unpublish-detail')?.addEventListener('click',e=>{if(window.confirm('Thu hồi đề này khỏi trang học sinh?'))doSave(false,e.target);});
}

export async function renderDelivery(){
  await refreshData();if(state.route!=='delivery')return;
  const all=newestTasks(state.data.assignments),students=state.data.students,submissions=state.data.submissions||[];
  if(state.deliveryTab && state.deliveryAssignment){
    const target=all.find(x=>x.id===state.deliveryAssignment);
    return renderDeliveryDetail(target,students);
  }
  const f=state.deliveryFilters||={query:'',className:'',group:'',studentId:'',period:'',from:'',to:''};
  const visible=all.filter(a=>taskMatches(a,students,f)&&matchesTimeFilter(a,f));
  const classes=[...new Set(students.map(s=>s.class_name))].sort();
  const subCounts=new Map();
  for(const s of submissions)subCounts.set(s.assignment_id,(subCounts.get(s.assignment_id)||0)+1);
  main.innerHTML=pageHeading('Quản lý đề & giao bài','Giao bài',
    'Lọc danh sách đề theo người nhận hoặc thời gian. Bấm Giao đề này để mở bảng thiết lập giao bài nhanh ngay tại chỗ.',
    examHubToolbar('delivery'))+
    `<section class="panel stack" style="gap:10px"><div class="filter-toolbar delivery-toolbar">
      <div class="field"><label for="delivery-query">Tìm đề</label><input id="delivery-query" type="search" value="${esc(f.query)}" placeholder="Tên đề hoặc nội dung…"></div>
      <div class="field"><label for="filter-class">Lớp nhận bài</label><select id="filter-class">${options([['','Tất cả lớp'],...classes.map(c=>[c,c])],f.className)}</select></div>
      <div class="field"><label for="filter-group">Nhóm hỗ trợ</label><select id="filter-group">${options([['','Tất cả nhóm'],...supportGroups.slice(1)],f.group)}</select></div>
      <div class="field"><label for="filter-student">Học sinh nhận bài</label><select id="filter-student">${options([['','Tất cả học sinh'],...students.map(s=>[s.id,`${s.alias} · ${s.class_name}`])],f.studentId)}</select></div>
      <div class="field"><label for="filter-period">Thời gian</label><select id="filter-period">${options([['','Tất cả thời gian'],['today','Hôm nay'],['7d','7 ngày qua'],['30d','30 ngày qua'],['month','Tháng này'],['custom','Chọn khoảng ngày…']],f.period||'')}</select></div>
    </div>
    ${f.period==='custom'?`<div class="row" style="gap:12px;flex-wrap:wrap"><div class="field"><label for="filter-from">Từ ngày</label><input id="filter-from" type="date" value="${esc(f.from||'')}"></div><div class="field"><label for="filter-to">Đến ngày</label><input id="filter-to" type="date" value="${esc(f.to||'')}"></div></div>`:''}</section>
    <section class="panel stack">
      <div class="row"><h2>Danh sách đề (${visible.length})</h2><span class="space"></span><span class="small muted">Bấm Giao đề này để mở hộp thoại giao nhanh</span></div>
      <div class="task-picker review-catalog">${visible.map(task=>{
        const isPublished=task.approved&&task.delivery?.published!==false;
        const count=recipients(task,students).length;
        const subCount=subCounts.get(task.id)||0;
        return `<article class="card delivery-card" data-delivery-task="${esc(task.id)}">
          <div class="row" style="align-items:flex-start"><strong class="task-title" style="flex:1">${esc(task.title)}</strong><span class="chip ${isPublished?'green':'amber'}">${isPublished?'Đang giao':task.approved?'Chưa giao':'Bản nháp'}</span></div>
          <p class="small muted" style="margin:6px 0">${esc(task.grade||'KHTN')} · ${(task.delivery?.mode||task.mode)==='assessment'?'Kiểm tra':'Bài tập'} · ${num(task.max_score)} điểm · ${count} người nhận · <b>${subCount} bài nộp</b></p>
          <p class="small muted" style="margin:0 0 10px">Cập nhật: ${fmt(task.delivery?.assigned_at||task.updated_at||task.created_at)}</p>
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <button type="button" class="btn compact primary" data-quick-deliver="${esc(task.id)}">Giao đề này</button>
            <a class="btn compact" data-inline-edit="${esc(task.id)}" href="../teacher/?edit=${encodeURIComponent(task.id)}">Sửa đề</a>
            <button type="button" class="btn compact danger" data-delete-assignment="${esc(task.id)}">Xóa đề</button>
          </div>
        </article>`;
      }).join('')||empty('Không có đề phù hợp','Đổi bộ lọc phía trên hoặc soạn đề mới.')}</div>
    </section>`;
  bindExamHubToolbar();
  for(const [id,key]of [['delivery-query','query'],['filter-class','className'],['filter-group','group'],['filter-student','studentId'],['filter-period','period'],['filter-from','from'],['filter-to','to']])
    if($('#'+id))$('#'+id).onchange=e=>{f[key]=e.target.value.trim();renderDelivery();};
  $$('[data-quick-deliver]').forEach(btn=>{
    btn.onclick=e=>{e.stopPropagation();openQuickDeliveryModal(btn.dataset.quickDeliver,renderDelivery);};
  });
  $$('[data-inline-edit]').forEach(link=>{
    link.onclick=e=>{
      if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
      e.preventDefault();
      state.editingAssignment=link.dataset.inlineEdit;
      delete state.formDrafts.assignment;
      navigate('assignments');
    };
  });
  $$('[data-delete-assignment]').forEach(btn=>{
    btn.onclick=e=>{
      e.stopPropagation();
      const task=all.find(x=>x.id===btn.dataset.deleteAssignment);
      if(task)confirmAndDeleteAssignment(task,subCounts.get(task.id)||0,renderDelivery);
    };
  });
  $$('[data-delivery-task]').forEach(card=>{
    card.ondblclick=e=>{
      if(e.target.closest('a,button'))return;
      openQuickDeliveryModal(card.dataset.deliveryTask,renderDelivery);
    };
  });
}