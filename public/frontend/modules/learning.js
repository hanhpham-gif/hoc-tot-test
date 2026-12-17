import { renderMath } from '../core/math-render.js';
import { newestTasks } from '../core/assignment-browser.js';
import { imagesForm, bindImages } from './attachments.js';
import { main, state } from '../core/state.js';
import { $, $$, esc, fmt, nowId, num } from '../core/dom.js';
import { api, refreshData } from '../core/api.js';
import {
  materialLinks,
  assignmentOf,
  bindOpen,
  bindSubmissionLinks,
  effectiveGrade,
  empty,
  gradeContent,
  notice,
  pageHeading,
  skillName,
  statusChip,
  submissionCard,
  textarea,
  titleOf,
  toast,
  workContent,
} from '../core/ui.js';
import { navigate } from '../core/runtime.js';
import { portalURL } from '../core/portal.js';

const DRAFT_PREFIX = 'ht_stu_draft_v1_';

function loadLocalDraft(id) {
  try {
    const raw = localStorage.getItem(DRAFT_PREFIX + id);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? obj : null;
  } catch {
    return null;
  }
}

function saveLocalDraft(id, d) {
  try {
    localStorage.setItem(DRAFT_PREFIX + id, JSON.stringify({
      answer: d.answer || '',
      steps: d.steps || { understanding: '', plan: '', reasoning: '', check: '' },
    }));
  } catch {}
}

function clearLocalDraft(id) {
  try { localStorage.removeItem(DRAFT_PREFIX + id); } catch {}
}

function setNativeSwipeRefresh(enabled) {
  try {
    window.HocTotNative?.setSwipeRefreshEnabled?.(Boolean(enabled));
  } catch {}
}

let assessTimerHandle = null;
function stopAssessTimer() {
  if (assessTimerHandle) { clearInterval(assessTimerHandle); assessTimerHandle = null; }
}
function formatCountdown(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}
function extractYouTubeInfo(url) {
  try {
    const u = new URL(String(url || '').trim());
    let id = '';
    if (u.hostname.includes('youtu.be')) id = u.pathname.replace(/^\//, '').split('/')[0];
    else if (u.hostname.includes('youtube.com')) {
      id = u.searchParams.get('v') || (u.pathname.match(/\/(?:embed|shorts)\/([A-Za-z0-9_-]{6,20})/)?.[1] || '');
    }
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return null;
    const rawT = u.searchParams.get('t') || u.searchParams.get('start') || '';
    const m = String(rawT).match(/(\d+)/);
    return { id, start: m ? Number(m[1]) : 0 };
  } catch {}
  return null;
}
function questionMediaHTML(q) {
  const imgs = Array.isArray(q.images) ? q.images : [];
  const links = Array.isArray(q.links) ? q.links : [];
  if (!imgs.length && !links.length) return '';
  const imgHTML = imgs.length
    ? `<div class="stu-q-media-imgs">${imgs.map((img) => {
        const src = portalURL('/api/materials/' + encodeURIComponent(img.id));
        return `<figure class="stu-q-fig"><img src="${esc(src)}" alt="${esc(img.caption || img.name || 'Hình minh họa')}" data-zoom-img="${esc(src)}" data-zoom-cap="${esc(img.caption || img.name || 'Hình minh họa')}">${img.caption ? `<figcaption class="small muted">${esc(img.caption)}</figcaption>` : ''}</figure>`;
      }).join('')}</div>`
    : '';
  const linkHTML = links.length
    ? `<div class="stu-q-media-links">${links.map((lnk) => {
        const yt = extractYouTubeInfo(lnk.url);
        if (yt) {
          const thumb = `https://i.ytimg.com/vi/${encodeURIComponent(yt.id)}/hqdefault.jpg`;
          return `<div class="stu-yt-card">
            <button type="button" class="stu-yt-cover stu-yt-play" data-yt-id="${esc(yt.id)}" data-yt-start="${yt.start}" aria-label="Phát video ${esc(lnk.title || 'YouTube')}">
              <img src="${thumb}" alt="${esc(lnk.title || 'Video minh họa')}">
              <span class="stu-yt-play-circle" aria-hidden="true">▶</span>
              <span class="stu-yt-cover-title">${esc(lnk.title || 'Video minh họa')}</span>
            </button>
            <div class="stu-yt-slot"></div>
          </div>`;
        }
        return `<a class="btn compact" href="${esc(lnk.url)}" target="_blank" rel="noopener noreferrer">🔗 ${esc(lnk.title || 'Xem tài liệu')}</a>`;
      }).join('')}</div>`
    : '';
  return `<div class="stu-q-media">${imgHTML}${linkHTML}</div>`;
}
function bindQuestionMedia(root = document) {
  $$('[data-zoom-img]', root).forEach((img) => {
    img.onclick = () => {
      document.querySelectorAll('.stu-photo-dialog').forEach((d) => d.remove());
      const dlg = document.createElement('dialog');
      dlg.className = 'stu-photo-dialog';
      dlg.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px"><strong>${esc(img.dataset.zoomCap || 'Hình minh họa')}</strong><button type="button" class="btn compact" id="close-qimg">Đóng ×</button></div><img src="${esc(img.dataset.zoomImg)}" alt="" style="max-width:100%;max-height:78vh;object-fit:contain;display:block;margin:auto;border-radius:10px">`;
      document.body.append(dlg);
      const close = () => { dlg.close(); dlg.remove(); };
      dlg.querySelector('#close-qimg').onclick = close;
      dlg.addEventListener('cancel', () => dlg.remove());
      dlg.showModal();
    };
  });
  $$('.stu-yt-play', root).forEach((btn) => {
    btn.onclick = () => {
      const slot = btn.nextElementSibling;
      if (!slot) return;
      const id = btn.dataset.ytId;
      const start = Number(btn.dataset.ytStart || 0);
      const q = start > 0 ? `?autoplay=1&start=${start}` : '?autoplay=1';
      btn.style.display = 'none';
      slot.innerHTML = `<div class="stu-yt-frame"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}${q}" title="Video minh họa" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`;
    };
  });
}
function askStartAssessmentModal(task) {
  return new Promise((resolve) => {
    document.querySelectorAll('.stu-start-assess-dlg').forEach((d) => d.remove());
    const dlg = document.createElement('dialog');
    dlg.className = 'hint-save-dialog stu-start-assess-dlg';
    dlg.innerHTML = `<div class="stack" style="gap:10px">
      <div class="eyebrow">Bài kiểm tra có giới hạn thời gian</div>
      <h3 style="margin:0">${esc(task.title)}</h3>
      <p class="small" style="margin:0">Thời gian làm bài: <b>${num(task.time_limit_minutes)} phút</b>. Đồng hồ sẽ bắt đầu đếm ngược ngay khi em bấm <b>Bắt đầu làm bài</b> và không dừng lại khi tải lại trang. Sau khi nộp, kết quả sẽ ẩn cho tới khi giáo viên công bố.</p>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:6px">
        <button type="button" class="btn compact" id="sa-cancel">Để sau</button>
        <button type="button" class="btn compact primary" id="sa-start">Bắt đầu làm bài</button>
      </div>
    </div>`;
    document.body.append(dlg);
    const done = (ok) => { dlg.close(); dlg.remove(); resolve(ok); };
    dlg.querySelector('#sa-cancel').onclick = () => done(false);
    dlg.querySelector('#sa-start').onclick = () => done(true);
    dlg.addEventListener('cancel', () => { dlg.remove(); resolve(false); });
    dlg.showModal();
  });
}


