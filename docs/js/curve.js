// Builds the "invested against value" lines from the weekly prices the robot saves (curve.enc).
import { fundPosition, fundState, today } from "./calc.js";

const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
const FROM = { "1y": 365, "3y": 1095, all: Infinity };

function trim(points, range) {
  const days = FROM[range] ?? Infinity;
  if (!Number.isFinite(days)) return points;
  const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const kept = points.filter((p) => p.date >= cutoff);
  return kept.length >= 2 ? kept : points;
}

// Shares you hold today, as they were built up. Shares already sold are not included.
export function stockCurve(lots, curve, quotes, range = "all") {
  const dates = curve?.dates || [];
  const points = dates.map((date, i) => {
    const mine = lots.filter((l) => l.buyDate <= date);
    return {
      date, invested: sum(mine, (l) => l.qty * l.price),
      value: sum(mine, (l) => l.qty * (curve.stocks[l.symbol]?.[i] ?? l.price)),
    };
  }).filter((p) => p.invested > 0);
  if (points.length) {
    const now = today();
    points.push({ date: now > points.at(-1).date ? now : points.at(-1).date, invested: sum(lots, (l) => l.qty * l.price), value: sum(lots, (l) => l.qty * (quotes[l.symbol]?.price ?? l.price)) });
  }
  return trim(points, range);
}

// Funds with transactions and a linked scheme. Returns { points, used, total }.
export function fundCurve(funds, curve, navs, range = "all") {
  const usable = funds.filter((f) => f.txns?.length && f.schemeCode && curve?.funds?.[f.schemeCode]);
  const dates = curve?.dates || [];
  const points = dates.map((date, i) => {
    let invested = 0, value = 0;
    for (const f of usable) {
      const pos = fundPosition({ txns: f.txns.filter((t) => t.date <= date) });
      invested += pos.invested;
      value += pos.units * (curve.funds[f.schemeCode][i] ?? 0);
    }
    return { date, invested, value };
  }).filter((p) => p.invested > 0);
  if (points.length) {
    const now = usable.map((f) => fundState(f, navs));
    points.push({ date: today() > points.at(-1).date ? today() : points.at(-1).date, invested: sum(now, (s) => s.invested), value: sum(now, (s) => s.value) });
  }
  return { points: trim(points, range), used: usable.length, total: funds.length };
}

// Fallback for funds without transactions: the daily value the robot has saved since it started.
export function fundSnapshots(history, invested) {
  const days = Object.entries(history?.days || {}).filter(([, d]) => d.funds?.[0] > 0).sort((a, b) => a[0].localeCompare(b[0]));
  return days.map(([date, d]) => ({ date, invested, value: d.funds[0] }));
}
