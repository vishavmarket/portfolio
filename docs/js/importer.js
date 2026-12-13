// Turns the Google Sheets export into the website's ledger.
import { round, newId, taxClassFor, today, fundTaxClass } from "./calc.js";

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
  const brokers = new Map(); // the same broker is spelled differently across tabs
  const canon = (name) => {
    const clean = text(name);
    if (!brokers.has(clean.toLowerCase())) brokers.set(clean.toLowerCase(), clean);
    return brokers.get(clean.toLowerCase());
  };
  const lots = [];
  const quotes = {};
  for (const [row, c] of need(sheets, "Stock Portfolio")) {
    if (row < 4 || !c.B || !num(c.L)) continue;
    const symbol = symbolOf(c.B);
    lots.push({
      id: newId(), symbol, name: text(c.C), qty: c.L, price: Math.abs(num(c.D) ?? 0),
      buyDate: sheetDate(c.Q), broker: canon(c.S), remarks: text(c.T), tracked: false, strategy: "", stopLoss: null, target: null, notes: "",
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
      buyDate: sheetDate(c.O), sellDate: sheetDate(c.P), broker: canon(c.Q), strategy: text(c.R),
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
        txns: [], taxClass: fundTaxClass(text(c.C)), sipStart: "", sipRevised: "", threeYr: null, fiveYr: null, plan: null,
      });
    }
    const fund = funds.get(key);
    fund.invested += num(c.K) ?? 0;
    fund.value += num(c.L) ?? 0;
    if (num(c.M) !== null) fund.sheetXirr = c.M;
    if (num(c.G)) fund.sips.push({ day: num(c.D), amount: c.G, start: sheetDate(c.E), revised: sheetDate(c.F) });
    if (num(c.E) !== null && (!fund.sipStart || sheetDate(c.E) < fund.sipStart)) fund.sipStart = sheetDate(c.E);
    if (num(c.F) !== null) fund.sipRevised = sheetDate(c.F);
    if (num(c.H) !== null) fund.threeYr = c.H;
    if (num(c.I) !== null) fund.fiveYr = c.I;
    if (num(c.J) !== null) fund.plan = c.J;
    if (c.N) fund.platform = text(c.N);
    if (c.O) fund.comments = text(c.O);
  }

  const top = sheets["Stock Portfolio"].get(1) || {};
  return {
    sheetTotals: { invested: num(top.H), value: num(top.I) },
    version: 2, importedOn: today(), lots, sales, funds: Array.from(funds.values()),
    seedQuotes: quotes, importNotes: { unmatched, dateDiffers }, settings: { slabRate: 30 }, classOverrides: {}, flows: [],
  };
}

// Brings ledgers saved by an older version up to date without changing any figures.
export function migrate(ledger) {
  ledger.classOverrides ||= {};
  ledger.flows ||= [];
  ledger.settings ||= { slabRate: 30 };
  const spelling = new Map(ledger.lots.map((l) => [l.broker.toLowerCase(), l.broker]));
  for (const sale of ledger.sales) sale.broker = spelling.get(sale.broker.toLowerCase()) ?? sale.broker;
  for (const lot of ledger.lots) { lot.target ??= null; lot.notes ??= ""; }
  for (const fund of ledger.funds) {
    fund.txns ||= [];
    fund.taxClass ||= fundTaxClass(fund.category);
    fund.sipStart ??= "";
    fund.sipRevised ??= "";
    for (const key of ["threeYr", "fiveYr", "plan"]) fund[key] ??= null;
  }
  return ledger;
}

// Reads fund details (categories, SIP dates, returns) from a new sheet and keeps everything the person entered on the site.
export function mergeFundInfo(ledger, fresh) {
  const key = (f) => `${f.house}|${f.name}`.toLowerCase();
  const known = new Map(ledger.funds.map((f) => [key(f), f]));
  let updated = 0;
  let added = 0;
  for (const f of fresh.funds) {
    const mine = known.get(key(f));
    if (!mine) { ledger.funds.push(f); added++; continue; }
    for (const field of ["category", "platform", "comments", "sips", "sipStart", "sipRevised", "threeYr", "fiveYr", "plan", "sheetXirr"]) mine[field] = f[field];
    if (!mine.txns.length && !mine.units) { mine.invested = f.invested; mine.value = f.value; }
    updated++;
  }
  ledger.version = 2;
  return { updated, added };
}
