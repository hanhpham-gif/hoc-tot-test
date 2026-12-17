import { zipSync, unzipSync, strToU8, strFromU8 } from "fflate";
import { XMLParser } from "fast-xml-parser";
import { APIError } from "./core.js";
const HEADERS = ["MaHS", "HoTen", "Lop", "NhomHoTro"],
  ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export function readRoster(bytes) {
  try {
    if (bytes.length > 3 * 1024 * 1024)
      throw new APIError("Tệp Excel tối đa 3 MB.");
    let count = 0,
      size = 0;
    const files = unzipSync(bytes, {
      filter: (f) => {
        if (++count > 200 || (size += f.originalSize) > 20 * 1024 * 1024)
          throw new APIError("Tệp Excel vượt giới hạn giải nén.");
        return /\.xml(?:\.rels)?$/.test(f.name);
      },
    });
    const parser = new XMLParser({
      ignoreAttributes: false,
      removeNSPrefix: true,
      parseTagValue: false,
      processEntities: false,
    });
    const xml = (name) => {
      if (!files[name]) throw Error();
      const s = strFromU8(files[name]);
      if (/<!DOCTYPE|<!ENTITY/i.test(s)) throw Error();
      return parser.parse(s);
    };
    const sheet = list(xml("xl/workbook.xml").workbook.sheets.sheet)[0],
      relation = list(
        xml("xl/_rels/workbook.xml.rels").Relationships.Relationship,
      ).find((r) => r["@_Id"] === sheet["@_id"]);
    if (!relation || relation["@_TargetMode"] === "External") throw Error();
    let target = relation["@_Target"];
    if (target.startsWith("/")) target = target.slice(1);
    else target = "xl/" + target;
    const parts = [];
    for (const p of target.split("/")) {
      if (p === "..") parts.pop();
      else if (p !== ".") parts.push(p);
    }
    target = parts.join("/");
    if (!target.startsWith("xl/")) throw Error();
    const unesc = (s) =>
      String(s).replace(
        /&(?:amp|lt|gt|quot|apos);/g,
        (s) =>
          ({
            "&amp;": "&",
            "&lt;": "<",
            "&gt;": ">",
            "&quot;": '"',
            "&apos;": "'",
          })[s],
      );
    const rich = (v) =>
      typeof v === "string"
        ? v
        : v && typeof v === "object"
          ? v.t !== undefined
            ? rich(v.t)
            : v["#text"] !== undefined
              ? v["#text"]
              : list(v.r).map(rich).join("")
          : "";
    const shared = files["xl/sharedStrings.xml"]
      ? list(xml("xl/sharedStrings.xml").sst.si).map(rich)
      : [];
    const rows = [];
    for (const row of list(xml(target).worksheet.sheetData.row)) {
      const values = {};
      for (const cell of list(row.c)) {
        const ref = cell["@_r"] || "",
          col = ref.replace(/[0-9]/g, "");
        if (!["A", "B", "C", "D"].includes(col)) continue;
        if ("f" in cell)
          throw new APIError(
            "Ô " + ref + ": dùng văn bản, không dùng công thức.",
          );
        const type = cell["@_t"] || "n";
        let v = type === "inlineStr" ? rich(cell.is) : (cell.v ?? "");
        if (type === "s") {
          v = shared[Number(v)];
          if (v === undefined) throw Error();
        }
        if (col === "A" && v !== "" && type === "n")
          throw new APIError(
            "Ô " + ref + ": mã HS cần định dạng Văn bản để giữ số 0 ở đầu.",
          );
        values[col] = unesc(v).trim();
      }
      if (Object.values(values).some(Boolean))
        rows.push(["A", "B", "C", "D"].map((k) => values[k] || ""));
      if (rows.length > 2001)
        throw new APIError("Tối đa 2000 học sinh mỗi lần nhập.");
    }
    if (JSON.stringify(rows.shift()) !== JSON.stringify(HEADERS))
      throw new APIError(
        "Dòng đầu cần các cột MaHS, HoTen, Lop, NhomHoTro theo mẫu.",
      );
    return rows.map((r) =>
      Object.fromEntries(
        ["student_code", "alias", "class_name", "support_group"].map((k, i) => [
          k,
          r[i],
        ]),
      ),
    );
  } catch (e) {
    if (e instanceof APIError) throw e;
    throw new APIError(
      "Không đọc được tệp .xlsx. Hãy dùng mẫu và lưu ở định dạng Excel .xlsx.",
    );
  }
}
export function writeRoster(rows) {
  const rowXML = [HEADERS, ...rows]
    .map(
      (r, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        r
          .map(
            (v, j) =>
              '<c r="' +
              String.fromCharCode(65 + j) +
              (i + 1) +
              '" t="inlineStr"><is><t xml:space="preserve">' +
              esc(v) +
              "</t></is></c>",
          )
          .join("") +
        "</row>",
    )
    .join("");
  const files = {
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    "_rels/.rels":
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    "xl/workbook.xml":
      '<workbook xmlns="' +
      ns +
      '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="HocSinh" sheetId="1" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels":
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml":
      '<worksheet xmlns="' +
      ns +
      '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="20" customWidth="1"/><col min="2" max="2" width="32" customWidth="1"/><col min="3" max="4" width="22" customWidth="1"/></cols><sheetData>' +
      rowXML +
      '</sheetData><autoFilter ref="A1:D' +
      (rows.length + 1) +
      '"/></worksheet>',
  };
  return zipSync(
    Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])),
    { level: 0 },
  );
}
