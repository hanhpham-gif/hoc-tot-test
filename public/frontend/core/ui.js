import { renderMath } from './math-render.js';
import { parseInlineUncertainTokens } from './review-math.js';
import { criterionLabel, displayReviewReason } from './review-model.js';
import { portalURL } from './portal.js';
// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import { state, statusNames } from './state.js';
import { $, $$, esc, fmt, num } from './dom.js';
import { navigate } from './runtime.js';

export const skillName = (id) =>
  state.data.skills.find((x) => x.id === id)?.name || id || 'Chưa gắn kỹ năng';

export const assignmentOf = (submission) =>
  submission.assignment_snapshot ||
  state.data.assignments.find((a) => a.id === submission.assignment_id) || {
    rubric: [],
    max_score: 10,
  };

export const titleOf = (submission) =>
  submission.assignment_title || assignmentOf(submission).title || submission.assignment_id;

export const effectiveGrade = (submission) => submission.final || submission.ai;

export const statusChip = (submission) =>
  `<span class="chip ${submission.status === 'finalized' ? 'green' : submission.status === 'feedback_ready' ? 'blue' : ['ai_error', 'needs_review'].includes(submission.status) ? 'amber' : ''}">${esc(statusNames[submission.status] || submission.status)}</span>`;

export const empty = (title, detail = '') =>
  `<div class="empty"><strong>${esc(title)}</strong>${esc(detail)}</div>`;

export const pageHeading = (eyebrow, title, description, action = '') =>
  `<div class="page-heading"><div><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${action}</div>`;

export function toast(message, error = false) {
  const el = $('#toast');
  el.textContent = message;
  el.className = 'toast' + (error ? ' error' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 6000);
}

export function notice(id, message, error = false) {
  const el = document.getElementById(id);
  if (el) {
    el.textContent = message;
    el.className = 'notice ' + (error ? 'error' : 'success');
  }
}

export function field(id, label, value = '', options = {}) {
  const { type = 'text', placeholder = '', required = false, maxlength, help = '' } = options;
  return `<div class="field"><label for="${id}">${esc(label)}</label><input id="${id}" name="${id}" type="${type}" value="${esc(value)}" ${placeholder ? `placeholder="${esc(placeholder)}"` : ''} ${required ? 'required' : ''} ${maxlength ? `maxlength="${maxlength}"` : ''}>${help ? `<p class="field-hint">${esc(help)}</p>` : ''}</div>`;
}

export function textarea(id, label, value = '', options = {}) {
  return `<div class="field"><label for="${id}">${esc(label)}</label><textarea id="${id}" name="${id}" ${options.required ? 'required' : ''} maxlength="${options.maxlength || 12000}" placeholder="${esc(options.placeholder || '')}">${esc(value)}</textarea>${options.help ? `<p class="field-hint">${esc(options.help)}</p>` : ''}</div>`;
}

export function options(items, selected) {
  return items
    .map(
      ([id, label]) =>
        `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(label)}</option>`,
    )
    .join('');
}

export function collectForm(form) {
  const result = {};
  if (!form) return result;
  $$('input[id],textarea[id],select[id]', form).forEach((el) => {
    if (['password', 'file'].includes(el.type)) return;
    result[el.id] = el.type === 'checkbox' ? el.checked : el.value;
  });
  return result;
}

export function restoreForm(form, data) {
  if (!form || !data) return;
  for (const [id, value] of Object.entries(data)) {
    const el = document.getElementById(id);
    if (!el || !form.contains(el)) continue;
    if (el.type === 'checkbox') el.checked = Boolean(value);
    else el.value = value;
  }
}

export function keepForm(form, key) {
  restoreForm(form, state.formDrafts[key]);
  form?.addEventListener('input', () => {
    state.formDrafts[key] = collectForm(form);
  });
  form?.addEventListener('change', () => {
    state.formDrafts[key] = collectForm(form);
  });
}

export function bindOpen() {
  $$('[data-open]').forEach((b) => (b.onclick = () => navigate(b.dataset.open)));
}

export function bindProfileLinks() {
  $$('[data-profile]').forEach(
    (b) =>
      (b.onclick = () => {
        state.selectedStudent = b.dataset.profile;
        navigate('profiles');
      }),
  );
}

export function bindSubmissionLinks() {
  $$('[data-submission]').forEach(
    (b) =>
      (b.onclick = () => {
        state.selectedSubmission = b.dataset.submission;
        window.__htMarkSubRead?.(b.dataset.submission);
        if(state.user.role==='teacher'){
          state.reviewTab=true;
          state.reviewAssignment=state.data.submissions.find(s=>s.id===state.selectedSubmission)?.assignment_id||state.reviewAssignment;
          state.reviewFilters={query:'',className:'',group:'',studentId:''};
          state.inboxLastSubmission=null;
        }
        if (state.user.role === 'student') state.subViewOpen = true;
        navigate(state.user.role === 'student' ? 'submissions' : 'reviews');
      }),
  );
}

