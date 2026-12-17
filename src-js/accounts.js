import { APIError, sha } from './core.js';
import { account, cookieValue, systemAdmin, newId, one, provision, rows, validId, scopedEnv } from './workspaces.js';
import { adminAssignmentsData, adminSaveTeacherAssignments, adminAddSubject, adminDeleteTeacher } from './collaboration.js';
import { Store } from './store.js';
import { promptLibrary, receiveSharedPrompt } from './prompt-library.js';
import { loadTelegramConfig, sendTelegram } from './telegram.js';
import {prepareBrowser,browserSession,requireEmptyBrowser,bindBrowser,logoutBrowser,loginCookie} from './login-session.js';
import {accountRole,profile,landing,ensureLegacyAccount,LEGACY_ADMIN_ID} from './identity.js';
const H={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{...H,...headers}});
const cookie=(name,value,age)=>`${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const redirect=(where,headers={})=>new Response(null,{status:303,headers:{...H,Location:where,...headers}});
const stamp=()=>new Date().toISOString();
const NATIVE_APP_RE=/^vn\.hoctot\.student(?:\.staging)?$/;
const nativeHandoffPage=(deepLink)=>new Response(
 `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0;url=${deepLink}"><title>Đang quay lại học tốt…</title><style>body{font-family:system-ui,-apple-system,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#f4f7f5;color:#173226;padding:24px;text-align:center}.box{background:#fff;border:1px solid #d7e5dd;border-radius:16px;padding:24px;max-width:360px;width:100%;box-shadow:0 8px 24px rgba(0,0,0,.06)}a{display:inline-block;margin-top:14px;padding:12px 20px;border-radius:10px;background:#1c4f3b;color:#fff;font-weight:700;text-decoration:none}</style></head><body><div class="box"><h2 style="margin:0 0 8px;font-size:18px">Đăng nhập Google thành công</h2><p style="margin:0;font-size:14px;color:#4a6056">Đang tự động quay lại ứng dụng <b>học tốt</b>…</p><a href="${deepLink}">Mở lại ứng dụng</a></div></body></html>`,
 {status:200,headers:{...H,'Content-Type':'text/html; charset=utf-8','Set-Cookie':cookie('ht_oauth','',0)}}
);
async function finishGoogleSignIn(env,request,accountId,dest,flow){
 if(flow.native_app&&NATIVE_APP_RE.test(flow.native_app)){
  const ticket=newId()+newId();
  await rows(env.DB,'INSERT INTO ht_oauth VALUES(?,?,?)',[sha(ticket),JSON.stringify({kind:'native_ticket',account_id:accountId,landing:dest}),Date.now()/1000+60]);
  return nativeHandoffPage(`hoctot-auth://${flow.native_app}/callback?ticket=${ticket}`);
 }
 await bindBrowser(env,request,'account:'+accountId,{account_id:accountId,auth:'google',authenticated_at:Date.now()/1000},flow.generation);
 return redirect(dest,{'Set-Cookie':cookie('ht_oauth','',0)});
}
export async function teacherApprovalRequired(env){
 const row=await one(env.DB,'SELECT teacher_approval_required FROM ht_registration_policy WHERE id=1');
 return row?.teacher_approval_required!==0;
}
// The public origin is deployment configuration, not an OAuth credential.
// Keep the legacy secret as a fallback for existing installations.
function googleOrigin(env){
 const value=env.GOOGLE_LOGIN_PUBLIC_ORIGIN??env.GOOGLE_LOGIN_ORIGIN;
 if(typeof value!=='string')return '';
 let raw=value.trim();
 if((raw.startsWith('"')&&raw.endsWith('"'))||(raw.startsWith("'")&&raw.endsWith("'")))raw=raw.slice(1,-1).trim();
 if(!/^https:\/\//i.test(raw)||/[\s\\?#]/.test(raw))return '';
 try{
  const parsed=new URL(raw);
  if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.pathname!=='/')return '';
  return parsed.origin;
 }catch{return '';}
}
export function googleEnabled(env){return !!(env.GOOGLE_LOGIN_CLIENT_ID&&env.GOOGLE_LOGIN_CLIENT_SECRET&&googleOrigin(env));}
const requireApproved=a=>{if(a?.status!=='approved')throw new APIError('Tài khoản chưa được phê duyệt hoặc đã khóa.',403);return a;};
const label=(s,max=100)=>{if(typeof s!=='string'||!s.trim()||s.trim().length>max)throw new APIError('Tên không hợp lệ.',400);return s.trim();};
async function audit(env,actor,action,target){await rows(env.DB,'INSERT INTO ht_audit VALUES(?,?,?,?,?)',[newId(),actor,action,target,stamp()]);}
export async function googleLogout(env,request){const r=await logoutBrowser(env,request);return json(r.data,200,{'Set-Cookie':r.cookie});}
async function personalPromptStore(env,accountId,write=false){
 if(!validId(accountId))throw new APIError('Tài khoản không hợp lệ.',400);
 const w=accountId===LEGACY_ADMIN_ID?{id:'',status:'approved'}:await one(env.DB,"SELECT w.id,a.status FROM ht_workspaces w JOIN ht_accounts a ON a.id=w.owner_id WHERE w.owner_id=? AND w.kind='personal'",[accountId]);
 if(!w||(write&&w.status!=='approved'))throw new APIError('Chưa có không gian cá nhân được phép sử dụng.',404);
 const db=new Store(w.id?scopedEnv(env,w.id):env);
 try{await db.load(write,{kinds:['prompt_version'],events:false});return db;}catch(e){await db.release();throw e;}
}
export async function accountsRoute(request,env,ctx){
 const url=new URL(request.url),path=url.pathname,admin=path.startsWith('/teacher/accounts/')||path.startsWith('/admin/');
 const route=path.replace(/^\/(?:(?:teacher\/)?accounts|admin)\/?/,'');
 try {
  const origin=googleOrigin(env);
  if(origin&&url.origin!==origin||!['https:'].includes(url.protocol)&&!['127.0.0.1','localhost'].includes(url.hostname))throw new APIError('Địa chỉ đăng nhập không hợp lệ.',403);
  if(route.startsWith('google/')&&!googleEnabled(env))throw new APIError('Chưa cấu hình đăng nhập Google.',503);
  const callback=origin+'/accounts/google/callback';
  if(request.method==='GET'&&route==='google/start'&&!admin){
   const prepared=await prepareBrowser(env,request),session=prepared.session,link=url.searchParams.get('link')==='1';
   const rawNative=url.searchParams.get('native_app')||'';
   const nativeApp=(!link&&NATIVE_APP_RE.test(rawNative))?rawNative:null;
   if(session.principal&&!link&&!nativeApp)throw new APIError('Hãy đăng xuất trước khi đăng nhập tài khoản khác.',409);
   if(link&&(!session.principal?.startsWith('account:')||!await account(env,request)))throw new APIError('Đăng nhập tài khoản mật khẩu trước khi liên kết Google.',403);
   const state=newId()+newId(),verifier=newId()+newId();
   await rows(env.DB,'INSERT INTO ht_oauth VALUES(?,?,?)',[sha(state),JSON.stringify({verifier,token:session.token,generation:session.generation,role:'teacher',principal:link?session.principal:null,native_app:nativeApp}),Date.now()/1000+600]);
   const challenge=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url');
   const q=new URLSearchParams({client_id:env.GOOGLE_LOGIN_CLIENT_ID,redirect_uri:callback,response_type:'code',scope:'openid email profile',state,code_challenge:challenge,code_challenge_method:'S256',prompt:'select_account'});
   const response=redirect('https://accounts.google.com/o/oauth2/v2/auth?'+q,{'Set-Cookie':cookie('ht_oauth',state,600)});if(prepared.cookie)response.headers.append('Set-Cookie',prepared.cookie);return response;
  }
  if(request.method==='GET'&&route==='google/callback'&&!admin){
   const state=url.searchParams.get('state'),code=url.searchParams.get('code');
   if(!state||!code||state!==cookieValue(request,'ht_oauth')||!/^[a-f0-9]{64}$/.test(state))throw new APIError('Phiên đăng nhập Google không hợp lệ. Hãy thử lại.',403);
   const proof=await one(env.DB,'DELETE FROM ht_oauth WHERE state=? AND expires_at>? RETURNING verifier',[sha(state),Date.now()/1000]);
   if(!proof)throw new APIError('Phiên đăng nhập hết hạn hoặc đã dùng.',403);
   const flow=JSON.parse(proof.verifier),session=await browserSession(env,request);
   if(!session||session.token!==flow.token||session.generation!==flow.generation||(!flow.native_app&&session.principal!==flow.principal))throw new APIError('Phiên đăng nhập đã thay đổi. Hãy bắt đầu lại.',409);
   const fetcher=env.__FETCH||fetch;
   const token=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:env.GOOGLE_LOGIN_CLIENT_ID,client_secret:env.GOOGLE_LOGIN_CLIENT_SECRET,redirect_uri:callback,grant_type:'authorization_code',code,code_verifier:flow.verifier})});
   if(!token.ok)throw new APIError('Google không cấp quyền đăng nhập.',403);
   const t=await token.json();if(!t.access_token)throw new APIError('Không nhận được mã xác thực Google.',403);
   const userinfo=await fetcher('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+t.access_token}});
   if(!userinfo.ok)throw new APIError('Không xác minh được tài khoản Google.',403);
   const u=await userinfo.json();if(typeof u.sub!=='string'||!u.sub||u.email_verified!==true||typeof u.email!=='string'||!u.email)throw new APIError('Google chưa xác minh email.',403);
   const id=newId(),email=u.email.toLowerCase().slice(0,320),alias=String(u.name||email).slice(0,100);
   if(flow.principal){
    const current=await account(env,request),p=await profile(env,current.id);
    if(!p?.password_hash)throw new APIError('Tài khoản chưa hỗ trợ liên kết Google.',403);
    if(p.role!=='student'&&current.email.toLowerCase()!==email)throw new APIError('Google phải có cùng email của tài khoản đang liên kết.',403);
    const otherSub=await one(env.DB,'SELECT id FROM ht_accounts WHERE google_sub=?',[u.sub]);
    const otherLink=await one(env.DB,'SELECT account_id FROM ht_google_links WHERE google_sub=?',[u.sub]);
    const otherEmail=await one(env.DB,'SELECT id FROM ht_accounts WHERE lower(email)=? AND id!=?',[email,current.id]);
    if((otherSub&&otherSub.id!==current.id)||(otherLink&&otherLink.account_id!==current.id)||otherEmail)throw new APIError('Tài khoản Google này đã thuộc một tài khoản khác.',409);
    const stmts=[
     env.DB.prepare('INSERT INTO ht_google_links VALUES(?,?)').bind(u.sub,current.id),
     env.DB.prepare('UPDATE ht_profiles SET login_email=?,email_verified=1 WHERE account_id=?').bind(email,current.id),
    ];
    if(p.role==='student')stmts.push(env.DB.prepare('UPDATE ht_accounts SET email=? WHERE id=?').bind(email,current.id));
    await env.DB.batch(stmts);
    return redirect(p.role==='student'?'/?account=1':await landing(env,current),{'Set-Cookie':cookie('ht_oauth','',0)});
   }
   const adminEmail=typeof env.ADMIN_EMAIL==='string'?env.ADMIN_EMAIL.trim().toLowerCase():'';
   if(adminEmail&&email===adminEmail){
    const adminId=await ensureLegacyAccount(env);
    await env.DB.batch([
     env.DB.prepare('UPDATE ht_accounts SET email=?,alias=? WHERE id=?').bind(email,alias||'Admin',adminId),
     env.DB.prepare('INSERT OR REPLACE INTO ht_google_links(google_sub,account_id) VALUES(?,?)').bind(u.sub,adminId),
    ]);
    return finishGoogleSignIn(env,request,adminId,'/teacher/',flow);
   }
   const linked=await one(env.DB,'SELECT account_id FROM ht_google_links WHERE google_sub=?',[u.sub]);
   if(linked){const a=await one(env.DB,'SELECT * FROM ht_accounts WHERE id=?',[linked.account_id]);if(['locked','rejected'].includes(a.status))throw new APIError('Tài khoản đã khóa.',403);return finishGoogleSignIn(env,request,a.id,await landing(env,a),flow);}
   if(await one(env.DB,'SELECT id FROM ht_accounts WHERE lower(email)=? AND google_sub!=?',[email,u.sub]))throw new APIError('Email đã có tài khoản. Đăng nhập bằng mật khẩu rồi liên kết Google trong tài khoản.',409);
   const needsApproval=await teacherApprovalRequired(env);
   const fresh=await one(env.DB,'INSERT INTO ht_accounts VALUES(?,?,?,?,?,?) ON CONFLICT(google_sub) DO NOTHING RETURNING id',[id,u.sub,email,alias,'pending',stamp()]);
   await rows(env.DB,'UPDATE ht_accounts SET email=?,alias=? WHERE google_sub=?',[email,alias,u.sub]);
   if(fresh)await rows(env.DB,'INSERT INTO ht_profiles(account_id,role,email_verified) VALUES(?,?,1)',[id,flow.role]);
   if(fresh&&flow.role==='student')await rows(env.DB,"UPDATE ht_accounts SET status='approved' WHERE id=?",[id]);
   if(fresh&&flow.role==='teacher'&&!needsApproval){
    await provision(env,id,'Cá nhân · '+alias,'personal',id,[env.DB.prepare("UPDATE ht_accounts SET status='approved' WHERE id=? AND status='pending'").bind(id)]);
   }
   const a=await one(env.DB,'SELECT * FROM ht_accounts WHERE google_sub=?',[u.sub]);
   if(fresh&&flow.role==='teacher'&&needsApproval&&ctx?.waitUntil)ctx.waitUntil((async()=>{try{const db=new Store(env);const conf=await loadTelegramConfig(env,db);await sendTelegram(env,conf.token,conf.chatId,'Học Tốt: yêu cầu đăng ký giáo viên mới: '+email);}catch{}})());
   if(['locked','rejected'].includes(a.status))throw new APIError('Tài khoản đã khóa hoặc bị từ chối.',403);
   return finishGoogleSignIn(env,request,a.id,await landing(env,a),flow);
  }
  if(request.method==='GET'&&route==='google/native-exchange'&&!admin){
   const ticket=url.searchParams.get('ticket')||'';
   if(!/^[a-f0-9]{64}$/.test(ticket))throw new APIError('Vé đăng nhập không hợp lệ.',403);
   const proof=await one(env.DB,'DELETE FROM ht_oauth WHERE state=? AND expires_at>? RETURNING verifier',[sha(ticket),Date.now()/1000]);
   if(!proof)throw new APIError('Vé đăng nhập đã hết hạn hoặc đã dùng. Hãy thử lại.',403);
   const data=JSON.parse(proof.verifier);
   if(data.kind!=='native_ticket'||!data.account_id)throw new APIError('Vé đăng nhập không hợp lệ.',403);
   const a=await one(env.DB,'SELECT * FROM ht_accounts WHERE id=?',[data.account_id]);
   if(!a||['locked','rejected'].includes(a.status))throw new APIError('Tài khoản đã khóa hoặc không tồn tại.',403);
   const rawToken=newId()+newId();
   const userObj={account_id:a.id,auth:'google',authenticated_at:Date.now()/1000};
   await rows(env.DB,'INSERT INTO ht_login_sessions(token,principal,data,generation,expires_at) VALUES(?,?,?,1,?)',[sha(rawToken),'account:'+a.id,JSON.stringify(userObj),Date.now()/1000+43200]);
   const dest=typeof data.landing==='string'&&data.landing.startsWith('/')?data.landing:(await landing(env,a));
   return redirect(dest,{'Set-Cookie':loginCookie(request,rawToken)});
  }
  if(!route||route==='index.html'){
   if(admin&&!await systemAdmin(env,request))return json({error:'Chỉ quản trị viên được mở trang quản trị.'},403);
   // Fetch the canonical asset URL; /accounts.html redirects to /accounts.
   const target=new URL('/accounts',url);return env.ASSETS.fetch(new Request(target,request));
  }
  if(!route.startsWith('api/'))throw new APIError('Không tìm thấy chức năng.',404);
  const op=route.slice(4);
  if(admin&&request.method==='GET'&&op==='prompts'){
   if(!await systemAdmin(env,request))throw new APIError('Cần đăng nhập Admin.',403);
   const db=await personalPromptStore(env,url.searchParams.get('id'));
   try{return json({prompts:['grading','authoring','ocr','hints'].map(kind=>({kind,...promptLibrary(db,kind)}))});}finally{await db.release();}
  }
  if(request.method==='GET'&&op==='data'){
   if(admin){if(!await systemAdmin(env,request))throw new APIError('Cần đăng nhập Admin.',403);return json({admin:true,is_admin:true,teacher_approval_required:await teacherApprovalRequired(env),...await adminAssignmentsData(env)});}
   const a=await account(env,request),is_admin=await systemAdmin(env,request,a);if(!a)return json({account:null,is_admin,teacher_approval_required:await teacherApprovalRequired(env)});
   const safe={id:a.id,email:a.email,alias:a.alias,status:a.status,role:await accountRole(env,a)};
   return json({account:safe,is_admin,teacher_approval_required:await teacherApprovalRequired(env)});
  }
  if(request.method!=='POST'||request.headers.get('Origin')!==url.origin||request.headers.get('Content-Type')?.split(';')[0]!=='application/json')throw new APIError('Yêu cầu không hợp lệ.',403);
  const raw=await request.text();if(raw.length>5000)throw new APIError('Yêu cầu quá dài.',400);const p=JSON.parse(raw);
  if(admin){
   if(!await systemAdmin(env,request))throw new APIError('Cần đăng nhập Admin.',403);
   if(op==='share-prompt'){
    if(p.source_id===p.target_id||!['grading','authoring'].includes(p.kind))throw new APIError('Chọn giáo viên nhận và loại Prompt hợp lệ.',400);
    const sourceDb=await personalPromptStore(env,p.source_id);
    let version;
    try{version=promptLibrary(sourceDb,p.kind).versions.find(v=>v.id===p.version_id);if(!version||version.revision!==p.expected_revision)throw new APIError('Prompt đã thay đổi. Tải lại trước khi chia sẻ.',409);}finally{await sourceDb.release();}
    const targetDb=await personalPromptStore(env,p.target_id,true);
    try{
     const actor=(await account(env,request))?.id||'legacy-admin';
     const item=receiveSharedPrompt(targetDb,p.kind,version,actor);
     targetDb.extra.push(['INSERT INTO ht_audit VALUES(?,?,?,?,?)',[newId(),actor,'prompt_shared',p.target_id,stamp()]]);
     await targetDb.commit();return json({ok:true,prompt_id:item.id});
    }finally{await targetDb.release();}
   }
   if(op==='assign-matrix'){
    const actor=(await account(env,request))?.id||LEGACY_ADMIN_ID;
    return json(await adminSaveTeacherAssignments(env,actor,p));
   }
   if(op==='add-subject'){
    const actor=(await account(env,request))?.id||LEGACY_ADMIN_ID;
    return json(await adminAddSubject(env,actor,p));
   }
   if(op==='delete-teacher'){
    const actor=(await account(env,request))?.id||LEGACY_ADMIN_ID;
    return json(await adminDeleteTeacher(env,actor,p));
   }
   if(op==='registration-policy'){
    if(typeof p.teacher_approval_required!=='boolean')throw new APIError('Cấu hình không hợp lệ.',400);
    await env.DB.batch([env.DB.prepare('UPDATE ht_registration_policy SET teacher_approval_required=? WHERE id=1').bind(p.teacher_approval_required?1:0),env.DB.prepare('INSERT INTO ht_audit VALUES(?,?,?,?,?)').bind(newId(),'admin','teacher_approval_'+(p.teacher_approval_required?'on':'off'),'registration-policy',stamp())]);
    return json({ok:true});
   }
   if(op!=='status'||!validId(p.id)||!['approved','rejected','locked'].includes(p.status))throw new APIError('Thao tác không hợp lệ.',400);
   const a=await one(env.DB,'SELECT * FROM ht_accounts WHERE id=?',[p.id]);if(!a)throw new APIError('Không tìm thấy tài khoản.',404);
   if(a.id===LEGACY_ADMIN_ID||await accountRole(env,a)!=='teacher')throw new APIError('Không thể thay đổi tài khoản này tại mục duyệt giáo viên.',403);
   if(p.status==='approved'){
    const existing=await one(env.DB,"SELECT id FROM ht_workspaces WHERE owner_id=? AND kind='personal'",[a.id]);
    if(!existing)await provision(env,a.id,'Cá nhân · '+a.alias,'personal',a.id);
   }
   await rows(env.DB,'UPDATE ht_accounts SET status=? WHERE id=?',[p.status,a.id]);
   if(p.status!=='approved')await env.DB.batch([env.DB.prepare('DELETE FROM ht_sessions WHERE account_id=?').bind(a.id),env.DB.prepare('DELETE FROM ht_login_sessions WHERE principal=?').bind('account:'+a.id)]);
   await audit(env,'teacher','account_'+p.status,a.id);return json({ok:true});
  }
  if(op==='logout')return googleLogout(env,request);
  throw new APIError('Chỉ Quản trị viên được phân công giảng dạy.',403);
 } catch(e){if(!(e instanceof APIError))console.error('accounts_failed',e.name);return json({error:e instanceof APIError?e.message:'Không xử lý được tài khoản. Kiểm tra migration và cấu hình Google.'},e.status||500);}
}
