import seed from './seed.json' with {type:'json'};
import {APIError,sha} from './core.js';
import { Store } from './store.js';
import {browserSession} from './login-session.js';
const names=['pc_settings','pc_entities','pc_events','pc_sessions','pc_files','pc_credentials','pc_locks','pc_guard','pc_login_attempts','pc_auth_challenges','pc_uploads','students','submissions','gemini_key_vault'];
// SQL is authored by the application, never supplied by a user. The workspace id is validated, and every known business table is mapped.
const pattern=new RegExp('\\b('+names.join('|')+')\\b','g');
export const validId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
export const newId=()=>crypto.randomUUID().replaceAll('-','');
export async function rows(db,sql,args=[]){return (await db.prepare(sql).bind(...args).all()).results;}
export const one=async(db,sql,args=[])=>(await rows(db,sql,args))[0];
export function scopedEnv(env,id){
 if(!validId(id))throw new APIError('Không gian không hợp lệ.',404);
 const prefix='w_'+id+'_';
 const db={prepare(sql){return env.DB.prepare(sql.replace(pattern,(_,name)=>prefix+name));},batch(stmts){return env.DB.batch(stmts);}};
 // Never inherit the old teacher password or Gemini fallback keys.
 return {...env,ROOT_DB:env.ROOT_DB||env.DB,ROOT_ENV:env.ROOT_ENV||env,DB:db,ADMIN_PASSWORD:undefined,GEMINI_API_KEYS:undefined,WORKSPACE_ID:id};
}
const schemas=[
 'CREATE TABLE IF NOT EXISTS pc_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pc_entities(kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(kind,id))',
 'CREATE TABLE IF NOT EXISTS pc_events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,actor TEXT NOT NULL,subject TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pc_sessions(token TEXT PRIMARY KEY,data TEXT NOT NULL,expires_at REAL NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pc_files(path TEXT PRIMARY KEY,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pc_credentials(id INTEGER PRIMARY KEY CHECK(id=1),nonce TEXT NOT NULL,ciphertext TEXT NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pc_locks(id INTEGER PRIMARY KEY CHECK(id=1),token TEXT NOT NULL,expires_at REAL NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pc_guard(id INTEGER PRIMARY KEY CHECK(id=1))',
 'CREATE TABLE IF NOT EXISTS pc_login_attempts(ip_hash TEXT NOT NULL,minute INTEGER NOT NULL,attempts INTEGER NOT NULL,PRIMARY KEY(ip_hash,minute))',
 'CREATE TABLE IF NOT EXISTS pc_auth_challenges(digest TEXT PRIMARY KEY,expires_at INTEGER NOT NULL)',
 'CREATE TABLE IF NOT EXISTS pc_uploads(id TEXT PRIMARY KEY,owner TEXT NOT NULL,drive_id TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,extension TEXT NOT NULL,expires_at REAL NOT NULL)',
 // Legacy tables are empty in new workspaces. Compatibility only; no access to original tables.
 'CREATE TABLE IF NOT EXISTS students(id TEXT PRIMARY KEY)', 'CREATE TABLE IF NOT EXISTS submissions(id TEXT PRIMARY KEY)',
 'CREATE TABLE IF NOT EXISTS gemini_key_vault(id TEXT PRIMARY KEY,position INTEGER)'
];
export async function provision(env,owner,name,kind,id=newId(),extraStatements=[]){
 const scoped=scopedEnv(env,id),db=scoped.DB;
 const make=(s,a=[])=>db.prepare(s).bind(...a);
 const global=(s,a=[])=>env.DB.prepare(s).bind(...a);
 const stamp=new Date().toISOString();
 const settings={...seed.settings,cloud_initialized:true,cloud_mvp_imported:true,cloud_keys_managed:true,research_salt:crypto.randomUUID()};
 const stmts=[...schemas.map(s=>make(s)),make('INSERT INTO pc_locks VALUES(1,\'\',0)'),make('INSERT INTO pc_guard VALUES(1)'),...Object.entries(settings).map(([k,v])=>make('INSERT INTO pc_settings VALUES(?,?)',[k,JSON.stringify(v)])),...seed.skill.map(s=>make('INSERT INTO pc_entities VALUES(?,?,?,?)',['skill',s.id,JSON.stringify(s),s.created_at||stamp])),global('INSERT INTO ht_workspaces VALUES(?,?,?,?,?)',[id,owner,name,kind,stamp]),global('INSERT INTO ht_members VALUES(?,?,?)',[id,owner,'owner'])];
 await env.DB.batch([...stmts,...extraStatements]);return id;
}
export const cookieValue=(request,name)=>request.headers.get('Cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='))?.slice(name.length+1)||'';
export async function account(env,request){
 const session=await browserSession(env,request);if(!session?.principal?.startsWith('account:'))return null;
 return await one(env.ROOT_DB||env.DB,'SELECT * FROM ht_accounts WHERE id=?',[session.principal.slice(8)])||null;
}
export async function workspace(env,id){return await one(env.DB,"SELECT w.* FROM ht_workspaces w JOIN ht_accounts a ON a.id=w.owner_id WHERE w.id=? AND a.status='approved'",[id]);}
export async function membership(env,id,actor){if(actor?.status!=='approved')return null;if((await one(env.DB,'SELECT role FROM ht_profiles WHERE account_id=?',[actor.id]))?.role==='student')return null;return await one(env.DB,'SELECT role FROM ht_members WHERE workspace_id=? AND account_id=?',[id,actor.id]);}
export async function legacyAdmin(env,request){const a=await account(env,request);return !!(a?.status==='approved'&&await one(env.DB,'SELECT account_id FROM ht_legacy_admin WHERE account_id=?',[a.id]));}
export async function systemAdmin(env,request,actor){
 if(await legacyAdmin(env,request))return true;
 const a=actor===undefined?await account(env,request):actor;
 if(a&&(await one(env.DB,'SELECT role FROM ht_profiles WHERE account_id=?',[a.id]))?.role==='student')return false;
 // Preserve the pre-existing Google admin identity; a claimed password email never grants administration.
 return a?.status==='approved'&&!a.google_sub.includes(':')&&typeof env.ADMIN_EMAIL==='string'&&a.email.toLowerCase()===env.ADMIN_EMAIL.trim().toLowerCase();
}
export async function nextWorkspace(env){const last=await one(env.DB,'SELECT last_workspace FROM ht_schedule WHERE id=1');if(!last)return null;let next=await one(env.DB,"SELECT w.id FROM ht_workspaces w JOIN ht_accounts a ON a.id=w.owner_id WHERE a.status='approved' AND w.id>? ORDER BY w.id LIMIT 1",[last.last_workspace]);if(!next)next=await one(env.DB,"SELECT w.id FROM ht_workspaces w JOIN ht_accounts a ON a.id=w.owner_id WHERE a.status='approved' ORDER BY w.id LIMIT 1");if(next)await rows(env.DB,'UPDATE ht_schedule SET last_workspace=? WHERE id=1',[next.id]);return next?.id;}
