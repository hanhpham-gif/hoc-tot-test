// Offline zero-CDN mathematical & KHTN formula renderer (XSS-safe).
import { esc } from './dom.js';

const SYMBOLS = [
  ['\\leftrightarrow', '↔'],
  ['\\Rightarrow', '⇒'],
  ['\\rightarrow', '→'],
  ['\\leftarrow', '←'],
  ['\\to', '→'],
  ['\\times', '×'],
  ['\\cdot', '·'],
  ['\\div', '÷'],
  ['\\pm', '±'],
  ['\\mp', '∓'],
  ['\\leq', '≤'],
  ['\\le', '≤'],
  ['\\geq', '≥'],
  ['\\ge', '≥'],
  ['\\neq', '≠'],
  ['\\ne', '≠'],
  ['\\approx', '≈'],
  ['\\equiv', '≡'],
  ['\\infty', '∞'],
  ['\\circ', '°'],
  ['\\degree', '°'],
  ['\\Delta', 'Δ'],
  ['\\Omega', 'Ω'],
  ['\\Sigma', 'Σ'],
  ['\\alpha', 'α'],
  ['\\beta', 'β'],
  ['\\gamma', 'γ'],
  ['\\delta', 'δ'],
  ['\\lambda', 'λ'],
  ['\\mu', 'μ'],
  ['\\pi', 'π'],
  ['\\rho', 'ρ'],
  ['\\sigma', 'σ'],
  ['\\theta', 'θ'],
  ['\\varphi', 'φ'],
  ['\\phi', 'φ'],
  ['\\omega', 'ω'],
  ['\\left(', '('],
  ['\\right)', ')'],
  ['\\left[', '['],
  ['\\right]', ']'],
  ['\\left|', '|'],
  ['\\right|', '|'],
  ['\\,', ' '],
  ['\\;', ' '],
  ['\\:', ' '],
  ['\\!', ''],
  ['\\%', '%'],
];

function readGroup(src, pos) {
  while (pos < src.length && src[pos] === ' ') pos++;
  if (pos >= src.length) return ['', pos];
  if (src[pos] === '{') {
    let depth = 0, start = pos + 1, i = pos;
    while (i < src.length) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') {
        depth--;
        if (depth === 0) return [src.slice(start, i), i + 1];
      }
      i++;
    }
    return [src.slice(start), src.length];
  }
  if (src[pos] === '\\') {
    const m = src.slice(pos).match(/^\\[A-Za-z]+/);
    if (m) return [m[0], pos + m[0].length];
  }
  return [src[pos], pos + 1];
}

function renderLatexExpr(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  let out = '';
  let i = 0;
  while (i < s.length) {
    if (s.startsWith('\\frac', i) && !/[A-Za-z]/.test(s[i + 5] || '')) {
      const [num, p1] = readGroup(s, i + 5);
      const [den, p2] = readGroup(s, p1);
      out += `<span class="m-frac"><span class="m-num">${renderLatexExpr(num)}</span><span class="m-den">${renderLatexExpr(den)}</span></span>`;
      i = p2;
      continue;
    }
    if (s.startsWith('\\sqrt', i) && !/[A-Za-z]/.test(s[i + 5] || '')) {
      const [rad, p1] = readGroup(s, i + 5);
      out += `<span class="m-sqrt"><span class="m-rad-sign">√</span><span class="m-rad">${renderLatexExpr(rad)}</span></span>`;
      i = p1;
      continue;
    }
    const textCmd = s.slice(i).match(/^\\(?:text|mathrm|mathbf|operatorname)\b/);
    if (textCmd) {
      const [inner, p1] = readGroup(s, i + textCmd[0].length);
      out += `<span class="m-text">${esc(inner)}</span>`;
      i = p1;
      continue;
    }
    if (s[i] === '^') {
      const [sup, p1] = readGroup(s, i + 1);
      if (sup.trim() === '\\circ' || sup.trim() === '\\degree') out += '°';
      else out += `<sup>${renderLatexExpr(sup)}</sup>`;
      i = p1;
      continue;
    }
    if (s[i] === '_') {
      const [sub, p1] = readGroup(s, i + 1);
      out += `<sub>${renderLatexExpr(sub)}</sub>`;
      i = p1;
      continue;
    }
    if (s[i] === '\\') {
      let matched = false;
      for (const [cmd, sym] of SYMBOLS) {
        if (s.startsWith(cmd, i)) {
          const nextCh = s[i + cmd.length] || '';
          if (/[A-Za-z]$/.test(cmd) && /[A-Za-z]/.test(nextCh)) continue;
          out += sym;
          i += cmd.length;
          matched = true;
          break;
        }
      }
      if (matched) continue;
      // Unknown command: drop backslash if alphabetic, else keep char
      const unk = s.slice(i).match(/^\\([A-Za-z]+)/);
      if (unk) {
        out += esc(unk[1]);
        i += unk[0].length;
        continue;
      }
    }
    if (s[i] === '{' || s[i] === '}') {
      i++;
      continue;
    }
    out += esc(s[i]);
    i++;
  }
  return out;
}

