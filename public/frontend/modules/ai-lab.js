import {main,state} from '../core/state.js';
import {$,esc,fmt} from '../core/dom.js';
import {api,refreshData} from '../core/api.js';
import {empty,notice,options,pageHeading,textarea} from '../core/ui.js';
import {navigate} from '../core/runtime.js';

const json=value=>esc(JSON.stringify(value??null,null,2));

const SUBJECT_PRESET_NOTES = {
  stem: {
    label: 'Mẫu Toán & KHTN (Toán, Lý, Hóa, Sinh)',
    grading:
      'TINH CHỈNH CHUYÊN MÔN — TOÁN & KHOA HỌC TỰ NHIÊN:\n' +
      '- Kiểm tra chặt chẽ công thức, phép biến đổi đại số, thứ tự thay số, chữ số thập phân và đơn vị đo hợp pháp.\n' +
      '- Chấp nhận mọi cách giải tương đương đúng bản chất toán học/khoa học (đặt alternative_method: true).\n' +
      '- Nếu sai kết quả bước trên nhưng bước dưới áp dụng đúng công thức/phương pháp theo số đã ghi thì áp dụng đúng quy tắc CARRY_OVER.\n\n',
    ocr:
      'TINH CHỈNH CHUYÊN MÔN — ĐỌC BÀI TOÁN & KHTN:\n' +
      '- Đặc biệt chú ý phân biệt dấu phẩy thập phân (`,`) với dấu nhân (`.`, `x`, `×`), dấu chia (`:`, `/`), số mũ, chỉ số dưới của công thức hóa học/vật lý và ký hiệu đơn vị (`km/h`, `m/s`, `mol`, `g/cm3`...).\n\n',
    authoring:
      'TINH CHỈNH CHUYÊN MÔN — SOẠN ĐỀ TOÁN & KHTN:\n' +
      '- Chia nhỏ bảng tiêu chí chấm theo từng bước rõ ràng: Viết công thức / Đổi đơn vị / Thay số tính đúng kết quả kèm đơn vị / Kết luận thực tế.\n\n',
    hints:
      'TINH CHỈNH CHUYÊN MÔN — GỢI Ý TOÁN & KHTN:\n' +
      '- Mức 1 gợi nhắc đại lượng đã cho, đơn vị cần đổi và công thức liên hệ; Mức 2 hướng dẫn trình tự thay số nhưng tuyệt đối không tính sẵn đáp số cuối.\n\n',
  },
  humanities: {
    label: 'Mẫu Ngữ văn & KHXH (Văn, Sử, Địa, GDCD)',
    grading:
      'TINH CHỈNH CHUYÊN MÔN — NGỮ VĂN & KHOA HỌC XÃ HỘI:\n' +
      '- Đánh giá theo luận điểm, ý chính, tính chính xác của dẫn chứng/sự kiện/số liệu địa lý-lịch sử và mạch lập luận, diễn đạt.\n' +
      '- Chấp nhận cách diễn đạt bằng lời văn riêng của học sinh nếu đúng bản chất, đủ ý theo rubric (không máy móc bắt trùng từng chữ với đáp án mẫu).\n' +
      '- Trong error_spans, chỉ đánh dấu cụm từ/mốc thời gian/nhận định thực sự sai kiến thức hoặc lỗi dùng từ/chính tả nghiêm trọng làm sai lệch nghĩa.\n\n',
    ocr:
      'TINH CHỈNH CHUYÊN MÔN — ĐỌC BÀI NGỮ VĂN & KHXH:\n' +
      '- Chép trung thực từng câu văn, dấu câu, xuống dòng đoạn văn, tên riêng, mốc ngày tháng lịch sử và từ ngữ học sinh thực sự viết (kể cả lỗi chính tả chữ viết tay, không tự sửa chính tả).\n\n',
    authoring:
      'TINH CHỈNH CHUYÊN MÔN — SOẠN ĐỀ NGỮ VĂN & KHXH:\n' +
      '- Tách rõ các tiêu chí trong rubric theo: Xác định đúng vấn đề/yêu cầu, Triển khai các luận điểm/ý thành phần, Dẫn chứng tiêu biểu, và Diễn đạt/Chính tả.\n\n',
    hints:
      'TINH CHỈNH CHUYÊN MÔN — GỢI Ý NGỮ VĂN & KHXH:\n' +
      '- Mức 1 gợi mở từ khóa, bối cảnh hoặc câu hỏi định hướng tìm ý; Mức 2 gợi ý dàn ý các luận điểm cần triển khai, không viết sẵn đoạn văn mẫu.\n\n',
  },
  language: {
    label: 'Mẫu Ngoại ngữ / Tiếng Anh',
    grading:
      'TINH CHỈNH CHUYÊN MÔN — NGOẠI NGỮ / TIẾNG ANH:\n' +
      '- Kiểm tra chính xác cấu trúc ngữ pháp (grammar, tense, subject-verb agreement), dạng từ (word form), chính tả từ vựng (spelling) và ngữ cảnh giao tiếp.\n' +
      '- Với câu viết lại câu hoặc viết đoạn văn, chấp nhận các cấu trúc/từ đồng nghĩa đúng ngữ pháp và giữ nguyên nghĩa gốc theo rubric.\n' +
      '- Trong error_spans, đánh dấu chính xác từ chia sai thì, sai chính tả hoặc giới từ/cấu trúc sai.\n\n',
    ocr:
      'TINH CHỈNH CHUYÊN MÔN — ĐỌC BÀI NGOẠI NGỮ / TIẾNG ANH:\n' +
      '- Đọc chính xác từng chữ cái tiếng Anh viết tay (phân biệt rõ hoa/thường đầu câu, đuôi `-s/-es`, `-ed`, `-ing`, dấu nháy đơn `\'` trong `don\'t`, `it\'s`), tuyệt đối không tự sửa lỗi spelling hay grammar của học sinh.\n\n',
    authoring:
      'TINH CHỈNH CHUYÊN MÔN — SOẠN ĐỀ NGOẠI NGỮ / TIẾNG ANH:\n' +
      '- Thiết kế tiêu chí chấm tách bạch rõ phần từ vựng/cấu trúc bắt buộc, độ chính xác ngữ pháp-chính tả và mức độ truyền đạt ý nghĩa.\n\n',
    hints:
      'TINH CHỈNH CHUYÊN MÔN — GỢI Ý NGOẠI NGỮ / TIẾNG ANH:\n' +
      '- Mức 1 nhắc dấu hiệu nhận biết thì/cấu trúc ngữ pháp hoặc từ loại cần dùng; Mức 2 gợi ý khung cấu trúc câu (sentence pattern), không ghi sẵn đáp án hoàn chỉnh.\n\n',
  },
};

