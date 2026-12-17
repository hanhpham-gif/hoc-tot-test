import {portal} from '../core/portal.js';
import {requestedReview} from './review-inbox.js';
// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.
import { main, roles, state } from '../core/state.js';
import { $, $$ } from '../core/dom.js';
import { notice } from '../core/ui.js';
import { api, refreshData } from '../core/api.js';
import { renderShell, renderView } from '../core/runtime.js';

const CRED_KEY = 'ht_saved_creds_v1';
function readSavedCred(role) {
  try {
    const raw = localStorage.getItem(CRED_KEY);
    if (!raw) return null;
    const all = JSON.parse(decodeURIComponent(escape(atob(raw))));
    return all && typeof all === 'object' ? (all[role] || null) : null;
  } catch {
    return null;
  }
}
function writeSavedCred(role, data) {
  try {
    let all = {};
    const raw = localStorage.getItem(CRED_KEY);
    if (raw) {
      try { all = JSON.parse(decodeURIComponent(escape(atob(raw)))) || {}; } catch {}
    }
    if (data) all[role] = data;
    else delete all[role];
    localStorage.setItem(CRED_KEY, btoa(unescape(encodeURIComponent(JSON.stringify(all)))));
  } catch {}
}

export function renderLogin() {
  if (portal) state.loginRole = portal;
  if (state.status.unified_accounts) {
    import('/identity-ui.js').then((m) => m.renderIdentity(main));
    return;
  }
  fetch('/auth/api/session', { cache: 'no-store' }).catch(() => {});
  if (!state.status.configured && portal && portal !== 'teacher') {
    main.innerHTML = '<section class="panel"><h1>Chờ giáo viên thiết lập</h1><p>Giáo viên cần tạo mật khẩu và cấp mã học sinh trước.</p><a href="../teacher/" target="_blank" rel="noopener">Mở trang giáo viên</a></section>';
    return;
  }
  const setup = !state.status.configured;
  const roleKey = state.loginRole || 'student';
  const saved = !setup ? readSavedCred(roleKey) : null;

  main.innerHTML = `<div class="login-shell ht-login-compact"><div class="login-card">${setup ? '<div class="eyebrow">Lần đầu sử dụng</div><h2>Tạo quyền truy cập giáo viên</h2><p class="muted small">Mật khẩu này bảo vệ lớp học trên bản cài đặt hiện tại. Học sinh dùng mã do giáo viên cấp.</p>' : `<div class="segmented" aria-label="Vai trò đăng nhập">${['student', 'teacher'].map((role) => `<button type="button" data-login-role="${role}" class="${state.loginRole === role ? 'active' : ''}">${roles[role]}</button>`).join('')}</div>`}<form id="login-form" class="stack">${setup || state.loginRole === 'teacher' ? `<div class="field"><label for="login-password">Mật khẩu giáo viên</label><input id="login-password" type="password" minlength="8" maxlength="200" autocomplete="${setup ? 'new-password' : 'current-password'}" required></div>${setup ? '<div class="field"><label for="login-confirm">Nhập lại mật khẩu</label><input id="login-confirm" type="password" minlength="8" maxlength="200" autocomplete="new-password" required></div>' : ''}` : '<div class="field"><label for="login-code">Mã học sinh</label><input id="login-code" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="200" placeholder="Ví dụ: HS00001"></div><div class="field"><label for="student-password">Mật khẩu</label><input id="student-password" type="password" autocomplete="current-password" maxlength="200" placeholder="Mật khẩu mặc định: @123" required></div>'}${!setup ? `<div class="ht-remember-row"><label class="check-label ht-remember-label"><input type="checkbox" id="login-remember" ${saved ? 'checked' : ''}><span>Ghi nhớ tài khoản &amp; mật khẩu</span></label><button type="button" class="mini-action ht-forget-btn" id="login-forget">Xóa đã lưu</button></div>` : ''}<div class="ht-login-submit-row"><button class="btn primary ht-login-submit" id="login-submit">${setup ? 'Tạo và bắt đầu' : 'Đăng nhập'}</button></div><div class="notice" id="login-notice" role="status"></div></form></div></div>`;
  if (state.loginRole === 'teacher' && state.status.google_login) {
    $('#login-form').insertAdjacentHTML('afterend', '<div class="divider"></div><a class="btn primary" href="/accounts/">Đăng nhập Google · Giáo viên</a>');
  }
  if (portal) $('.segmented')?.remove();

  if (saved) {
    if (state.loginRole === 'teacher' && $('#login-password') && saved.password) {
      $('#login-password').value = saved.password;
    } else if (state.loginRole === 'student') {
      if ($('#login-code') && saved.identity) $('#login-code').value = saved.identity;
      if ($('#student-password') && saved.password) $('#student-password').value = saved.password;
    } else if ($('#login-code') && saved.identity) {
      $('#login-code').value = saved.identity;
    }
  }
  $('#login-forget')?.addEventListener('click', () => {
    writeSavedCred(roleKey, null);
    if ($('#login-password')) $('#login-password').value = '';
    if ($('#login-code')) $('#login-code').value = '';
    if ($('#student-password')) $('#student-password').value = '';
    if ($('#login-remember')) $('#login-remember').checked = false;
    notice('login-notice', 'Đã xóa thông tin đăng nhập đã lưu trên thiết bị này.');
  });

  $$('[data-login-role]').forEach(
    (btn) =>
      (btn.onclick = () => {
        state.loginRole = btn.dataset.loginRole;
        renderLogin();
      }),
  );
  $('#login-form').onsubmit = async (event) => {
    event.preventDefault();
    const btn = $('#login-submit');
    const password = $('#login-password')?.value;
    if (setup && password !== $('#login-confirm').value) {
      notice('login-notice', 'Hai mật khẩu chưa khớp.', true);
      return;
    }
    btn.disabled = true;
    try {
      const codeVal = $('#login-code')?.value.trim() || '';
      const stuPassVal = $('#student-password')?.value || '';
      const body = setup
        ? { password }
        : state.loginRole === 'teacher'
          ? { role: 'teacher', password }
          : { role: state.loginRole, code: codeVal, ...(state.loginRole === 'student' ? { password: stuPassVal } : {}) };
      const result = await api(setup ? '/api/setup' : '/api/login', body);
      if (!setup) {
        const shouldRemember = !!$('#login-remember')?.checked;
        if (shouldRemember) {
          if (state.loginRole === 'teacher') writeSavedCred('teacher', { password });
          else if (state.loginRole === 'student') writeSavedCred('student', { identity: codeVal, password: stuPassVal });
          else writeSavedCred(roleKey, { identity: codeVal });
        } else {
          writeSavedCred(roleKey, null);
        }
      }
      state.user = result.user;
      state.status = await api('/api/status');
      state.route =
        state.user.role === 'teacher'
          ? 'dashboard'
          : state.user.role === 'student'
            ? 'learn'
            : 'reviews';
      requestedReview();
      await refreshData();
      renderShell();
      await renderView();
    } catch (e) {
      notice('login-notice', e.message, true);
      btn.disabled = false;
    }
  };
}
