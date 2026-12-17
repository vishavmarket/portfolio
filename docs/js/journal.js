// Calculations for dividends, the trading journal and the period report. No page code here, so it can be tested on its own.
import { allSales, financialYear, isLongTerm, salePnl, taxByYear, termOf } from "./calc.js";

const sum = (list, f) => list.reduce((total, item) => total + f(item), 0);
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

// ---- dividends ----
export const stockDividends = (ledger) => (ledger.dividends || []).filter((d) => d.kind !== "fund");
export const dividendFlows = (divs) => divs.map((d) => ({ date: d.date, amount: d.amount }));
export const dividendYear = (d) => financialYear(d.date);

// ---- periods ----
export const MONTHS = [["04", "April"], ["05", "May"], ["06", "June"], ["07", "July"], ["08", "August"], ["09", "September"], ["10", "October"], ["11", "November"], ["12", "December"], ["01", "January"], ["02", "February"], ["03", "March"]];
// First and last day of a financial year (like "2026-27"), or of one month of it.
export function periodRange(fy, month = "") {
  const start = Number(fy.slice(0, 4));
  if (!month) return [`${start}-04-01`, `${start + 1}-03-31`];
  const year = Number(month) >= 4 ? start : start + 1;
  const last = new Date(Date.UTC(year, Number(month), 0)).getUTCDate();
  return [`${year}-${month}-01`, `${year}-${month}-${String(last).padStart(2, "0")}`];
}

export function reportData(ledger, fy, month, slabRate = 30) {
  const [from, to] = periodRange(fy, month);
  const within = (d) => d >= from && d <= to;
  const everything = allSales(ledger);
  const sales = everything.filter((s) => !s.excluded && within(s.sellDate));
  const pnl = sales.map((s) => ({ s, p: salePnl(s) }));
  const wins = pnl.filter((x) => x.p > 0), losses = pnl.filter((x) => x.p < 0);
  const dividends = (ledger.dividends || []).filter((d) => within(d.date));
  const flows = (ledger.flows || []).filter((f) => within(f.date));
  const bought = [
    ...ledger.lots.filter((l) => within(l.buyDate)).map((l) => ({ name: l.symbol, amount: l.qty * l.price })),
    ...ledger.sales.filter((s) => !s.fund && !s.excluded && within(s.buyDate)).map((s) => ({ name: s.name || s.symbol, amount: s.qty * s.buyPrice })),
  ];
  const sorted = pnl.slice().sort((a, b) => b.p - a.p);
  return {
    from, to, sales: sales.length, wins: wins.length, losses: losses.length, profit: sum(pnl, (x) => x.p),
    shortProfit: sum(pnl.filter((x) => termOf(x.s) === "short"), (x) => x.p), longProfit: sum(pnl.filter((x) => termOf(x.s) === "long"), (x) => x.p),
    charges: sum(sales, (s) => (s.buyCharges || 0) + (s.sellCharges || 0)),
    best: sorted.filter((x) => x.p > 0).slice(0, 5), worst: sorted.filter((x) => x.p < 0).slice(-5).reverse(),
    tax: month ? null : taxByYear(everything, slabRate).find((t) => t.year === fy) || null,
    dividends: sum(dividends, (d) => d.amount), dividendRows: dividends,
    added: sum(flows.filter((f) => f.type === "Added"), (f) => f.amount), withdrawn: sum(flows.filter((f) => f.type === "Withdrawn"), (f) => f.amount),
    flowRows: flows, bought: bought.length, boughtAmount: sum(bought, (b) => b.amount),
  };
}

// ---- journal ----
export const SETUPS = ["Breakout", "Pullback", "Trend following", "Reversal", "Earnings or news", "Value or long term", "Other"];
export const EXIT_REASONS = ["", "Target hit", "Stop loss hit", "Booked partial profit", "Changed my mind", "Needed the money", "Rebalancing", "Other"];
export const MISTAKES = ["Sold too early", "Ignored my stop loss", "Chased the price", "Position too large", "No clear plan", "Averaged down", "Held too long"];

