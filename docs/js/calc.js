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

// Today's move of one lot. A lot bought on the market day itself is measured from its buy price.
export function dayChange(lot, quote) {
  if (!quote) return 0;
  const reference = quote.date && lot.buyDate >= quote.date ? lot.price : quote.prevClose;
  return reference ? lot.qty * (quote.price - reference) : 0;
}

export function lotFlows(lots, quotes, asOf = today()) {
  const flows = [];
  for (const lot of lots) {
    const quote = quotes[lot.symbol];
    flows.push({ date: lot.buyDate, amount: -lot.qty * lot.price }, { date: asOf, amount: lot.qty * (quote ? quote.price : lot.price) });
  }
  return flows;
}

// Totals for any set of lots against the latest quotes.
export function summarise(lots, quotes, asOf = today()) {
  const out = { invested: 0, value: 0, day: 0, qty: 0, missing: 0 };
  for (const lot of lots) {
    const quote = quotes[lot.symbol];
    out.invested += lot.qty * lot.price;
    out.value += quote ? lot.qty * quote.price : lot.qty * lot.price;
    out.qty += lot.qty;
    if (!quote) out.missing++;
    else out.day += dayChange(lot, quote);
  }
  out.gain = out.value - out.invested;
  out.returnPct = out.invested ? out.gain / out.invested : null;
  out.xirr = xirr(lotFlows(lots, quotes, asOf));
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
export function sellShares(ledger, { symbol, broker, qty, price, date, charges = 0, reason = "", exitReason = "", lesson = "" }) {
  const lots = ledger.lots
    .filter((l) => l.symbol === symbol && l.broker === broker && l.buyDate <= date)
    .sort((a, b) => a.buyDate.localeCompare(b.buyDate));
  const held = sum(lots, (l) => l.qty);
  if (!(qty > 0) || qty > held + 1e-9) throw new Error(`Only ${round(held, 4)} shares of ${symbol} held at ${broker || "this broker"} on that date.`);
  const net = price - charges / qty;
  let left = qty;
  const created = [];
  let serial = nextSerial(ledger.sales);   // sold trades continue the numbering of the sold list
  for (const lot of lots) {
    if (left <= 1e-9) break;
    const take = Math.min(left, lot.qty);
    const buyCharges = round((lot.charges || 0) * (take / lot.qty), 4);
    created.push({
      id: newId(), symbol, name: lot.name || symbol, qty: take, buyPrice: lot.price, sellPrice: net, buyCharges, sellCharges: round(charges * (take / qty), 4), serial: serial++,
      buyDate: lot.buyDate, sellDate: date, broker, strategy: reason || lot.strategy, excluded: false, note: "",
      taxClass: taxClassFor(symbol),
      // what the trade looked like when it was planned, for the journal
      stopLoss: lot.stopLoss ?? null, target: lot.target ?? null, why: lot.notes || "", setup: lot.setup || "", confidence: lot.confidence ?? null, link: lot.link || "", exitReason, lesson, mistakes: [],
    });
    lot.charges = round((lot.charges || 0) - buyCharges, 4);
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
        remarks: "Bonus shares", tracked: false, strategy: "", stopLoss: null, serial: nextSerial(ledger.lots),
      });
    }
  }
}

export const LTCG_EXEMPTION = 125000;

