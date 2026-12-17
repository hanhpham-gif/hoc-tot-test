import {portal,portalHome,workspacePrefix,workspaceRoot} from './portal.js';
// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import { main, roles, state } from './state.js';
import { $, $$, esc, fmt } from './dom.js';
import { toast } from './ui.js';
import { api,refreshData } from './api.js';
import { renderLogin, renderView } from './runtime.js';


let lastSyncedFcmKey = '';
function syncNativeFcmToken(explicitToken = '') {
  if (typeof window === 'undefined' || !state.user) return;
  const role = state.user.role;
  if (role !== 'teacher' && role !== 'student') return;
  let token = String(explicitToken || '').trim();
  if (!token) {
    try { token = String(window.HocTotNative?.getFcmToken?.() || '').trim(); } catch {}
  }
  if (!token || token.length < 20) return;
  const key = `${role}|${state.user.id || ''}|${token}`;
  if (key === lastSyncedFcmKey) return;
  lastSyncedFcmKey = key;
  api('/api/push/register', { token, platform: 'android' }).catch(() => {
    lastSyncedFcmKey = '';
  });
}
if (typeof window !== 'undefined') {
  window.__htOnFcmToken = (token) => syncNativeFcmToken(token);
}

const memoryReadNotifs = new Map();
function notifStorageKey() {
  return 'ht_read_notifs_' + (state.user?.account_id || state.user?.id || state.user?.role || 'user');
}
function readNotifSet() {
  const key = notifStorageKey();
  const merged = new Set(memoryReadNotifs.get(key) || []);
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(raw)) raw.forEach((id) => merged.add(String(id)));
  } catch {}
  memoryReadNotifs.set(key, merged);
  return merged;
}
function saveNotifSet(set) {
  const key = notifStorageKey();
  const trimmed = [...set].slice(-300);
  memoryReadNotifs.set(key, new Set(trimmed));
  try { localStorage.setItem(key, JSON.stringify(trimmed)); } catch {}
}
export function markSubmissionNotificationsRead(subId) {
  if (!subId || !state.user) return;
  const isTeacher = state.user.role === 'teacher';
  const items = isTeacher ? collectTeacherNotifications() : collectStudentNotifications();
  const nextSet = readNotifSet();
  let changed = false;
  for (const it of items) {
    if (it.subId === subId && !nextSet.has(it.id)) {
      nextSet.add(it.id);
      changed = true;
    }
  }
  if (changed) {
    saveNotifSet(nextSet);
    updateTeacherBell();
  }
}
if (typeof window !== 'undefined') {
  window.__htMarkSubRead = markSubmissionNotificationsRead;
}
function collectTeacherNotifications() {
  if (state.user?.role !== 'teacher') return [];
  const subs = state.data?.submissions || [];
  const items = [];
  const cutoff = Date.now() - 7 * 86400000;
  for (const s of subs) {
    const title = s.assignment_title || s.assignment_snapshot?.title || 'Bài tập';
    const alias = s.student_alias || 'Học sinh';
    const pendingAppeals = Object.entries(s.appeals || {}).filter(([, ap]) => ap?.status === 'pending');
    if (pendingAppeals.length) {
      for (const [qid, ap] of pendingAppeals) {
        const qLabel = qid === 'ALL' ? 'Toàn bài' : `Câu ${qid}`;
        items.push({
          id: 'appeal:' + s.id + ':' + qid,
          kind: 'appeal',
          priority: 0,
          at: ap.created_at || s.updated_at || s.created_at || '',
          subId: s.id,
          qid,
          badge: `Phúc khảo · ${qLabel}`,
          badgeClass: 'red',
          title: `${alias} phúc khảo ${qLabel}`,
          detail: `${title} · ${ap.reason_type || 'Xem chi tiết'}`,
        });
      }
    } else if (s.appeal?.status === 'pending') {
      const firstQ = s.appeal.question_ids?.[0] || '';
      items.push({
        id: 'appeal:' + s.id + ':legacy',
        kind: 'appeal',
        priority: 0,
        at: s.appeal.created_at || s.updated_at || s.created_at || '',
        subId: s.id,
        qid: firstQ,
        badge: 'Phúc khảo',
        badgeClass: 'red',
        title: `${alias} gửi yêu cầu phúc khảo`,
        detail: `${title} · ${s.appeal.reason_type || 'Xem chi tiết'}`,
      });
    } else if (!s.final && ['needs_review', 'ai_error'].includes(s.status)) {
      items.push({
        id: 'review:' + s.id + ':' + (s.status || ''),
        kind: 'review',
        priority: 1,
        at: s.updated_at || s.created_at || '',
        subId: s.id,
        badge: s.status === 'ai_error' ? 'AI lỗi' : 'Cần duyệt',
        badgeClass: 'amber',
        title: `${alias} · ${s.status === 'ai_error' ? 'AI gặp lỗi khi chấm' : 'Cần GV phê duyệt'}`,
        detail: title,
      });
    }
    const createdMs = Date.parse(s.created_at || '');
    if (Number.isFinite(createdMs) && createdMs >= cutoff) {
      items.push({
        id: 'sub:' + s.id,
        kind: 'submission',
        priority: 2,
        at: s.created_at || '',
        subId: s.id,
        badge: 'Bài mới',
        badgeClass: 'green',
        title: `${alias} vừa nộp bài`,
        detail: `${title} (Lần ${s.attempt_no || 1})`,
      });
    }
  }
  return items
    .sort((a, b) => a.priority - b.priority || (b.at || '').localeCompare(a.at || ''))
    .slice(0, 30);
}
function dueReminderAtMs(closesAt) {
  const closesMs = Date.parse(closesAt || '');
  if (!Number.isFinite(closesMs)) return null;
  const VN = 7 * 3600000;
  const targetMs = closesMs - 24 * 3600000;
  const vn = new Date(targetMs + VN);
  const sixAmUtc = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), 6, 0, 0) - VN;
  return sixAmUtc <= targetMs ? sixAmUtc : sixAmUtc - 86400000;
}
function collectStudentNotifications() {
  if (state.user?.role !== 'student') return [];
  const subs = (state.data?.submissions || []).filter((s) => !s.student_id || s.student_id === state.user.id);
  const submittedIds = new Set(subs.map((s) => s.assignment_id));
  const items = [];
  const nowMs = Date.now();
  const cutoff = nowMs - 14 * 86400000;
  for (const a of (state.data?.assignments || [])) {
    if (!a?.id || submittedIds.has(a.id) || !a.closes_at) continue;
    const closesMs = Date.parse(a.closes_at);
    if (!Number.isFinite(closesMs) || closesMs <= nowMs) continue;
    const remindMs = dueReminderAtMs(a.closes_at);
    if (remindMs && nowMs >= remindMs) {
      items.push({
        id: 'stu-due:' + a.id + ':' + a.closes_at,
        kind: 'due',
        priority: 0,
        at: new Date(remindMs).toISOString(),
        assignId: a.id,
        badge: 'Nhắc hạn nộp',
        badgeClass: 'amber',
        title: `Sắp hết hạn: ${a.title || 'Bài tập'}`,
        detail: `Hạn nộp: ${fmt(a.closes_at)} · Em nhớ hoàn thành và nộp bài sớm nhé!`,
      });
    }
  }
  for (const s of subs) {
    const title = s.assignment_title || s.assignment_snapshot?.title || 'Bài tập';
    const maxScore = s.assignment_snapshot?.max_score;
    const resolvedAppeals = Object.entries(s.appeals || {}).filter(([, ap]) => ap?.status && ap.status !== 'pending');
    for (const [qid, ap] of resolvedAppeals) {
      const qLabel = qid === 'ALL' ? 'Toàn bài' : `Câu ${qid}`;
      items.push({
        id: 'stu-appeal:' + s.id + ':' + qid,
        kind: 'final',
        priority: 0,
        at: ap.resolved_at || ap.updated_at || s.updated_at || s.created_at || '',
        subId: s.id,
        badge: `Phản hồi · ${qLabel}`,
        badgeClass: 'blue',
        title: `Giáo viên đã phản hồi phúc khảo ${qLabel}`,
        detail: `${title}${ap.teacher_note ? ' · ' + ap.teacher_note.slice(0, 70) : ''}`,
      });
    }
    if (s.appeal?.status && s.appeal.status !== 'pending') {
      items.push({
        id: 'stu-appeal:' + s.id + ':legacy',
        kind: 'final',
        priority: 0,
        at: s.appeal.resolved_at || s.appeal.updated_at || s.updated_at || s.created_at || '',
        subId: s.id,
        badge: 'Phản hồi phúc khảo',
        badgeClass: 'blue',
        title: 'Giáo viên đã phản hồi yêu cầu phúc khảo',
        detail: `${title}${s.appeal.teacher_note ? ' · ' + s.appeal.teacher_note.slice(0, 70) : ''}`,
      });
    }
    const atStr = s.final?.graded_at || s.updated_at || s.created_at || '';
    const atMs = Date.parse(atStr);
    if (s.final || s.status === 'finalized') {
      const scoreTxt = s.final?.score != null ? `Điểm: ${s.final.score}${maxScore != null ? '/' + maxScore : ''}` : 'Đã có điểm xác nhận';
      const fb = (s.final?.feedback || '').trim();
      items.push({
        id: 'stu-final:' + s.id,
        kind: 'final',
        priority: 1,
        at: atStr,
        subId: s.id,
        badge: 'GV đã chốt',
        badgeClass: 'green',
        title: `${title} · ${scoreTxt}`,
        detail: fb ? fb.slice(0, 80) : 'Giáo viên đã xác nhận kết quả bài làm của em.',
      });
    } else if (s.status === 'feedback_ready' && (!Number.isFinite(atMs) || atMs >= cutoff)) {
      const scoreTxt = s.ai?.score != null ? `Điểm AI: ${s.ai.score}${maxScore != null ? '/' + maxScore : ''}` : 'Đã có nhận xét AI';
      items.push({
        id: 'stu-ai:' + s.id,
        kind: 'ai',
        priority: 2,
        at: atStr,
        subId: s.id,
        badge: 'Kết quả chấm',
        badgeClass: 'blue',
        title: `${title} · ${scoreTxt}`,
        detail: (s.ai?.feedback || 'Nhấn để xem nhận xét chi tiết từng câu.').slice(0, 80),
      });
    }
  }
  return items
    .sort((a, b) => a.priority - b.priority || (b.at || '').localeCompare(a.at || ''))
    .slice(0, 30);
}
export function updateTeacherBell() {
  const host = $('#account-actions');
  if (!host) return;
  host.querySelector('.ht-bell-wrap')?.remove();
  const role = state.user?.role;
  if (role !== 'teacher' && role !== 'student') return;
  const isTeacher = role === 'teacher';
  const items = isTeacher ? collectTeacherNotifications() : collectStudentNotifications();
  const readSet = readNotifSet();
  const unreadItems = items.filter((x) => !readSet.has(x.id));
  const unread = unreadItems.length;
  const uCount = (k) => unreadItems.filter((x) => x.kind === k).length;
  const filterTabs = isTeacher
    ? `<button type="button" class="q-hint-tab active" data-bell-filter="all">Chưa xem (${unread})</button>
       <button type="button" class="q-hint-tab" data-bell-filter="appeal">Phúc khảo (${uCount('appeal')})</button>
       <button type="button" class="q-hint-tab" data-bell-filter="submission">Bài mới (${uCount('submission')})</button>`
    : `<button type="button" class="q-hint-tab active" data-bell-filter="all">Chưa xem (${unread})</button>
       <button type="button" class="q-hint-tab" data-bell-filter="final">GV phản hồi (${uCount('final')})</button>
       <button type="button" class="q-hint-tab" data-bell-filter="ai">Kết quả AI (${uCount('ai')})</button>`;
  const wrap = document.createElement('div');
  wrap.className = 'ht-bell-wrap';
  wrap.innerHTML = `<button type="button" class="btn compact ht-bell-btn" id="ht-bell-btn" aria-label="Thông báo mới" title="${isTeacher ? 'Thông báo phúc khảo & bài nộp mới' : 'Thông báo kết quả chấm & phản hồi từ giáo viên'}">🔔${unread ? `<span class="ht-bell-badge">${unread > 99 ? '99+' : unread}</span>` : ''}</button>
    <div class="ht-bell-panel hidden" id="ht-bell-panel" role="dialog" aria-label="Danh sách thông báo">
      <div class="row" style="justify-content:space-between;align-items:center;padding-bottom:8px;border-bottom:1px solid var(--line)">
        <strong>Thông báo (${unread} chưa đọc)</strong>
        <button type="button" class="mini-action" id="ht-bell-mark-all">Đánh dấu đã đọc</button>
      </div>
      <div class="row" style="gap:6px;margin:8px 0">${filterTabs}</div>
      <div class="ht-bell-list" id="ht-bell-list"></div>
    </div>`;
  host.prepend(wrap);
  let activeFilter = 'all';
  const renderList = () => {
    const rs = readNotifSet();
    const list = (activeFilter === 'all' ? items : items.filter((x) => x.kind === activeFilter)).slice().sort((a, b) => Number(rs.has(a.id)) - Number(rs.has(b.id)));
    const el = $('#ht-bell-list', wrap);
    el.innerHTML = list.length
      ? list.map((it) => `<button type="button" class="ht-bell-item${rs.has(it.id) ? ' read' : ''}" data-notif-id="${esc(it.id)}" data-notif-sub="${esc(it.subId || '')}" data-notif-assign="${esc(it.assignId || '')}" data-notif-qid="${esc(it.qid || '')}">
          <div class="row" style="justify-content:space-between;gap:6px;align-items:center">
            <span class="chip ${it.badgeClass}" style="font-size:10px;padding:1px 6px">${esc(it.badge)}</span>
            <span class="small muted">${fmt(it.at)}</span>
          </div>
          <div class="small" style="font-weight:${rs.has(it.id) ? '500' : '700'};margin-top:3px">${esc(it.title)}</div>
          <div class="small muted">${esc(it.detail)}</div>
        </button>`).join('')
      : '<p class="small muted" style="text-align:center;margin:14px 0">Chưa có thông báo nào.</p>';
    $$('.ht-bell-item', el).forEach((btn) => {
      btn.onclick = () => {
        const nextSet = readNotifSet();
        if (btn.dataset.notifId) nextSet.add(btn.dataset.notifId);
        if (btn.dataset.notifSub) {
          for (const it of items) {
            if (it.subId === btn.dataset.notifSub) nextSet.add(it.id);
          }
        }
        saveNotifSet(nextSet);
        $('#ht-bell-panel', wrap)?.classList.add('hidden');
        const subId = btn.dataset.notifSub;
        const assignId = btn.dataset.notifAssign;
        if (isTeacher) {
          state.selectedSubmission = subId;
          const subObj = (state.data?.submissions || []).find((x) => x.id === subId);
          if (subObj?.assignment_id) state.reviewAssignment = subObj.assignment_id;
          state.reviewTab = true;
          state.focusAppealQuestion = btn.dataset.notifQid || '';
          updateTeacherBell();
          navigate('reviews');
        } else if (assignId) {
          state.selectedAssignment = assignId;
          state.learnStep = 'read';
          updateTeacherBell();
          navigate('learn');
        } else {
          state.selectedSubmission = subId;
          state.subViewOpen = true;
          updateTeacherBell();
          navigate('submissions');
        }
      };
    });
  };
  let listRendered = false;
  $('#ht-bell-btn', wrap).onclick = (e) => {
    e.stopPropagation();
    const panel = $('#ht-bell-panel', wrap);
    const willOpen = panel.classList.contains('hidden');
    if (willOpen && !listRendered) {
      renderList();
      listRendered = true;
    }
    panel.classList.toggle('hidden');
  };
  $$('[data-bell-filter]', wrap).forEach((tab) => {
    tab.onclick = (e) => {
      e.stopPropagation();
      activeFilter = tab.dataset.bellFilter;
      $$('[data-bell-filter]', wrap).forEach((t) => t.classList.toggle('active', t === tab));
      renderList();
    };
  });
  $('#ht-bell-mark-all', wrap).onclick = (e) => {
    e.stopPropagation();
    const nextSet = readNotifSet();
    for (const it of items) nextSet.add(it.id);
    saveNotifSet(nextSet);
    updateTeacherBell();
  };
}
if (typeof window !== 'undefined' && !window.__htBellBound) {
  window.__htBellBound = true;
  window.addEventListener('ht:data-refreshed', () => {
    updateTeacherBell();
    const savedNav = document.querySelector('#sidebar [data-route="savedAssignments"]');
    if (savedNav && state.user?.role === 'teacher') {
      savedNav.innerHTML = `<span class="nav-icon" aria-hidden="true">▤</span>Đề (${(state.data?.assignments || []).length})`;
    }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('.ht-bell-wrap')) {
      document.querySelectorAll('#ht-bell-panel').forEach((p) => p.classList.add('hidden'));
    }
  });
}


