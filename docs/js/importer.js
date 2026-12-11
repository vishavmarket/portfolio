// Turns the Google Sheets export into the website's ledger.
import { round, newId, taxClassFor, today } from "./calc.js";

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v) => (v === undefined || v === null ? "" : String(v).trim());
export const sheetDate = (v) =>
  num(v) === null ? "" : new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000).toISOString().slice(0, 10);
const symbolOf = (v) => text(v).replace(/^(NSE|BOM):/i, "").toUpperCase();

function need(sheets, name) {
  if (!sheets[name]) throw new Error(`The file has no tab called "${name}".`);
  return Array.from(sheets[name].entries()).sort((a, b) => a[0] - b[0]);
}

export function buildLedger(sheets) {
  const lots = [];
  const quotes = {};
  for (const [row, c] of need(sheets, "Stock Portfolio")) {
    if (row < 4 || !c.B || !num(c.L)) continue;
    const symbol = symbolOf(c.B);
    lots.push({
      id: newId(), symbol, name: text(c.C), qty: c.L, price: Math.abs(num(c.D) ?? 0),
      buyDate: sheetDate(c.Q), broker: text(c.S), remarks: text(c.T), tracked: false, strategy: "", stopLoss: null,
    });
    if (num(c.E) !== null) {
      quotes[symbol] = { price: c.E, prevClose: round(c.E - (num(c.F) ?? 0)), high52: num(c.P), source: "sheet" };
    }
  }

  // "Portfolio" repeats some consolidated lots with strategy and stop loss: tag them, never add them again.
  const unmatched = [];
  const dateDiffers = [];
  for (const [row, c] of need(sheets, "Portfolio")) {
    if (row < 4 || !c.B || !num(c.N)) continue;
    const symbol = symbolOf(c.B);
    const date = sheetDate(c.R);
    const price = Math.abs(num(c.D) ?? 0);
    const free = lots.filter((l) => !l.tracked && l.symbol === symbol && l.qty === c.N);
    let lot = free.find((l) => l.buyDate === date);
    if (!lot) {
      lot = free.find((l) => Math.abs(l.price - price) < 0.01);
      if (lot) dateDiffers.push({ symbol, qty: c.N, consolidated: lot.buyDate, portfolio: date });
    }
    if (!lot) {
      unmatched.push({ symbol, qty: c.N, date, price });
      continue;
    }
    Object.assign(lot, { tracked: true, strategy: text(c.T), stopLoss: num(c.M) });
  }

  const sales = [];
  for (const [row, c] of need(sheets, "Sold")) {
    if (row < 4 || !c.B || !num(c.G) || !num(c.P)) continue;
    const excluded = num(c.H) === null;
    sales.push({
      id: newId(), symbol: "", name: text(c.B), qty: c.G,
      buyPrice: Math.abs(num(c.D) ?? num(c.C) ?? 0), sellPrice: num(c.E) ?? num(c.F) ?? 0,
      buyDate: sheetDate(c.O), sellDate: sheetDate(c.P), broker: text(c.Q), strategy: text(c.R),
      excluded, note: excluded ? "Corporate action: not counted in profit or tax" : "",
      taxClass: taxClassFor(""),
    });
  }

  const funds = new Map();
  for (const [row, c] of need(sheets, "MF Plan")) {
    if (row < 3 || !c.A || !c.B) continue;
    const key = `${text(c.A)}|${text(c.B)}`;
    if (!funds.has(key)) {
      funds.set(key, {
        id: newId(), house: text(c.A), name: text(c.B), category: text(c.C), platform: "", comments: "",
        invested: 0, value: 0, sheetXirr: null, sips: [], schemeCode: null, schemeName: "", units: null,
      });
    }
    const fund = funds.get(key);
    fund.invested += num(c.K) ?? 0;
    fund.value += num(c.L) ?? 0;
    if (num(c.M) !== null) fund.sheetXirr = c.M;
    if (num(c.G)) fund.sips.push({ day: num(c.D), amount: c.G });
    if (c.N) fund.platform = text(c.N);
    if (c.O) fund.comments = text(c.O);
  }

  const top = sheets["Stock Portfolio"].get(1) || {};
  return {
    sheetTotals: { invested: num(top.H), value: num(top.I) },
    version: 1, importedOn: today(), lots, sales, funds: Array.from(funds.values()),
    seedQuotes: quotes, importNotes: { unmatched, dateDiffers }, settings: { slabRate: 30 },
  };
}