export function buildSubjectPresetText(kind, presetKey, baseCoreText) {
  const preset = SUBJECT_PRESET_NOTES[presetKey];
  if (!preset) return baseCoreText;
  const prefix = preset[kind] || preset.grading || '';
  const cleanedBase = String(baseCoreText || '').replace(
    /Bạn là trợ lý chấm bài cho giáo viên KHTN THCS\./g,
    'Bạn là trợ lý chấm bài chuyên môn cho giáo viên phổ thông (đa môn, đa cấp học).',
  );
  return prefix + cleanedBase;
}
export function tracePanel() {
  return `<section class="panel"><h3>Gemini đã nhận và trả về gì?</h3><p class="muted small">Xem prompt, dữ liệu gửi kèm và thay đổi hồ sơ của từng lần chấm.</p>
    <button class="btn" type="button" id="load-ai-trace">Xem nhật ký chấm Gemini</button><div id="ai-trace-content" class="stack" style="margin-top:16px"></div></section>`;
}

export function bindTrace(submissionId) {
  const button=$('#load-ai-trace');if(!button)return;
  button.onclick=async()=>{
    button.disabled=true;
    try {
      const {runs}=await api(`/api/submissions/${encodeURIComponent(submissionId)}/ai-runs`);
      $('#ai-trace-content').innerHTML=runs.length?runs.slice().reverse().map((event,index)=>{
        const run=event.payload;
        return `<details class="details" ${index===0?'open':''}><summary>${fmt(event.created_at)} · ${esc(run.prompt_version||'Prompt cũ')} · ${run.outcome==='completed'?'Có kết quả':'Chưa hoàn tất'}</summary>
          <p class="small">${esc(run.model)} · ${run.latency_ms||0} ms · ${esc(run.error||'')}</p>
          <details><summary>1. Prompt đầy đủ đã gửi</summary><pre class="trace-json">${esc(run.request?.prompt||'Lần chấm cũ chưa lưu toàn bộ prompt.')}</pre></details>
          <details><summary>2. Hồ sơ cá nhân hóa và danh sách ảnh gửi kèm</summary><pre class="trace-json">${json({profile:run.request?.input?.personalization,images:run.request?.images})}</pre></details>
          <details open><summary>3. Phản hồi gốc Gemini</summary><pre class="trace-json">${json(run.response||{grade:run.grade,note:'Lần chấm cũ chỉ có điểm đã chuẩn hóa.'})}</pre></details>
          <details><summary>4. Thay đổi hồ sơ tự động sau lần chấm</summary><p class="small">${esc(run.profile_update_rule||'')}</p><pre class="trace-json">${json(run.profile_changes||[])}</pre></details>
          <details><summary>5. Hồ sơ trước và sau</summary><pre class="trace-json">${json({before:run.profile_before,after:run.profile_after})}</pre></details>
          <p class="small muted">Mã phiên bản thư viện: ${esc(run.prompt_library_id||'—')} · SHA256 prompt: ${esc(run.prompt_sha256||'')}</p></details>`;
      }).join(''):empty('Chưa có lượt gọi Gemini','Bài có thể đang chờ giáo viên hoặc chưa được gửi đi.');
    } catch(error){$('#ai-trace-content').innerHTML=`<div class="callout warn">${esc(error.message)}</div>`;}
    finally {button.disabled=false;}
  };
}

