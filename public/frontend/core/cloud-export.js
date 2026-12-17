import { portalURL } from "./portal.js";
import { zipSync, strToU8 } from "../../vendor/fflate.js";
let sqlPromise;
async function sqlRuntime() {
  if (!sqlPromise)
    sqlPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = new URL("../../vendor/sql-wasm.js", import.meta.url).href;
      script.onload = () =>
        window
          .initSqlJs({
            locateFile: () =>
              new URL("../../vendor/sql-wasm.wasm", import.meta.url).href,
          })
          .then(resolve, reject);
      script.onerror = () =>
        reject(Error("Không tải được bộ tạo bản sao dữ liệu."));
      document.head.append(script);
    });
  return sqlPromise;
}
async function get(path, json = true) {
  const r = await fetch(portalURL(path), {
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!r.ok) {
    let value;
    try {
      value = await r.json();
    } catch {}
    throw Error(value?.error || "Không tải đủ dữ liệu sao lưu. Hãy thử lại.");
  }
  return json ? r.json() : new Uint8Array(await r.arrayBuffer());
}
export async function buildCloudArchive(manifest) {
  if (manifest.format !== "hoc-tot-pc-export-v1")
    throw Error("Bản sao trả về không đúng định dạng.");
  const SQL = await sqlRuntime(),
    db = new SQL.Database(),
    entries = {},
    prefix = manifest.portable ? "HocTot-3.9.5.1/" : "";
  try {
    db.run(
      "CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE entities(kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(kind,id)); CREATE TABLE events(id TEXT PRIMARY KEY,kind TEXT NOT NULL,actor TEXT NOT NULL,subject TEXT NOT NULL,data TEXT NOT NULL,created_at TEXT NOT NULL); CREATE INDEX idx_events_subject ON events(subject,kind);",
    );
    for (let i = 0; i < manifest.credentials.length; i += 20) {
      const result = await get(
        "/api/export/credentials?ids=" +
          manifest.credentials.slice(i, i + 20).join(","),
      );
      for (const [id, credential] of Object.entries(result.credentials)) {
        const s = manifest.entities.find(
          (e) => e.kind === "student" && e.value.id === id,
        );
        s.value.password_hash = credential.hash;
        s.value.password_salt = credential.salt;
      }
    }
    db.run("BEGIN");
    for (const [k, v] of Object.entries(manifest.settings))
      db.run("INSERT INTO settings VALUES(?,?)", [k, JSON.stringify(v)]);
    for (const { kind, value: v } of manifest.entities)
      db.run("INSERT INTO entities VALUES(?,?,?,?)", [
        kind,
        v.id,
        JSON.stringify(v),
        v.created_at || manifest.created_at,
      ]);
    for (const e of manifest.events)
      db.run("INSERT INTO events VALUES(?,?,?,?,?,?)", [
        e.id,
        e.type,
        e.actor,
        e.subject,
        JSON.stringify(e),
        e.created_at,
      ]);
    db.run("COMMIT");
    entries[prefix + "hoc_tot.sqlite3"] = db.export();
  } finally {
    db.close();
  }
  for (const [name, value] of Object.entries(manifest.prompts))
    entries[prefix + name] = strToU8(value);
  for (const f of manifest.files) {
    if (!/^(submissions|materials)\/[A-Za-z0-9_.-]+$/.test(f.path))
      throw Error("Bản sao chứa đường dẫn tệp không hợp lệ.");
    entries[prefix + f.path] = await get(
      "/api/export/file?path=" + encodeURIComponent(f.path),
      false,
    );
    if (entries[prefix + f.path].length !== f.size)
      throw Error("Tệp tải về chưa đầy đủ: " + f.path);
  }
  if (manifest.portable) {
    const source = await get("/api/portable-source");
    for (const [name, base64] of Object.entries(source))
      entries[prefix + name] = Uint8Array.from(atob(base64), (c) =>
        c.charCodeAt(0),
      );
    if (manifest.local_config)
      entries[prefix + "local_config.json"] = strToU8(
        JSON.stringify(manifest.local_config, null, 2),
      );
  }
  const info =
    "Bản sao Học Tốt từ Cloudflare · " +
    manifest.created_at +
    "\nDữ liệu gồm danh sách, bài làm, điểm, ảnh, tài liệu và prompt.\n" +
    (manifest.settings.teacher_password
      ? "Dùng mật khẩu giáo viên và học sinh hiện có."
      : "Lần đầu mở trên PC, đặt mật khẩu giáo viên mới; mật khẩu học sinh được giữ nguyên.") +
    "\n" +
    (manifest.local_config
      ? "Có kèm khóa Gemini theo lựa chọn của giáo viên."
      : "Không kèm khóa Gemini; nhập lại trong Cài đặt khi cần.") +
    "\nGiải nén vào thư mục mới. Với bản chuyển máy, cần Python 3.10+ và chạy START.cmd. Mỗi bản chạy độc lập.\n";
  entries[prefix + "BACKUP_INFO.txt"] = strToU8(info);
  if (manifest.portable) entries[prefix + "CHUYEN_MAY.txt"] = strToU8(info);
  return new Blob([zipSync(entries, { level: 1 })], {
    type: "application/zip",
  });
}
