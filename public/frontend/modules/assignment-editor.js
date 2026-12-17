import {$,$$,esc,num} from '../core/dom.js';
import {field,notice,options,pageHeading,textarea,keepForm,aiBanner,toast,openProvenanceModal,assignmentProvenanceRows} from '../core/ui.js';
import {main,state} from '../core/state.js';
import {api,refreshData} from '../core/api.js';
import {hasMath,renderMath} from '../core/math-render.js';
import {normalizeScoreStep} from '../core/review-model.js';
import {loadCurriculum} from './curriculum-picker.js';
import {rubricRow,readRubric,readRubricForCard,bindRubric,rubricSum,autoBuildRubricFromQuestions} from './assignments.js';
import {portalURL} from '../core/portal.js';
import {materialEditor,bindMaterials,questionRow,readQuestions,joinQuestions,suggestionForm,linkPreviewHTML} from './authoring-tools.js';
import {examHubToolbar,bindExamHubToolbar,openQuickDeliveryModal} from './delivery.js';

let documents={question:[],guide:[],lesson:[]}, undo=null, lastAI=null, generation=0, busy=false, isDirty=false, draftProvenance={};
let hintsBusy=false;
const AUTO_HINTS_KEY='ht_auto_generate_hints';
const isAutoHintsEnabled=()=>{try{return localStorage.getItem(AUTO_HINTS_KEY)!=='0';}catch{return true;}};
const setAutoHintsEnabled=on=>{try{localStorage.setItem(AUTO_HINTS_KEY,on?'1':'0');}catch{}};
function assignmentHasHints(payload) {
  if(!payload)return false;
  if(Array.isArray(payload.questions)&&payload.questions.some(q=>q?.hints_by_group&&Object.values(q.hints_by_group).some(arr=>Array.isArray(arr)&&arr.some(Boolean))))return true;
  return Array.isArray(payload.hints)&&payload.hints.some(h=>String(h||'').trim());
}
function updateHintStatusChip() {
  const chip=$('#assignment-hints-status');
  if(!chip)return;
  const mode=$('#assignment-mode')?.value||'practice';
  if(mode==='assessment'){
    chip.className='chip';
    chip.textContent='Chế độ kiểm tra (tắt gợi ý)';
    return;
  }
  if(hintsBusy){
    chip.className='chip amber';
    chip.textContent='Gợi ý: Đang tạo…';
    return;
  }
  const has=assignmentHasHints(assignmentPayload(false));
  chip.className=has?'chip green':'chip amber';
  chip.textContent=has?'Gợi ý: Đã tạo ✓':'Gợi ý: Chưa tạo';
  $('#toggle-review-hints')?.classList.toggle('hidden',!has);
}
function bindQuestionHintTabs(root=document) {
  $$('.question-hints-details',root).forEach(box=>{
    $$('.q-hint-tab',box).forEach(tab=>{
      tab.onclick=()=>{
        const g=tab.dataset.hintTab;
        $$('.q-hint-tab',box).forEach(t=>{
          const on=t.dataset.hintTab===g;
          t.classList.toggle('active',on);
          t.setAttribute('aria-selected',on?'true':'false');
        });
        $$('.q-hint-panel',box).forEach(panel=>{
          panel.classList.toggle('hidden',panel.dataset.hintPanel!==g);
        });
      };
    });
  });
}
function askSaveWithoutHintsDialog() {
  return new Promise(resolve=>{
    document.querySelectorAll('.hint-save-dialog').forEach(el=>el.remove());
    const dlg=document.createElement('dialog');
    dlg.className='hint-save-dialog';
    dlg.innerHTML=`<div class="stack" style="gap:12px">
      <h3 style="margin:0">Đề này chưa có gợi ý cho học sinh</h3>
      <p class="small muted" style="margin:0">Bạn muốn lưu đề không có gợi ý, hay lưu đề và để AI tự động tạo gợi ý cá nhân hóa (2 nhóm trình độ × 2 mức/câu)?</p>
      <div class="row" style="justify-content:flex-end;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn compact" data-choice="cancel">Hủy</button>
        <button type="button" class="btn compact" data-choice="without">Lưu không có gợi ý</button>
        <button type="button" class="btn compact primary" data-choice="with">Lưu &amp; tạo gợi ý bằng AI</button>
      </div>
    </div>`;
    document.body.appendChild(dlg);
    const finish=val=>{dlg.close();dlg.remove();resolve(val);};
    dlg.oncancel=()=>finish('cancel');
    $$('[data-choice]',dlg).forEach(b=>b.onclick=()=>finish(b.dataset.choice));
    dlg.showModal();
  });
}
async function generateHintsForCurrentForm({ autoSaveAfter = false, silent = false } = {}) {
  if(hintsBusy)return false;
  const snapshot=assignmentPayload(false);
  if(!snapshot.questions?.length||!snapshot.questions.some(q=>q.text?.trim())){
    if(!silent)notice('assignment-notice','Cần có ít nhất 1 câu hỏi trước khi tạo gợi ý.',true);
    return false;
  }
  const currentGen=generation;
  hintsBusy=true;
  updateHintStatusChip();
  const btn=$('#generate-hints');
  if(btn)btn.disabled=true;
  const ctrl = new AbortController();
  if(!silent)aiBanner.start('Tạo gợi ý: ' + (snapshot.title || snapshot.topic || snapshot.grade || 'Đề bài'), 'Đang kết nối bộ điều phối API key chung (2 nhóm trình độ HS)…', {
    controller: ctrl,
    onRetry: () => generateHintsForCurrentForm({ autoSaveAfter, silent: false }),
  });
  try {
    const res=await api('/api/ai/hints', snapshot, { signal: ctrl.signal });
    if(currentGen!==generation||!$('#assignment-form'))return false;
    const value=res.proposal||res;
    const byId=new Map((value.questions||[]).map(q=>[q.id,q.hints_by_group]));
    if(value.hints_model){
      draftProvenance={...draftProvenance,hints_model:value.hints_model,hints_key_label:value.hints_key_label||'',hints_at:value.hints_at||new Date().toISOString()};
    }
    const latest=assignmentPayload(false);
    const mergedQs=latest.questions.map(q=>byId.get(q.id)?{...q,hints_by_group:byId.get(q.id)}:q);
    fillAssignment({...latest,questions:mergedQs},[],!autoSaveAfter);
    if(autoSaveAfter){
      const saved=await api('/api/assignments',assignmentPayload(true));
      await refreshData();
      state.editingAssignment=saved.assignment.id;
      delete state.formDrafts.assignment;
      isDirty=false;
      await renderAssignments();
      notice('assignment-notice','Đã lưu đề và tự động tạo xong gợi ý cho 3 nhóm học sinh (v'+saved.assignment.version+').');
      toast('Đã tạo gợi ý cá nhân hóa và lưu đề.');
    } else {
      const boxes=$$('.question-hints-details');
      boxes.forEach(d=>{d.open=true;});
      if(!silent && boxes[0])boxes[0].scrollIntoView({behavior:'smooth',block:'center'});
      notice('assignment-notice','Đã tạo xong gợi ý cá nhân hóa (2 nhóm trình độ × 2 mức/câu) và mở sẵn dưới từng câu để thầy xem, chỉnh sửa rồi bấm "Lưu đề này".');
      if(!silent)aiBanner.done('Đã tạo gợi ý cá nhân hóa','Đã mở sẵn khung gợi ý trong từng câu để thầy xem, sửa và duyệt lưu.');
    }
    return true;
  } catch(err) {
    if(err?.name==='AbortError'||ctrl.signal.aborted){notice('assignment-notice','Đã dừng tạo gợi ý.',true);return false;}
    notice('assignment-notice','Chưa tạo được gợi ý: '+err.message,true);
    if(!silent)aiBanner.error('Chưa tạo được gợi ý bằng AI',err.message,()=>generateHintsForCurrentForm({autoSaveAfter,silent:false}));
    return false;
  } finally {
    hintsBusy=false;
    if(btn)btn.disabled=false;
    updateHintStatusChip();
  }
}


