import { $, $$, esc } from '../core/dom.js';
import { state } from '../core/state.js';
import { notice } from '../core/ui.js';

/**
 * Pure pixel-buffer illumination normalizer & ink/grid-line separator for notebook photos.
 * - Estimates local paper background luminance on a coarse smoothed tile grid (0ms server CPU).
 * - Returns { applied: false } if the page is already bright and evenly lit (avoiding needless re-encode).
 * - When evening lamp / phone shadows exist, flattens background toward clean paper white (~242),
 *   softens faint printed ô-li grid lines near paper white, and crisps dark pen strokes while preserving ink hue.
 */
export function normalizeNotebookScanImageData(data, width, height) {
  if (!data || width < 32 || height < 32) return { applied: false };
  const GX = 24;
  const GY = 24;
  const tileW = width / GX;
  const tileH = height / GY;
  const rawGrid = new Float32Array(GX * GY);
  let minBg = 255;
  let maxBg = 0;

  for (let gy = 0; gy < GY; gy++) {
    const y0 = Math.floor(gy * tileH);
    const y1 = Math.min(height, Math.floor((gy + 1) * tileH));
    const stepY = Math.max(1, Math.floor((y1 - y0) / 14));
    for (let gx = 0; gx < GX; gx++) {
      const x0 = Math.floor(gx * tileW);
      const x1 = Math.min(width, Math.floor((gx + 1) * tileW));
      const stepX = Math.max(1, Math.floor((x1 - x0) / 14));
      // 16-bin luminance histogram to estimate 85th-percentile local paper brightness
      const hist = new Uint16Array(16);
      let count = 0;
      for (let y = y0; y < y1; y += stepY) {
        const rowOff = y * width;
        for (let x = x0; x < x1; x += stepX) {
          const idx = (rowOff + x) * 4;
          const lum = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;
          hist[lum >> 4]++;
          count++;
        }
      }
      let target = Math.max(1, Math.floor(count * 0.85));
      let acc = 0;
      let bg = 225;
      for (let b = 0; b < 16; b++) {
        acc += hist[b];
        if (acc >= target) {
          bg = b * 16 + 10;
          break;
        }
      }
      rawGrid[gy * GX + gx] = bg;
      if (bg < minBg) minBg = bg;
      if (bg > maxBg) maxBg = bg;
    }
  }

  // Skip pixel rewrite if page is already bright & evenly illuminated
  if (minBg >= 218 && maxBg - minBg <= 26) {
    return { applied: false, minBg, maxBg };
  }
  // Guard against non-paper dark photos (e.g. blackboard or dark background)
  if (maxBg < 115) {
    return { applied: false, minBg, maxBg };
  }

  // 3x3 box-smooth the background grid to prevent any block transitions
  const grid = new Float32Array(GX * GY);
  for (let gy = 0; gy < GY; gy++) {
    for (let gx = 0; gx < GX; gx++) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = gy + dy;
        if (ny < 0 || ny >= GY) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = gx + dx;
          if (nx < 0 || nx >= GX) continue;
          sum += rawGrid[ny * GX + nx];
          n++;
        }
      }
      grid[gy * GX + gx] = sum / n;
    }
  }

  const TARGET_WHITE = 243;
  for (let y = 0; y < height; y++) {
    const fy = Math.min(GY - 1.001, Math.max(0, (y + 0.5) / tileH - 0.5));
    const gy0 = Math.floor(fy);
    const gy1 = Math.min(GY - 1, gy0 + 1);
    const wy = fy - gy0;
    const rowOff = y * width;

    for (let x = 0; x < width; x++) {
      const fx = Math.min(GX - 1.001, Math.max(0, (x + 0.5) / tileW - 0.5));
      const gx0 = Math.floor(fx);
      const gx1 = Math.min(GX - 1, gx0 + 1);
      const wx = fx - gx0;

      const topBg = grid[gy0 * GX + gx0] * (1 - wx) + grid[gy0 * GX + gx1] * wx;
      const botBg = grid[gy1 * GX + gx0] * (1 - wx) + grid[gy1 * GX + gx1] * wx;
      const localBg = Math.max(92, topBg * (1 - wy) + botBg * wy);
      const gain = Math.min(1.62, TARGET_WHITE / localBg);

      const idx = (rowOff + x) * 4;
      let r = data[idx] * gain;
      let g = data[idx + 1] * gain;
      let b = data[idx + 2] * gain;
      const normLum = (r * 77 + g * 150 + b * 29) / 256;

      if (normLum >= 204) {
        // Faint ô-li grid lines & paper texture near white: gently lift toward clean white
        const lift = (normLum - 204) * 0.28;
        r += lift;
        g += lift;
        b += lift;
      } else if (normLum < 176) {
        // Dark pen strokes (fractions, colons ':', commas ','): deepen ink contrast while keeping pen color
        const pull = 1 - ((176 - normLum) / 176) * 0.14;
        r *= pull;
        g *= pull;
        b *= pull;
      }

      data[idx] = r >= 255 ? 255 : r <= 0 ? 0 : r | 0;
      data[idx + 1] = g >= 255 ? 255 : g <= 0 ? 0 : g | 0;
      data[idx + 2] = b >= 255 ? 255 : b <= 0 ? 0 : b | 0;
    }
  }
  return { applied: true, minBg, maxBg };
}

