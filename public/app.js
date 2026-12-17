/* Startup only. Feature code lives in frontend/modules/. No build step required. */
(() => {
  'use strict';
  const main = document.getElementById('main');
  const status = document.getElementById('header-status');
  import('./frontend/main.js')
    .then((application) => application.start())
    .catch((error) => {
      if (status) status.textContent = 'Cần tải lại trang';
      if (main) {
        main.innerHTML = `<section class="panel"><h1>Chưa tải được một mô-đun</h1>
          <p>Hệ thống vừa cập nhật phiên bản mới hoặc kết nối tạm gián đoạn. Hãy tải lại trang (<b>Ctrl + F5</b>).</p>
          <p id="startup-error" class="small prewrap"></p>
          <button class="btn primary" id="reload-app">Tải lại trang</button></section>`;
        const errEl = document.getElementById('startup-error');
        if (errEl) errEl.textContent = error.message;
        const btn = document.getElementById('reload-app');
        if (btn) btn.onclick = () => location.reload();
      }
    });
})();