export function submissionCard(s, clickable = false) {
  return `<div class="card ${state.selectedSubmission === s.id ? 'selected' : ''}">${clickable ? `<button class="card-button" data-submission="${esc(s.id)}">` : ''}<div class="row"><span class="card-title">${esc(state.user.role === 'student' ? titleOf(s) : s.student_alias || s.student_id || 'Bài đã ẩn danh')}</span><span class="space"></span>${statusChip(s)}</div><div class="card-meta">${state.user.role === 'student' ? '' : esc(titleOf(s)) + ' · '}${fmt(s.created_at)} · Lần ${s.attempt_no || 1}${s.submission_origin === 'teacher_photo' ? ' · GV nộp ảnh' : s.assisted ? ' · Có hỗ trợ' : ''}</div>${clickable ? '</button>' : ''}</div>`;
}

export function showCode(alias, code, id) {
  const el = document.getElementById(id);
  el.innerHTML = `<div class="divider"></div><div class="callout"><b>Mã của ${esc(alias)}</b><p class="small">Mã này chỉ hiện một lần. Lưu trước khi rời trang.</p><div class="code-box" tabindex="0">${esc(code)}</div><button type="button" class="btn compact" id="copy-access-code" style="margin-top:10px">Sao chép mã</button></div>`;
  $('#copy-access-code').onclick = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast('Đã sao chép mã truy cập.');
    } catch {
      toast('Hãy bôi đen mã và sao chép bằng bàn phím.', true);
    }
  };
}

export function materialLinks(files=[]) {
  return files.length?`<div class="material-links">${files.map(f=>`<a class="btn compact" href="${esc(portalURL('/api/materials/'+encodeURIComponent(f.id)))}" target="_blank" rel="noopener">↓ ${esc(f.name)}</a>`).join('')}</div>`:'';
}

export function workContent(s) {
  const steps = s.steps || {};
  return `${s.parent_id?`<div class="callout">Lần nộp bổ sung · ${esc((s.revised_question_ids||[]).map(q=>q==='ALL'?'Cả đề':'Câu '+q).join(', '))}. <button class="mini-action" type="button" data-submission="${esc(s.parent_id)}">Xem bài trước và ảnh đã lưu</button></div>`:''}<div class="work-question">${esc(assignmentOf(s).question || '')}</div>${materialLinks(assignmentOf(s).question_files)}<div><h3 style="margin-top:16px">Lời giải đã nộp</h3><div class="work-evidence">${esc(s.answer || 'Bài làm trong ảnh đính kèm.')}</div></div>${(s.image_urls?.length?s.image_urls:s.image_url?[s.image_url]:[]).map((url,index)=>`<div class="image-wrap"><b>Trang ${index+1}</b><a href="${esc(portalURL(url))}" target="_blank" rel="noopener"><img class="preview" src="${esc(portalURL(url))}" alt="Ảnh bài làm trang ${index+1}" loading="lazy"></a></div>`).join('')}${
    Object.values(steps).some(Boolean)
      ? `<details class="details" open><summary>Các bước học sinh đã ghi lại</summary><div class="stack">${[
          ['understanding', 'Hiểu đề'],
          ['plan', 'Chọn cách giải'],
          ['reasoning', 'Thực hiện'],
          ['check', 'Tự kiểm tra'],
        ]
          .filter(([k]) => steps[k])
          .map(
            ([k, label]) =>
              `<div><b class="small">${label}</b><div class="prewrap small">${esc(steps[k])}</div></div>`,
          )
          .join('')}</div></details>`
      : ''
  }`;
}