export function initialRevisionQuestions(s) {
  const rubric = assignmentOf(s).rubric, grade = effectiveGrade(s);
  const all = [...new Set(rubric.map((r) => r.question_id || 'ALL'))];
  const wrong = rubric.filter((r) => {
    const row = grade?.criteria?.find((c) => c.criterion_id === r.id);
    return !row || row.score == null || row.score < r.max_points;
  }).map((r) => r.question_id || 'ALL');
  return [...new Set(wrong.length ? wrong : all)];
}

function revisionForm(a, draft) {
  const groups = [...new Set(a.rubric.map((r) => r.question_id || 'ALL'))];
  return `<fieldset class="revision-form"><legend>Nộp bổ sung câu cần sửa</legend><p>Chỉ tải ảnh mới của các câu đã chọn. Điểm và minh chứng các câu khác được giữ; bài cũ vẫn xem lại được.</p>${groups.map((q) => `<label class="check-label"><input type="checkbox" name="revision-question" value="${esc(q)}" ${draft.revised_question_ids?.includes(q) ? 'checked' : ''}>${q === 'ALL' ? 'Cả đề' : 'Câu ' + esc(q)}</label>`).join('')}<button class="mini-action" type="button" data-submission="${esc(draft.parent_id)}">Xem lần nộp trước</button>${groups.length === 1 ? '<p class="small muted">Đề hiện chỉ có một nhóm câu. Giáo viên cần chia mã câu trong hướng dẫn chấm để hỗ trợ sửa từng phần.</p>' : ''}</fieldset>`;
}

export function draftFor(id) {
  if (!state.workDrafts[id]) {
    const saved = loadLocalDraft(id);
    state.workDrafts[id] = {
      answer: saved?.answer || '',
      steps: {
        understanding: saved?.steps?.understanding || '',
        plan: saved?.steps?.plan || '',
        reasoning: saved?.steps?.reasoning || '',
        check: saved?.steps?.check || '',
      },
      images: [],
      parent_id: null,
      client_request_id: nowId(),
    };
  }
  return state.workDrafts[id];
}

export function saveWorkFor(id) {
  if (!id) return;
  const d = draftFor(id);
  const ans = $('#work-answer');
  if (ans) d.answer = ans.value || '';
  for (const k of ['understanding', 'plan', 'reasoning', 'check']) {
    const el = $(`#work-${k}`);
    if (el) d.steps[k] = el.value || '';
  }
  saveLocalDraft(id, d);
}

export function saveWork() {
  const id = state.selectedAssignment;
  if (id) saveWorkFor(id);
}

const STUDENT_STICKERS = {
  hero: `<div class="student-stickers" aria-hidden="true">
    <svg class="ht-sticker ht-st-sun" viewBox="0 0 64 64" width="44" height="44"><circle cx="32" cy="32" r="15" fill="#FBBF24" stroke="#231F1D" stroke-width="2.5"/><g stroke="#F59E0B" stroke-width="3" stroke-linecap="round"><line x1="32" y1="6" x2="32" y2="12"/><line x1="32" y1="52" x2="32" y2="58"/><line x1="6" y1="32" x2="12" y2="32"/><line x1="52" y1="32" x2="58" y2="32"/><line x1="13.6" y1="13.6" x2="17.8" y2="17.8"/><line x1="46.2" y1="46.2" x2="50.4" y2="50.4"/><line x1="50.4" y1="13.6" x2="46.2" y2="17.8"/><line x1="17.8" y1="46.2" x2="13.6" y2="50.4"/></g><circle cx="27" cy="30" r="1.8" fill="#231F1D"/><circle cx="37" cy="30" r="1.8" fill="#231F1D"/><path d="M27 35.5c1.5 2 8.5 2 10 0" fill="none" stroke="#231F1D" stroke-width="2.2" stroke-linecap="round"/><circle cx="23.5" cy="33.5" r="2" fill="#FB923C" opacity=".6"/><circle cx="40.5" cy="33.5" r="2" fill="#FB923C" opacity=".6"/></svg>
    <svg class="ht-sticker ht-st-flask" viewBox="0 0 64 64" width="40" height="40"><path d="M25 12h14M27 12v14L15 48a5 5 0 0 0 4.3 7.5h25.4A5 5 0 0 0 49 48L37 26V12" fill="#FFF" stroke="#231F1D" stroke-width="2.5" stroke-linejoin="round"/><path d="M20.5 39h23l5.2 9.2A3.5 3.5 0 0 1 45.6 53H18.4a3.5 3.5 0 0 1-3.1-4.8Z" fill="#FB923C"/><circle cx="28" cy="46" r="2.2" fill="#FEF3C7"/><circle cx="36" cy="43" r="1.7" fill="#FEF3C7"/><circle cx="34" cy="21" r="2" fill="#FBBF24"/></svg>
    <svg class="ht-sticker ht-st-sprout" viewBox="0 0 64 64" width="40" height="40"><path d="M32 54V28" stroke="#231F1D" stroke-width="2.8" stroke-linecap="round"/><path d="M32 34C20 34 14 25 14 15c10 0 18 6 18 19Z" fill="#4ADE80" stroke="#231F1D" stroke-width="2.4" stroke-linejoin="round"/><path d="M32 28c11 0 18-8 18-17-10 0-18 6-18 17Z" fill="#22C55E" stroke="#231F1D" stroke-width="2.4" stroke-linejoin="round"/><ellipse cx="32" cy="54" rx="12" ry="3.5" fill="#E6DFD3"/></svg>
  </div>`,
  star: `<svg class="ht-inline-sticker" viewBox="0 0 36 36" width="20" height="20" aria-hidden="true"><path d="M18 4l4.1 8.4 9.3 1.3-6.7 6.5 1.6 9.2L18 25l-8.3 4.4 1.6-9.2-6.7-6.5 9.3-1.3Z" fill="#FBBF24" stroke="#231F1D" stroke-width="2" stroke-linejoin="round"/></svg>`,
};

