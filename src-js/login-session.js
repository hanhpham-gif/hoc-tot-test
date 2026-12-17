import { APIError, sha } from './core.js';
const root = env => env.ROOT_DB || env.DB;
const query = async (env, sql, args=[]) => (await root(env).prepare(sql).bind(...args).all()).results;
export const sessionCookie = request => request.headers.get('Cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('ht_login='))?.slice(9)||'';
export function loginCookie(request, token, age=43200) {
 return `ht_login=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${new URL(request.url).protocol==='https:'?'; Secure':''}`;
}
export async function browserSession(env,request) {
 const token=sessionCookie(request);if(!/^[a-f0-9]{64}$/.test(token))return null;
 const row=(await query(env,'SELECT * FROM ht_login_sessions WHERE token=? AND expires_at>?',[sha(token),Date.now()/1000]))[0];
 if(!row)return null;
 return {...row,user:row.data?JSON.parse(row.data):null};
}
export async function prepareBrowser(env,request) {
 const existing=await browserSession(env,request);if(existing)return {session:existing};
 const token=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
 await query(env,'INSERT INTO ht_login_sessions(token,expires_at) VALUES(?,?)',[sha(token),Date.now()/1000+43200]);
 return {cookie:loginCookie(request,token),session:{token:sha(token),generation:0,principal:null}};
}
export async function requireEmptyBrowser(env,request) {
 const s=await browserSession(env,request);
 if(!s)throw new APIError('Mở trang đăng nhập rồi thử lại.',428);
 if(s.principal)throw new APIError('Hãy đăng xuất tài khoản đang dùng trước khi đăng nhập tài khoản khác.',409);
 return s;
}
export async function bindBrowser(env,request,principal,user,expectedGeneration) {
 const s=await requireEmptyBrowser(env,request);
 const row=(await query(env,'UPDATE ht_login_sessions SET principal=?,data=?,generation=generation+1 WHERE token=? AND principal IS NULL AND generation=? AND expires_at>? RETURNING token', [principal,JSON.stringify(user),s.token,expectedGeneration??s.generation,Date.now()/1000]))[0];
 if(!row)throw new APIError('Phiên đăng nhập đã thay đổi. Tải lại trang.',409);
 return user;
}
export async function logoutBrowser(env,request) {
 const s=await browserSession(env,request);
 if(s)await query(env,'DELETE FROM ht_login_sessions WHERE token=?',[s.token]);
 // Old per-portal cookies are never accepted by stage 2, including after logout.
 return {data:{ok:true},cookie:loginCookie(request,'',0)};
}
export async function limitLogin(env,request,identity='') {
 const ip=request.headers.get('CF-Connecting-IP')||'local';
 const window=Math.floor(Date.now()/60000);
 for(const [key,limit] of [[`ip:${ip}`,250],[`id:${identity.toLowerCase()}`,12]]){
  const row=(await query(env,'INSERT INTO ht_login_limits VALUES(?,?,1) ON CONFLICT(bucket,window) DO UPDATE SET attempts=attempts+1 RETURNING attempts',[sha(key),window]))[0];
  if(row.attempts>limit)throw new APIError('Đã thử quá nhiều lần. Hãy chờ một phút.',429);
 }
}
export const sessionVersion=s=>s?sha(s.token+':'+s.generation):'';
export async function guardBrowserRequest(env,request){
 if(request.method!=='POST'||/\/(login|register|logout)$/.test(new URL(request.url).pathname))return;
 const s=await browserSession(env,request);
 if(s?.principal&&request.headers.get('X-HT-Session')!==sessionVersion(s))throw new APIError('Phiên tài khoản đã thay đổi. Tải lại trang trước khi tiếp tục.',401);
}
