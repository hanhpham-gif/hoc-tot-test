import { APIError } from './core.js';
import { rows, one, newId, validId } from './workspaces.js';
import { LEGACY_ADMIN_ID } from './identity.js';

const stamp=()=>new Date().toISOString();
const DEFAULT_SUBJECTS=['KHTN','Toán','Ngữ văn','Tiếng Anh'];
const label=(value,max=60)=>{if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new APIError('Thông tin không hợp lệ.',400);return value.trim();};
const audit=(env,actorId,action,target)=>env.DB.prepare('INSERT INTO ht_audit VALUES(?,?,?,?,?)').bind(newId(),actorId,action,target,stamp());

export async function teacherScopes(env,accountId){
 const root=env.ROOT_DB||env.DB;
 return await rows(root,"SELECT s.id,s.subject,s.class_name,s.grade FROM ht_scope_members sm JOIN ht_teaching_scopes s ON s.id=sm.scope_id WHERE s.workspace_id='' AND sm.account_id=? ORDER BY s.subject,s.class_name,s.grade",[accountId]);
}

function gradeOf(className){
 return String(className||'').trim().match(/^(1[0-2]|[1-9])(?!\d)/)?.[1]||'';
}

export function formatAssignmentSummary(scopes,allClasses){
 if(!scopes?.length)return 'Chưa phân công';
 const byGrade=new Map();
 for(const c of allClasses){
  const g=gradeOf(c);if(!g)continue;
  if(!byGrade.has(g))byGrade.set(g,new Set());
  byGrade.get(g).add(c);
 }
 const bySubject=new Map();
 for(const s of scopes){
  if(!bySubject.has(s.subject))bySubject.set(s.subject,new Set());
  if(s.class_name)bySubject.get(s.subject).add(s.class_name);
  else if(s.grade){
   const list=byGrade.get(s.grade);
   if(list?.size)for(const c of list)bySubject.get(s.subject).add(c);
   else bySubject.get(s.subject).add('Khối '+s.grade);
  }
 }
 const parts=[];
 for(const [subject,classSet] of bySubject){
  const selected=[...classSet].sort((a,b)=>a.localeCompare(b,'vi',{numeric:true}));
  const grouped=new Map();
  for(const c of selected){
   const g=gradeOf(c);
   if(!grouped.has(g))grouped.set(g,[]);
   grouped.get(g).push(c);
  }
  const tokens=[];
  for(const [g,list] of grouped){
   const totalInGrade=g?byGrade.get(g)?.size||0:0;
   if(g&&totalInGrade>=2&&list.length===totalInGrade)tokens.push('Khối '+g);
   else for(const c of list)tokens.push(c.startsWith('Khối ')?c:'lớp '+c);
  }
  parts.push(`${subject}: ${tokens.join(', ')}`);
 }
 return parts.join('; ');
}

async function loadSubjects(env){
 const row=await one(env.DB,"SELECT value FROM pc_settings WHERE key='school_subjects'");
 let list=DEFAULT_SUBJECTS;
 if(row){try{const parsed=JSON.parse(row.value);if(Array.isArray(parsed)&&parsed.length)list=parsed;}catch{}}
 const existing=await rows(env.DB,"SELECT DISTINCT subject FROM ht_teaching_scopes WHERE workspace_id='' ORDER BY subject");
 const out=[...list];
 for(const r of existing)if(r.subject&&!out.some(s=>s.toLocaleLowerCase('vi')===r.subject.toLocaleLowerCase('vi')))out.push(r.subject);
 return out;
}

export async function adminAssignmentsData(env){
 const adminEmail=typeof env.ADMIN_EMAIL==='string'?env.ADMIN_EMAIL.trim().toLowerCase():'';
 const rawAccounts=await rows(env.DB,"SELECT a.id,a.email,a.alias,a.status,a.created_at FROM ht_accounts a LEFT JOIN ht_profiles p ON p.account_id=a.id WHERE COALESCE(p.role,'teacher')='teacher' ORDER BY a.created_at DESC LIMIT 200");
 // Exclude LEGACY_ADMIN_ID and any legacy duplicate row matching ADMIN_EMAIL from the teacher table.
 const accounts=rawAccounts.filter(a=>a.id!==LEGACY_ADMIN_ID&&(!adminEmail||a.email.toLowerCase()!==adminEmail));
 const rawEntities=await rows(env.DB,"SELECT kind,data FROM pc_entities WHERE kind IN ('classroom','student')");
 const classSet=new Set();
 for(const r of rawEntities){
  const item=JSON.parse(r.data);
  if(item.archived_at)continue;
  const name=r.kind==='classroom'?item.name:item.class_name;
  if(name)classSet.add(name);
 }
 const school_classes=[...classSet].sort((a,b)=>a.localeCompare(b,'vi',{numeric:true}));
 const subjects=await loadSubjects(env);
 const allGrants=await rows(env.DB,"SELECT sm.account_id,s.id,s.subject,s.class_name,s.grade FROM ht_scope_members sm JOIN ht_teaching_scopes s ON s.id=sm.scope_id WHERE s.workspace_id=''");
 for(const a of accounts){
  const mine=allGrants.filter(g=>g.account_id===a.id);
  a.assignments=mine.map(g=>({subject:g.subject,class_name:g.class_name,grade:g.grade}));
  a.assignment_summary=formatAssignmentSummary(mine,school_classes);
 }
 const prompt_sources=[
  {id:LEGACY_ADMIN_ID,alias:'Admin (Hệ thống)',email:adminEmail},
  ...accounts.filter(a=>a.status==='approved').map(a=>({id:a.id,alias:a.alias,email:a.email})),
 ];
 return {accounts,school_classes,subjects,prompt_sources};
}