export const splitTags = (text) => Array.from(new Set(String(text || "").split(",").map((t) => t.trim()).filter(Boolean).map((t) => t[0].toUpperCase() + t.slice(1))));

// How much of the planned risk one closed trade used: gain divided by (entry - stop loss). Null without a stop loss below the entry.
export const rMultiple = (s) => (s.stopLoss > 0 && s.stopLoss < s.buyPrice ? (s.sellPrice - s.buyPrice) / (s.buyPrice - s.stopLoss) : null);
export const plannedReward = (price, stop, target) => (stop > 0 && stop < price && target > price ? (target - price) / (price - stop) : null);

const mean = (list) => (list.length ? sum(list, (x) => x) / list.length : null);
// Percentages use the middle value: a few trades bought for almost nothing (demerged shares) would otherwise distort the average.
const median = (list) => { if (!list.length) return null; const s = list.slice().sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function journalStats(sales) {
  const real = sales.filter((s) => !s.fund && !s.excluded);
  const rows = real.map((s) => ({ s, p: salePnl(s), ret: (s.sellPrice - s.buyPrice) / s.buyPrice, held: days(s.buyDate, s.sellDate), r: rMultiple(s) }));
  const wins = rows.filter((x) => x.p > 0), losses = rows.filter((x) => x.p < 0);
  const grossWin = sum(wins, (x) => x.p), grossLoss = -sum(losses, (x) => x.p);
  const avgWin = wins.length ? grossWin / wins.length : null, avgLoss = losses.length ? grossLoss / losses.length : null;
  const withStop = losses.filter((x) => x.s.stopLoss > 0);
  const group = (keyOf) => Array.from(rows.reduce((m, x) => { const k = keyOf(x); if (k === null) return m; (m.get(k) || m.set(k, []).get(k)).push(x); return m; }, new Map()),
    ([key, list]) => ({ key, n: list.length, wins: list.filter((x) => x.p > 0).length, profit: sum(list, (x) => x.p), avgReturn: median(list.map((x) => x.ret)) }));
  const mistakes = new Map();
  for (const x of rows) for (const tag of x.s.mistakes || []) { const m = mistakes.get(tag) || { key: tag, n: 0, profit: 0 }; m.n++; m.profit += x.p; mistakes.set(tag, m); }
  return {
    rows, n: rows.length, wins: wins.length, losses: losses.length, winRate: rows.length ? wins.length / rows.length : null,
    avgWin, avgLoss, avgWinPct: median(wins.map((x) => x.ret)), avgLossPct: median(losses.map((x) => x.ret)),
    payoff: avgWin && avgLoss ? avgWin / avgLoss : null, profitFactor: grossLoss ? grossWin / grossLoss : null,
    expectancy: rows.length ? sum(rows, (x) => x.p) / rows.length : null, total: sum(rows, (x) => x.p),
    daysWin: mean(wins.map((x) => x.held)), daysLoss: mean(losses.map((x) => x.held)),
    avgR: mean(rows.filter((x) => x.r !== null).map((x) => x.r)), withR: rows.filter((x) => x.r !== null).length,
    stopKept: withStop.filter((x) => x.s.sellPrice >= x.s.stopLoss * 0.98).length, stopBroken: withStop.filter((x) => x.s.sellPrice < x.s.stopLoss * 0.98).length,
    byStrategy: group((x) => x.s.strategy || "Not set"), bySetup: group((x) => x.s.setup || null), byExit: group((x) => x.s.exitReason || null),
    byMonth: group((x) => x.s.sellDate.slice(0, 7)), mistakes: Array.from(mistakes.values()),
    longTerm: rows.filter((x) => isLongTerm(x.s.buyDate, x.s.sellDate)).length,
  };
}
