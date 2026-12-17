import {saveAssignmentDraft} from './assignment-editor.js';
export {assignmentPayload,saveAssignmentDraft,fillAssignment,renderAssignments} from './assignment-editor.js';
import {curriculumPicker,readCurriculum,bindCurriculum} from './curriculum-picker.js';
// Học Tốt 4.0 · Unified per-question SSOT Rubric Table (Cách B)
import { $, $$, esc, num } from '../core/dom.js';
import { options } from '../core/ui.js';
import { state } from '../core/state.js';
import { renderMath } from '../core/math-render.js';

function editableCriterionField(value = '') {
  const hasVal = Boolean(String(value || '').trim());
  return `<div class="rich-field rich-field-compact"><div class="math-display prewrap${hasVal ? '' : ' hidden'}" tabindex="0" role="button" title="Nhấn vào đây để chỉnh sửa">${hasVal ? renderMath(value) : ''}</div><textarea class="rubric-criterion${hasVal ? ' hidden' : ''}" aria-label="Nội dung đáp án / Yêu cầu cần đạt" maxlength="1000" rows="2" placeholder="Nhập nội dung đáp án & điều kiện nhận điểm…">${esc(value || '')}</textarea></div>`;
}

function inferLocalSkillId(text = '') {
  const skills = state.data.skills || [];
  if (!skills.length) return '';
  const byId = (id) => skills.find((s) => s.id.toUpperCase() === id);
  const t = String(text || '').toLowerCase();
  if (/(?:đổi đơn vị|quy đổi|đơn vị đo|sang giờ|sang giây|sang mét)/u.test(t) && byId('UNIT')) return byId('UNIT').id;
  if (/(?:tự kiểm tra|sửa lỗi|kiểm tra tính hợp lý)/u.test(t) && byId('SELF')) return byId('SELF').id;
  if (/(?:công thức|đại lượng|mối quan hệ|định luật|nguyên lý)/u.test(t) && byId('REL')) return byId('REL').id;
  if (/(?:phép tính|tính toán|thay số|tính được|tính tốc độ|đáp số)/u.test(t) && byId('CALC')) return byId('CALC').id;
  return (byId('COMM') || skills[0]).id;
}

export function rubricRow(row = {}) {
  const skills = (state.data.skills || []).map((s) => [s.id, s.name]);
  const pts = row.max_points ?? row.points ?? 0.25;
  return `<tr class="rubric-row" data-criterion-id="${esc(row.id || '')}" data-depends-on="${esc(JSON.stringify(row.depends_on || []))}">
    <td class="rubric-col-criterion">${editableCriterionField(row.criterion || '')}</td>
    <td class="rubric-col-points"><input type="number" class="rubric-points" aria-label="Điểm ý chấm" min="0.25" max="100" step="0.25" value="${esc(pts)}" required></td>
    <td class="rubric-col-skill"><select class="rubric-skill" aria-label="Kỹ năng của tiêu chí">${options(skills, row.skill_id || inferLocalSkillId(row.criterion || ''))}</select>${curriculumPicker(row, true)}</td>
    <td class="rubric-col-action"><button type="button" class="mini-action remove-rubric" aria-label="Xóa ý chấm" title="Xóa ý chấm">×</button></td>
  </tr>`;
}

export function readRubricForCard(card) {
  const qid = $('.question-id', card)?.value?.trim() || 'ALL';
  return $$('.rubric-row', card).map((el) => {
    const depRaw = el.dataset.dependsOn ? JSON.parse(el.dataset.dependsOn) : [];
    return {
      ...(el.dataset.criterionId ? { id: el.dataset.criterionId } : {}),
      skill_id: $('.rubric-skill', el)?.value || state.data.skills?.[0]?.id || '',
      question_id: qid,
      curriculum_ids: readCurriculum(el),
      criterion: $('.rubric-criterion', el)?.value?.trim() || '',
      max_points: Number($('.rubric-points', el)?.value),
      ...(Array.isArray(depRaw) && depRaw.length ? { depends_on: depRaw } : {}),
    };
  });
}

export function readRubric() {
  return $$('.question-editor').flatMap((card) => readRubricForCard(card));
}

export function composeAnswerKey(rows = [], gradingNotes = '') {
  const lines = rows
    .filter((r) => r.criterion)
    .map((r) => {
      const pts = String(Math.round(Number(r.max_points || 0) * 10000) / 10000).replace('.', ',');
      return `- ${r.criterion} (${pts} điểm)`;
    });
  const note = String(gradingNotes || '').trim();
  if (note) lines.push(`Lưu ý chấm: ${note}`);
  return lines.join('\n');
}

export function bindRubric(root = document) {
  bindCurriculum(root);
  $$('.remove-rubric', root).forEach(
    (b) =>
      (b.onclick = () => {
        const card = b.closest('.question-editor');
        const rows = $$('.rubric-row', card);
        if (rows.length <= 1) {
          const ta = $('.rubric-criterion', rows[0]);
          if (ta) { ta.value = ''; ta.classList.remove('hidden'); ta.previousElementSibling?.classList.add('hidden'); ta.focus(); }
          rubricSum();
          saveAssignmentDraft();
          return;
        }
        b.closest('.rubric-row').remove();
        if ($('#assignment-approved')) $('#assignment-approved').checked = false;
        rubricSum();
        saveAssignmentDraft();
      }),
  );
  $$('.rubric-row input, .rubric-row select, .rubric-row textarea', root).forEach(
    (el) =>
      (el.oninput = () => {
        if ($('#assignment-approved')) $('#assignment-approved').checked = false;
        rubricSum();
        saveAssignmentDraft();
      }),
  );
  rubricSum();
}

