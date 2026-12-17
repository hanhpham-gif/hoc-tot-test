import { main, state } from '../core/state.js';
import { $, $$, esc, num, fmt } from '../core/dom.js';
import { refreshData } from '../core/api.js';
import { empty, options, openProvenanceModal, assignmentProvenanceRows } from '../core/ui.js';
import { navigate } from '../core/runtime.js';
import { newestTasks } from '../core/assignment-browser.js';
import { renderMath } from '../core/math-render.js';
import { examHubToolbar, bindExamHubToolbar, openQuickDeliveryModal, confirmAndDeleteAssignment, unpublishAssignment } from './delivery.js';

export async function renderSavedAssignments() {
  await refreshData();
  if (state.route !== 'savedAssignments') return;
  const all = newestTasks(state.data.assignments || []);
  const submissions = state.data.submissions || [];
  const subCounts = new Map();
  for (const s of submissions) subCounts.set(s.assignment_id, (subCounts.get(s.assignment_id) || 0) + 1);

  const f = (state.savedFilters ||= { query: '', grade: '', status: '', mode: '', order: 'newest' });
  const grades = [...new Set(all.map((a) => a.grade).filter(Boolean))].sort();
  let list = all.filter((a) => {
    if (f.grade && a.grade !== f.grade) return false;
    if (f.status === 'approved' && !a.approved) return false;
    if (f.status === 'draft' && a.approved) return false;
    if (f.mode && (a.mode || 'practice') !== f.mode) return false;
    if (f.query) {
      const q = f.query.toLowerCase();
      const hay = `${a.title || ''} ${a.topic || ''} ${a.grade || ''} ${a.question || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  if (f.order === 'oldest') list = [...list].reverse();

  main.innerHTML =
    `<section class="panel saved-toolbar-panel">
      <div class="saved-toolbar-top">
        <div class="saved-toolbar-search-group">
          <div class="ht-search-input-wrap">
            <input id="saved-query" type="search" value="${esc(f.query)}" placeholder="Tên đề, chủ đề hoặc nội dung…" aria-label="Tìm đề">
            <button type="button" class="ht-search-icon-btn" id="saved-query-btn" aria-label="Tìm kiếm">🔍</button>
          </div>
          <select id="saved-grade" class="saved-grade-select" aria-label="Khối / môn">${options([['', 'Tất cả khối'], ...grades.map((g) => [g, g])], f.grade)}</select>
        </div>
        ${examHubToolbar('saved')}
      </div>
      <div class="saved-toolbar-bottom">
        <div class="field"><label for="saved-status">Trạng thái</label><select id="saved-status">${options([['', 'Tất cả'], ['approved', 'Đã duyệt'], ['draft', 'Bản nháp']], f.status)}</select></div>
        <div class="field"><label for="saved-mode">Loại bài</label><select id="saved-mode">${options([['', 'Tất cả'], ['practice', 'Bài tập'], ['assessment', 'Kiểm tra']], f.mode)}</select></div>
        <div class="field"><label for="saved-order">Sắp xếp</label><select id="saved-order">${options([['newest', 'Mới nhất trước'], ['oldest', 'Cũ nhất trước']], f.order)}</select></div>
      </div>
    </section>
    <section class="panel"><div class="task-picker review-catalog">${
      list
        .map((a) => {
          const qCount = a.questions?.length || 1;
          const linked = (a.rubric || []).filter((r) => (r.curriculum_ids || []).length > 0).length;
          const totalR = (a.rubric || []).length;
          const isPublished = a.approved && a.delivery?.published !== false && a.delivery?.published != null;
          const hasHints = (Array.isArray(a.questions) && a.questions.some((q) => q?.hints_by_group && Object.values(q.hints_by_group).some((arr) => Array.isArray(arr) && arr.some(Boolean)))) || (Array.isArray(a.hints) && a.hints.some((h) => String(h || '').trim()));
          return `<article class="card saved-card" data-saved-id="${esc(a.id)}" title="Đúp chuột để mở chỉnh sửa đề này">
            <div class="row" style="align-items:flex-start;justify-content:space-between;gap:12px">
              <div style="flex:1;min-width:0">
                <strong class="task-title">${esc(a.title)}</strong>
                <p class="small muted" style="margin:6px 0">${esc(a.grade || 'Chưa rõ khối')}${a.topic ? ' · ' + esc(a.topic) : ''} · ${a.mode === 'assessment' ? 'Kiểm tra' : 'Bài tập'} · ${num(a.max_score)} điểm · ${qCount} câu</p>
                <p class="small muted" style="margin:0 0 8px">Cập nhật: ${fmt(a.updated_at || a.created_at)} · Radar: ${linked}/${totalR} tiêu chí đã liên kết</p>
              </div>
              <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex-shrink:0">
                <span class="chip ${isPublished ? 'green' : a.approved ? 'blue' : 'amber'}">${isPublished ? 'Đang giao' : a.approved ? 'Đã lưu' : 'Bản nháp'}</span>
                ${a.mode !== 'assessment' ? `<span class="chip ${hasHints ? 'green' : ''}">${hasHints ? 'Gợi ý: Đã tạo ✓' : 'Gợi ý: Chưa tạo'}</span>` : ''}
                ${isPublished ? `<button type="button" class="btn compact danger" data-unpublish-saved="${esc(a.id)}">Thu hồi giao bài</button>` : ''}
              </div>
            </div>
            <details class="details" style="margin-bottom:10px"><summary>Xem nhanh nội dung đề</summary><div class="prewrap small" style="margin-top:8px">${renderMath(a.question || '')}</div></details>
            <div class="row" style="gap:6px;flex-wrap:wrap">
              <a class="btn compact primary" data-open-edit="${esc(a.id)}" href="../teacher/?edit=${encodeURIComponent(a.id)}">Mở chỉnh sửa</a>
              <button type="button" class="btn compact" data-quick-deliver="${esc(a.id)}">Giao đề này</button>
              <button type="button" class="btn compact" data-provenance-saved="${esc(a.id)}" title="Xem nguồn gốc tạo &amp; duyệt đề">ⓘ Nguồn gốc</button>
              <button type="button" class="btn compact danger" data-delete-saved="${esc(a.id)}">Xóa đề</button>
            </div>
          </article>`;
        })
        .join('') || empty('Không có đề phù hợp', 'Thử đổi từ khóa tìm kiếm hoặc bấm Soạn bài mới phía trên.')
    }</div></section>`;

  bindExamHubToolbar();
  const applySearch = () => {
    f.query = ($('#saved-query')?.value || '').trim();
    renderSavedAssignments();
  };
  $('#saved-query-btn')?.addEventListener('click', applySearch);
  $('#saved-query')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applySearch();
    }
  });
  for (const [id, key] of [
    ['saved-query', 'query'],
    ['saved-grade', 'grade'],
    ['saved-status', 'status'],
    ['saved-mode', 'mode'],
    ['saved-order', 'order'],
  ]) {
    $('#' + id).onchange = (e) => {
      f[key] = e.target.value.trim();
      renderSavedAssignments();
    };
  }
  $$('[data-open-edit]').forEach((link) => {
    link.onclick = (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      state.editingAssignment = link.dataset.openEdit;
      delete state.formDrafts.assignment;
      navigate('assignments');
    };
  });
  $$('[data-quick-deliver]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      openQuickDeliveryModal(btn.dataset.quickDeliver, renderSavedAssignments);
    };
  });
  $$('[data-provenance-saved]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const task = all.find((x) => x.id === btn.dataset.provenanceSaved);
      if (task) openProvenanceModal('Nguồn gốc tạo & duyệt đề', task.title || '', assignmentProvenanceRows(task));
    };
  });
  $$('[data-unpublish-saved]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const task = all.find((x) => x.id === btn.dataset.unpublishSaved);
      if (task) unpublishAssignment(task, renderSavedAssignments);
    };
  });
  $$('[data-delete-saved]').forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const task = all.find((x) => x.id === btn.dataset.deleteSaved);
      if (task) confirmAndDeleteAssignment(task, subCounts.get(task.id) || 0, renderSavedAssignments);
    };
  });
  $$('[data-saved-id]').forEach((card) => {
    card.ondblclick = (e) => {
      if (e.target.closest('a,button,summary,details')) return;
      state.editingAssignment = card.dataset.savedId;
      delete state.formDrafts.assignment;
      navigate('assignments');
    };
  });
}
