import {state} from './state.js';
import {api,refreshData,isAutoGradingPaused,registerJobProgressListener} from './api.js';
import {renderShell,renderView} from './runtime.js';
import {$} from './dom.js';

let polling=false, lastTick=0, timer=null, syncChannel=null;
const signature=()=>JSON.stringify((state.data?.submissions||[]).map(s=>[s.id,s.status,s.ai,s.final,s.error,s.grading_job?.state,s.grading_stage,s.ai_latency_ms,s.history?.length]));

function isTeacherActivelyEditingReview() {
  if (typeof document === 'undefined') return false;
  if (state.reviewDrafts?.[state.selectedSubmission]) return true;
  if ($('#review-form')?.contains(document.activeElement)) return true;
  if (document.querySelector('.ht-ocr-segment.is-inline-editing')) return true;
  const fullEditor = $('#ocr-edit-wrap');
  if (fullEditor && !fullEditor.hidden) return true;
  return false;
}

export function notifyReviewChanged(submissionId='', extra=null){
  try{
    if(!syncChannel&&typeof BroadcastChannel!=='undefined')syncChannel=new BroadcastChannel('hoctot_review_sync');
    syncChannel?.postMessage({type:'review_updated',submissionId,at:Date.now(),...(extra||{})});
  }catch{}
}

function hasActiveGrading(){
  return (state.data?.submissions||[]).some(s=>['queued','running','retrying'].includes(s.grading_job?.state));
}

function nextIntervalMs(){
  if(state.user?.role==='student'){
    return hasActiveGrading()?10000:90000;
  }
  return hasActiveGrading()?4500:45000;
}

async function pollOnce(){
  if(polling||state.busy||!state.user||document.visibilityState!=='visible')return;
  polling=true;
  lastTick=Date.now();
  try{
    isAutoGradingPaused();
    const route=state.route,old=signature(),status=JSON.stringify(state.status);
    state.status={...state.status,...await api('/api/status')};
    await refreshData();
    if(route!==state.route||!state.user)return;
    const changed=old!==signature();
    if(status!==JSON.stringify(state.status)||changed)renderShell();
    if(changed&&['submissions','reports','dashboard'].includes(route))await renderView();
    else if(changed&&route==='reviews'&&!isTeacherActivelyEditingReview())await renderView();
  }catch{/* Keep the open form and loaded work on a temporary disconnect. */}
  finally{polling=false;}
}

function scheduleNext(){
  clearTimeout(timer);
  timer=setTimeout(async()=>{
    await pollOnce();
    scheduleNext();
  },nextIntervalMs());
}

export function startLiveUpdates(){
  isAutoGradingPaused();
  registerJobProgressListener((subId, phase) => {
    if (phase === 'finished') {
      notifyReviewChanged(subId);
      if (!polling && !state.busy && state.user) {
        pollOnce().then(scheduleNext).catch(() => {});
      }
    }
  });
  scheduleNext();
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible'&&Date.now()-lastTick>15000){
      pollOnce().then(scheduleNext);
    }
  });
  try{
    if(!syncChannel&&typeof BroadcastChannel!=='undefined')syncChannel=new BroadcastChannel('hoctot_review_sync');
    if(syncChannel){
      syncChannel.onmessage=async(ev)=>{
        if (typeof ev?.data?.autoGradingPaused === 'boolean') {
          state.autoGradingPaused = ev.data.autoGradingPaused;
        }
        if(polling||state.busy||!state.user)return;
        try{
          await refreshData();
          renderShell();
          if(state.route==='reviews'&&(!state.reviewTab||!isTeacherActivelyEditingReview()))await renderView();
          else if(['reports','dashboard','profiles'].includes(state.route))await renderView();
        }catch{}
      };
    }
  }catch{}
}