function openPhotoPreview(src, label) {
  document.querySelectorAll('.stu-photo-dialog').forEach((d) => d.remove());
  const dlg = document.createElement('dialog');
  dlg.className = 'stu-photo-dialog';
  dlg.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
      <strong>${esc(label)}</strong>
      <button type="button" class="btn compact" id="close-photo-preview">Đóng ×</button>
    </div>
    <img src="${src}" alt="${esc(label)}" style="max-width:100%;max-height:76vh;object-fit:contain;border-radius:10px;display:block;margin:auto">`;
  document.body.append(dlg);
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.querySelector('#close-photo-preview').onclick = close;
  dlg.addEventListener('cancel', () => dlg.remove());
  dlg.showModal();
}

export function imagesForm() {
  return `<div class="field stu-upload-box">
    <label for="work-image">Ảnh bài làm giấy <span class="small muted">(tối đa 10 ảnh · tự tối ưu độ nét 2200px)</span></label>
    <div class="stu-upload-actions">
      <button type="button" class="btn stu-upload-btn primary" id="btn-take-photo">📷 Chụp ảnh bài làm</button>
      <button type="button" class="btn stu-upload-btn" id="btn-pick-gallery">🖼️ Chọn từ thư viện</button>
    </div>
    <input id="work-image-camera" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden>
    <input id="work-image" type="file" multiple accept="image/jpeg,image/png,image/webp" hidden>
    <p class="field-hint" style="margin:6px 0 0">Chạm vào ảnh để phóng to; dùng nút ◀ ▶ để sắp đúng thứ tự trang trước khi nộp.</p>
    <div id="work-images" class="stu-photo-grid"></div>
  </div>`;
}

export function bindImages(draft, onChange = null) {
  draft.images ||= [];
  const notify = () => {
    if (typeof onChange === 'function') onChange(draft.images);
  };
  const render = () => {
    const host = $('#work-images');
    if (!host) return;
    if (!draft.images.length) {
      host.innerHTML = '';
      notify();
      return;
    }
    host.innerHTML = draft.images.map((image, index) => `<div class="stu-photo-card">
      <div class="stu-photo-thumb" data-photo-zoom="${index}" role="button" tabindex="0" title="Chạm để phóng to Trang ${index + 1}">
        <span class="stu-photo-badge">Trang ${index + 1}</span>
        <img src="${image.data}" alt="Trang ${index + 1}">
      </div>
      <div class="stu-photo-bar">
        <button type="button" class="btn compact" data-image-up="${index}" ${index === 0 ? 'disabled' : ''} aria-label="Đưa trang ${index + 1} lên trước">◀</button>
        <button type="button" class="btn compact" data-image-down="${index}" ${index === draft.images.length - 1 ? 'disabled' : ''} aria-label="Đưa trang ${index + 1} xuống sau">▶</button>
        <button type="button" class="btn compact danger" data-image-remove="${index}" aria-label="Bỏ trang ${index + 1}">✕</button>
      </div>
    </div>`).join('');
    $$('[data-photo-zoom]', host).forEach((el) => {
      const open = () => {
        const idx = Number(el.dataset.photoZoom);
        const img = draft.images[idx];
        if (img) openPhotoPreview(img.data, `Trang ${idx + 1} · ${img.name || 'Ảnh bài làm'}`);
      };
      el.onclick = open;
      el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
    });
    $$('[data-image-remove]', host).forEach((button) => {
      button.onclick = () => {
        if (state.busy) return;
        draft.images.splice(Number(button.dataset.imageRemove), 1);
        render();
      };
    });
    for (const [key, direction] of [['imageUp', -1], ['imageDown', 1]]) {
      $$(`[data-${key === 'imageUp' ? 'image-up' : 'image-down'}]`, host).forEach((button) => {
        button.onclick = () => {
          if (state.busy) return;
          const index = Number(button.dataset[key]);
          [draft.images[index], draft.images[index + direction]] = [draft.images[index + direction], draft.images[index]];
          render();
        };
      });
    }
    notify();
  };
  render();

  const readRawDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({ data: String(reader.result), name: file.name, size: file.size });
      reader.onerror = () => reject(Error('Không đọc được ảnh ' + file.name));
      reader.readAsDataURL(file);
    });

  const prepareNotebookImage = async (file) => {
    const MAX_DIM = 2200;
    const MAX_BYTES = 1900 * 1024; // safely under server 2 MB limit
    if (typeof Image === 'undefined' || typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      if (file.size > 2 * 1024 * 1024) throw Error('Mỗi ảnh cần là JPG, PNG hoặc WebP, tối đa 2 MB.');
      return readRawDataUrl(file);
    }
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(Error('Không giải mã được ảnh ' + file.name));
        el.src = objUrl;
      });
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      const longest = Math.max(w, h);
      if (!w || !h) return readRawDataUrl(file);
      const needsScaleOrCompress = file.size > MAX_BYTES || longest > MAX_DIM;
      const scale = longest > MAX_DIM ? MAX_DIM / longest : 1;
      const outW = Math.max(1, Math.round(w * scale));
      const outH = Math.max(1, Math.round(h * scale));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return readRawDataUrl(file);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, outW, outH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, outW, outH);
      let scanEnhanced = false;
      try {
        const imgData = ctx.getImageData(0, 0, outW, outH);
        const res = normalizeNotebookScanImageData(imgData.data, outW, outH);
        if (res.applied) {
          ctx.putImageData(imgData, 0, 0);
          scanEnhanced = true;
        }
      } catch {}
      if (!needsScaleOrCompress && !scanEnhanced) {
        return readRawDataUrl(file);
      }
      for (const q of [0.88, 0.80, 0.72, 0.64]) {
        const dataUrl = canvas.toDataURL('image/jpeg', q);
        const comma = dataUrl.indexOf(',');
        const approxBytes = comma >= 0 ? Math.ceil(((dataUrl.length - comma - 1) * 3) / 4) : file.size;
        if (approxBytes <= MAX_BYTES || q === 0.64) {
          if (approxBytes > 2 * 1024 * 1024) throw Error(`Ảnh ${file.name} quá lớn sau khi nén; hãy chụp gần trang giấy hơn.`);
          return { data: dataUrl, name: file.name, size: approxBytes };
        }
      }
      return readRawDataUrl(file);
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  };

  const handleFiles = async (inputEl) => {
    const files = Array.from(inputEl.files || []);
    if (!files.length || state.busy) return;
    const submitBtn = $('#submit-work');
    try {
      if (files.length + draft.images.length > 10) throw Error('Tối đa 10 ảnh cho một bài.');
      if (files.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024))
        throw Error('Mỗi ảnh cần là JPG, PNG hoặc WebP (tối đa 16 MB trước khi nén).');
      state.busy = true;
      inputEl.disabled = true;
      if (submitBtn) submitBtn.disabled = true;
      const added = await Promise.all(files.map((file) => prepareNotebookImage(file)));
      if (added.reduce((n, f) => n + f.size, 0) + draft.images.reduce((n, f) => n + f.size, 0) > 12 * 1024 * 1024)
        throw Error('Tổng dung lượng ảnh sau khi tối ưu vượt 12 MB.');
      draft.images.push(...added);
      render();
      notice('work-notice', `Đã chọn ${draft.images.length} trang ảnh. Kiểm tra thứ tự rồi nộp bài.`);
    } catch (error) {
      notice('work-notice', error.message, true);
    } finally {
      state.busy = false;
      inputEl.value = '';
      inputEl.disabled = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  };

  const galleryInput = $('#work-image');
  const cameraInput = $('#work-image-camera');
  if (galleryInput) galleryInput.onchange = () => handleFiles(galleryInput);
  if (cameraInput) cameraInput.onchange = () => handleFiles(cameraInput);
  $('#btn-take-photo')?.addEventListener('click', () => {
    if (!state.busy) (cameraInput || galleryInput)?.click();
  });
  $('#btn-pick-gallery')?.addEventListener('click', () => {
    if (!state.busy) galleryInput?.click();
  });
}
