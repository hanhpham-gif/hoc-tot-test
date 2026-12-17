import { createHash, timingSafeEqual } from "node:crypto";
export class APIError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export const now = () =>
  new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
export const uid = (prefix = "") =>
  prefix + crypto.randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
export const sha = (s) => createHash("sha256").update(s).digest("hex");
export const clone = (v) =>
  v == null || typeof v !== "object" ? v : structuredClone(v);
export const omit = (o, keys) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
export const unique = (a) => [...new Set(a)];
export function text(v = "", max = 1000, required = false, label = "") {
  if (typeof v !== "string")
    throw new APIError((label || "Trường văn bản") + " không hợp lệ.");
  v = v.trim();
  if (v.length > max)
    throw new APIError(
      (label || "Văn bản") + " dài hơn giới hạn " + max + " ký tự.",
    );
  if (required && !v)
    throw new APIError(
      "Vui lòng nhập " + (label || "đủ thông tin bắt buộc") + ".",
    );
  return v;
}
export function finite(v, min = 0, max = 100, label = "Điểm") {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)
    throw new APIError(label + " nằm ngoài giới hạn cho phép.");
  return Math.round(v * 10000) / 10000;
}
export function boolean(v, label = "Giá trị") {
  if (typeof v !== "boolean")
    throw new APIError(label + " phải là true hoặc false.");
  return v;
}
export function requireList(v, max = 2000) {
  if (!Array.isArray(v) || v.length > max)
    throw new APIError("Danh sách không hợp lệ.");
  return v;
}
export function equal(a, b) {
  const x = Buffer.from(String(a)),
    y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
export function code(v) {
  v = text(v, 60).toUpperCase();
  if (v && !/^[A-Z0-9][A-Z0-9._-]{0,59}$/.test(v))
    throw new APIError(
      "Mã HS chỉ dùng chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch ngang.",
    );
  return v;
}
export const fingerprint = (v) => sha(JSON.stringify(v));
export function decode64(value, max = 18 * 1024 * 1024) {
  if (
    typeof value !== "string" ||
    value.length > Math.ceil(max / 3) * 4 ||
    value.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(value)
  )
    throw new APIError("Dữ liệu base64 không hợp lệ.");
  const eq = value.indexOf("=");
  if (
    eq >= 0 &&
    (eq < value.length - 2 ||
      (eq === value.length - 2 && value[value.length - 1] !== "="))
  )
    throw new APIError("Dữ liệu base64 không hợp lệ.");
  const buf = Buffer.from(value, "base64");
  if (buf.byteLength > max)
    throw new APIError("Dữ liệu base64 vượt quá giới hạn cho phép.");
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}
export const b64 = (value) => Buffer.from(value).toString("base64");
