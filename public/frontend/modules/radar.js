import {esc,fmt,num} from '../core/dom.js';
import {bindSubmissionLinks} from '../core/ui.js';
import {flattenTree} from './curriculum-picker.js';

const CONF_LABEL = {
  high: ['Tin cậy cao', 'green'],
  medium: ['Đang hình thành', 'blue'],
  low: ['Mới quan sát', 'amber'],
  none: ['Chưa có minh chứng', ''],
};

function shortLabel(title, maxLen = 18) {
  const s = String(title || '').trim();
  return s.length <= maxLen ? s : s.slice(0, maxLen - 1).trim() + '…';
}

function trendBadge(v) {
  if (!v || v.trend === 'new' || v.ratio == null) return '';
  const pct = Math.round((v.trend_delta || 0) * 100);
  if (v.trend === 'up') return `<span class="chip green">↗ +${Math.abs(pct)}%</span>`;
  if (v.trend === 'down') return `<span class="chip red">↘ -${Math.abs(pct)}%</span>`;
  return `<span class="chip">→ Ổn định</span>`;
}

export function radarSVG(children,values){
  const n=children.length,center=210,radius=122;
  if(n<3)return '<p class="small muted">Xem các biểu hiện và minh chứng bên dưới.</p>';
  const point=(i,r)=>[center+Math.cos(i*2*Math.PI/n-Math.PI/2)*radius*r,center+Math.sin(i*2*Math.PI/n-Math.PI/2)*radius*r];
  const points=r=>children.map((_,i)=>point(i,r).join(',')).join(' ');
  const series=(key,color,useConfidenceDash=false)=>{
    const ratios=children.map(c=>values[c.id]?.[key]);
    const confs=children.map(c=>values[c.id]?.confidence||'none');
    let shape='';
    if(ratios.every(r=>r!=null)){
      shape+=`<polygon points="${ratios.map((r,i)=>point(i,r).join(',')).join(' ')}" fill="${color}" fill-opacity=".10" stroke="none"/>`;
    }
    ratios.forEach((r,i)=>{
      const j=(i+1)%n;
      if(r!=null&&ratios[j]!=null){
        const a=point(i,r),b=point(j,ratios[j]);
        const lowConf=useConfidenceDash&&(confs[i]==='low'||confs[j]==='low');
        shape+=`<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${color}" stroke-width="${lowConf?1.8:2.4}"${lowConf?' stroke-dasharray="5 4"':''}/>`;
      }
    });
    return shape+ratios.map((r,i)=>{
      if(r==null)return '';
      const p=point(i,r);
      const isLow=useConfidenceDash&&confs[i]==='low';
      return `<circle cx="${p[0]}" cy="${p[1]}" r="${isLow?4:5}" fill="${isLow?'#FFFDF8':color}" stroke="${color}" stroke-width="2"><title>${esc(children[i].title)}: ${Math.round(r*100)}% (${CONF_LABEL[confs[i]]?.[0]||''})</title></circle>`;
    }).join('');
  };
  return `<svg viewBox="0 0 420 420" class="radar-svg" role="img" aria-label="Radar 2.0 tỉ lệ năng lực có trọng số; trục chưa có minh chứng để trống">${[.25,.5,.75,1].map(r=>`<polygon points="${points(r)}" fill="none" stroke="#E6DFD3"/><text x="${center+4}" y="${center-radius*r-3}" font-size="10" fill="#7D736A">${r*100}%</text>`).join('')}${children.map((c,i)=>{
    const p=point(i,1),label=point(i,1.22);
    const angle=i*2*Math.PI/n-Math.PI/2;
    const cos=Math.cos(angle);
    const anchor=Math.abs(cos)<0.22?'middle':cos>0?'start':'end';
    const tx=label[0]+(anchor==='start'?4:anchor==='end'?-4:0);
    return `<line x1="${center}" y1="${center}" x2="${p[0]}" y2="${p[1]}" stroke="#E6DFD3"/><a href="#" data-radar-node="${esc(c.id)}" aria-label="Mở ${esc(c.title)}"><circle cx="${p[0]}" cy="${p[1]}" r="3" fill="#C5B8A5"/><text x="${tx}" y="${label[1]+4}" text-anchor="${anchor}" font-size="11.5" font-weight="600" fill="#23533A">${esc(shortLabel(c.title,18))}</text><title>${esc(c.title)}</title></a>`;
  }).join('')}${series('initial_ratio','#D97706',false)}${series('ratio','#23533A',true)}</svg>`;
}

