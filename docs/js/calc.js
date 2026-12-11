// All money arithmetic lives here, with no page code, so it can be tested on its own.
export const round = (v, places = 2) => Math.round((v + Number.EPSILON) * 10 ** places) / 10 ** places;
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
export const today = () => new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10); // India date
const sum = (list, f) => list.reduce((total, item) => total + f(item), 0);

// ETFs that are not taxed as equity.
const NOT_EQUITY = new Set(["MON100", "MAFANG", "HNGSNGBEES", "MASPTOP50", "GOLDBEES", "GOLDIETF", "SILVERBEES", "SILVERIETF", "LIQUIDBEES"]);
export const taxClassFor = (symbol) => (NOT_EQUITY.has(symbol) ? "other" : "equity");

// Long term means held for more than 12 months.
export function isLongTerm(buyDate, sellDate) {
  const [y, m, d] = buyDate.split("-").map(Number);
  const anniversary = new Date(Date.UTC(y + 1, m - 1, d)).toISOString().slice(0, 10);
  return sellDate > anniversary;
}

export const financialYear = (date) => {
  const year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < 4 ? 1 : 0);
  return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
};

export function xirr(flows) {
  if (!flows.some((f) => f.amount < 0) || !flows.some((f) => f.amount > 0)) return null;
  const start = Math.min(...flows.map((f) => Date.parse(f.date)));
  const items = flows.map((f) => [f.amount, (Date.parse(f.date) - start) / (365 * 86400000)]);
  if (Math.max(...items.map((i) => i[1])) < 30 / 365) return null; // too short to annualise
  const value = (rate) => items.reduce((t, [a, years]) => t + a / (1 + rate) ** years, 0);
  let low = -0.9999;
  let high = 100;
  if (value(low) * value(high) > 0) return null;
  for (let i = 0; i < 200; i++) {
    const middle = (low + high) / 2;
    if (value(low) * value(middle) <= 0) high = middle;
    else low = middle;
  }
  return (low + high) / 2;
}

// Totals for any set of lots against the latest quotes.
export function summarise(lots, quotes, asOf = today()) {
  const out = { invested: 0, value: 0, day: 0, qty: 0, missing: 0 };
  const flows = [];
  for (const lot of lots) {
    const quote = quotes[lot.symbol];
    const cost = lot.qty * lot.price;
    const worth = quote ? lot.qty * quote.price : cost;
    out.invested += cost;
    out.value += worth;
    out.qty += lot.qty;
    if (!quote) out.missing++;
    else if (quote.prevClose) out.day += lot.qty * (quote.price - quote.prevClose);
    flows.push({ date: lot.buyDate, amount: -cost }, { date: asOf, amount: worth });
  }
  out.gain = out.value - out.invested;
  out.returnPct = out.invested ? out.gain / out.invested : null;
  out.xirr = xirr(flows);
  return out;
}

export function groupBy(list, key) {
  const groups = new Map();
  for (const item of list) {
    const name = key(item);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(item);
  }
  return groups;
}

export const salePnl = (sale) => (sale.excluded ? 0 : (sale.sellPrice - sale.buyPrice) * sale.qty);

// Sell oldest lots first within one broker (demat account).
export function sellShares(ledger, { symbol, broker, qty, price, date, charges = 0, reason = "" }) {
  const lots = ledger.lots
    .filter((l) => l.symbol === symbol && l.broker === broker && l.buyDate <= date)
    .sort((a, b) => a.buyDate.localeCompare(b.buyDate));
  const held = sum(lots, (l) => l.qty);
  if (!(qty > 0) || qty > held + 1e-9) throw new Error(`Only ${round(held, 4)} shares of ${symbol} held at ${broker || "this broker"} on that date.`);
  const net = price - charges / qty;
  let left = qty;
  const created = [];
  for (const lot of lots) {
    if (left <= 1e-9) break;
    const take = Math.min(left, lot.qty);
    created.push({
      id: newId(), symbol, name: lot.name || symbol, qty: take, buyPrice: lot.price, sellPrice: net,
      buyDate: lot.buyDate, sellDate: date, broker, strategy: reason || lot.strategy, excluded: false, note: "",
      taxClass: taxClassFor(symbol),
    });
    lot.qty = round(lot.qty - take, 4);
    left = round(left - take, 4);
  }
  ledger.lots = ledger.lots.filter((l) => l.qty > 1e-9);
  ledger.sales.push(...created);
  return created;
}

