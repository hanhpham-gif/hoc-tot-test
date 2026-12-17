// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import { main, state } from '../core/state.js';
import { empty, field, notice, pageHeading, skillName, textarea } from '../core/ui.js';
import { $, $$, esc } from '../core/dom.js';
import { api, refreshData } from '../core/api.js';

export function renderSkills() {
  const editing = state.data.skills.find((s) => s.id === state.editingSkill);
  main.innerHTML =
    pageHeading(
      'Mục tiêu & minh chứng',
      'Bản đồ kỹ năng',
      'Mỗi tiêu chí chấm gắn với một kỹ năng. Mô tả rõ biểu hiện cần quan sát và các kỹ năng làm nền.',
    ) +
    `<div class="grid aside"><section class="panel"><div class="skill-grid">${state.data.skills.map((s) => `<article class="skill-card"><div class="row"><h3>${esc(s.name)}</h3><span class="space"></span><span class="chip">${esc(s.id)}</span></div><p class="muted">${esc(s.description)}</p><div class="small muted">Nền tảng: ${s.prerequisites?.length ? s.prerequisites.map(skillName).map(esc).join(', ') : 'Chưa khai báo'}</div><button class="mini-action" data-edit-skill="${esc(s.id)}">Chỉnh mô tả</button></article>`).join('') || empty('Chưa có kỹ năng')}</div></section><section class="panel"><h2>${editing ? 'Chỉnh kỹ năng' : 'Thêm kỹ năng'}</h2><form class="stack" id="skill-form">${field('skill-id', 'Mã kỹ năng', editing?.id || '', { placeholder: 'Ví dụ: GRAPH', help: 'Để trống để hệ thống cấp mã.' })}${field('skill-name', 'Tên kỹ năng', editing?.name || '', { required: true, maxlength: 120 })}${textarea('skill-description', 'Biểu hiện quan sát được', editing?.description || '', { required: true, maxlength: 1000, placeholder: 'Học sinh làm gì để thể hiện kỹ năng này?' })}<div class="field"><span class="field-label">Kỹ năng làm nền</span>${state.data.skills
      .filter((s) => s.id !== editing?.id)
      .map(
        (s) =>
          `<label class="check-label"><input type="checkbox" name="prerequisite" value="${esc(s.id)}" ${editing?.prerequisites?.includes(s.id) ? 'checked' : ''}>${esc(s.name)}</label>`,
      )
      .join(
        '',
      )}</div><div class="row"><button class="btn primary">Lưu kỹ năng</button>${editing ? '<button type="button" class="btn" id="new-skill">Thêm mới</button>' : ''}</div><div id="skill-notice" class="notice" role="status"></div></form></section></div>`;
  if (editing) $('#skill-id').readOnly = true;
  $$('[data-edit-skill]').forEach(
    (b) =>
      (b.onclick = () => {
        state.editingSkill = b.dataset.editSkill;
        renderSkills();
      }),
  );
  $('#new-skill')?.addEventListener('click', () => {
    state.editingSkill = null;
    renderSkills();
  });
  $('#skill-form').onsubmit = async (e) => {
    e.preventDefault();
    e.submitter.disabled = true;
    try {
      await api('/api/skills', {
        id: $('#skill-id').value.trim() || undefined,
        name: $('#skill-name').value.trim(),
        description: $('#skill-description').value.trim(),
        prerequisites: $$('[name=prerequisite]:checked').map((x) => x.value),
      });
      state.editingSkill = null;
      await refreshData();
      renderSkills();
      notice('skill-notice', 'Đã lưu kỹ năng.');
    } catch (err) {
      notice('skill-notice', err.message, true);
      e.submitter.disabled = false;
    }
  };
}
