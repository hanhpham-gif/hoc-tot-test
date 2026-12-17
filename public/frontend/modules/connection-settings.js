import { main, state } from '../core/state.js';
import { notice, options } from '../core/ui.js';
import { $, esc, fmt } from '../core/dom.js';
import { api, refreshData } from '../core/api.js';
import { renderShell } from '../core/runtime.js';

export function renderSettings() {
  const connection = state.status.connection || {};
  const catalog = state.status.model_catalog?.models || [];
  const rows = state.status.key_table || [];
  const dailyUsage = state.status.daily_usage || [];
  const activeKeyId = state.status.active_key_id || rows[0]?.id || '';
  const errorCount = (state.data.submissions || []).filter(
    (s) => !s.final && s.status === 'ai_error',
  ).length;

  const modelIds = [...new Set([
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-pro-preview',
    state.status.model || 'gemini-3.6-flash',
    ...(state.status.ocr_model ? [state.status.ocr_model] : []),
    ...(state.status.grading_model ? [state.status.grading_model] : []),
    ...(state.status.ocr_lite_model ? [state.status.ocr_lite_model] : []),
    ...(state.status.ocr_strong_model ? [state.status.ocr_strong_model] : []),
    ...catalog.map((m) => m.id),
  ])];
  const modelOptions = modelIds.map((id) => [id, id]);
  const splitModels = Boolean(state.status.ocr_model || state.status.grading_model);
  const ocrModelVal = state.status.ocr_model || state.status.model || 'gemini-3.6-flash';
  const gradingModelVal = state.status.grading_model || state.status.model || 'gemini-3.6-flash';
  const ocrTwoTier = Boolean(state.status.ocr_two_tier_enabled);
  const ocrLiteVal = state.status.ocr_lite_model || 'gemini-3.5-flash-lite';
  const ocrStrongVal = state.status.ocr_strong_model || state.status.ocr_model || state.status.model || 'gemini-3.6-flash';
  const ocrPeakEnabled = state.status.ocr_peak_enabled !== false;
  const ocrPeakStart = state.status.ocr_peak_start || '18:00';
  const ocrPeakEnd = state.status.ocr_peak_end || '22:30';
  const ocrConfPct = Math.round((Number(state.status.ocr_confidence_threshold) || 0.85) * 100);

  const minRows = Math.max(4, rows.length, state._extraKeyRows || 4);
  const keySlotRows = Array.from({ length: Math.min(50, minRows) }, (_, idx) => {
    const saved = rows[idx] || null;
    const stt = String(idx + 1).padStart(2, '0');
    const isActive = saved && saved.id === activeKeyId;
    const statusBadge = !saved
      ? '<span class="muted small">Trống</span>'
      : saved.status === 'failed'
        ? `<b style="color:#b91c1c">✕ Lỗi</b>`
        : saved.status === 'connected'
          ? `<b style="color:#1b6e4b">${isActive ? '✓ Đang dùng' : '✓ Hợp lệ'}</b>`
          : isActive
            ? `<b style="color:#1b6e4b">Đang chọn dùng</b>`
            : '<span class="muted small">Chưa kiểm tra</span>';
    return `<tr style="border-bottom:1px solid #e2e8f0" data-key-row="${idx}" data-key-id="${esc(saved?.id || '')}">
      <td style="padding:8px 10px;width:54px;font-weight:600;color:#334155">${stt}</td>
      <td style="padding:8px 10px;width:72px;text-align:center">
        <input type="radio" name="active-key-choice" value="${esc(saved?.id || 'row_' + idx)}" ${isActive ? 'checked' : ''} aria-label="Chọn dùng API key ${stt}">
      </td>
      <td style="padding:8px 10px;min-width:250px">
        <input type="password" class="key-input" data-row-key="${idx}" autocomplete="new-password"
          placeholder="${saved ? `Đã lưu (${saved.masked_key}) — nhập mới để thay` : `Nhập API key ${stt}`}"
          style="width:100%;margin:0">
      </td>
      <td style="padding:8px 10px;min-width:130px;white-space:nowrap">
        <div class="row" style="gap:6px;align-items:center;flex-wrap:wrap">
          ${statusBadge}
          ${saved ? `<button class="mini-action" type="button" data-test-one="${esc(saved.id)}" title="Kiểm tra riêng khóa này">Test lại</button>` : ''}
        </div>
        ${saved?.status_detail ? `<div class="field-hint" style="color:${saved.status === 'failed' ? '#b91c1c' : '#475569'}">${esc(saved.status_detail)}</div>` : ''}
      </td>
      <td style="padding:8px 10px;min-width:180px">
        <div class="row" style="gap:6px;align-items:center;flex-wrap:nowrap">
          <input type="text" class="key-note-input" data-row-note="${idx}" maxlength="120"
            value="${esc(saved?.note || '')}" placeholder="Ghi chú (tùy chọn)"
            style="width:100%;margin:0;font-size:.88rem">
          ${saved ? `<button class="btn compact" type="button" data-row-clear="${idx}" title="Xóa khóa này khỏi kho">Xóa</button>` : ''}
        </div>
      </td>
    </tr>`;
  }).join('');

  const usageRows = dailyUsage.length
    ? dailyUsage
        .map((u) => {
          const ok = u.outcome === 'ok';
          const color = ok ? '#1b6e4b' : '#b91c1c';
          const label = ok ? 'Thành công' : u.outcome === 'rate_limit' ? 'Hết quota' : 'Lỗi';
          return `<tr style="border-bottom:1px solid #e2e8f0">
            <td style="padding:7px 10px;white-space:nowrap">${esc(fmt(u.at))}</td>
            <td style="padding:7px 10px;white-space:nowrap"><b>${esc(u.key_label || u.key_id)}</b></td>
            <td style="padding:7px 10px;font-family:monospace;font-size:.88rem">${esc(u.model || '')}</td>
            <td style="padding:7px 10px">${esc(u.task || 'AI')}</td>
            <td style="padding:7px 10px"><b style="color:${color}">${esc(label)}</b>${u.detail ? ` <span class="muted small">· ${esc(u.detail)}</span>` : ''}</td>
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="5" style="padding:12px 10px" class="muted small">Chưa có lượt gọi Gemini nào trong hôm nay.</td></tr>`;

  main.innerHTML = `<section class="panel" style="max-width:980px">
    <div class="row" style="justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px">
      <h1 style="margin:0;font-size:24px">Cài đặt &amp; dữ liệu</h1>
      <div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">
        ${errorCount ? `<button class="btn" type="button" id="resume-errors-btn" style="border-color:#f59e0b;color:#92400e;font-weight:600">Chấm tiếp ${errorCount} bài lỗi</button>` : ''}
        <button class="btn primary" type="button" id="save-all-config" style="padding:9px 20px;font-weight:700">Lưu cấu hình</button>
      </div>
    </div>

    <div class="callout ${connection.state === 'failed' ? 'warn' : 'info'}" style="margin-bottom:16px;padding:12px 14px">
      <b>${connection.state === 'missing_key' ? 'Chưa có khóa Gemini' : connection.state === 'failed' ? 'Lượt gọi gần nhất gặp lỗi' : 'Cấu hình đang hoạt động'}</b>
      <span style="margin-left:8px">${esc(connection.message || '')}</span>
    </div>
    <div id="settings-notice" class="notice" role="status" style="margin-bottom:12px"></div>

    <div style="margin-bottom:22px">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px">
        <h2 style="margin:0;font-size:1.05rem">I. Chọn model sử dụng</h2>
        <button class="btn compact" type="button" id="discover-models">Tải danh sách model từ Gemini</button>
      </div>
      <div class="row" style="gap:16px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
        <div>
          <label for="model-active" class="small muted" style="display:block;margin-bottom:4px">Model mặc định (soạn đề &amp; dùng chung)</label>
          <select id="model-active" style="min-width:260px;max-width:360px;margin:0">
            ${options(modelOptions, state.status.model || 'gemini-3.6-flash')}
          </select>
        </div>
        <label class="check-label" style="margin-top:18px"><input type="checkbox" id="same-model-all" ${splitModels ? '' : 'checked'}>Dùng chung 1 model cho đọc ảnh (OCR) và chấm bài</label>
        <label class="check-label" style="margin-top:18px"><input type="checkbox" id="settings-auto" ${state.data.settings.auto_feedback ? 'checked' : ''}>Tự trả phản hồi hợp lệ cho học sinh ở bài luyện</label>
      </div>
      <div class="row" style="gap:16px;align-items:flex-start;flex-wrap:wrap;margin:10px 0">
        <div>
          <label for="model-fallback" class="small muted" style="display:block;margin-bottom:4px">Model dự phòng (tự chuyển khi model chính quá tải / hết quota)</label>
          <select id="model-fallback" style="min-width:260px;max-width:360px;margin:0">
            ${options([['', 'Không dùng model dự phòng'], ...modelOptions], (state.status.fallback_models || [])[0] || '')}
          </select>
        </div>
        <div>
          <label for="teacher-ai-timeout" class="small muted" style="display:block;margin-bottom:4px">Thời gian tối đa mỗi tác vụ GV (giây · 60–600)</label>
          <input type="number" id="teacher-ai-timeout" min="60" max="600" step="30" value="${Number(state.status.teacher_ai_timeout_sec || 300)}" style="width:160px;margin:0">
          <div class="field-hint">Mặc định 300s (5 phút). Chỉ áp dụng khi GV thao tác trực tiếp.</div>
        </div>
      </div>
      <div id="split-model-box" class="fields two${splitModels ? '' : ' hidden'}" style="gap:12px;padding:12px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc">
        <div class="field">
          <label for="model-ocr">Model đọc ảnh viết tay (Luồng 1 · OCR)</label>
          <select id="model-ocr">${options(modelOptions, ocrModelVal)}</select>
          <small class="muted">Chỉ gọi 1 lần khi nộp ảnh và lưu bản chép lại. Nên chọn model thị giác chính xác.</small>
        </div>
        <div class="field">
          <label for="model-grading">Model chấm bài (Luồng 2 · Text-only)</label>
          <select id="model-grading">${options(modelOptions, gradingModelVal)}</select>
          <small class="muted">Chấm từ bản chép đã lưu (không gửi lại ảnh khi không có hình vẽ). Có thể chọn model nhanh/rẻ để tối ưu chi phí.</small>
        </div>
      </div>
      <div style="margin-top:12px;padding:12px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc">
        <label class="check-label" style="margin:0;font-weight:700"><input type="checkbox" id="ocr-two-tier-enabled" ${ocrTwoTier ? 'checked' : ''}>Bật OCR 2 tầng thông minh (Model nhẹ → tự leo thang Model mạnh khi độ tin cậy thấp)</label>
        <div class="field-hint" style="margin:4px 0 8px">Tự leo thang khi độ tin cậy thấp, có chỗ mờ/gạch xóa, có hình vẽ hoặc phép tính nghi ngờ. Tinh chỉnh đọc ảnh theo từng môn có thể sửa trực tiếp trong <b>Prompt &amp; AI Lab</b>.</div>
        <div id="ocr-two-tier-box" class="stack tight${ocrTwoTier ? '' : ' hidden'}" style="margin-top:8px">
          <div class="fields two" style="gap:12px">
            <div class="field">
              <label for="ocr-lite-model">Model OCR nhẹ (ưu tiên giờ cao điểm)</label>
              <select id="ocr-lite-model">${options(modelOptions, ocrLiteVal)}</select>
            </div>
            <div class="field">
              <label for="ocr-strong-model">Model OCR mạnh (giờ thấp điểm / khi leo thang)</label>
              <select id="ocr-strong-model">${options(modelOptions, ocrStrongVal)}</select>
            </div>
          </div>
          <div class="row" style="gap:14px;align-items:flex-end;flex-wrap:wrap">
            <label class="check-label" style="margin:0 0 8px"><input type="checkbox" id="ocr-peak-enabled" ${ocrPeakEnabled ? 'checked' : ''}>Chỉ dùng model nhẹ trong khung giờ cao điểm (ngoài giờ chạy thẳng model mạnh)</label>
          </div>
          <div class="row" style="gap:14px;align-items:flex-end;flex-wrap:wrap">
            <div>
              <label for="ocr-peak-start" class="small muted" style="display:block;margin-bottom:4px">Giờ cao điểm từ (VN)</label>
              <input type="time" id="ocr-peak-start" value="${esc(ocrPeakStart)}" style="width:130px;margin:0">
            </div>
            <div>
              <label for="ocr-peak-end" class="small muted" style="display:block;margin-bottom:4px">Đến (VN)</label>
              <input type="time" id="ocr-peak-end" value="${esc(ocrPeakEnd)}" style="width:130px;margin:0">
            </div>
            <div>
              <label for="ocr-conf-pct" class="small muted" style="display:block;margin-bottom:4px">Ngưỡng tin cậy tối thiểu (% · 50–98)</label>
              <input type="number" id="ocr-conf-pct" min="50" max="98" step="1" value="${ocrConfPct}" style="width:130px;margin:0">
            </div>
          </div>
        </div>
      </div>
    </div>

    <div style="margin-bottom:22px">
      <div class="row" style="align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap">
        <h2 style="margin:0;font-size:1.05rem">II. Kho API key (tối đa 50 khóa · hỗ trợ điều phối tự động)</h2>
        <label class="check-label" style="margin:0"><input type="checkbox" id="multi-key-pool" ${state.status.multi_key_pool !== false ? 'checked' : ''}>Tự động điều phối các API key rảnh cho nhiều bài &amp; tự chuyển key khi lỗi</label>
        <span class="space"></span>
        ${minRows < 50 ? '<button class="btn compact" type="button" id="add-key-row">+ Thêm dòng</button>' : ''}<button class="btn compact" type="button" id="toggle-bulk-paste">📋 Dán bảng Excel (Key + Ghi chú)</button>${rows.length ? '<button class="btn compact primary" type="button" id="test-all-keys">🔍 Kiểm tra tất cả API</button>' : ''}${rows.some((r) => r.status === 'failed') ? '<button class="btn compact danger" type="button" id="remove-failed-keys">Xóa các key lỗi</button>' : ''}
      </div>
      <div id="bulk-paste-box" class="stack tight hidden" style="margin-bottom:10px;padding:12px;border:1px dashed #cbd5e1;border-radius:10px;background:#f8fafc">
        <label for="bulk-paste-keys" class="small"><b>Dán trực tiếp từ Excel (2 cột: API key [Tab] Ghi chú) hoặc mỗi dòng 1 key (tối đa 50 key)</b></label>
        <textarea id="bulk-paste-keys" rows="4" placeholder="AIzaSyABC...	Key Gmail 01&#10;AIzaSyDEF...	Key Gmail 02"></textarea>
        <div id="bulk-preview-wrap" class="hidden"></div>
        <div class="row" style="gap:8px;flex-wrap:wrap">
          <button class="btn compact primary" type="button" id="apply-bulk-paste">Nạp vào kho &amp; Lưu</button>
          <span class="small muted">Hỗ trợ copy thẳng 2 cột từ Excel/Google Sheets (tự tách Key &amp; Ghi chú, bỏ qua key trùng).</span>
        </div>
      </div>
      <div id="key-test-progress" class="notice" role="status" style="margin-bottom:6px"></div>
      <div style="overflow-x:auto;max-height:420px;overflow-y:auto">
        <table style="width:100%;border-collapse:collapse;border:1px solid #cbd5e1;text-align:left;font-size:.92rem">
          <thead>
            <tr style="background:#f8fafc;border-bottom:2px solid #cbd5e1">
              <th style="padding:8px 10px">STT</th>
              <th style="padding:8px 10px;text-align:center">Chọn dùng</th>
              <th style="padding:8px 10px">API key</th>
              <th style="padding:8px 10px">Trạng thái</th>
              <th style="padding:8px 10px">Ghi chú</th>
            </tr>
          </thead>
          <tbody>${keySlotRows}</tbody>
        </table>
      </div>
    </div>

    <div style="margin-bottom:22px;padding:14px;border:1px solid #cbd5e1;border-radius:10px;background:#f8fafc">
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px">
        <div>
          <h2 style="margin:0;font-size:1.05rem">III. Thông báo Bot Telegram</h2>
          <p class="field-hint" style="margin:2px 0 0">Nhận báo cáo bài nộp lúc 08:00 sáng hằng ngày và cảnh báo ngay khi Gemini chấm bị lỗi.</p>
        </div>
        <button class="btn" type="button" id="test-telegram-btn">Gửi tin nhắn thử</button>
      </div>
      <div class="fields two" style="gap:12px">
        <div class="field">
          <label for="tg-token">Bot Token</label>
          <input id="tg-token" type="password" autocomplete="new-password"
            placeholder="${state.status.telegram_configured ? `Đã lưu (${state.status.telegram_masked_token}) — để trống để giữ nguyên` : 'Ví dụ: 123456789:ABCdef...'}">
        </div>
        <div class="field">
          <label for="tg-chat-id">Chat ID của giáo viên</label>
          <input id="tg-chat-id" type="text" maxlength="80" value="${esc(state.status.telegram_chat_id || '')}" placeholder="Ví dụ: 987654321">
        </div>
      </div>
      <div id="tg-notice" class="notice" role="status" style="margin-top:8px"></div>
    </div>

    <div>
      <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px;flex-wrap:wrap;gap:8px">
        <h2 style="margin:0;font-size:1.05rem">IV. Lịch sử dùng API key trong ngày</h2>
        <button class="btn compact" type="button" id="refresh-key-status">Làm mới</button>
      </div>
      <div style="overflow-x:auto">
        <table style="width:100%;border-collapse:collapse;border:1px solid #cbd5e1;text-align:left;font-size:.89rem">
          <thead>
            <tr style="background:#f8fafc;border-bottom:1px solid #cbd5e1">
              <th style="padding:7px 10px">Thời gian</th>
              <th style="padding:7px 10px">API key</th>
              <th style="padding:7px 10px">Model</th>
              <th style="padding:7px 10px">Tác vụ</th>
              <th style="padding:7px 10px">Kết quả</th>
            </tr>
          </thead>
          <tbody>${usageRows}</tbody>
        </table>
      </div>
    </div>
  </section>`;

  const rowStates = Array.from({ length: Math.min(50, minRows) }, (_, idx) => ({
    id: rows[idx]?.id || '',
    removed: false,
  }));

  function buildPayload(resumeErrorsFlag = false) {
    const selectedRadio = main.querySelector('input[name="active-key-choice"]:checked')?.value || '';
    const bulk_keys = [];
    for (let i = 0; i < rowStates.length; i++) {
      if (rowStates[i].removed) continue;
      const typedKey = ($(`[data-row-key="${i}"]`)?.value || '').trim();
      const note = ($(`[data-row-note="${i}"]`)?.value || '').trim();
      const hasSaved = !!rowStates[i].id;
      if (!typedKey && !hasSaved) continue;
      const looksProject = /^(?:[A-Za-z][A-Za-z0-9-]{3,99}|[0-9]{6,20})$/.test(note);
      const isChosen = selectedRadio === (rowStates[i].id || 'row_' + i);
      bulk_keys.push({
        id: rowStates[i].id || undefined,
        key: typedKey,
        note,
        project_id: looksProject ? note : '',
        active: isChosen,
      });
    }
    const useSame = $('#same-model-all')?.checked ?? true;
    const payload = {
      model: $('#model-active').value,
      ocr_model: useSame ? '' : ($('#model-ocr')?.value || ''),
      grading_model: useSame ? '' : ($('#model-grading')?.value || ''),
      ocr_two_tier_enabled: Boolean($('#ocr-two-tier-enabled')?.checked),
      ocr_lite_model: $('#ocr-lite-model')?.value || 'gemini-3.5-flash-lite',
      ocr_strong_model: $('#ocr-strong-model')?.value || '',
      ocr_peak_enabled: Boolean($('#ocr-peak-enabled')?.checked),
      ocr_peak_start: $('#ocr-peak-start')?.value || '18:00',
      ocr_peak_end: $('#ocr-peak-end')?.value || '22:30',
      ocr_confidence_threshold: Math.max(50, Math.min(98, Number($('#ocr-conf-pct')?.value || 85))) / 100,
      multi_key_pool: $('#multi-key-pool')?.checked ?? true,
      auto_feedback: $('#settings-auto').checked,
      fallback_enabled: Boolean($('#model-fallback')?.value),
      fallback_models: $('#model-fallback')?.value ? [$('#model-fallback').value] : [],
      teacher_ai_timeout_sec: Math.max(60, Math.min(600, Number($('#teacher-ai-timeout')?.value || 300))),
      bulk_keys,
      telegram_chat_id: $('#tg-chat-id').value.trim(),
      resume_errors: resumeErrorsFlag,
    };
    const tgToken = $('#tg-token').value.trim();
    if (tgToken) payload.telegram_bot_token = tgToken;
    return payload;
  }

  async function saveAll(action = 'save') {
    const btns = main.querySelectorAll('button');
    btns.forEach((b) => (b.disabled = true));
    state.busy = true;
    notice(
      'settings-notice',
      action === 'discover' ? 'Đang tải danh sách model từ Gemini…' : 'Đang lưu cấu hình…',
    );
    try {
      const payload = buildPayload(true);
      state.status = { ...state.status, ...(await api('/api/settings', payload)) };
      if (action === 'discover') {
        state.status.model_catalog = await api('/api/settings/models', {});
      }
      await refreshData();
      renderShell();
      renderSettings();
      const resumed = state.status.resumed_count || 0;
      notice(
        'settings-notice',
        action === 'discover'
          ? 'Đã cập nhật danh sách model từ Gemini.'
          : resumed
            ? `Đã lưu cấu hình và đưa ${resumed} bài lỗi vào hàng chờ chấm tiếp.`
            : 'Đã lưu cấu hình và áp dụng ngay.',
      );
    } catch (error) {
      notice('settings-notice', error.message, true);
      btns.forEach((b) => (b.disabled = false));
    } finally {
      state.busy = false;
    }
  }

  $('#same-model-all')?.addEventListener('change', (e) => {
    $('#split-model-box')?.classList.toggle('hidden', e.target.checked);
  });
  $('#ocr-two-tier-enabled')?.addEventListener('change', (e) => {
    $('#ocr-two-tier-box')?.classList.toggle('hidden', !e.target.checked);
  });
  $('#save-all-config').onclick = () => saveAll('save');
  $('#discover-models').onclick = () => saveAll('discover');
  $('#resume-errors-btn')?.addEventListener('click', async () => {
    try {
      const res = await api('/api/settings/resume-grading', {});
      state.status = { ...state.status, ...res };
      await refreshData();
      renderShell();
      renderSettings();
      notice('settings-notice', `Đã đưa ${res.resumed_count || 0} bài lỗi vào hàng chờ chấm tiếp.`);
    } catch (err) {
      notice('settings-notice', err.message, true);
    }
  });
  $('#test-telegram-btn').onclick = async () => {
    const btn = $('#test-telegram-btn');
    btn.disabled = true;
    notice('tg-notice', 'Đang gửi tin nhắn thử tới Telegram…');
    try {
      const tok = $('#tg-token').value.trim();
      const cid = $('#tg-chat-id').value.trim();
      await api('/api/settings/test-telegram', {
        ...(tok ? { telegram_bot_token: tok } : {}),
        ...(cid ? { telegram_chat_id: cid } : {}),
      });
      notice('tg-notice', 'Đã gửi tin nhắn thử thành công! Kiểm tra ứng dụng Telegram của thầy.');
    } catch (err) {
      notice('tg-notice', err.message, true);
    } finally {
      btn.disabled = false;
    }
  };
  $('#refresh-key-status').onclick = async () => {
    try {
      state.status = { ...state.status, ...(await api('/api/status')) };
      renderShell();
      renderSettings();
    } catch (error) {
      notice('settings-notice', error.message, true);
    }
  };
  $('#add-key-row')?.addEventListener('click', () => {
    state._extraKeyRows = Math.min(50, minRows + 1);
    renderSettings();
  });
  $('#toggle-bulk-paste')?.addEventListener('click', () => {
    $('#bulk-paste-box')?.classList.toggle('hidden');
  });
  function parseExcelKeyLines(raw) {
    return String(raw || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.includes('\t')
          ? line.split('\t')
          : line.split(/\s*[|;,]\s*/);
        const key = (parts[0] || '').trim();
        const note = parts.slice(1).join(' ').trim().slice(0, 120);
        return { key, note };
      })
      .filter((r) => r.key && !/^(api[_\s-]?key|key|stt)$/i.test(r.key));
  }
  $('#bulk-paste-keys')?.addEventListener('input', (e) => {
    const parsed = parseExcelKeyLines(e.target.value);
    const wrap = $('#bulk-preview-wrap');
    if (!wrap) return;
    if (!parsed.length) { wrap.classList.add('hidden'); wrap.innerHTML = ''; return; }
    wrap.classList.remove('hidden');
    wrap.innerHTML = `<div class="table-wrap" style="max-height:180px;border:1px solid #cbd5e1;border-radius:8px;background:#fff">
      <table style="font-size:12px"><thead><tr><th style="width:44px">STT</th><th>API key</th><th>Ghi chú</th></tr></thead>
      <tbody>${parsed.slice(0, 50).map((r, i) => `<tr><td>${i + 1}</td><td><code>${esc(r.key.length > 14 ? r.key.slice(0, 8) + '…' + r.key.slice(-4) : r.key)}</code></td><td>${esc(r.note || '—')}</td></tr>`).join('')}</tbody></table>
    </div>`;
  });
  $('#apply-bulk-paste')?.addEventListener('click', () => {
    const parsed = parseExcelKeyLines($('#bulk-paste-keys')?.value || '');
    if (!parsed.length) { notice('settings-notice', 'Hãy dán ít nhất 1 API key hợp lệ.', true); return; }
    const existingKeys = rows.map((r) => ({ id: r.id, key: '', note: r.note || '', active: r.id === activeKeyId }));
    const additions = parsed.map((r) => ({ key: r.key, note: r.note }));
    const combined = [...existingKeys, ...additions].slice(0, 50);
    const payload = buildPayload(true);
    payload.bulk_keys = combined;
    state.busy = true;
    api('/api/settings', payload)
      .then(async (res) => {
        state.status = { ...state.status, ...res };
        await refreshData();
        renderShell();
        renderSettings();
        notice('settings-notice', `Đã nạp ${additions.length} khóa mới (tổng ${combined.length} API key trong kho).`);
      })
      .catch((err) => notice('settings-notice', err.message, true))
      .finally(() => { state.busy = false; });
  });
  async function runKeyTests(keyIds) {
    if (!keyIds.length || state.busy) return;
    state.busy = true;
    const btns = main.querySelectorAll('button');
    btns.forEach((b) => (b.disabled = true));
    let done = 0, okCount = 0, failCount = 0;
    try {
      for (let i = 0; i < keyIds.length; i += 5) {
        const batch = keyIds.slice(i, i + 5);
        notice('key-test-progress', `Đang kiểm tra ${Math.min(i + batch.length, keyIds.length)}/${keyIds.length} API key…`);
        const res = await api('/api/settings/test-keys', { key_ids: batch });
        state.status = { ...state.status, ...res };
        for (const r of res.results || []) {
          done++;
          if (r.ok) okCount++; else failCount++;
        }
      }
      renderShell();
      renderSettings();
      notice('settings-notice', `Đã kiểm tra ${done} API key: ${okCount} hợp lệ ✓${failCount ? `, ${failCount} gặp lỗi ✕` : ''}.`, failCount > 0 && okCount === 0);
    } catch (err) {
      notice('settings-notice', err.message, true);
      btns.forEach((b) => (b.disabled = false));
    } finally {
      state.busy = false;
    }
  }
  $('#test-all-keys')?.addEventListener('click', () => runKeyTests(rows.map((r) => r.id)));
  main.querySelectorAll('[data-test-one]').forEach((btn) => {
    btn.onclick = () => runKeyTests([btn.dataset.testOne]);
  });
  $('#remove-failed-keys')?.addEventListener('click', () => {
    const failedCount = rows.filter((r) => r.status === 'failed').length;
    if (!failedCount || !confirm(`Xóa ${failedCount} API key đang báo lỗi khỏi kho?`)) return;
    const kept = rows
      .filter((r) => r.status !== 'failed')
      .map((r) => ({ id: r.id, key: '', note: r.note || '', active: r.id === activeKeyId }));
    const payload = buildPayload(true);
    payload.bulk_keys = kept;
    state.busy = true;
    api('/api/settings', payload)
      .then(async (res) => {
        state.status = { ...state.status, ...res };
        await refreshData();
        renderShell();
        renderSettings();
        notice('settings-notice', `Đã xóa ${failedCount} API key lỗi khỏi kho.`);
      })
      .catch((err) => notice('settings-notice', err.message, true))
      .finally(() => { state.busy = false; });
  });
  main.querySelectorAll('[data-row-clear]').forEach((btn) => {
    btn.onclick = () => {
      if (!confirm('Xóa API key này khỏi kho?')) return;
      rowStates[Number(btn.dataset.rowClear)].removed = true;
      saveAll('save');
    };
  });
}
