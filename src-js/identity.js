import {APIError,sha,equal,text,code as normCode} from './core.js';
import {one,rows,newId,provision,account,systemAdmin} from './workspaces.js';
import {prepareBrowser,browserSession,requireEmptyBrowser,bindBrowser,logoutBrowser,limitLogin,sessionVersion} from './login-session.js';
import {teacherApprovalRequired,googleEnabled} from './accounts.js';
import {studentHome,ensureMasterAccount} from './enrollment.js';
const H={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(d,status=200,cookie)=>Response.json(d,{status,headers:{...H,...(cookie?{'Set-Cookie':cookie}:{})}});
export const LEGACY_ADMIN_ID=sha('HOC-TOT authenticated legacy administrator').slice(0,32);
export async function profile(env,id){return await one(env.DB,'SELECT * FROM ht_profiles WHERE account_id=?',[id]);}
export async function accountRole(env,a){return (await profile(env,a.id))?.role||'teacher';}
export async function passwordHash(env,password,salt){
 // A keyed pre-hash protects a database-only leak; the existing vault secret stays on the server.
 if(!env.GEMINI_VAULT_KEY)throw new APIError('Máy chủ chưa cấu hình bảo vệ mật khẩu.',503);
 const enc=new TextEncoder();
 const pepper=await crypto.subtle.importKey('raw',enc.encode(env.GEMINI_VAULT_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const material=await crypto.subtle.sign('HMAC',pepper,enc.encode('hoctot-password-v1\0'+password));
 const key=await crypto.subtle.importKey('raw',material,'PBKDF2',false,['deriveBits']);
 return Buffer.from(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:100000,hash:'SHA-256'},key,256)).toString('hex');
}
const inputPassword=p=>{if(typeof p!=='string'||!p.length||p.length>200)throw new APIError('Mật khẩu không hợp lệ.',400);return p;};
const passwordValue=(p,min=12)=>{if(typeof p!=='string'||p.length<min||p.length>200)throw new APIError(`Mật khẩu cần từ ${min} đến 200 ký tự.`,400);return p;};
const usernameValue=value=>{const name=text(value||'',60,true).toLowerCase();if(!/^[a-z0-9][a-z0-9._-]{2,59}$/.test(name)||['admin','teacher','legacy-admin'].includes(name))throw new APIError('Tên đăng nhập cần 3–60 chữ, số, dấu chấm, gạch dưới hoặc gạch ngang; không dùng tên hệ thống.',400);return name;};
const recentGoogle=s=>s?.user?.auth==='google'&&s.user.authenticated_at>Date.now()/1000-600;
export async function ensureLegacyAccount(env){
 // Called only AFTER verifying ADMIN_PASSWORD (never from an email or public registration).
 await env.DB.batch([
  env.DB.prepare('INSERT OR IGNORE INTO ht_accounts VALUES(?,?,?,?,?,?)').bind(LEGACY_ADMIN_ID,'legacy:admin','','Admin','approved',new Date().toISOString()),
  env.DB.prepare('INSERT OR IGNORE INTO ht_legacy_admin VALUES(?)').bind(LEGACY_ADMIN_ID),
 ]);
 return LEGACY_ADMIN_ID;
}
export async function landing(env,a){
 const p=await profile(env,a.id);
 if(p?.role==='student')return '/student/';
 if(a.status!=='approved')return '/';
 return '/teacher/';
}
export async function identityRoute(request,env){
 const url=new URL(request.url),op=url.pathname.replace('/auth/api/','');
 try{
  if(request.method==='GET'&&op==='session'){
   const prepared=await prepareBrowser(env,request),s=prepared.session;
   const a=s.principal?.startsWith('account:')?await one(env.DB,'SELECT * FROM ht_accounts WHERE id=?',[s.principal.slice(8)]):null;
   const p=a?await profile(env,a.id):null;
   const hasGoogleLink=a?!!await one(env.DB,'SELECT account_id FROM ht_google_links WHERE account_id=?',[a.id]):false;
   const canLinkGoogle=!!p?.password_hash&&a&&(a.google_sub.startsWith('password:')||a.google_sub.startsWith('student:'))&&!hasGoogleLink;
   const methods={password_enabled:!!p?.password_hash,password_setup_allowed:!!a&&a.id!==LEGACY_ADMIN_ID&&!p?.password_hash&&recentGoogle(s),can_link_google:canLinkGoogle};
   return json({...methods,session_version:sessionVersion(s),account:a?{id:a.id,alias:a.alias,email:a.email,status:a.status,role:p?.role||'teacher',profile_complete:true}:null,legacy:s.principal?.startsWith('legacy:')?s.user:null,signed_in:!!s.principal,is_admin:a?await systemAdmin(env,request,a):false,google_login:googleEnabled(env),teacher_approval_required:await teacherApprovalRequired(env),home:a?await landing(env,a):s.user?.home||'/',...(a?.status==='approved'&&p?.role==='student'?await studentHome(env,a):{})},200,prepared.cookie);
  }
  if(request.method!=='POST'||request.headers.get('Origin')!==url.origin||request.headers.get('Content-Type')?.split(';')[0]!=='application/json')throw new APIError('Yêu cầu không hợp lệ.',403);
  const raw=await request.text();if(raw.length>6000)throw new APIError('Yêu cầu quá dài.',413);
  let p;try{p=JSON.parse(raw);}catch{throw new APIError('JSON không hợp lệ.',400);}
  if(!p||typeof p!=='object'||Array.isArray(p))throw new APIError('Thông tin không hợp lệ.',400);
  if(op==='logout'){const r=await logoutBrowser(env,request);return json(r.data,200,r.cookie);}
  if(op==='register'){
   await requireEmptyBrowser(env,request);await limitLogin(env,request,p.username||'registration');
   const role=p.role||'teacher';
   if(role!=='teacher')throw new APIError('Tài khoản học sinh do nhà trường cấp mã. Hãy đăng nhập bằng Mã học sinh do giáo viên cung cấp.',403);
   const alias=text(p.alias||'',100,true),username=text(p.username||'',60,true).toLowerCase(),email=text(p.email||'',320).toLowerCase();
   if(!/^[a-z0-9][a-z0-9._-]{2,59}$/.test(username)||['admin','teacher','legacy-admin'].includes(username))throw new APIError('Tên đăng nhập cần 3–60 chữ, số, dấu chấm, gạch dưới hoặc gạch ngang; không dùng tên hệ thống.',400);
   if(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new APIError('Email không hợp lệ.',400);
   if(await one(env.DB,'SELECT id FROM ht_accounts WHERE lower(email)=? AND email!=\'\'',[email])||await one(env.DB,'SELECT account_id FROM ht_profiles WHERE username=? OR (login_email=? AND login_email IS NOT NULL)',[username,email]))throw new APIError('Thông tin đăng ký đã được sử dụng.',409);
   const salt=newId(),hash=await passwordHash(env,passwordValue(p.password,12),salt),id=newId();
   const status=!await teacherApprovalRequired(env)?'approved':'pending';
   await env.DB.batch([
    env.DB.prepare('INSERT INTO ht_accounts VALUES(?,?,?,?,?,?)').bind(id,'password:'+id,email,alias,status,new Date().toISOString()),
    env.DB.prepare('INSERT INTO ht_profiles(account_id,role,username,login_email,password_salt,password_hash) VALUES(?,?,?,?,?,?)').bind(id,'teacher',username,email||null,salt,hash),
   ]);
   if(status==='approved')await provision(env,id,'Cá nhân · '+alias,'personal',id);
   await bindBrowser(env,request,'account:'+id,{account_id:id});
   return json({ok:true,home:await landing(env,{id,status})},201);
  }
  if(op==='login'){
   await requireEmptyBrowser(env,request);
   const identity=text(p.identity||'',320,true).toLowerCase();await limitLogin(env,request,identity);
   const password=inputPassword(p.password);
   const adminEmail=typeof env.ADMIN_EMAIL==='string'?env.ADMIN_EMAIL.trim().toLowerCase():'';
   if(identity==='admin'||(adminEmail&&identity===adminEmail&&env.ADMIN_PASSWORD&&equal(password,env.ADMIN_PASSWORD))){
    if(!env.ADMIN_PASSWORD||!equal(password,env.ADMIN_PASSWORD))throw new APIError('Tài khoản hoặc mật khẩu không đúng.',401);
    const id=await ensureLegacyAccount(env);await bindBrowser(env,request,'account:'+id,{account_id:id});return json({ok:true,home:'/teacher/'});
   }
   let row=await one(env.DB,'SELECT p.*,a.status FROM ht_profiles p JOIN ht_accounts a ON a.id=p.account_id WHERE p.username=? OR p.login_email=?',[identity,identity]);
   if(!row){
    // Upgrade a legacy master-roster student on first unified login with default password @123.
    const canonical=normCode(identity);
    if(canonical){
     const candidates=await rows(env.DB,"SELECT data FROM pc_entities WHERE kind='student'");
     const legacyStudent=candidates.map(r=>JSON.parse(r.data)).find(s=>!s.archived_at&&normCode(s.student_code||'')===canonical);
     if(legacyStudent&&equal(password,'@123')){
      await ensureMasterAccount(env,legacyStudent);
      row=await one(env.DB,'SELECT p.*,a.status FROM ht_profiles p JOIN ht_accounts a ON a.id=p.account_id WHERE p.username=?',[canonical.toLowerCase()]);
     }
    }
   }
   const hash=await passwordHash(env,password,row?.password_salt||'nonexistent-account');
   if(!row?.password_hash||!equal(row.password_hash,hash))throw new APIError('Tài khoản hoặc mật khẩu không đúng.',401);
   if(['locked','rejected'].includes(row.status))throw new APIError('Tài khoản đã khóa hoặc chưa được chấp nhận.',403);
   // Repair an interrupted provisioning only for an already approved teacher account.
   if(row.status==='approved'&&row.role==='teacher'&&!await one(env.DB,'SELECT id FROM ht_workspaces WHERE id=?',[row.account_id]))await provision(env,row.account_id,'Cá nhân','personal',row.account_id);
   await bindBrowser(env,request,'account:'+row.account_id,{account_id:row.account_id});
   return json({ok:true,home:await landing(env,{id:row.account_id,status:row.status})});
  }
  const a=await account(env,request);if(!a||a.status!=='approved')throw new APIError('Cần tài khoản đã được kích hoạt.',403);
  if(op==='set-password'){
   const s=await browserSession(env,request),old=await profile(env,a.id);
   if(a.id===LEGACY_ADMIN_ID||old?.password_hash||!recentGoogle(s))throw new APIError('Hãy đăng xuất và đăng nhập lại bằng Google trước khi tạo mật khẩu.',403);
   await limitLogin(env,request,a.id);
   const username=usernameValue(p.username),salt=newId(),hash=await passwordHash(env,passwordValue(p.new_password,12),salt);
   if(await one(env.DB,'SELECT account_id FROM ht_profiles WHERE (username=? OR login_email=?) AND account_id!=?',[username,a.email.toLowerCase(),a.id]))throw new APIError('Tên đăng nhập đã được sử dụng.',409);
   await env.DB.batch([
    env.DB.prepare("INSERT INTO ht_profiles(account_id,role,username,login_email,password_salt,password_hash,email_verified) VALUES(?,'teacher',?,?,?,?,1) ON CONFLICT(account_id) DO UPDATE SET username=excluded.username,login_email=excluded.login_email,password_salt=excluded.password_salt,password_hash=excluded.password_hash,email_verified=1 WHERE ht_profiles.password_hash IS NULL").bind(a.id,username,a.email.toLowerCase(),salt,hash),
    env.DB.prepare('DELETE FROM ht_login_sessions WHERE principal=?').bind('account:'+a.id),
   ]);
   return json({ok:true});
  }
  if(op==='change-password'){
   await limitLogin(env,request,a.id);const old=await profile(env,a.id);
   if(!old?.password_hash||!equal(await passwordHash(env,inputPassword(p.current_password),old.password_salt),old.password_hash))throw new APIError('Mật khẩu hiện tại không đúng.',403);
   const minLen=old.role==='student'?6:12;
   const salt=newId(),hash=await passwordHash(env,passwordValue(p.new_password,minLen),salt);
   await env.DB.batch([env.DB.prepare('UPDATE ht_profiles SET password_salt=?,password_hash=? WHERE account_id=?').bind(salt,hash,a.id),env.DB.prepare('DELETE FROM ht_login_sessions WHERE principal=?').bind('account:'+a.id)]);
   return json({ok:true});
  }
  throw new APIError('Không tìm thấy chức năng.',404);
 }catch(e){if(!(e instanceof APIError))console.error('identity_failed',e.name);return json({error:e instanceof APIError?e.message:'Không xử lý được tài khoản. Kiểm tra migration bổ sung.'},e.status||500);}
}