function inferQuestionPoints(questions, rubric=[]) {
  const byQ={};
  for(const r of rubric||[]){
    if(r?.question_id&&Number.isFinite(Number(r.max_points)))byQ[r.question_id]=(byQ[r.question_id]||0)+Number(r.max_points);
  }
  return questions.map(q=>q.points!=null?q:(byQ[q.id]?{...q,points:Math.round(byQ[q.id]*1000)/1000}:q));
}

function bindRichFields(root=document) {
  $$('.rich-field',root).forEach(wrap=>{
    const view=$('.math-display',wrap);
    const ta=$('textarea',wrap);
    if(!view||!ta)return;
    const openEdit=()=>{
      view.classList.add('hidden');
      ta.classList.remove('hidden');
      ta.focus();
    };
    view.onclick=openEdit;
    view.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();openEdit();}};
    ta.onblur=()=>{
      const val=ta.value||'';
      if(val.trim()){
        view.innerHTML=renderMath(val);
        ta.classList.add('hidden');
        view.classList.remove('hidden');
      } else {
        view.innerHTML='';
        view.classList.add('hidden');
        ta.classList.remove('hidden');
      }
    };
  });
}

function nextCriterionId(card) {
  const qid=($('.question-id',card)?.value?.trim()||'1').replace(/[^A-Za-z0-9_-]/g,'');
  const existing=new Set($$('.rubric-row').map(r=>r.dataset.criterionId).filter(Boolean));
  let n=1;
  while(existing.has(`C${qid}_${String(n).padStart(2,'0')}`))n++;
  return `C${qid}_${String(n).padStart(2,'0')}`;
}

