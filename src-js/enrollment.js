import {now,code as normCode} from './core.js';
import {one,rows,newId} from './workspaces.js';
import {profile,passwordHash} from './identity.js';

export async function ensureMasterAccount(env,student,{db=null,resetPassword=false}={}){
 const root=env.ROOT_ENV||env,rootDb=root.DB;
 const uname=normCode(student.student_code||'').toLowerCase();
 if(!uname)return null;
 const existingLink=await one(rootDb,"SELECT account_id FROM ht_student_links WHERE workspace_id='' AND student_id=?",[student.id]);
 const byUser=existingLink?null:await one(rootDb,"SELECT account_id FROM ht_profiles WHERE username=?",[uname]);
 let accountId=existingLink?.account_id||byUser?.account_id||null;
 const stmts=[];
 if(!accountId){
  accountId=newId();
  const salt=newId();
  const hash=root.GEMINI_VAULT_KEY?await passwordHash(root,'@123',salt):null;
  stmts.push(
   ['INSERT OR IGNORE INTO ht_accounts VALUES(?,?,?,?,?,?)',[accountId,'student:'+accountId,student.email||'',''+student.alias,'approved',now()]],
   ['INSERT OR IGNORE INTO ht_profiles(account_id,role,username,login_email,password_salt,password_hash,email_verified) VALUES(?,?,?,?,?,?,0)',[accountId,'student',uname,null,salt,hash]],
   ['INSERT OR IGNORE INTO ht_student_links VALUES(?,?,?)',[accountId,'',student.id]],
  );
 }else{
  stmts.push(
   ['UPDATE ht_accounts SET alias=? WHERE id=?',[student.alias,accountId]],
   ['UPDATE ht_profiles SET username=? WHERE account_id=? AND role=\'student\'',[uname,accountId]],
   ['INSERT OR IGNORE INTO ht_student_links VALUES(?,?,?)',[accountId,'',student.id]],
  );
  if(resetPassword&&root.GEMINI_VAULT_KEY){
   const salt=newId(),hash=await passwordHash(root,'@123',salt);
   stmts.push(
    ['UPDATE ht_profiles SET password_salt=?,password_hash=? WHERE account_id=?',[salt,hash,accountId]],
    ['DELETE FROM ht_login_sessions WHERE principal=?',['account:'+accountId]],
   );
  }
 }
 if(db){
  for(const item of stmts)db.extra.push(item);
 }else if(stmts.length){
  await rootDb.batch(stmts.map(([sql,args])=>rootDb.prepare(sql).bind(...args)));
 }
 return accountId;
}

export async function studentHome(env,a){
 const root=env.ROOT_ENV||env;
 const p=await profile(root,a.id);
 const link=await one(root.DB,"SELECT student_id FROM ht_student_links WHERE account_id=? AND workspace_id=''",[a.id]);
 const classes=[];
 if(link){
  const student=await one(root.DB,"SELECT data FROM pc_entities WHERE kind='student' AND id=?",[link.student_id]);
  if(student){
   const s=JSON.parse(student.data);
   if(!s.archived_at)classes.push({workspace_id:'',name:'Lớp học',class_name:s.class_name,home:'/student/'});
  }
 }
 const googleLink=await one(root.DB,'SELECT google_sub FROM ht_google_links WHERE account_id=?',[a.id]);
 return {
  profile:p?.profile_json?JSON.parse(p.profile_json):null,
  student_code:(p?.username||'').toUpperCase(),
  google_linked:!!googleLink||(typeof a?.google_sub==='string'&&!a.google_sub.includes(':')),
  classes,
 };
}
