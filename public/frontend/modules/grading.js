import { renderMath } from '../core/math-render.js';
import { renderReviewFeedback } from '../core/review-feedback.js';
import {inboxModel,inboxHTML,renderReviewCatalog,renderAssignmentSubmissions,bindAssignmentBatchActions,syncReviewBrowserUrl} from './review-inbox.js';
import {tracePanel,bindTrace} from './ai-lab.js';
import {navigate,renderShell} from '../core/runtime.js';
import {notifyReviewChanged} from '../core/live-updates.js';
// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import {
  assignmentOf,
  bindSubmissionLinks,
  empty,
  notice,
  pageHeading,
  statusChip,
  submissionCard,
  textarea,
  titleOf,
  toast, aiBanner,
  workContent,
  openProvenanceModal,
  submissionProvenanceRows,
} from '../core/ui.js';
import { main, state } from '../core/state.js';
import { $, $$, esc, fmt, num } from '../core/dom.js';
import { api, refreshData, ensureSubmissionHistory, invalidateSubmissionHistory } from '../core/api.js';
import { portalURL } from '../core/portal.js';
import { questionLabel, criterionLabel, reasonMentions, displayReviewReason, quarterScore, normalizeScoreStep, validScoreStep, isStemAssignment, reviewStatus, questionGroups, mergeEvidence, markedEvidenceHTML, buildAlignedOcrPages, renderAnnotatedOcrHTML } from '../core/review-model.js';

import { mathContradictions, parseInlineUncertainTokens, findUnexplainedOcrNumbers } from '../core/review-math.js';

const statusText = {correct:'Đã chấm', incorrect:'Đã chấm', pending:'! Cần GV phê duyệt', neutral:'Chấm độc lập'};
const PREVENTATIVE_TIP_RX = /(?:tránh|đừng|khỏi|kẻo|hạn\s+chế|không\s+bị|chưa\s+bị|không\s+hề)\s+(?:viết\s+|ghi\s+|chép\s+|đổi\s+|tính\s+)?(?:nhầm|sai)[^.!?\n]*/giu;
const SLIP_ACK_RX = /(?:viết|ghi|chép)\s*nhầm|nhầm\s*(?:phân\s*số|chữ\s*số|con\s*số|số|đơn\s*vị|dấu|dòng|khi\s*đổi|ở\s*dòng|ở\s*bước|lẫn)|lỗi\s*(?:nhỏ|bút\s*sa)|bút\s*sa|châm\s*chước|(?:đổi|tính|thay)\s*(?:nhầm|sai)/iu;

function feedbackAcknowledgesError(feedback) {
  return SLIP_ACK_RX.test(String(feedback || '').replace(PREVENTATIVE_TIP_RX, ' '));
}

function extractContradictionSpan(e) {
  if (e?.span && typeof e.span === 'string' && e.span.trim()) return e.span.trim();
  const start = e?.line?.indexOf(e.expression) ?? -1;
  if (start >= 0) {
    const tail = e.line.slice(start + e.expression.length);
    const rhs = tail.match(/^\s*=\s*[-+]?\d+(?:[.,/]\d+)?(?:\s*(?:\([^)]+\)|km\/h|m\/s|km|m|h|s|giờ|phút|kg|g|lít|ml))?(?![\p{L}\d])/iu);
    if (rhs) return (e.expression + rhs[0]).trim();
  }
  return '';
}