function deadlineChip(task) {
  const raw = task.closes_at || task.delivery?.closes_at;
  if (!raw) return '';
  const ms = Date.parse(raw) - Date.now();
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return `<span class="chip red">Đã hết hạn</span>`;
  const hrs = Math.ceil(ms / 3600000);
  if (hrs <= 24) return `<span class="chip amber">⏰ Còn ${hrs} giờ</span>`;
  const days = Math.ceil(hrs / 24);
  return `<span class="chip">Hạn còn ${days} ngày</span>`;
}

function questionBlocksHTML(a, assessment) {
  const qs = Array.isArray(a.questions_public) && a.questions_public.length
    ? a.questions_public
    : [{ id: 'ALL', text: a.question || '', points: a.max_score, hint_levels: 0 }];
  return `<div class="student-q-list">${qs.map((q) => {
    const qHints = (state.hintViews[a.id] || []).filter((h) => h.question_id === q.id).sort((x, y) => x.level - y.level);
    const title = q.id === 'ALL' ? 'Nội dung bài tập' : `Câu ${q.id}`;
    return `<article class="student-q-card">
      <div class="student-q-head row" style="justify-content:space-between;align-items:center">
        <strong>${esc(title)}</strong>
        ${q.points ? `<span class="chip">${num(q.points)} điểm</span>` : ''}
      </div>
      <div class="work-question stu-math-wrap" style="margin:6px 0">${renderMath(q.text)}</div>
      ${questionMediaHTML(q)}
      ${!assessment && q.hint_levels > 0 ? `<div class="student-q-hints">
        <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap">
          <span class="small muted">💡 Gỡ rối câu này:</span>
          ${Array.from({ length: q.hint_levels }, (_, i) => i + 1).map((lvl) => `<button class="btn compact" type="button" data-q-hint="${esc(q.id)}" data-hint-level="${lvl}">Gợi ý mức ${lvl}</button>`).join('')}
        </div>
        <div class="stack tight" data-q-hint-box="${esc(q.id)}">${qHints.map((h) => `<div class="callout"><b>Gợi ý mức ${h.level}</b><br>${renderMath(h.hint)}</div>`).join('')}</div>
      </div>` : ''}
    </article>`;
  }).join('')}</div>`;
}

function openQuickPromptSheet(a) {
  document.querySelectorAll('.stu-prompt-sheet').forEach((d) => d.remove());
  const dlg = document.createElement('dialog');
  dlg.className = 'stu-prompt-sheet';
  const qs = Array.isArray(a.questions_public) && a.questions_public.length
    ? a.questions_public
    : [{ id: 'ALL', text: a.question || '', points: a.max_score }];
  dlg.innerHTML = `<div class="stu-sheet-head">
      <div>
        <div class="small muted">${esc(a.grade || 'KHTN')} · ${num(a.max_score)} điểm</div>
        <h3 style="margin:2px 0 0">${esc(a.title)}</h3>
      </div>
      <button type="button" class="btn compact" id="close-prompt-sheet">Đóng ×</button>
    </div>
    <div class="stu-sheet-body stack">
      ${qs.map((q) => `<div class="student-q-card">
        <div class="student-q-head"><strong>${q.id === 'ALL' ? 'Nội dung đề' : 'Câu ' + esc(q.id)}${q.points ? ` (${num(q.points)} điểm)` : ''}</strong></div>
        <div class="work-question stu-math-wrap" style="margin-top:6px">${renderMath(q.text)}</div>
        ${questionMediaHTML(q)}
      </div>`).join('')}
      ${materialLinks(a.question_files)}
    </div>`;
  document.body.append(dlg);
  const close = () => { dlg.close(); dlg.remove(); };
  bindQuestionMedia(dlg);
  dlg.querySelector('#close-prompt-sheet').onclick = close;
  dlg.addEventListener('cancel', () => dlg.remove());
  dlg.showModal();
}

function updateSubmitSummary(draft) {
  const el = $('#stu-draft-summary');
  if (!el) return;
  const imgCount = draft.images?.length || 0;
  const hasText = Boolean(draft.answer?.trim() || Object.values(draft.steps || {}).some((v) => v?.trim()));
  const parts = [];
  if (imgCount) parts.push(`📷 ${imgCount} ảnh`);
  if (hasText) parts.push('✍️ Có lời giải chữ');
  el.textContent = parts.length ? parts.join(' · ') : 'Chưa chọn ảnh hoặc nhập lời giải';
}

function subjectOf(task) {
  const explicit = String(task?.subject || '').trim();
  if (explicit) return explicit;
  const g = String(task?.grade || '').trim();
  if (g) {
    const cleaned = g.replace(/\s+(?:lớp\s*)?\d+\b/gi, '').trim();
    if (cleaned && !/^\d+$/.test(cleaned)) return cleaned;
  }
  return 'Khác';
}

function formatDueShort(iso) {
  const ms = Date.parse(iso || '');
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
}

function dueBadgeHTML(task, sub, grade) {
  if (sub) {
    const label = grade?.score != null ? `${num(grade.score)}/${num(task.max_score)} đ` : 'Đã nộp ✓';
    return `<span class="chip green">${label}</span>`;
  }
  const closesAt = task.closes_at || task.delivery?.closes_at;
  if (closesAt) {
    const closesMs = Date.parse(closesAt);
    if (Number.isFinite(closesMs)) {
      const diff = closesMs - Date.now();
      if (diff <= 0) return '<span class="chip red">Quá hạn</span>';
      const tone = diff <= 24 * 3600000 ? 'amber' : 'blue';
      return `<span class="chip ${tone}">Hạn: ${formatDueShort(closesAt)}</span>`;
    }
  }
  return '<span class="chip amber">Không giới hạn</span>';
}

