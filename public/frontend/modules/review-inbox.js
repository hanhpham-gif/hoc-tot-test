import {main,state} from '../core/state.js';
import {$,$$,esc,fmt,num,nowId} from '../core/dom.js';
import {options,empty,pageHeading,statusChip,toast,aiBanner} from '../core/ui.js';
import {api,refreshData,isAutoGradingPaused,setAutoGradingPaused,getClientActiveJobIds} from '../core/api.js';
import {notifyReviewChanged} from '../core/live-updates.js';
import {portalHome} from '../core/portal.js';
import {renderShell,navigate} from '../core/runtime.js';
import {newestTasks,taskMatches,submissionSummary,supportGroups,groupName,needsTeacher} from '../core/assignment-browser.js';

export function hasPendingAppeal(s){
  return Boolean(s?.appeal?.status==='pending'||Object.values(s?.appeals||{}).some(ap=>ap?.status==='pending'));
}

export function gradingTabURL(assignmentId, submissionId){
  const base = portalHome || '/teacher/';
  return `${base}?assignment=${encodeURIComponent(assignmentId)}&submission=${encodeURIComponent(submissionId)}`;
}

export function requestedReview(){
  if(state.user?.role!=='teacher'||typeof window==='undefined')return;
  const params=new URLSearchParams(window.location.search);
  const id=params.get('assignment');
  const subId=params.get('submission');
  if(subId&&/^[A-Za-z0-9_-]{1,80}$/.test(subId)){
    state.selectedSubmission=subId;
    if(id&&/^[A-Za-z0-9_-]{1,60}$/.test(id))state.reviewAssignment=id;
    state.reviewTab=true;
    state.route='reviews';
  } else if(id&&/^[A-Za-z0-9_-]{1,60}$/.test(id)){
    state.reviewAssignment=id;
    state.reviewTab=params.get('grade')==='1';
    state.route='reviews';
  }
}

export function syncReviewBrowserUrl(push=false){
  if(typeof window==='undefined'||!window.history)return;
  const url=new URL(window.location.href);
  if(state.reviewTab&&state.reviewAssignment&&state.selectedSubmission){
    url.searchParams.delete('view');
    url.searchParams.set('assignment',state.reviewAssignment);
    url.searchParams.set('submission',state.selectedSubmission);
  } else if(state.reviewAssignment){
    url.searchParams.set('view','reviews');
    url.searchParams.set('assignment',state.reviewAssignment);
    url.searchParams.delete('submission');
  } else {
    url.searchParams.set('view','reviews');
    url.searchParams.delete('assignment');
    url.searchParams.delete('submission');
  }
  const next=url.pathname+url.search;
  if(window.location.pathname+window.location.search!==next){
    if(push)window.history.pushState({route:'reviews'},'',next);
    else window.history.replaceState({route:'reviews'},'',next);
  }
}

export function inboxModel(){
  const filter=state.reviewFilters||={query:'',className:'',group:'',studentId:''};
  const tasks=[...state.data.assignments];
  for(const s of state.data.submissions)if(!tasks.some(a=>a.id===s.assignment_id))tasks.push({...s.assignment_snapshot,id:s.assignment_id});
  if(!state.reviewAssignment&&state.selectedSubmission){
    const sub=state.data.submissions.find(s=>s.id===state.selectedSubmission);
    if(sub?.assignment_id)state.reviewAssignment=sub.assignment_id;
  }
  const visible=newestTasks(tasks).filter(a=>(a.approved&&a.delivery?.published!==false||state.data.submissions.some(s=>s.assignment_id===a.id))&&taskMatches(a,state.data.students,filter));
  const active=tasks.find(a=>a.id===state.reviewAssignment);
  const summary=active?submissionSummary(active,state.data.students,state.data.submissions):null;
  const selected=summary?.work.find(s=>s.id===state.selectedSubmission)||summary?.work[0];
  if(state.reviewTab)state.selectedSubmission=selected?.id||null;
  return {filter,tasks:visible,active,summary,selected};
}

export function assignmentRosterData(active, students=[], submissions=[], {showAllAttempts=false}={}){
  const summary=submissionSummary(active,students,submissions);
  const work=summary.work||[];
  const byStudentLatest=new Map();
  for(const s of work){
    const key=s.student_id||s.id;
    const prev=byStudentLatest.get(key);
    if(!prev){
      byStudentLatest.set(key,s);
      continue;
    }
    const prevAtt=Number(prev.attempt_no||prev.attempt||1);
    const curAtt=Number(s.attempt_no||s.attempt||1);
    if(curAtt>prevAtt||(curAtt===prevAtt&&(s.created_at||'')>(prev.created_at||''))){
      byStudentLatest.set(key,s);
    }
  }
  const latestIds=new Set([...byStudentLatest.values()].map(s=>s.id));
  const primaryWork=showAllAttempts
    ? work
    : work.filter(s=>latestIds.has(s.id)||hasPendingAppeal(s));
  const olderCount=Math.max(0,work.length-primaryWork.length);
  const missing=(summary.missing||[]).slice().sort((a,b)=>
    (a.class_name||'').localeCompare(b.class_name||'','vi')||
    (a.alias||'').localeCompare(b.alias||'','vi')
  );
  const needsAttention=primaryWork.filter(s=>hasPendingAppeal(s)||needsTeacher(s));
  const aiReady=primaryWork.filter(s=>!s.final&&!hasPendingAppeal(s)&&s.status==='feedback_ready');
  const finalized=primaryWork.filter(s=>Boolean(s.final)||s.status==='finalized');
  return {
    summary,
    work,
    primaryWork,
    olderCount,
    missing,
    needsAttention,
    aiReady,
    finalized,
  };
}