const BARE_LATEX_RE = /\\(?:frac\{[^{}]+\}\{[^{}]+\}|sqrt\{[^{}]+\}|(?:text|mathrm|mathbf|operatorname)\{[^{}]*\}|times|cdot|div|pm|leq|le|geq|ge|neq|ne|approx|rightarrow|leftrightarrow|Rightarrow|Delta|Omega|alpha|beta|gamma|pi|rho|lambda|mu|circ|degree)\b(?:\{[^{}]+\})*/g;

function renderPlainWithBareLatex(chunk) {
  if (!chunk || !chunk.includes('\\')) return esc(chunk);
  let out = '';
  let i = 0;
  while (i < chunk.length) {
    if (chunk.startsWith('\\frac', i) && !/[A-Za-z]/.test(chunk[i + 5] || '')) {
      const [num, p1] = readGroup(chunk, i + 5);
      const [den, p2] = readGroup(chunk, p1);
      out += `<span class="math-inline"><span class="m-frac"><span class="m-num">${renderLatexExpr(num)}</span><span class="m-den">${renderLatexExpr(den)}</span></span></span>`;
      i = p2;
      continue;
    }
    if (chunk.startsWith('\\sqrt', i) && !/[A-Za-z]/.test(chunk[i + 5] || '')) {
      const [rad, p1] = readGroup(chunk, i + 5);
      out += `<span class="math-inline"><span class="m-sqrt"><span class="m-rad-sign">√</span><span class="m-rad">${renderLatexExpr(rad)}</span></span></span>`;
      i = p1;
      continue;
    }
    BARE_LATEX_RE.lastIndex = i;
    const m = BARE_LATEX_RE.exec(chunk);
    if (m && m.index === i) {
      out += `<span class="math-inline">${renderLatexExpr(m[0])}</span>`;
      i = BARE_LATEX_RE.lastIndex;
      continue;
    }
    out += esc(chunk[i]);
    i++;
  }
  return out;
}

export function hasMath(text) {
  const s = String(text || '');
  return /\$\$[^$]+\$\$|\$[^$\n]+\$/.test(s) || /\\(?:frac|sqrt|cdot|times|div|text|Delta|Omega)\b/.test(s);
}

export function renderMath(text) {
  const s = String(text ?? '');
  if (!s) return '';
  if (!s.includes('$')) return renderPlainWithBareLatex(s);
  const parts = [];
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let last = 0, m;
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) parts.push(renderPlainWithBareLatex(s.slice(last, m.index)));
    if (m[1] !== undefined) {
      parts.push(`<span class="math-block">${renderLatexExpr(m[1])}</span>`);
    } else {
      const inner = m[2];
      // Avoid accidental currency like "$5 ... $10" spanning plain prose
      if (/^\s*$/.test(inner)) parts.push(esc(m[0]));
      else parts.push(`<span class="math-inline">${renderLatexExpr(inner)}</span>`);
    }
    last = re.lastIndex;
  }
  if (last < s.length) parts.push(renderPlainWithBareLatex(s.slice(last)));
  return parts.join('');
}
