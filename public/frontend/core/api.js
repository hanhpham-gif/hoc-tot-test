import { portalURL } from './portal.js';
// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import { state } from './state.js';
import { renderLogin, renderShell } from './runtime.js';
import {provePassword,newCredentials} from './password-proof.js';
const activeJobIds = new Set();
const PAUSE_STORAGE_KEY = 'hoctot_auto_grading_paused';

export function isAutoGradingPaused() {
  if (typeof sessionStorage !== 'undefined') {
    try {
      const saved = sessionStorage.getItem(PAUSE_STORAGE_KEY);
      if (saved === '1') state.autoGradingPaused = true;
      else if (saved === '0') state.autoGradingPaused = false;
    } catch {}
  }
  return Boolean(state.autoGradingPaused);
}

export function setAutoGradingPaused(paused) {
  state.autoGradingPaused = Boolean(paused);
  if (typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(PAUSE_STORAGE_KEY, paused ? '1' : '0');
    } catch {}
  }
}

export function getClientActiveJobIds() {
  return [...activeJobIds];
}

let onBackgroundJobProgress = null;
export function registerJobProgressListener(fn) {
  onBackgroundJobProgress = fn;
}

export function processQueuedWork(){
  if(isAutoGradingPaused()||state.status?.password_protocol!=='challenge-v1'||!['teacher','student'].includes(state.user?.role))return;
  const enabledKeyCount = state.user?.role === 'teacher'
    ? (state.status?.key_table || []).filter(k => k && k.enabled !== false && !k.invalid).length
    : 1;
  const maxParallel = state.user?.role === 'teacher'
    ? Math.min(3, Math.max(1, enabledKeyCount || 1))
    : 1;
  if (activeJobIds.size >= maxParallel) return;

  const nowSec = Date.now() / 1000;
  const ready = (state.data?.submissions || []).filter(
    s =>
      !activeJobIds.has(s.id) &&
      ['queued', 'retrying'].includes(s.grading_job?.state) &&
      (!s.grading_job.due || s.grading_job.due < nowSec),
  );
  const slots = Math.min(ready.length, maxParallel - activeJobIds.size);
  for (let i = 0; i < slots; i++) {
    const item = ready[i];
    activeJobIds.add(item.id);
    setTimeout(() => {
      if (isAutoGradingPaused()) {
        activeJobIds.delete(item.id);
        return;
      }
      if (typeof onBackgroundJobProgress === 'function') {
        try { onBackgroundJobProgress(item.id, 'started'); } catch {}
      }
      api('/api/jobs/process', { submission_id: item.id })
        .catch(() => {})
        .finally(() => {
          activeJobIds.delete(item.id);
          if (typeof onBackgroundJobProgress === 'function') {
            try { onBackgroundJobProgress(item.id, 'finished'); } catch {}
          }
        });
    }, i * 180);
  }
}

async function mapConcurrent(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      out[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return out;
}

export async function api(path, body, reqOpts = {}) {
  if(state.status?.password_protocol==='challenge-v1' && body){
    if(['/api/submissions','/api/teacher-submissions'].includes(path)&&(body.images?.length||body.image)){
      const imgs = body.images || [body.image];
      const refs = await mapConcurrent(imgs, 3, async (image) => (await api('/api/uploads/image', { image })).id);
      body={...body,image_refs:refs};delete body.images;delete body.image;
    }
    if(path==='/api/students/import-preview'&&body.file)body={rows:(await import('./roster-reader.js')).readRosterOnClient(body.file)};
    if(path==='/api/login' && body.role==='student'){
      const challenge=await api('/api/auth/challenge?code='+encodeURIComponent(body.code));
      body={role:'student',code:body.code,...await provePassword(body.password,challenge)};
    }else if(path==='/api/students/change-password'){
      if(typeof body.new_password!=='string'||body.new_password.length<4||body.new_password.length>200)throw Error('Mật khẩu mới cần từ 4 đến 200 ký tự.');
      if(body.current_password===body.new_password)throw Error('Mật khẩu mới phải khác mật khẩu hiện tại.');
      const code=state.data.students.find(s=>s.id===state.user.id)?.student_code;
      const challenge=await api('/api/auth/challenge?code='+encodeURIComponent(code));
      body={...await provePassword(body.current_password,challenge),new_credentials:await newCredentials(body.new_password)};
    }
  }
  const maxAttempts = body === undefined ? 1 : 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const response = await fetch(
      portalURL(path),
      body === undefined
        ? { credentials: 'same-origin', cache: 'no-store', ...(reqOpts.signal ? { signal: reqOpts.signal } : {}) }
        : {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            ...(reqOpts.signal ? { signal: reqOpts.signal } : {}),
          },
    );
    let value;
    try {
      value = await response.json();
    } catch {
      throw Error('Máy chủ chưa trả được kết quả. Bài đang soạn vẫn được giữ trong phiên này.');
    }
    if (
      !response.ok &&
      response.status === 409 &&
      attempt < maxAttempts - 1 &&
      typeof value?.error === 'string' &&
      value.error.includes('Một thao tác khác đang cập nhật dữ liệu')
    ) {
      await new Promise((r) => setTimeout(r, 350 + attempt * 450 + Math.floor(Math.random() * 150)));
      continue;
    }
    if (!response.ok) {
      if (response.status === 401) {
        state.user = null;
        renderShell();
        renderLogin();
      }
      throw Error(value.error || 'Thao tác chưa hoàn tất.');
    }
    return value;
  }
}

export function invalidateSubmissionHistory(submissionId) {
  if (!submissionId || !state.submissionHistories) return;
  delete state.submissionHistories[submissionId];
}

export async function ensureSubmissionHistory(submissionId, { force = false } = {}) {
  if (!submissionId || state.user?.role !== 'teacher') return [];
  const cache = (state.submissionHistories ||= {});
  if (!force && Array.isArray(cache[submissionId])) {
    const sub = state.data?.submissions?.find((x) => x.id === submissionId);
    if (sub) sub.history = cache[submissionId];
    return cache[submissionId];
  }
  const res = await api(`/api/submissions/${encodeURIComponent(submissionId)}/history`);
  const list = Array.isArray(res?.history) ? res.history : [];
  cache[submissionId] = list;
  const sub = state.data?.submissions?.find((x) => x.id === submissionId);
  if (sub) sub.history = list;
  return list;
}

export async function refreshData() {
  const path = state.user?.role === 'teacher' ? '/api/data?lite=1' : '/api/data';
  state.data = await api(path);
  for (const k of ['skills', 'assignments', 'students', 'classrooms', 'archived_students', 'submissions', 'raters'])
    state.data[k] ||= [];
  state.data.settings ||= {};
  const histCache = state.submissionHistories || {};
  for (const s of state.data.submissions) {
    if (Array.isArray(s.history) && s.history.length) {
      histCache[s.id] = s.history;
    } else if (Array.isArray(histCache[s.id])) {
      s.history = histCache[s.id];
    }
  }
  processQueuedWork();
}
