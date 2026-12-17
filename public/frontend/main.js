import {portal} from './core/portal.js';
import {requestedReview} from './modules/review-inbox.js';
import {startLiveUpdates} from './core/live-updates.js';
// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import { main, state } from './core/state.js';
import { api, refreshData } from './core/api.js';
import { renderShell, renderView } from './core/runtime.js';
import { $, esc, num } from './core/dom.js';

export async function initialize() {
  try {
    const [status, me] = await Promise.all([api('/api/status'), api('/api/me')]);
    state.status = status;
    state.user = me.user;
    if (state.user) {
      state.route =
        state.user.role === 'teacher'
          ? 'dashboard'
          : state.user.role === 'student'
            ? 'learn'
            : 'reviews';
      requestedReview();
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location?.search || '');
        const view = params.get('view');
        const editId = params.get('edit');
        const classParam = params.get('class');
        if (classParam) state.selectedClass = classParam;
        const deliverId = params.get('deliver');
        if (state.user.role === 'teacher') {
          if (params.get('classroom') === 'groups') { state.route = 'students'; state.classroomTab = 'groups'; }
          if (view === 'saved-assignments' || view === 'savedAssignments') {
            state.route = 'savedAssignments';
          } else if (view === 'new-assignment') {
            state.editingAssignment = null;
            delete state.formDrafts.assignment;
            state.route = 'assignments';
          } else if (editId) {
            state.editingAssignment = editId;
            delete state.formDrafts.assignment;
            state.route = 'assignments';
          } else if (deliverId) {
            state.deliveryTab = true;
            state.deliveryAssignment = deliverId;
            state.route = 'delivery';
          } else if (view && ['dashboard','students','assignments','delivery','aiLab','teacherSubmissions','reviews','reports','profiles','insights','settings','skills'].includes(view)) {
            state.route = view;
          }
        } else if (state.user.role === 'student') {
          if (view && ['learn','submissions','profiles','account'].includes(view)) state.route = view;
        }
      }
      await Promise.all([
        refreshData(),
        routes[state.route]?.load?.().catch(() => {}),
      ]);
    }
    renderShell();
    await renderView();
  } catch (e) {
    $('#header-status').textContent = 'Chưa kết nối máy chủ';
    main.innerHTML = `<div class="login-shell"><div><div class="eyebrow">Khởi động Học Tốt</div><h1>Máy chủ chưa sẵn sàng</h1><p class="muted">Mở trình khởi động trong thư mục dự án rồi tải lại trang này.</p></div><div class="panel"><p class="prewrap small">${esc(e.message)}</p><button class="btn primary" id="reconnect">Thử kết nối lại</button></div></div>`;
    $('#reconnect').onclick = initialize;
  }
}

['pointerdown', 'keydown', 'input'].forEach((name) =>
  document.addEventListener(
    name,
    () => {
      state.lastActivity = Date.now();
    },
    { passive: true },
  ),
);

setInterval(() => {
  if (
    state.user &&
    ['teacher', 'rater'].includes(state.user.role) &&
    state.route === 'reviews' &&
    state.selectedSubmission &&
    !state.busy &&
    document.visibilityState === 'visible' &&
    Date.now() - state.lastActivity < 60000 &&
    $('#review-form')
  ) {
    const id = state.selectedSubmission;
    state.reviewSeconds[id] = Math.min(7200, (state.reviewSeconds[id] || 0) + 1);
    const el = $('#review-clock');
    if (el) el.textContent = `Thời gian thao tác: ${num(state.reviewSeconds[id])} giây`;
  }
}, 1000);
import { configureRuntime } from './core/runtime.js';
import * as shell from './core/shell.js';
import { renderRoute, routes } from './router.js';
configureRuntime({
  renderShell: shell.renderShell,
  navigate: shell.navigate,
  renderView: renderRoute,
  renderLogin: async () => (await import('./modules/auth.js')).renderLogin(),
});
export async function start() {
  await (await import('/session.js')).watchSession();
  if(!portal){$('#header-status').textContent='';await (await import('/identity-ui.js')).renderIdentity(main);return;}
  state.loginRole=portal;
  document.title=portal==='teacher'?'Học Tốt · Giáo viên':portal==='student'?'Học Tốt · Học sinh':'Học Tốt · Người chấm';
  await initialize();
  startLiveUpdates();
}