function buildForgivenSlipNote(a, c, old, aiRow) {
  if (aiRow?.forgiven_note && old?.score != null && old?.score === aiRow.score && old?.evidence === aiRow.evidence && old?.feedback === aiRow.feedback) {
    return aiRow.forgiven_note;
  }
  // Only label as "châm chước giữ điểm" when FULL points are preserved AND an actual error/contradiction exists
  if (old?.score != null && Number(old.score) >= Number(c.max_points) - 1e-9 && feedbackAcknowledgesError(old?.feedback || '')) {
    if (isStemAssignment(a)) {
      const errs = mathContradictions(String(old?.evidence || ''));
      if (errs.length) {
        const e = errs[0];
        const exprLabel = e.span || `${e.expression} = ${e.student_result}`;
        return `Đã xét & châm chước nhầm lẫn nhỏ: [${exprLabel}] (tính theo biểu thức ≈ ${e.computed}) — AI đã ghi nhận trong nhận xét và đề xuất giữ điểm bản chất.`;
      }
    }
    const explicit = Array.isArray(old?.error_spans) && old.error_spans.length ? old.error_spans : (Array.isArray(aiRow?.error_spans) ? aiRow.error_spans : []);
    if (explicit.length) {
      return `Đã xét & châm chước nhầm lẫn nhỏ: [${explicit[0]}] — AI đã ghi nhận trong nhận xét và đề xuất giữ điểm bản chất.`;
    }
  }
  return '';
}
function reviewRichField(id, cls, value, maxlength, label, action, extra = '') {
  return `<div class="review-edit-field${label?'':' review-edit-compact'}"><div class="review-field-heading"><label for="${esc(id)}">${label}</label><div class="review-field-actions">${extra}<button type="button" class="btn compact review-edit">${action}</button></div></div><div class="review-text prewrap">${renderReviewFeedback(value || '') || '<span class="muted">Chưa có nội dung.</span>'}</div><div class="review-editor" hidden><textarea id="${esc(id)}" class="${cls}" aria-label="${esc(label||'Nhận xét của tiêu chí')}" maxlength="${maxlength}" rows="4">${esc(value || '')}</textarea><div class="row"><button type="button" class="btn compact primary review-edit-save">Áp dụng</button><button type="button" class="btn compact review-edit-cancel">Hủy</button></div></div></div>`;
}
function originalButton(s, old) {
  const sourceId = old?.inherited ? old.source_submission_id : s.id;
  const source = sourceId === s.id ? s : state.data.submissions.find(x => x.id === sourceId);
  if (!source) return sourceId ? `<button type="button" class="btn compact" data-submission="${esc(sourceId)}">Xem bài nộp gốc</button>` : '';
  const urls = source.image_urls?.length ? source.image_urls : source.image_url ? [source.image_url] : [];
  return (urls.length || source.answer || Object.values(source.steps||{}).some(Boolean)) ? `<button type="button" class="btn compact review-original" data-source="${esc(source.id)}">Xem nội dung gốc</button>` : '';
}
// Original snippets and metadata stay criterion-specific. Render a single evidence block.
function evidenceMeta(s, old, aiRow, criterion, blind, flagged = false) {
  const evidence=String(old?.evidence||''), feedback=String(old?.feedback||'');
  const source=old?.inherited ? (old.source_submission_id||s.id) : s.id;
  const matching=[old,aiRow].find(r=>r && r.evidence===evidence && (!r.source_submission_id || r.source_submission_id===source) && Array.isArray(r.evidence_positions));
  const annotated=[old,aiRow].find(r=>r && r.evidence===evidence && r.feedback===feedback && (!r.source_submission_id || r.source_submission_id===source) && Array.isArray(r.error_spans));
  const typed=!old?.inherited ? String(s.answer||'')+'\n'+Object.values(s.steps||{}).join('\n') : '';
  const positions=matching?.evidence_positions || evidence.split(/\r?\n/).map(line=>{
    const part=line.trim(), at=typed.indexOf(part); return part&&at>=0&&typed.indexOf(part,at+1)<0?at:null;
  });
  const spans=blind?[]:[...(annotated?.error_spans||[])];
  // Legacy & active rows: highlight explicit arithmetic/unit contradictions — including minor slips explicitly forgiven by AI.
  const hasForgivenSlip = old?.score!=null && Number(old.score)>=Number(criterion.max_points)*0.75 && feedbackAcknowledgesError(feedback);
  const hasLowScoreMathError = old?.score!=null && Number(old.score)<Number(criterion.max_points) && /(?:sai|nhầm)[^.!?\n]{0,70}(?:dấu|phép|biểu thức|tính toán|phân số|đơn vị|số|đổi)/iu.test(feedback);
  if(!blind && isStemAssignment(assignmentOf(s)) && (flagged || hasLowScoreMathError || hasForgivenSlip)) {
    for(const e of mathContradictions(evidence)) {
      const sp = extractContradictionSpan(e);
      if (sp) spans.push(sp);
    }
  }
  return {evidence,feedback,source,positions,spans:[...new Set(spans)]};
}
function combinedEvidenceHTML(entries) {
  const merged=mergeEvidence(entries);
  if(!merged.length)return '<span class="muted">Chưa có minh chứng.</span>';
  const multiple=new Set(merged.map(x=>x.source)).size>1;
  let previous=null,html='';
  for(const line of merged){
    if(multiple&&line.source!==previous)html+=`<div class="review-evidence-source">Minh chứng từ ${previous===null?'nguồn bài nộp 1':'nguồn bài nộp khác'}</div>`;
    html+=`<div class="review-evidence-line">${markedEvidenceHTML(line.value,line.spans,esc)}</div>`;
    previous=line.source;
  }
  return html;
}
// Canonical criterion evidence remains in the corresponding criterion record.
// The editor is displayed in the evidence block, not among the feedback rows.
function evidenceField(index,old) {
  return `<textarea hidden id="review-evidence-${index}" class="review-evidence" maxlength="2000">${esc(old?.evidence||'')}</textarea>`;
}
function criterionHeading(c, i, status = '') {
  return `<div class="review-criterion-heading"><b class="review-criterion-number">Tiêu chí ${i+1}</b><span class="review-criterion-separator" aria-hidden="true">·</span><span class="review-rubric-text prewrap">${renderMath(c.criterion)}</span>${status?`<span class="review-status">${status}</span>`:''}</div>`;
}
function evidenceEditor(entries) {
  return `<div class="review-evidence-editor" hidden><p class="small muted review-evidence-help">Sửa lại đúng những gì học sinh thực sự viết trong ảnh. Hãy kiểm tra lại điểm và nhận xét sau khi sửa; hệ thống không tự đổi điểm.</p>${entries.map((x,i)=>`<div class="review-evidence-edit-item">${entries.length>1?`<label for="review-evidence-edit-${x.index}">Tiêu chí ${i+1} · ${renderMath(x.c.criterion)}</label>`:`<label for="review-evidence-edit-${x.index}">Nội dung minh chứng</label>`}<textarea id="review-evidence-edit-${x.index}" class="review-evidence-input" maxlength="2000" rows="${Math.min(10,Math.max(3,String(x.old?.evidence||'').split(/\r?\n/).length+1))}" spellcheck="false">${esc(x.old?.evidence||'')}</textarea></div>`).join('')}</div>`;
}
export function originalDialogHTML(urls) {
  return `<div class="review-original-toolbar"><b id="review-original-title">Ảnh bài làm gốc</b><button type="button" class="btn compact review-close-original" autofocus>Đóng ×</button></div><div class="review-original-scroll" tabindex="0" aria-label="Các trang ảnh bài làm">${urls.map((url,i)=>`<div class="image-wrap"><p>Trang ${i+1}</p><a href="${esc(portalURL(url))}" target="_blank" rel="noopener"><img src="${esc(portalURL(url))}" alt="Ảnh bài làm trang ${i+1}"></a></div>`).join('')}</div>`;
}
// Only applying the edits changes the canonical fields; Cancel cannot alter them.
export function commitEvidenceEdits(fields, inputs) {
  if(fields.length!==inputs.length || inputs.some(x=>x.value.length>2000)) return false;
  fields.forEach((field,i)=>{field.value=inputs[i].value;});
  return true;
}
export function reviewForm(s, blind) {
  const a = assignmentOf(s), draft = state.reviewDrafts[s.id];
  const scoreStep = normalizeScoreStep(a.score_step);
  const stepLabel = num(scoreStep);
  const final = blind ? s.own_rating?.grade : s.final;
  const ai = blind ? null : s.ai;
  const reason = String(ai?.reason || '');
  const hasSpecificFlag = (a.rubric || []).some(c => reasonMentions(reason,c.id) || ai?.criteria?.some(r => r.criterion_id === c.id && r.score == null));
  const cardsHTML = questionGroups(a).map((group, gi) => {
    const entries = group.rows.map(({row:c,index}) => {
      const aiRow = ai?.criteria?.find(x => x.criterion_id === c.id);
      const old = draft?.criteria?.find(x => x.criterion_id === c.id) || final?.criteria?.find(x => x.criterion_id === c.id) || (!blind && s.revision_retained?.find(x => x.criterion_id === c.id)) || aiRow;
      const flagged = (!final || draft?.fromAi) && (!aiRow || aiRow.score == null || reasonMentions(reason,c.id) || (ai?.needs_review && !hasSpecificFlag));
      const kind = reviewStatus(old,c.max_points,flagged,blind,scoreStep);
      const score = `<label class="review-score-control" for="review-score-${index}"><span>Điểm:</span><input id="review-score-${index}" class="review-score" type="number" inputmode="decimal" min="0" max="${esc(c.max_points)}" step="${blind?'any':esc(scoreStep)}" value="${esc(old?.score ?? '')}" required aria-label="Điểm ${esc(criterionLabel(a,c.id))}"><span>/ ${num(c.max_points)}</span></label>`;
      const specificReasons = !blind && flagged
        ? (aiRow?.review_reason
            ? [aiRow.review_reason]
            : reason.split(' · ').filter(p => reasonMentions(p, c.id)).map(p => displayReviewReason(a, p)))
        : [];
      const reasonDetailHTML = specificReasons.length
        ? `<br><b>Lý do cần xác minh:</b> ${esc(specificReasons.join(' · '))}`
        : ' Chỉ kiểm tra phần còn cần duyệt; giữ điểm các bước đã có căn cứ.';
      const partialNote = !blind && flagged && aiRow?.score != null
        ? `<p class="review-partial-note">Điểm AI tạm tính: <b>${num(aiRow.score)} / ${num(c.max_points)}</b>.${reasonDetailHTML}</p>`
        : !blind && flagged && aiRow?.score_before_review != null
          ? `<p class="review-partial-note">AI đề xuất trước kiểm tra: ${num(aiRow.score_before_review)} / ${num(c.max_points)}.${specificReasons.length ? reasonDetailHTML : ' Chưa xác định được điểm phần riêng cần duyệt; không tự trừ hoặc làm tròn.'}</p>`
          : !blind && flagged && specificReasons.length
            ? `<p class="review-partial-note"><b>Lý do cần xác minh:</b> ${esc(specificReasons.join(' · '))}</p>`
            : '';
      const carryoverNote = !blind && aiRow?.carryover_note && old?.score!=null && old?.score===aiRow.score && old?.evidence===aiRow.evidence && old?.feedback===aiRow.feedback ? `<p class="review-carryover-note"><b>Lưu ý lỗi kéo theo:</b> ${esc(aiRow.carryover_note.replace(/^Lỗi kéo theo:\s*/iu,''))}</p>` : '';
      const rawForgivenNote = !blind && !flagged ? buildForgivenSlipNote(a, c, old, aiRow) : '';
      const forgivenNote = rawForgivenNote ? `<p class="review-forgiven-note"><b>✓ Lưu ý nhầm lẫn nhỏ (đã xét &amp; châm chước):</b> ${esc(rawForgivenNote.replace(/^Đã xét\s*&\s*châm chước nhầm lẫn nhỏ:\s*/iu,''))}</p>` : '';
      const body = `<div class="review-criterion-content">${partialNote}${carryoverNote}${forgivenNote}${old?.inherited?'<p class="small muted">Minh chứng được giữ từ lần nộp trước.</p>':''}${!blind && (!validScoreStep(c.max_points,scoreStep))?`<div class="callout warn">Điểm tối đa của tiêu chí không chia hết cho ${stepLabel}. Cần rà soát hướng dẫn chấm; không tự làm tròn.</div>`:''}${!blind && old?.score != null && !validScoreStep(old.score,scoreStep)?`<div class="callout warn">Điểm hiện có không theo bước ${stepLabel}. Hãy chọn lại điểm trước khi xác nhận.</div>`:''}${evidenceField(index,old)}${reviewRichField(`review-note-${index}`,'review-feedback',old?.feedback||'',1500,'','Sửa NX')}</div>`;
      const meta=evidenceMeta(s,old,aiRow,c,blind,flagged);
      return {c,index,kind,score,body,old,flagged,meta};
    });
    const single = entries.length === 1;
    const kind = entries.some(x=>x.kind==='pending')?'pending':entries.some(x=>x.kind==='incorrect')?'incorrect':blind?'neutral':'correct';
    const max = entries.reduce((n,x)=>n+Number(x.c.max_points),0);
    const known = entries.filter(x=>x.old?.score!=null);
    const total = (known.length ? num(known.reduce((n,x)=>n+Number(x.old.score),0)) : '—') + (known.length < entries.length || kind==='pending' ? ' (tạm tính)' : '');
    const content = single ? `<div class="review-single-criterion-heading">${criterionHeading(entries[0].c,0)}</div>${entries[0].body}` : entries.map((x,i)=>`<div class="review-criterion review-subcriterion review-${x.kind}" data-id="${esc(x.c.id)}" data-review-flag="${x.flagged}" data-evidence-meta="${esc(JSON.stringify(x.meta))}" data-max="${esc(x.c.max_points)}"${x.old?.inherited?` data-inherited="true" data-source-submission="${esc(x.old.source_submission_id)}"`:""}><div class="review-question-header">${criterionHeading(x.c,i,statusText[x.kind])}${x.score}</div>${x.body}</div>`).join('');
    const buttons=[...new Map(entries.map(x=>[x.meta.source,originalButton(s,x.old)])).values()].filter(Boolean).join('');
    const combined=`<div class="review-combined-evidence"><div class="review-field-heading"><b>Minh chứng bài làm</b><div class="review-field-actions">${buttons}<button type="button" class="btn compact review-edit-evidence">Sửa minh chứng</button></div></div><div class="review-text review-evidence-merged">${combinedEvidenceHTML(entries.map(x=>x.meta))}</div>${evidenceEditor(entries)}<div class="review-evidence-actions row" hidden><button type="button" class="btn compact primary review-save-evidence">Áp dụng</button><button type="button" class="btn compact review-cancel-evidence">Hủy</button></div></div>`;
    const comments=`<div class="review-comments"><b class="review-comments-title">${blind?'Nhận xét':final?'Nhận xét đã lưu':'Nhận xét (AI đề xuất / GV chỉnh sửa)'}</b><div class="review-comments-content">${content}</div></div>`;
    return `<section class="review-question review-${kind}${single?' review-criterion':''}" data-question-id="${esc(group.id)}"${single?` data-id="${esc(entries[0].c.id)}" data-review-flag="${entries[0].flagged}" data-evidence-meta="${esc(JSON.stringify(entries[0].meta))}" data-max="${esc(max)}"${entries[0].old?.inherited?` data-inherited="true" data-source-submission="${esc(entries[0].old.source_submission_id)}"`:""}`:''}><div class="review-question-header"><button type="button" class="review-toggle" aria-expanded="true" aria-controls="review-body-${gi}"><span class="review-chevron" aria-hidden="true">⌄</span><b>${esc(questionLabel(group.id))}</b><span class="review-status">${statusText[kind]}</span></button>${single?entries[0].score:`<span class="review-group-total" data-max="${esc(max)}">Điểm: ${total} / ${num(max)}</span>`}</div><div id="review-body-${gi}" class="review-question-body">${group.question?.text?`<div class="review-question-text prewrap">${renderMath(group.question.text)}</div>`:''}${combined}${comments}</div></section>`;
  }).join('');
  const defaultFeedback = draft?.feedback ?? final?.feedback ?? ai?.feedback ?? '';
  const warnings = !blind && (!final || draft?.fromAi) && ai?.needs_review ? (reason || 'Cần giáo viên kiểm tra thêm minh chứng.').split(' · ').filter(Boolean).map(x=>displayReviewReason(a,x)) : [];
  return `<form id="review-form" class="stack review-unified" data-grading-unit="${esc(scoreStep)}"><div class="review-summary"><div class="row"><b class="small" id="review-total">Tổng điểm: chưa đủ tiêu chí</b><span class="space"></span><span class="small muted" id="review-clock">Thời gian thao tác: ${num(state.reviewSeconds[s.id] || 0)} giây</span></div>${reviewRichField('review-feedback','review-general-feedback',defaultFeedback,2500,'Phản hồi chung','Sửa NX')}</div><div class="review-overview"><div><b>${blind?'Chấm độc lập':final?'Kết quả giáo viên đã lưu':'Báo cáo AI & giáo viên chấm'}</b><p class="small muted">${blind?'Điểm và nhận xét AI được ẩn.':ai?`Điểm AI ${ai.score==null?"tạm tính":"đề xuất"}: ${num(ai.score ?? (ai.criteria?.some(c=>c.score!=null)?ai.criteria.reduce((n,c)=>n+(c.score??0),0):null))} / ${num(a.max_score)} · Điểm chính thức chỉ lưu khi xác nhận.`:'Chưa có kết quả AI.'}</p></div>${!blind&&ai?'<button type="button" class="btn compact" id="fill-ai-review">Điền lại theo kết quả AI</button>':''}</div>${!blind && (Object.values(s.appeals || {}).some(ap => ap?.status === 'pending') || s.appeal?.status === 'pending') ? (() => {
    const list = Object.entries(s.appeals || {}).filter(([, ap]) => ap?.status === 'pending').map(([qid, ap]) => ({ qid, ...ap }));
    if (!list.length && s.appeal?.status === 'pending') list.push({ qid: s.appeal.question_ids?.[0] || 'ALL', ...s.appeal });
    return `<div class="callout error" style="border-width:2px"><b>🔔 Học sinh gửi yêu cầu phúc khảo (${list.length} câu)</b>${list.map((ap) => `<div style="margin-top:6px;padding-top:6px;border-top:1px dashed #FCA5A5"><b>${ap.qid === 'ALL' ? 'Toàn bài' : 'Câu ' + esc(ap.qid)}</b> · ${esc(ap.reason_type || '')} <span class="small muted">(${fmt(ap.created_at)})</span><div class="prewrap" style="margin-top:2px">${esc(ap.message || '')}</div></div>`).join('')}<div class="small muted" style="margin-top:6px">Khi thầy chấm sửa trực tiếp và bấm <b>Xác nhận điểm và phản hồi</b>, yêu cầu phúc khảo sẽ tự động đóng và gửi phản hồi lại cho học sinh.</div></div>`;
  })() : ''}${warnings.length?`<div class="callout warn review-warnings">${warnings.map(x=>`<div>${esc(x)}</div>`).join('')}</div>`:''}<div class="review-questions">${cardsHTML}</div>${blind?'':textarea('review-reason','Lý do xác nhận hoặc điều chỉnh',draft?.reason||'',{maxlength:1500,placeholder:'Ghi rõ nếu sửa kết quả đã xác nhận trước đó.'})}<button class="btn primary">${blind?'Lưu lượt chấm độc lập':s.final?'Lưu điều chỉnh và lịch sử':'Xác nhận điểm và phản hồi'}</button><div class="notice" id="review-notice" role="status"></div></form>`;
}

