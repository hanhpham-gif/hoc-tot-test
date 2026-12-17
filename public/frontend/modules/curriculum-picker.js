import {api} from '../core/api.js';
import {esc} from '../core/dom.js';
let cached;
export async function loadCurriculum(){return cached ||= await api('/api/curricula/khtn');}
export function flattenTree(node,path=[]){return [ {...node,path}, ...(node.children||[]).flatMap(child=>flattenTree(child,[...path,node.title])) ];}
export function curriculumPicker(row={}, compact=false){
  const leaves=cached?flattenTree(cached.tree).filter(n=>!n.children?.length):[];
  const opts=leaves.map(n=>`<option value="${esc(n.id)}">${esc([...n.path.slice(1),n.title].join(' › '))}</option>`).join('');
  if(compact){
    return `<div class="curriculum-picker curriculum-picker-compact" data-tags="${esc(JSON.stringify(row.curriculum_ids||[]))}"><div class="tag-list"></div><details class="radar-add-pop"><summary class="mini-action">+ Radar (<span class="tag-count">${row.curriculum_ids?.length||0}</span>)</summary><div class="radar-pop-body"><select class="tag-choice" aria-label="Biểu hiện KHTN"><option value="">Chọn mã Radar KHTN…</option>${opts}</select><button type="button" class="btn compact add-tag">Gắn</button></div></details></div>`;
  }
  return `<details class="curriculum-picker" data-tags="${esc(JSON.stringify(row.curriculum_ids||[]))}"><summary>Liên kết hồ sơ KHTN · <span class="tag-count">${row.curriculum_ids?.length||0}</span> biểu hiện</summary><div class="tag-list"></div><label>Chọn kiến thức hoặc năng lực cụ thể</label><select class="tag-choice" aria-label="Biểu hiện KHTN"><option value="">Chọn nội dung…</option>${opts}</select><button type="button" class="btn compact add-tag">Thêm vào tiêu chí</button><p class="small muted">Tối đa 4 biểu hiện. Chỉ liên kết nội dung được đánh giá trực tiếp bởi tiêu chí này.</p></details>`;
}
export function readCurriculum(row){
  const picker=row.querySelector('.curriculum-picker');
  return picker?JSON.parse(picker.dataset.tags||'[]'):[];
}
export function bindCurriculum(root=document){
  const names=new Map((cached?flattenTree(cached.tree):[]).map(n=>[n.id,n.title]));
  root.querySelectorAll('.curriculum-picker').forEach(picker=>{
    const render=()=>{
      const tags=JSON.parse(picker.dataset.tags||'[]');
      const countEl=picker.querySelector('.tag-count');
      if(countEl)countEl.textContent=tags.length;
      picker.querySelector('.tag-list').innerHTML=tags.map(id=>`<button type="button" class="chip" data-remove-tag="${esc(id)}" title="Bỏ liên kết">${esc(names.get(id)||id)} ×</button>`).join(' ');
      picker.querySelectorAll('[data-remove-tag]').forEach(b=>b.onclick=()=>{
        picker.dataset.tags=JSON.stringify(tags.filter(id=>id!==b.dataset.removeTag));
        render();
        picker.dispatchEvent(new Event('change',{bubbles:true}));
      });
    };
    const addBtn=picker.querySelector('.add-tag');
    if(addBtn){
      addBtn.onclick=()=>{
        const select=picker.querySelector('.tag-choice'),tags=JSON.parse(picker.dataset.tags||'[]');
        if(select.value&&!tags.includes(select.value)&&tags.length<4){
          tags.push(select.value);
          picker.dataset.tags=JSON.stringify(tags);
          render();
          picker.dispatchEvent(new Event('change',{bubbles:true}));
        }
        select.value='';
        const pop=picker.querySelector('.radar-add-pop');
        if(pop)pop.open=false;
      };
    }
    render();
  });
}
