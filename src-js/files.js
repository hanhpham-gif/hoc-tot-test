import { unzipSync } from "fflate";
import {
  APIError,
  text,
  decode64,
  b64,
  sha,
  uid,
  now,
  requireList,
} from "./core.js";
import { uploadDrive, downloadDrive, deleteDrive } from "./drive.js";
import { visible, materialRefs } from "./catalog.js";
import { imageNames } from "./privacy.js";
export const externalFetch = (c) => c.env.__FETCH || fetch;
export function parseImages(p) {
  const values = p.images ?? (p.image ? [p.image] : []);
  requireList(values, 10);
  const images = values.map((value) => {
    if (typeof value !== "string") throw new APIError("Ảnh không hợp lệ.");
    const semi = value.indexOf(";base64,");
    if (semi < 11 || semi > 24 || !value.startsWith("data:image/"))
      throw new APIError("Ảnh phải là JPG, PNG hoặc WebP.");
    const ext = value.slice(11, semi);
    if (ext !== "jpeg" && ext !== "png" && ext !== "webp")
      throw new APIError("Ảnh phải là JPG, PNG hoặc WebP.");
    const b64Str = value.slice(semi + 8);
    const bytes = decode64(b64Str, 2 * 1024 * 1024),
      buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 12) throw new APIError("Ảnh trống.");
    const valid =
      ext === "png"
        ? buf.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) &&
          bytes.length >= 24
        : ext === "jpeg"
          ? buf.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")) &&
            buf.subarray(-2).equals(Buffer.from("ffd9", "hex"))
          : buf.subarray(0, 4).toString() === "RIFF" &&
            buf.subarray(8, 12).toString() === "WEBP";
    if (!valid)
      throw new APIError("Nội dung ảnh không khớp định dạng khai báo.");
    if (ext === "png") {
      const w = buf.readUInt32BE(16),
        h = buf.readUInt32BE(20);
      if (!w || !h || w * h > 40000000)
        throw new APIError("Kích thước ảnh không phù hợp.");
    }
    return { bytes, mime_type: "image/" + ext, base64: b64Str, extension: ext };
  });
  if (images.reduce((n, i) => n + i.bytes.length, 0) > 12 * 1024 * 1024)
    throw new APIError("Tổng dung lượng ảnh vượt 12 MB.");
  return images;
}
export async function saveFile(c, path, bytes, mime) {
  const id = await uploadDrive(
    c.env,
    path.split("/").at(-1),
    bytes,
    mime,
    externalFetch(c),
  );
  c.rollbackFiles ??= [];
  c.rollbackFiles.push(id);
  c.db.extra.push([
    "INSERT INTO pc_files VALUES(?,?,?,?)",
    [path, id, mime, bytes.length],
  ]);
  return id;
}
export async function stageImage(c, p) {
  c.require("teacher", "student");
  const images = parseImages({ image: p.image });
  if (images.length !== 1) throw new APIError("Tải từng ảnh một.");
  const img = images[0],
    id = uid("UP"),
    driveId = await uploadDrive(
      c.env,
      id + "." + img.extension,
      img.bytes,
      img.mime_type,
      externalFetch(c),
    );
  c.rollbackFiles ??= [];
  c.rollbackFiles.push(driveId);
  c.db.extra.push([
    "INSERT INTO pc_uploads VALUES(?,?,?,?,?,?,?)",
    [
      id,
      c.user.role + ":" + c.user.id,
      driveId,
      img.mime_type,
      img.bytes.length,
      img.extension,
      Date.now() / 1000 + 86400,
    ],
  ]);
  return { id };
}
export async function submittedImages(c, p) {
  if (!p.image_refs) return parseImages(p);
  if (p.images?.length || p.image)
    throw new APIError("Không gửi ảnh cùng mã ảnh trong một yêu cầu.");
  const ids = requireList(p.image_refs, 10);
  if (new Set(ids).size !== ids.length)
    throw new APIError("Không lặp lại cùng mã ảnh.");
  if (!ids.length) return [];
  const rows = await c.db.query(
    "SELECT * FROM pc_uploads WHERE id IN (" +
      ids.map(() => "?").join(",") +
      ") AND owner=? AND expires_at>?",
    [...ids, c.user.role + ":" + c.user.id, Date.now() / 1000],
  );
  if (rows.length !== ids.length)
    throw new APIError(
      "Một ảnh chưa tải xong hoặc đã hết hạn. Chọn và tải lại ảnh.",
      409,
    );
  if (rows.reduce((n, r) => n + r.size, 0) > 12 * 1024 * 1024)
    throw new APIError("Tổng dung lượng ảnh vượt 12 MB.");
  return ids.map((id) => {
    const row = rows.find((r) => r.id === id);
    return { ...row, mime_type: row.mime, staged: true };
  });
}
export async function persistSubmissionImage(c, path, img) {
  if (!img.staged) return saveFile(c, path, img.bytes, img.mime_type);
  c.db.extra.push(
    [
      "INSERT INTO pc_files VALUES(?,?,?,?)",
      [path, img.drive_id, img.mime, img.size],
    ],
    ["DELETE FROM pc_uploads WHERE id=?", [img.id]],
  );
}
export async function readFile(c, path) {
  if (path.startsWith("/") || path.includes(".."))
    throw new APIError("Đường dẫn tệp không hợp lệ.", 404);
  const [row] = await c.db.query("SELECT * FROM pc_files WHERE path=?", [path]);
  if (!row) throw new APIError("Không tìm thấy tệp đã lưu.", 404);
  const res = await downloadDrive(c.env, row.drive_id, externalFetch(c));
  return { bytes: new Uint8Array(await res.arrayBuffer()), mime: row.mime };
}