// Estimate for sales from 23 July 2024 onwards. Surcharge and earlier years' losses are ignored.
// How losses are set off (Income-tax rules): a short-term loss may be set against any short-term or long-term gain,
// a long-term loss only against long-term gains. A loss that cannot be set off is carried forward.
// Tax is then worked out on the short-term and the long-term part separately and added up with 4% cess.
export const BUCKETS = { st: "short-term shares and equity funds", otherSt: "short-term other assets", lt: "long-term shares and equity funds", otherLt: "long-term other assets" };
export function taxByYear(sales, slabRate = 30) {
  const years = groupBy(sales.filter((s) => !s.excluded), (s) => financialYear(s.sellDate));
  return Array.from(years).sort((a, b) => b[0].localeCompare(a[0])).map(([year, list]) => {
    const isEquity = (s) => s.taxClass !== "other" && s.taxClass !== "slab";
    const isLong = (s) => s.taxClass !== "slab" && isLongTerm(s.buyDate, s.sellDate); // debt funds: always slab rate
    const total = (equity, long) => sum(list.filter((s) => isEquity(s) === equity && isLong(s) === long), salePnl);
    const net = { st: total(true, false), lt: total(true, true), otherSt: total(false, false), otherLt: total(false, true) };
    const taxable = { ...net };
    const moves = [];
    const offset = (from, to) => {
      if (taxable[from] < 0 && taxable[to] > 0) {
        const used = Math.min(-taxable[from], taxable[to]);
        taxable[from] += used;
        taxable[to] -= used;
        moves.push({ from, to, amount: used });
      }
    };
    // Long-term losses: only against long-term gains (other assets first, as they get no exemption).
    offset("lt", "otherLt");
    offset("otherLt", "lt");
    // Short-term losses: against short-term gains first (highest rate first), then long-term gains.
    const stOrder = slabRate > 20 ? ["otherSt", "st"] : ["st", "otherSt"];
    for (const loss of ["st", "otherSt"]) for (const gain of [...stOrder, "otherLt", "lt"]) if (loss !== gain) offset(loss, gain);
    const positive = (v) => Math.max(0, v);
    const exemption = Math.min(LTCG_EXEMPTION, positive(taxable.lt));
    const shortTaxable = positive(taxable.st) + positive(taxable.otherSt);
    const longTaxable = positive(taxable.lt) - exemption + positive(taxable.otherLt);
    const shortTax = 0.2 * positive(taxable.st) + (slabRate / 100) * positive(taxable.otherSt);
    const longTax = 0.125 * longTaxable;
    const cess = 0.04 * (shortTax + longTax);
    const carry = { st: -Math.min(0, taxable.st) - Math.min(0, taxable.otherSt), lt: -Math.min(0, taxable.lt) - Math.min(0, taxable.otherLt) };
    return {
      year, ...net, profit: sum(list, salePnl), shortProfit: net.st + net.otherSt, longProfit: net.lt + net.otherLt, setOff: sum(moves, (m) => m.amount), moves,
      shortTaxable, longAfterSetOff: positive(taxable.lt) + positive(taxable.otherLt), longTaxable, exemption, shortTax, longTax, cess, tax: shortTax + longTax + cess, carry: carry.st + carry.lt, carryLong: carry.lt, carryShort: carry.st,
    };
  });
}

// A fund is valued at units × latest NAV once linked, otherwise at the sheet's value.
export function fundValue(fund, navs) {
  const nav = fund.schemeCode ? navs[fund.schemeCode] : null;
  if (!nav || !fund.units) return { value: fund.value, day: 0, nav: null, date: null };
  return { value: fund.units * nav.nav, day: nav.prevNav ? fund.units * (nav.nav - nav.prevNav) : 0, nav: nav.nav, date: nav.date };
}

// ---- mutual fund transactions ----
export const BUY_TYPES = ["Purchase", "SIP", "Switch in"];
export const SELL_TYPES = ["Redemption", "Switch out"];
export const TXN_TYPES = [...BUY_TYPES, ...SELL_TYPES];

export function fundTaxClass(category = "") {
  if (/^equity|elss/i.test(category)) return "equity";
  if (/debt|liquid|bond|gilt|money|overnight|ultra/i.test(category)) return "slab";
  return "other";
}

// Oldest units are sold first. Returns what is left and every sale matched to its purchase.
export function fundPosition(fund) {
  const ordered = [...(fund.txns || [])].sort((a, b) => a.date.localeCompare(b.date) || (BUY_TYPES.includes(a.type) ? -1 : 1));
  const lots = [];
  const sales = [];
  const flows = [];
  for (const t of ordered) {
    if (BUY_TYPES.includes(t.type)) {
      lots.push({ date: t.date, units: t.units, unitCost: t.amount / t.units });
      flows.push({ date: t.date, amount: -t.amount });
      continue;
    }
    flows.push({ date: t.date, amount: t.amount });
    let need = t.units;
    while (need > 1e-6 && lots.length) {
      const lot = lots[0];
      const take = Math.min(need, lot.units);
      sales.push({ buyDate: lot.date, sellDate: t.date, units: take, cost: take * lot.unitCost, proceeds: (t.amount * take) / t.units });
      lot.units -= take;
      need -= take;
      if (lot.units <= 1e-6) lots.shift();
    }
  }
  return {
    lots, sales, flows, units: sum(lots, (l) => l.units), invested: sum(lots, (l) => l.units * l.unitCost),
    first: ordered[0]?.date || null, last: ordered.at(-1)?.date || null,
  };
}

// Value of a fund: from its transactions when it has them, otherwise from the sheet (see "mode").
export function fundState(fund, navs, asOf = today()) {
  const nav = fund.schemeCode ? navs[fund.schemeCode] : null;
  if (fund.txns?.length) {
    const pos = fundPosition(fund);
    const value = nav ? pos.units * nav.nav : pos.invested;
    return {
      mode: "transactions", units: pos.units, invested: pos.invested, value, nav: nav?.nav ?? null, navDate: nav?.date ?? null,
      day: nav?.prevNav ? pos.units * (nav.nav - nav.prevNav) : 0, first: pos.first, last: pos.last,
      xirr: nav ? xirr([...pos.flows, { date: asOf, amount: value }]) : null,
    };
  }
  const old = fundValue(fund, navs);
  return {
    mode: "sheet", units: fund.units, invested: fund.invested, value: old.value, nav: old.nav, navDate: old.date, day: old.day,
    first: fund.sipStart || null, last: null, xirr: null,
  };
}

