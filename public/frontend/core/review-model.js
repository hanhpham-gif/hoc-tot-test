import { renderMath, hasMath } from './math-render.js';
// Display labels are independent of persistent rubric IDs.

function renderMathOrEscape(rawSlice, escape, parentHasMath = false) {
  const s = String(rawSlice || '');
  if (!s) return '';
  const dollarCount = (s.match(/\$/g) || []).length;
  const balanced = parentHasMath && dollarCount % 2 === 1 ? s.replace(/\$/g, '') : s;
  if (hasMath(balanced) || /\\frac\s*\{/.test(balanced)) {
    return renderMath(balanced);
  }
  return escape(balanced);
}
export function questionLabel(questionId) {
  return !questionId || questionId === 'ALL' ? 'Cả đề' : `Câu ${questionId}`;
}
export function criterionLabel(assignment, criterionId) {
  const rubric = assignment.rubric || [];
  const row = rubric.find(r => r.id === criterionId);
  if (!row) return 'Tiêu chí không còn trong đề';
  const peers = rubric.filter(r => (r.question_id || 'ALL') === (row.question_id || 'ALL'));
  const label = questionLabel(row.question_id);
  return peers.length > 1 ? `${label} · Tiêu chí ${peers.indexOf(row) + 1}` : label;
}
const regexEscape = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function idPattern(id) {
  return `(?<![\\p{L}\\p{N}_-])${regexEscape(id)}(?![\\p{L}\\p{N}_-])`;
}
export function reasonMentions(reason, id) {
  return new RegExp(idPattern(id), 'u').test(String(reason || ''));
}
export function displayReviewReason(assignment, reason) {
  const rows = (assignment.rubric || []).filter(r => /[A-Za-z]/.test(r.id) && /\d|[_-]/.test(r.id));
  if (!rows.length) return String(reason || '');
  const byId = new Map(rows.map(r => [r.id, criterionLabel(assignment, r.id)]));
  const ids = [...byId.keys()].sort((a,b) => b.length-a.length).map(regexEscape).join('|');
  return String(reason || '').replace(new RegExp(`(?<![\\p{L}\\p{N}_-])(?:Câu\\s+)?(${ids})(?![\\p{L}\\p{N}_-])`, 'gu'), (_, id) => byId.get(id));
}
export const ALLOWED_SCORE_STEPS = [0.05, 0.1, 0.2, 0.25, 0.5, 1];
export function normalizeScoreStep(step) {
  const n = Number(step);
  return ALLOWED_SCORE_STEPS.includes(n) ? n : 0.25;
}
export function validScoreStep(value, step = 0.25) {
  if (value === null || value === '' || !Number.isFinite(Number(value))) return false;
  const s = normalizeScoreStep(step);
  const ratio = Number(value) / s;
  return Math.abs(ratio - Math.round(ratio)) < 1e-6;
}
export const quarterScore = value => validScoreStep(value, 0.25);

export function isStemAssignment(a) {
  if (!a || typeof a !== 'object') return true;
  if (a.subject_group === 'humanities' || a.subject_group === 'language') return false;
  if (a.subject_group === 'stem') return true;
  const label = `${a.teaching_scope?.subject || ''} ${a.grade || ''} ${a.title || ''}`.toLocaleLowerCase('vi');
  if (/(?:toán|khtn|khoa học tự nhiên|vật lý|vật lí|\blý\b|\blí\b|hóa học|\bhóa\b|sinh học|tin học)/iu.test(label)) {
    return true;
  }
  if (/(?:ngữ văn|\bvăn\b|lịch sử|\bsử\b|địa lý|địa lí|\bđịa\b|gdcd|giáo dục công dân|kinh tế và pháp luật|ktpl|tiếng anh|ngoại ngữ|english|âm nhạc|mĩ thuật|hoạt động trải nghiệm)/iu.test(label)) {
    return false;
  }
  return true;
}

export function reviewStatus(row, max, flagged, blind = false, step = 0.25) {
  if (blind) return 'neutral';
  if (flagged || !validScoreStep(row?.score, step) || Number(row.score) < 0 || Number(row.score) > Number(max)) return 'pending';
  return Number(row.score) === Number(max) ? 'correct' : 'incorrect';
}
export function questionGroups(assignment) {
  const groups = new Map();
  for (const q of assignment.questions || []) groups.set(q.id, {id:q.id, question:q, rows:[]});
  (assignment.rubric || []).forEach((row, index) => {
    const id = row.question_id || 'ALL';
    if (!groups.has(id)) groups.set(id, {id, question:null, rows:[]});
    groups.get(id).rows.push({row,index});
  });
  return [...groups.values()].filter(g => g.rows.length);
}

// Display only: retain independent criterion records and their original text.
// Order by verified source positions if available; otherwise keep rubric order.
export function mergeEvidence(entries) {
  const lines = [];
  for (const entry of entries) {
    const occurrences = new Map();
    String(entry.evidence || '').split(/\r?\n/).forEach((raw,i)=>{
      const value=raw.trim(); if(!value)return;
      const occurrence=(occurrences.get(value)||0)+1; occurrences.set(value,occurrence);
      const pos=entry.positions?.[i];
      const position=Number.isSafeInteger(pos)&&pos>=0?pos:null;
      const source=String(entry.source||'current');
      const spans=(entry.spans||[]).flatMap(x=>typeof x==='string'?x.split(/\r?\n/):[]).filter(x=>x&&value.includes(x));
      // Do not deduplicate across different original submissions or distinct known positions.
      const same=lines.find(l=>l.source===source&&l.value===value&&l.occurrence===occurrence&&(position===null||l.position===null||l.position===position));
      if(same){same.spans=[...new Set([...same.spans,...spans])];if(same.position===null)same.position=position;return;}
      lines.push({value,source,position,occurrence,spans:[...new Set(spans)]});
    });
  }
  // Remove exact contained excerpts only where unique verified positions establish overlap.
  const removed=new Set();
  for(const l of lines){
    const container=lines.filter(other=>l.source===other.source&&l.position!==null&&other.position!==null&&other.value.length>l.value.length&&l.position>=other.position&&other.value.slice(l.position-other.position,l.position-other.position+l.value.length)===l.value).sort((a,b)=>b.value.length-a.value.length)[0];
    if(container){container.spans.push(...l.spans);removed.add(l);}
  }
  const keep=lines.filter(l=>!removed.has(l));
  // Keep source groups separate. If only some positions are available, do not guess the rest.
  const sources=[...new Set(keep.map(l=>l.source))];
  return sources.flatMap(source=>{
    const list=keep.filter(l=>l.source===source);
    if(list.every(l=>l.position!==null))list.sort((a,b)=>a.position-b.position);
    return list;
  });
}

export function markedEvidenceHTML(value, spans, escape) {
  const ranges=[];
  for(const span of new Set(spans||[])){
    if(typeof span!=='string'||!span)continue;
    let at=value.indexOf(span);
    // An ambiguous repeated substring is not safe to highlight.
    if(at<0||value.indexOf(span,at+1)>=0)continue;
    ranges.push([at,at+span.length]);
  }
  ranges.sort((a,b)=>a[0]-b[0]);
  const merged=[];
  for(const range of ranges){const last=merged.at(-1);if(last&&range[0]<=last[1])last[1]=Math.max(last[1],range[1]);else merged.push(range);}
  const parentHasMath = hasMath(value) || /\\frac\s*\{/.test(String(value || ''));
  let cursor=0,html='';
  for(const [a,b] of merged){html+=renderMathOrEscape(value.slice(cursor,a),escape,parentHasMath)+`<mark class="review-error-span">${renderMathOrEscape(value.slice(a,b),escape,parentHasMath)}</mark>`;cursor=b;}
  return html+renderMathOrEscape(value.slice(cursor),escape,parentHasMath);
}

function normQuestionToken(raw) {
  return String(raw || '')
    .toLocaleLowerCase('vi')
    .replace(/^(?:[*•+\-\s])*(?:câu|bài|phần|question|ý)\s*/iu, '')
    .replace(/\(tiếp[^)]*\)/giu, '')
    .replace(/[.:)\]\s]+$/g, '')
    .replace(/\s+/g, '')
    .trim();
}