function submissionStageNote(s){
  const job=s.grading_job||{};
  if(job.state==='retrying')return `Tự thử lại (${job.attempts||1}/3)`;
  if(s.grading_stage==='ocr_error')return '1. Đọc ảnh ⚠ Lỗi';
  if(s.grading_stage==='grade_error')return '1. Đọc ảnh ✓ · 2. Lỗi chấm';
  if(job.state==='running'||job.state==='queued'){
    return s.ocr_snapshot?.transcription?'1. Đọc ảnh ✓ · 2. Đang chấm…':'1. Đang đọc ảnh…';
  }
  const hasImg=Boolean(s.image_urls?.length||s.image_url);
  const hasOcr=Boolean(s.ocr_snapshot?.transcription);
  if(hasImg&&hasOcr&&s.ai){
    const conf=typeof s.ocr_snapshot?.ocr_confidence==='number'?` (${Math.round(s.ocr_snapshot.ocr_confidence*100)}%)`:'';
    return `1. Đọc ảnh ✓${conf} → 2. Chấm bài ✓`;
  }
  if(hasImg&&hasOcr)return '1. Đọc ảnh ✓ · Chờ chấm';
  return '';
}

export function aiPipelineBarHTML(active, primaryWork = [], allWork = [], { compact = false } = {}) {
  if (!active) return '';
  const paused = isAutoGradingPaused();
  const clientIds = new Set(getClientActiveJobIds());
  const work = allWork.length ? allWork : primaryWork;

  const runningSubs = work.filter((s) => s.grading_job?.state === 'running' || clientIds.has(s.id));
  const runningSet = new Set(runningSubs.map((s) => s.id));
  const retryingSubs = work.filter((s) => !runningSet.has(s.id) && s.grading_job?.state === 'retrying');
  const retrySet = new Set(retryingSubs.map((s) => s.id));
  const queuedSubs = work.filter(
    (s) => !runningSet.has(s.id) && !retrySet.has(s.id) && ['queued', 'waiting_key'].includes(s.grading_job?.state),
  );
  const failedSubs = work.filter(
    (s) => !s.final && !runningSet.has(s.id) && !retrySet.has(s.id) && (s.status === 'ai_error' || s.grading_job?.state === 'failed'),
  );
  const retryableCount = retryingSubs.length + queuedSubs.length + failedSubs.length;

  const finalCount = primaryWork.filter((s) => Boolean(s.final) || s.status === 'finalized').length;
  const aiCleanCount = primaryWork.filter((s) => !s.final && !hasPendingAppeal(s) && s.status === 'feedback_ready').length;
  const reviewCount = primaryWork.filter(
    (s) =>
      !s.final &&
      (hasPendingAppeal(s) || needsTeacher(s)) &&
      !['queued', 'running', 'retrying'].includes(s.grading_job?.state) &&
      s.status !== 'ai_error',
  ).length;
  const processedCount = finalCount + aiCleanCount + reviewCount;

  // 1. ĐÃ THỰC HIỆN
  const doneParts = [];
  if (aiCleanCount) doneParts.push(`${aiCleanCount} bài AI chấm êm`);
  if (reviewCount) doneParts.push(`${reviewCount} bài cần GV xem`);
  if (finalCount) doneParts.push(`${finalCount} bài GV đã chốt`);
  if (failedSubs.length) doneParts.push(`${failedSubs.length} bài lỗi chờ thử lại`);
  const doneHTML = primaryWork.length === 0
    ? 'Chưa có học sinh nộp bài.'
    : `<b>${processedCount}/${primaryWork.length}</b> bài đã xử lý${doneParts.length ? ` (${esc(doneParts.join(' · '))})` : ''}`;

  // 2. ĐANG THỰC HIỆN
  const activeModel = state.status?.connection?.model || '';
  const enabledKeys = (state.status?.key_table || []).filter((k) => k && k.enabled !== false && !k.invalid).length;
  let nowHTML = '';
  let stateTone = 'idle';
  if (runningSubs.length > 0) {
    stateTone = 'running';
    const items = runningSubs
      .slice(0, 3)
      .map((s) => {
        const name = s.student_alias || s.student_id || s.id;
        const step = s.ocr_snapshot?.transcription ? 'B2/2: Chấm tiêu chí' : 'B1/2: Đọc ảnh OCR';
        return `<b>${esc(name)}</b> (${step})`;
      })
      .join(', ');
    const more = runningSubs.length > 3 ? ` +${runningSubs.length - 3} bài` : '';
    nowHTML = `⟳ Đang xử lý: ${items}${more}${activeModel ? ` · <span class="muted">${esc(activeModel)}${enabledKeys > 1 ? ` · ${Math.min(3, enabledKeys)} khóa song song` : ''}</span>` : ''}`;
  } else if (paused) {
    stateTone = 'paused';
    nowHTML = '⏸ Chế độ chấm tự động đang <b>tạm dừng</b> theo lệnh giáo viên.';
  } else if (retryingSubs.length > 0) {
    stateTone = 'retrying';
    const nextDue = Math.min(...retryingSubs.map((s) => Number(s.grading_job?.due) || Date.now() / 1000 + 15));
    const secLeft = Math.max(1, Math.round(nextDue - Date.now() / 1000));
    const names = retryingSubs.slice(0, 3).map((s) => `${s.student_alias || s.student_id} (lần ${s.grading_job?.attempts || 1}/3)`).join(', ');
    nowHTML = `⏳ Máy chủ AI bận — tự thử lại cho <b>${esc(names)}</b> sau ~${secLeft}s…`;
  } else {
    nowHTML = 'Đang rảnh (không có lượt gọi AI nào đang chạy).';
  }

  // 3. SẼ THỰC HIỆN
  const isAssessment = (active.delivery?.mode || active.mode) === 'assessment';
  const autoRelease = !isAssessment && state.data?.settings?.auto_feedback !== false && active.approved;
  const policyText = isAssessment
    ? 'Đề kiểm tra: Điểm chỉ lưu nội bộ chờ GV duyệt, không tự gửi HS.'
    : autoRelease
      ? 'Bài tập: Tự gửi nhận xét tạm cho bài đủ căn cứ; bài nghi ngờ giữ lại chờ GV.'
      : 'Kết quả AI chỉ lưu nháp chờ GV xác nhận.';

  let nextHTML = '';
  if (paused && (queuedSubs.length + retryingSubs.length > 0)) {
    nextHTML = `Giữ <b>${queuedSubs.length + retryingSubs.length} bài</b> trong hàng đợi đến khi GV bấm Tiếp tục · <span class="muted">${esc(policyText)}</span>`;
  } else if (queuedSubs.length > 0) {
    const qNames = queuedSubs.slice(0, 4).map((s) => s.student_alias || s.student_id || s.id).join(', ');
    const qMore = queuedSubs.length > 4 ? ` +${queuedSubs.length - 4}` : '';
    nextHTML = `Sẽ tự chấm tiếp <b>${queuedSubs.length} bài</b> (${esc(qNames)}${qMore}) · <span class="muted">${esc(policyText)}</span>`;
  } else {
    nextHTML = `Tự động đọc ảnh &amp; chấm nháp khi có bài nộp mới · <span class="muted">${esc(policyText)}</span>`;
  }

  const pendingQueueCount = queuedSubs.length + retryingSubs.length;
  const controlsHTML = `<div class="ht-ai-pipeline-actions">
    ${retryableCount ? `<button type="button" class="btn compact primary" id="retry-all-failed-btn" data-assignment-id="${esc(active.id)}" title="Bỏ qua thời gian chờ để phân bổ API key chấm ngay các bài đang chờ/lỗi">⚡ Chấm ngay ${retryableCount} bài lỗi/chờ</button>` : ''}
    <button type="button" class="btn compact${paused ? ' primary' : ''}" id="toggle-auto-grading-btn" title="${paused ? 'Mở lại chế độ tự động đọc ảnh và chấm bài trong hàng đợi' : 'Tạm dừng không tự gọi AI cho các bài đang chờ hoặc sắp nộp'}">${paused ? `▶ Tiếp tục chấm tự động${pendingQueueCount ? ` (${pendingQueueCount})` : ''}` : '⏸ Tạm dừng chấm tự động'}</button>
  </div>`;

  return `<div class="ht-ai-pipeline-bar is-${stateTone}${compact ? ' is-compact' : ''}" role="region" aria-label="Tiến trình chấm tự động AI">
    <div class="ht-ai-pipeline-steps">
      <div class="ht-ai-step"><span class="ht-ai-step-tag done">1. Đã làm</span><span class="ht-ai-step-text">${doneHTML}</span></div>
      <div class="ht-ai-step"><span class="ht-ai-step-tag now">2. Đang làm</span><span class="ht-ai-step-text">${nowHTML}</span></div>
      <div class="ht-ai-step"><span class="ht-ai-step-tag next">3. Sẽ làm</span><span class="ht-ai-step-text">${nextHTML}</span></div>
    </div>
    ${controlsHTML}
  </div>`;
}