export async function renderLearn() {
  let profile;
  try {
    profile = await api(`/api/profiles/${encodeURIComponent(state.user.id)}`);
  } catch (e) {
    toast(e.message, true);
  }
  const available = newestTasks(state.data.assignments.map((a) => ({ ...a, delivery: { assigned_at: a.assigned_at, closes_at: a.closes_at } })));
  const subsByAssign = new Map();
  for (const s of state.data.submissions || []) {
    if (!subsByAssign.has(s.assignment_id)) subsByAssign.set(s.assignment_id, s);
  }

  const subjectCounts = new Map();
  for (const t of available) {
    const subj = subjectOf(t);
    subjectCounts.set(subj, (subjectCounts.get(subj) || 0) + 1);
  }
  const subjectList = Array.from(subjectCounts.keys()).sort((a, b) => a.localeCompare(b, 'vi'));
  const selectedSubj = state.learnSubject && subjectCounts.has(state.learnSubject) ? state.learnSubject : 'all';
  state.learnSubject = selectedSubj;

  const filteredBySubj = selectedSubj === 'all' ? available : available.filter((t) => subjectOf(t) === selectedSubj);
  const todoTasks = filteredBySubj.filter((t) => !subsByAssign.has(t.id));
  const doneTasks = filteredBySubj.filter((t) => subsByAssign.has(t.id));
  const filter = state.learnFilter || (todoTasks.length ? 'todo' : 'done');
  const activeFilter = filter === 'done' ? 'done' : 'todo';
  const shownTasks = activeFilter === 'done' ? doneTasks : todoTasks;

  const hasSelected = state.selectedAssignment && available.some((x) => x.id === state.selectedAssignment);
  const step = !available.length ? 'list' : (state.learnStep || (hasSelected && state.workDrafts[state.selectedAssignment]?.parent_id ? 'submit' : 'list'));

  if (step === 'list') {
    stopAssessTimer();
    document.body?.classList.remove('stu-focus-mode');
    setNativeSwipeRefresh(true);
    main.innerHTML =
      `<section class="panel stu-compact-panel">
        <div class="stu-list-head">
          <h2 class="ht-title-with-sticker" style="margin:0">${STUDENT_STICKERS.star}Đề được giao (${filteredBySubj.length})</h2>
          <div class="stu-filter-bar" role="tablist">
            <button type="button" class="stu-pill ${activeFilter === 'todo' ? 'active' : ''}" data-learn-filter="todo">Cần làm (${todoTasks.length})</button>
            <button type="button" class="stu-pill ${activeFilter === 'done' ? 'active' : ''}" data-learn-filter="done">Đã nộp (${doneTasks.length})</button>
          </div>
        </div>
        <div class="stu-filter-controls">
          <select id="stu-learn-subject" class="stu-select" aria-label="Lọc đề theo môn">
            <option value="all"${selectedSubj === 'all' ? ' selected' : ''}>Tất cả môn (${available.length})</option>
            ${subjectList.map((s) => `<option value="${esc(s)}"${selectedSubj === s ? ' selected' : ''}>${esc(s)} (${subjectCounts.get(s)})</option>`).join('')}
          </select>
        </div>
        <div class="stu-task-grid">${
          shownTasks.map((task) => {
            const sub = subsByAssign.get(task.id);
            const qCount = task.questions_public?.length || 1;
            const grade = sub ? effectiveGrade(sub) : null;
            return `<button type="button" class="stu-task-card ${sub ? 'is-done' : ''}" data-open-task="${esc(task.id)}">
              <div class="stu-task-row1">
                <strong class="stu-task-title">${esc(task.title)}</strong>
                ${dueBadgeHTML(task, sub, grade)}
              </div>
              <div class="stu-task-meta small muted">
                <span>${esc(task.grade || subjectOf(task))} · ${qCount} câu · ${num(task.max_score)} điểm</span>
                <span>Giao: ${fmt(task.assigned_at || task.updated_at || task.created_at)}</span>
              </div>
            </button>`;
          }).join('') || empty(
            activeFilter === 'done' ? 'Em chưa nộp bài nào' : 'Em đã hoàn thành hết đề được giao!',
            activeFilter === 'done' ? 'Chọn mục Cần làm để bắt đầu làm bài.' : 'Xem lại kết quả các bài đã nộp ở thẻ Bài của em.',
          )
        }</div>
      </section>`;

    bindOpen();
    bindSubmissionLinks();
    $('#stu-learn-subject')?.addEventListener('change', (e) => {
      state.learnSubject = e.target.value || 'all';
      renderLearn();
    });
    $$('[data-learn-filter]').forEach((b) => {
      b.onclick = () => {
        state.learnFilter = b.dataset.learnFilter;
        renderLearn();
      };
    });
    $$('[data-open-task]').forEach((card) => {
      card.onclick = async () => {
        const tid = card.dataset.openTask;
        const task = available.find((x) => x.id === tid);
        if (task && task.mode === 'assessment' && Number(task.time_limit_minutes || 0) > 0 && !subsByAssign.has(tid)) {
          state.assessmentTimers ||= {};
          if (!state.assessmentTimers[tid]) {
            const ok = await askStartAssessmentModal(task);
            if (!ok) return;
            try {
              const tRes = await api(`/api/assignments/${encodeURIComponent(tid)}/start-assessment`, {});
              const dMs = tRes.deadline_at ? Date.parse(tRes.deadline_at) : (Date.now() + Number(task.time_limit_minutes) * 60000);
              state.assessmentTimers[tid] = {
                deadlineMs: dMs,
                submitDeadlineMs: dMs + 5 * 60000,
              };
            } catch (err) {
              toast(err.message, true);
              return;
            }
          }
        }
        state.selectedAssignment = tid;
        state.learnStep = 'read';
        renderLearn();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
    });
    return;
  }

  const id = hasSelected ? state.selectedAssignment : available[0]?.id;
  state.selectedAssignment = id;
  let a = available.find((x) => x.id === id);
  const previous = state.workDrafts[id]?.parent_id
    ? state.data.submissions.find((s) => s.id === state.workDrafts[id].parent_id)
    : null;
  if (previous) a = { ...a, ...previous.assignment_snapshot };
  const draft = draftFor(a.id);
  const assessment = a.mode === 'assessment';

  document.body?.classList.add('stu-focus-mode');
  setNativeSwipeRefresh(false);
  const timerState = assessment && Number(a.time_limit_minutes || 0) > 0 ? (state.assessmentTimers ||= {})[a.id] : null;
  if (timerState && !timerState.submitDeadlineMs) timerState.submitDeadlineMs = timerState.deadlineMs + 5 * 60000;
  const readingLocked = Boolean(timerState && Date.now() >= timerState.deadlineMs);
  if (readingLocked && step === 'read') {
    state.learnStep = 'submit';
    return renderLearn();
  }
  const timerPillHTML = timerState ? `<span class="chip blue stu-timer-pill" id="stu-assess-timer">⏱ --:--</span>` : '';

  const autoSubmitFinal = async () => {
    if (state.busy || timerState?.autoSubmitted) return;
    if (timerState) timerState.autoSubmitted = true;
    saveWorkFor(a.id);
    const hasWork = Boolean(draft.answer?.trim() || draft.images?.length || Object.values(draft.steps || {}).some((v) => v?.trim()));
    state.busy = true;
    try {
      const result = await api('/api/submissions', {
        assignment_id: a.id,
        answer: draft.answer || (hasWork ? '' : '[Nộp giấy trắng — hết 5 phút nộp bài kiểm tra]'),
        steps: draft.steps,
        images: (draft.images || []).map((image) => image.data),
        blank_submission: !hasWork,
        client_request_id: draft.client_request_id,
      });
      delete state.workDrafts[a.id];
      clearLocalDraft(a.id);
      if (state.assessmentTimers) delete state.assessmentTimers[a.id];
      state.learnStep = 'list';
      state.selectedSubmission = result.submission.id;
      state.subViewOpen = true;
      setNativeSwipeRefresh(true);
      await refreshData();
      state.busy = false;
      await navigate('submissions');
      toast(hasWork ? 'Đã hết 5 phút nộp bài — hệ thống đã tự động nộp bài của em.' : 'Đã hết 5 phút nộp bài — hệ thống đã ghi nhận nộp giấy trắng.', !hasWork);
    } catch (err) {
      state.busy = false;
      notice('work-notice', err.message, true);
    }
  };

  const startCountdownIfNeeded = () => {
    stopAssessTimer();
    if (!timerState?.deadlineMs) return;
    const tick = () => {
      const nowMs = Date.now();
      const el = $('#stu-assess-timer');
      const bannerEl = $('#stu-lock-countdown');
      if (nowMs < timerState.deadlineMs) {
        const rem = Math.max(0, Math.floor((timerState.deadlineMs - nowMs) / 1000));
        if (el) {
          el.textContent = '⏱ ' + formatCountdown(rem);
          el.className = 'chip stu-timer-pill ' + (rem <= 60 ? 'red' : rem <= 300 ? 'amber' : 'blue');
        }
      } else {
        if (state.learnStep === 'read') {
          stopAssessTimer();
          state.learnStep = 'submit';
          toast('Đã hết giờ làm bài! Đề đã khóa — em có 5 phút để chụp ảnh và nộp bài.', true);
          renderLearn();
          return;
        }
        const remSubmit = Math.max(0, Math.floor((timerState.submitDeadlineMs - nowMs) / 1000));
        if (el) {
          el.textContent = '⏳ Nộp: ' + formatCountdown(remSubmit);
          el.className = 'chip stu-timer-pill red';
        }
        if (bannerEl) bannerEl.textContent = formatCountdown(remSubmit);
        if (remSubmit <= 0) {
          stopAssessTimer();
          autoSubmitFinal();
        }
      }
    };
    tick();
    assessTimerHandle = setInterval(tick, 1000);
  };

  const stickyHeader = `<div class="stu-sticky-bar">
    <button type="button" class="btn compact" id="stu-back-list">← Đề</button>
    <div class="stu-sticky-title">${esc(a.title)}</div>
    ${timerPillHTML}
    <div class="stu-seg-tabs" role="tablist">
      ${readingLocked ? '' : `<button type="button" class="stu-seg-btn ${step === 'read' ? 'active' : ''}" data-learn-step="read">📖 Đọc đề</button>`}
      <button type="button" class="stu-seg-btn ${step === 'submit' ? 'active' : ''}" data-learn-step="submit">📤 Nộp${draft.images?.length ? ` (${draft.images.length})` : ''}</button>
    </div>
  </div>`;

  if (step === 'read') {
    const legacyHintsHTML = !assessment && !a.has_question_hints && (a.hint_count_available > 0 || a.hints?.length)
      ? `<section class="panel"><h3 style="margin-top:0">💡 Gợi ý chung cho bài này</h3><div class="row" style="gap:8px;flex-wrap:wrap">${[1, 2, 3].map((level) => `<button class="btn compact" type="button" data-hint-level="${level}">Mở gợi ý ${level}</button>`).join('')}</div><div id="hint-content" class="stack" style="margin-top:10px">${(state.hintViews[a.id] || []).map((h) => `<div class="callout"><b>Gợi ý ${h.level}</b><br>${renderMath(h.hint)}</div>`).join('')}</div><div class="notice" id="hint-notice" role="status"></div></section>`
      : '';

    main.innerHTML = stickyHeader +
      `<section class="panel stu-read-panel">
        ${assessment ? `<div class="callout info small" style="margin-bottom:10px;padding:8px 10px">Chế độ Kiểm tra${a.time_limit_minutes ? ` · Giới hạn ${num(a.time_limit_minutes)} phút` : ''} · Không có gợi ý và ẩn điểm cho tới khi giáo viên công bố.</div>` : ''}
        ${questionBlocksHTML(a, assessment)}
        ${materialLinks(a.question_files)}
        <div class="notice" id="hint-notice" role="status"></div>
      </section>
      ${legacyHintsHTML}`;

    bindQuestionMedia(main);
    startCountdownIfNeeded();
    $('#stu-back-list').onclick = () => { state.learnStep = 'list'; renderLearn(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    $$('[data-learn-step]').forEach((b) => {
      b.onclick = () => { state.learnStep = b.dataset.learnStep; renderLearn(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    });
    $$('[data-hint-level]').forEach((btn) => {
      btn.onclick = async () => {
        const qid = btn.dataset.qHint || '';
        btn.disabled = true;
        try {
          const result = await api('/api/hints', {
            assignment_id: a.id,
            level: Number(btn.dataset.hintLevel),
            ...(qid ? { question_id: qid } : {}),
          });
          state.hintViews[a.id] ||= [];
          if (!state.hintViews[a.id].some((x) => x.level === result.level && (x.question_id || '') === (result.question_id || '')))
            state.hintViews[a.id].push(result);
          if (qid) {
            const box = document.querySelector(`[data-q-hint-box="${CSS.escape(qid)}"]`);
            const qList = state.hintViews[a.id].filter((x) => x.question_id === qid).sort((x, y) => x.level - y.level);
            if (box) box.innerHTML = qList.map((h) => `<div class="callout"><b>Gợi ý mức ${h.level}</b><br>${renderMath(h.hint)}</div>`).join('');
          } else {
            const hc = $('#hint-content');
            if (hc) hc.innerHTML = state.hintViews[a.id].sort((x, y) => x.level - y.level).map((h) => `<div class="callout"><b>Gợi ý ${h.level}</b><br>${renderMath(h.hint)}</div>`).join('');
          }
          toast('Đã mở gợi ý cho câu hỏi.');
        } catch (err) {
          notice('hint-notice', err.message, true);
        } finally {
          btn.disabled = false;
        }
      };
    });
    return;
  }

  // Step 3: Submit
  main.innerHTML = stickyHeader +
    `<section class="panel stu-submit-panel">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap">
        <div>
          <strong style="font-size:15px">${draft.parent_id ? 'Nộp phiên bản đã sửa' : 'Gửi bài làm của em'}</strong>
          <div class="small muted">Chụp rõ từng trang vở hoặc nhập lời giải trực tiếp bên dưới.</div>
        </div>
        ${readingLocked ? '' : '<button type="button" class="btn compact" id="stu-peek-prompt">📖 Xem lại đề</button>'}
      </div>
      ${readingLocked ? `<div class="callout error small" style="margin-bottom:10px"><b>⏰ Đã hết giờ làm bài — đề bài đã được khóa!</b><br>Em còn <b id="stu-lock-countdown">05:00</b> để hoàn tất chụp ảnh và bấm <b>Nộp bài ngay</b>. Nếu hết 5 phút không nộp, hệ thống sẽ tự động tính <b>nộp giấy trắng</b>.</div>` : ''}
      <form class="stack" id="work-form">
        ${draft.parent_id ? revisionForm(a, draft) : ''}
        ${imagesForm()}
        ${textarea('work-answer', 'Lời giải và kết quả (nhập chữ nếu không chụp ảnh)', draft.answer, { maxlength: 12000, placeholder: 'Có thể để trống nếu em đã chụp ảnh bài làm giấy ở trên.' })}
        <details class="details" ${Object.values(draft.steps).some(Boolean) ? 'open' : ''}>
          <summary>Ghi lại cách em suy nghĩ (không bắt buộc)</summary>
          <div class="stack" style="margin-top:8px">${[
            ['understanding', 'Em biết gì, cần tìm gì?'],
            ['plan', 'Em chọn cách giải nào? Vì sao?'],
            ['reasoning', 'Các bước em thực hiện'],
            ['check', 'Em đã kiểm tra hoặc sửa điều gì?'],
          ].map(([key, label], i) => `<div><div class="step-label"><span class="step-number">${i + 1}</span><label for="work-${key}">${label}</label></div><textarea id="work-${key}" maxlength="3000" placeholder="Viết ngắn gọn bằng cách hiểu của em">${esc(draft.steps[key])}</textarea></div>`).join('')}</div>
        </details>
        <p class="form-note">Khi chấm bằng AI, bài làm được gửi tới Gemini. Tránh ghi số điện thoại hoặc thông tin cá nhân lên giấy bài làm.</p>
        <div class="notice" id="work-notice" role="status"></div>
      </form>
    </section>
    <div class="stu-bottom-cta">
      <div id="stu-draft-summary" class="small muted">Chưa chọn ảnh hoặc nhập lời giải</div>
      <button class="btn primary" type="submit" form="work-form" id="submit-work">${draft.parent_id ? 'Nộp bản đã sửa' : 'Nộp bài ngay'}</button>
    </div>`;

  bindSubmissionLinks();
  $('#stu-back-list').onclick = () => { saveWorkFor(a.id); state.learnStep = 'list'; renderLearn(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  $('#stu-peek-prompt')?.addEventListener('click', () => openQuickPromptSheet(a));
  $$('[data-learn-step]').forEach((b) => {
    b.onclick = () => { saveWorkFor(a.id); state.learnStep = b.dataset.learnStep; renderLearn(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  });

  const onDraftChange = () => {
    saveWorkFor(a.id);
    updateSubmitSummary(draft);
    const tabBtn = document.querySelector('[data-learn-step="submit"]');
    if (tabBtn) tabBtn.textContent = `📤 Nộp bài${draft.images?.length ? ` (${draft.images.length})` : ''}`;
  };
  $('#work-form').addEventListener('input', onDraftChange);
  $('#work-form').addEventListener('change', onDraftChange);
  bindImages(draft, () => onDraftChange());
  updateSubmitSummary(draft);
  startCountdownIfNeeded();

  $$('[name=revision-question]').forEach((box) => {
    box.onchange = () => { draft.revised_question_ids = $$('[name=revision-question]:checked').map((b) => b.value); };
  });

  $('#work-form').onsubmit = async (e) => {
    e.preventDefault();
    saveWorkFor(a.id);
    if (!draft.answer.trim() && !draft.images?.length && !Object.values(draft.steps).some((value) => value.trim())) {
      notice('work-notice', 'Hãy chụp ảnh bài làm hoặc nhập lời giải trước khi nộp.', true);
      return;
    }
    if (draft.parent_id && !draft.revised_question_ids?.length) {
      notice('work-notice', 'Chọn ít nhất một câu cần nộp bổ sung.', true);
      return;
    }
    state.busy = true;
    const submitBtn = $('#submit-work');
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Đang nộp bài…'; }
    notice('work-notice', 'Đang tải bài lên máy chủ…');
    try {
      const result = await api('/api/submissions', {
        assignment_id: a.id,
        answer: draft.answer,
        steps: draft.steps,
        images: (draft.images || []).map((image) => image.data),
        parent_id: draft.parent_id || undefined,
        revised_question_ids: draft.parent_id ? draft.revised_question_ids : undefined,
        client_request_id: draft.client_request_id,
      });
      delete state.workDrafts[a.id];
      clearLocalDraft(a.id);
      state.learnStep = 'list';
      state.selectedSubmission = result.submission.id;
      state.subViewOpen = true;
      setNativeSwipeRefresh(true);
      await refreshData();
      state.busy = false;
      await navigate('submissions');
      toast(
        result.submission.status === 'ai_error'
          ? 'Bài đã được lưu. AI chưa xử lý xong; em có thể thử lại.'
          : 'Đã nộp bài thành công! Hệ thống đang chấm tự động.',
      );
    } catch (err) {
      notice('work-notice', err.message, true);
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = draft.parent_id ? 'Nộp bản đã sửa' : 'Nộp bài ngay'; }
      state.busy = false;
    }
  };
}

function openOriginalWorkModal(sub) {
  document.querySelectorAll('.orig-work-dialog').forEach((el) => el.remove());
  const dlg = document.createElement('dialog');
  dlg.className = 'orig-work-dialog';
  dlg.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px">
      <div><strong>Nội dung gốc bài em đã nộp</strong><div class="small muted">${esc(titleOf(sub))} · ${fmt(sub.created_at)}</div></div>
      <button type="button" class="btn compact" id="close-orig-work">Đóng ×</button>
    </div>
    <div class="stack" style="max-height:72vh;overflow:auto">${workContent(sub)}</div>`;
  document.body.appendChild(dlg);
  const close = () => { dlg.close(); dlg.remove(); };
  $('#close-orig-work', dlg).onclick = close;
  dlg.oncancel = close;
  dlg.showModal();
}

function openAppealModal(sub, qid = 'ALL') {
  const qLabel = qid === 'ALL' ? 'Toàn bài' : `Câu ${qid}`;
  document.querySelectorAll('.appeal-dialog').forEach((el) => el.remove());
  const dlg = document.createElement('dialog');
  dlg.className = 'appeal-dialog';
  dlg.innerHTML = `<form id="appeal-form" class="stack" style="gap:12px">
      <div class="row" style="justify-content:space-between;align-items:center">
        <div>
          <div class="eyebrow" style="margin-bottom:2px">Phúc khảo riêng · ${esc(qLabel)}</div>
          <h3 style="margin:0">${esc(titleOf(sub))}</h3>
        </div>
        <button type="button" class="btn compact" id="close-appeal-dlg">Đóng ×</button>
      </div>
      <div class="field">
        <label for="appeal-reason-type">Lý do chính <span style="color:#B91C1C">*</span></label>
        <select id="appeal-reason-type" required>
          <option value="" selected>-- Chọn lý do phúc khảo --</option>
          <option value="AI đọc nhầm chữ hoặc số trong ảnh">AI đọc nhầm chữ hoặc số trong ảnh</option>
          <option value="Cách giải khác nhưng đúng kết quả">Cách giải khác nhưng đúng kết quả</option>
          <option value="Em có làm ý này nhưng chưa được tính điểm">Em có làm ý này nhưng chưa được tính điểm</option>
          <option value="Lý do khác">Lý do khác</option>
        </select>
      </div>
      <div class="field">
        <label for="appeal-message">Giải trình ngắn gọn cho ${esc(qLabel)} <span style="color:#B91C1C">*</span></label>
        <textarea id="appeal-message" rows="3" maxlength="1500" required placeholder="Nêu rõ chỗ em muốn thầy/cô xem lại ở ${esc(qLabel)}…"></textarea>
      </div>
      <div class="notice" id="appeal-notice" role="status"></div>
      <div class="row" style="justify-content:flex-end;gap:8px">
        <button type="button" class="btn compact" id="cancel-appeal-btn">Hủy</button>
        <button type="submit" class="btn compact primary" id="submit-appeal-btn">Gửi phúc khảo ${esc(qLabel)}</button>
      </div>
    </form>`;
  document.body.appendChild(dlg);
  const close = () => { dlg.close(); dlg.remove(); };
  $('#close-appeal-dlg', dlg).onclick = close;
  $('#cancel-appeal-btn', dlg).onclick = close;
  dlg.oncancel = close;
  $('#appeal-form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const reason_type = $('#appeal-reason-type', dlg).value.trim();
    const message = $('#appeal-message', dlg).value.trim();
    if (!reason_type) {
      notice('appeal-notice', 'Hãy chọn lý do chính trước khi gửi.', true);
      $('#appeal-reason-type', dlg)?.focus();
      return;
    }
    if (!message) {
      notice('appeal-notice', 'Hãy nhập giải trình ngắn gọn để thầy/cô dễ kiểm tra.', true);
      return;
    }
    const btn = $('#submit-appeal-btn', dlg);
    btn.disabled = true;
    try {
      await api(`/api/submissions/${encodeURIComponent(sub.id)}/appeal`, {
        question_id: qid,
        reason_type,
        message,
      });
      await refreshData();
      close();
      renderSubmissions();
      toast(`Đã gửi yêu cầu phúc khảo ${qLabel} tới giáo viên.`);
    } catch (err) {
      notice('appeal-notice', err.message, true);
      btn.disabled = false;
    }
  };
  dlg.showModal();
  $('#appeal-reason-type', dlg)?.focus();
}

export function renderSubmissions() {
  stopAssessTimer();
  const all = state.data.submissions || [];
  const selected = all.find((s) => s.id === state.selectedSubmission) || null;
  const openFull = Boolean(state.subViewOpen && selected);

  if (!openFull) {
    state.subViewOpen = false;
    document.body?.classList.remove('stu-focus-mode');
    setNativeSwipeRefresh(true);

    const subjCounts = new Map();
    for (const s of all) {
      const subj = subjectOf(assignmentOf(s));
      subjCounts.set(subj, (subjCounts.get(subj) || 0) + 1);
    }
    const subjList = Array.from(subjCounts.keys()).sort((a, b) => a.localeCompare(b, 'vi'));
    const activeSubj = state.subSubject && subjCounts.has(state.subSubject) ? state.subSubject : 'all';
    state.subSubject = activeSubj;
    const sortOrder = state.subSort === 'oldest' ? 'oldest' : 'newest';
    state.subSort = sortOrder;

    const filtered = (activeSubj === 'all' ? all : all.filter((s) => subjectOf(assignmentOf(s)) === activeSubj))
      .slice()
      .sort((a, b) => {
        const ta = Date.parse(a.created_at || '') || 0;
        const tb = Date.parse(b.created_at || '') || 0;
        return sortOrder === 'oldest' ? ta - tb : tb - ta;
      });

    main.innerHTML =
      `<section class="panel stu-compact-panel">
        <div class="stu-list-head">
          <h2 style="margin:0">Bài của em (${filtered.length})</h2>
        </div>
        <div class="stu-filter-controls">
          <select id="stu-sub-subject" class="stu-select" aria-label="Lọc bài đã nộp theo môn">
            <option value="all"${activeSubj === 'all' ? ' selected' : ''}>Tất cả môn (${all.length})</option>
            ${subjList.map((subj) => `<option value="${esc(subj)}"${activeSubj === subj ? ' selected' : ''}>${esc(subj)} (${subjCounts.get(subj)})</option>`).join('')}
          </select>
          <select id="stu-sub-sort" class="stu-select" aria-label="Sắp xếp theo thời gian nộp">
            <option value="newest"${sortOrder === 'newest' ? ' selected' : ''}>Mới nộp nhất</option>
            <option value="oldest"${sortOrder === 'oldest' ? ' selected' : ''}>Cũ nhất trước</option>
          </select>
        </div>
        <div class="stu-task-grid">${
          filtered.map((s) => {
            const assign = assignmentOf(s);
            const subj = subjectOf(assign);
            const grade = !s.results_hidden ? effectiveGrade(s) : null;
            const scoreBadge = grade?.score != null ? `<span class="stu-sub-score">${num(grade.score)}/${num(assign.max_score)} đ</span>` : '';
            const badge = s.results_hidden ? '<span class="chip blue">Đã nộp kiểm tra</span>' : statusChip(s);
            return `<button type="button" class="stu-sub-card" data-open-sub="${esc(s.id)}">
              <div class="stu-sub-row1">
                <strong class="stu-task-title">${esc(titleOf(s))}</strong>
                ${scoreBadge}
              </div>
              <div class="stu-sub-row2">
                <span class="small muted">${esc(subj)} · ${fmt(s.created_at)} · Lần ${s.attempt_no || 1}</span>
                ${badge}
              </div>
            </button>`;
          }).join('') || empty('Chưa có bài nộp', 'Chọn Nhận đề & nộp bài để bắt đầu.')
        }</div>
      </section>`;

    $('#stu-sub-subject')?.addEventListener('change', (e) => {
      state.subSubject = e.target.value || 'all';
      renderSubmissions();
    });
    $('#stu-sub-sort')?.addEventListener('change', (e) => {
      state.subSort = e.target.value === 'oldest' ? 'oldest' : 'newest';
      renderSubmissions();
    });
    $$('[data-open-sub]').forEach((btn) => {
      btn.onclick = () => {
        state.selectedSubmission = btn.dataset.openSub;
        state.subViewOpen = true;
        window.__htMarkSubRead?.(btn.dataset.openSub);
        renderSubmissions();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
    });
    return;
  }

  document.body?.classList.add('stu-focus-mode');
  setNativeSwipeRefresh(false);
  const isHiddenResult = Boolean(selected?.results_hidden);
  const hasVisibleGrade = Boolean(selected && !isHiddenResult && effectiveGrade(selected));
  main.innerHTML =
    `<section class="panel stu-compact-panel stu-sub-fullscreen">
      <div class="stu-sub-fs-bar">
        <button type="button" class="btn compact" id="stu-back-subs">← Quay lại Bài của em</button>
        ${isHiddenResult ? '<span class="chip blue">Đã nộp kiểm tra</span>' : statusChip(selected)}
      </div>
      <div class="stu-sub-fs-head">
        <h2 style="margin:0">${esc(titleOf(selected))}</h2>
        <p class="small muted" style="margin:4px 0 0">${esc(subjectOf(assignmentOf(selected)))} · ${fmt(selected.created_at)} · Lần ${selected.attempt_no || 1}</p>
      </div>
      <div class="stack">${isHiddenResult ? `<div class="callout info"><b>Đã ghi nhận bài kiểm tra của em.</b><br>Điểm số và nhận xét ở chế độ kiểm tra sẽ hiển thị sau khi hết hạn nộp bài${selected?.assignment_snapshot?.closes_at ? ` (${fmt(selected.assignment_snapshot.closes_at)})` : ''} hoặc khi giáo viên mở công bố.</div><div class="row"><button type="button" class="btn compact" data-view-original="${esc(selected.id)}">Xem nội dung gốc bài đã nộp</button></div>` : `${selected.status === 'queued' ? '<div class="callout info">Bài và ảnh đã lưu. Hệ thống đang tự chấm; em có thể rời trang và xem lại sau.</div>' : ''}${selected.status === 'needs_review' && selected.appeal?.status !== 'pending' && !Object.values(selected.appeals || {}).some((ap) => ap?.status === 'pending') ? '<div class="callout warn">AI chưa đủ căn cứ đọc/chấm bài. Bài đã được chuyển giáo viên xem và chấm tay.</div>' : ''}${gradeContent(selected, effectiveGrade(selected), selected.final ? 'teacher' : 'ai')}${!hasVisibleGrade ? `<div class="row"><button type="button" class="btn compact" data-view-original="${esc(selected.id)}">Xem bài và ảnh em đã nộp</button></div>` : ''}${selected.error ? `<div class="callout warn">${esc(selected.error)}</div>` : ''}<div class="row">${selected.status === 'ai_error' && state.status.ai_ready && !['running', 'waiting_key'].includes(selected.grading_job?.state) ? '<button class="btn" id="retry-grade">Thử xử lý AI lại</button>' : ''}${assignmentOf(selected).mode === 'practice' ? '<button class="btn primary" id="revise-work">Sửa và nộp lại bài này</button>' : ''}</div>`}</div>
    </section>`;

  $('#stu-back-subs')?.addEventListener('click', () => {
    state.subViewOpen = false;
    document.body?.classList.remove('stu-focus-mode');
    setNativeSwipeRefresh(true);
    renderSubmissions();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  bindSubmissionLinks();
  $$('[data-view-original]').forEach((b) => {
    b.onclick = () => { if (selected) openOriginalWorkModal(selected); };
  });
  $$('[data-appeal-question]').forEach((b) => {
    b.onclick = () => { if (selected) openAppealModal(selected, b.dataset.appealQuestion || 'ALL'); };
  });
  $$('[data-withdraw-appeal]').forEach((b) => {
    b.onclick = async () => {
      if (!selected) return;
      const qid = b.dataset.withdrawAppeal || 'ALL';
      const label = qid === 'ALL' ? 'bài này' : `Câu ${qid}`;
      if (!window.confirm(`Thu hồi yêu cầu phúc khảo cho ${label}? Thông báo sẽ biến mất khỏi phía giáo viên.`)) return;
      b.disabled = true;
      try {
        await api(`/api/submissions/${encodeURIComponent(selected.id)}/appeal`, { action: 'withdraw', question_id: qid });
        await refreshData();
        renderSubmissions();
        toast(`Đã thu hồi yêu cầu phúc khảo ${label}.`);
      } catch (err) {
        toast(err.message, true);
        b.disabled = false;
      }
    };
  });
  $('#retry-grade')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    state.busy = true;
    try {
      await api(`/api/submissions/${encodeURIComponent(selected.id)}/grade`, {});
      await refreshData();
      renderSubmissions();
      toast('Đã cập nhật trạng thái bài.');
    } catch (err) {
      toast(err.message, true);
      e.target.disabled = false;
    } finally {
      state.busy = false;
    }
  });
  $('#revise-work')?.addEventListener('click', () => {
    state.selectedAssignment = selected.assignment_id;
    state.learnStep = 'submit';
    state.workDrafts[selected.assignment_id] = {
      answer: '',
      steps: { understanding: '', plan: '', reasoning: '', check: '' },
      images: [],
      parent_id: selected.id,
      revised_question_ids: initialRevisionQuestions(selected),
      client_request_id: nowId(),
    };
    navigate('learn');
  });
}