export async function streamFile(c, path) {
  if (path.startsWith("/") || path.includes(".."))
    throw new APIError("Đường dẫn tệp không hợp lệ.", 404);
  const [row] = await c.db.query("SELECT * FROM pc_files WHERE path=?", [path]);
  if (!row) throw new APIError("Không tìm thấy tệp đã lưu.", 404);
  const etag = `"drv-${row.drive_id}"`;
  const cacheControl = "private, max-age=86400, immutable";
  const inm = c.request?.headers?.get?.("If-None-Match") || "";
  if (inm && inm.split(",").map((s) => s.trim()).includes(etag)) {
    return {
      status: 304,
      stream: null,
      emptyBody: true,
      mime: row.mime,
      cacheControl,
      etag,
    };
  }
  const res = await downloadDrive(c.env, row.drive_id, externalFetch(c));
  if (res.body) {
    return {
      stream: res.body,
      mime: row.mime,
      cacheControl,
      etag,
      ...(row.size ? { contentLength: String(row.size) } : {}),
    };
  }
  return {
    bytes: new Uint8Array(await res.arrayBuffer()),
    mime: row.mime,
    cacheControl,
    etag,
  };
}
export async function rollbackFiles(c) {
  for (const id of c.rollbackFiles || [])
    await deleteDrive(c.env, id, externalFetch(c));
  c.rollbackFiles = [];
}
export const materialPublic = (m) =>
  Object.fromEntries(
    ["id", "name", "purpose", "mime_type", "size", "sha256"].map((k) => [
      k,
      m[k],
    ]),
  );