export function assignmentPayload(forSave=false) {
  const qs=readQuestions();
  const previous=state.data.assignments.find(a=>a.id===state.editingAssignment);
  const maxScore=Number($('#assignment-max').value);
  const topic=$('#assignment-topic').value.trim();
  let rubric=readRubric();
  if(forSave){
    const filled=rubric.filter(r=>r.criterion);
    if(!filled.length){
      rubric=autoBuildRubricFromQuestions(qs,maxScore,topic);
    } else {
      rubric=filled;
    }
  }
  return {id:state.editingAssignment||undefined,
    ssot_rubric:true,
    delivery:previous?.delivery||{published:false,target:'all',classes:[],students:[]},
    title:$('#assignment-title').value.trim(),grade:$('#assignment-grade').value.trim(),topic,
    questions:qs,question:joinQuestions(qs),answer_key:joinQuestions(qs,'answer_key'),
    max_score:maxScore,mode:$('#assignment-mode').value,
    subject_group:$('#assignment-subject-group')?.value||'auto',
    score_step:normalizeScoreStep($('#assignment-score-step')?.value||0.25),
    time_limit_minutes:$('#assignment-mode').value==='assessment'?Number($('#assignment-time-limit')?.value||0):0,
    stage:$('#assignment-mode').value==='practice'?'practice':'post',difficulty:Number($('#assignment-difficulty').value),
    approved:true,target_skills:$$('[name=target-skill]:checked').map(x=>x.value),
    rubric,hints:[1,2,3].map(i=>$('#assignment-hint-'+i).value.trim()).filter(Boolean),
    materials:Object.fromEntries(Object.entries(documents).map(([p,files])=>[p,files.map(f=>f.id)])),
    material_details:structuredClone(documents),share_question_files:$('#share-question-files').checked,
    ...(draftProvenance.authoring_source?{
      authoring_source:draftProvenance.authoring_source,
      authoring_model:draftProvenance.authoring_model||'',
      authoring_key_label:draftProvenance.authoring_key_label||'',
      authoring_fallback_used:Boolean(draftProvenance.authoring_fallback_used),
      authoring_at:draftProvenance.authoring_at||null,
    }:{}),
    ...(draftProvenance.hints_model?{
      hints_model:draftProvenance.hints_model,
      hints_key_label:draftProvenance.hints_key_label||'',
      hints_at:draftProvenance.hints_at||null,
    }:{})};
}

export function saveAssignmentDraft() {
  if($('#assignment-form'))state.formDrafts.assignment=assignmentPayload(false);
}

function bindQuestions() {
  $$('.remove-question').forEach(b=>b.onclick=()=>{
    if($$('.question-editor').length<2){notice('assignment-notice','Đề cần ít nhất một câu.',true);return;}
    b.closest('.question-editor').remove();isDirty=true;rubricSum();saveAssignmentDraft();
    notice('assignment-notice','Đã bỏ câu và cập nhật lại tổng điểm.');
  });
  $$('.add-question-rubric').forEach(b=>b.onclick=()=>{
    const card=b.closest('.question-editor');
    const tbody=$('.question-rubric-body',card);
    const existing=readRubricForCard(card);
    const prev=existing[existing.length-1];
    const newRow={
      id:nextCriterionId(card),
      question_id:$('.question-id',card)?.value?.trim()||'ALL',
      skill_id:prev?.skill_id||state.data.skills?.[0]?.id||'',
      curriculum_ids:prev?.curriculum_ids?.length?[...prev.curriculum_ids]:[],
      criterion:'',
      max_points:normalizeScoreStep($('#assignment-score-step')?.value||0.25),
    };
    tbody.insertAdjacentHTML('beforeend',rubricRow(newRow));
    const added=tbody.lastElementChild;
    bindRichFields(added);
    bindRubric(card);
    isDirty=true;
    saveAssignmentDraft();
    $('.rubric-criterion',added)?.focus();
  });
  bindRichFields();
  bindRubric();
  bindQuestionHintTabs();
  $$('.question-editor').forEach(card=>{
    const fileInp=$('.q-img-file',card);
    const addImgBtn=$('.q-add-img-btn',card);
    const imgList=$('.q-img-list',card);
    const linkList=$('.q-link-list',card);
    const bindMediaItems=()=>{
      $$('.q-remove-media',card).forEach(b=>b.onclick=()=>{
        const box=b.closest('.q-img-chip,.q-link-item,.q-link-row');
        box?.remove();isDirty=true;saveAssignmentDraft();
      });
      $$('.q-link-url',card).forEach(inp=>{
        inp.oninput=()=>{
          const item=inp.closest('.q-link-item');
          const slot=item?.querySelector('.q-link-preview-slot');
          const t=item?.querySelector('.q-link-title')?.value?.trim()||'';
          if(slot)slot.innerHTML=linkPreviewHTML(inp.value,t);
        };
      });
      $$('.q-img-thumb',card).forEach(im=>{
        im.onclick=()=>{
          document.querySelectorAll('.stu-photo-dialog').forEach(d=>d.remove());
          const dlg=document.createElement('dialog');
          dlg.className='stu-photo-dialog';
          dlg.innerHTML=`<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px"><strong>${esc(im.alt||'Hình minh họa')}</strong><button type="button" class="btn compact" id="close-ed-img">Đóng ×</button></div><img src="${esc(im.src)}" alt="" style="max-width:100%;max-height:76vh;object-fit:contain;display:block;margin:auto;border-radius:10px">`;
          document.body.append(dlg);
          const close=()=>{dlg.close();dlg.remove();};
          dlg.querySelector('#close-ed-img').onclick=close;
          dlg.addEventListener('cancel',()=>dlg.remove());
          dlg.showModal();
        };
      });
    };
    bindMediaItems();
    if(addImgBtn&&fileInp){
      addImgBtn.onclick=()=>{
        if($$('.q-img-chip',card).length>=3){toast('Mỗi câu tối đa 3 ảnh minh họa.',true);return;}
        fileInp.click();
      };
      fileInp.onchange=async()=>{
        const f=fileInp.files?.[0];
        if(!f)return;
        if(f.size>6*1024*1024){toast('Ảnh minh họa tối đa 6 MB.',true);fileInp.value='';return;}
        addImgBtn.disabled=true;addImgBtn.textContent='Đang tải ảnh…';
        try{
          const base64=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result).split(',')[1]||'');r.onerror=()=>rej(Error('Không đọc được ảnh.'));r.readAsDataURL(f);});
          const uploaded=await api('/api/materials',{purpose:'question',name:f.name,base64});
          const m=uploaded.material;
          const imgUrl=portalURL('/api/materials/'+encodeURIComponent(m.id));
          imgList.insertAdjacentHTML('beforeend',`<div class="q-img-chip" data-img-id="${esc(m.id)}" data-img-name="${esc(m.name)}"><img src="${imgUrl}" alt="${esc(m.name)}" class="q-img-thumb"><input type="text" class="q-img-caption" value="" placeholder="Chú thích ảnh (tùy chọn)" maxlength="300"><button type="button" class="mini-action q-remove-media" aria-label="Xóa ảnh">×</button></div>`);
          bindMediaItems();isDirty=true;saveAssignmentDraft();
          toast('Đã đính kèm ảnh minh họa vào câu hỏi.');
        }catch(err){toast(err.message,true);}
        finally{fileInp.value='';addImgBtn.disabled=false;addImgBtn.textContent='🖼️ Thêm ảnh minh họa';}
      };
    }
    const addLinkBtn=$('.q-add-link-btn',card);
    if(addLinkBtn&&linkList){
      addLinkBtn.onclick=()=>{
        if($$('.q-link-row',card).length>=3){toast('Mỗi câu tối đa 3 liên kết.',true);return;}
        linkList.insertAdjacentHTML('beforeend',`<div class="q-link-item"><div class="q-link-row"><input type="text" class="q-link-title" value="" placeholder="Tiêu đề video / tài liệu" maxlength="180"><input type="url" class="q-link-url" value="" placeholder="https://youtube.com/... hoặc link tài liệu" maxlength="1000"><button type="button" class="mini-action q-remove-media" aria-label="Xóa link">×</button></div><div class="q-link-preview-slot"></div></div>`);
        bindMediaItems();isDirty=true;
        linkList.lastElementChild?.querySelector('.q-link-url')?.focus();
      };
    }
  });
  $$('.revise-one-question').forEach(b=>b.onclick=()=>{
    const card=b.closest('.question-editor');
    const qid=$('.question-id',card).value.trim();
    const instr=$('.question-instruction',card).value.trim();
    if(!instr){
      aiBanner.error('Chưa nhập yêu cầu chỉnh sửa',`Hãy nhập yêu cầu sửa trực tiếp vào ô của Câu ${qid} trước khi bấm AI sửa câu này.`);
      $('.question-instruction',card).focus();
      return;
    }
    requestAI('revise',{scope:'auto',selected_question_ids:[qid],instructions:`Câu ${qid}: ${instr}`,question_instructions:{[qid]:instr}},`AI đang chỉnh sửa Câu ${qid}…`);
  });
}