export function readReview() {
  return {
    criteria: $$('#review-form .review-criterion').map((row) => ({
      criterion_id: row.dataset.id,
      score: $('.review-score', row).value === '' ? null : Number($('.review-score', row).value),
      evidence: $('.review-evidence', row).value.trim(),
      feedback: $('.review-feedback', row).value.trim(),
      ...(row.dataset.inherited==='true'?{inherited:true,source_submission_id:row.dataset.sourceSubmission}:{}),
    })),
    feedback: $('#review-feedback')?.value.trim() || '',
    reason: $('#review-reason')?.value.trim() || '',
    ...(state.reviewDrafts[state.selectedSubmission]?.fromAi?{fromAi:true}:{}),
  };
}

export function updateReviewTotal() {
  const values = readReview().criteria;
  const blind = state.user?.role === 'rater';
  const paint = (el,kind) => {
    el.classList.remove('review-correct','review-incorrect','review-pending','review-neutral');
    el.classList.add('review-'+kind);
    const label=$('.review-question-header .review-status',el);if(label)label.textContent=statusText[kind];
  };
  const formStep = normalizeScoreStep($('#review-form')?.dataset?.gradingUnit);
  $$('#review-form .review-criterion').forEach(row=>{
    const score=$('.review-score',row).value;
    const kind=reviewStatus({score:score===''?null:Number(score)},row.dataset.max,row.dataset.reviewFlag==='true',blind,formStep);
    paint(row,kind);
  });
  $$('#review-form .review-question:not(.review-criterion)').forEach(group=>{
    const rows=$$('.review-criterion',group);
    paint(group,blind?'neutral':rows.some(r=>r.classList.contains('review-pending'))?'pending':rows.some(r=>r.classList.contains('review-incorrect'))?'incorrect':'correct');
  });
  $$('#review-form .review-group-total').forEach(el => {
    const rows = $$('.review-score', el.closest('.review-question'));
    const known = rows.filter(x=>x.value!=='');
    el.textContent = `Điểm: ${known.length?num(known.reduce((n,x)=>n+Number(x.value),0)):'—'} / ${num(el.dataset.max)}${known.length<rows.length||el.closest('.review-question').classList.contains('review-pending')?' (tạm tính)':''}`;
  });
  const el = $('#review-total');
  const pending = !blind && $$('#review-form .review-criterion').some(row=>row.classList.contains('review-pending'));
  if (el)
    el.textContent = values.some((c) => c.score === null)
      ? `Tổng điểm tạm tính: ${values.some(c=>c.score!==null)?num(values.reduce((sum,c)=>sum+(c.score??0),0)):'—'} · Còn ${values.filter(c=>c.score===null).length} tiêu chí chưa có điểm`
      : `Tổng điểm${pending ? " tạm tính" : ""}: ${num(values.reduce((sum, c) => sum + c.score, 0))}${pending ? " · Có nội dung cần GV duyệt" : ""}`;
}

export function historyEntry(h, assignment = {rubric:[]}) {
  const p = h.payload || {};
  const labels = {
    submission_saved: 'Lưu bài nộp',
    teacher_photo_submitted: 'Giáo viên nộp ảnh bài giấy',
    ai_run: 'Lượt xử lý AI',
    teacher_review: 'Giáo viên xác nhận / điều chỉnh',
    blind_score: 'Lượt chấm độc lập',
    legacy_import: 'Nhập dữ liệu cũ',
  };
  const g = p.grade;
  return `<div class="timeline-item"><b>${esc(labels[h.type] || h.type || 'Cập nhật')}</b> <span class="muted">${fmt(h.created_at)}</span><div class="small">${esc(h.actor || '')}${g ? ' · Tổng: ' + num(g.score) : ''}${p.active_seconds != null ? ' · ' + num(p.active_seconds) + ' giây thao tác' : ''}</div>${p.reason ? `<p class="small prewrap">Lý do: ${esc(displayReviewReason(assignment,p.reason))}</p>` : ''}${p.error ? `<p class="small">${esc(p.error)}</p>` : ''}${g ? `<p class="small prewrap">${esc(g.feedback || '')}</p><details><summary>Điểm và minh chứng đã lưu</summary>${(g.criteria || []).map((c) => `<div class="evidence-row small"><b>${esc(criterionLabel(assignment,c.criterion_id))}: ${num(c.score)}</b><div>${esc(c.evidence || '')}</div><div>${esc(c.feedback || '')}</div></div>`).join('')}</details>` : ''}</div>`;
}

function stagePillsHTML(s) {
  if (!s) return '';
  const hasImg = Boolean(s.image_urls?.length || s.image_url);
  const hasOcr = Boolean(s.ocr_snapshot?.transcription || s.ocr_snapshot?.image_readability === 'unreadable');
  const job = s.grading_job || {};
  const st = s.grading_stage || '';
  const retryBadge = job.state === 'retrying' && job.due
    ? `<span class="chip amber">Tự thử lại (lần ${job.attempts || 1}/3) sau ~${Math.max(1, Math.ceil((job.due - Date.now() / 1000) / 60))} phút</span>`
    : '';
  if (!hasImg) {
    const gCls = st === 'grade_error' || s.status === 'ai_error' ? 'red' : s.ai ? 'green' : job.state === 'running' || job.state === 'queued' ? 'blue' : '';
    const gTxt = st === 'grade_error' || s.status === 'ai_error' ? 'Chấm bài ⚠ Lỗi' : s.ai ? 'Chấm bài ✓' : job.state === 'running' ? 'Đang chấm bài…' : 'Chờ chấm bài';
    return `<div class="stage-pills"><span class="chip ${gCls}">${gTxt}</span>${retryBadge}</div>`;
  }
  const ocrCls = st === 'ocr_error' ? 'red' : hasOcr ? 'green' : st === 'ocr_running' || job.state === 'running' ? 'blue' : '';
  const ocrTxt = st === 'ocr_error' ? '1. Đọc ảnh ⚠ Lỗi' : hasOcr ? '1. Đọc ảnh ✓' : st === 'ocr_running' || job.state === 'running' ? '1. Đọc ảnh…' : '1. Chờ đọc ảnh';
  const grCls = st === 'grade_error' ? 'red' : s.ai && !s.error ? 'green' : st === 'grade_running' || (hasOcr && job.state === 'running') ? 'blue' : '';
  const grTxt = st === 'grade_error' ? '2. Chấm bài ⚠ Lỗi' : s.ai && !s.error ? '2. Chấm bài ✓' : st === 'grade_running' ? '2. Đang chấm bài…' : hasOcr ? '2. Chờ chấm bài' : '2. Chấm bài';
  return `<div class="stage-pills"><span class="chip ${ocrCls}">${ocrTxt}</span><span class="stage-arrow" aria-hidden="true">→</span><span class="chip ${grCls}">${grTxt}</span>${retryBadge}</div>`;
}

export function collectOcrAnnotations(s) {
  if (!s) return { errorSpans: [], suspectItems: [] };
  const a = assignmentOf(s);
  const draft = state.reviewDrafts?.[s.id];
  const final = s.final;
  const ai = s.ai;
  const reason = String(ai?.reason || '');
  const hasSpecificFlag = (a.rubric || []).some(
    (c) => reasonMentions(reason, c.id) || ai?.criteria?.some((r) => r.criterion_id === c.id && r.score == null),
  );
  const errorSpans = [];
  const suspectItems = [];
  const seenErrorTexts = new Set();

  for (const c of a.rubric || []) {
    const aiRow = ai?.criteria?.find((x) => x.criterion_id === c.id);
    const old =
      draft?.criteria?.find((x) => x.criterion_id === c.id) ||
      final?.criteria?.find((x) => x.criterion_id === c.id) ||
      s.revision_retained?.find((x) => x.criterion_id === c.id) ||
      aiRow;
    const flagged =
      (!final || draft?.fromAi) &&
      (!aiRow || aiRow.score == null || reasonMentions(reason, c.id) || (ai?.needs_review && !hasSpecificFlag));
    const meta = evidenceMeta(s, old, aiRow, c, false, flagged);
    const label = criterionLabel(a, c.id);

    const isForgiven = !flagged && Boolean(buildForgivenSlipNote(a, c, old, aiRow));
    for (const sp of meta.spans || []) {
      if (sp && !seenErrorTexts.has(sp)) {
        seenErrorTexts.add(sp);
        errorSpans.push({
          text: sp,
          reason: isForgiven
            ? `${label}: Nhầm lẫn nhỏ đã được AI xét & đề xuất châm chước`
            : `${label}: Vị trí sai`,
        });
      }
    }
    if (flagged && meta.evidence) {
      const specificReasons = aiRow?.review_reason
        ? [aiRow.review_reason]
        : reason
            .split(' · ')
            .filter((p) => reasonMentions(p, c.id))
            .map((p) => displayReviewReason(a, p));
      const detail = specificReasons.length
        ? `${label} — Cần GV xác minh: ${specificReasons.join(' · ')}`
        : `${label} — Cần giáo viên đối chiếu với ảnh gốc`;
      suspectItems.push({ text: meta.evidence, reason: detail });
    }
  }

  // Single source of truth for OCR low-confidence highlights: inline [? ...] tags only.

  // Also check OCR transcription directly for unquoted arithmetic/unit contradictions & unexplained numbers
  const rawOcr = isStemAssignment(a)
    ? String(s.ocr_snapshot?.transcription || '').replace(/\[ĐÃ GẠCH BỎ:[^\]]*\]/giu, ' ')
    : '';
  if (rawOcr.trim()) {
    for (const e of mathContradictions(rawOcr)) {
      const spanText = extractContradictionSpan(e);
      if (spanText && !seenErrorTexts.has(spanText)) {
        suspectItems.push({
          text: spanText,
          reason: `Nghi ngờ phép tính/đổi đơn vị không khớp: ${e.expression} = ${e.student_result} (tính ra ≈ ${e.computed})`,
        });
      }
    }
    const qText = [a.question || '', ...(a.questions || []).map((q) => q?.text || '')].filter(Boolean).join('\n');
    for (const orphan of findUnexplainedOcrNumbers(rawOcr, qText)) {
      if (orphan.text && !seenErrorTexts.has(orphan.text)) {
        suspectItems.push({
          text: orphan.text,
          reason: orphan.reason,
        });
      }
    }
  }

  return { errorSpans, suspectItems };
}