export async function renderAiLab() {
  const [{prompts},{runs:authoringRuns}]=await Promise.all([api('/api/prompts'),api('/api/authoring-runs')]);
  if(state.route!=='aiLab')return;
  const group=prompts.find(p=>p.id===state.selectedPrompt)||prompts[0];state.selectedPrompt=group.id;
  const current=group.versions.find(v=>v.id===state.selectedPromptVersion)||group.versions.find(v=>v.id===group.active_id);
  state.selectedPromptVersion=current.id;
  main.innerHTML=`<section class="panel"><form class="stack" id="prompt-form"><label for="prompt-kind">Loại prompt</label><select id="prompt-kind">${options(prompts.map(p=>[p.id,p.title]),group.id)}</select>
    <label for="prompt-version">Phiên bản đang mở</label><select id="prompt-version">${options(group.versions.map((v,i)=>[v.id,`v${i+1} · ${v.name}${v.id===group.active_id?' — Đang sử dụng':''}`]),current.id)}</select>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <details class="prompt-add-menu" id="prompt-add-menu" style="position:relative;display:inline-block">
        <summary class="btn" style="list-style:none;cursor:pointer">+ Thêm prompt ▾</summary>
        <div class="card stack tight" style="position:absolute;left:0;top:calc(100% + 6px);z-index:20;min-width:290px;padding:10px">
          <button class="btn compact" type="button" id="prompt-create-core">Tạo mới từ mẫu gốc v4.0</button>
          <button class="btn compact" type="button" id="prompt-create-blank">Tạo mới (soạn từ đầu)</button>
          <button class="btn compact" type="button" id="prompt-duplicate">Nhân bản phiên bản đang mở</button>
          <div class="divider" style="margin:4px 0"></div>
          <span class="small muted" style="font-weight:700">Khởi tạo nhanh theo nhóm môn:</span>
          <button class="btn compact soft" type="button" data-subject-preset="stem">📐 Mẫu Toán &amp; Khoa học Tự nhiên</button>
          <button class="btn compact soft" type="button" data-subject-preset="humanities">📖 Mẫu Ngữ văn &amp; Khoa học Xã hội</button>
          <button class="btn compact soft" type="button" data-subject-preset="language">🌐 Mẫu Ngoại ngữ / Tiếng Anh</button>
        </div>
      </details>
      <button class="btn" type="button" id="prompt-activate" ${current.id===group.active_id?'disabled':''}>${current.id===group.active_id?'Đang sử dụng':'Chọn sử dụng'}</button>
      <button class="btn danger" type="button" id="prompt-delete" ${current.id===group.active_id||current.id===group.id+'-original'?'disabled title="Không thể xóa phiên bản gốc hoặc đang sử dụng"':''}>Xóa prompt này</button>
    </div>
    <label for="prompt-name">Tên phiên bản</label><input id="prompt-name" maxlength="120" required value="${esc(current.name)}">
    <p class="small muted">Mã nội dung: ${esc(current.version)} · ${current.id===group.active_id?'Đang sử dụng':'Chưa được chọn'}</p>
    ${textarea('prompt-text','Nội dung prompt',current.text,{required:true,maxlength:30000})}
    <p class="small">Giữ cấu trúc JSON và mã tiêu chí/kỹ năng. Nhân bản trước khi cải tiến nếu muốn giữ nguyên phiên bản cũ. Chỉ phiên bản được chọn mới áp dụng khi Gemini xử lý tác vụ tiếp theo.</p>
    <button class="btn primary">Lưu phiên bản</button><div class="notice" id="prompt-notice" role="status"></div></form></section>
    <section class="panel"><h2>Kiểm tra một bài đã chấm</h2><div class="field"><label for="trace-submission">Bài nộp</label><select id="trace-submission">${options([['','Chọn bài nộp'],...state.data.submissions.map(s=>[s.id,`${s.student_alias} · ${s.assignment_title}`])],state.traceSubmission||'')}</select></div><button id="trace-open-review" class="btn">Mở bài để sửa điểm hoặc chấm thử lại</button></section>
    ${tracePanel()}<section class="panel"><h2>Nhật ký AI soạn đề & rubric</h2><label for="authoring-run">30 lượt xử lý gần nhất</label><select id="authoring-run">${options([['','Chọn lượt xử lý'],...authoringRuns.map(r=>[r.id,`${fmt(r.created_at)} · ${{import:'Đọc tài liệu',suggest:'Đề xuất đề',rubric:'Tạo rubric',revise:'Chỉnh câu'}[r.operation]||r.operation} · ${r.outcome==='proposed'?'Có đề xuất':'Chưa hoàn tất'}`])],'')}</select><div id="authoring-run-detail"></div></section>`;
  if(state.status.unified_accounts){
    const section=document.createElement('section');section.className='panel stack';section.innerHTML='<h2>Giáo viên phụ trách AI</h2><p>Nhận phụ trách sẽ dùng Gemini và Prompt riêng của bạn cho các lượt chấm tiếp theo của đề này.</p><label>Đề trong phạm vi<select id="ai-owner-task">'+state.data.assignments.map(a=>`<option value="${esc(a.id)}">${esc(a.title)} · ${a.ai_teacher_id===(state.user.account_id||state.user.id)?'Bạn phụ trách':a.ai_teacher_id?'Đã phân công':'Chưa phân công'}</option>`).join('')+'</select></label><button class="btn" id="claim-ai-owner">Tôi nhận phụ trách AI</button><p id="ai-owner-result" role="status"></p>';main.append(section);
    section.querySelector('#claim-ai-owner').onclick=async e=>{const id=section.querySelector('select').value;if(!id)return;e.target.disabled=true;try{await api('/api/assignments/'+encodeURIComponent(id)+'/ai-owner',{});await refreshData();section.querySelector('#ai-owner-result').textContent='Đã nhận phụ trách. Có thể chấm lại các bài đang chờ.';}catch(err){section.querySelector('#ai-owner-result').textContent=err.message;}finally{e.target.disabled=false;}};
  }
  $('#authoring-run').onchange=async e=>{
    const id=e.target.value;$('#authoring-run-detail').innerHTML='';if(!id)return;
    try{const {run}=await api('/api/authoring-runs/'+encodeURIComponent(id));if($('#authoring-run')?.value!==id)return;
      $('#authoring-run-detail').innerHTML=`<p>${esc(run.error||'Đây là đề xuất AI, chưa đồng nghĩa giáo viên đã áp dụng hoặc duyệt.')}</p><p class="small muted">Phiên bản: ${esc(run.prompt_version||'—')} · Mã thư viện: ${esc(run.prompt_library_id||'—')}</p><details><summary>Prompt và tài liệu đầu vào</summary><pre class="trace-json">${esc(run.prompt)}</pre></details><details><summary>Kết quả gốc từ Gemini</summary><pre class="trace-json">${json(run.response)}</pre></details><details><summary>Mô hình và thông tin xử lý</summary><pre class="trace-json">${json(run.provider)}</pre></details>`;
    }catch(err){$('#authoring-run-detail').textContent=err.message;}
  };
  $('#prompt-text').style.minHeight='360px';
  const dirty=()=>$('#prompt-text').value!==current.text||$('#prompt-name').value!==current.name;
  const canLeave=()=>!dirty()||window.confirm('Bạn có thay đổi chưa lưu. Bỏ thay đổi?');
  $('#prompt-kind').onchange=e=>{if(!canLeave()){e.target.value=group.id;return;}state.selectedPrompt=e.target.value;state.selectedPromptVersion=null;renderAiLab();};
  $('#prompt-version').onchange=e=>{if(!canLeave()){e.target.value=current.id;return;}state.selectedPromptVersion=e.target.value;renderAiLab();};
  const mutate=async(action,extra,button)=>{
    for(const el of $('#prompt-form').querySelectorAll('button,select,input,textarea'))el.disabled=true;
    try{const result=await api(`/api/prompts/${group.id}/${action}`,{version_id:current.id,expected_revision:current.revision,...extra});state.selectedPromptVersion=result.prompt.id;await renderAiLab();notice('prompt-notice',action==='create'?'Đã tạo phiên bản prompt mới (chưa kích hoạt).':action==='duplicate'?'Đã nhân bản. Bản sao chưa được chọn sử dụng.':action==='delete'?'Đã xóa phiên bản prompt không dùng.':action==='activate'?'Đã chọn phiên bản sử dụng.':'Đã lưu phiên bản.');}
    catch(error){notice('prompt-notice',error.message,true);for(const el of $('#prompt-form')?.querySelectorAll('button,select,input,textarea')||[])el.disabled=false;if(current.id===group.active_id&&$('#prompt-activate'))$('#prompt-activate').disabled=true;}
  };
  $('#prompt-form').onsubmit=e=>{e.preventDefault();mutate('edit',{name:$('#prompt-name').value,text:$('#prompt-text').value},e.submitter);};
  const closeMenu=()=>{const m=$('#prompt-add-menu');if(m)m.open=false;};
  $('#prompt-create-core').onclick=e=>{
    closeMenu();
    if(!canLeave())return;
    const name=window.prompt('Nhập tên cho prompt mới (khởi tạo từ mẫu gốc v4.0):','Prompt v4.0 mới');
    if(name===null)return;
    mutate('create',{name:name.trim()||'Prompt v4.0 mới',from_core:true},e.target);
  };
  $('#prompt-create-blank').onclick=e=>{
    closeMenu();
    if(!canLeave())return;
    const name=window.prompt('Nhập tên cho prompt mới:','Prompt tùy chỉnh');
    if(name===null)return;
    mutate('create',{name:name.trim()||'Prompt tùy chỉnh',text:'Nhập nội dung prompt tại đây (giữ đúng cấu trúc JSON đầu ra)...'},e.target);
  };
  $('#prompt-duplicate').onclick=e=>{closeMenu();if(canLeave())mutate('duplicate',{},e.target);};
  for(const btn of $('#prompt-add-menu')?.querySelectorAll('[data-subject-preset]')||[]){
    btn.onclick=e=>{
      closeMenu();
      if(!canLeave())return;
      const key=btn.dataset.subjectPreset;
      const preset=SUBJECT_PRESET_NOTES[key];
      if(!preset)return;
      const origVer=group.versions.find(v=>v.id===group.id+'-original')||current;
      const defaultName=preset.label;
      const name=window.prompt('Nhập tên phiên bản prompt theo nhóm môn:',defaultName);
      if(name===null)return;
      const fullText=buildSubjectPresetText(group.id,key,origVer.text);
      mutate('create',{name:name.trim()||defaultName,text:fullText},e.target);
    };
  }
  $('#prompt-activate').onclick=e=>{if(canLeave())mutate('activate',{},e.target);};
  $('#prompt-delete').onclick=e=>{
    if(current.id===group.active_id||current.id===group.id+'-original')return;
    if(!window.confirm(`Xóa vĩnh viễn phiên bản prompt "${current.name}"?

Thao tác này không thể hoàn tác.`))return;
    mutate('delete',{},e.target);
  };
  const bind=()=>{state.traceSubmission=$('#trace-submission').value;$('#load-ai-trace').disabled=!state.traceSubmission;$('#trace-open-review').disabled=!state.traceSubmission;bindTrace(state.traceSubmission);};
  $('#trace-submission').onchange=()=>{bind();$('#ai-trace-content').innerHTML='';};bind();
  $('#trace-open-review').onclick=()=>{state.selectedSubmission=state.traceSubmission;navigate('reviews');};
}