export function fillAssignment(a, updatedIds=[], markDirty=false) {
  state.editingAssignment=a.id||null;
  isDirty=markDirty || !a.id;
  draftProvenance={
    ...(a.authoring_source?{authoring_source:a.authoring_source,authoring_model:a.authoring_model||'',authoring_key_label:a.authoring_key_label||'',authoring_fallback_used:Boolean(a.authoring_fallback_used),authoring_at:a.authoring_at||null}:{}),
    ...(a.hints_model?{hints_model:a.hints_model,hints_key_label:a.hints_key_label||'',hints_at:a.hints_at||null}:{}),
  };
  for(const [key,value] of Object.entries({'title':a.title||'','grade':a.grade||'KHTN 7','topic':a.topic||'',
    'max':a.max_score??10,'mode':a.mode||'practice','difficulty':a.difficulty||1}))$('#assignment-'+key).value=value;
  if($('#assignment-subject-group'))$('#assignment-subject-group').value=a.subject_group||'auto';
  if($('#assignment-score-step'))$('#assignment-score-step').value=String(normalizeScoreStep(a.score_step??0.25));
  if($('#assignment-time-limit'))$('#assignment-time-limit').value=a.time_limit_minutes>0?String(a.time_limit_minutes):'';
  $('#time-limit-wrap')?.classList.toggle('hidden',(a.mode||'practice')!=='assessment');
  $('#share-question-files').checked=Boolean(a.share_question_files);
  $$('[name=target-skill]').forEach(el=>el.checked=(a.target_skills||[]).includes(el.value));
  const rawQs=a.questions?.length?a.questions:[{id:'ALL',text:a.question||'',answer_key:a.answer_key||''}];
  const qs=inferQuestionPoints(rawQs,a.rubric);
  const hl=new Set(updatedIds||[]);
  const allRubric=Array.isArray(a.rubric)?a.rubric:[];
  $('#question-editors').innerHTML=qs.map(q=>{
    const qRubric=allRubric.filter(r=>(r.question_id||'ALL')===q.id);
    return questionRow(q,hl.has(q.id),qRubric);
  }).join('');
  bindQuestions();
  const hasLegacyHints = Array.isArray(a.hints) && a.hints.some(h=>String(h||'').trim());
  $('#legacy-hints-wrap')?.classList.toggle('hidden', !hasLegacyHints);
  [1,2,3].forEach(i=>{
    const ta=$('#assignment-hint-'+i);
    if(!ta)return;
    const val=a.hints?.[i-1]||'';
    ta.value=val;
    const view=ta.previousElementSibling;
    if(view&&view.classList?.contains('math-display')){
      if(val.trim()){view.innerHTML=renderMath(val);view.classList.remove('hidden');ta.classList.add('hidden');}
      else{view.innerHTML='';view.classList.add('hidden');ta.classList.remove('hidden');}
    }
  });
  bindRichFields();
  documents=structuredClone(a.material_details||{question:[],guide:[],lesson:[]});
  $('#source-editors').innerHTML=materialEditor(documents);
  bindMaterials(documents,()=>{isDirty=true;saveAssignmentDraft();});
  rubricSum();updateHintStatusChip();saveAssignmentDraft();
}

