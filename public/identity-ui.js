import {session,signOut} from './session.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function send(op,p){const r=await fetch('/auth/api/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});const d=await r.json();if(!r.ok)throw Error(d.error);return d;}
const field=(label,name,type='text',extra='')=>`<label>${label}<input name="${name}" type="${type}" ${extra}></label>`;
const CRED_KEY='ht_saved_creds_v1';
function readSavedCred(role){try{const raw=localStorage.getItem(CRED_KEY);if(!raw)return null;const all=JSON.parse(decodeURIComponent(escape(atob(raw))));return all&&typeof all==='object'?(all[role]||null):null;}catch{return null;}}
function writeSavedCred(role,data){try{let all={};const raw=localStorage.getItem(CRED_KEY);if(raw){try{all=JSON.parse(decodeURIComponent(escape(atob(raw))))||{};}catch{}}if(data)all[role]=data;else delete all[role];localStorage.setItem(CRED_KEY,btoa(unescape(encodeURIComponent(JSON.stringify(all)))));}catch{}}

export async function renderIdentity(root){
 let d;try{d=await session();}catch(e){root.textContent=e.message;return;}
 const url=new URL(location.href);
 if(typeof document!=='undefined'&&document.body){
  document.body.dataset.role=d.signed_in?(d.account?.role||d.legacy?.role||''):'';
  document.body.classList.toggle('ht-auth-screen',!d.signed_in);
 }
 const slogan=document.getElementById('brand-slogan');
 if(slogan)slogan.classList.toggle('hidden',!!d.signed_in);
 const headerRight=document.getElementById('header-right');
 if(headerRight&&!d.signed_in)headerRight.classList.add('hidden');
 try{window.HocTotNative?.setUserRole?.(d.signed_in?(d.account?.role||d.legacy?.role||''):'');}catch{}

 if(d.account?.role==='teacher'&&d.account.status==='approved'){location.replace(d.home);return;}
 if(d.legacy){location.replace(d.home);return;}
 if(d.account?.role==='student'&&d.account.status==='approved'&&d.classes?.length===1&&!url.searchParams.has('student')){location.replace(d.classes[0].home);return;}

 const shell=content=>{root.innerHTML=`<div class="login-shell ht-identity ht-login-compact ${d.signed_in?'ht-identity-account':''}"><section class="login-card stack">${content}<p id="identity-notice" class="notice" role="status" aria-live="polite"></p></section></div>`;};
 const notice=(message,err=false)=>{const node=root.querySelector('#identity-notice');if(node){node.textContent=message;node.className='notice'+(err?' error':'');}};
 const bind=()=>root.querySelectorAll('form[data-action]').forEach(form=>form.onsubmit=async e=>{e.preventDefault();const button=e.submitter;if(button)button.disabled=true;try{const payload=Object.fromEntries(new FormData(form));const result=await send(form.dataset.action,payload);if(form.dataset.action==='login'){const roleKey=form.dataset.credRole||'student';const rem=form.querySelector('.ht-remember-chk');if(rem){if(rem.checked)writeSavedCred(roleKey,{identity:String(payload.identity||'').trim(),password:String(payload.password||'')});else writeSavedCred(roleKey,null);}}if(['change-password','set-password'].includes(form.dataset.action)){await signOut();return;}if(result.home){try{window.HocTotNative?.setUserRole?.(form.dataset.credRole||'');}catch{}location.assign(result.home);return;}await renderIdentity(root);}catch(e){notice(e.message,true);if(button)button.disabled=false;}});

 if(d.signed_in){
  const a=d.account;
  const codeLine=a?.role==='student'&&d.student_code?`<p class="small muted">Mã học sinh: <strong>${esc(d.student_code)}</strong>${a.email?` · Gmail: <strong>${esc(a.email)}</strong>`:''}</p>`:`<p class="small muted">${esc(a?.email||'')}</p>`;
  shell(`<h2>${esc(a?.alias||d.legacy?.alias)}</h2>${codeLine}<div class="row"><button type="button" class="btn" id="identity-logout">Đăng xuất</button>${d.is_admin?'<a class="btn" href="/admin/">Quản trị hệ thống</a>':''}</div>`);
  root.querySelector('#identity-logout').onclick=()=>signOut().catch(e=>notice(e.message,true));
  const card=root.querySelector('.login-card');
  if(a&&a.status!=='approved'){card.insertAdjacentHTML('beforeend',`<p>${a.status==='pending'?'Tài khoản giáo viên đang chờ Admin phê duyệt.':'Tài khoản chưa được phép sử dụng. Liên hệ Admin.'}</p>`);return;}
  if(a?.role==='student'){
   const classes=d.classes||[];
   card.insertAdjacentHTML('beforeend',`<h3>Các lớp của em</h3>${classes.length?classes.map(c=>`<a class="btn primary" href="${esc(c.home)}">${esc(c.name)} · ${esc(c.class_name)}</a>`).join(''):'<p class="muted">Chưa có lớp học nào. Hãy báo giáo viên thêm em vào lớp từ danh sách nhà trường.</p>'}`);
  }else if(a){
   card.insertAdjacentHTML('beforeend',`<a class="btn primary" href="${esc(d.home)}">Mở bàn giáo viên</a>`);
  }
  bind();return;
 }

 let tab=location.pathname.startsWith('/teacher')||url.searchParams.get('role')==='teacher'?'teacher':'student';
 function renderAuth(register=false){
  const tabs=`<div class="segmented" role="tablist" aria-label="Chọn đối tượng đăng nhập"><button type="button" role="tab" aria-selected="${tab==='student'}" data-tab="student" class="${tab==='student'?'active':''}">Học sinh</button><button type="button" role="tab" aria-selected="${tab==='teacher'}" data-tab="teacher" class="${tab==='teacher'?'active':''}">Giáo viên</button></div>`;
  const saved=readSavedCred(tab);
  const rememberRow=`<div class="ht-remember-row"><label class="check-label ht-remember-label"><input type="checkbox" class="ht-remember-chk" ${saved?'checked':''}><span>Ghi nhớ tài khoản &amp; mật khẩu</span></label><button type="button" class="mini-action ht-forget-btn" id="identity-forget">Xóa đã lưu</button></div>`;
  if(tab==='student'){
   shell(`${tabs}<form data-action="login" data-cred-role="student" class="stack">${field('Mã học sinh','identity','text','required autocomplete="username" maxlength="100" placeholder="Ví dụ: HS00001"')}${field('Mật khẩu','password','password','required maxlength="200" autocomplete="current-password" placeholder="Mật khẩu mặc định: @123"')}${rememberRow}<div class="ht-login-submit-row"><button class="btn primary ht-login-submit">Đăng nhập</button></div></form>${d.google_login?'<div class="divider"></div><a class="btn" id="google-login" href="/accounts/google/start">Tiếp tục bằng Google</a>':''}`);
  }else if(register){
   shell(`${tabs}<h2>Đăng ký tài khoản Giáo viên</h2><form data-action="register" class="stack"><input type="hidden" name="role" value="teacher">${field('Họ và tên','alias','text','required maxlength="100"')}${field('Tên đăng nhập','username','text','required minlength="3" maxlength="60" autocomplete="username"')}${field('Email (nếu có)','email','email','maxlength="320"')}${field('Mật khẩu (tối thiểu 12 ký tự)','password','password','required minlength="12" maxlength="200" autocomplete="new-password"')}<div class="ht-login-submit-row"><button class="btn primary ht-login-submit">Đăng ký</button></div></form><button type="button" class="btn ghost" id="toggle-register">Đã có tài khoản? Quay lại đăng nhập</button><p class="small muted">${d.teacher_approval_required?'Tài khoản giáo viên mới cần Admin phê duyệt trước khi sử dụng.':'Tài khoản giáo viên mới được sử dụng ngay.'}</p>`);
  }else{
   shell(`${tabs}<form data-action="login" data-cred-role="teacher" class="stack">${field('Tên đăng nhập hoặc email','identity','text','required autocomplete="username" maxlength="320" placeholder="Tên đăng nhập hoặc email"')}${field('Mật khẩu','password','password','required maxlength="200" autocomplete="current-password"')}${rememberRow}<div class="ht-login-submit-row"><button class="btn primary ht-login-submit">Đăng nhập</button></div></form>${d.google_login?'<div class="divider"></div><a class="btn" id="google-login" href="/accounts/google/start">Tiếp tục bằng Google</a>':''}<button type="button" class="btn ghost" id="toggle-register" style="justify-self:center">Giáo viên chưa có tài khoản? Đăng ký</button>`);
  }
  if(!register&&saved){
   const idInput=root.querySelector('form[data-action="login"] input[name="identity"]');
   const pwInput=root.querySelector('form[data-action="login"] input[name="password"]');
   if(idInput&&saved.identity)idInput.value=saved.identity;
   if(pwInput&&saved.password)pwInput.value=saved.password;
  }
  root.querySelector('#identity-forget')?.addEventListener('click',()=>{
   writeSavedCred(tab,null);
   const idInput=root.querySelector('form[data-action="login"] input[name="identity"]');
   const pwInput=root.querySelector('form[data-action="login"] input[name="password"]');
   const chk=root.querySelector('.ht-remember-chk');
   if(idInput)idInput.value='';
   if(pwInput)pwInput.value='';
   if(chk)chk.checked=false;
   notice('Đã xóa thông tin đăng nhập đã lưu trên thiết bị này.');
  });
  root.querySelectorAll('[data-tab]').forEach(btn=>btn.onclick=()=>{tab=btn.dataset.tab;renderAuth(false);});
  const toggle=root.querySelector('#toggle-register');if(toggle)toggle.onclick=()=>renderAuth(!register);
  bind();
 }
 renderAuth(false);
}
