import { unzipSync, strFromU8 } from "../../vendor/fflate.js";
export function readRosterOnClient(base64) {
  try {
    if (typeof base64 !== "string" || base64.length > 4 * 1024 * 1024)
      throw Error("Tệp Excel tối đa 3 MB.");
    let count = 0,
      size = 0;
    const files = unzipSync(
      Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
      {
        filter: (f) => {
          if (++count > 200 || (size += f.originalSize) > 20 * 1024 * 1024)
            throw Error("Tệp Excel vượt giới hạn giải nén.");
          return /\.xml(?:\.rels)?$/.test(f.name);
        },
      },
    );
    const xml = (name) => {
        if (!files[name]) throw Error("Thiếu trang tính.");
        const text = strFromU8(files[name]);
        if (/<!DOCTYPE|<!ENTITY/i.test(text))
          throw Error("Tệp chứa XML không được hỗ trợ.");
        const doc = new DOMParser().parseFromString(text, "application/xml");
        if (doc.getElementsByTagName("parsererror").length)
          throw Error("Tệp XML không hợp lệ.");
        return doc;
      },
      tags = (node, name) => [...node.getElementsByTagNameNS("*", name)];
    const sheet = tags(xml("xl/workbook.xml"), "sheet")[0],
      id = sheet?.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id",
      ),
      rel = tags(xml("xl/_rels/workbook.xml.rels"), "Relationship").find(
        (r) => r.getAttribute("Id") === id,
      );
    if (!rel || rel.getAttribute("TargetMode") === "External")
      throw Error("Không đọc trang tính ngoài tệp.");
    let path = rel.getAttribute("Target");
    path = path.startsWith("/") ? path.slice(1) : "xl/" + path;
    const parts = [];
    for (const p of path.split("/")) {
      if (p === "..") parts.pop();
      else if (p !== ".") parts.push(p);
    }
    path = parts.join("/");
    if (!path.startsWith("xl/"))
      throw Error("Đường dẫn trang tính không hợp lệ.");
    const strings = files["xl/sharedStrings.xml"]
        ? tags(xml("xl/sharedStrings.xml"), "si").map((s) =>
            tags(s, "t")
              .map((t) => t.textContent)
              .join(""),
          )
        : [],
      rows = [];
    for (const row of tags(xml(path), "row")) {
      const values = {};
      for (const cell of tags(row, "c")) {
        const ref = cell.getAttribute("r") || "",
          col = ref.replace(/[0-9]/g, "");
        if (!["A", "B", "C", "D"].includes(col)) continue;
        if (tags(cell, "f").length)
          throw Error("Ô " + ref + ": dùng văn bản, không dùng công thức.");
        const kind = cell.getAttribute("t") || "n";
        let value =
          kind === "inlineStr"
            ? tags(cell, "t")
                .map((t) => t.textContent)
                .join("")
            : tags(cell, "v")[0]?.textContent || "";
        if (kind === "s") value = strings[Number(value)];
        if (value === undefined) throw Error("Ô " + ref + " không đọc được.");
        if (col === "A" && value && kind === "n")
          throw Error(
            "Ô " + ref + ": mã HS cần định dạng Văn bản để giữ số 0 ở đầu.",
          );
        values[col] = value.trim();
      }
      if (Object.values(values).some(Boolean))
        rows.push(["A", "B", "C", "D"].map((k) => values[k] || ""));
      if (rows.length > 2001) throw Error("Tối đa 2000 học sinh mỗi lần nhập.");
    }
    if (
      JSON.stringify(rows.shift()) !==
      JSON.stringify(["MaHS", "HoTen", "Lop", "NhomHoTro"])
    )
      throw Error("Dòng đầu cần các cột MaHS, HoTen, Lop, NhomHoTro theo mẫu.");
    return rows.map((r) =>
      Object.fromEntries(
        ["student_code", "alias", "class_name", "support_group"].map((k, i) => [
          k,
          r[i],
        ]),
      ),
    );
  } catch (e) {
    throw Error(e.message || "Không đọc được tệp Excel. Hãy dùng mẫu .xlsx.");
  }
}