export function mountRadar(host,document,profile){
  const tree=document.tree,all=new Map(flattenTree(tree).map(n=>[n.id,n]));
  const studentGradeMatch=String(profile?.student?.class_name||'').match(/^\s*([6-9])/);
  let selected=tree.id,facet='competence',grade=studentGradeMatch?studentGradeMatch[1]:'';
  const values=profile.radar.nodes;
  const render=()=>{
    const node=all.get(selected)||tree;
    const matches=n=>!grade||(n.grades||[]).map(String).includes(grade)||(n.children||[]).some(matches);
    const children=(node.children||[]).filter(matches).filter(n=>selected!==tree.id||n.kind===facet);
    const value=values[node.id];
    const evidence=(value?.evidence||[]);
    const leavesInView=flattenTree(node).filter(n=>!n.children?.length&&matches(n)&&(selected!==tree.id||n.kind===facet));
    const coveredLeaves=leavesInView.filter(n=>values[n.id]?.ratio!=null).length;
    const covPct=leavesInView.length?Math.round(coveredLeaves/leavesInView.length*100):0;

    host.innerHTML=`<div class="panel-heading"><div><h2>Radar Năng lực KHTN 2.0</h2><p>Năng lực có trọng số thời gian &amp; độ độc lập. Nhấn tên trục hoặc thẻ bên phải để xem tầng sâu hơn.</p></div></div>
      <div class="radar-tools">
        <label>Nhóm trục <select id="radar-facet"><option value="competence" ${facet==='competence'?'selected':''}>Năng lực đặc thù (xuyên suốt 6–9)</option><option value="knowledge" ${facet==='knowledge'?'selected':''}>Kiến thức theo khối</option></select></label>
        <label>Nội dung theo khối <select id="radar-grade"><option value="">Khối 6–9</option>${[6,7,8,9].map(g=>`<option value="${g}" ${grade===String(g)?'selected':''}>Khối ${g}</option>`).join('')}</select></label>
        <button type="button" class="btn compact" id="radar-home">Về tổng quan</button>
      </div>
      <div class="radar-coverage">
        <div class="row" style="justify-content:space-between"><span class="small"><b>Độ phủ minh chứng${grade?' (Khối '+grade+')':''}:</b> ${coveredLeaves}/${leavesInView.length} biểu hiện (${covPct}%)</span><span class="small muted">${facet==='competence'?'Trọng số ưu tiên bài mới & tự làm':'Đánh giá theo chủ đề chương trình'}</span></div>
        <div class="progress-track" style="margin:6px 0 0"><div class="progress-fill" style="width:${covPct}%;background:#23533A"></div></div>
      </div>
      <div class="radar-breadcrumb">${esc([...node.path,node.title].join(' › '))}</div>
      ${selected!==tree.id?`<button type="button" class="mini-action" id="radar-back">← Lên một tầng</button>`:''}
      <div class="radar-layout">
        <div>
          ${children.length?radarSVG(children,values):`<h3>${esc(node.title)}</h3><p>${esc(node.observable||'')}</p><p><b>${value?.ratio!=null?Math.round(value.ratio*100)+'% năng lực có trọng số':'Chưa có minh chứng'}</b></p>`}
          <p class="small radar-legend-3a"><span style="color:#23533A;font-weight:700">● Hiện tại (có trọng số)</span> · <span style="color:#D97706;font-weight:700">● Mốc ban đầu</span> · <span class="muted">Nét đứt = Mới quan sát (&lt;2 bài)</span></p>
        </div>
        <div class="stack">${children.map((c,i)=>{
          const v=values[c.id];
          const [confTxt,confCls]=CONF_LABEL[v?.confidence||'none']||CONF_LABEL.none;
          const hintDep=v?.independence_gap!=null&&v.independence_gap>=0.25;
          return `<button type="button" class="card card-button radar-node" data-radar-node="${esc(c.id)}">
            <div class="row" style="justify-content:space-between;align-items:flex-start;gap:6px">
              <b>${i+1}. ${esc(c.title)}</b>
              <span class="chip ${confCls}">${esc(confTxt)}</span>
            </div>
            <div class="row" style="margin:5px 0 4px;gap:6px">
              <span><b>${v?.ratio!=null?Math.round(v.ratio*100)+'%':'—'}</b>${v?.evidence_count?` · ${v.distinct_assignments||1} bài (${v.evidence_count} ý)`:' · Chưa có minh chứng'}</span>
              ${trendBadge(v)}
              ${hintDep?'<span class="chip amber">Phụ thuộc gợi ý</span>':''}
            </div>
            <small class="muted">${c.children?.length||0} nhánh con · ${v?.independent_count||0} tự làm · ${v?.revised_count||0} đã sửa</small>
          </button>`;
        }).join('')}</div>
      </div>
      <p class="small muted">${esc(profile.radar.method)}</p>
      ${profile.radar.unlinked_count?`<div class="callout">${profile.radar.unlinked_count} tiêu chí cũ chưa liên kết vào khung KHTN.</div>`:''}
      ${selected!==tree.id?`<details class="details" ${!children.length?'open':''}><summary>Minh chứng của nội dung này (${evidence.length})</summary>${evidence.map(e=>`<div class="evidence-row"><b>${esc(e.assignment_title)} · ${e.question_id==='ALL'?'Cả đề':'Câu '+esc(e.question_id)} · ${num(e.score)}/${num(e.max_points)}</b><p>${esc(e.criterion)}</p><div class="quote">${esc(e.quote)}</div><p class="small muted">${fmt(e.created_at)} · ${e.source==='teacher'?'Giáo viên':'AI tạm thời'} · ${e.mode==='assessment'?'Kiểm tra (1,2×)':e.parent_id||e.assisted?'Có hỗ trợ (0,55×)':'Tự làm (1,0×)'}</p><button class="mini-action" data-submission="${esc(e.submission_id)}">Mở bài có minh chứng</button></div>`).join('')||'<p>Chưa có bài làm được liên kết với nội dung này.</p>'}</details>`:''}`;

    host.querySelectorAll('[data-radar-node]').forEach(b=>b.onclick=e=>{e.preventDefault();selected=b.dataset.radarNode;render();});
    host.querySelector('#radar-facet').onchange=e=>{facet=e.target.value;selected=tree.id;render();};
    host.querySelector('#radar-grade').onchange=e=>{grade=e.target.value;render();};
    host.querySelector('#radar-home').onclick=()=>{selected=tree.id;render();};
    host.querySelector('#radar-back')?.addEventListener('click',()=>{selected=[...all.values()].find(n=>n.children?.some(c=>c.id===selected))?.id||tree.id;render();});
    bindSubmissionLinks();
  };render();
}