function normWords(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{2,}/g) || [];
}

export function suggestLocalCurriculumIds(text, topic = '') {
  const tree = state.curriculum?.tree;
  if (!tree) return [];
  const stop = new Set(['cua','cac','cho','voi','trong','mot','nhung','khi','sau','hay','tinh','cau','diem','bai','theo','bang','tu','va','la','ve','co','khong','duoc','nhu','de','ra','tai','sao']);
  const query = new Set(normWords(`${topic} ${text}`).filter((w) => !stop.has(w)));
  if (!query.size) return [];
  const kRoots = new Set(['CHAT', 'SONG', 'NANG', 'DAT']);
  const cRoots = new Set(['NT', 'TH', 'VD']);
  let bestK = [0, null], bestC = [0, null];
  const visit = (node, parentTitle = '') => {
    if (!node.children?.length) {
      const root = String(node.id || '').split('.')[0];
      const tokens = new Set(normWords(`${node.title || ''} ${parentTitle}`).filter((w) => !stop.has(w)));
      let score = 0;
      for (const w of tokens) if (query.has(w)) score++;
      if (score > 0) {
        if (kRoots.has(root) && score > bestK[0]) bestK = [score, node.id];
        else if (cRoots.has(root) && score > bestC[0]) bestC = [score, node.id];
      }
      return;
    }
    for (const ch of node.children) visit(ch, node.title || '');
  };
  visit(tree);
  return [bestK[1], bestC[1]].filter(Boolean);
}

export function autoBuildRubricFromQuestions(qs, maxScore, topic = '') {
  const skillId = state.data.skills?.[0]?.id || '';
  if (!qs?.length || !skillId) return [];
  const rawPts = qs.map((q) => (Number.isFinite(Number(q.points)) && Number(q.points) > 0 ? Number(q.points) : null));
  const allHavePts = rawPts.every((x) => x !== null);
  let pts;
  if (allHavePts) {
    const sum = rawPts.reduce((a, b) => a + b, 0);
    const scale = sum > 0 ? maxScore / sum : 1;
    pts = rawPts.map((x) => Math.round(x * scale * 4) / 4 || 0.25);
  } else {
    const each = Math.max(0.25, Math.round((maxScore / qs.length) * 4) / 4);
    pts = qs.map(() => each);
  }
  const diff = Math.round((maxScore - pts.reduce((a, b) => a + b, 0)) * 100) / 100;
  if (pts.length) pts[pts.length - 1] = Math.max(0.25, Math.round((pts[pts.length - 1] + diff) * 100) / 100);
  return qs.map((q, idx) => {
    const summary = (q.answer_key || q.text || `Hoàn thành câu ${q.id}`).replace(/\s+/g, ' ').trim().slice(0, 220);
    return {
      id: `C${idx + 1}`,
      question_id: q.id || 'ALL',
      skill_id: inferLocalSkillId(`${q.text || ''} ${q.answer_key || ''}`) || skillId,
      curriculum_ids: suggestLocalCurriculumIds(`${q.text || ''} ${q.answer_key || ''}`, topic),
      criterion: summary || `Đạt yêu cầu câu ${q.id}`,
      max_points: pts[idx],
    };
  });
}

export function rubricSum() {
  let grandTotal = 0;
  $$('.question-editor').forEach((card) => {
    const rows = readRubricForCard(card);
    const qTotal = Math.round(
      rows.reduce((sum, r) => sum + (Number.isFinite(r.max_points) && r.max_points > 0 ? r.max_points : 0), 0) * 1000,
    ) / 1000;
    grandTotal += qTotal;
    const badge = $('.question-rubric-total', card);
    if (badge) badge.textContent = num(qTotal);
    const ptInput = $('.question-points', card);
    if (ptInput && rows.length) ptInput.value = qTotal > 0 ? qTotal : '';
  });
  grandTotal = Math.round(grandTotal * 1000) / 1000;
  const allRows = readRubric();
  const filled = allRows.filter((r) => r.criterion);
  const maxEl = $('#assignment-max');
  if (maxEl && grandTotal > 0 && (filled.length > 0 || allRows.length > 1)) maxEl.value = grandTotal;
  const sumEl = $('#question-points-total');
  if (sumEl) sumEl.textContent = grandTotal > 0 && (filled.length > 0 || allRows.length > 1) ? `Tổng điểm các câu: ${num(grandTotal)} điểm` : '';
  const max = Number(maxEl?.value || 10);
  const el = $('#rubric-total');
  if (!el) return;
  if (!filled.length) {
    el.textContent = 'Nhập ít nhất 1 ý chấm cho mỗi câu (bước 0,25 điểm)';
    el.classList.toggle('bad', false);
    return;
  }
  const total = Math.round(filled.reduce((sum, c) => sum + (Number.isFinite(c.max_points) ? c.max_points : 0), 0) * 1000) / 1000;
  const linked = filled.filter((r) => (r.curriculum_ids || []).length > 0).length;
  el.textContent = `Tổng biểu điểm: ${num(total)} / ${num(max)} điểm · ${filled.length} ý chấm · Radar: ${linked}/${filled.length}`;
  el.classList.toggle('bad', Math.abs(total - max) > 0.02);
}
