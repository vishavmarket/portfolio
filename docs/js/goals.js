// Goal planning: what a monthly SIP that grows every year turns into by the target year.
const monthly = (rate) => Math.pow(1 + rate / 100, 1 / 12) - 1;

// SIP in force this year: the plan's first-year amount grown by the yearly increase.
export function sipNow(goal, year = new Date().getFullYear()) {
  return goal.sip * Math.pow(1 + (goal.stepUp || 0) / 100, Math.max(0, year - (goal.sipStartYear || year)));
}

// Value at the end of the target year. The yearly increase applies every January.
export function projected(goal, settings, firstSip = sipNow(goal), now = new Date()) {
  const r = monthly(settings.expectedReturn ?? 12);
  let corpus = goal.saved || 0;
  let sip = firstSip;
  for (let year = now.getFullYear(); year <= goal.year; year++) {
    for (let m = year === now.getFullYear() ? now.getMonth() : 0; m < 12; m++) corpus = corpus * (1 + r) + sip;
    sip *= 1 + (goal.stepUp || 0) / 100;
  }
  return corpus;
}

// The SIP this year that just reaches the target, by bisection (the value grows with the SIP).
export function neededSip(goal, settings) {
  const target = goal.amount;
  if ((goal.saved || 0) > 0 && projected(goal, settings, 0) >= target) return 0;
  let low = 0, high = Math.max(1000, target / 12);
  while (projected(goal, settings, high) < target) high *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (projected(goal, settings, mid) < target) low = mid; else high = mid;
  }
  return high;
}

export function goalRow(goal, settings, now = new Date()) {
  const yearsLeft = Math.max(0, goal.year - now.getFullYear());
  const planned = sipNow(goal, now.getFullYear());
  const value = goal.year >= now.getFullYear() ? projected(goal, settings, planned, now) : goal.saved || 0;
  const needed = goal.year >= now.getFullYear() ? neededSip(goal, settings) : 0;
  return {
    goal, yearsLeft, planned, value, needed, gap: value - goal.amount, pct: goal.amount ? value / goal.amount : null,
    todayMoney: goal.amount / Math.pow(1 + (settings.inflation ?? 7) / 100, yearsLeft),
  };
}