export async function adminSaveTeacherAssignments(env,actorId,p){
 if(!validId(p.account_id)||p.account_id===LEGACY_ADMIN_ID)throw new APIError('Giáo viên không hợp lệ.',400);
 const teacher=await one(env.DB,"SELECT a.id,a.email,COALESCE(p.role,'teacher') AS role FROM ht_accounts a LEFT JOIN ht_profiles p ON p.account_id=a.id WHERE a.id=?",[p.account_id]);
 const adminEmail=typeof env.ADMIN_EMAIL==='string'?env.ADMIN_EMAIL.trim().toLowerCase():'';
 if(!teacher||teacher.role!=='teacher'||(adminEmail&&teacher.email.toLowerCase()===adminEmail))throw new APIError('Không tìm thấy tài khoản giáo viên.',404);
 const pairs=Array.isArray(p.assignments)?p.assignments:[];
 if(pairs.length>400)throw new APIError('Quá nhiều mục phân công.',400);
 const cleanPairs=[],seen=new Set();
 for(const item of pairs){
  const subject=label(item?.subject,60),class_name=label(item?.class_name,80);
  const key=subject.toLocaleLowerCase('vi')+'|'+class_name.toLocaleLowerCase('vi');
  if(seen.has(key))continue;
  seen.add(key);
  cleanPairs.push({subject,class_name});
 }
 const stmts=[
  env.DB.prepare("DELETE FROM ht_scope_members WHERE account_id=? AND scope_id IN (SELECT id FROM ht_teaching_scopes WHERE workspace_id='')").bind(teacher.id),
 ];
 const existingScopes=await rows(env.DB,"SELECT id,subject,class_name FROM ht_teaching_scopes WHERE workspace_id=''");
 const byKey=new Map(existingScopes.map(s=>[s.subject.toLocaleLowerCase('vi')+'|'+s.class_name.toLocaleLowerCase('vi'),s.id]));
 const time=stamp();
 for(const pair of cleanPairs){
  const key=pair.subject.toLocaleLowerCase('vi')+'|'+pair.class_name.toLocaleLowerCase('vi');
  let sid=byKey.get(key);
  if(!sid){
   sid=newId();
   byKey.set(key,sid);
   stmts.push(env.DB.prepare("INSERT OR IGNORE INTO ht_teaching_scopes VALUES(?,'',?,?,'',?)").bind(sid,pair.subject,pair.class_name,time));
  }
  stmts.push(env.DB.prepare('INSERT OR IGNORE INTO ht_scope_members VALUES(?,?)').bind(sid,teacher.id));
 }
 if(Array.isArray(p.subjects)&&p.subjects.length){
  const cleanSubjects=[];
  for(const s of p.subjects){
   const name=label(s,60);
   if(!cleanSubjects.some(x=>x.toLocaleLowerCase('vi')===name.toLocaleLowerCase('vi')))cleanSubjects.push(name);
  }
  if(cleanSubjects.length)stmts.push(env.DB.prepare("INSERT OR REPLACE INTO pc_settings VALUES('school_subjects',?)").bind(JSON.stringify(cleanSubjects.slice(0,30))));
 }
 stmts.push(audit(env,actorId,'teacher_assigned',teacher.id));
 await env.DB.batch(stmts);
 return {ok:true,count:cleanPairs.length};
}

export async function adminAddSubject(env,actorId,p){
 const name=label(p.subject,60);
 const current=await loadSubjects(env);
 if(current.some(s=>s.toLocaleLowerCase('vi')===name.toLocaleLowerCase('vi')))return {ok:true,subjects:current};
 const next=[...current,name].slice(0,30);
 await env.DB.batch([
  env.DB.prepare("INSERT OR REPLACE INTO pc_settings VALUES('school_subjects',?)").bind(JSON.stringify(next)),
  audit(env,actorId,'subject_added',name),
 ]);
 return {ok:true,subjects:next};
}

export async function adminDeleteTeacher(env,actorId,p){
 if(!validId(p.id)||p.id===LEGACY_ADMIN_ID)throw new APIError('Không thể xóa tài khoản quản trị.',403);
 const teacher=await one(env.DB,"SELECT a.id,a.email,COALESCE(p.role,'teacher') AS role FROM ht_accounts a LEFT JOIN ht_profiles p ON p.account_id=a.id WHERE a.id=?",[p.id]);
 const adminEmail=typeof env.ADMIN_EMAIL==='string'?env.ADMIN_EMAIL.trim().toLowerCase():'';
 if(!teacher||teacher.role!=='teacher')throw new APIError('Không tìm thấy tài khoản giáo viên.',404);
 if(adminEmail&&teacher.email.toLowerCase()===adminEmail)throw new APIError('Không thể xóa tài khoản quản trị.',403);
 await env.DB.batch([
  env.DB.prepare('DELETE FROM ht_scope_members WHERE account_id=?').bind(teacher.id),
  env.DB.prepare('DELETE FROM ht_members WHERE account_id=?').bind(teacher.id),
  env.DB.prepare('DELETE FROM ht_login_sessions WHERE principal=?').bind('account:'+teacher.id),
  env.DB.prepare('DELETE FROM ht_sessions WHERE account_id=?').bind(teacher.id),
  env.DB.prepare('DELETE FROM ht_google_links WHERE account_id=?').bind(teacher.id),
  env.DB.prepare('DELETE FROM ht_profiles WHERE account_id=?').bind(teacher.id),
  env.DB.prepare('DELETE FROM ht_accounts WHERE id=?').bind(teacher.id),
  audit(env,actorId,'teacher_deleted',teacher.id),
 ]);
 return {ok:true};
}
