// Shared, pure helpers: groups support teacher planning, not skill diagnoses.
export const supportGroups=[['','Mặc định (Khá)'],['weak','Chưa đạt'],['average','Đạt'],['good','Khá'],['excellent','Tốt']];
export const groupName=id=>supportGroups.find(([key])=>key===id)?.[1]||'Khá';
export const taskTime=a=>a.delivery?.assigned_at||a.updated_at||a.created_at||'';
export function newestTasks(items){return [...items].sort((a,b)=>taskTime(b).localeCompare(taskTime(a))||a.id.localeCompare(b.id));}
export function gradeLevel(text){const m=String(text||'').match(/(?<!\d)(1[0-2]|[1-9])(?!\d)/);return m?m[1]:'';}
export function classGrade(className){const m=String(className||'').match(/^\s*(1[0-2]|[1-9])(?![0-9])/);return m?m[1]:'';}
export function inAssignmentGrade(student,grade){
  const g=gradeLevel(grade),cg=classGrade(student?.class_name);
  return !g||!cg||cg===g;
}
export function recipients(a,students){
  const d=a.delivery;
  // Match current roster, just like catalog.visible; still preview unpublished deliveries.
  const scope=a.teaching_scope;
  const pool=students.filter(s=>!s.archived_at&&(!scope||(scope.class_name?String(s.class_name||'').trim().toLocaleLowerCase('vi')===scope.class_name.toLocaleLowerCase('vi'):String(s.class_name||'').trim().match(/^(1[0-2]|[1-9])(?!\d)/)?.[1]===scope.grade)));
  if(!d||d.target==='all')return a.approved||d?pool.filter(s=>inAssignmentGrade(s,a.grade)):[];
  if(d.target==='classes')return pool.filter(s=>(d.classes||[]).includes(s.class_name));
  if(d.target==='students')return pool.filter(s=>(d.students||d.recipient_ids||[]).includes(s.id));
  if(d.target==='groups')return pool.filter(s=>(d.groups||[]).includes(s.support_group)&&((d.classes||[]).length?d.classes.includes(s.class_name):inAssignmentGrade(s,a.grade)));
  return [];
}
export function learnerMatches(s,filter){return (!filter.className||s.class_name===filter.className)&&(!filter.group||s.support_group===filter.group)&&(!filter.studentId||s.id===filter.studentId);}
export function taskMatches(a,students,filter){
  if(filter.query&&!`${a.title} ${a.question||''}`.toLocaleLowerCase('vi').includes(filter.query.toLocaleLowerCase('vi')))return false;
  return !(filter.className||filter.group||filter.studentId)||recipients(a,students).some(s=>learnerMatches(s,filter));
}
export function needsTeacher(s){return !s.final&&['needs_review','ai_error','awaiting_teacher'].includes(s.status);}
export function priority(s){return needsTeacher(s)?0:s.status==='queued'?1:s.final?3:2;}
export function sortedWork(items){return [...items].sort((a,b)=>priority(a)-priority(b)||(b.created_at||'').localeCompare(a.created_at||'')||a.id.localeCompare(b.id));}
export function submissionSummary(a,students,submissions,filter={}){
  const expected=recipients(a,students).filter(s=>learnerMatches(s,filter));
  const expectedIds=new Set(expected.map(s=>s.id));
  const matchingStudents=new Set(students.filter(s=>learnerMatches(s,filter)).map(s=>s.id));
  const filtered=Boolean(filter.className||filter.group||filter.studentId);
  const work=sortedWork(submissions.filter(s=>s.assignment_id===a.id&&(!filtered||matchingStudents.has(s.student_id))));
  const submitted=new Set(work.filter(s=>expectedIds.has(s.student_id)).map(s=>s.student_id));
  return {work,expected,submitted:submitted.size,missing:expected.filter(s=>!submitted.has(s.id)),
    extra:new Set(work.filter(s=>!expectedIds.has(s.student_id)).map(s=>s.student_id)).size,
    manual:work.filter(needsTeacher).length};
}