function renderTeacherMobileNav(isActive) {
  if (typeof document === 'undefined' || !document.body) return;
  if (!state.user || state.user.role !== 'teacher') {
    document.getElementById('ht-teacher-bottom-nav')?.remove();
    document.getElementById('ht-teacher-more-sheet')?.remove();
    return;
  }

  const subs = state.data?.submissions || [];
  const pendingCount = subs.filter((s) => {
    if (s.final) return false;
    const hasAppeal = s.appeal?.status === 'pending' || Object.values(s.appeals || {}).some((a) => a?.status === 'pending');
    return hasAppeal || ['needs_review', 'ai_error'].includes(s.status);
  }).length;

  const existingNav = document.getElementById('ht-teacher-bottom-nav');
  const existingSheet = document.getElementById('ht-teacher-more-sheet');
  const userKey = `${state.user.id || ''}|${state.user.alias || ''}|${state.user.email || ''}`;
  if (existingNav && existingSheet && existingNav.dataset.userKey === userKey) {
    existingNav.querySelectorAll('[data-tb-route]').forEach((btn) => {
      const r = btn.dataset.tbRoute;
      btn.classList.toggle('active', r !== 'more' && isActive(r));
      if (r === 'reviews') {
        const icon = btn.querySelector('.ht-tb-icon');
        if (icon) {
          let badge = icon.querySelector('.ht-tb-badge');
          if (pendingCount > 0) {
            if (!badge) {
              badge = document.createElement('span');
              badge.className = 'ht-tb-badge';
              icon.appendChild(badge);
            }
            badge.textContent = pendingCount > 99 ? '99+' : String(pendingCount);
          } else if (badge) {
            badge.remove();
          }
        }
      }
    });
    return;
  }
  existingNav?.remove();
  existingSheet?.remove();

  const tabs = [
    ['dashboard', '🏠', 'Tổng quan'],
    ['reviews', '✅', 'Chấm bài', pendingCount],
    ['savedAssignments', '📝', 'Đề & Giao'],
    ['students', '👥', 'Lớp học'],
    ['more', '☰', 'Thêm'],
  ];

  const navEl = document.createElement('nav');
  navEl.id = 'ht-teacher-bottom-nav';
  navEl.className = 'ht-teacher-bottom-nav';
  navEl.dataset.userKey = userKey;
  navEl.setAttribute('aria-label', 'Điều hướng di động giáo viên');
  navEl.innerHTML = tabs.map(([id, icon, label, badge]) => `
    <button type="button" class="ht-tb-item${id !== 'more' && isActive(id) ? ' active' : ''}" data-tb-route="${id}">
      <span class="ht-tb-icon" aria-hidden="true">${icon}${badge ? `<span class="ht-tb-badge">${badge > 99 ? '99+' : badge}</span>` : ''}</span>
      <span class="ht-tb-label">${label}</span>
    </button>
  `).join('');
  document.body.appendChild(navEl);

  const displayName = state.user.alias === 'Giáo viên' && state.user.id === 'teacher' ? 'Admin' : (state.user.alias || 'Giáo viên');
  const subLabel = state.user.email || 'Tài khoản Giáo viên';
  const hasNative = typeof window !== 'undefined' && !!window.HocTotNative;

  const sheet = document.createElement('div');
  sheet.id = 'ht-teacher-more-sheet';
  sheet.className = 'ht-teacher-more-sheet hidden';
  sheet.innerHTML = `
    <div class="ht-tms-card" role="dialog" aria-label="Tài khoản và chức năng mở rộng giáo viên">
      <div class="ht-tms-handle"></div>
      <div class="ht-tms-account">
        <div class="ht-tms-acc-info">
          <div class="ht-tms-avatar">GV</div>
          <div style="min-width:0">
            <div class="ht-tms-name">${esc(displayName)}</div>
            <div class="ht-tms-email">${esc(subLabel)}</div>
          </div>
        </div>
        <button type="button" class="btn danger compact" id="ht-tms-logout">Đăng xuất</button>
      </div>
      <div class="ht-tms-grid">
        <button type="button" class="ht-tms-tile" data-tms-route="insights"><span>◈</span><strong>Phân tích &amp; hỗ trợ</strong></button>
        <button type="button" class="ht-tms-tile" data-tms-route="reports"><span>▦</span><strong>Báo cáo chấm</strong></button>
        <button type="button" class="ht-tms-tile" data-tms-route="profiles"><span>◎</span><strong>Hồ sơ học tập</strong></button>
        <button type="button" class="ht-tms-tile" data-tms-route="aiLab"><span>⚒</span><strong>Prompt &amp; AI Lab</strong></button>
        <button type="button" class="ht-tms-tile" data-tms-route="settings"><span>⚙</span><strong>Cài đặt &amp; dữ liệu</strong></button>
        ${hasNative ? '<button type="button" class="ht-tms-tile" id="ht-tms-check-update"><span>⬇</span><strong>Kiểm tra cập nhật</strong></button>' : ''}
      </div>
      <button type="button" class="btn ghost" id="ht-tms-close" style="width:100%;margin-top:10px">Đóng</button>
    </div>
  `;
  document.body.appendChild(sheet);

  const openSheet = () => sheet.classList.remove('hidden');
  const closeSheet = () => sheet.classList.add('hidden');
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
  $('#ht-tms-close', sheet)?.addEventListener('click', closeSheet);
  $('#ht-tms-logout', sheet)?.addEventListener('click', () => {
    closeSheet();
    $('#logout')?.click();
  });
  $('#ht-tms-check-update', sheet)?.addEventListener('click', () => {
    closeSheet();
    try { window.HocTotNative?.checkForUpdate?.(); } catch {}
  });
  $$('[data-tms-route]', sheet).forEach((btn) => {
    btn.onclick = () => {
      closeSheet();
      if (!state.busy) {
        state.reviewTab = false;
        state.deliveryTab = false;
        state.reviewAssignment = null;
        state.selectedSubmission = null;
      }
      navigate(btn.dataset.tmsRoute);
    };
  });
  $$('[data-tb-route]', navEl).forEach((btn) => {
    btn.onclick = () => {
      try { window.HocTotNative?.hapticFeedback?.(); } catch {}
      const r = btn.dataset.tbRoute;
      if (r === 'more') { openSheet(); return; }
      closeSheet();
      if (!state.busy) {
        state.reviewTab = false;
        state.deliveryTab = false;
        state.reviewAssignment = null;
        state.selectedSubmission = null;
      }
      navigate(r);
    };
  });
}