function showAIResultStrip(operation, value) {
  const strip=$('#ai-result-strip');
  if(!strip)return;
  const warnings=(value.warnings||'').trim();
  const qCount=(value.questions||[]).length;
  const rCount=(value.rubric||[]).length;
  const linked=(value.rubric||[]).filter(r=>(r.curriculum_ids||[]).length>0).length;
  const summary=operation==='import'
    ? `AI đã đọc xong ${qCount} câu từ tệp${rCount?`, tạo ${rCount} ý chấm (${linked} khớp Radar)`:''} và điền thẳng vào bảng.`
    : operation==='suggest'
      ? `AI đã soạn xong ${qCount} câu${rCount?` kèm ${rCount} ý chấm (${linked} khớp Radar)`:''} và điền thẳng vào bảng.`
      : operation==='rubric'
        ? `AI đã đồng bộ ${rCount} ý chấm (${linked} khớp bản đồ Radar KHTN) vào từng câu.`
        : `AI đã cập nhật trực tiếp các câu theo yêu cầu (có đánh dấu viền xanh).`;
  strip.classList.remove('hidden');
  strip.classList.toggle('has-warning',Boolean(warnings));
  strip.innerHTML=`<div class="row" style="align-items:flex-start"><div style="flex:1"><strong>${esc(summary)}</strong><p class="small muted" style="margin:4px 0 0">Nội dung hiện đang ở dạng bản nháp (chưa lưu). Thầy kiểm tra, sửa trực tiếp trong bảng rồi bấm <b>Lưu đề này</b> ở góc trên.</p></div><button type="button" class="mini-action" id="close-ai-strip" aria-label="Đóng thông báo">×</button></div>${warnings?`<div class="callout warning prewrap small">${renderMath(warnings)}</div>`:''}<div class="row"><button type="button" class="btn compact" id="strip-undo-ai">Hoàn tác</button><button type="button" class="btn compact ai-action" id="strip-rerun-ai">${operation==='import'?'AI đọc lại':'AI chạy lại'}</button></div>`;
  $('#close-ai-strip').onclick=()=>strip.classList.add('hidden');
  $('#strip-undo-ai').onclick=()=>{
    if(undo){fillAssignment(undo,[],true);undo=null;$('#undo-ai')?.classList.add('hidden');strip.classList.add('hidden');notice('assignment-notice','Đã khôi phục bản nháp trước lần áp dụng AI.');}
  };
  $('#strip-rerun-ai').onclick=()=>{
    if(lastAI)requestAI(lastAI.operation,lastAI.extra,lastAI.customTitle);
  };
}

function aiTaskLabels(operation, extra) {
  if(operation==='import'){
    const n=(documents.question?.length||0)+(documents.guide?.length||0);
    return ['AI đang đọc đề & tách ý chấm từ tệp…',`Đang phân tích ${n||1} tệp tải lên, kiểm chứng đáp án và gắn Radar KHTN.`];
  }
  if(operation==='suggest')return ['AI đang soạn đề theo yêu cầu…','Đang tạo câu hỏi, bảng ý chấm theo bước 0,25 và gắn mã Radar KHTN.'];
  if(operation==='rubric')return ['AI đang gắn lại tiêu chí & Radar KHTN…','Đang rà soát nội dung từng câu để tách ý chấm và ánh xạ vào 146 biểu hiện Radar.'];
  const ids=extra.selected_question_ids||[];
  return [`AI đang chỉnh sửa ${ids.length===1?'Câu '+ids[0]:ids.length+' câu đã yêu cầu'}…`,'Đang cập nhật trực tiếp câu hỏi, bảng ý chấm và gợi ý theo yêu cầu của giáo viên.'];
}

