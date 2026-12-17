import seed from './seed.json' with { type: 'json' };
import { APIError, sha, text, uid } from './core.js';

function valid(kind) {
  if (!Object.hasOwn(seed.prompts, kind)) throw new APIError('Không có loại prompt này.', 404);
}
const activeKey = kind => 'prompt.active.' + kind;
const valueKey = kind => 'prompt.' + kind;
const originalId = kind => kind + '-original';
const timestamp = () => new Date().toISOString();
const revision = p => sha(JSON.stringify([p.id, p.name, p.text]));
const describe = p => ({ ...p, sha256: sha(p.text), revision: revision(p), version: p.kind + '-' + sha(p.text).slice(0,12) });
function initial(db, kind) {
  return { id: originalId(kind), kind, name: 'Phiên bản gốc', text: db.get(valueKey(kind), seed.prompts[kind]), created_at: '', updated_at: '' };
}
export function promptLibrary(db, kind) {
  valid(kind);
  const active_id = db.get(activeKey(kind), originalId(kind));
  const versions = db.entities('prompt_version').filter(p => p.kind === kind);
  if (!versions.some(p => p.id === originalId(kind))) versions.push(initial(db, kind));
  return { active_id, versions: versions.sort((a,b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).map(describe) };
}
export function mutatePrompt(db, kind, action, input, actor) {
  valid(kind);
  const library = promptLibrary(db, kind);
  const source = library.versions.find(p => p.id === (input.version_id || library.active_id));
  if (!source) throw new APIError('Không tìm thấy phiên bản prompt.', 404);
  if (input.expected_revision !== source.revision) throw new APIError('Prompt đã thay đổi. Hãy tải lại trang.', 409);
  // Materialize the original before the active text can change; the legacy keys
  // remain canonical for existing authoring, grading and rollback.
  if (!db.entity('prompt_version', originalId(kind))) db.put('prompt_version', initial(db, kind));
  let item = db.entity('prompt_version', source.id);
  if (action === 'create') {
    if (library.versions.length >= 50) throw new APIError('Mỗi loại tối đa 50 phiên bản.');
    const bodyText = input.from_core
      ? seed.prompts[kind]
      : text(input.text || seed.prompts[kind], 30000, true);
    item = {
      id: uid('PV'),
      kind,
      name: text(input.name || 'Prompt mới', 120, true),
      text: bodyText,
      created_at: timestamp(),
      updated_at: timestamp(),
    };
    db.put('prompt_version', item);
  } else if (action === 'duplicate') {
    if (library.versions.length >= 50) throw new APIError('Mỗi loại tối đa 50 phiên bản.');
    item = { id: uid('PV'), kind, name: text(input.name || ('Bản sao - ' + source.name).slice(0,120),120,true), text: source.text, parent_id: source.id, created_at: timestamp(), updated_at: timestamp() };
    db.put('prompt_version', item);
  } else if (action === 'delete') {
    if (item.id === originalId(kind)) throw new APIError('Không thể xóa phiên bản gốc mặc định.', 400);
    if (library.active_id === item.id) throw new APIError('Không thể xóa phiên bản đang sử dụng. Hãy chọn sử dụng phiên bản khác trước.', 409);
    db.remove('prompt_version', item.id);
    db.event('prompt_delete', actor, kind, { version_id: item.id, sha256: sha(item.text) });
    const nextLib = promptLibrary(db, kind);
    const activeItem = nextLib.versions.find(v => v.id === nextLib.active_id) || nextLib.versions[0];
    return { prompt: activeItem, deleted_id: item.id, ...nextLib };
  } else if (action === 'edit') {
    const name = text(input.name || '',120,true), value = text(input.text || '',30000,true);
    if (item.text !== value || item.name !== name) db.put('prompt_history', {id:kind+'-'+sha(item.text)+'-'+uid('PH'), version_id:item.id, name:item.name, text:item.text, created_at:timestamp()});
    item = { ...item, name, text:value, updated_at:timestamp() };
    db.put('prompt_version', item);
    if (library.active_id === item.id) db.set(valueKey(kind), item.text);
  } else if (action === 'activate') {
    db.set(activeKey(kind), item.id);
    db.set(valueKey(kind), item.text);
  } else throw new APIError('Thao tác không hợp lệ.', 400);
  db.event('prompt_'+action, actor, kind, { version_id:item.id, sha256:sha(item.text), before_sha256:source.sha256 });
  return { prompt:describe(item), ...promptLibrary(db,kind) };
}

// Copy only prompt text into the receiving teacher's personal library.
// Do not activate it or overwrite the teacher's current configuration.
export function receiveSharedPrompt(db,kind,source,actor){
  valid(kind);
  const library=promptLibrary(db,kind);
  if(library.versions.length>=50)throw new APIError('Mỗi loại tối đa 50 phiên bản.',409);
  if(!db.entity('prompt_version',originalId(kind)))db.put('prompt_version',initial(db,kind));
  const item={id:uid('PV'),kind,name:text(('Admin chia sẻ · '+source.name).slice(0,120),120,true),text:text(source.text,30000,true),created_at:timestamp(),updated_at:timestamp()};
  db.put('prompt_version',item);
  db.event('prompt_shared',actor,kind,{version_id:item.id,sha256:sha(item.text)});
  return describe(item);
}
