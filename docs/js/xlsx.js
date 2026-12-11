// Small .xlsx reader: reads saved cell values only, entirely in the browser.
async function unzip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is not an .xlsx file.");
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const skip = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    entries.set(name, { method, data: bytes.subarray(start, start + size) });
    at += 46 + nameLength + skip;
  }
  return async (name) => {
    const entry = entries.get(name);
    if (!entry) return null;
    let data = entry.data;
    if (entry.method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      data = new Uint8Array(await new Response(stream).arrayBuffer());
    }
    return new TextDecoder().decode(data);
  };
}

const parse = (text) => new DOMParser().parseFromString(text, "application/xml");
const tags = (node, name) => Array.from(node.getElementsByTagNameNS("*", name));

// Returns { sheetName: Map(rowNumber -> { A: value, B: value, ... }) }
export async function readWorkbook(buffer) {
  const file = await unzip(buffer);
  const workbook = parse(await file("xl/workbook.xml"));
  const relations = parse(await file("xl/_rels/workbook.xml.rels"));
  const targets = new Map(tags(relations, "Relationship").map((r) => [r.getAttribute("Id"), r.getAttribute("Target")]));
  const sharedXml = await file("xl/sharedStrings.xml");
  const shared = sharedXml ? tags(parse(sharedXml), "si").map((si) => tags(si, "t").map((t) => t.textContent).join("")) : [];
  const sheets = {};
  for (const sheet of tags(workbook, "sheet")) {
    const id = sheet.getAttribute("r:id") || sheet.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    const target = targets.get(id).replace(/^\//, "");
    const xml = await file(target.startsWith("xl/") ? target : `xl/${target}`);
    const rows = new Map();
    for (const cell of tags(parse(xml), "c")) {
      const [, column, row] = cell.getAttribute("r").match(/^([A-Z]+)(\d+)$/);
      const type = cell.getAttribute("t");
      const v = tags(cell, "v")[0]?.textContent;
      let value;
      if (type === "inlineStr") value = tags(cell, "t").map((t) => t.textContent).join("");
      else if (v === undefined || type === "e") continue;
      else if (type === "s") value = shared[Number(v)];
      else if (type === "str") value = v;
      else if (type === "b") value = v === "1";
      else value = Number(v);
      if (value === "") continue;
      if (!rows.has(Number(row))) rows.set(Number(row), {});
      rows.get(Number(row))[column] = value;
    }
    sheets[sheet.getAttribute("name")] = rows;
  }
  return sheets;
}
