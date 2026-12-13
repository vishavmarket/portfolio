// Reads a transaction file (CSV or Excel) into rows, then checks them against the funds on the site.
import { readWorkbook } from "./xlsx.js";
import { TXN_TYPES, round } from "./calc.js";
import { sheetDate } from "./importer.js";

export function parseCSV(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const source = text.replace(/^﻿/, "");
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === "\t" || c === ";") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && source[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  row.push(cell);
  rows.push(row);
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

export async function rowsFromFile(file) {
  if (/\.xlsx$/i.test(file.name)) {
    const book = await readWorkbook(await file.arrayBuffer());
    const sheet = book[Object.keys(book)[0]];
    return Array.from(sheet.entries()).sort((a, b) => a[0] - b[0]).map(([, cells]) => {
      const letters = Object.keys(cells).sort((a, b) => a.length - b.length || a.localeCompare(b));
      const last = letters.length ? letters.at(-1).charCodeAt(0) - 64 : 0;
      return Array.from({ length: last }, (_, i) => cells[String.fromCharCode(65 + i)] ?? "");
    });
  }
  return parseCSV(await file.text());
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export function toISODate(value) {
  if (typeof value === "number") return sheetDate(value);
  const t = String(value).trim();
  let m;
  const pad = (n) => String(n).padStart(2, "0");
  if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  if ((m = t.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})$/))) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  if ((m = t.match(/^(\d{1,2})[-/. ]([A-Za-z]{3})[A-Za-z]*[-/. ,]*(\d{4})$/)) && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`;
  return "";
}

const toNumber = (value) => {
  if (typeof value === "number") return Math.abs(value);
  const t = String(value).replace(/[₹,\s]/g, "").replace(/^\((.*)\)$/, "$1");
  return t === "" || Number.isNaN(Number(t)) ? null : Math.abs(Number(t));
};

export function toType(value) {
  const t = String(value).toLowerCase();
  if (/switch/.test(t)) return /out/.test(t) ? "Switch out" : "Switch in";
  if (/redeem|redemption|sell|sold|withdraw/.test(t)) return "Redemption";
  if (/sip|systematic/.test(t)) return "SIP";
  return "Purchase";
}

const squash = (s) => String(s).toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");

// Returns { good: [{ fundId, txn }], bad: [{ line, why }], skipped: number }.
export function matchTransactions(rows, funds) {
  const head = rows[0].map((h) => String(h).trim().toLowerCase());
  const at = (word) => head.findIndex((h) => h.includes(word));
  const col = { date: at("date"), fund: at("fund"), type: at("type"), amount: at("amount"), units: at("units"), nav: at("nav") };
  const missing = ["date", "fund", "amount", "units"].filter((k) => col[k] < 0);
  if (missing.length) throw new Error(`The first row must name these columns: ${missing.join(", ")}. Download the template to see the layout.`);
  const names = funds.map((f) => ({ fund: f, full: squash(`${f.house} ${f.name}`), short: squash(f.name) }));
  const existing = new Set(funds.flatMap((f) => (f.txns || []).map((t) => `${f.id}|${t.date}|${t.type}|${round(t.amount)}|${round(t.units, 3)}`)));
  const good = [];
  const bad = [];
  let skipped = 0;
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const fundText = String(r[col.fund] ?? "").trim();
    if (!fundText || String(r[col.date] ?? "").trim() === "") { skipped++; return; } // empty template lines
    const key = squash(fundText);
    let hits = names.filter((n) => n.full === key || n.short === key);
    if (!hits.length) hits = names.filter((n) => key.includes(n.short) || n.full.includes(key));
    if (hits.length !== 1) return bad.push({ line, why: hits.length ? `"${fundText}" matches several funds` : `no fund called "${fundText}"` });
    const date = toISODate(r[col.date]);
    if (!date) return bad.push({ line, why: `cannot read the date "${r[col.date]}"` });
    const type = col.type >= 0 && String(r[col.type]).trim() ? toType(r[col.type]) : "Purchase";
    const amount = toNumber(r[col.amount]);
    const units = toNumber(r[col.units]);
    if (!amount || !units) return bad.push({ line, why: "amount and units must both be filled" });
    const fund = hits[0].fund;
    const id = `${fund.id}|${date}|${type}|${round(amount)}|${round(units, 3)}`;
    if (existing.has(id)) { skipped++; return; }
    existing.add(id);
    good.push({ fundId: fund.id, txn: { date, type: TXN_TYPES.includes(type) ? type : "Purchase", amount: round(amount), units: round(units, 4), nav: round(amount / units, 4) } });
  });
  return { good, bad, skipped };
}

export function templateCSV(funds) {
  const quote = (v) => `"${String(v).replace(/"/g, '""')}"`;
  return ["Date,Fund,Type,Amount,Units", ...funds.map((f) => `,${quote(`${f.house} ${f.name}`)},SIP,,`)].join("\r\n");
}
