import {main,state} from '../core/state.js';
import {$,esc} from '../core/dom.js';
import {api} from '../core/api.js';
import {notice,toast} from '../core/ui.js';
import {renderShell} from '../core/shell.js';
import {renderLogin} from '../core/runtime.js';

function nativeUpdatePanel() {
  const native = typeof window !== 'undefined' ? window.HocTotNative : null;
  if (!native?.checkForUpdate) return '';
  let ver = '';
  try { ver = native.getAppVersion?.() || ''; } catch {}
  return `<section class="panel" style="margin-top:14px">
    <div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div><strong>Ứng dụng học tốt Android</strong><div class="small muted">${ver ? 'Phiên bản hiện tại: v' + esc(ver) : 'Đang dùng ứng dụng di động'}</div></div>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <button type="button" class="btn compact" id="btn-check-app-update">Kiểm tra cập nhật</button>
      </div>
    </div>
  </section>`;
}

function logoutPanel() {
  return `<section class="panel" style="margin-top:14px">
    <div class="row" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div><strong>Phiên đăng nhập</strong><div class="small muted">Đăng xuất khỏi thiết bị này để đăng nhập tài khoản khác.</div></div>
      <button type="button" class="btn danger" id="account-logout-btn">Đăng xuất</button>
    </div>
  </section>`;
}

function bindAccountFooter() {
  $('#btn-check-app-update')?.addEventListener('click', () => {
    try { window.HocTotNative?.checkForUpdate?.(); } catch {}
  });
  $('#account-logout-btn')?.addEventListener('click', async () => {
    if (state.busy) { toast('Hãy chờ thao tác đang chạy hoàn tất.', true); return; }
    try {
      if (state.status?.unified_accounts) {
        await (await import('/session.js')).signOut();
        return;
      }
      await api('/api/logout', {});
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
  });
}

export function renderAccount(){
  document.body?.classList.remove('stu-focus-mode');
  const student=state.data.students.find(s=>s.id===state.user.id);
  if(state.user.account_id){
    main.innerHTML=`<section class="panel stack"><h2>${esc(state.user.alias||student?.alias||'Học sinh')}</h2>${student?.student_code?`<p class="small muted">Mã học sinh: <strong>${esc(student.student_code)}</strong></p>`:''}</section>`
      +nativeUpdatePanel()
      +logoutPanel();
    bindAccountFooter();
    return;
  }
  main.innerHTML=`<section class="panel account-panel"><h2>Đổi mật khẩu</h2>${student?.student_code?`<p class="small muted">Mã học sinh: <strong>${esc(student.student_code)}</strong></p>`:''}<form id="password-form" class="stack"><label for="current-password">Mật khẩu hiện tại</label><input type="password" id="current-password" autocomplete="current-password" maxlength="200" required><label for="new-password">Mật khẩu mới</label><input type="password" id="new-password" autocomplete="new-password" minlength="4" maxlength="200" required><label for="confirm-password">Nhập lại mật khẩu mới</label><input type="password" id="confirm-password" autocomplete="new-password" minlength="4" maxlength="200" required><button class="btn primary">Đổi mật khẩu</button><div id="password-notice" class="notice" role="status"></div></form></section>`+nativeUpdatePanel()+logoutPanel();
  bindAccountFooter();
  $('#password-form').onsubmit=async e=>{e.preventDefault();if($('#new-password').value!==$('#confirm-password').value){notice('password-notice','Hai mật khẩu mới chưa khớp.',true);return;}
    e.submitter.disabled=true;state.busy=true;try{const result=await api('/api/students/change-password',{current_password:$('#current-password').value,new_password:$('#new-password').value});if(result.reauthenticate){(await import('/session.js')).announceLogout();location.reload();return;}state.user=result.user;$('#password-form').reset();notice('password-notice','Đã đổi mật khẩu. Những phiên đăng nhập khác đã kết thúc.');}catch(err){notice('password-notice',err.message,true);}finally{e.submitter.disabled=false;state.busy=false;}};
}