function submissionScoreCell(s, maxScore){
  if(s.final&&s.final.score!=null){
    return `<div class="ht-roster-score is-final"><strong>${num(s.final.score)}</strong><span>/ ${num(maxScore)}</span></div><div class="small muted">GV đã chốt</div>`;
  }
  if(s.ai){
    const partial=s.ai.score??(s.ai.criteria?.some(c=>c.score!=null)?s.ai.criteria.reduce((n,c)=>n+(c.score??0),0):null);
    if(partial!=null){
      return `<div class="ht-roster-score is-ai"><strong>${num(partial)}</strong><span>/ ${num(maxScore)}</span></div><div class="small muted">${s.ai.needs_review||s.ai.score==null?'Tạm tính':'AI đề xuất'}</div>`;
    }
  }
  return '<span class="muted">—</span>';
}

export function bindAssignmentBatchActions(rerender){
  const bulkBtn=$('#regrade-outdated-all');
  if(bulkBtn)bulkBtn.onclick=async()=>{
    const aid=bulkBtn.dataset.assignmentId;
    if(!aid||!window.confirm('Cập nhật đáp án mới nhất và đưa tất cả các bài dùng đáp án cũ vào hàng chờ chấm lại? (Sẽ dùng lại bản chép OCR đã lưu nếu ảnh không đổi, không tốn lại lượt đọc ảnh.)'))return;
    bulkBtn.disabled=true;
    aiBanner.start('Đang đưa các bài cũ vào hàng chờ chấm lại…','Hệ thống cập nhật đáp án mới nhất và tái sử dụng bản chép OCR đã lưu.');
    try{
      const res=await api(`/api/assignments/${encodeURIComponent(aid)}/regrade-outdated`,{force_ocr:false});
      await refreshData();
      rerender();
      aiBanner.done(`Đã đưa ${res.count||0} bài vào hàng chờ chấm lại`,'Các bài đang được chấm bằng đáp án mới nhất (text-only với bài đã có bản chép OCR).');
    }catch(err){
      aiBanner.error('Không thể chấm lại hàng loạt',err.message);
      bulkBtn.disabled=false;
    }
  };
  const retryAllBtn=$('#retry-all-failed-btn');
  if(retryAllBtn)retryAllBtn.onclick=async()=>{
    const aid=retryAllBtn.dataset.assignmentId;
    if(!aid)return;
    retryAllBtn.disabled=true;
    setAutoGradingPaused(false);
    notifyReviewChanged('', { autoGradingPaused: false });
    aiBanner.start('Đang kích hoạt chấm ngay các bài lỗi/chờ…','Hệ thống bỏ qua thời gian chờ và phân bổ các API key rảnh trong kho.');
    try{
      const res=await api(`/api/assignments/${encodeURIComponent(aid)}/retry-failed`,{});
      await refreshData();
      rerender();
      aiBanner.done(`Đã đưa ${res.count||0} bài vào hàng đợi chấm ngay`,'Hệ thống đang tự động phân bổ API key rảnh để chấm.');
    }catch(err){
      aiBanner.error('Không thể chấm lại các bài lỗi',err.message);
      retryAllBtn.disabled=false;
    }
  };
  const pauseBtn=$('#toggle-auto-grading-btn');
  if(pauseBtn)pauseBtn.onclick=()=>{
    const nextPaused=!isAutoGradingPaused();
    setAutoGradingPaused(nextPaused);
    notifyReviewChanged('', { autoGradingPaused: nextPaused });
    rerender();
    toast(nextPaused
      ?'Đã tạm dừng chấm tự động trên toàn bộ các tab đang mở. Thầy vẫn có thể bấm thử AI từng bài hoặc chấm tay bất cứ lúc nào.'
      :'Đã tiếp tục chế độ chấm tự động.');
    if(!nextPaused)refreshData().then(rerender).catch(()=>{});
  };
}