// A split keeps cost and purchase date; "5 for 1" means newShares=5, oldShares=1.
export function splitShares(ledger, symbol, newShares, oldShares) {
  if (!(newShares > 0 && oldShares > 0)) throw new Error("Enter both numbers of the split ratio.");
  const factor = newShares / oldShares;
  for (const lot of ledger.lots.filter((l) => l.symbol === symbol)) {
    lot.qty = round(lot.qty * factor, 4);
    lot.price = round(lot.price / factor, 4);
    if (lot.stopLoss) lot.stopLoss = round(lot.stopLoss / factor);
  }
}

// Bonus shares are new lots with nil cost, dated on allotment (the Indian tax treatment).
export function bonusShares(ledger, symbol, bonus, perHeld, date) {
  if (!(bonus > 0 && perHeld > 0) || !date) throw new Error("Enter the bonus ratio and the allotment date.");
  const eligible = ledger.lots.filter((l) => l.symbol === symbol && l.buyDate < date);
  for (const [broker, lots] of groupBy(eligible, (l) => l.broker)) {
    const qty = Math.floor((sum(lots, (l) => l.qty) * bonus) / perHeld);
    if (qty > 0) {
      ledger.lots.push({
        id: newId(), symbol, name: lots[0].name, qty, price: 0, buyDate: date, broker,
        remarks: "Bonus shares", tracked: false, strategy: "", stopLoss: null,
      });
    }
  }
}

export const LTCG_EXEMPTION = 125000;

// Estimate for sales from 23 July 2024 onwards. Surcharge and earlier years' losses are ignored.
export function taxByYear(sales, slabRate = 30) {
  const years = groupBy(sales.filter((s) => !s.excluded), (s) => financialYear(s.sellDate));
  return Array.from(years).sort((a, b) => b[0].localeCompare(a[0])).map(([year, list]) => {
    const total = (equity, long) => sum(
      list.filter((s) => (s.taxClass !== "other") === equity && isLongTerm(s.buyDate, s.sellDate) === long), salePnl);
    const net = { st: total(true, false), lt: total(true, true), otherSt: total(false, false), otherLt: total(false, true) };
    // Short-term losses may offset any gain; long-term losses only long-term gains.
    const taxable = { ...net };
    const offset = (from, to) => {
      if (taxable[from] < 0 && taxable[to] > 0) {
        const used = Math.min(-taxable[from], taxable[to]);
        taxable[from] += used;
        taxable[to] -= used;
      }
    };
    offset("lt", "otherLt");
    offset("otherLt", "lt");
    for (const loss of ["st", "otherSt"]) for (const gain of ["otherSt", "st", "lt", "otherLt"]) if (loss !== gain) offset(loss, gain);
    const positive = (v) => Math.max(0, v);
    const exemption = Math.min(LTCG_EXEMPTION, positive(taxable.lt));
    const tax = 1.04 * (
      0.2 * positive(taxable.st) + 0.125 * (positive(taxable.lt) - exemption)
      + (slabRate / 100) * positive(taxable.otherSt) + 0.125 * positive(taxable.otherLt));
    const carry = -sum(Object.values(taxable), (v) => Math.min(0, v));
    return { year, ...net, profit: sum(list, salePnl), exemption, tax, carry };
  });
}

// A fund is valued at units × latest NAV once linked, otherwise at the sheet's value.
export function fundValue(fund, navs) {
  const nav = fund.schemeCode ? navs[fund.schemeCode] : null;
  if (!nav || !fund.units) return { value: fund.value, day: 0, nav: null, date: null };
  return { value: fund.units * nav.nav, day: nav.prevNav ? fund.units * (nav.nav - nav.prevNav) : 0, nav: nav.nav, date: nav.date };
}