async function requestAI(operation,extra={},customTitle='') {
  if(busy)return;
  const snapshot=assignmentPayload(false), current=generation;
  lastAI={operation,extra,customTitle};
  busy=true;$$('.ai-action').forEach(b=>b.disabled=true);
  const [title,detail]=aiTaskLabels(operation,extra);
  notice('assignment-notice',customTitle||title);
  const ctrl = new AbortController();
  aiBanner.start(customTitle||title, detail, {
    controller: ctrl,
    onRetry: () => requestAI(operation, extra, customTitle),
  });
  try {
    const payload={...snapshot,...extra};
    const response=await api('/api/ai/'+operation, payload, { signal: ctrl.signal });
    if(current!==generation||(state.route!=='assignments'&& !$('#assignment-form')))return;
    const value=response.proposal||response;
    undo=snapshot;
    const next=operation==='suggest'?{...value,id:undefined}:{...snapshot,...value,id:snapshot.id};
    if(operation==='import'&&!value.rubric?.length)next.rubric=[];
    if(value.authoring_source){
      next.authoring_source=value.authoring_source;
      next.authoring_model=value.authoring_model||'';
      next.authoring_key_label=value.authoring_key_label||'';
      next.authoring_fallback_used=Boolean(value.authoring_fallback_used);
      next.authoring_at=value.authoring_at||new Date().toISOString();
    }
    const updatedIds=operation==='revise'?(extra.selected_question_ids||[]):[];
    fillAssignment(next,updatedIds,true);
    $('#undo-ai')?.classList.remove('hidden');
    $('#ai-composer')?.classList.add('hidden');
    showAIResultStrip(operation,value);
    notice('assignment-notice','AI đã điền thẳng vào bảng từng câu. Sửa trực tiếp nếu cần rồi bấm "Lưu đề này".');
    aiBanner.done('AI đã cập nhật bản nháp',value.warnings?'Có cảnh báo cần đối chiếu ở đầu trang.':'Thầy có thể chỉnh sửa trực tiếp từng ý chấm rồi bấm Lưu đề này.',()=>$('#ai-result-strip')?.scrollIntoView?.({behavior:'smooth',block:'start'}),'Xem tóm tắt');
    if(isAutoHintsEnabled() && (operation==='suggest'||operation==='import') && ($('#assignment-mode')?.value||'practice')==='practice' && !assignmentHasHints(next)){
      generateHintsForCurrentForm({ autoSaveAfter: false, silent: true });
    }
  }catch(e){
    if(e?.name==='AbortError'||ctrl.signal.aborted){notice('assignment-notice','Đã dừng tác vụ AI theo yêu cầu.',true);return;}
    notice('assignment-notice',e.message,true);
    aiBanner.error('AI gặp lỗi khi xử lý',e.message,()=>requestAI(operation,extra,customTitle));
  }
  finally{if(current===generation){busy=false;$$('.ai-action').forEach(b=>b.disabled=false);}}
}