// Redemptions recorded as transactions, shaped like sold shares so Sold, Tax and Brokers can use them.
export function fundSales(ledger) {
  return ledger.funds.flatMap((fund) => fundPosition(fund).sales.map((s, i) => ({
    id: `${fund.id}-${i}`, symbol: "", name: `${fund.house} ${fund.name}`, qty: s.units, buyPrice: s.cost / s.units,
    sellPrice: s.proceeds / s.units, buyDate: s.buyDate, sellDate: s.sellDate, broker: fund.platform || "", strategy: "Mutual fund",
    excluded: false, note: "Mutual fund redemption", taxClass: fund.taxClass || fundTaxClass(fund.category), fund: true,
  })));
}

export const allSales = (ledger) => [...ledger.sales, ...fundSales(ledger)];

export function nextSipDate(day, from = today()) {
  const [y, m, d] = from.split("-").map(Number);
  const make = (year, month) => {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
  };
  const here = make(y, m);
  return here >= from ? here : m === 12 ? make(y + 1, 1) : make(y, m + 1);
}

export const monthsBetween = (from, to = today()) =>
  Math.max(0, (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) - (to.slice(8) < from.slice(8) ? 1 : 0));

// ---- brokers ----
export const saleFlows = (sales) => sales.flatMap((s) => [
  { date: s.buyDate, amount: -s.buyPrice * s.qty }, { date: s.sellDate, amount: s.sellPrice * s.qty }]);

export function brokerStats(ledger, quotes, allSold) {
  const sales = allSold.filter((s) => !s.fund);
  const names = new Set([...ledger.lots.map((l) => l.broker), ...sales.map((s) => s.broker)]);
  return Array.from(names, (name) => {
    const lots = ledger.lots.filter((l) => l.broker === name);
    const sold = sales.filter((s) => s.broker === name && !s.excluded);
    const held = summarise(lots, quotes);
    const booked = sum(sold, salePnl);
    const dividends = (ledger.dividends || []).filter((d) => d.kind !== "fund" && d.broker === name);
    return {
      name, lots: lots.length, trades: sold.length, ...held,
      booked, bookedCost: sum(sold, (s) => s.buyPrice * s.qty), bookedXirr: xirr(saleFlows(sold)),
      total: held.gain + booked,
      dividends: sum(dividends, (d) => d.amount), overallXirr: xirr([...lotFlows(lots, quotes), ...saleFlows(sold), ...dividends.map((d) => ({ date: d.date, amount: d.amount }))]),
    };
  });
}

// ---- sectors ----
export const TIERS = [["macro", "Macro sector"], ["sector", "Sector"], ["industry", "Industry"], ["basic", "Basic industry"]];

export function sectorStats(lots, quotes, classOf, tier) {
  const groups = new Map();
  for (const lot of lots) {
    const quote = quotes[lot.symbol];
    const name = classOf(lot.symbol)[tier];
    if (!groups.has(name)) groups.set(name, { name, invested: 0, value: 0, day: 0, stocks: new Map() });
    const g = groups.get(name);
    const value = lot.qty * (quote ? quote.price : lot.price);
    const day = dayChange(lot, quote);
    g.invested += lot.qty * lot.price;
    g.value += value;
    g.day += day;
    const stock = g.stocks.get(lot.symbol) || { symbol: lot.symbol, value: 0, day: 0 };
    stock.value += value;
    stock.day += day;
    g.stocks.set(lot.symbol, stock);
  }
  return Array.from(groups.values(), (g) => ({ ...g, stocks: Array.from(g.stocks.values()), gain: g.value - g.invested }));
}

// Adds up the saved daily moves of the last `count` recorded days (all of them if count is 0).
export function sectorsFromHistory(days, classOf, tier, count = 0) {
  const dates = Object.keys(days).sort().slice(count ? -count : 0);
  const groups = new Map();
  for (const date of dates) {
    for (const [symbol, [, day]] of Object.entries(days[date].stocks || {})) {
      const name = classOf(symbol)[tier];
      const g = groups.get(name) || { name, day: 0, stocks: new Map() };
      g.day += day;
      g.stocks.set(symbol, (g.stocks.get(symbol) || 0) + day);
      groups.set(name, g);
    }
  }
  return { dates, groups: Array.from(groups.values(), (g) => ({ name: g.name, day: g.day, stocks: Array.from(g.stocks, ([symbol, day]) => ({ symbol, day })) })) };
}

