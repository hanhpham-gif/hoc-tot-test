import { APIError } from './core.js';

export function classInScope(name,scopeOrList){
 if(!scopeOrList)return true;
 if(Array.isArray(scopeOrList))return scopeOrList.some(sc=>classInScope(name,sc));
 const value=String(name||'').trim();
 return scopeOrList.class_name
  ? value.toLocaleLowerCase('vi')===scopeOrList.class_name.toLocaleLowerCase('vi')
  : value.match(/^(1[0-2]|[1-9])(?!\d)/)?.[1]===scopeOrList.grade;
}

export function scopeLabel(scope){return scope.subject+' · '+(scope.class_name||'Khối '+scope.grade);}

export function authorizeTeachingRoute(method,path){
 if(method==='POST'&&(/^\/api\/prompts\/[A-Za-z0-9_-]+\/(save|create|duplicate|edit|activate|delete)$/.test(path)||/^\/api\/settings(?:\/(models|check-connection|test-telegram|resume-grading))?$/.test(path)||/^\/api\/assignments\/[A-Za-z0-9_-]+\/ai-owner$/.test(path)))return;
 const read=/^\/api\/(?:me|status|data|prompts|curricula\/khtn|students\/(?:template|export)\.xlsx|export\/(?:class-scores|research|ratings)\.csv|profiles\/[A-Za-z0-9_-]+|learning-insights(?:\/student\/[A-Za-z0-9_-]+)?|authoring-runs(?:\/[A-Za-z0-9_-]+)?|materials\/[A-Za-z0-9_-]+|submissions\/[A-Za-z0-9_-]+\/(?:image|images\/[0-9]+|ai-runs|history))$/;
 const write=/^\/api\/(?:logout|push\/(?:register|unregister)|jobs\/process|uploads\/image|materials|ai\/(?:import|suggest|rubric|revise)|teacher-submissions|assignments|skills|assignments\/[A-Za-z0-9_-]+\/(?:delete|delivery|regrade-outdated|retry-failed)|submissions\/[A-Za-z0-9_-]+\/(?:delete|grade|regrade|review|ocr))$/;
 if(!(method==='GET'?read:method==='POST'?write:/$a/).test(path))throw new APIError('Chức năng này do Quản trị viên quản lý. Giáo viên làm việc trong phạm vi lớp và môn được phân công.',403);
}

const activeScopes=env=>env.TEACHING_SCOPES??(env.TEACHING_SCOPE?[env.TEACHING_SCOPE]:null);

export function filterTeachingStore(db){
 const scopes=activeScopes(db.env);
 if(!scopes)return;
 const all=new Map(db.items);
 db.scopeOriginals=all;
 const students=new Set([...all].filter(([key,item])=>key.startsWith('student|')&&classInScope(item.class_name,scopes)).map(([,item])=>item.id));
 const allowed=([key,item])=>{
  const kind=key.split('|')[0];
  if(kind==='student')return students.has(item.id);
  if(kind==='classroom')return classInScope(item.name,scopes);
  if(kind==='prompt_version'||kind==='assignment'||kind==='skill'||kind==='material')return true;
  if(kind==='submission')return students.has(item.student_id);
  return kind==='authoring_run'&&(!item.ai_teacher_id||item.ai_teacher_id===db.env.TEACHER_ACCOUNT_ID);
 };
 db.items=new Map([...all].filter(allowed));
 db.scopeAllowedKeys=new Set(db.items.keys());
 const ids=new Set([...db.items.values()].map(item=>item.id));
 db.log=db.log.filter(event=>ids.has(event.subject)&&event.type!=='manual_profile_updated');
 db.kindCache=new Map();db.eventIndex=null;
}

export function prepareTeachingWrite(db,kind,value){
 const scopes=activeScopes(db.env);
 if(!scopes)return;
 if(!['skill','assignment','material','authoring_run','submission'].includes(kind))throw new APIError('Chỉ Quản trị viên được sửa danh sách lớp và học sinh gốc.',403);
 const key=kind+'|'+value.id;
 if(db.scopeOriginals?.has(key)&&!db.scopeAllowedKeys?.has(key))throw new APIError('Không có quyền sửa dữ liệu ngoài phạm vi lớp được phân công.',403);
 if(kind==='submission'&&!db.peek('student',value.student_id))throw new APIError('Học sinh nằm ngoài lớp được phân công.',403);
 if(kind==='assignment'&&value.delivery){
  const d=value.delivery;
  if((d.classes||[]).some(name=>!classInScope(name,scopes))||(d.students||[]).some(id=>!db.peek('student',id))||(d.recipient_ids||[]).some(id=>!db.peek('student',id)))throw new APIError('Chỉ được giao bài cho học sinh trong các lớp được phân công.',403);
 }
}

export function authorizeTeachingRemove(db,kind,id){
 if(!activeScopes(db.env))return;
 if(!['skill','assignment','material','authoring_run','submission'].includes(kind)||!db.scopeAllowedKeys?.has(kind+'|'+id))throw new APIError('Không có quyền xóa dữ liệu này.',403);
}

export function filterGradingContext(db,submission){
 const id=submission.teaching_scope_id||submission.assignment_snapshot?.teaching_scope_id;
 if(!id)return;
 db.items=new Map([...db.items].filter(([key,item])=>{
  const kind=key.split('|')[0];
  if(kind==='student')return item.id===submission.student_id;
  if(kind==='prompt_version'||kind==='skill'||kind==='assignment'||kind==='material')return true;
  if(kind==='submission')return item.student_id===submission.student_id;
  return kind==='authoring_run'&&item.teaching_scope_id===id;
 }));
 db.kindCache=new Map();db.eventIndex=null;
}