export function matchSegmentQuestionId(labelOrText, assignment = {}) {
  const groups = questionGroups(assignment);
  if (!groups.length) return '';
  const lines = String(labelOrText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 10);
  if (!lines.length) return '';

  const resolveToken = (rawTok) => {
    const token = normQuestionToken(rawTok);
    if (!token) return '';
    const exact = groups.find(g => normQuestionToken(g.id) === token);
    if (exact) return exact.id;
    const baseNum = token.match(/^\d+/)?.[0] || '';
    if (baseNum) {
      const prefixMatch = groups.find(g => {
        const gt = normQuestionToken(g.id);
        return gt === baseNum || gt.startsWith(baseNum + '.') || (/^\d+[a-z]/.test(gt) && gt.startsWith(baseNum));
      });
      if (prefixMatch) return prefixMatch.id;
    }
    return '';
  };

  for (const line of lines) {
    const m = line.match(/(?:^|[\s&,+\-•*:(/|])(?:câu|bài|phần|question|ý)\s*([0-9]+(?:\s*[.,]?\s*[a-z])?|[ivx]+)\b/iu);
    if (m) {
      const hit = resolveToken(m[1]);
      if (hit) return hit;
    }
  }
  return resolveToken(lines[0]);
}

function sanitizeSegmentLabel(rawLabel) {
  const s = String(rawLabel || '').replace(/\s+/g, ' ').trim();
  return s.replace(/^((?:Câu|Bài|Phần|Question)\s*\d+)\s*[.,]\s*[A-ZÀ-Ỹ]$/u, '$1');
}

export function buildAlignedOcrPages(ocrSnapshot, pageCount = 1, assignment = {}) {
  const totalPages = Math.max(1, Number(pageCount) || 1);
  const pages = Array.from({ length: totalPages }, (_, i) => ({ page: i + 1, segments: [] }));
  if (!ocrSnapshot || typeof ocrSnapshot !== 'object') return pages;

  const rawSegs = Array.isArray(ocrSnapshot.segments) ? ocrSnapshot.segments : [];
  if (rawSegs.length > 0 && (!ocrSnapshot.edited_by_teacher || ocrSnapshot.segments_synced)) {
    rawSegs.forEach((seg, idx) => {
      const txt = String(seg?.text || '').trim();
      if (!txt) return;
      const p = Math.min(totalPages, Math.max(1, Math.round(Number(seg.page) || 1)));
      const yNum = Number(seg.y_pct);
      const y_pct = Number.isFinite(yNum) ? Math.max(0, Math.min(96, Math.round(yNum))) : null;
      const label = sanitizeSegmentLabel(seg.label || '');
      const questionId = matchSegmentQuestionId(label, assignment) || matchSegmentQuestionId(txt, assignment);
      pages[p - 1].segments.push({ page: p, y_pct, label, text: txt, questionId, _idx: idx });
    });
    for (const pg of pages) {
      pg.segments.sort((a, b) => ((a.y_pct ?? 999) - (b.y_pct ?? 999)) || (a._idx - b._idx));
      pg.segments.forEach(s => { delete s._idx; });
    }
    if (pages.some(pg => pg.segments.length)) return pages;
  }

  const trans = String(ocrSnapshot.transcription || '');
  if (!trans.trim()) return pages;

  // Build anchor lookup from previous segments (preserves visual coordinates after teacher edits text)
  const anchorByKey = new Map();
  for (const seg of rawSegs) {
    const key = normQuestionToken(seg?.label || seg?.text || '');
    if (key && !anchorByKey.has(key)) {
      anchorByKey.set(key, {
        page: Math.min(totalPages, Math.max(1, Math.round(Number(seg.page) || 1))),
        y_pct: Number.isFinite(Number(seg.y_pct)) ? Math.max(0, Math.min(96, Math.round(Number(seg.y_pct)))) : null,
      });
    }
  }

  const lines = trans.split(/\r?\n/);
  const blocks = [];
  let explicitPage = null;
  let current = null;

  const flush = () => {
    if (current && current.lines.some(l => l.trim())) {
      blocks.push({
        explicitPage: current.explicitPage,
        startLine: current.startLine,
        label: current.label,
        text: current.lines.join('\n').trim(),
      });
    }
    current = null;
  };

  lines.forEach((line, lineIdx) => {
    const pageMatch = line.match(/^\s*\[?\s*(?:Trang|Page)\s*(\d+)\s*\]?\s*:?\s*(.*)$/iu);
    if (pageMatch) {
      flush();
      explicitPage = Math.min(totalPages, Math.max(1, Number(pageMatch[1]) || 1));
      const rest = (pageMatch[2] || '').trim();
      if (rest) {
        current = { explicitPage, startLine: lineIdx, label: '', lines: [rest] };
      }
      return;
    }
    const qMatch = line.match(
      /^\s*(?:[*•+\-]\s*)?((?:câu|Câu|CÂU|bài|Bài|BÀI|phần|Phần|PHẦN|question|Question|QUESTION)\s*(?:[0-9]+(?:[a-z](?![\p{L}\p{N}])|\s*[.,]\s*[a-z](?=\s*[).:]|\s|$))?|[IVX]+))(?![\p{L}\p{N}])/u,
    );
    if (qMatch) {
      flush();
      const label = sanitizeSegmentLabel(qMatch[1]);
      current = { explicitPage, startLine: lineIdx, label, lines: [line] };
      return;
    }
    if (!current) {
      current = { explicitPage, startLine: lineIdx, label: '', lines: [line] };
    } else {
      current.lines.push(line);
    }
  });
  flush();

  const totalLines = Math.max(1, lines.length);
  const hasAnyExplicitPage = blocks.some(b => b.explicitPage != null);

  blocks.forEach((b, idx) => {
    const key = normQuestionToken(b.label || b.text);
    const savedAnchor = key ? anchorByKey.get(key) : null;
    let page = b.explicitPage ?? savedAnchor?.page ?? null;
    let y_pct = savedAnchor?.y_pct ?? null;

    if (page == null) {
      if (totalPages === 1) {
        page = 1;
        y_pct = idx === 0 ? 2 : Math.min(90, Math.round((b.startLine / totalLines) * 86));
      } else {
        const ratio = b.startLine / totalLines;
        const scaled = ratio * totalPages;
        page = Math.min(totalPages, Math.max(1, Math.floor(scaled) + 1));
        y_pct = idx === 0 ? 2 : Math.min(88, Math.max(2, Math.round((scaled - Math.floor(scaled)) * 84)));
      }
    } else if (y_pct == null && hasAnyExplicitPage) {
      const samePageBlocks = blocks.filter(x => x.explicitPage === page);
      const posInPage = samePageBlocks.indexOf(b);
      y_pct = posInPage <= 0 ? 2 : Math.min(86, Math.round((posInPage / Math.max(1, samePageBlocks.length)) * 82));
    }

    const questionId = matchSegmentQuestionId(b.label || b.text, assignment);
    pages[page - 1].segments.push({
      page,
      y_pct,
      label: b.label,
      text: b.text,
      questionId,
    });
  });

  return pages;
}