export function rankDay(entry, classOf, tier) {
  const groups = new Map();
  for (const [symbol, [value, day]] of Object.entries(entry.stocks || {})) {
    const name = classOf(symbol)[tier];
    const g = groups.get(name) || { name, value: 0, day: 0 };
    g.value += value;
    g.day += day;
    groups.set(name, g);
  }
  return Array.from(groups.values()).sort((a, b) => b.day - a.day);
}

// ---- money added to and taken out of each trading account ----
// Cash left in the account is worked out from the money you added, the shares bought and the shares sold.
export function platformMoney(ledger, quotes, allSold) {
  const flows = ledger.flows || [];
  const sold = allSold.filter((s) => !s.fund && !s.excluded);
  const names = new Set([...ledger.lots.map((l) => l.broker), ...sold.map((s) => s.broker), ...flows.map((f) => f.platform)]);
  return Array.from(names, (name) => {
    const mine = flows.filter((f) => f.platform === name);
    const lots = ledger.lots.filter((l) => l.broker === name);
    const trades = sold.filter((s) => s.broker === name);
    const added = sum(mine.filter((f) => f.type === "Added"), (f) => f.amount);
    const withdrawn = sum(mine.filter((f) => f.type === "Withdrawn"), (f) => f.amount);
    const heldCost = sum(lots, (l) => l.qty * l.price);
    const holdings = sum(lots, (l) => l.qty * (quotes[l.symbol] ? quotes[l.symbol].price : l.price));
    const bought = heldCost + sum(trades, (s) => s.qty * s.buyPrice);
    const proceeds = sum(trades, (s) => s.qty * s.sellPrice);
    const cash = added - withdrawn - bought + proceeds;
    const equity = holdings + cash;
    const profit = holdings - heldCost + sum(trades, salePnl);
    const short = added > 0 && cash < -1 ? -cash : 0;
    const flowsList = [...mine.map((f) => ({ date: f.date, amount: f.type === "Added" ? -f.amount : f.amount })), { date: today(), amount: equity }];
    return {
      name, flows: mine.length, added, withdrawn, net: added - withdrawn, heldCost, holdings, cash, equity, profit,
      // buys larger than the money recorded as added: the money list is incomplete, so no return is shown
      short,
      returnPct: added > 0 && !short ? profit / added : null,
      xirr: added > 0 && !short && equity > 0 ? xirr(flowsList) : null,
    };
  });
}

// ---- TradingView ----
export const chartUrl = (symbol) => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(`NSE:${symbol.replace(/[^A-Za-z0-9]/g, "_")}`)}`;

// Ranks stocks by their strength score (best first). Stocks without a score are left out.
export function rankStrength(stocks) {
  const scored = Object.entries(stocks).filter(([, m]) => m.score !== null && m.score !== undefined).sort((a, b) => b[1].score - a[1].score);
  return { rank: new Map(scored.map(([symbol], i) => [symbol, i + 1])), count: scored.length };
}

// ---- profit by financial year, split into long and short term ----
export const termOf = (sale) => (sale.taxClass !== "slab" && isLongTerm(sale.buyDate, sale.sellDate) ? "long" : "short");

// Returns { years: [FY...], rows: [{ key, byYear: { FY: { st, lt, n } } }] } grouped by keyOf(sale).
export function profitByYear(sales, keyOf = () => "All") {
  const real = sales.filter((s) => !s.excluded);
  const years = Array.from(new Set(real.map((s) => financialYear(s.sellDate)))).sort().reverse();
  const rows = Array.from(groupBy(real, keyOf), ([key, list]) => {
    const byYear = {};
    for (const year of years) {
      const mine = list.filter((s) => financialYear(s.sellDate) === year);
      byYear[year] = { st: sum(mine.filter((s) => termOf(s) === "short"), salePnl), lt: sum(mine.filter((s) => termOf(s) === "long"), salePnl), n: mine.length };
    }
    return { key, byYear, st: sum(Object.values(byYear), (y) => y.st), lt: sum(Object.values(byYear), (y) => y.lt) };
  });
  return { years, rows };
}

// The next serial number: one more than the largest whole number already used in the list.
export function nextSerial(list) {
  let top = 0;
  for (const item of list) { const k = serialKey(item.serial); if (k !== null && Math.floor(k) > top) top = Math.floor(k); }
  return top + 1;
}

// A number to sort serial numbers by: 7 comes before 7a, which comes before 8.
export function serialKey(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return v;
  const m = /^(\d+)(.*)$/.exec(String(v).trim());
  return m ? Number(m[1]) + (m[2] ? (m[2].toLowerCase().charCodeAt(0) - 96) / 100 : 0) : null;
}