export function renderAssignmentSubmissions(){
  const model=inboxModel();
  const active=model.active;
  if(!active){
    state.reviewAssignment=null;
    state.reviewTab=false;
    renderReviewCatalog();
    return;
  }
  renderShell();
  syncReviewBrowserUrl(false);
  document.title=`Danh sách bài nộp · ${active.title} · Học Tốt`;

  const showAllAttempts=Boolean(state.showAllAttempts);
  const data=assignmentRosterData(active,state.data.students,state.data.submissions,{showAllAttempts});
  const {summary,work,primaryWork,olderCount,missing,needsAttention,aiReady,finalized}=data;

  const activeTab=state.assignmentRosterTab||'submitted';
  const searchQuery=(state.assignmentRosterQuery||'').trim().toLocaleLowerCase('vi');
  const classFilter=state.assignmentRosterClass||'';

  const latestVer=active.version||1;
  const maxScore=active.max_score||10;
  const isOutdated=s=>s.revision_kind!=='partial'&&(s.assignment_snapshot?.version||1)<latestVer;
  const outdatedCount=work.filter(isOutdated).length;
  const retryableCount=work.filter(s=>!s.final&&(s.status==='ai_error'||s.status==='queued'||['retrying','failed','waiting_key'].includes(s.grading_job?.state))).length;
  const paused=Boolean(state.autoGradingPaused);

  const studentById=new Map(state.data.students.map(st=>[st.id,st]));
  const allClasses=[...new Set([
    ...primaryWork.map(s=>studentById.get(s.student_id)?.class_name||s.class_name||''),
    ...missing.map(st=>st.class_name||''),
  ].filter(Boolean))].sort();

  const matchSubSearch=(s)=>{
    const st=studentById.get(s.student_id);
    const cls=st?.class_name||s.class_name||'';
    if(classFilter&&cls!==classFilter)return false;
    if(!searchQuery)return true;
    const hay=`${st?.alias||''} ${s.student_alias||''} ${st?.student_code||''} ${s.student_id||''} ${cls}`.toLocaleLowerCase('vi');
    return hay.includes(searchQuery);
  };
  const matchMissingSearch=(st)=>{
    if(classFilter&&(st.class_name||'')!==classFilter)return false;
    if(!searchQuery)return true;
    const hay=`${st.alias||''} ${st.student_code||''} ${st.id||''} ${st.class_name||''}`.toLocaleLowerCase('vi');
    return hay.includes(searchQuery);
  };

  let subRows=[];
  let missingRows=[];
  if(activeTab==='submitted')subRows=primaryWork.filter(matchSubSearch);
  else if(activeTab==='needs_teacher')subRows=needsAttention.filter(matchSubSearch);
  else if(activeTab==='ai_ready')subRows=aiReady.filter(matchSubSearch);
  else if(activeTab==='finalized')subRows=finalized.filter(matchSubSearch);
  else if(activeTab==='unsubmitted')missingRows=missing.filter(matchMissingSearch);
  else if(activeTab==='all'){
    subRows=primaryWork.filter(matchSubSearch);
    missingRows=missing.filter(matchMissingSearch);
  }

  const tabs=[
    ['submitted',`Đã nộp (${primaryWork.length})`],
    ['needs_teacher',`Cần GV xem (${needsAttention.length})`],
    ['ai_ready',`AI đã chấm (${aiReady.length})`],
    ['finalized',`Đã xác nhận (${finalized.length})`],
    ['unsubmitted',`Chưa nộp (${missing.length})`],
    ['all',`Tất cả HS (${primaryWork.length+missing.length})`],
  ];

  const renderSubmittedRow=(s)=>{
    const st=studentById.get(s.student_id);
    const displayName=st?.alias||s.student_alias||s.student_id||s.id;
    const subCode=st?.student_code&&st.student_code!==displayName?st.student_code:(s.student_id&&s.student_id!==displayName?s.student_id:'');
    const cls=st?.class_name||s.class_name||'—';
    const appeal=hasPendingAppeal(s);
    const urgent=appeal||needsTeacher(s);
    const outdated=isOutdated(s);
    const gradeHref=gradingTabURL(active.id,s.id);
    const stageNote=submissionStageNote(s);
    const actionLabel=appeal?'Xử lý phúc khảo ↗':s.final?'Xem / Sửa điểm ↗':urgent?'Duyệt & chấm ↗':'Mở chấm bài ↗';
    return `<tr class="ht-roster-row is-clickable${urgent?' is-urgent':''}" data-grade-href="${esc(gradeHref)}">
      <td>
        <div class="ht-roster-student">
          <a class="ht-roster-student-link" href="${esc(gradeHref)}" target="_blank" rel="noopener">${esc(displayName)}</a>
          ${appeal?'<span class="chip red">🔔 Phúc khảo</span>':''}
          ${s.submission_origin==='teacher_photo'?'<span class="chip">GV nộp ảnh</span>':''}
          ${outdated?`<span class="chip amber">Đáp án cũ (v${s.assignment_snapshot?.version||1})</span>`:''}
        </div>
        ${subCode?`<div class="small muted">${esc(subCode)}</div>`:''}
      </td>
      <td><span class="chip">${esc(cls)}</span></td>
      <td>
        <div>${fmt(s.created_at)}</div>
        <div class="small muted">Lần ${s.attempt_no||s.attempt||1}${s.image_urls?.length?` · ${s.image_urls.length} ảnh`:s.image_url?' · 1 ảnh':''}</div>
      </td>
      <td>
        <div>${statusChip(s)}</div>
        ${stageNote?`<div class="small muted" style="margin-top:4px">${esc(stageNote)}</div>`:''}
      </td>
      <td class="number">${submissionScoreCell(s,maxScore)}</td>
      <td style="text-align:right">
        <a class="btn compact ${urgent?'primary':'soft'} ht-open-grade-tab" href="${esc(gradeHref)}" target="_blank" rel="noopener">${actionLabel}</a>
      </td>
    </tr>`;
  };

  const renderMissingRow=(st)=>{
    const subCode=st.student_code&&st.student_code!==st.alias?st.student_code:'';
    return `<tr class="ht-roster-row is-missing">
      <td>
        <div class="ht-roster-student"><strong>${esc(st.alias||st.id)}</strong></div>
        ${subCode?`<div class="small muted">${esc(subCode)}</div>`:''}
      </td>
      <td><span class="chip">${esc(st.class_name||'—')}</span></td>
      <td><span class="small muted">${esc(groupName(st.support_group))}</span></td>
      <td><span class="chip">Chưa nộp bài</span></td>
      <td class="number"><span class="muted">—</span></td>
      <td style="text-align:right">
        <button type="button" class="btn compact" data-intake-student="${esc(st.id)}" data-intake-class="${esc(st.class_name||'')}" data-intake-assignment="${esc(active.id)}">📷 Nộp ảnh hộ</button>
      </td>
    </tr>`;
  };

  const tableBodyHTML=subRows.map(renderSubmittedRow).join('')+missingRows.map(renderMissingRow).join('');
  const emptyMessage=activeTab==='unsubmitted'
    ? empty('Tất cả học sinh trong danh sách đã nộp bài!','Không còn học sinh nào chưa nộp theo bộ lọc hiện tại.')
    : primaryWork.length===0&&missing.length>0&&!searchQuery&&!classFilter
      ? `<div class="empty"><strong>Chưa có học sinh nào nộp bài cho đề này</strong>Hiện có ${missing.length} học sinh trong diện giao bài chưa nộp.<div style="margin-top:12px"><button type="button" class="btn compact primary" id="jump-to-unsubmitted-tab">Xem danh sách ${missing.length} học sinh chưa nộp →</button></div></div>`
      : empty('Không có học sinh phù hợp bộ lọc','Hãy thử đổi tab trạng thái hoặc từ khóa tìm kiếm.');

  main.innerHTML=
    pageHeading(
      'Chấm bài · Danh sách học sinh',
      active.title,
      `${fmt(active.delivery?.assigned_at||active.updated_at||active.created_at)} · ${(active.delivery?.mode||active.mode)==='assessment'?'Đề kiểm tra':'Bài tập luyện tập'} · Thang điểm ${num(maxScore)} · Đáp án v${latestVer}. Nhấp vào bài học sinh để mở Tab mới tối ưu chấm bài.`,
      `<div class="row" style="gap:8px"><button type="button" class="btn compact" id="back-to-review-catalog">← Danh sách đề</button><button type="button" class="btn compact" id="refresh-assignment-roster">↻ Làm mới</button></div>`
    )+
    `<section class="panel stack">
      ${aiPipelineBarHTML(active, primaryWork, work, { compact: false })}
      <div class="row ht-roster-summary-bar">
        <div class="ht-roster-tabs" role="tablist" aria-label="Lọc danh sách học sinh theo trạng thái nộp và chấm">
          ${tabs.map(([id,label])=>`<button type="button" role="tab" aria-selected="${activeTab===id}" class="ht-roster-tab${activeTab===id?' active':''}" data-roster-tab="${id}">${esc(label)}</button>`).join('')}
        </div>
      </div>

      <div class="row ht-roster-filter-bar">
        <div class="field" style="flex:1;min-width:220px;margin:0">
          <input id="roster-student-search" type="search" value="${esc(state.assignmentRosterQuery||'')}" placeholder="Tìm nhanh tên hoặc mã học sinh…">
        </div>
        ${allClasses.length>1?`<div class="field" style="min-width:150px;margin:0"><select id="roster-class-filter" aria-label="Lọc theo lớp">${options([['','Tất cả lớp'],...allClasses.map(c=>[c,`Lớp ${c}`])],classFilter)}</select></div>`:''}
        ${olderCount>0||showAllAttempts?`<label class="check-label small" style="margin:0;white-space:nowrap"><input type="checkbox" id="roster-show-older" ${showAllAttempts?'checked':''}> Hiện cả lần nộp cũ${olderCount?` (+${olderCount})`:''}</label>`:''}
        <span class="space"></span>
        ${outdatedCount?`<span class="chip amber">Đã có đáp án mới (v${latestVer})</span><button type="button" class="btn compact primary" id="regrade-outdated-all" data-assignment-id="${esc(active.id)}">Chấm lại tất cả bằng đáp án mới (${outdatedCount})</button>`:''}
      </div>

      ${tableBodyHTML
        ? `<div class="table-wrap ht-roster-table-wrap"><table class="ht-roster-table">
            <thead>
              <tr>
                <th>Học sinh</th>
                <th>Lớp</th>
                <th>${activeTab==='unsubmitted'?'Nhóm hỗ trợ':'Thời gian nộp'}</th>
                <th>Trạng thái</th>
                <th>Điểm</th>
                <th style="text-align:right">Thao tác</th>
              </tr>
            </thead>
            <tbody>${tableBodyHTML}</tbody>
          </table></div>`
        : emptyMessage}
    </section>`;

  $('#back-to-review-catalog')?.addEventListener('click',()=>{
    state.reviewAssignment=null;
    state.reviewTab=false;
    state.selectedSubmission=null;
    syncReviewBrowserUrl(true);
    renderReviewCatalog();
  });
  $('#refresh-assignment-roster')?.addEventListener('click',async(e)=>{
    const btn=e.currentTarget;
    btn.disabled=true;
    try{
      await refreshData();
      renderAssignmentSubmissions();
      toast('Đã cập nhật danh sách bài nộp mới nhất.');
    }catch(err){
      toast(err.message,true);
      btn.disabled=false;
    }
  });
  $$('[data-roster-tab]').forEach(btn=>{
    btn.onclick=()=>{
      state.assignmentRosterTab=btn.dataset.rosterTab;
      renderAssignmentSubmissions();
    };
  });
  $('#jump-to-unsubmitted-tab')?.addEventListener('click',()=>{
    state.assignmentRosterTab='unsubmitted';
    renderAssignmentSubmissions();
  });
  const searchInput=$('#roster-student-search');
  if(searchInput){
    searchInput.oninput=(e)=>{
      const caret=e.target.selectionStart;
      state.assignmentRosterQuery=e.target.value;
      renderAssignmentSubmissions();
      const nextInput=$('#roster-student-search');
      if(nextInput){
        nextInput.focus();
        try{nextInput.setSelectionRange(caret,caret);}catch{}
      }
    };
  }
  $('#roster-class-filter')?.addEventListener('change',(e)=>{
    state.assignmentRosterClass=e.target.value;
    renderAssignmentSubmissions();
  });
  $('#roster-show-older')?.addEventListener('change',(e)=>{
    state.showAllAttempts=e.target.checked;
    renderAssignmentSubmissions();
  });
  $$('.ht-roster-row.is-clickable').forEach(row=>{
    row.addEventListener('click',(e)=>{
      if(e.target.closest('a,button,input,select,label'))return;
      const link=row.querySelector('a.ht-open-grade-tab');
      if(link)link.click();
    });
  });
  $$('[data-intake-student]').forEach(btn=>{
    btn.onclick=()=>{
      state.teacherPhotoDraft={
        ...(state.teacherPhotoDraft||{answer:'',intake_note:'',last_saved:null}),
        class_name:btn.dataset.intakeClass||'',
        student_id:btn.dataset.intakeStudent||'',
        assignment_id:btn.dataset.intakeAssignment||active.id,
        images:[],
        client_request_id:nowId(),
      };
      navigate('teacherSubmissions');
    };
  });
  bindAssignmentBatchActions(renderAssignmentSubmissions);
}