const MIMES = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};
export async function uploadMaterial(c, p) {
  const name = text(p.name || "", 180, true),
    ext = name.split(".").at(-1).toLowerCase(),
    purpose = p.purpose;
  if (
    /[\\/:\r\n]/.test(name) ||
    !MIMES[ext] ||
    !["question", "guide", "lesson"].includes(purpose)
  )
    throw new APIError("Chọn tệp Word, PDF hoặc ảnh PNG/JPG/WebP hợp lệ.");
  const bytes = decode64(p.base64, 6 * 1024 * 1024),
    buf = Buffer.from(bytes);
  if (!bytes.length) throw new APIError("Tệp trống.");
  let valid =
    ext === "pdf"
      ? buf.subarray(0, 5).toString() === "%PDF-"
      : ["jpg", "jpeg"].includes(ext)
        ? buf.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))
        : ext === "png"
          ? buf.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
          : ext === "webp"
            ? buf.subarray(0, 4).toString() === "RIFF" &&
              buf.subarray(8, 12).toString() === "WEBP"
            : ext === "doc"
              ? buf
                  .subarray(0, 8)
                  .equals(Buffer.from("d0cf11e0a1b11ae1", "hex")) &&
                buf.includes(Buffer.from("WordDocument", "utf16le"))
              : false;
  if (ext === "docx") {
    try {
      let count = 0,
        total = 0;
      const out = unzipSync(bytes, {
        filter: (file) => {
          count++;
          total += file.originalSize;
          if (
            count > 2000 ||
            total > 40 * 1024 * 1024 ||
            file.name.includes("vbaProject")
          )
            throw new Error("Invalid document");
          return ["word/document.xml", "[Content_Types].xml"].includes(
            file.name,
          );
        },
      });
      valid = !!out["word/document.xml"] && !!out["[Content_Types].xml"];
    } catch {
      valid = false;
    }
  }
  if (!valid)
    throw new APIError(
      "Nội dung không khớp định dạng tệp hoặc tệp không được hỗ trợ.",
    );
  const id = uid("MAT"),
    item = {
      id,
      name,
      purpose,
      mime_type: MIMES[ext],
      size: bytes.length,
      sha256: sha(bytes),
      file: id + "." + ext,
      created_at: now(),
    };
  await saveFile(c, "materials/" + item.file, bytes, item.mime_type);
  c.db.put("material", item);
  c.db.event("material_uploaded", c.user.id, id, materialPublic(item));
  return materialPublic(item);
}
export async function materialAttachments(c, value) {
  const { refs } = materialRefs(c.db, value);
  const tasks = [];
  for (const [purpose, ids] of Object.entries(refs)) {
    for (const id of ids) {
      const m = c.db.entity("material", id);
      tasks.push({ purpose, m, path: "materials/" + m.file });
    }
  }
  if (!tasks.length) return [];
  const paths = [...new Set(tasks.map((t) => t.path))];
  const rows = await c.db.query(
    "SELECT * FROM pc_files WHERE path IN (" + paths.map(() => "?").join(",") + ")",
    paths,
  );
  const byPath = new Map(rows.map((r) => [r.path, r]));
  const fetchImpl = externalFetch(c);
  return Promise.all(
    tasks.map(async ({ purpose, m, path }) => {
      const row = byPath.get(path);
      if (!row) throw new APIError("Không tìm thấy tệp đã lưu.", 404);
      const res = await downloadDrive(c.env, row.drive_id, fetchImpl);
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (sha(bytes) !== m.sha256)
        throw new APIError("Tài liệu đã bị thay đổi: " + m.name);
      return {
        mime_type: m.mime_type,
        base64: b64(bytes),
        label:
          {
            question: "Đề bài",
            guide: "Hướng dẫn chấm",
            lesson: "Nội dung bài học",
          }[purpose] +
          ": " +
          m.name,
      };
    }),
  );
}
export async function submissionImages(c, s) {
  const names = imageNames(s);
  if (!names.length) return [];
  const paths = names.map((name) => "submissions/" + name);
  const rows = await c.db.query(
    "SELECT * FROM pc_files WHERE path IN (" + paths.map(() => "?").join(",") + ")",
    paths,
  );
  const byPath = new Map(rows.map((r) => [r.path, r]));
  const fetchImpl = externalFetch(c);
  return Promise.all(
    paths.map(async (path) => {
      const row = byPath.get(path);
      if (!row) throw new APIError("Không tìm thấy tệp đã lưu.", 404);
      const res = await downloadDrive(c.env, row.drive_id, fetchImpl);
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { mime_type: row.mime, base64: b64(bytes) };
    }),
  );
}
export async function getFileRoute(c, path) {
  let m = path.match(
    /^\/api\/submissions\/([A-Za-z0-9_-]+)\/(image|images\/([0-9]+))$/,
  );
  if (m) {
    const s = c.submission(m[1]),
      names = imageNames(s),
      index = m[3] ? Number(m[3]) - 1 : 0;
    if (index < 0 || index >= names.length)
      throw new APIError("Không tìm thấy trang ảnh.", 404);
    return streamFile(c, "submissions/" + names[index]);
  }
  m = path.match(/^\/api\/materials\/([A-Za-z0-9_-]+)$/);
  if (m) {
    const item = c.db.entity("material", m[1]);
    let allowed = c.user.role === "teacher";
    if (item && c.user.role === "student" && item.purpose === "question") {
      const s = c.db.entity("student", c.user.id),
        candidates = [
          ...c.db.entities("assignment").filter((a) => visible(a, s)),
          ...c.db
            .entities("submission")
            .filter((x) => x.student_id === s.id)
            .map((x) => x.assignment_snapshot),
        ];
      allowed = candidates.some((a) =>
        a.question_files?.some((f) => f.id === item.id) ||
        a.questions?.some((q) => q.images?.some((img) => img.id === item.id)),
      );
    }
    if (!item || !allowed)
      throw new APIError("Không tìm thấy tài liệu được phép truy cập.", 404);
    return {
      ...(await streamFile(c, "materials/" + item.file)),
      filename: item.name,
    };
  }
  return null;
}