export function gradeContent(s, grade, source) {
  if (!grade)
    return '<div class="callout">Chưa có phản hồi được công bố. Bài và ảnh của em đã được lưu.</div>';
  const a = assignmentOf(s);
  const pubQs = Array.isArray(a.questions_public) && a.questions_public.length
    ? a.questions_public
    : Array.isArray(a.questions) && a.questions.length
      ? a.questions
      : [{ id: 'ALL', text: a.question || '', points: a.max_score }];
  const critList = grade.criteria || [];
  const rubricById = new Map((a.rubric || []).map((r) => [r.id, r]));
  const appealsMap = { ...(s.appeals || {}) };
  if (s.appeal && !Object.keys(appealsMap).length) {
    for (const q of (s.appeal.question_ids?.length ? s.appeal.question_ids : ['ALL'])) {
      appealsMap[q] = { ...s.appeal, question_id: q };
    }
  }
  const hasAnyPendingAppeal = Object.values(appealsMap).some((ap) => ap?.status === 'pending');
  const appealBanner = '';
  const isStudentView = state.user?.role === 'student';
  const byQ = new Map();
  for (const q of pubQs) byQ.set(q.id, []);
  for (const c of critList) {
    const r = rubricById.get(c.criterion_id);
    const qid = r?.question_id || 'ALL';
    if (!byQ.has(qid)) byQ.set(qid, []);
    byQ.get(qid).push({ c, r });
  }
  const qCards = [...byQ.entries()].map(([qid, items]) => {
    const qMeta = pubQs.find((x) => x.id === qid) || { id: qid, text: '' };
    const qMax = items.reduce((sum, x) => sum + (Number(x.r?.max_points) || 0), 0) || Number(qMeta.points || 0);
    const allScored = items.length > 0 && items.every((x) => x.c.score != null);
    const qScore = items.reduce((sum, x) => sum + (Number(x.c.score) || 0), 0);
    const qTitle = qid === 'ALL' ? 'Bài làm' : `Câu ${qid}`;
    const qAp = appealsMap[qid] || null;
    const evLines = [];
    const seenEv = new Set();
    for (const { c } of items) {
      for (const line of String(c.evidence || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
        const k = line.toLocaleLowerCase('vi');
        if (!seenEv.has(k)) { seenEv.add(k); evLines.push(line); }
      }
    }
    const appealAction = !isStudentView
      ? ''
      : qAp?.status === 'pending'
        ? `<div class="row" style="gap:6px;align-items:center"><span class="chip amber">Đang chờ phúc khảo</span><button type="button" class="mini-action" style="color:#B91C1C" data-withdraw-appeal="${esc(qid)}" data-appeal-sub="${esc(s.id)}">Thu hồi</button></div>`
        : `<button type="button" class="btn-appeal" data-appeal-question="${esc(qid)}" data-appeal-sub="${esc(s.id)}">Gửi y/c phúc khảo</button>`;
    const qApNote = qAp?.status === 'pending'
      ? `<div class="callout warn small" style="margin:0"><b>Đã gửi phúc khảo ${esc(qTitle)}</b> · ${esc(qAp.reason_type || '')}: <span class="prewrap">${esc(qAp.message || '')}</span></div>`
      : qAp?.status === 'resolved'
        ? `<div class="callout small" style="margin:0"><b>Giáo viên đã xem phúc khảo ${esc(qTitle)}</b>${qAp.teacher_reply ? `: <span class="prewrap">${esc(qAp.teacher_reply)}</span>` : ''}</div>`
        : '';
    return `<details class="student-feedback-q" open>
      <summary class="sfq-head">
        <div class="row" style="gap:8px;align-items:center">
          <strong>${esc(qTitle)}</strong>
          <span class="small muted">${allScored ? 'Đã chấm' : 'Đang chờ duyệt'}</span>
        </div>
        <strong class="sfq-score">Điểm: ${allScored ? num(qScore) : '—'} / ${num(qMax)}</strong>
      </summary>
      <div class="sfq-body stack tight">
        ${qMeta.text ? `<div class="sfq-prompt prewrap">${renderMath(qMeta.text)}</div>` : ''}
        <div class="row" style="gap:8px;align-items:center">
          <strong class="small">Minh chứng bài làm</strong>
          <button type="button" class="btn compact" data-view-original="${esc(s.id)}">Xem nội dung gốc</button>
        </div>
        <div class="sfq-evidence prewrap">${evLines.length ? renderMath(evLines.join('\n')) : '<span class="muted small">Chưa trích xuất minh chứng văn bản cho câu này — nhấn "Xem nội dung gốc" để xem bài/ảnh em đã nộp.</span>'}</div>
        <div class="row" style="justify-content:space-between;align-items:center;gap:8px;margin-top:4px">
          <strong class="small">Nhận xét (AI đề xuất / GV chỉnh sửa)</strong>
          ${appealAction}
        </div>
        ${qApNote}
        <div class="sfq-criteria-list">${items.map(({ c, r }, idx) => {
          const itemLabel = items.length > 1
            ? `${qTitle} (${String.fromCharCode(97 + (idx % 26))}):`
            : `${qTitle}:`;
          return `<div class="sfq-criteria-row">
          <div class="sfq-criteria-head">
            <strong class="sfq-crit-label">${esc(itemLabel)}</strong>
            <span class="sfq-crit-score"><b class="sfq-score-num">${c.score == null ? '—' : num(c.score)}</b> <span class="sfq-score-max">/ ${num(r?.max_points)} điểm</span></span>
          </div>
          <div class="sfq-criteria-text">
            <div class="prewrap">${c.feedback ? renderMath(c.feedback) : `<span class="muted">${esc(skillName(r?.skill_id) || 'Tiêu chí đánh giá')}</span>`}</div>
            ${c.inherited ? `<p class="small muted" style="margin:4px 0 0">Giữ kết quả từ lần trước · ${c.source === 'teacher' ? 'Giáo viên' : 'AI tạm thời'}. <button class="mini-action" data-submission="${esc(c.source_submission_id)}">Xem minh chứng gốc</button></p>` : ''}
          </div>
        </div>`;
        }).join('')}</div>
      </div>
    </details>`;
  }).join('');
  const isSelfReliant = grade.score != null && Number(a.max_score) > 0 && (grade.score / Number(a.max_score)) >= 0.65 && !s.assisted && !(s.hint_count > 0) && !s.parent_id;
  const selfBadge = isSelfReliant
    ? '<span class="chip green">⭐ Tự lực</span>'
    : (s.hint_count > 0 ? `<span class="chip">Có dùng gợi ý (${s.hint_count} mức)</span>` : '');
  return `<div class="row"><div class="score">${grade.score == null ? 'Chưa có điểm' : num(grade.score)}${grade.score == null ? '' : ` <small>/ ${num(a.max_score)}</small>`}</div><span class="space"></span>${selfBadge}<span class="chip ${source === 'teacher' ? 'green' : 'amber'}">${source === 'teacher' ? 'Giáo viên xác nhận' : 'Phản hồi AI tạm thời'}</span></div><p class="prewrap">${renderMath(grade.feedback || '')}</p>${appealBanner}${grade.needs_review && !hasAnyPendingAppeal ? `<div class="callout warn">${esc(displayReviewReason(a, grade.reason || 'Cần giáo viên xem thêm minh chứng.'))}</div>` : ''}<div class="stack">${qCards}</div>`;
}

export async function download(path, filename) {
  const response = await fetch(portalURL(path), { credentials: 'same-origin' });
  if (!response.ok) {
    let d = {};
    try {
      d = await response.json();
    } catch {}
    throw Error(d.error || 'Chưa tải được tệp.');
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function bindDownloads() {
  $$('[data-download]').forEach(
    (btn) =>
      (btn.onclick = async () => {
        btn.disabled = true;
        try {
          await download(btn.dataset.download, btn.dataset.filename);
          toast('Đã chuẩn bị tệp tải xuống.');
        } catch (e) {
          toast(e.message, true);
        } finally {
          btn.disabled = false;
        }
      }),
  );
}

export const aiBanner = (() => {
  let timer = null, pollTimer = null, timeoutTimer = null, hideTimer = null;
  let startedAt = 0, retryFn = null, actionFn = null, stopFn = null;
  let currentCtrl = null, currentTimeoutSec = 300;
  function host() {
    if (typeof document === 'undefined' || !document.body) return null;
    let el = document.getElementById('ai-floating-banner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ai-floating-banner';
      el.className = 'ai-float hidden';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    return el;
  }
  function stopTimers() {
    if (timer) { clearInterval(timer); timer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  }
  function renderLiveAttempts(job) {
    if (!job || !Array.isArray(job.attempts) || !job.attempts.length) return '';
    return `<div class="ai-float-attempts">${job.attempts.map((a) => {
      const mLabel = a.model + (a.is_fallback_model ? ' (dự phòng)' : '');
      const statusTxt = a.status === 'running'
        ? '<span class="ai-att-run">⏳ Đang xử lý…</span>'
        : a.status === 'completed'
          ? '<span class="ai-att-ok">✓ Xong</span>'
          : `<span class="ai-att-err">✕ ${esc(a.error || 'Lỗi')}</span>`;
      return `<div class="ai-float-att-row"><span class="ai-att-tag">${esc(mLabel)}</span><span>+</span><span class="ai-att-tag">${esc(a.key_label || 'API')}</span><span>+</span>${statusTxt}</div>`;
    }).join('')}</div>`;
  }
  async function pollLiveStatus(el) {
    try {
      const mod = await import('./api.js');
      const st = await mod.api('/api/status');
      state.status = { ...state.status, ...st };
      const job = st.live_job;
      const listEl = el.querySelector('#ai-float-live-list');
      if (!job) {
        if (listEl && !listEl.innerHTML) {
          listEl.innerHTML = '<div class="ai-float-att-row"><span class="ai-att-run">⏳ Đang kết nối máy chủ AI…</span></div>';
        }
        return;
      }
      const taskEl = el.querySelector('#ai-float-task');
      if (taskEl && job.task) taskEl.textContent = job.task;
      if (listEl) listEl.innerHTML = renderLiveAttempts(job);
    } catch {}
  }
  function render(kind, title, detail, opts = {}) {
    const el = host();
    if (!el) return;
    stopTimers();
    retryFn = opts.onRetry || null;
    actionFn = opts.onAction || null;
    stopFn = opts.onStop || null;
    currentCtrl = opts.controller || null;
    const timeoutSec = Math.max(60, Math.min(600, Number(opts.timeoutSec || state.status?.teacher_ai_timeout_sec || 300)));
    currentTimeoutSec = timeoutSec;

    el.className = 'ai-float ' + kind;
    el.innerHTML = `<div class="ai-float-head">${kind === 'loading' ? '<span class="spinner"></span>' : ''}<strong id="ai-float-task">${esc(title)}</strong><span class="space"></span>${kind === 'loading' ? `<span class="ai-float-time" id="ai-float-elapsed">0s / ${timeoutSec}s</span>` : '<button type="button" class="ai-float-close" aria-label="Đóng thông báo">×</button>'}</div>${detail ? `<p class="ai-float-detail">${esc(detail)}</p>` : ''}${kind === 'loading' ? '<div id="ai-float-live-list"></div>' : ''}${kind === 'loading' || retryFn || actionFn ? `<div class="ai-float-actions">${kind === 'loading' ? '<button type="button" class="btn compact danger" id="ai-float-stop">Dừng ngay</button>' : ''}${retryFn ? '<button type="button" class="btn compact primary" id="ai-float-retry">Thử lại</button>' : ''}${actionFn ? `<button type="button" class="btn compact" id="ai-float-action">${esc(opts.actionLabel || 'Xem kết quả')}</button>` : ''}</div>` : ''}`;

    el.querySelector('.ai-float-close')?.addEventListener('click', () => hide());
    el.querySelector('#ai-float-retry')?.addEventListener('click', () => { const fn = retryFn; hide(); fn?.(); });
    el.querySelector('#ai-float-action')?.addEventListener('click', () => { const fn = actionFn; hide(); fn?.(); });
    el.querySelector('#ai-float-stop')?.addEventListener('click', async () => {
      if (currentCtrl) {
        try { currentCtrl.abort('user_stopped'); } catch {}
      }
      if (stopFn) {
        try { stopFn('user'); } catch {}
      }
      try {
        const mod = await import('./api.js');
        await mod.api('/api/ai/abort', {});
      } catch {}
      render('error', 'Đã dừng tác vụ AI theo yêu cầu', 'Giáo viên đã chủ động dừng xử lý và giải phóng API key đang giữ chỗ.', {
        ...(retryFn ? { onRetry: retryFn } : {}),
      });
    });

    if (kind === 'loading') {
      startedAt = Date.now();
      timer = setInterval(() => {
        const elapsed = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
        const span = el.querySelector('#ai-float-elapsed');
        if (span) span.textContent = `${elapsed}s / ${currentTimeoutSec}s`;
      }, 1000);
      pollLiveStatus(el);
      pollTimer = setInterval(() => pollLiveStatus(el), 1500);
      if (currentCtrl || stopFn) {
        timeoutTimer = setTimeout(async () => {
          if (currentCtrl) {
            try { currentCtrl.abort('teacher_timeout'); } catch {}
          }
          if (stopFn) {
            try { stopFn('timeout'); } catch {}
          }
          try {
            const mod = await import('./api.js');
            await mod.api('/api/ai/abort', {});
          } catch {}
          render('error', `Đã tự dừng do quá ${currentTimeoutSec} giây`, 'Tác vụ AI của giáo viên vượt quá thời gian tối đa đã cài đặt nên hệ thống đã tự dừng và giải phóng API key.', {
            ...(retryFn ? { onRetry: retryFn } : {}),
          });
        }, timeoutSec * 1000);
      }
    } else if (kind === 'success' && !opts.sticky) {
      hideTimer = setTimeout(() => hide(), 6500);
    }
  }
  function hide() {
    stopTimers();
    currentCtrl = null;
    const el = host();
    if (el) el.className = 'ai-float hidden';
  }
  return {
    start: (title, detail, opts = {}) => render('loading', title, detail, opts),
    done: (title, detail, onAction, actionLabel, sticky = false) => render('success', title, detail, { onAction, actionLabel, sticky }),
    error: (title, detail, onRetry) => render('error', title, detail, { onRetry }),
    hide,
  };
})();

export function openProvenanceModal(title, subtitle = '', rows = []) {
  document.querySelectorAll('.provenance-dialog').forEach((d) => d.remove());
  const dlg = document.createElement('dialog');
  dlg.className = 'provenance-dialog';
  dlg.innerHTML = `<div class="provenance-head">
      <div>
        <h3>${esc(title)}</h3>
        ${subtitle ? `<p class="small muted" style="margin:3px 0 0">${esc(subtitle)}</p>` : ''}
      </div>
      <button type="button" class="mini-action" id="close-prov-x" aria-label="Đóng">×</button>
    </div>
    <div class="provenance-list">${
      rows.length
        ? rows.map((r) => `<div class="provenance-row">
            <strong>${esc(r.label)}</strong>
            <div class="provenance-meta">${r.html || `<span>${esc(r.value || '—')}</span>`}</div>
          </div>`).join('')
        : '<p class="small muted">Chưa có dữ liệu nguồn gốc.</p>'
    }</div>
    <div class="row" style="justify-content:flex-end;margin-top:14px">
      <button type="button" class="btn compact primary" id="close-prov-btn">Đóng</button>
    </div>`;
  document.body.append(dlg);
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.querySelector('#close-prov-x').onclick = close;
  dlg.querySelector('#close-prov-btn').onclick = close;
  dlg.addEventListener('cancel', () => dlg.remove());
  dlg.showModal();
}

export function assignmentProvenanceRows(a = {}) {
  const srcMap = {
    manual: 'GV tự soạn',
    ai_suggest: 'AI đề xuất / soạn đề',
    ai_import: 'AI đọc từ tệp tài liệu',
    ai_revise: 'AI hỗ trợ chỉnh sửa',
    ai_rubric: 'AI gắn lại Radar KHTN',
    ai_hints: 'AI tạo gợi ý',
    ai: 'AI hỗ trợ tạo',
  };
  const srcLabel = srcMap[a.authoring_source] || (a.authoring_model ? 'AI hỗ trợ tạo' : 'GV tự soạn');
  const modelHtml = a.authoring_model
    ? `<span class="chip blue">${esc(a.authoring_model)}</span>${a.authoring_key_label ? `<span class="chip">${esc(a.authoring_key_label)}</span>` : ''}${a.authoring_fallback_used ? `<span class="chip amber">Model dự phòng</span>` : ''}`
    : '';
  const rows = [
    {
      label: 'Nguồn tạo đề',
      html: `<span>${esc(srcLabel)}</span>${modelHtml}${a.authoring_at ? `<span class="small muted">(${esc(fmt(a.authoring_at))})</span>` : ''}`,
    },
    {
      label: 'Người tạo / sửa',
      html: `<span>${esc(a.created_by_name || 'Giáo viên')}</span>${a.created_at ? `<span class="small muted">tạo ${esc(fmt(a.created_at))}</span>` : ''}${a.updated_by_name && a.updated_by_name !== a.created_by_name ? `<span class="small muted">· sửa gần nhất: ${esc(a.updated_by_name)}</span>` : ''}${a.updated_at ? `<span class="small muted">(${esc(fmt(a.updated_at))})</span>` : ''}`,
    },
    {
      label: 'Trạng thái duyệt',
      html: a.approved
        ? `<span class="chip green">Đã duyệt</span><span>${esc(a.approved_by_name || a.updated_by_name || a.created_by_name || 'Giáo viên')}</span>${a.approved_at || a.updated_at ? `<span class="small muted">(${esc(fmt(a.approved_at || a.updated_at))})</span>` : ''}`
        : `<span class="chip amber">Bản nháp (chưa duyệt)</span>`,
    },
    {
      label: 'Gợi ý cá nhân hóa',
      html: a.hints_model
        ? `<span class="chip blue">${esc(a.hints_model)}</span>${a.hints_key_label ? `<span class="chip">${esc(a.hints_key_label)}</span>` : ''}${a.hints_at ? `<span class="small muted">(${esc(fmt(a.hints_at))})</span>` : ''}`
        : `<span class="muted">Chưa tạo bằng AI hoặc GV tự nhập</span>`,
    },
  ];
  return rows;
}

function formatOcrEscalationReason(reason = '') {
  if (!reason) return '';
  return String(reason)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((token) => {
      if (token.startsWith('confidence:')) return `Độ tin cậy thấp (${token.slice('confidence:'.length)})`;
      if (token.startsWith('readability:')) {
        const lvl = token.slice('readability:'.length);
        const map = { blurry: 'ảnh mờ', partially_readable: 'ảnh khó đọc một phần', unreadable: 'ảnh không đọc được' };
        return `Chất lượng ảnh: ${map[lvl] || lvl}`;
      }
      const labels = {
        empty_transcription: 'bản chép trống',
        unclear_marker: 'có chỗ [KHÔNG RÕ]',
        crossed_out_detected: 'có chỗ gạch xóa',
        has_drawing: 'có hình vẽ/đồ thị',
        flat_fraction_ambiguity: 'phân số dàn phẳng cần đọc lại cấu trúc 2D',
        math_anomaly_verify: 'kiểm tra lại phép tính nghi ngờ',
        lite_failed: 'model nhẹ gặp lỗi',
      };
      return labels[token] || token;
    })
    .join(' · ');
}

function formatHistoryTimelineItem(h = {}) {
  const p = h.payload || {};
  const when = h.created_at ? fmt(h.created_at) : '';
  const actor = h.actor || '';
  if (h.type === 'ai_run') {
    const ok = p.outcome === 'completed';
    const model = p.model || p.grade?.model || p.response?.provider?.model || '';
    const key = p.used_key_label || p.grade?.key_label || p.response?.provider?.used_key_label || '';
    const latency = p.latency_ms ? `${num(Math.round(p.latency_ms / 100) / 10)}s` : '';
    const mode = p.grading_mode === 'multimodal' ? 'Kèm ảnh' : p.grading_mode === 'text_only' ? 'Text-only' : '';
    const stageErr = p.failed_stage === 'ocr' ? 'Lỗi OCR' : 'Lỗi chấm AI';
    const errText = p.error ? String(p.error).slice(0, 95) : '';
    const score = p.grade && p.grade.score != null ? `Điểm: ${num(p.grade.score)}` : '';
    return `<div style="padding:6px 8px;border-radius:7px;background:#FFFDF9;border:1px solid #EFE7DA;font-size:.82rem;line-height:1.45">
      <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center">
        <span class="chip ${ok ? 'green' : 'red'}" style="font-size:.76rem">${ok ? 'Chấm AI ✓' : stageErr}</span>
        ${model ? `<span class="chip blue" style="font-size:.76rem">${esc(model)}</span>` : ''}
        ${key ? `<span class="chip" style="font-size:.76rem">${esc(key)}</span>` : ''}
        ${mode ? `<span class="small muted">${esc(mode)}</span>` : ''}
        ${score ? `<strong>${esc(score)}</strong>` : ''}
        ${latency ? `<span class="small muted">${esc(latency)}</span>` : ''}
        ${when ? `<span class="small muted">(${esc(when)})</span>` : ''}
      </div>
      ${!ok && errText ? `<div class="small" style="color:#B91C1C;margin-top:3px">${esc(errText)}</div>` : ''}
    </div>`;
  }
  const metaMap = {
    ocr_edited: { label: 'GV sửa bản OCR', cls: 'blue' },
    teacher_review: { label: 'GV chốt / sửa điểm', cls: 'green' },
    teacher_photo_submitted: { label: 'GV nộp ảnh bài giấy', cls: '' },
    submission_saved: { label: 'HS nộp bài', cls: '' },
    student_appeal: { label: 'HS gửi phúc khảo', cls: 'amber' },
    blind_score: { label: 'Chấm độc lập', cls: '' },
  };
  const info = metaMap[h.type] || { label: h.type || 'Cập nhật', cls: '' };
  const score = p.grade && p.grade.score != null ? `Điểm: ${num(p.grade.score)}` : '';
  return `<div style="padding:6px 8px;border-radius:7px;background:#FFFDF9;border:1px solid #EFE7DA;font-size:.82rem;line-height:1.45;display:flex;flex-wrap:wrap;gap:5px;align-items:center">
    <span class="chip ${info.cls}" style="font-size:.76rem">${esc(info.label)}</span>
    ${actor ? `<span>${esc(actor)}</span>` : ''}
    ${score ? `<strong>${esc(score)}</strong>` : ''}
    ${when ? `<span class="small muted">(${esc(when)})</span>` : ''}
  </div>`;
}

export function submissionProvenanceRows(s = {}, a = {}) {
  const hasImg = Boolean(s.image_urls?.length || s.image_url);
  const ocr = s.ocr_snapshot || null;
  const history = Array.isArray(s.history) ? s.history : [];
  const aiRunEvent = [...history].reverse().find((h) => h.type === 'ai_run' && h.payload?.outcome === 'completed') || null;
  const aiModel = s.ai?.model || s.model || aiRunEvent?.payload?.model || '';
  const aiKey = s.ai?.key_label || aiRunEvent?.payload?.used_key_label || aiRunEvent?.payload?.response?.provider?.used_key_label || '';
  const aiFallback = Boolean(s.ai?.fallback_model_used ?? aiRunEvent?.payload?.fallback_model_used ?? aiRunEvent?.payload?.response?.provider?.fallback_model_used);
  const aiAt = s.ai?.graded_at || aiRunEvent?.created_at || null;
  const aiMode = aiRunEvent?.payload?.grading_mode || (hasImg && ocr ? (ocr.has_drawing ? 'multimodal' : 'text_only') : '');

  const rows = [];
  if (!hasImg && !ocr) {
    rows.push({ label: 'Đọc ảnh (OCR)', html: `<span class="muted">Không có ảnh (bài nhập chữ trực tiếp)</span>` });
  } else if (!ocr) {
    rows.push({ label: 'Đọc ảnh (OCR)', html: `<span class="chip amber">Chưa đọc OCR</span>` });
  } else {
    const tierBadge = ocr.ocr_tier_used === 'strong_escalated'
      ? (ocr.ocr_fallback_used
          ? `<span class="chip amber">↑ Leo thang (model mạnh bận → dùng dự phòng)</span>`
          : `<span class="chip amber">↑ Leo thang model mạnh</span>`)
      : ocr.ocr_tier_used === 'strong_direct'
        ? `<span class="chip">Giờ thấp điểm (model mạnh)</span>`
        : ocr.ocr_tier_used === 'lite'
          ? `<span class="chip green">Tầng nhẹ (đạt ngưỡng)</span>`
          : '';
    const confPct = typeof ocr.ocr_confidence === 'number' ? Math.round(ocr.ocr_confidence * 100) : null;
    const confBadge = confPct !== null
      ? `<span class="chip ${confPct >= 85 ? 'green' : 'amber'}">Tin cậy ${confPct}%</span>`
      : '';
    const escReasonText = formatOcrEscalationReason(ocr.ocr_escalated_reason);
    const extraNotes = [];
    if (escReasonText) extraNotes.push(`Lý do leo thang: ${escReasonText}`);
    if (ocr.has_drawing && !String(ocr.ocr_escalated_reason || '').includes('has_drawing')) {
      extraNotes.push('Có hình vẽ/đồ thị (sẽ gửi kèm ảnh khi chấm)');
    }
    const lowConfList = parseInlineUncertainTokens(ocr.transcription || '').map((tok) => ({
      page: null,
      text: tok.alt ? `${tok.primary} | ${tok.alt}` : tok.primary,
      reason: tok.alt ? `AI phân vân giữa "${tok.primary}" và "${tok.alt}"` : 'Độ tin cậy thấp / cần đối chiếu ảnh',
    }));
    const lowConfHTML = lowConfList.length
      ? `<div class="small" style="flex-basis:100%;margin-top:4px;padding:6px 8px;border-radius:6px;background:#FFFBEB;border:1px solid #FDE68A;color:#92400E"><b>⚠ Vị trí độ tin cậy thấp / đáng nghi đã tô nổi trên bản OCR (${lowConfList.length}):</b><div style="margin-top:3px;display:grid;gap:2px">${lowConfList.slice(0, 8).map((it) => `<div>• ${it.page ? `Trang ${num(it.page)}: ` : ''}<code>${esc(it.text)}</code>${it.reason ? ` — ${esc(it.reason)}` : ''}</div>`).join('')}</div></div>`
      : '';
    rows.push({
      label: 'Đọc ảnh (OCR)',
      html: `${ocr.ocr_model ? `<span class="chip blue">${esc(ocr.ocr_model)}</span>` : '<span>AI OCR</span>'}${ocr.ocr_key_label ? `<span class="chip">${esc(ocr.ocr_key_label)}</span>` : ''}${tierBadge}${confBadge}${ocr.ocr_fallback_used && ocr.ocr_tier_used !== 'strong_escalated' ? `<span class="chip amber">Model dự phòng</span>` : ''}${ocr.created_at ? `<span class="small muted">(${esc(fmt(ocr.created_at))})</span>` : ''}${extraNotes.length ? `<div class="small muted" style="flex-basis:100%;margin-top:2px">${esc(extraNotes.join(' · '))}</div>` : ''}${lowConfHTML}`,
    });
    if (ocr.edited_by_teacher) {
      rows.push({
        label: 'GV sửa bản OCR',
        html: `<span class="chip green">Đã chỉnh tay</span><span>${esc(ocr.edited_by_name || 'Giáo viên')}</span>${ocr.edited_at ? `<span class="small muted">(${esc(fmt(ocr.edited_at))})</span>` : ''}`,
      });
    }
  }

  const modeBadge = aiMode === 'text_only'
    ? `<span class="chip green">Text-only (từ bản OCR)</span>`
    : aiMode === 'multimodal'
      ? `<span class="chip blue">Kèm ảnh (có hình vẽ)</span>`
      : '';
  const job = s.grading_job || {};
  const retryNote = job.state === 'retrying'
    ? `Đang chờ tự thử lại (lần ${job.attempts || 1}/3)${s.error ? ` · ${s.error}` : ''}`
    : s.error
      ? `Lỗi gần nhất: ${s.error}`
      : '';
  rows.push({
    label: 'Chấm bài AI',
    html: s.ai
      ? `${aiModel ? `<span class="chip blue">${esc(aiModel)}</span>` : '<span>AI</span>'}${aiKey ? `<span class="chip">${esc(aiKey)}</span>` : ''}${modeBadge}${aiFallback ? `<span class="chip amber">Model dự phòng</span>` : ''}${s.ai_latency_ms ? `<span class="small muted">${num(Math.round(s.ai_latency_ms / 100) / 10)}s</span>` : ''}${aiAt ? `<span class="small muted">(${esc(fmt(aiAt))})</span>` : ''}${retryNote ? `<div class="small" style="flex-basis:100%;margin-top:2px;color:#B45309">${esc(retryNote)}</div>` : ''}`
      : `<span class="muted">Chưa có kết quả chấm AI</span>${retryNote ? `<div class="small" style="flex-basis:100%;margin-top:2px;color:#B91C1C">${esc(retryNote)}</div>` : ''}`,
  });

  const teacherReviewEvent = [...history].reverse().find((h) => h.type === 'teacher_review') || null;
  const confirmedBy = s.final?.teacher_name || teacherReviewEvent?.actor || '';
  const confirmedAt = s.final?.confirmed_at || teacherReviewEvent?.created_at || null;
  rows.push({
    label: 'Xác nhận điểm cuối',
    html: s.final
      ? `<span class="chip green">Đã chốt</span><span>${esc(confirmedBy || 'Giáo viên')}</span>${confirmedAt ? `<span class="small muted">(${esc(fmt(confirmedAt))})</span>` : ''}`
      : `<span class="chip amber">Chưa xác nhận (đang dùng kết quả AI / chờ GV)</span>`,
  });

  const trackedTypes = new Set(['ai_run', 'ocr_edited', 'teacher_review', 'teacher_photo_submitted', 'submission_saved', 'student_appeal', 'blind_score']);
  const timeline = [...history].filter((h) => trackedTypes.has(h.type)).reverse();
  if (timeline.length) {
    const shown = timeline.slice(0, 8);
    const more = timeline.length - shown.length;
    rows.push({
      label: `Lịch sử xử lý (${timeline.length})`,
      html: `<div style="flex-basis:100%;display:grid;gap:6px;max-height:220px;overflow:auto;padding-right:2px">${shown.map(formatHistoryTimelineItem).join('')}${more > 0 ? `<div class="small muted">… và ${more} lượt cũ hơn (xem mục Lịch sử ở cuối trang)</div>` : ''}</div>`,
    });
  }
  return rows;
}
