// Additional investments: fixed deposits, PPF, EPF, NPS, gold, property and anything else outside shares and mutual funds.
import { today } from "./calc.js";

export const KINDS = ["Fixed deposit", "Recurring deposit", "PPF", "EPF", "NPS", "Bonds", "Gold", "Real estate", "Other"];

const years = (from, to) => Math.max(0, (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 31557600000);
// Deposits and bonds pay interest every quarter; the rest are counted once a year.
const grow = (amount, ratePct, t, kind) => (kind === "Fixed deposit" ? amount * (1 + ratePct / 400) ** (4 * t) : amount * (1 + ratePct / 100) ** t);

// value: what you typed if you typed one, otherwise worked out from the rate and dates, otherwise the money put in.
export function otherState(item, asOf = today()) {
  const invested = item.invested || 0;
  const manual = item.value !== null && item.value !== undefined && item.value > 0;
  const stop = item.maturity && item.maturity < asOf ? item.maturity : asOf;
  const canGrow = item.rate > 0 && item.start && item.start <= asOf;
  const value = manual ? item.value : canGrow ? grow(invested, item.rate, years(item.start, stop), item.kind) : invested;
  const atMaturity = item.rate > 0 && item.start && item.maturity && item.maturity > item.start ? grow(invested, item.rate, years(item.start, item.maturity), item.kind) : null;
  const left = item.maturity ? Math.round((Date.parse(`${item.maturity}T00:00:00Z`) - Date.parse(`${asOf}T00:00:00Z`)) / 86400000) : null;
  return { invested, value, gain: value - invested, returnPct: invested ? value / invested - 1 : null, estimated: !manual && canGrow, atMaturity, daysLeft: left, matured: left !== null && left < 0 };
}