export function ocrPhotoWorkspaceHTML(s) {
  const urls = s.image_urls?.length ? s.image_urls : s.image_url ? [s.image_url] : [];
  const ocrSnap = s.ocr_snapshot || null;
  if (!urls.length && !ocrSnap) {
    const typedText = [s.answer, ...Object.values(s.steps || {})].filter(Boolean).join('\n').trim();
    if (!typedText) return '';
    return `<section class="ht-typed-work-box"><div class="row"><b>Nội dung bài làm học sinh nhập trực tiếp</b></div><div class="review-text prewrap" style="margin-top:8px">${esc(typedText)}</div></section>`;
  }

  const a = assignmentOf(s);
  const annotations = collectOcrAnnotations(s);
  const ocrTierLabel =
    ocrSnap?.ocr_tier_used === 'strong_escalated'
      ? (ocrSnap?.ocr_fallback_used ? ' · ↑ Leo thang (dùng dự phòng)' : ' · ↑ Leo thang model mạnh')
      : ocrSnap?.ocr_tier_used === 'strong_direct'
        ? ' · Giờ thấp điểm'
        : ocrSnap?.ocr_tier_used === 'lite'
          ? ' · Tầng nhẹ'
          : '';
  const ocrConfLabel =
    typeof ocrSnap?.ocr_confidence === 'number' ? ` · Tin cậy ${Math.round(ocrSnap.ocr_confidence * 100)}%` : '';
  const metaLabel = ocrSnap
    ? `${ocrSnap.edited_by_teacher ? `GV đã chỉnh sửa${ocrConfLabel}` : `Model: ${esc(ocrSnap.ocr_model || 'mặc định')}${ocrTierLabel}${ocrConfLabel}`}${ocrSnap.has_drawing ? ' · Có hình vẽ' : ''}`
    : 'Chưa trích xuất';

  const alignedPages = buildAlignedOcrPages(ocrSnap, Math.max(1, urls.length), a);
  const unclearTagCount = (String(ocrSnap?.transcription || '').match(/\[không rõ\]/giu) || []).length;
  const inlineTagTokens = parseInlineUncertainTokens(ocrSnap?.transcription || '');
  const lowConfTotal = unclearTagCount + inlineTagTokens.length;
  const hasAnnotations =
    annotations.errorSpans.length > 0 || annotations.suspectItems.length > 0 || lowConfTotal > 0;

  let runningSegIdx = 0;
  const renderSegCardHTML = (seg, pageNum) => {
    const segIdx = runningSegIdx++;
    const displayLabel = seg.label || (urls.length > 1 ? `Đoạn trang ${pageNum}` : 'Nội dung bài làm');
    const rowCount = Math.min(14, Math.max(3, String(seg.text || '').split(/\r?\n/).length + 1));
    return `<div class="ht-ocr-segment" data-seg-idx="${segIdx}" data-seg-page="${pageNum}"${seg.y_pct != null ? ` data-y-pct="${seg.y_pct}"` : ''}${seg.label ? ` data-seg-label="${esc(seg.label)}"` : ''}${seg.questionId ? ` data-ocr-question="${esc(seg.questionId)}"` : ''}>
      <div class="ht-ocr-seg-bar">
        <span class="ht-ocr-seg-label">${esc(displayLabel)}</span>
        <div class="ht-ocr-seg-actions">
          <button type="button" class="ht-ocr-inline-edit-btn" data-edit-seg="${segIdx}" title="Sửa trực tiếp nội dung của riêng ô này ngay tại chỗ">✎ Sửa ô này</button>
          ${seg.questionId ? `<button type="button" class="ht-ocr-jump" data-jump-rubric="${esc(seg.questionId)}" title="Cuộn xuống tiêu chí chấm ${esc(questionLabel(seg.questionId))}">Chấm câu này ↓</button>` : ''}
        </div>
      </div>
      <div class="ht-quickpick-bar" hidden></div>
      <div class="ht-ocr-seg-body prewrap" data-dblclick-edit="${segIdx}" title="Nhấp vào đoạn tô cam để chọn nhanh / sửa hoặc nhấp đúp để sửa trực tiếp ô này">${renderAnnotatedOcrHTML(seg.text, annotations, esc)}</div>
      <div class="ht-ocr-seg-editor" hidden>
        <textarea class="ht-ocr-seg-textarea" rows="${rowCount}" maxlength="50000" spellcheck="false" aria-label="Sửa nội dung OCR ${esc(displayLabel)}">${esc(seg.text)}</textarea>
        <div class="row ht-ocr-seg-editor-actions">
          <button type="button" class="btn compact primary ht-seg-save-regrade">Lưu &amp; chấm lại</button>
          <button type="button" class="btn compact ht-seg-save" title="Phím tắt: Ctrl + Enter">Lưu ô này</button>
          <button type="button" class="btn compact ht-seg-cancel" title="Phím tắt: Esc">Hủy</button>
          <span class="small muted">Ctrl+Enter lưu · Esc hủy</span>
        </div>
      </div>
    </div>`;
  };

  const pairRowsHTML = urls.length
    ? alignedPages
        .map((pg, idx) => {
          const url = urls[idx];
          const segsHTML = !ocrSnap?.transcription
            ? idx === 0
              ? '<div class="ht-ocr-empty muted small">Chưa có bản chép OCR (sẽ tự trích xuất khi AI chấm hoặc bấm <b>Đọc lại ảnh &amp; chấm lại</b>).</div>'
              : '<div class="ht-ocr-empty muted small">—</div>'
            : pg.segments.length
              ? pg.segments.map((seg) => renderSegCardHTML(seg, pg.page)).join('')
              : '<div class="ht-ocr-empty muted small">(Nội dung nối tiếp trang trên)</div>';

          return `<div class="ht-ocr-image-pair" data-page="${pg.page}">
            <div class="ht-ocr-page-col">
              ${urls.length > 1 ? `<div class="ht-page-tag">OCR · Trang ${pg.page}</div>` : ''}
              <div class="ht-ocr-segments-track">${segsHTML}</div>
            </div>
            <div class="ht-img-page-col">
              <div class="ht-img-toolbar">
                <span class="ht-page-tag">Ảnh bài làm · Trang ${pg.page}/${urls.length}</span>
                <div class="row" style="gap:4px">
                  <button type="button" class="btn compact ht-img-rot" data-rot="-90" title="Xoay trái 90°">↺</button>
                  <button type="button" class="btn compact ht-img-rot" data-rot="90" title="Xoay phải 90°">↻</button>
                  <button type="button" class="btn compact ht-img-zoom-btn" title="Phóng to / Thu nhỏ ảnh">🔍</button>
                  <a class="btn compact" href="${esc(portalURL(url))}" target="_blank" rel="noopener" title="Mở file ảnh gốc trong tab mới">↗</a>
                </div>
              </div>
              <div class="ht-img-stage">
                <img class="ht-grading-photo" src="${esc(portalURL(url))}" alt="Ảnh bài làm trang ${pg.page}" data-rot-deg="0">
              </div>
            </div>
          </div>`;
        })
        .join('')
    : `<div class="ht-ocr-only-col">${ocrSnap?.transcription ? alignedPages.flatMap((pg) => pg.segments.map((seg) => renderSegCardHTML(seg, pg.page))).join('') : '<div class="ht-ocr-seg-body prewrap">Chưa có bản chép OCR.</div>'}</div>`;

  const editPhotosHTML = urls
    .map(
      (url, i) => `<div class="ht-edit-photo-card">
        <div class="ht-img-toolbar"><span class="ht-page-tag">Trang ${i + 1}/${urls.length}</span><a class="btn compact" href="${esc(portalURL(url))}" target="_blank" rel="noopener">Mở ảnh gốc ↗</a></div>
        <img class="ht-grading-photo" src="${esc(portalURL(url))}" alt="Ảnh bài làm trang ${i + 1}">
      </div>`,
    )
    .join('');

  return `<section class="ht-ocr-photo-workspace" id="ht-ocr-photo-workspace" aria-label="Đối chiếu bản chép OCR và ảnh bài làm gốc">
    <div class="ht-split-toolbar">
      <div class="ht-split-head-left">
        <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
          <strong>Bản chép ảnh viết tay (OCR)</strong>
          <span class="small muted">${metaLabel}</span>
          ${lowConfTotal > 0 ? `<button type="button" class="ht-lowconf-jump-pill" id="ocr-jump-lowconf-btn" title="Cuộn lần lượt qua các chữ/biểu thức OCR có độ tin cậy thấp đang làm nổi trên bài">⚠ ${lowConfTotal} chỗ độ tin cậy thấp · Xem ↓</button>` : ''}
          <button type="button" class="btn compact" id="ocr-edit-btn" title="Mở trình sửa gộp toàn bộ văn bản (hoặc bấm '✎ Sửa ô này' trên từng câu để sửa tại chỗ)">✎ Sửa gộp toàn bài</button>
        </div>
        <div class="ht-ocr-legend-row">
          <span class="ht-ocr-legend err" title="Đoạn có lỗi sai hoặc nhầm số đã ghi nhận ở phần Minh chứng bên dưới">Đỏ: Vị trí sai / nhầm số</span>
          <span class="ht-ocr-legend lowconf" title="Chữ/số/phân số AI nhận diện có độ tin cậy thấp — nhấp trực tiếp vào chữ tô cam để sửa ngay ô đó">Cam đậm: Độ tin cậy OCR thấp (bấm để sửa)</span>
          <span class="ht-ocr-legend sus" title="Tiêu chí cần GV xác minh hoặc phép tính nghi ngờ">Vàng: Cần GV đối chiếu</span>
          <span class="ht-ocr-legend del" title="Phần chữ/số học sinh đã cố ý gạch bỏ">Gạch ngang: HS gạch bỏ</span>
          ${!hasAnnotations && ocrSnap?.transcription ? '<span class="small muted">· Chưa phát hiện đoạn sai/đáng nghi (nhấp đúp hoặc bấm ✎ trên từng ô nếu muốn sửa)</span>' : ''}
        </div>
      </div>
      ${urls.length ? `<div class="ht-split-head-right"><strong>Ảnh bài làm gốc (${urls.length} trang)</strong><span class="small muted">Gióng ngang tương ứng vị trí câu hỏi · Nhấp vào ảnh để phóng to</span></div>` : ''}
    </div>

    <div id="ocr-view-text" class="ht-ocr-aligned-container">
      <div class="ht-ocr-pages-list">${pairRowsHTML}</div>
      ${ocrSnap?.ocr_escalated_reason || ocrSnap?.diagrams ? `<div class="ht-ocr-footer-notes">${ocrSnap?.ocr_escalated_reason ? `<p class="small muted" style="margin:0"><b>Lý do tự leo thang model mạnh:</b> ${esc(ocrSnap.ocr_escalated_reason)}</p>` : ''}${ocrSnap?.diagrams ? `<p class="small muted" style="margin:4px 0 0"><b>Mô tả hình vẽ/đồ thị:</b> ${esc(ocrSnap.diagrams)}</p>` : ''}</div>` : ''}
    </div>

    <div id="ocr-edit-wrap" class="ht-ocr-edit-split" hidden>
      <div class="ht-ocr-edit-left">
        <p class="small muted" style="margin:0 0 8px">Đối chiếu ảnh bên phải để sửa chữ/số AI đọc nhầm. Bấm <b>Lưu &amp; Chấm lại ngay</b> để áp dụng luôn mà không tốn lại lượt đọc ảnh.</p>
        <textarea id="ocr-edit-input" rows="16" maxlength="100000" spellcheck="false">${esc(ocrSnap?.transcription || '')}</textarea>
        <div class="row" style="margin-top:10px;gap:8px">
          <button type="button" class="btn compact primary" id="ocr-save-regrade-btn">Lưu &amp; Chấm lại ngay</button>
          <button type="button" class="btn compact" id="ocr-save-btn">Chỉ lưu bản chép</button>
          <button type="button" class="btn compact" id="ocr-cancel-btn">Hủy</button>
        </div>
      </div>
      ${urls.length ? `<div class="ht-ocr-edit-right">${editPhotosHTML}</div>` : ''}
    </div>
  </section>`;
}

