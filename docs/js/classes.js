// Reads the sector list you keep in the repository (docs/classification.csv or docs/classification.xlsx).
import { rowsFromFile } from "./csv.js";

const norm = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const COLUMNS = {
  symbol: ["symbol", "nsesymbol", "ticker", "code", "scrip"],
  name: ["company", "companyname", "name", "stock"],
  macro: ["macro", "macrosector", "macroeconomicsector", "macroeconomic"],
  sector: ["sector"],
  industry: ["industry"],
  basic: ["basicindustry", "basic"],
  marketCap: ["marketcap", "mcap", "marketcapitalisation", "marketcapitalization", "marketcapcr"],
};

// rows: array of arrays with the headings in the first row that has a symbol column.
export function parseClassification(rows) {
  const headRow = rows.findIndex((r) => r.some((c) => COLUMNS.symbol.includes(norm(c))));
  if (headRow < 0) throw new Error("The classification file needs a heading row with a Symbol column.");
  const heads = rows[headRow].map(norm);
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([key, names]) => [key, heads.findIndex((h) => names.includes(h))]));
  const stocks = {};
  for (const row of rows.slice(headRow + 1)) {
    const symbol = String(row[at.symbol] ?? "").trim().toUpperCase();
    if (!symbol) continue;
    const pick = (key) => (at[key] >= 0 ? String(row[at[key]] ?? "").trim() : "") || "Unclassified";
    stocks[symbol] = { macro: pick("macro"), sector: pick("sector"), industry: pick("industry"), basic: pick("basic"), name: at.name >= 0 ? String(row[at.name] ?? "").trim() : "" };
    const cap = at.marketCap >= 0 ? Number(String(row[at.marketCap]).replace(/,/g, "")) : NaN;
    if (Number.isFinite(cap)) stocks[symbol].marketCap = cap;
  }
  return stocks;
}

// Tries the .csv first and then the .xlsx. Returns { stocks, file } or null when neither exists.
export async function loadClassification() {
  for (const name of ["classification.csv", "classification.xlsx"]) {
    let response;
    try { response = await fetch(name, { cache: "no-store" }); } catch { continue; }
    if (!response.ok) continue;
    const stocks = parseClassification(await rowsFromFile(new File([await response.blob()], name)));
    if (Object.keys(stocks).length) return { stocks, file: name };
  }
  return null;
}