export function renderReviewCatalog(){
  state.reviewTab=false;
  renderShell();
  syncReviewBrowserUrl(false);
  const model=inboxModel(),f=model.filter;
  const classes=[...new Set(state.data.students.map(s=>s.class_name))].sort();
  main.innerHTML=`<section class="panel filter-toolbar review-catalog-toolbar"><div class="field review-filter-query"><label for="inbox-query">Tìm đề</label><div class="ht-search-input-wrap"><input id="inbox-query" type="search" value="${esc(f.query)}" placeholder="Tìm đề"><button type="button" class="ht-search-icon-btn" id="inbox-query-btn" aria-label="Tìm đề">🔍</button></div></div><div class="field review-filter-class"><label for="inbox-class">Lớp</label><select id="inbox-class">${options([['','Tất cả lớp'],...classes.map(c=>[c,c])],f.className)}</select></div><div class="field review-filter-extra"><label for="inbox-group">Nhóm hỗ trợ</label><select id="inbox-group">${options([['','Tất cả nhóm'],...supportGroups.slice(1)],f.group)}</select></div><div class="field review-filter-extra"><label for="inbox-student">Học sinh</label><select id="inbox-student">${options([['','Tất cả học sinh'],...state.data.students.map(s=>[s.id,`${s.alias} · ${s.class_name}`])],f.studentId)}</select></div><div class="field review-filter-extra"><label for="inbox-order">Thời gian</label><select id="inbox-order">${options([['newest','Mới nhất trước'],['oldest','Cũ nhất trước']],state.reviewOrder||'newest')}</select></div></section>
    <section class="panel"><div class="task-picker review-catalog">${(state.reviewOrder==='oldest'?[...model.tasks].reverse():model.tasks).map(a=>{const c=submissionSummary(a,state.data.students,state.data.submissions,f);const href=`${portalHome||'/teacher/'}?view=reviews&assignment=${encodeURIComponent(a.id)}`;return `<a class="card task-title assignment-link" href="${esc(href)}" data-open-assignment="${esc(a.id)}"><h2>${esc(a.title)}</h2><p class="small muted">${fmt(a.delivery?.assigned_at||a.updated_at||a.created_at)} · ${(a.delivery?.mode||a.mode)==='assessment'?'Kiểm tra':'Bài tập'}</p><div class="row"><span class="chip blue">${c.submitted}/${c.expected.length} đã nộp</span><span class="chip">${c.missing.length} chưa nộp</span><span class="chip amber">${c.manual} lượt cần GV</span></div></a>`;}).join('')||empty('Không có đề phù hợp')}</div></section>`;
  bindInbox(renderReviewCatalog);
  $('#inbox-query-btn')?.addEventListener('click',()=>{state.reviewFilters.query=($('#inbox-query')?.value||'').trim();renderReviewCatalog();});
  $('#inbox-query')?.addEventListener('keydown',(e)=>{if(e.key==='Enter'){e.preventDefault();state.reviewFilters.query=(e.target.value||'').trim();renderReviewCatalog();}});
  $('#inbox-order').onchange=e=>{state.reviewOrder=e.target.value;renderReviewCatalog();};
  $$('[data-open-assignment]').forEach(card=>{
    card.addEventListener('click',(e)=>{
      if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;
      e.preventDefault();
      state.reviewAssignment=card.dataset.openAssignment;
      state.reviewTab=false;
      state.selectedSubmission=null;
      state.assignmentRosterTab='submitted';
      state.assignmentRosterQuery='';
      state.assignmentRosterClass='';
      syncReviewBrowserUrl(true);
      renderAssignmentSubmissions();
    });
  });
}

