import { hasMath, renderMath } from '../core/math-render.js';
import {$,$$,esc,num} from '../core/dom.js';
import {api} from '../core/api.js';
import {portalURL} from '../core/portal.js';
import {field,textarea,options,notice} from '../core/ui.js';
import {rubricRow,readRubricForCard,composeAnswerKey} from './assignments.js';

export function parseYouTubeInfo(url) {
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
  } catch { return null; }
}
export function linkPreviewHTML(url, title = '') {
  const yt = parseYouTubeInfo(url);
  if (!yt) return '';
  return `<div class="q-yt-preview"><img src="https://i.ytimg.com/vi/${encodeURIComponent(yt.id)}/hqdefault.jpg" alt="${esc(title || 'Video YouTube')}"><span class="q-yt-badge">▶ YouTube${yt.start ? ` · ${yt.start}s` : ''}</span></div>`;
}
export const materialKinds={question:'Tệp đề bài',guide:'Tệp hướng dẫn chấm',lesson:'Tài liệu bài học cho AI'};
export function materialEditor(details={}) {
  return Object.entries(materialKinds).map(([p,title])=>`<section class="source-box"><label for="source-${p}">${title}</label><input type="file" id="source-${p}" data-source="${p}" accept=".doc,.docx,.pdf,.png,.jpg,.jpeg,.webp" multiple><small>Word, PDF hoặc ảnh · tối đa 6 MB/tệp. ${p==='question'?'Chỉ đính kèm bản đề dành cho học sinh, không chứa đáp án.':'Chỉ giáo viên xem tài liệu này.'}</small><div id="source-list-${p}">${materialList(details[p]||[],p)}</div></section>`).join('');
}
function materialList(items,purpose) {
  return items.map(f=>`<div class="row source-file"><span class="source-name">${esc(f.name)} · ${num(f.size/1024)} KB</span><a href="${portalURL('/api/materials/'+encodeURIComponent(f.id))}" target="_blank" rel="noopener">Tải xem</a><button type="button" class="mini-action" data-remove-material="${esc(f.id)}" data-purpose="${purpose}">Bỏ</button></div>`).join('');
}
export function bindMaterials(details,changed) {
  const bindRemove=()=>$$('[data-remove-material]').forEach(b=>b.onclick=()=>{
    const p=b.dataset.purpose;details[p]=(details[p]||[]).filter(f=>f.id!==b.dataset.removeMaterial);
    $('#source-list-'+p).innerHTML=materialList(details[p],p);bindRemove();changed();
  });
  bindRemove();
  $$('[data-source]').forEach(input=>input.onchange=async()=>{
    const p=input.dataset.source;const selected=[...input.files];input.disabled=true;
    try {
      for(const f of selected) {
        if(f.size>6*1024*1024)throw Error('Tệp '+f.name+' lớn hơn 6 MB.');
        if((details[p]||[]).length>=8 || Object.values(details).flat().length>=12)throw Error('Tối đa 8 tệp mỗi loại, 12 tệp mỗi đề.');
        if(Object.values(details).flat().reduce((n,f)=>n+f.size,0)+f.size>10*1024*1024)throw Error('Tổng tài liệu cho một đề tối đa 10 MB.');
        const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('Không đọc được '+f.name));r.readAsDataURL(f);});
        const result=await api('/api/materials',{name:f.name,purpose:p,base64:data});
        if($('#source-'+p)!==input)return;
        (details[p]||=[]).push(result.material);
        $('#source-list-'+p).innerHTML=materialList(details[p],p);bindRemove();changed();
      }
      notice('assignment-notice','Đã lưu tệp. Bấm Đọc đề và hướng dẫn từ tệp bằng AI để xử lý nội dung.');
    } catch(e){notice('assignment-notice',e.message,true);}
    finally{input.disabled=false;input.value='';}
  });
}
function editableRichField(cls, ariaLabel, value, placeholder='', isRequired=false) {
  const hasVal=Boolean(String(value||'').trim());
  const reqAttr=isRequired?' required':'';
  const phAttr=placeholder?` placeholder="${esc(placeholder)}"`:'';
  return `<div class="rich-field"><div class="math-display prewrap${hasVal?'':' hidden'}" tabindex="0" role="button" title="Nhấn vào đây để chỉnh sửa">${hasVal?renderMath(value):''}</div><textarea class="${cls}${hasVal?' hidden':''}" aria-label="${esc(ariaLabel)}" maxlength="15000"${phAttr}${reqAttr}>${esc(value||'')}</textarea></div>`;
}
const HINT_GROUP_META = [
  ['support', 'Đạt trở xuống'],
  ['standard', 'Khá trở lên'],
];
function compactMathField(cls, attrs, value, placeholder, maxlength = 600) {
  const hasVal = Boolean(String(value || '').trim());
  return `<div class="rich-field rich-field-compact"><div class="math-display prewrap${hasVal ? '' : ' hidden'}" tabindex="0" role="button" title="Nhấn vào đây để chỉnh sửa">${hasVal ? renderMath(value) : ''}</div><textarea class="${cls}${hasVal ? ' hidden' : ''}" ${attrs} maxlength="${maxlength}" rows="2" placeholder="${esc(placeholder)}">${esc(value || '')}</textarea></div>`;
}
function questionHintsEditor(hbg = null) {
  const obj = hbg && typeof hbg === 'object' ? hbg : {};
  const hasAny = HINT_GROUP_META.some(([g]) => Array.isArray(obj[g]) && obj[g].some(Boolean));
  return `<details class="question-hints-details${hasAny ? ' has-hints' : ''}">
    <summary class="small"><strong>Gợi ý câu hỏi theo 2 nhóm trình độ</strong> <span class="muted">(${hasAny ? 'nhấn để xem, chỉnh sửa &amp; duyệt' : 'chưa có — có thể nhập tay hoặc bấm AI tạo gợi ý'})</span></summary>
    <div class="q-hint-tabs" role="tablist">${HINT_GROUP_META.map(([g, label], idx) =>
      `<button type="button" class="q-hint-tab${idx === 0 ? ' active' : ''}" data-hint-tab="${g}" role="tab" aria-selected="${idx === 0 ? 'true' : 'false'}">${label}</button>`
    ).join('')}</div>
    ${HINT_GROUP_META.map(([g, label], idx) => {
      const arr = Array.isArray(obj[g]) ? obj[g] : [];
      return `<div class="q-hint-panel${idx === 0 ? '' : ' hidden'}" data-hint-panel="${g}">
        ${[0, 1].map((lvl) => `<div class="q-hint-field"><span class="small muted">Nhóm ${label} · Mức ${lvl + 1}</span>
          ${compactMathField('q-hint-input', `data-group="${g}" data-level="${lvl + 1}"`, arr[lvl] || '', `Nhập gợi ý mức ${lvl + 1} cho nhóm ${label} (không lộ đáp số)…`, 600)}
        </div>`).join('')}
      </div>`;
    }).join('')}
  </details>`;
}
export function questionRow(q={id:'ALL',text:'',answer_key:'',grading_notes:'',points:''}, highlighted=false, qRubric=[]) {
  const rows=qRubric?.length?qRubric:[{
    id:`C${q.id||'1'}_01`,
    question_id:q.id||'ALL',
    criterion:q.answer_key||'',
    max_points:Number(q.points)>0?Number(q.points):1,
    curriculum_ids:[],
  }];
  const total=Math.round(rows.reduce((s,r)=>s+(Number(r.max_points??r.points)||0),0)*1000)/1000;
  const pts=total>0?total:(q.points!=null&&q.points!==''?q.points:'');
  const notes=q.grading_notes||'';
  return `<article class="question-editor${highlighted?' ai-updated':''}">
    <div class="row question-editor-head">
      <label>Mã câu <input class="question-id" aria-label="Mã câu hỏi" value="${esc(q.id)}" maxlength="40" pattern="[A-Za-z0-9._-]+" required></label>
      <label>Điểm câu <input class="question-points" type="number" min="0" max="100" step="0.25" value="${esc(pts)}" placeholder="Tự cộng" aria-label="Điểm câu hỏi" readonly></label>
      <span class="space"></span>
      <button type="button" class="mini-action remove-question">Xóa câu</button>
    </div>
    <div class="question-prompt-box">
      <label>Nội dung câu hỏi</label>
      ${editableRichField('question-text','Nội dung câu hỏi',q.text,'Nhập nội dung câu hỏi…',true)}
      <div class="q-media-editor">
        <div class="row" style="gap:6px;flex-wrap:wrap;align-items:center">
          <button type="button" class="btn compact q-add-img-btn">🖼️ Thêm ảnh minh họa</button>
          <input type="file" class="q-img-file" accept="image/jpeg,image/png,image/webp" hidden>
          <button type="button" class="btn compact q-add-link-btn">🎬 Thêm link video / tài liệu</button>
          <span class="small muted">(tối đa 3 ảnh &amp; 3 liên kết/câu)</span>
        </div>
        <div class="q-img-list">${(q.images||[]).map(img=>`<div class="q-img-chip" data-img-id="${esc(img.id)}" data-img-name="${esc(img.name||'Hình minh họa')}"><img src="${portalURL('/api/materials/'+encodeURIComponent(img.id))}" alt="${esc(img.name||'Hình')}" class="q-img-thumb"><input type="text" class="q-img-caption" value="${esc(img.caption||'')}" placeholder="Chú thích ảnh (tùy chọn)" maxlength="300"><button type="button" class="mini-action q-remove-media" aria-label="Xóa ảnh">×</button></div>`).join('')}</div>
        <div class="q-link-list">${(q.links||[]).map(lnk=>`<div class="q-link-item"><div class="q-link-row"><input type="text" class="q-link-title" value="${esc(lnk.title||'')}" placeholder="Tiêu đề video / tài liệu" maxlength="180"><input type="url" class="q-link-url" value="${esc(lnk.url||'')}" placeholder="https://youtube.com/... hoặc link tài liệu" maxlength="1000"><button type="button" class="mini-action q-remove-media" aria-label="Xóa link">×</button></div><div class="q-link-preview-slot">${linkPreviewHTML(lnk.url, lnk.title)}</div></div>`).join('')}</div>
      </div>
    </div>
    <div class="question-rubric-wrap">
      <label>Đáp án, biểu điểm &amp; ánh xạ Radar KHTN <span class="small muted">(mỗi ý chấm là 1 dòng · sửa trực tiếp là áp dụng ngay, không tốn lượt AI)</span></label>
      <div class="table-wrap rubric-table-wrap">
        <table class="rubric-table">
          <thead>
            <tr>
              <th>Nội dung đáp án / Yêu cầu cần đạt</th>
              <th style="width:92px">Điểm</th>
              <th style="width:260px">Kỹ năng &amp; Radar KHTN</th>
              <th style="width:52px"></th>
            </tr>
          </thead>
          <tbody class="question-rubric-body">${rows.map(rubricRow).join('')}</tbody>
          <tfoot>
            <tr>
              <td><button type="button" class="btn compact add-question-rubric">+ Thêm ý chấm</button></td>
              <td colspan="3" class="rubric-total-cell"><strong>Tổng: <span class="question-rubric-total">${num(total)}</span> điểm</strong></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
    <details class="question-notes-details"${notes?' open':''}>
      <summary class="small muted">Lưu ý chấm / Cách giải tương đương (tùy chọn)${notes?' · đã có nội dung':''}</summary>
      ${compactMathField('question-grading-notes', 'aria-label="Lưu ý chấm"', notes, 'Ví dụ: Chấp nhận cách tính m/s rồi nhân 3,6 ra km/h; quy tắc làm tròn hoặc lỗi kéo theo…', 5000)}
    </details>
    ${questionHintsEditor(q.hints_by_group)}
    <div class="question-revise-bar">
      <input type="text" class="question-instruction" maxlength="3000" placeholder="Nhập yêu cầu AI chỉnh sửa riêng câu này (ví dụ: tách nhỏ ý chấm, đổi số liệu dễ tính hơn…)" aria-label="Yêu cầu AI sửa câu này">
      <button type="button" class="btn compact ai-action revise-one-question">AI sửa câu này</button>
    </div>
  </article>`;
}
export function stripQuestionPrefix(id,text) {
  if(!text||id==='ALL')return text;
  const escId=String(id).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const cleaned=String(text).replace(new RegExp(`^(?:Câu\\s+${escId}\\s*(?:[.:]|(?=[(\\[\\]]))\\s*)+`,'i'),'').trim();
  return cleaned||text;
}
export function readQuestions() {
  return $$('.question-editor').map(el=>{
    const id=$('.question-id',el).value.trim();
    const qRows=readRubricForCard(el);
    const grading_notes=$('.question-grading-notes',el)?.value?.trim()||'';
    const sumPts=Math.round(qRows.reduce((s,r)=>s+(Number.isFinite(r.max_points)&&r.max_points>0?r.max_points:0),0)*1000)/1000;
    const rawPts=$('.question-points',el)?.value?.trim();
    const pts=sumPts>0?sumPts:(rawPts!==''&&rawPts!=null&&Number.isFinite(Number(rawPts))&&Number(rawPts)>0?Number(rawPts):null);
    const hbg={};
    let hasHbg=false;
    for(const [g] of HINT_GROUP_META){
      const vals=$$(`.q-hint-input[data-group="${g}"]`,el).map(inp=>inp.value.trim()).filter(Boolean).slice(0,2);
      if(vals.length){hbg[g]=vals;hasHbg=true;}
    }
    const images=$$('.q-img-chip',el).map(node=>({
      id:node.dataset.imgId||'',
      name:node.dataset.imgName||'Hình minh họa',
      caption:$('.q-img-caption',node)?.value?.trim()||'',
    })).filter(x=>x.id).slice(0,3);
    const links=$$('.q-link-row',el).map(node=>({
      title:$('.q-link-title',node)?.value?.trim()||'',
      url:$('.q-link-url',node)?.value?.trim()||'',
    })).filter(x=>/^https?:\/\//i.test(x.url)).slice(0,3);
    const item={
      id,
      text:stripQuestionPrefix(id,$('.question-text',el).value.trim()),
      answer_key:composeAnswerKey(qRows,grading_notes),
      ...(grading_notes?{grading_notes}:{}),
      ...(hasHbg?{hints_by_group:hbg}:{}),
      ...(images.length?{images}:{}),
      ...(links.length?{links}:{}),
    };
    if(pts!=null)item.points=pts;
    return item;
  });
}
export function joinQuestions(qs,key='text') {
  return qs.filter(q=>q[key]).map(q=>{if(q.id==='ALL')return q[key];const t=stripQuestionPrefix(q.id,q[key]);return (/^[([]/.test(t)?`Câu ${q.id} `:`Câu ${q.id}. `)+t;}).join('\n\n');
}
export function suggestionForm() {
  return `<section class="panel hidden" id="ai-composer"><h2>AI soạn đề theo yêu cầu</h2><p>Điền mục tiêu cụ thể và tải tài liệu bài học trong phần Tài liệu bên dưới. Kết quả sẽ được điền thẳng vào bản nháp (có nút Hoàn tác nếu không ưng).</p><form id="suggest-form" class="stack"><div class="fields three">${field('suggest-grade','Khối / môn','KHTN 7',{required:true,maxlength:80})}${field('suggest-topic','Chủ đề','',{maxlength:200})}<div><label for="suggest-mode">Loại bài</label><select id="suggest-mode">${options([['practice','Bài tập'],['assessment','Kiểm tra']],'practice')}</select></div><div><label for="suggest-count">Số câu</label><input id="suggest-count" type="number" min="1" max="30" value="3" required></div><div><label for="suggest-max">Thang điểm</label><input id="suggest-max" type="number" min="1" max="100" step="0.25" value="10" required></div>${field('suggest-duration','Thời gian dự kiến','20 phút',{maxlength:80})}${field('suggest-audience','Đối tượng / mức độ','Trung bình, có câu vận dụng',{maxlength:200})}${field('suggest-format','Dạng câu hỏi','Tự luận ngắn',{maxlength:200})}</div>${textarea('suggest-requirements','Mục tiêu và yêu cầu cụ thể','',{maxlength:6000,required:true,placeholder:'Nội dung cần đánh giá; số câu theo mức độ; dữ kiện thực tế; yêu cầu về quá trình giải và trình bày…'})}${textarea('suggest-lesson','Dán nội dung bài học (nếu có)','',{maxlength:30000})}<div class="row"><button class="btn primary ai-action" type="submit">Tạo đề và điền vào bản nháp</button><a href="#source-lesson">↓ Tải tài liệu bài học</a></div></form></section>`;
}
export function proposalHTML(a,operation) {
  return `<h3>${esc(a.title||'Đề xuất chỉnh sửa')}</h3>${a.warnings?`<div class="callout warning preserve-lines">${esc(a.warnings)}</div>`:''}${(a.questions||[]).map(q=>`<div class="proposal-question"><strong>Câu ${esc(q.id)}${q.points?` · ${num(q.points)} điểm`:''}</strong><p class="preserve-lines">${esc(q.text)}</p>${q.answer_key?`<details open><summary>Đáp án / hướng dẫn</summary><p class="preserve-lines">${esc(q.answer_key)}</p></details>`:''}</div>`).join('')}${a.rubric?.length?`<details class="details"><summary>Chi tiết tiêu chí chấm & ánh xạ Radar KHTN (${a.rubric.length} tiêu chí)</summary><div class="table-wrap"><table><thead><tr><th>Câu</th><th>Ý chính cần đạt</th><th>Điểm</th></tr></thead><tbody>${a.rubric.map(r=>`<tr><td>${esc(r.question_id)}</td><td>${esc(r.criterion)}</td><td>${num(r.max_points)}</td></tr>`).join('')}</tbody></table></div></details>`:''}${a.hints?.length?`<details open><summary>Gợi ý luyện tập (${a.hints.length})</summary><ol>${a.hints.map(h=>`<li>${esc(h)}</li>`).join('')}</ol></details>`:''}${operation==='import'?'<p class="small">Đối chiếu công thức, hình và các chỗ AI cảnh báo với tệp gốc trước khi áp dụng.</p>':''}`;
}
