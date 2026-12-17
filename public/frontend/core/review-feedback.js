import { renderMath } from './math-render.js';

// Presentation only. Never infer a mistake from the score, nor change saved text.
// Mask math and numeric decimals while finding prose boundaries, preserving indices.
export function feedbackSegments(value) {
  const text=String(value??'');
  const mask=text.replace(/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g,m=>' '.repeat(m.length))
    .replace(/\d[.,]\d/g,m=>m.replace(/[.,]/,' '));
  const cuts=new Set([0,text.length]);
  const boundaries=/[.!?;](?=\s|$)|\n|(?:,\s*|\s+)(?=(?:tuy nhiên\b|nhưng\b|mặc dù\b|song\s|(?:và\s+)?(?:em\s+)?(?:chưa|thiếu|sai|nhầm|không đạt)\s))/giu;
  for(const m of mask.matchAll(boundaries))cuts.add(m.index+m[0].length);
  // Never cut inside a formula (the mask can otherwise look like whitespace).
  const math=[...text.matchAll(/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g)].map(m=>[m.index,m.index+m[0].length]);
  const ordered=[...cuts].filter(p=>!math.some(([a,b])=>p>a&&p<b)).sort((a,b)=>a-b);
  const explicit=/(?:^|[^\p{L}])(?:lưu ý lỗi kéo theo|lỗi kéo theo|lỗi (?:sai|tính toán|đơn vị|lập luận)|chưa (?:viết|ghi|đổi|nêu|trình bày|đúng|chính xác|đầy đủ|hợp lý|hợp lệ|đạt|thực hiện|giải thích|xác định|tính|có|chứng minh|chặt chẽ)|thiếu(?:\s|$)|sai (?:dấu|phép|công thức|biểu thức|đơn vị|kết quả|số liệu|bản chất|kiến thức|phương pháp|lập luận|quy tắc|ở|do|vì)|(?:bị|là|đã|viết|tính|đổi|chọn|làm|kết luận|so sánh) sai(?:\s|[,.!?;)]|$)|nhầm(?:\s|$)|không (?:phải|đúng|chính xác|hợp lệ|đạt|phù hợp|có căn cứ|bằng|thỏa mãn|được điểm)|mất\s+\d|trừ\s+\d)/iu;
  return ordered.slice(0,-1).map((start,i)=>{
    const chunk=text.slice(start,ordered[i+1]);
    const prose=mask.slice(start,ordered[i+1]);
    // Do not turn a statement that explicitly denies a fault into an error.
    const relevant=prose.replace(/không\s+(?:mắc|có|bị)\s+lỗi[^.!?;\n]*/giu,'').replace(/không\s+(?:viết|tính|làm)\s+sai[^.!?;\n]*/giu,'').replace(/không\s+thiếu\b/giu,'');
    return {text:chunk,error:explicit.test(relevant)};
  });
}

export function renderReviewFeedback(value) {
  return feedbackSegments(value).map(({text,error})=>error?`<span class="review-feedback-error">${renderMath(text)}</span>`:renderMath(text)).join('');
}
