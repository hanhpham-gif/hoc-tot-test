/** Private Google Drive, using an owner's offline OAuth refresh token held in Worker secrets. */
import { APIError, sha } from "./core.js";
const TOKEN = "https://oauth2.googleapis.com/token";
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

const tokenCache = new Map();
const inflightTokenRequests = new Map();

export function clearDriveTokenCache() {
  tokenCache.clear();
  inflightTokenRequests.clear();
}

export class DriveError extends APIError {
  constructor(message, status = 503) {
    super(message, status);
  }
}

export async function accessToken(env, fetchImpl = fetch, { forceRefresh = false } = {}) {
  for (const name of [
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REFRESH_TOKEN",
  ]) {
    if (!env[name])
      throw new DriveError("Chưa kết nối Google Drive: thiếu " + name, 503);
  }
  const canCache = fetchImpl === fetch || Boolean(env.__CACHE_DRIVE_TOKEN);
  const cacheKey = canCache
    ? sha(`${env.GOOGLE_CLIENT_ID}|${env.GOOGLE_CLIENT_SECRET}|${env.GOOGLE_REFRESH_TOKEN}`)
    : "";

  if (canCache && !forceRefresh) {
    const cached = tokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.token;
    }
    const inflight = inflightTokenRequests.get(cacheKey);
    if (inflight) return inflight;
  }

  const requestPromise = (async () => {
    const data = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: env.GOOGLE_REFRESH_TOKEN,
    });
    let resp;
    try {
      resp = await fetchImpl(TOKEN, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: data,
      });
    } catch {
      throw new DriveError("Không kết nối được Google OAuth.");
    }
    if (!resp.ok)
      throw new DriveError(
        "Google Drive từ chối cấp token (" +
          resp.status +
          "). Kiểm tra lại quyền OAuth.",
        503,
      );
    const value = await resp.json();
    if (!value.access_token)
      throw new DriveError("Không nhận được token từ Google OAuth.");
    if (canCache) {
      const ttlSec = Math.max(60, (Number(value.expires_in) || 3600) - 120);
      tokenCache.set(cacheKey, {
        token: value.access_token,
        expiresAt: Date.now() + ttlSec * 1000,
      });
      if (tokenCache.size > 32) {
        const oldestKey = tokenCache.keys().next().value;
        if (oldestKey) tokenCache.delete(oldestKey);
      }
    }
    return value.access_token;
  })();

  if (canCache) {
    inflightTokenRequests.set(cacheKey, requestPromise);
  }
  try {
    return await requestPromise;
  } finally {
    if (canCache) inflightTokenRequests.delete(cacheKey);
  }
}

function multipartBody(metadata, bytes, mime, boundary) {
  const encoder = new TextEncoder();
  const prefix = encoder.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
  );
  const suffix = encoder.encode(`\r\n--${boundary}--`);
  const buffer = new Uint8Array(
    prefix.byteLength + bytes.byteLength + suffix.byteLength,
  );
  buffer.set(prefix);
  buffer.set(bytes, prefix.byteLength);
  buffer.set(suffix, prefix.byteLength + bytes.byteLength);
  return buffer;
}

export async function uploadDrive(env, name, bytes, mime, fetchImpl = fetch) {
  if (!env.GOOGLE_DRIVE_FOLDER_ID)
    throw new DriveError("Chưa cấu hình thư mục Drive cho Học Tốt.");
  let token = await accessToken(env, fetchImpl);
  const boundary = "hoctot_" + crypto.randomUUID().replaceAll("-", "");
  const body = multipartBody(
    { name, parents: [env.GOOGLE_DRIVE_FOLDER_ID] },
    bytes,
    mime,
    boundary,
  );
  const doUpload = (tok) =>
    fetchImpl(UPLOAD + "?uploadType=multipart&fields=id,name,mimeType", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + tok,
        "Content-Type": "multipart/related; boundary=" + boundary,
      },
      body,
    });
  let resp;
  try {
    resp = await doUpload(token);
    if (resp.status === 401) {
      token = await accessToken(env, fetchImpl, { forceRefresh: true });
      resp = await doUpload(token);
    }
  } catch {
    throw new DriveError(
      "Không tải được ảnh lên Google Drive. Bài vẫn được lưu trong D1.",
    );
  }
  if (!resp.ok)
    throw new DriveError(
      "Google Drive báo lỗi " + resp.status + " khi tải ảnh.",
      503,
    );
  const metadata = await resp.json();
  if (!metadata.id)
    throw new DriveError("Google Drive không trả mã tệp sau khi tải.");
  return metadata.id;
}

export async function downloadDrive(env, fileId, fetchImpl = fetch) {
  let token = await accessToken(env, fetchImpl);
  const url = DRIVE + "/" + encodeURIComponent(fileId) + "?alt=media";
  let response;
  try {
    response = await fetchImpl(url, {
      headers: { Authorization: "Bearer " + token },
    });
    if (response.status === 401) {
      token = await accessToken(env, fetchImpl, { forceRefresh: true });
      response = await fetchImpl(url, {
        headers: { Authorization: "Bearer " + token },
      });
    }
  } catch {
    throw new DriveError("Google Drive tạm không phản hồi.");
  }
  if (!response.ok)
    throw new DriveError(
      "Không đọc được ảnh trên Drive (HTTP " + response.status + ").",
      503,
    );
  return response;
}

export async function deleteDrive(env, fileId, fetchImpl = fetch) {
  try {
    const token = await accessToken(env, fetchImpl);
    await fetchImpl(DRIVE + "/" + encodeURIComponent(fileId), {
      method: "DELETE",
      headers: { Authorization: "Bearer " + token },
    });
  } catch {
    /* A failed compensating delete must not hide the original failure. */
  }
}
