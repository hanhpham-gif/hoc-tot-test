import {APIError} from './core.js';
import {one,scopedEnv} from './workspaces.js';
import {Store} from './store.js';
import {LEGACY_ADMIN_ID} from './identity.js';

export const privateContext=c=>!c.privateDb?c:(c.personalContext||=Object.assign(Object.create(c),{db:c.privateDb,env:c.privateDb.env,privateDb:null,businessContext:c}));

export async function personalStore(env,teacherId,write=false){
 const root=env.ROOT_ENV||env;
 if(!teacherId)throw new APIError('Chưa xác định giáo viên phụ trách AI. Giáo viên cần nhận phụ trách đề.',409);
 const a=await one(root.DB,'SELECT a.id,a.status,p.role FROM ht_accounts a LEFT JOIN ht_profiles p ON p.account_id=a.id WHERE a.id=?',[teacherId]);
 if(!a||a.status!=='approved'||a.role==='student')throw new APIError('Giáo viên phụ trách AI không còn được phép sử dụng.',403);
 const id=teacherId===LEGACY_ADMIN_ID?'':(await one(root.DB,"SELECT id FROM ht_workspaces WHERE owner_id=? AND kind='personal'",[teacherId]))?.id;
 if(id===undefined)throw new APIError('Giáo viên chưa có cấu hình AI cá nhân.',409);
 const cleanRoot={...root,TEACHING_SCOPE:null,TEACHING_SCOPES:null,SHARED_SCHOOL_TEACHER:false};
 const db=new Store(id?scopedEnv(cleanRoot,id):cleanRoot);
 try{await db.load(write,{kinds:['prompt_version','prompt_history'],events:false});return db;}catch(e){await db.release();throw e;}
}

export async function attachPersonalAI(c,write=false){
 if(c.user?.role!=='teacher')return;
 const tid=c.user.account_id||c.user.id;
 if(!tid||tid==='teacher'||tid===LEGACY_ADMIN_ID)return;
 c.privateDb=await personalStore(c.env,tid,write);
}

export async function jobTeacher(env,submission){
 const root=env.ROOT_ENV||env;
 const id=submission.ai_teacher_id||submission.assignment_snapshot?.ai_teacher_id;
 if(!env.WORKSPACE_ID){
  if(!id||id==='teacher'||id===LEGACY_ADMIN_ID)return null; // Admin uses root vault and prompt.
  const hasScope=await one(root.DB,"SELECT sm.scope_id FROM ht_scope_members sm JOIN ht_teaching_scopes s ON s.id=sm.scope_id WHERE s.workspace_id='' AND sm.account_id=? LIMIT 1",[id]);
  if(!hasScope)throw new APIError('Giáo viên phụ trách AI không còn được phân công lớp.',403);
  return id;
 }
 const w=await one(root.DB,'SELECT * FROM ht_workspaces WHERE id=?',[env.WORKSPACE_ID]);
 if(!w)return null;
 if(w.kind==='personal')return w.owner_id;
 if(!id)throw new APIError('Đề cũ chưa có giáo viên phụ trách AI. Giáo viên nhận phụ trách rồi chấm lại.',409);
 const m=await one(root.DB,'SELECT role FROM ht_members WHERE workspace_id=? AND account_id=?',[w.id,id]);
 const hasScope=m?.role==='owner'||!!await one(root.DB,'SELECT sm.scope_id FROM ht_scope_members sm JOIN ht_teaching_scopes s ON s.id=sm.scope_id WHERE s.workspace_id=? AND sm.account_id=? LIMIT 1',[w.id,id]);
 if(!m||!hasScope)throw new APIError('Giáo viên phụ trách AI không còn quyền với lớp này.',403);
 return id;
}

export function privateRun(run,teacherId){
 const copy=structuredClone(run),payload=copy.payload||copy;
 if(payload.ai_teacher_id!==teacherId){delete payload.request;delete payload.prompt;}
 return copy;
}