let activeOcrResizeObserver = null;

function syncOcrVerticalAlignment(root) {
  if (!root || typeof window === 'undefined') return;
  const isStacked = window.innerWidth <= 860;
  $$('.ht-ocr-image-pair', root).forEach((pair) => {
    const segs = $$('.ht-ocr-segment', pair);
    if (!segs.length) return;
    segs.forEach((el) => {
      el.style.marginTop = '0px';
    });
    if (isStacked) return;
    const stage = $('.ht-img-stage', pair);
    const img = $('.ht-grading-photo', pair);
    if (!stage || !img) return;
    const stageRect = stage.getBoundingClientRect();
    const imgH = stageRect.height || img.getBoundingClientRect().height;
    if (!imgH || imgH < 80) return;

    segs.forEach((seg, idx) => {
      const rawY = seg.dataset.yPct;
      if (rawY === undefined || rawY === '') return;
      const yPct = Number(rawY);
      if (!Number.isFinite(yPct)) return;
      const targetScreenTop = stageRect.top + (yPct / 100) * imgH;
      const currentScreenTop = seg.getBoundingClientRect().top;
      if (idx === 0 && yPct <= 4) {
        const flushShift = Math.round(stageRect.top - currentScreenTop);
        if (flushShift > 2) seg.style.marginTop = `${flushShift}px`;
      } else {
        const shift = Math.round(targetScreenTop - currentScreenTop);
        if (shift > 4) seg.style.marginTop = `${shift}px`;
      }
    });
  });
}