function findSpanRanges(chunk, part) {
  const trimmed = String(part || '').trim();
  if (trimmed.length < 2) return [];
  const hits = [];
  let idx = chunk.indexOf(trimmed);
  while (idx >= 0) {
    hits.push([idx, idx + trimmed.length]);
    idx = chunk.indexOf(trimmed, idx + trimmed.length);
  }
  if (hits.length === 1 || (hits.length > 1 && trimmed.length >= 5)) return hits;
  if (hits.length === 0 && trimmed.length >= 4) {
    // Whitespace-flexible match around operators (=, /, *, +, -, :) when OCR spacing differs slightly
    const tokens = trimmed.split(/\s+/).filter(Boolean).map(t =>
      regexEscape(t).replace(/(\\[*+]|[=/\-:])/g, '\\s*$1\\s*')
    );
    if (tokens.length) {
      try {
        const rx = new RegExp(tokens.join('\\s+'), 'gu');
        const rxHits = [...chunk.matchAll(rx)].map(m => [m.index, m.index + m[0].length]);
        if (rxHits.length === 1 || (rxHits.length > 1 && trimmed.length >= 6)) return rxHits;
      } catch {}
    }
  }
  return [];
}

export function renderAnnotatedOcrHTML(value, { errorSpans = [], suspectItems = [] } = {}, escape) {
  const raw = String(value || '');
  if (!raw) return '';
  const parentHasMath = hasMath(raw) || /\\frac\s*\{/.test(raw);
  const tokenRx = /(\[ĐÃ GẠCH BỎ:\s*[^\]]+\]|\[không rõ\]|\[\?\s*[^|\]]+?(?:\s*\|\s*[^\]]+?)?\s*\])/giu;
  const parts = raw.split(tokenRx);

  const normErrors = (errorSpans || []).map(item =>
    typeof item === 'string' ? { text: item, reason: 'Vị trí sai trong bài làm' } : item
  ).filter(x => x && typeof x.text === 'string' && x.text.trim());

  const normSuspects = (suspectItems || []).map(item =>
    typeof item === 'string' ? { text: item, reason: 'Nội dung nghi ngờ / cần giáo viên kiểm tra ảnh gốc' } : item
  ).filter(x => x && typeof x.text === 'string' && x.text.trim());



  return parts.map((chunk) => {
    if (!chunk) return '';
    const crossedMatch = chunk.match(/^\[ĐÃ GẠCH BỎ:\s*([^\]]+)\]$/iu);
    if (crossedMatch) {
      return `<del class="ht-crossed-out" title="Phần học sinh đã gạch bỏ (không tính vào bài làm)">${renderMathOrEscape(crossedMatch[1], escape, parentHasMath)}</del>`;
    }
    if (/^\[không rõ\]$/iu.test(chunk)) {
      return `<span class="ht-unclear-tag" data-edit-snippet="[không rõ]" title="⚠ Chỗ mờ hoặc khó đọc trên ảnh — nhấp để sửa trực tiếp ô này">[không rõ]</span>`;
    }
    const inlineUncMatch = chunk.match(/^\[\?\s*([^|\]]+?)(?:\s*\|\s*([^\]]+?))?\s*\]$/u);
    if (inlineUncMatch) {
      const optA = String(inlineUncMatch[1] || '').trim();
      const optB = inlineUncMatch[2] !== undefined ? String(inlineUncMatch[2] || '').trim() : '';
      if (optB) {
        const tip = `⚠ AI phân vân giữa "${optA}" và "${optB}" — Nhấp để chọn nhanh 1 chạm hoặc sửa`;
        return `<mark class="review-suspect-span ht-ocr-lowconf-span has-alt" data-raw-tag="${escape(chunk)}" data-opt-a="${escape(optA)}" data-opt-b="${escape(optB)}" data-edit-snippet="${escape(chunk)}" title="${escape(tip)}">${renderMathOrEscape(optA, escape, true)}<span class="ht-alt-choice"> | ${renderMathOrEscape(optB, escape, true)}?</span></mark>`;
      }
      const tip = `⚠ Độ tin cậy OCR thấp ("${optA}") — Nhấp để đối chiếu ảnh hoặc sửa ngay ô này`;
      return `<mark class="review-suspect-span ht-ocr-lowconf-span" data-raw-tag="${escape(chunk)}" data-opt-a="${escape(optA)}" data-edit-snippet="${escape(chunk)}" title="${escape(tip)}">${renderMathOrEscape(optA, escape, true)}</mark>`;
    }
    if (!normErrors.length && !normSuspects.length) return renderMathOrEscape(chunk, escape, parentHasMath);

    const kinds = new Uint8Array(chunk.length); // 0=plain, 1=suspect, 3=error
    const reasons = new Array(chunk.length).fill('');

    for (const sus of normSuspects) {
      for (const line of sus.text.split(/\r?\n/)) {
        for (const [a, b] of findSpanRanges(chunk, line)) {
          for (let i = a; i < b; i++) {
            if (kinds[i] < 1) {
              kinds[i] = 1;
              reasons[i] = sus.reason || 'Cần giáo viên đối chiếu ảnh gốc';
            }
          }
        }
      }
    }
    for (const err of normErrors) {
      for (const line of err.text.split(/\r?\n/)) {
        for (const [a, b] of findSpanRanges(chunk, line)) {
          for (let i = a; i < b; i++) {
            kinds[i] = 3;
            reasons[i] = err.reason || 'Vị trí sai trong bài làm';
          }
        }
      }
    }

    let html = '';
    let start = 0;
    while (start < chunk.length) {
      const k = kinds[start];
      const r = reasons[start];
      let end = start + 1;
      while (end < chunk.length && kinds[end] === k && (k === 0 || reasons[end] === r)) end++;
      const rawSlice = chunk.slice(start, end);
      const seg = renderMathOrEscape(rawSlice, escape, parentHasMath);
      if (k === 3) {
        html += `<mark class="review-error-span"${r ? ` title="${escape(r)}"` : ''}>${seg}</mark>`;
      } else if (k === 1) {
        html += `<mark class="review-suspect-span" title="${escape(r)}">${seg}</mark>`;
      } else {
        html += seg;
      }
      start = end;
    }
    return html;
  }).join('');
}
