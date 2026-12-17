// Học Tốt 3.1 · Module contract v1. See docs/MODULES.md before replacing this file.

export const $ = (s, root = document) => root.querySelector(s);

export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

export const nowId = () =>
  crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export const fmt = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
};

export const num = (value) =>
  value === null || value === undefined || value === ''
    ? '—'
    : Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