export function inboxHTML({active,summary,selected}){
  if(!active)return empty('Không tìm thấy đề','Mở lại danh sách đề để chọn một đề đang có.');
  const work=summary.work||[];
  const idx=selected?work.findIndex(s=>s.id===selected.id):-1;
  const latestVer=active.version||1;
  const isOutdated=s=>s.revision_kind!=='partial'&&(s.assignment_snapshot?.version||1)<latestVer;
  const outdatedCount=work.filter(isOutdated).length;
  const retryableCount=work.filter(s=>!s.final&&(s.status==='ai_error'||s.status==='queued'||['retrying','failed','waiting_key'].includes(s.grading_job?.state))).length;
  const paused=Boolean(state.autoGradingPaused);
  const stLabel={needs_review:'Cần GV duyệt',ai_error:'Lỗi AI',awaiting_teacher:'Chờ GV',queued:'Đang chấm',feedback_ready:'AI đã chấm',finalized:'Đã xác nhận'};
  const stageText=s=>s.grading_job?.state==='retrying'?`Tự thử lại (${s.grading_job.attempts||1}/3)`:s.grading_stage==='ocr_error'?'Lỗi đọc ảnh (B1)':s.grading_stage==='grade_error'?'Đã đọc ảnh · Lỗi chấm (B2)':(stLabel[s.status]||s.status);
  const workOpts=work.map(s=>`<option value="${esc(s.id)}" ${selected?.id===s.id?'selected':''}>${esc(s.student_alias||s.student_id||s.id)} · ${stageText(s)} · Lần ${s.attempt||1}${isOutdated(s)?' · Đã có đáp án mới':''} (${fmt(s.created_at)})</option>`).join('');
  const rosterData = assignmentRosterData(active, state.data.students, state.data.submissions, { showAllAttempts: false });
  const rosterHref=`${portalHome||'/teacher/'}?view=reviews&assignment=${encodeURIComponent(active.id)}`;
  return `<div class="review-topbar-inner" data-assignment-title="${esc(active.title)}"><div class="row review-topbar-row"><a href="${esc(rosterHref)}" class="btn compact" id="back-to-assignment-list">← Danh sách HS của đề</a><strong class="ht-focus-assign-title">${esc(active.title)}</strong><span class="chip blue">${summary.submitted}/${summary.expected.length} đã nộp</span><details class="review-missing-pop"><summary class="chip">${summary.missing.length} chưa nộp</summary><div class="review-missing-list">${summary.missing.map(s=>`<p class="small">${esc(s.alias)} · ${esc(s.class_name)}</p>`).join('')||'<p class="small muted">Tất cả học sinh đã nộp bài.</p>'}</div></details>${summary.extra?`<span class="small muted">(+${summary.extra} bài lịch sử)</span>`:''}${outdatedCount?`<span class="chip amber">Đã có đáp án mới (v${latestVer})</span><button type="button" class="btn compact primary" id="regrade-outdated-all" data-assignment-id="${esc(active.id)}">Chấm lại tất cả bằng đáp án mới (${outdatedCount})</button>`:''}<span class="space"></span>${work.length?`<div class="row review-nav-controls"><label for="review-switcher" class="small muted">Bài nộp:</label><select id="review-switcher" aria-label="Chọn bài nộp của học sinh">${workOpts}</select><button type="button" class="btn compact" id="review-prev" ${idx<=0?'disabled':''}>← Trước</button><button type="button" class="btn compact" id="review-next" ${idx<0||idx>=work.length-1?'disabled':''}>Sau →</button></div>`:'<span class="small muted">Chưa có bài nộp</span>'}</div>${aiPipelineBarHTML(active, rosterData.primaryWork, work, { compact: true })}</div>`;
}

export function bindInbox(render){
  for(const [id,key] of [['inbox-query','query'],['inbox-class','className'],['inbox-group','group'],['inbox-student','studentId']]){
    const input=$('#'+id);if(input)input.onchange=e=>{state.reviewFilters[key]=e.target.value.trim();render();};
  }
}