export async function renderAssignments() {
  await loadCurriculum();generation++;busy=false;
  const isEditingExisting = Boolean(state.editingAssignment);
  main.innerHTML=pageHeading('Thiết kế hoạt động học',isEditingExisting?'Chỉnh sửa đề':'Soạn bài mới',
    'Mỗi câu có bảng ý chấm, điểm (bước 0,25) và mã Radar KHTN ngay tại chỗ — bấm Lưu đề này để tự động duyệt và sẵn sàng giao bài.',
    examHubToolbar('editor'))+
    suggestionForm()+`<section class="panel authoring-panel"><div class="panel-heading"><h2>${isEditingExisting?'Chỉnh sửa đề':'Soạn đề mới'}</h2><div class="row" style="gap:8px"><button type="button" class="btn compact" id="editor-provenance-btn" title="Xem nguồn gốc tạo &amp; duyệt đề">ⓘ Nguồn gốc</button><button type="submit" form="assignment-form" class="btn primary" id="save-assignment-btn">Lưu đề này</button><button type="button" class="btn" id="deliver-this-assignment">Giao đề này</button></div></div><div id="ai-result-strip" class="ai-result-strip hidden" role="status"></div><div id="assignment-notice" class="notice" role="status"></div><form id="assignment-form" class="stack">
    <div class="fields three">${field('assignment-title','Tên đề','',{required:true,maxlength:200})}${field('assignment-grade','Khối / môn (VD: KHTN 7, Ngữ văn 8, Toán 10)','KHTN 7',{required:true,maxlength:80})}${field('assignment-topic','Chủ đề','',{maxlength:200})}<div><label for="assignment-max">Tổng điểm đề (tự cộng)</label><input type="number" id="assignment-max" min="0.05" max="100" step="any" value="10" required></div><div><label for="assignment-mode">Mục đích</label><select id="assignment-mode">${options([['practice','Bài tập'],['assessment','Kiểm tra']],'practice')}</select></div><div><label for="assignment-difficulty">Mức độ</label><select id="assignment-difficulty">${options([['1','Cơ bản'],['2','Vận dụng'],['3','Mở rộng']],'1')}</select></div><div><label for="assignment-subject-group">Nhóm môn chấm AI</label><select id="assignment-subject-group">${options([['auto','Tự nhận diện theo tên môn'],['stem','Toán & Khoa học Tự nhiên (kiểm toán biểu thức/đơn vị)'],['humanities','Ngữ văn & Khoa học Xã hội (tắt kiểm toán số học)'],['language','Ngoại ngữ / Tiếng Anh']],'auto')}</select></div><div><label for="assignment-score-step">Bước điểm từng ý</label><select id="assignment-score-step">${options([['0.25','0,25 điểm (mặc định)'],['0.1','0,1 điểm'],['0.2','0,2 điểm'],['0.5','0,5 điểm'],['1','1,0 điểm']],'0.25')}</select></div><div id="time-limit-wrap" class="hidden"><label for="assignment-time-limit">Thời gian làm bài (phút · bỏ trống = không giới hạn)</label><input type="number" id="assignment-time-limit" min="1" max="300" step="1" placeholder="Ví dụ: 15, 45"></div></div>
    <details class="details" open><summary>Tài liệu · tải đề, hướng dẫn chấm và bài học</summary><div id="source-editors" class="source-grid">${materialEditor()}</div><label class="check-label"><input id="share-question-files" type="checkbox">Cho học sinh tải tệp đề gốc (chỉ bật khi tệp không chứa đáp án và khớp đề đã chỉnh).</label><div class="row"><button type="button" class="btn ai-action" id="import-question">Đọc đề và hướng dẫn từ tệp bằng AI</button><small>Kết quả sẽ được điền thẳng vào bảng từng câu (có nút Hoàn tác nếu không ưng).</small></div></details>
    <div class="row"><h3>Câu hỏi &amp; bảng ý chấm từng câu</h3><span class="space"></span><strong id="question-points-total" class="small"></strong><button type="button" class="btn compact" id="add-question">+ Thêm câu</button></div><p class="small muted">Nhấn vào nội dung câu hỏi hoặc ý chấm để sửa công thức LaTeX. Khi bấm <b>+ Thêm ý chấm</b>, dòng mới tự chép sẵn Kỹ năng &amp; Radar từ dòng liền trên.</p><div id="question-editors">${questionRow()}</div>
    <div class="row" style="flex-wrap:wrap;gap:8px;align-items:center"><button type="button" class="btn ai-action" id="revise-all-noted">AI sửa tất cả các câu có ghi yêu cầu</button><button type="button" class="btn compact ai-action" id="generate-rubric" title="Chỉ cần dùng khi thầy tự gõ đề mới hoàn toàn và muốn AI tự gắn hộ mã Radar KHTN">AI hỗ trợ gắn lại Radar KHTN</button><button type="button" class="btn compact ai-action" id="generate-hints">AI tạo gợi ý (2 nhóm HS)</button><button type="button" id="assignment-hints-status" class="chip" style="cursor:pointer" title="Nhấn để mở/đóng nhanh phần gợi ý bên trong từng câu hỏi">Gợi ý: Chưa tạo</button><button type="button" class="btn compact hidden" id="toggle-review-hints">Xem &amp; sửa gợi ý</button><label class="check-label small" style="margin:0;align-items:center"><input type="checkbox" id="toggle-auto-hints"${isAutoHintsEnabled()?' checked':''}>Cho phép tự động tạo gợi ý</label><span class="space"></span><strong id="rubric-total" class="small"></strong></div>
    <details class="details"><summary>Kỹ năng mục tiêu</summary><div class="row">${state.data.skills.map(s=>`<label class="check-label"><input type="checkbox" name="target-skill" value="${esc(s.id)}">${esc(s.name)}</label>`).join('')}</div><p class="small muted" style="margin:8px 0 0">Gợi ý cá nhân hóa (3 nhóm HS × 2 mức) được đặt ngay bên trong mục <b>Gợi ý câu hỏi theo 3 nhóm HS</b> dưới từng câu hỏi phía trên.</p><details id="legacy-hints-wrap" class="details hidden" style="margin-top:8px"><summary class="small muted">Gợi ý chung toàn đề (tương thích đề cũ)</summary>${[1,2,3].map(i=>`<div class="field"><label for="assignment-hint-${i}">Gợi ý chung mức ${i}</label><div class="rich-field"><div class="math-display prewrap hidden" tabindex="0" role="button" title="Nhấn vào đây để chỉnh sửa"></div><textarea id="assignment-hint-${i}" maxlength="1200" placeholder="Nhập gợi ý mức ${i}…"></textarea></div></div>`).join('')}</details></details>
    <div class="row"><button type="button" class="btn hidden" id="undo-ai">Hoàn tác lần áp dụng AI</button></div></form></section>`;

  bindExamHubToolbar(()=>{
    $('#ai-composer')?.classList.remove('hidden');
    $('#suggest-requirements')?.focus();
  });
  if(state.openSuggestOnEditor){
    state.openSuggestOnEditor=false;
    $('#ai-composer')?.classList.remove('hidden');
  }

  const scope=state.user?.teaching_scope;
  const savedEntity=state.data.assignments.find(a=>a.id===state.editingAssignment);
  const draft=state.formDrafts.assignment||savedEntity||(scope?{grade:scope.subject+' '+(scope.grade||scope.class_name)}:{});
  fillAssignment(draft,[],!savedEntity || Boolean(state.formDrafts.assignment && state.formDrafts.assignment !== savedEntity));

  $('#editor-provenance-btn').onclick=()=>{
    const saved=state.data.assignments.find(a=>a.id===state.editingAssignment)||{};
    const merged={...saved,...draftProvenance,title:$('#assignment-title')?.value?.trim()||saved.title||'Đề chưa lưu'};
    openProvenanceModal('Nguồn gốc tạo & duyệt đề',merged.title,assignmentProvenanceRows(merged));
  };
  $('#deliver-this-assignment').onclick=()=>{
    const saved=state.data.assignments.find(a=>a.id===state.editingAssignment);
    if(!state.editingAssignment || !saved || !saved.approved || isDirty){
      const msg=!state.editingAssignment
        ? 'Đề mới chưa được lưu. Hãy bấm "Lưu đề này" trước khi giao bài.'
        : 'Đề đang có chỉnh sửa chưa lưu. Hãy bấm "Lưu đề này" trước khi giao bài.';
      notice('assignment-notice',msg,true);
      toast(msg,true);
      $('#save-assignment-btn')?.focus();
      return;
    }
    openQuickDeliveryModal(state.editingAssignment, async () => {
      await refreshData();
      renderAssignments();
    });
  };

  $('#assignment-form').addEventListener('input',e=>{
    if(!e.target.classList?.contains('question-instruction'))isDirty=true;
    if(e.target.classList?.contains('question-text'))$('#share-question-files').checked=false;
    if(e.target.classList?.contains('q-hint-input')||e.target.id?.startsWith('assignment-hint-'))updateHintStatusChip();
    saveAssignmentDraft();
  });
  $('#assignment-form').addEventListener('change',e=>{
    if(e.target.id==='toggle-auto-hints'){
      setAutoHintsEnabled(e.target.checked);
      toast(e.target.checked?'Đã bật tự động tạo gợi ý sau khi AI soạn/đọc đề.':'Đã tắt tự động tạo gợi ý (bạn vẫn có thể bấm tạo thủ công khi cần).');
      return;
    }
    if(!e.target.classList?.contains('question-instruction'))isDirty=true;
    if(e.target.id==='assignment-mode'){updateHintStatusChip();$('#time-limit-wrap')?.classList.toggle('hidden',e.target.value!=='assessment');}
    saveAssignmentDraft();
  });
  $('#assignment-max').addEventListener('input',rubricSum);
  $('#add-question').onclick=()=>{
    const ids=readQuestions().map(q=>q.id);
    if(ids.length>=30){notice('assignment-notice','Tối đa 30 câu/phần cho mỗi đề.',true);return;}
    if(ids.length===1&&ids[0]==='ALL'){$('.question-id').value='1';ids[0]='1';}
    let id=1;while(ids.includes(String(id)))id++;
    $('#question-editors').insertAdjacentHTML('beforeend',questionRow({id:String(id),text:'',points:1}));bindQuestions();isDirty=true;saveAssignmentDraft();
  };
  $('#assignment-form').onsubmit=async e=>{
    e.preventDefault();
    const payload=assignmentPayload(true);
    let wantAutoHints=false;
    if(payload.mode==='practice' && !assignmentHasHints(payload) && !hintsBusy){
      const choice=await askSaveWithoutHintsDialog();
      if(choice==='cancel')return;
      wantAutoHints=choice==='with';
    }
    const button=$('#save-assignment-btn')||e.submitter;
    if(button)button.disabled=true;
    try {
      const result=await api('/api/assignments',payload);
      await refreshData();
      state.editingAssignment=result.assignment.id;
      delete state.formDrafts.assignment;
      isDirty=false;
      await renderAssignments();
      if(wantAutoHints){
        notice('assignment-notice','Đã lưu đề (v'+result.assignment.version+'). Đang tự động tạo gợi ý bằng AI…');
        await generateHintsForCurrentForm({ autoSaveAfter: true, silent: false });
      } else {
        notice('assignment-notice','Đã lưu và tự động duyệt đề · phiên bản v'+result.assignment.version+'. Thầy có thể bấm "Giao đề này" ngay.');
        toast('Đã lưu đề (v'+result.assignment.version+').');
      }
    }
    catch(err){notice('assignment-notice',err.message,true);aiBanner.error('Chưa thể lưu đề',err.message);if(button)button.disabled=false;}
  };
  $('#import-question').onclick=()=>requestAI('import');
  $('#generate-rubric').onclick=()=>requestAI('rubric');
  $('#generate-hints').onclick=()=>generateHintsForCurrentForm({ autoSaveAfter: false, silent: false });
  const toggleAllHintBoxes=()=>{
    const boxes=$$('.question-hints-details');
    if(!boxes.length)return;
    const anyClosed=boxes.some(d=>!d.open);
    boxes.forEach(d=>{d.open=anyClosed;});
    const revBtn=$('#toggle-review-hints');
    if(revBtn)revBtn.textContent=anyClosed?'Thu gọn gợi ý':'Xem & sửa gợi ý';
    if(anyClosed)boxes[0].scrollIntoView({behavior:'smooth',block:'center'});
  };
  $('#assignment-hints-status').onclick=toggleAllHintBoxes;
  $('#toggle-review-hints').onclick=toggleAllHintBoxes;
  $('#revise-all-noted').onclick=()=>{
    const qInstr={};const selected=[];
    $$('.question-editor').forEach(card=>{
      const qid=$('.question-id',card).value.trim();
      const text=$('.question-instruction',card)?.value?.trim();
      if(text){qInstr[qid]=text;selected.push(qid);}
    });
    if(!selected.length){
      aiBanner.error('Chưa có yêu cầu chỉnh sửa','Hãy nhập yêu cầu trực tiếp vào ô dưới ít nhất 1 câu hỏi muốn AI sửa.');
      return;
    }
    const combined=selected.map(id=>`Câu ${id}: ${qInstr[id]}`).join('\n');
    requestAI('revise',{scope:'auto',selected_question_ids:selected,instructions:combined,question_instructions:qInstr});
  };
  keepForm($('#suggest-form'),'suggest37');
  $('#suggest-form').onsubmit=e=>{e.preventDefault();requestAI('suggest',{
    grade:$('#suggest-grade').value.trim(),topic:$('#suggest-topic').value.trim(),mode:$('#suggest-mode').value,
    question_count:Number($('#suggest-count').value),max_score:Number($('#suggest-max').value),duration:$('#suggest-duration').value.trim(),
    audience:$('#suggest-audience').value.trim(),format:$('#suggest-format').value.trim(),requirements:$('#suggest-requirements').value.trim(),lesson_text:$('#suggest-lesson').value.trim()});};
  $('#undo-ai').onclick=()=>{if(undo){fillAssignment(undo,[],true);undo=null;$('#undo-ai').classList.add('hidden');$('#ai-result-strip')?.classList.add('hidden');notice('assignment-notice','Đã khôi phục bản nháp trước lần áp dụng AI.');}};
}