function bindOcrPhotoWorkspace(workspace) {
  if (!workspace || typeof window === 'undefined') return;
  if (activeOcrResizeObserver) {
    try { activeOcrResizeObserver.disconnect(); } catch {}
    activeOcrResizeObserver = null;
  }
  const scheduleAlign = () => {
    if (!workspace.isConnected) return;
    window.requestAnimationFrame(() => syncOcrVerticalAlignment(workspace));
  };

  $$('.ht-grading-photo', workspace).forEach((img) => {
    if (img.complete) scheduleAlign();
    img.addEventListener('load', scheduleAlign);
    img.addEventListener('click', () => {
      img.closest('.ht-img-stage')?.classList.toggle('is-zoomed');
      scheduleAlign();
    });
  });

  $$('.ht-img-zoom-btn', workspace).forEach((btn) => {
    btn.onclick = () => {
      const stage = $('.ht-img-stage', btn.closest('.ht-img-page-col'));
      if (stage) {
        stage.classList.toggle('is-zoomed');
        scheduleAlign();
      }
    };
  });

  $$('.ht-img-rot', workspace).forEach((btn) => {
    btn.onclick = () => {
      const col = btn.closest('.ht-img-page-col');
      const img = $('.ht-grading-photo', col);
      const stage = $('.ht-img-stage', col);
      if (!img || !stage) return;
      const delta = Number(btn.dataset.rot) || 90;
      const nextDeg = (((Number(img.dataset.rotDeg) || 0) + delta) % 360 + 360) % 360;
      img.dataset.rotDeg = String(nextDeg);
      const quarterTurn = nextDeg === 90 || nextDeg === 270;
      if (quarterTurn && img.naturalWidth && img.naturalHeight) {
        const stageW = stage.clientWidth || img.clientWidth || 400;
        const rotatedH = Math.round(stageW * (img.naturalWidth / img.naturalHeight));
        stage.style.minHeight = `${rotatedH}px`;
        const scale = Math.min(1, stageW / Math.max(1, img.clientHeight || stageW));
        img.style.transform = `rotate(${nextDeg}deg) scale(${scale.toFixed(3)})`;
      } else {
        stage.style.minHeight = '';
        img.style.transform = nextDeg ? `rotate(${nextDeg}deg)` : '';
      }
      scheduleAlign();
    };
  });

  $$('[data-jump-rubric]', workspace).forEach((btn) => {
    btn.onclick = () => {
      const qid = btn.dataset.jumpRubric;
      if (!qid) return;
      const target = document.querySelector(`#review-form [data-question-id="${CSS.escape(qid)}"]`);
      if (!target) return;
      const body = $('.review-question-body', target);
      const toggle = $('.review-toggle', target);
      if (body && body.hidden) {
        body.hidden = false;
        toggle?.setAttribute('aria-expanded', 'true');
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('ht-pulse-focus');
      setTimeout(() => target.classList.remove('ht-pulse-focus'), 1600);
    };
  });

  if (typeof ResizeObserver !== 'undefined') {
    activeOcrResizeObserver = new ResizeObserver(() => scheduleAlign());
    $$('.ht-img-stage', workspace).forEach((st) => activeOcrResizeObserver.observe(st));
  }
  scheduleAlign();
}

let preloadTimer = null;
const preloadedImageUrls = new Set();

function preloadAdjacentSubmissionImages(list, curIdx) {
  if (typeof window === 'undefined' || typeof Image === 'undefined') return;
  clearTimeout(preloadTimer);
  preloadTimer = setTimeout(() => {
    for (const idx of [curIdx + 1, curIdx - 1]) {
      const sub = list[idx];
      if (!sub) continue;
      const urls = sub.image_urls?.length ? sub.image_urls : sub.image_url ? [sub.image_url] : [];
      for (const u of urls.slice(0, 4)) {
        const full = portalURL(u);
        if (preloadedImageUrls.has(full)) continue;
        preloadedImageUrls.add(full);
        const img = new Image();
        img.decoding = 'async';
        img.src = full;
      }
    }
  }, 320);
}

function findNextNeedsReview(list, currentId) {
  if (!Array.isArray(list) || list.length <= 1) return null;
  const curIdx = list.findIndex((s) => s.id === currentId);
  const ordered = curIdx >= 0 ? [...list.slice(curIdx + 1), ...list.slice(0, curIdx)] : list;
  const isUrgent = (s) =>
    s.id !== currentId &&
    !s.final &&
    (s.appeal?.status === 'pending' ||
      Object.values(s.appeals || {}).some((ap) => ap?.status === 'pending') ||
      ['needs_review', 'awaiting_teacher', 'ai_error'].includes(s.status));
  return ordered.find(isUrgent) || ordered.find((s) => s.id !== currentId && !s.final) || null;
}

export function renderReviews() {
  const blind = state.user.role === 'rater';
  if (!blind) {
    if (!state.reviewTab && state.selectedSubmission && !state.reviewAssignment) {
      const sub = state.data.submissions.find((x) => x.id === state.selectedSubmission);
      if (sub?.assignment_id) {
        state.reviewAssignment = sub.assignment_id;
        state.reviewTab = true;
      }
    }
    if (!state.reviewAssignment) {
      renderReviewCatalog();
      return;
    }
    if (!state.reviewTab) {
      renderAssignmentSubmissions();
      return;
    }
    renderShell();
  }
  const inbox = blind ? null : inboxModel();
  const all = blind ? state.data.submissions : (inbox.summary?.work||[]);
  const selected =
    all.find((s) => s.id === state.selectedSubmission) ||
    all.find((s) =>
      ['needs_review', 'ai_error', 'awaiting_teacher', 'queued'].includes(s.status),
    ) ||
    all[0];
  if (selected) state.selectedSubmission = selected.id;
  if (!blind) syncReviewBrowserUrl(false);
  main.innerHTML =
    (blind
      ? pageHeading(
          'Đánh giá độc lập',
          'Chấm từ bài làm và hướng dẫn',
          'Điểm AI, điểm đã duyệt và điểm của người chấm khác được ẩn ở chế độ này.',
        )
      : '') +
    (blind
      ? `<div class="grid review"><section class="panel"><div class="field" style="margin-bottom:14px"><label for="review-filter">Lọc bài</label><input id="review-filter" type="search" placeholder="Tìm mã, học sinh hoặc tên bài"></div><div class="cards scroll-box" id="review-list">${all.map((s) => `<div data-search="${esc((s.id + ' ' + (s.student_alias || s.student_id) + ' ' + titleOf(s)).toLowerCase())}">${submissionCard(s, true)}${blind && (state.rated.has(s.id) || s.own_rating) ? '<span class="chip green">Bạn đã lưu lượt chấm</span>' : ''}</div>`).join('') || empty('Chưa có bài nộp')}</div></section>`
      : `<div class="stack review-full"><section class="panel review-topbar">${inboxHTML(inbox)}</section>`) +
    `<section class="panel">${selected ? `<div class="panel-heading"><div><h2>${blind ? esc(titleOf(selected)) : esc(selected.student_alias || selected.student_id || selected.id)}</h2><p>${blind ? `${esc(selected.student_alias || selected.student_id || selected.id)} · ` : ''}${fmt(selected.created_at)} · Lần ${selected.attempt || 1} · rubric v${assignmentOf(selected).version || 1}${!blind && inbox?.active && selected.revision_kind!=='partial' && (assignmentOf(selected).version||1) < (inbox.active.version||1) ? ` · <span class="chip amber">Đã có đáp án mới (v${inbox.active.version})</span>` : ''}</p></div>${blind ? '' : `<div class="stage-head-right"><button type="button" class="btn compact" id="submission-provenance-btn" title="Xem nhật ký OCR &amp; chấm bài">ⓘ Nhật ký tạo &amp; chấm</button>${statusChip(selected)}${stagePillsHTML(selected)}</div>`}</div><div class="stack">${blind ? `${workContent(selected)}<details class="details"><summary>Đáp án tham khảo</summary><div class="prewrap small">${renderMath(assignmentOf(selected).answer_key || 'Chưa có đáp án tham khảo.')}</div></details>` : ''}${!blind && selected.error ? `<div class="callout warn">${esc(selected.error)}</div>` : ''}${!blind && ['ai_error', 'queued'].includes(selected.status) ? '<button type="button" class="btn" id="teacher-retry">Thử xử lý AI lại</button>' : ''}<div class="divider"></div>${reviewForm(selected, blind)}${!blind?tracePanel():''}<div id="submission-history-slot">${!blind && selected.history?.length ? `<details class="details"><summary>Lịch sử xử lý và chỉnh sửa (${selected.history.length})</summary><div class="timeline">${selected.history.map(h=>historyEntry(h,assignmentOf(selected))).join('')}</div></details>` : ''}</div></div>` : empty('Chưa có bài để chấm')}</section></div>`;
  bindSubmissionLinks();
  if(!blind&&inbox.active){
    const stName=selected?(selected.student_alias||selected.student_id||selected.id):'';
    document.title=`Chấm bài${stName?' · '+stName:''} · ${inbox.active.title}`;
  }
  if(blind)$('#review-filter').oninput = (e) => {
    $$('#review-list [data-search]').forEach(
      (el) => (el.hidden = !el.dataset.search.includes(e.target.value.trim().toLowerCase())),
    );
  };
  if (!blind) {
    $('#back-to-assignment-list')?.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      state.reviewTab = false;
      state.selectedSubmission = null;
      syncReviewBrowserUrl(true);
      renderAssignmentSubmissions();
    });
    $('#submission-provenance-btn')?.addEventListener('click', async () => {
      if (!selected) return;
      try { await ensureSubmissionHistory(selected.id); } catch {}
      openProvenanceModal(
        'Nhật ký OCR & chấm bài',
        `${selected.student_alias || selected.student_id || selected.id} · ${titleOf(selected)}`,
        submissionProvenanceRows(selected, assignmentOf(selected)),
      );
    });
    const switcher = $('#review-switcher');
    if (switcher) switcher.onchange = (e) => { state.selectedSubmission = e.target.value; syncReviewBrowserUrl(false); renderReviews(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    const prevBtn = $('#review-prev');
    const nextBtn = $('#review-next');
    const curIdx = selected ? all.findIndex((s) => s.id === selected.id) : -1;
    if (prevBtn) prevBtn.onclick = () => { if (curIdx > 0) { state.selectedSubmission = all[curIdx - 1].id; syncReviewBrowserUrl(false); renderReviews(); window.scrollTo({ top: 0, behavior: 'smooth' }); } };
    if (nextBtn) nextBtn.onclick = () => { if (curIdx >= 0 && curIdx < all.length - 1) { state.selectedSubmission = all[curIdx + 1].id; syncReviewBrowserUrl(false); renderReviews(); window.scrollTo({ top: 0, behavior: 'smooth' }); } };
    if (selected) {
      preloadAdjacentSubmissionImages(all, curIdx);
      const targetId = selected.id;
      if (!Array.isArray(selected.history) || !selected.history.length) {
        ensureSubmissionHistory(targetId).then((hist) => {
          if (state.selectedSubmission !== targetId || !hist.length) return;
          const slot = $('#submission-history-slot');
          if (slot) {
            slot.innerHTML = `<details class="details"><summary>Lịch sử xử lý và chỉnh sửa (${hist.length})</summary><div class="timeline">${hist.map((h) => historyEntry(h, assignmentOf(selected))).join('')}</div></details>`;
          }
        }).catch(() => {});
      }
    }
    bindAssignmentBatchActions(renderReviews);
  }
  if (selected) {
    const form = $('#review-form');
    const activeStep = normalizeScoreStep(assignmentOf(selected).score_step);
    form.addEventListener('invalid', event=>{
      const card=event.target.closest('.review-question');
      if(card){$('.review-question-body',card).hidden=false;$('.review-toggle',card).setAttribute('aria-expanded','true');}
      notice('review-notice',`Kiểm tra điểm: nhập đủ, trong giới hạn và theo bước ${num(activeStep)} (đối với giáo viên).`,true);
    },true);
    const refreshLiveOcrHighlights = () => {
      if (blind) return;
      const ws = $('#ht-ocr-photo-workspace');
      if (!ws) return;
      const a = assignmentOf(selected);
      const annotations = collectOcrAnnotations(selected);
      const urls = selected.image_urls?.length ? selected.image_urls : selected.image_url ? [selected.image_url] : [];
      const alignedPages = buildAlignedOcrPages(selected.ocr_snapshot, Math.max(1, urls.length), a);
      const flatSegs = alignedPages.flatMap((p) => p.segments);
      const domSegs = $$('.ht-ocr-segment .ht-ocr-seg-body', ws);
      if (domSegs.length === flatSegs.length) {
        domSegs.forEach((el, idx) => {
          el.innerHTML = renderAnnotatedOcrHTML(flatSegs[idx].text, annotations, esc);
        });
      }
    };
    const updateDraft = () => { state.reviewDrafts[selected.id] = readReview(); updateReviewTotal(); refreshLiveOcrHighlights(); };
    const groupRows=group=>group.classList.contains('review-criterion')?[group]:$$('.review-criterion',group);
    const syncCombined=group=>{
      const entries=groupRows(group).map(row=>{
        const meta=JSON.parse(row.dataset.evidenceMeta||'{}');
        const evidence=$('.review-evidence',row).value;
        const feedback=$('.review-feedback',row).value;
        return {...meta,evidence,positions:evidence===meta.evidence?meta.positions:[],spans:evidence===meta.evidence&&feedback===meta.feedback?meta.spans:[]};
      });
      $('.review-evidence-merged',group).innerHTML=combinedEvidenceHTML(entries);
    };
    $$('.review-question',form).forEach(group=>{
      const edit=$('.review-edit-evidence',group), actions=$('.review-evidence-actions',group);
      const editor=$('.review-evidence-editor',group), view=$('.review-evidence-merged',group);
      const fields=groupRows(group).map(row=>$('.review-evidence',row));
      const inputs=$$('.review-evidence-input',editor);
      const close=()=>{edit.hidden=false;actions.hidden=true;editor.hidden=true;view.hidden=false;syncCombined(group);edit.focus();};
      edit.onclick=()=>{inputs.forEach((input,i)=>{input.value=fields[i].value;});edit.hidden=true;actions.hidden=false;editor.hidden=false;view.hidden=true;inputs[0]?.focus();};
      $('.review-save-evidence',group).onclick=()=>{
        if(!commitEvidenceEdits(fields,inputs)){notice('review-notice','Minh chứng mỗi tiêu chí không được vượt quá 2000 ký tự.',true);return;}
        close();updateDraft();
      };
      $('.review-cancel-evidence',group).onclick=close;
    });
    const syncView = wrap => {
      const ta = $('textarea',wrap);
      $('.review-text',wrap).innerHTML = renderReviewFeedback(ta.value) || '<span class="muted">Chưa có nội dung.</span>';
    };
    $$('.review-toggle',form).forEach(btn=>btn.onclick=()=>{
      const body = document.getElementById(btn.getAttribute('aria-controls'));
      body.hidden = !body.hidden; btn.setAttribute('aria-expanded',String(!body.hidden));
    });
    $$('.review-edit-field',form).forEach(wrap=>{
      const ta=$('textarea',wrap), editor=$('.review-editor',wrap), view=$('.review-text',wrap), edit=$('.review-edit',wrap);
      let previous='';
      const close=()=>{editor.hidden=true;view.hidden=false;edit.hidden=false;wrap.classList.remove('is-editing');syncView(wrap);const group=wrap.closest('.review-question');if(group)syncCombined(group);updateDraft();};
      edit.onclick=()=>{previous=ta.value;editor.hidden=false;view.hidden=true;edit.hidden=true;wrap.classList.add('is-editing');ta.focus();};
      $('.review-edit-save',wrap).onclick=close;
      $('.review-edit-cancel',wrap).onclick=()=>{ta.value=previous;close();};
    });
    $$('.review-original',form).forEach(btn=>btn.onclick=()=>{
      const ws=!blind&&btn.dataset.source===selected.id?$('#ht-ocr-photo-workspace'):null;
      if(ws){
        const qCard=btn.closest('.review-question');
        const qid=qCard?.dataset?.questionId||'';
        const segEl=(qid?ws.querySelector(`[data-ocr-question="${CSS.escape(qid)}"]`):null)||ws;
        segEl.scrollIntoView({behavior:'smooth',block:'center'});
        segEl.classList.add('ht-pulse-focus');
        setTimeout(()=>segEl.classList.remove('ht-pulse-focus'),1600);
        return;
      }
      const source=btn.dataset.source===selected.id?selected:state.data.submissions.find(x=>x.id===btn.dataset.source);
      if(!source)return;
      const urls=source.image_urls?.length?source.image_urls:source.image_url?[source.image_url]:[];
      if(!urls.length&&!source.answer&&!Object.values(source.steps||{}).some(Boolean))return;
      const dialog=document.createElement('dialog');dialog.className='review-original-dialog';
      dialog.setAttribute('aria-labelledby','review-original-title');
      dialog.innerHTML=originalDialogHTML(urls);
      if(source.answer||Object.values(source.steps||{}).some(Boolean))$('.review-original-scroll',dialog).insertAdjacentHTML('afterbegin',`<div class="review-text prewrap">${esc([source.answer,...Object.values(source.steps||{})].filter(Boolean).join('\n'))}</div>`);
      document.body.append(dialog);dialog.addEventListener('close',()=>{dialog.remove();if(btn.isConnected)btn.focus();},{once:true});$('.review-close-original',dialog).onclick=()=>dialog.close();dialog.showModal();
    });
  }
  if (!selected) return;
  if(!blind){
    bindTrace(selected.id);
    const isGradingActive=['queued','running'].includes(selected.grading_job?.state);
    const latestAssign=inbox?.active;
    const isOutdatedSub=latestAssign && selected.revision_kind!=='partial' && (assignmentOf(selected).version||1) < (latestAssign.version||1);
    const hasImages=Boolean(selected.image_urls?.length||selected.image_url);
    const ocrSnap=selected.ocr_snapshot||null;
    const regradeLabel=isGradingActive?'AI đang chấm lại…':isOutdatedSub?`Chấm lại bằng đáp án mới (v${latestAssign.version})`:'Chấm lại (dùng bản chép hiện có)';
    const ocrWorkspaceHTML=ocrPhotoWorkspaceHTML(selected);
    $('#review-form .review-summary').insertAdjacentHTML('afterend',`<div class="row" style="flex-wrap:wrap;gap:8px"><button type="button" class="btn${isOutdatedSub?' primary':''}" id="regrade-prompt"${isGradingActive?' disabled':''}>${regradeLabel}</button>${hasImages?`<button type="button" class="btn compact" id="regrade-force-ocr"${isGradingActive?' disabled':''}>Đọc lại ảnh &amp; chấm lại</button>`:''}<button type="button" class="btn" id="edit-learning-profile">Sửa hồ sơ cá nhân hóa</button><button type="button" class="btn compact danger" id="delete-submission-btn"${isGradingActive?' disabled':''}>Xóa bài nộp</button></div><p class="small muted" style="margin:0">${isOutdatedSub?`Bài này đang giữ kết quả chấm theo đáp án v${assignmentOf(selected).version||1}. Bấm Chấm lại để áp dụng đáp án mới v${latestAssign.version}. `:'Chấm lại giữ lịch sử và điểm giáo viên đã duyệt. '}${ocrSnap&&!ocrSnap.has_drawing?'Tái sử dụng bản chép OCR đã lưu (chấm text-only, không tốn token ảnh).':''}</p>${ocrWorkspaceHTML}`);
    bindOcrPhotoWorkspace($('#ht-ocr-photo-workspace'));
    $('#edit-learning-profile').onclick=()=>{state.selectedStudent=selected.student_id;navigate('profiles');};
    $('#delete-submission-btn').onclick=async()=>{
      if(!window.confirm(`Xóa vĩnh viễn bài nộp của ${selected.student_alias||selected.student_id} (Lần ${selected.attempt_no||selected.attempt||1})?\n\nĐiểm, minh chứng và ảnh bài làm của lượt nộp này sẽ bị xóa khỏi hồ sơ học tập.`))return;
      if(state.busy)return;state.busy=true;
      try{
        const deletedId=selected.id;
        await api(`/api/submissions/${encodeURIComponent(deletedId)}/delete`,{});
        delete state.reviewDrafts[deletedId];
        state.selectedSubmission=null;
        await refreshData();
        notifyReviewChanged(deletedId);
        renderReviews();
        toast('Đã xóa bài nộp khỏi hồ sơ.');
      }catch(err){toast(err.message,true);}
      finally{state.busy=false;}
    };
    const waitForGrading=async(subId)=>{
      const deadline=Date.now()+150000;
      let latest=state.data.submissions.find(x=>x.id===subId);
      while(Date.now()<deadline&&latest&&['queued','running'].includes(latest.grading_job?.state)){
        await new Promise(r=>setTimeout(r,1800));
        await refreshData();
        latest=state.data.submissions.find(x=>x.id===subId);
      }
      return latest;
    };
    const runRegrade=async(btn, forceOcr=false)=>{
      const origText=btn?.textContent||regradeLabel;
      if(btn){btn.disabled=true;btn.textContent=forceOcr?'Bước 1/2: Đang đọc lại ảnh…':'AI đang chấm lại…';}
      state.busy=true;
      aiBanner.start(
        forceOcr?'Bước 1/2 · Đang đọc lại ảnh (OCR)…':'Bước 2 · Đang chấm lại bài làm…',
        forceOcr
          ? `Đọc xong bản chép OCR mới cho bài ${selected.student_alias||selected.id}, hệ thống mới chuyển sang Bước 2 (Chấm bài).`
          : `Đang chấm lại bài ${selected.student_alias||selected.id}${ocrSnap&&!ocrSnap.has_drawing?' từ bản chép OCR đã lưu (text-only)':' bằng Gemini'}.`
      );
      try {
        const result=await api(`/api/submissions/${encodeURIComponent(selected.id)}/regrade`,{force_ocr:forceOcr,sync_assignment:true});
        // Trigger worker immediately instead of waiting for background cron/poller
        api('/api/jobs/process',{submission_id:selected.id}).catch(()=>{});
        delete state.reviewDrafts[selected.id];
        await refreshData();
        notifyReviewChanged(selected.id);
        const latest=await waitForGrading(selected.id)||result.submission;
        delete state.reviewDrafts[selected.id];
        invalidateSubmissionHistory(selected.id);
        notifyReviewChanged(selected.id);
        renderReviews();
        if(latest?.error||latest?.grading_job?.state==='retrying'){aiBanner.error('Chấm lại bằng AI gặp lỗi',latest?.error||'Gemini đang bận; hệ thống đã xếp lịch tự thử lại.',()=>runRegrade(null,forceOcr));}
        else if(['queued','running'].includes(latest?.grading_job?.state)){aiBanner.done('AI vẫn đang xử lý nền','Thầy đợi thêm ít giây, kết quả sẽ tự động cập nhật.');}
        else{aiBanner.done('AI đã chấm lại xong!','Bàn chấm hợp nhất đã được cập nhật mới nhất.');}
      }
      catch(error){aiBanner.error('Không thể gửi yêu cầu chấm lại',error.message,()=>runRegrade(btn,forceOcr));if(btn){btn.disabled=false;btn.textContent=origText;}}
      finally{state.busy=false;}
    };
    $('#regrade-prompt').onclick=event=>runRegrade(event.target,false);
    $('#regrade-force-ocr')?.addEventListener('click',event=>runRegrade(event.target,true));
    const composeSegmentsPayload = (ws) => {
      const segEls = $$('.ht-ocr-segment', ws);
      const totalPages = Math.max(1, (selected.image_urls?.length || (selected.image_url ? 1 : 1)));
      const updatedSegments = segEls
        .map((el) => {
          const ta = $('.ht-ocr-seg-textarea', el);
          const txt = String(ta ? ta.value : '').trim();
          if (!txt) return null;
          const page = Math.max(1, Number(el.dataset.segPage) || 1);
          const rawY = el.dataset.yPct;
          const y_pct = rawY !== undefined && rawY !== '' && Number.isFinite(Number(rawY)) ? Number(rawY) : null;
          const label = el.dataset.segLabel || '';
          return { page, y_pct, label, text: txt };
        })
        .filter(Boolean);
      let transcription = '';
      if (totalPages > 1) {
        const byPage = new Map();
        for (const seg of updatedSegments) {
          if (!byPage.has(seg.page)) byPage.set(seg.page, []);
          byPage.get(seg.page).push(seg.text);
        }
        transcription = [...byPage.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([p, texts]) => {
            const joined = texts.join('\n');
            return /^\s*\[?\s*(?:Trang|Page)\s*\d+/iu.test(joined) ? joined : `Trang ${p}:\n${joined}`;
          })
          .join('\n');
      } else {
        transcription = updatedSegments.map((s) => s.text).join('\n');
      }
      return { transcription, segments: updatedSegments };
    };

    const saveOcrPayload = async (payload, andRegrade = false, disableBtns = []) => {
      disableBtns.forEach((b) => { if (b) b.disabled = true; });
      try {
        await api(`/api/submissions/${encodeURIComponent(selected.id)}/ocr`, payload);
        invalidateSubmissionHistory(selected.id);
        await refreshData();
        notifyReviewChanged(selected.id);
        if (andRegrade) {
          renderReviews();
          await runRegrade($('#regrade-prompt'), false);
        } else {
          renderReviews();
          toast('Đã lưu chỉnh sửa OCR tại ô. Bấm Chấm lại nếu muốn AI tính lại điểm theo nội dung mới.');
        }
      } catch (err) {
        toast(err.message, true);
        disableBtns.forEach((b) => { if (b) b.disabled = false; });
      }
    };

    const wsEl = $('#ht-ocr-photo-workspace');
    if (wsEl) {
      let lowConfCursor = 0;
      $('#ocr-jump-lowconf-btn')?.addEventListener('click', () => {
        const targets = $$('.ht-ocr-lowconf-span, .ht-unclear-tag', wsEl);
        if (!targets.length) return;
        const target = targets[lowConfCursor % targets.length];
        lowConfCursor = (lowConfCursor + 1) % targets.length;
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const card = target.closest('.ht-ocr-segment');
        card?.classList.add('ht-pulse-focus');
        setTimeout(() => card?.classList.remove('ht-pulse-focus'), 1600);
      });

      const openInlineSegEditor = (card, snippet = '') => {
        if (!card) return;
        const body = $('.ht-ocr-seg-body', card);
        const editor = $('.ht-ocr-seg-editor', card);
        const ta = $('.ht-ocr-seg-textarea', card);
        if (!body || !editor || !ta) return;
        if (!editor.hidden) {
          ta.focus();
          return;
        }
        ta.dataset.origValue = ta.value;
        body.hidden = true;
        editor.hidden = false;
        card.classList.add('is-inline-editing');
        ta.focus();
        if (snippet) {
          const idx = ta.value.indexOf(snippet);
          if (idx >= 0) ta.setSelectionRange(idx, idx + snippet.length);
        }
        syncOcrVerticalAlignment(wsEl);
      };

      const closeInlineSegEditor = (card, revert = true) => {
        if (!card) return;
        const body = $('.ht-ocr-seg-body', card);
        const editor = $('.ht-ocr-seg-editor', card);
        const ta = $('.ht-ocr-seg-textarea', card);
        if (!body || !editor || !ta) return;
        if (revert && ta.dataset.origValue !== undefined) ta.value = ta.dataset.origValue;
        editor.hidden = true;
        body.hidden = false;
        card.classList.remove('is-inline-editing');
        syncOcrVerticalAlignment(wsEl);
      };

      const openQuickPickForTag = (card, hitEl) => {
        const bar = $('.ht-quickpick-bar', card);
        const ta = $('.ht-ocr-seg-textarea', card);
        const rawTag = hitEl.dataset.rawTag || '';
        const optA = hitEl.dataset.optA || '';
        const optB = hitEl.dataset.optB || '';
        if (!bar || !ta || !rawTag || !optB) {
          openInlineSegEditor(card, hitEl.dataset.editSnippet || rawTag);
          return;
        }
        bar.hidden = false;
        bar.innerHTML = `<div class="ht-quickpick-inner">
          <span class="small"><b>⚠ Chọn nhanh nét chữ đúng trên ảnh:</b></span>
          <button type="button" class="btn compact" data-qp="keep-a" title="Xác nhận nét chữ trên ảnh là phương án 1">✓ Giữ: ${renderMath(optA)}</button>
          <button type="button" class="btn compact primary" data-qp="pick-b-regrade" title="Đổi sang phương án 2 và chấm lại luôn (text-only)">✓ Đổi sang: ${renderMath(optB)} &amp; chấm lại</button>
          <button type="button" class="btn compact" data-qp="pick-b-only">Chỉ lưu: ${renderMath(optB)}</button>
          <button type="button" class="btn compact" data-qp="manual">✎ Gõ sửa khác</button>
          <button type="button" class="btn compact" data-qp="close" aria-label="Đóng">✕</button>
        </div>`;
        syncOcrVerticalAlignment(wsEl);
        const applyChoice = (chosen, andRegrade) => {
          const allBtns = $$('button', bar);
          if (ta.value.includes(rawTag)) {
            ta.value = ta.value.replace(rawTag, chosen);
          }
          bar.hidden = true;
          saveOcrPayload(composeSegmentsPayload(wsEl), andRegrade, allBtns);
        };
        $('[data-qp="keep-a"]', bar)?.addEventListener('click', () => applyChoice(optA, false));
        $('[data-qp="pick-b-regrade"]', bar)?.addEventListener('click', () => applyChoice(optB, true));
        $('[data-qp="pick-b-only"]', bar)?.addEventListener('click', () => applyChoice(optB, false));
        $('[data-qp="manual"]', bar)?.addEventListener('click', () => {
          bar.hidden = true;
          openInlineSegEditor(card, rawTag);
        });
        $('[data-qp="close"]', bar)?.addEventListener('click', () => {
          bar.hidden = true;
          syncOcrVerticalAlignment(wsEl);
        });
      };

      $$('.ht-ocr-segment', wsEl).forEach((card) => {
        $('.ht-ocr-inline-edit-btn', card)?.addEventListener('click', () => openInlineSegEditor(card));
        $('.ht-ocr-seg-body', card)?.addEventListener('dblclick', () => openInlineSegEditor(card));
        $('.ht-ocr-seg-body', card)?.addEventListener('click', (ev) => {
          const hit = ev.target.closest('[data-edit-snippet]');
          if (hit) {
            ev.preventDefault();
            if (hit.dataset.optB && hit.dataset.rawTag) {
              openQuickPickForTag(card, hit);
            } else {
              openInlineSegEditor(card, hit.dataset.editSnippet || '');
            }
          }
        });
        const saveBtn = $('.ht-seg-save', card);
        const saveRegradeBtn = $('.ht-seg-save-regrade', card);
        const cancelBtn = $('.ht-seg-cancel', card);
        const ta = $('.ht-ocr-seg-textarea', card);
        saveBtn?.addEventListener('click', () => saveOcrPayload(composeSegmentsPayload(wsEl), false, [saveBtn, saveRegradeBtn]));
        saveRegradeBtn?.addEventListener('click', () => saveOcrPayload(composeSegmentsPayload(wsEl), true, [saveBtn, saveRegradeBtn]));
        cancelBtn?.addEventListener('click', () => closeInlineSegEditor(card, true));
        ta?.addEventListener('keydown', (ev) => {
          if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
            ev.preventDefault();
            saveOcrPayload(composeSegmentsPayload(wsEl), false, [saveBtn, saveRegradeBtn]);
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            closeInlineSegEditor(card, true);
          }
        });
      });
    }

    $('#ocr-edit-btn')?.addEventListener('click',()=>{
      $('#ocr-edit-wrap').hidden=false;
      $('#ocr-view-text').hidden=true;
      $('#ocr-edit-btn').hidden=true;
      $('#ocr-edit-input')?.focus();
    });
    $('#ocr-cancel-btn')?.addEventListener('click',()=>{
      $('#ocr-edit-wrap').hidden=true;
      $('#ocr-view-text').hidden=false;
      $('#ocr-edit-btn').hidden=false;
      syncOcrVerticalAlignment($('#ht-ocr-photo-workspace'));
    });
    $('#ocr-save-btn')?.addEventListener('click', () =>
      saveOcrPayload({ transcription: $('#ocr-edit-input').value }, false, [$('#ocr-save-btn'), $('#ocr-save-regrade-btn')]),
    );
    $('#ocr-save-regrade-btn')?.addEventListener('click', () =>
      saveOcrPayload({ transcription: $('#ocr-edit-input').value }, true, [$('#ocr-save-btn'), $('#ocr-save-regrade-btn')]),
    );
  }
  state.lastActivity = Date.now();
  updateReviewTotal();
  $('#review-form').addEventListener('input', (event) => {
    if(event.target.classList.contains('review-evidence-input'))return;
    state.reviewDrafts[selected.id] = readReview();
    updateReviewTotal();
  });
  $('#fill-ai-review')?.addEventListener('click', () => {
    if (!window.confirm('Thay bản nháp hiện tại bằng kết quả AI? Điểm đã xác nhận chưa bị thay đổi cho đến khi lưu.')) return;
    const criteria = (assignmentOf(selected).rubric || []).map(r => {
      const c = selected.ai.criteria?.find(x=>x.criterion_id===r.id);
      return {criterion_id:r.id,score:c?.score??null,evidence:c?.evidence||'',feedback:c?.feedback||'',...(c?.inherited?{inherited:true,source_submission_id:c.source_submission_id}:{})};
    });
    state.reviewDrafts[selected.id] = {criteria,fromAi:true,feedback:selected.ai.feedback||'',reason:$('#review-reason')?.value||''};
    renderReviews();
    notice('review-notice','Đã điền bản nháp. Kiểm tra từng tiêu chí trước khi xác nhận.');
  });
  if (state.focusAppealQuestion) {
    const fq = state.focusAppealQuestion;
    state.focusAppealQuestion = '';
    const qEl = document.querySelector(`#review-form [data-question-id="${CSS.escape(fq)}"]`) ||
      [...$$('#review-form .review-question')].find((el) => (el.textContent || '').includes('Câu ' + fq));
    if (qEl) {
      if (qEl.tagName === 'DETAILS') qEl.open = true;
      const toggleBtn = $('.review-toggle', qEl);
      if (toggleBtn && toggleBtn.getAttribute('aria-expanded') === 'false') toggleBtn.click();
      qEl.style.outline = '2px solid #DC2626';
      qEl.style.outlineOffset = '2px';
      setTimeout(() => qEl.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
    }
  }
  const nextPending = !blind ? findNextNeedsReview(all, selected.id) : null;
  if (nextPending) {
    const primarySubmit = $('#review-form > button.btn.primary');
    if (primarySubmit) {
      const nextLabel = nextPending.student_alias || nextPending.student_id || 'tiếp theo';
      const wrap = document.createElement('div');
      wrap.className = 'row';
      wrap.style.gap = '10px';
      wrap.style.flexWrap = 'wrap';
      primarySubmit.before(wrap);
      wrap.append(primarySubmit);
      wrap.insertAdjacentHTML(
        'beforeend',
        `<button type="submit" class="btn soft" id="submit-and-next-btn" data-advance-next="${esc(nextPending.id)}" title="Phím tắt: Ctrl + Enter · Chuyển sang bài ${esc(nextLabel)}">Xác nhận &amp; sang bài tiếp (${esc(nextLabel)}) →</button>`,
      );
    }
  }
  $('#review-form').addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      const advBtn = $('#submit-and-next-btn');
      const primBtn = $('#review-form button.btn.primary');
      const targetBtn = advBtn || primBtn;
      if (targetBtn && !targetBtn.disabled) {
        if (typeof $('#review-form').requestSubmit === 'function') {
          $('#review-form').requestSubmit(targetBtn);
        } else {
          targetBtn.click();
        }
      }
    }
  });
  $('#review-form').onsubmit = async (e) => {
    e.preventDefault();
    const advanceToId = e.submitter?.dataset?.advanceNext || '';
    const openEditor=$('#review-form .review-evidence-editor:not([hidden])');
    if(openEditor){
      const group=openEditor.closest('.review-question');
      $('.review-question-body',group).hidden=false;
      $('.review-toggle',group).setAttribute('aria-expanded','true');
      openEditor.scrollIntoView({block:'center'});
      $('.review-evidence-input',openEditor)?.focus();
      notice('review-notice','Hãy Áp dụng hoặc Hủy phần minh chứng đang sửa trước khi xác nhận.',true);
      return;
    }
    const payload = readReview();
    if (payload.criteria.some((c) => c.score === null || !Number.isFinite(c.score))) {
      notice('review-notice', 'Nhập điểm cho đầy đủ các tiêu chí.', true);
      return;
    }
    const activeStep = normalizeScoreStep(assignmentOf(selected).score_step);
    if (!blind && payload.criteria.some(c=>!validScoreStep(c.score,activeStep))) { notice('review-notice',`Điểm phải theo bước ${num(activeStep)}.`,true); return; }
    if (!payload.feedback.trim()) { notice('review-notice','Nhập phản hồi chung trước khi xác nhận.',true); return; }
    if (e.submitter) e.submitter.disabled = true;
    state.busy = true;
    try {
      const savedId = selected.id;
      await api(
        `/api/submissions/${encodeURIComponent(savedId)}/${blind ? 'blind-score' : 'review'}`,
        { ...payload, active_seconds: state.reviewSeconds[savedId] || 0 },
      );
      delete state.reviewDrafts[savedId];
      state.reviewSeconds[savedId] = 0;
      state.rated.add(savedId);
      invalidateSubmissionHistory(savedId);
      await refreshData();
      if (!blind) notifyReviewChanged(savedId);
      if (advanceToId && state.data.submissions.some((x) => x.id === advanceToId)) {
        state.selectedSubmission = advanceToId;
        syncReviewBrowserUrl(false);
        renderReviews();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        toast('Đã lưu điểm và chuyển sang bài tiếp theo.');
      } else {
        renderReviews();
        notice(
          'review-notice',
          blind ? 'Đã lưu lượt chấm độc lập.' : 'Đã lưu kết quả cùng lịch sử xác nhận.',
        );
      }
    } catch (err) {
      notice('review-notice', err.message, true);
      if (e.submitter) e.submitter.disabled = false;
    } finally {
      state.busy = false;
    }
  };
  const runTeacherRetry = async (btn) => {
    if (btn) btn.disabled = true;
    state.busy = true;
    aiBanner.start('AI đang chấm bài làm…', `Đang xử lý lại bài ${selected.student_alias || selected.id} bằng Gemini.`);
    try {
      const res = await api(`/api/submissions/${encodeURIComponent(selected.id)}/grade`, {});
      await api('/api/jobs/process', { submission_id: selected.id }).catch(() => {});
      await refreshData();
      const deadline = Date.now() + 150000;
      let latest = state.data.submissions.find((x) => x.id === selected.id) || res.submission;
      while (Date.now() < deadline && latest && ['queued', 'running'].includes(latest.grading_job?.state)) {
        await new Promise((r) => setTimeout(r, 1800));
        await refreshData();
        latest = state.data.submissions.find((x) => x.id === selected.id) || latest;
      }
      invalidateSubmissionHistory(selected.id);
      notifyReviewChanged(selected.id);
      renderReviews();
      if (latest?.error || latest?.grading_job?.state === 'retrying') {
        aiBanner.error('Chấm bài bằng AI gặp lỗi', latest?.error || 'Gemini đang bận; hệ thống đã xếp lịch tự thử lại.', () => runTeacherRetry(null));
      } else if (['queued', 'running'].includes(latest?.grading_job?.state)) {
        aiBanner.done('AI vẫn đang xử lý nền', 'Kết quả sẽ tự động cập nhật ngay khi AI hoàn tất.');
      } else {
        aiBanner.done('AI đã chấm bài xong!', 'Kết quả chấm đã được cập nhật mới nhất.');
      }
    } catch (err) {
      aiBanner.error('Không thể chấm bài bằng AI', err.message, () => runTeacherRetry(btn));
      if (btn) btn.disabled = false;
    } finally {
      state.busy = false;
    }
  };
  $('#teacher-retry')?.addEventListener('click', (e) => runTeacherRetry(e.target));
}