export function renderShell() {
  const status = state.status;
  const brand = $('.brand');
  if (brand) brand.href = portalHome;
  const signedIn = !!state.user;
  const isGradingFocus = signedIn && state.user?.role === 'teacher' && state.route === 'reviews' && Boolean(state.reviewTab);
  if (typeof document !== 'undefined' && document.body) {
    document.body.dataset.role = state.user?.role || '';
    document.body.classList.toggle('ht-grading-focus', isGradingFocus);
    document.body.classList.toggle('ht-auth-screen', !signedIn);
  }
  try { window.HocTotNative?.setUserRole?.(state.user?.role || ''); } catch {}
  syncNativeFcmToken();

  const displayName = signedIn
    ? (state.user.alias === 'Giáo viên' && state.user.id === 'teacher' ? 'Admin' : state.user.alias || roles[state.user.role])
    : 'học tốt';
  const sloganEl = $('#brand-slogan');
  if (sloganEl) sloganEl.classList.toggle('hidden', signedIn);
  const headerRight = $('#header-right');
  if (headerRight) headerRight.classList.toggle('hidden', !signedIn);

  const connected = status.connection?.state === 'connected';
  const modelName = status.routing_last?.model || status.connection?.model || status.model || '';
  const modelSuffix = modelName ? ` <span class="muted small">(${esc(modelName)}${status.routing_last?.fallback_used ? ' · dự phòng' : ''})</span>` : '';
  const statusEl = $('#header-status');
  if (statusEl) {
    statusEl.innerHTML = `<span class="status-dot ${connected ? 'on' : 'off'}"></span>${connected ? 'Gemini đã kết nối' + modelSuffix : !status.ai_ready ? 'Chưa có khóa Gemini' : status.connection?.state === 'failed' ? 'Gemini gặp lỗi kết nối' + modelSuffix : 'Có khóa · chưa kiểm tra kết nối' + modelSuffix}`;
    statusEl.classList.toggle('hidden', state.user?.role !== 'teacher');
  }

  const actionsEl = $('#account-actions');
  if (actionsEl) {
    if (signedIn && state.user?.is_admin) {
      actionsEl.innerHTML = `<span class="ht-header-role-name ht-admin-mobile-name" title="${esc(displayName)}">${esc(displayName)}</span><a class="btn compact ht-admin-btn" href="${workspacePrefix ? '/admin/' : '/teacher/accounts/'}">Quản trị hệ thống</a>`;
    } else if (signedIn) {
      actionsEl.innerHTML = `<span class="ht-header-role-name" title="${esc(displayName)}">${esc(displayName)}</span>`;
    } else {
      actionsEl.innerHTML = '';
    }
  }

  const doSignOut = async () => {
    if (state.busy) {
      toast('Hãy chờ thao tác đang chạy hoàn tất.', true);
      return;
    }
    try {
      try {
        const fcmTok = window.HocTotNative?.getFcmToken?.() || '';
        if (fcmTok) await api('/api/push/unregister', { token: fcmTok }).catch(() => {});
      } catch {}
      try { window.HocTotNative?.setUserRole?.(''); } catch {}
      if (state.status.unified_accounts) {
        await (await import('/session.js')).signOut();
        return;
      }
      await api('/api/logout', {});
      if (workspacePrefix && portal === 'teacher') {
        location.assign('/');
        return;
      }
      state.user = null;
      state.newCode = null;
      state.profile = null;
      state.reviewDrafts = {};
      state.workDrafts = {};
      state.formDrafts = {};
      renderShell();
      renderLogin();
    } catch (e) {
      toast(e.message, true);
    }
  };

  const userBar = $('#header-user-bar');
  if (userBar) {
    if (signedIn) {
      const subMeta = state.user.email || state.user.username || '';
      const metaText = subMeta && subMeta !== displayName ? ` (${subMeta})` : '';
      userBar.innerHTML = `<span class="ht-user-label">${esc(displayName)}${esc(metaText)}</span><button type="button" id="logout" class="btn ghost ht-header-logout">Đăng xuất</button>`;
      userBar.classList.remove('hidden');
      $('#logout', userBar)?.addEventListener('click', doSignOut);
    } else {
      userBar.innerHTML = '';
      userBar.classList.add('hidden');
    }
  }

  updateTeacherBell();
  const sidebar = $('#sidebar');
  sidebar.classList.toggle('hidden', !state.user);
  if (!state.user) {
    sidebar.innerHTML = '';
    renderTeacherMobileNav(() => false);
    return;
  }
  const nav =
    state.user.role === 'teacher'
      ? [
          ['dashboard', '◫', 'Tổng quan'],
          ['students', '♙', 'Lớp học'],
          ['savedAssignments', '▤', `Đề (${(state.data?.assignments || []).length})`],
          ['aiLab', '⚒', 'Prompt & nhật ký AI'],
          ['teacherSubmissions', '▧', 'Nộp ảnh hộ học sinh'],
          ['reviews', '✓', 'Chấm bài'],
          ['reports', '▦', 'Báo cáo chấm tự động'],
          ['profiles', '◎', 'Hồ sơ học tập'],
          ['insights', '◈', 'Phân tích & hỗ trợ'],
          ['settings', '⚙', 'Cài đặt & dữ liệu'],
        ]
      : state.user.role === 'student'
        ? [
            ['learn', '▷', 'Nhận đề & nộp bài'],
            ['submissions', '▤', 'Bài của em'],
            ['profiles', '◎', 'Hồ sơ của em'],
          ]
        : [['reviews', '✓', 'Chấm độc lập']];
  const isActive = (id) => state.route === id || (id === 'savedAssignments' && (state.route === 'assignments' || state.route === 'delivery'));
  const studentLogoutBtn = state.user.role === 'student'
    ? '<button type="button" class="nav-item ht-sidebar-logout" id="student-sidebar-logout"><span class="nav-icon" aria-hidden="true">↪</span>Đăng xuất</button>'
    : '';
  sidebar.innerHTML = `<div class="sidebar-caption">${esc(roles[state.user.role])}</div>${nav.map(([id, icon, label]) => `<a class="nav-item ${isActive(id) ? 'active' : ''}" href="?view=${encodeURIComponent(id)}" data-route="${id}" ${isActive(id) ? 'aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">${icon}</span>${label}</a>`).join('')}${studentLogoutBtn}`;
  $$('[data-route]', sidebar).forEach(link => link.onclick = (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    if (!state.busy && state.user.role === 'teacher') {
      state.reviewTab = false;
      state.deliveryTab = false;
      state.reviewAssignment = null;
      state.selectedSubmission = null;
    }
    if (!state.busy && state.user.role === 'student' && link.dataset.route === 'submissions') {
      state.subViewOpen = false;
    }
    navigate(link.dataset.route);
  });
  $('#student-sidebar-logout', sidebar)?.addEventListener('click', doSignOut);
  renderTeacherMobileNav(isActive);
}


const ROUTE_TITLES = {
  dashboard: 'Tổng quan',
  students: 'Lớp học',
  savedAssignments: 'Đề đã lưu',
  assignments: 'Soạn đề',
  delivery: 'Giao bài',
  aiLab: 'Prompt & nhật ký AI',
  teacherSubmissions: 'Nộp ảnh hộ học sinh',
  reviews: 'Chấm bài',
  reports: 'Báo cáo chấm tự động',
  profiles: 'Hồ sơ học tập',
  insights: 'Phân tích & hỗ trợ',
  settings: 'Cài đặt & dữ liệu',
  learn: 'Nhận đề & nộp bài',
  submissions: 'Bài của em',
  account: 'Tài khoản',
};
function syncBrowserUrl(route, push = true) {
  if (typeof window === 'undefined' || !window.history) return;
  const url = new URL(window.location.href);
  url.searchParams.set('view', route);
  if (route === 'assignments' && state.editingAssignment) {
    url.searchParams.set('edit', state.editingAssignment);
  } else {
    url.searchParams.delete('edit');
  }
  if (route === 'reviews' && state.reviewAssignment) {
    url.searchParams.set('assignment', state.reviewAssignment);
    if (state.reviewTab && state.selectedSubmission) {
      url.searchParams.set('submission', state.selectedSubmission);
    } else {
      url.searchParams.delete('submission');
    }
  } else if (route === 'delivery' && state.reviewTab && state.reviewAssignment) {
    url.searchParams.set('assignment', state.reviewAssignment);
    url.searchParams.delete('submission');
  } else {
    url.searchParams.delete('assignment');
    url.searchParams.delete('submission');
  }
  if (route === 'students' && state.selectedClass) {
    url.searchParams.set('class', state.selectedClass);
  } else {
    url.searchParams.delete('class');
  }
  const target = url.pathname + url.search;
  if (window.location.pathname + window.location.search !== target) {
    if (push) window.history.pushState({ route }, '', target);
    else window.history.replaceState({ route }, '', target);
  }
  document.title = (ROUTE_TITLES[route] ? ROUTE_TITLES[route] + ' · ' : '') + 'Học Tốt';
  try {
    sessionStorage.setItem('ht_nav_ctx', JSON.stringify({
      route,
      editingAssignment: state.editingAssignment || null,
      reviewAssignment: state.reviewAssignment || null,
      reviewTab: Boolean(state.reviewTab),
      selectedSubmission: state.selectedSubmission || null,
      selectedClass: state.selectedClass || null,
    }));
  } catch {}
}
function quickDataSignature() {
  const subs = state.data?.submissions || [];
  return (
    subs.length +
    '|' +
    (state.data?.assignments?.length || 0) +
    '|' +
    (state.data?.students?.length || 0) +
    '|' +
    subs.slice(0, 60).map((s) => `${s.id}:${s.status}:${s.final?.score ?? ''}:${s.ai?.score ?? ''}:${s.grading_job?.state || ''}`).join(',')
  );
}

export async function navigate(route, opts = {}) {
  if (state.busy) {
    toast('Thao tác đang chạy. Nội dung của bạn vẫn được giữ.', true);
    return;
  }
  const hasWarmData = Boolean(state.data && Array.isArray(state.data.submissions));
  if (!hasWarmData) {
    try { await refreshData(); } catch (error) { toast(error.message, true); return; }
  }
  if (route !== 'reviews' && route !== 'delivery' && state.user.role === 'teacher') {
    state.reviewTab = false;
    state.deliveryTab = false;
  }
  if (route !== 'reviews') state.autoGradingPaused = false;
  state.route = route;
  state.newCode = null;
  syncBrowserUrl(route, opts.push !== false);
  renderShell();
  await renderView();
  main.focus({ preventScroll: true });

  if (hasWarmData && opts.revalidate !== false) {
    const beforeSig = quickDataSignature();
    const targetRoute = route;
    refreshData()
      .then(async () => {
        if (state.route !== targetRoute || state.busy || !state.user) return;
        if (quickDataSignature() !== beforeSig) {
          renderShell();
          const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
          const isTyping = activeEl && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName);
          if (!isTyping) await renderView();
        }
      })
      .catch(() => {});
  }
}
if (typeof window !== 'undefined' && !window.__htNavBound) {
  window.__htNavBound = true;
  window.addEventListener('popstate', () => {
    if (!state.user) return;
    const params = new URLSearchParams(window.location.search);
    const aid = params.get('assignment');
    const sid = params.get('submission');
    const v = params.get('view') || ((aid || sid) && state.user.role === 'teacher' ? 'reviews' : state.user.role === 'teacher' ? 'dashboard' : state.user.role === 'student' ? 'learn' : 'reviews');
    state.editingAssignment = params.get('edit') || null;
    state.reviewAssignment = aid || null;
    state.selectedSubmission = sid || null;
    state.reviewTab = Boolean(sid || params.get('grade') === '1');
    state.selectedClass = params.get('class') || null;
    navigate(v, { push: false });
  });
  window.addEventListener('scroll', () => {
    let btn = document.getElementById('ht-back-to-top');
    if (!btn && document.body) {
      btn = document.createElement('button');
      btn.id = 'ht-back-to-top';
      btn.type = 'button';
      btn.className = 'btn compact ht-top-btn hidden';
      btn.textContent = '↑ Đầu trang';
      btn.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
      document.body.appendChild(btn);
    }
    if (btn) btn.classList.toggle('hidden', window.scrollY < 420);
  }, { passive: true });
}
