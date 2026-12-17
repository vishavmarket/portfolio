// Dividends, the trading journal and the period report.
import { summarise, groupBy, allSales, financialYear, today, serialKey } from "./calc.js";
import { stockDividends, journalStats, reportData, plannedReward, MONTHS } from "./journal.js";
import { html, money, price1, whole0, percent, signed, date, sum, stat, button, select, sortedTable, chartLink } from "./ui.js";
import { state, quotes } from "./state.js";

const brokerLabel = (b) => b || "Not set";
const hits = (query, ...fields) => {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
};
const searchBox = (key, placeholder, shown, total) => html`<span class="search"><input type="search" data-search="${key}" value="${state[key] || ""}" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="off">${state[key] ? html`<span class="note">${shown} of ${total} match</span>` : ""}</span>`;
const safeLink = (url) => (/^https?:\/\//i.test(url || "") ? chartLink(url) : "");
const one = (v) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : price1(v));
const ratio = (v) => (v === null || v === undefined ? "—" : `1 : ${price1(v)}`);
const monthName = (key) => new Date(`${key}-01T00:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" });
const yearsBack = () => {
  const dates = [...allSales(state.ledger).map((s) => s.sellDate), ...state.ledger.lots.map((l) => l.buyDate), ...(state.ledger.dividends || []).map((d) => d.date), ...(state.ledger.flows || []).map((f) => f.date)];
  const first = Number(financialYear(dates.sort()[0] || today()).slice(0, 4)), last = Number(financialYear(today()).slice(0, 4));
  return Array.from({ length: last - first + 1 }, (_, i) => { const y = last - i; return `${y}-${String((y + 1) % 100).padStart(2, "0")}`; });
};
const slab = () => state.ledger.settings.slabRate || 30;
// Dividends are taxed at the slab rate (plus 4% cess). This is an estimate: tax already deducted at source is not subtracted.
const dividendTax = (amount) => amount * (slab() / 100) * 1.04;

// ---- Dividends ----
export function dividendsView() {
  const divs = state.ledger.dividends || [];
  const fy = financialYear(today());
  const yearAgo = `${Number(today().slice(0, 4)) - 1}${today().slice(4)}`;
  const q = quotes();
  const invested = summarise(state.ledger.lots, q).invested;
  const last12 = sum(stockDividends(state.ledger).filter((d) => d.date > yearAgo), (d) => d.amount);
  const shown = divs.filter((d) => hits(state.dividendSearch, d.name, d.symbol, d.broker, d.note));
  const byHolding = Array.from(groupBy(shown, (d) => d.name || d.symbol), ([name, list]) => ({ name, n: list.length, total: sum(list, (d) => d.amount), last: list.map((d) => d.date).sort().at(-1), kind: list[0].kind === "fund" ? "Fund" : "Stock" }));
  const byYear = Array.from(groupBy(divs, (d) => financialYear(d.date)), ([year, list]) => ({ year, n: list.length, total: sum(list, (d) => d.amount), stocks: sum(list.filter((d) => d.kind !== "fund"), (d) => d.amount), funds: sum(list.filter((d) => d.kind === "fund"), (d) => d.amount) }));
  return html`<div class="row heading"><h2>Dividends</h2><span class="row">${button("+ Add dividend", "dividend", "", "primary")}${searchBox("dividendSearch", "Search a stock, fund or platform…", shown.length, divs.length)}</span></div>
    <div class="stats">${stat("Received in total", money(sum(divs, (d) => d.amount)), `${divs.length} entries`)}${stat(`This year (FY ${fy})`, money(sum(divs.filter((d) => financialYear(d.date) === fy), (d) => d.amount)))}
      ${stat("Last 12 months", money(sum(divs.filter((d) => d.date > yearAgo), (d) => d.amount)), "Stocks and funds")}${stat("Dividend yield on cost", invested ? percent(last12 / invested) : "—", "Stock dividends of the last 12 months on money invested now")}</div>
    ${divs.length ? "" : html`<div class="banner">No dividends recorded yet. Press “+ Add dividend” each time one reaches your bank account. Stock dividends are counted in the XIRR of My stocks and the Platform summary.</div>`}
    <div class="card"><h2>Each dividend</h2>${sortedTable({ id: "dividends", items: shown, start: { col: 0, dir: -1 }, empty: "Nothing matches.", sticky: 1,
      columns: [{ h: "Date", v: (d) => d.date }, { h: "Stock or fund", v: (d) => d.name || d.symbol }, { h: "Amount", v: (d) => d.amount }, { h: "Platform", v: (d) => d.broker || "Not set" }, { h: "Note", v: (d) => d.note || "" }, { h: "" }],
      row: (d) => html`<tr><td>${date(d.date)}</td><td class="wrap">${d.name || d.symbol}<small>${d.kind === "fund" ? "Mutual fund" : "Stock"}</small></td><td>${money(d.amount)}</td><td>${brokerLabel(d.broker)}</td><td class="wrap">${d.note || ""}</td><td>${button("Edit", "dividend", d.id)}</td></tr>` })}</div>
    <div class="card"><h2>By stock or fund</h2>${sortedTable({ id: "dividend-holdings", items: byHolding, start: { col: 2, dir: -1 }, empty: "Nothing here yet.",
      columns: [{ h: "Name", v: (h) => h.name }, { h: "Type", v: (h) => h.kind }, { h: "Total", v: (h) => h.total }, { h: "Payments", v: (h) => h.n }, { h: "Last paid", v: (h) => h.last }],
      row: (h) => html`<tr><td class="wrap">${h.name}</td><td>${h.kind}</td><td>${money(h.total)}</td><td>${h.n}</td><td>${date(h.last)}</td></tr>` })}</div>
    <div class="card"><h2>By financial year</h2>${sortedTable({ id: "dividend-years", items: byYear, start: { col: 0, dir: -1 }, empty: "Nothing here yet.",
      columns: [{ h: "Year", v: (y) => y.year }, { h: "Stocks", v: (y) => y.stocks }, { h: "Funds", v: (y) => y.funds }, { h: "Total", v: (y) => y.total }, { h: "Payments", v: (y) => y.n }, { h: "Estimated tax", v: (y) => dividendTax(y.total) }],
      row: (y) => html`<tr><td>FY ${y.year}</td><td>${money(y.stocks)}</td><td>${money(y.funds)}</td><td><b>${money(y.total)}</b></td><td>${y.n}</td><td>${money(dividendTax(y.total))}</td></tr>` })}
      <p class="note">Dividends are taxed at your slab rate (${slab()}% plus 4% cess). The estimate does not subtract tax a company already deducted (TDS, 10% on more than ₹5,000 a year). Enter the amount that reached your account. Fund dividends are listed and taxed here but do not change a fund's XIRR.</p></div>`;
}

// A card for the Tax page.
export function dividendTaxCard() {
  const divs = state.ledger.dividends || [];
  if (!divs.length) return "";
  const rows = Array.from(groupBy(divs, (d) => financialYear(d.date)), ([year, list]) => ({ year, total: sum(list, (d) => d.amount) }));
  return html`<div class="card"><h2>Dividend income</h2>${sortedTable({ id: "tax-dividends", items: rows, start: { col: 0, dir: -1 },
    columns: [{ h: "Year", v: (r) => r.year }, { h: "Dividends received", v: (r) => r.total }, { h: `Estimated tax at ${slab()}% + cess`, v: (r) => dividendTax(r.total) }],
    row: (r) => html`<tr><td>FY ${r.year}</td><td>${money(r.total)}</td><td>${money(dividendTax(r.total))}</td></tr>` })}
    <p class="note">Dividends are added to your income and taxed at your slab rate, separately from the capital gains above. Tax already deducted at source is not subtracted.</p></div>`;
}

// ---- Journal ----
export function journalView() {
  const L = state.ledger;
  const sales = allSales(L).filter((s) => !s.fund);
  const years = Array.from(new Set(sales.filter((s) => !s.excluded).map((s) => financialYear(s.sellDate)))).sort().reverse();
  const st = journalStats(sales.filter((s) => !state.journalYear || financialYear(s.sellDate) === state.journalYear));
  const lots = L.lots.filter((l) => hits(state.journalSearch, l.symbol, l.name, l.setup, l.strategy, l.notes));
  const closed = st.rows.filter((x) => hits(state.journalSearch, x.s.name, x.s.symbol, x.s.setup, x.s.strategy, x.s.exitReason, (x.s.mistakes || []).join(" "), x.s.lesson));
  const table = (id, title, key, items, empty) => html`<div class="card"><h2>${title}</h2>${sortedTable({ id, items, start: { col: 4, dir: -1 }, empty,
    columns: [{ h: key, v: (g) => g.key }, { h: "Trades", v: (g) => g.n }, { h: "Win rate", v: (g) => (g.wins !== undefined ? g.wins / g.n : null) }, { h: "Typical return", v: (g) => g.avgReturn ?? null, tip: "The middle return of these trades" }, { h: "Profit / loss", v: (g) => g.profit }],
    row: (g) => html`<tr><td class="wrap">${g.key}</td><td>${g.n}</td><td>${g.wins === undefined ? "—" : percent(g.wins / g.n)}</td><td>${g.avgReturn === undefined || g.avgReturn === null ? "—" : signed(g.avgReturn, percent)}</td><td>${signed(g.profit)}</td></tr>` })}</div>`;
  const byProfit = st.byMonth.slice().sort((a, b) => b.profit - a.profit);
  const months = byProfit.length > 12 ? [...byProfit.slice(0, 6), ...byProfit.slice(-6)] : byProfit;
  const openRow = (l) => {
    const risk = l.stopLoss > 0 ? l.qty * (l.price - l.stopLoss) : null;
    return html`<tr><td>${l.serial ?? "—"}</td><td class="wrap">${l.symbol}<small>${l.name || ""} ${safeLink(l.link)}</small></td><td>${date(l.buyDate)}</td><td>${whole0(l.qty)}</td><td>${one(l.price)}</td><td>${l.stopLoss ? one(l.stopLoss) : "—"}</td><td>${l.target ? one(l.target) : "—"}</td>
      <td>${risk === null ? "—" : money(Math.max(0, risk))}</td><td>${ratio(plannedReward(l.price, l.stopLoss, l.target))}</td><td class="wrap">${l.setup || l.strategy || "—"}</td><td>${l.confidence ?? "—"}</td><td class="wrap">${l.notes || ""}</td><td>${button("Journal", "journal-lot", l.id)}</td></tr>`;
  };
  const closedRow = ({ s, p, ret, held, r }) => html`<tr><td>${s.serial ?? "—"}</td><td class="wrap">${s.name}<small>${safeLink(s.link)}</small></td><td>${date(s.buyDate)}</td><td>${date(s.sellDate)}</td><td>${held}</td><td>${one(s.buyPrice)}</td><td>${one(s.sellPrice)}</td>
    <td>${signed(p)}</td><td>${signed(ret, percent)}</td><td>${r === null ? "—" : signed(r, (v) => `${price1(v)} R`)}</td><td class="wrap">${s.setup || s.strategy || "—"}</td><td class="wrap">${s.exitReason || "—"}</td><td class="wrap">${(s.mistakes || []).join(", ") || "—"}</td><td class="wrap">${s.lesson || ""}</td><td>${button("Journal", "journal-sale", s.id)}</td></tr>`;
  return html`<div class="row heading"><h2>Trading journal</h2><span class="row">${select("journalYear", state.journalYear, [["", "All years"], ...years.map((y) => [y, `FY ${y}`])])}${searchBox("journalSearch", "Search a stock, setup or lesson…", lots.length + closed.length, L.lots.length + st.rows.length)}</span></div>
    <p class="note">Fill in the journal when you buy (setup, confidence, stop loss, target, why) and when you sell (reason for selling, mistakes, lesson). Press “Journal” on a row to add or change these. Your older sold trades already count; give them a stop loss and target to see risk figures such as R.</p>
    <div class="stats">${stat("Closed trades", String(st.n), `${st.wins} won · ${st.losses} lost`)}${stat("Win rate", percent(st.winRate), "Share of trades that made money")}
      ${stat("Average gain", st.avgWin === null ? "—" : money(st.avgWin), st.avgWinPct === null ? "" : `${percent(st.avgWinPct)} typical winning trade`)}${stat("Average loss", st.avgLoss === null ? "—" : money(st.avgLoss), st.avgLossPct === null ? "" : `${percent(st.avgLossPct)} typical losing trade`)}
      ${stat("Gain per ₹1 of loss", one(st.payoff), "Average gain ÷ average loss. Above 1 means winners are bigger than losers.")}${stat("Profit factor", one(st.profitFactor), "All gains ÷ all losses. Above 1 means you are making money.")}
      ${stat("Expected per trade", st.expectancy === null ? "—" : money(st.expectancy), "Average profit or loss of one trade")}${stat("Days held", `${st.daysWin === null ? "—" : Math.round(st.daysWin)} / ${st.daysLoss === null ? "—" : Math.round(st.daysLoss)}`, "Winners / losers: do you hold losers too long?")}
      ${stat("Average R", st.avgR === null ? "—" : `${price1(st.avgR)} R`, st.withR ? `${st.withR} trades with a stop loss. 1 R is the money you planned to risk.` : "Add stop losses to old trades to see this")}
      ${stat("Stop loss followed", st.stopKept + st.stopBroken ? `${st.stopKept} of ${st.stopKept + st.stopBroken}` : "—", "Losing trades with a stop loss that you sold within 2% of it")}</div>
    ${table("j-strategy", "By strategy", "Strategy", st.byStrategy, "No sold trades yet.")}
    ${st.bySetup.length ? table("j-setup", "By setup", "Setup", st.bySetup) : ""}
    ${st.byExit.length ? table("j-exit", "By reason for selling", "Reason", st.byExit) : ""}
    ${st.mistakes.length ? table("j-mistakes", "Mistakes", "Mistake", st.mistakes) : ""}
    <div class="card"><h2>Best and worst months</h2>${sortedTable({ id: "j-months", items: months, start: { col: 3, dir: -1 }, empty: "No sold trades yet.",
      columns: [{ h: "Month", v: (g) => g.key }, { h: "Trades", v: (g) => g.n }, { h: "Win rate", v: (g) => g.wins / g.n }, { h: "Profit / loss", v: (g) => g.profit }],
      row: (g) => html`<tr><td>${monthName(g.key)}</td><td>${g.n}</td><td>${percent(g.wins / g.n)}</td><td>${signed(g.profit)}</td></tr>` })}</div>
    <div class="card"><h2>Open trades</h2>${sortedTable({ id: "j-open", items: lots, start: { col: 2, dir: -1 }, sticky: 2, empty: "No open trades match.",
      columns: [{ h: "No.", asc: true, v: (l) => serialKey(l.serial) }, { h: "Stock", v: (l) => l.symbol }, { h: "Bought", v: (l) => l.buyDate }, { h: "Qty", v: (l) => l.qty }, { h: "Entry", v: (l) => l.price }, { h: "Stop loss", v: (l) => l.stopLoss || null }, { h: "Target", v: (l) => l.target || null },
        { h: "Money at risk", v: (l) => (l.stopLoss > 0 ? l.qty * (l.price - l.stopLoss) : null), tip: "Quantity × (entry − stop loss): what you lose if the stop loss is hit" }, { h: "Reward : risk", v: (l) => plannedReward(l.price, l.stopLoss, l.target), tip: "Planned gain at the target for each ₹1 risked" },
        { h: "Setup", v: (l) => l.setup || l.strategy || "" }, { h: "Confidence", v: (l) => l.confidence ?? null }, { h: "Why you bought", v: (l) => l.notes || "" }, { h: "" }], row: openRow })}</div>
    <div class="card"><h2>Closed trades</h2>${sortedTable({ id: "j-closed", items: closed, start: { col: 3, dir: -1 }, sticky: 2, empty: "No closed trades match.",
      columns: [{ h: "No.", asc: true, v: (x) => serialKey(x.s.serial) }, { h: "Name", v: (x) => x.s.name }, { h: "Bought", v: (x) => x.s.buyDate }, { h: "Sold", v: (x) => x.s.sellDate }, { h: "Days", v: (x) => x.held }, { h: "Entry", v: (x) => x.s.buyPrice }, { h: "Exit", v: (x) => x.s.sellPrice },
        { h: "Profit / loss", v: (x) => x.p }, { h: "Return", v: (x) => x.ret }, { h: "R", v: (x) => x.r, tip: "Gain divided by the money you planned to risk (entry − stop loss)" }, { h: "Setup", v: (x) => x.s.setup || x.s.strategy || "" }, { h: "Reason for selling", v: (x) => x.s.exitReason || "" },
        { h: "Mistakes", v: (x) => (x.s.mistakes || []).join(", ") }, { h: "Lesson", v: (x) => x.s.lesson || "" }, { h: "" }], row: closedRow })}</div>`;
}

// ---- Report for a year or a month ----
export function reportView() {
  const L = state.ledger;
  const fys = yearsBack();
  const fy = fys.includes(state.reportYear) ? state.reportYear : fys[0];
  const mm = state.reportMonth;
  const r = reportData(L, fy, mm, slab());
  const label = mm ? `${MONTHS.find(([k]) => k === mm)[1]} ${r.from.slice(0, 4)}` : `Financial year ${fy}`;
  const q = quotes();
  const now = summarise(L.lots, q);
  const holdings = Array.from(groupBy(L.lots, (l) => l.symbol), ([symbol, list]) => ({ symbol, ...summarise(list, q) })).filter((h) => h.invested > 0);
  const byReturn = holdings.slice().sort((a, b) => b.returnPct - a.returnPct);
  const flowsBy = Array.from(groupBy(r.flowRows, (f) => f.platform), ([platform, list]) => ({ platform, added: sum(list.filter((f) => f.type === "Added"), (f) => f.amount), taken: sum(list.filter((f) => f.type === "Withdrawn"), (f) => f.amount) }));
  const divBy = Array.from(groupBy(r.dividendRows, (d) => d.name || d.symbol), ([name, list]) => ({ name, total: sum(list, (d) => d.amount) }));
  const tradeTable = (id, items) => sortedTable({ id, items, start: { col: 3, dir: -1 }, empty: "None in this period.",
    columns: [{ h: "Name", v: (x) => x.s.name }, { h: "Sold", v: (x) => x.s.sellDate }, { h: "Qty", v: (x) => x.s.qty }, { h: "Profit / loss", v: (x) => x.p }],
    row: (x) => html`<tr><td class="wrap">${x.s.name}</td><td>${date(x.s.sellDate)}</td><td>${whole0(x.s.qty)}</td><td>${signed(x.p)}</td></tr>` });
  const t = r.tax;
  return html`<div class="report"><div class="row heading"><h2>Report: ${label}</h2><span class="row">${select("reportYear", fy, fys.map((y) => [y, `FY ${y}`]))}${select("reportMonth", mm, [["", "Whole year"], ...MONTHS])}${button("Print or save as PDF", "print", "", "primary")}</span></div>
    <p class="note">${date(r.from)} to ${date(r.to)}. Prepared on ${date(today())} from the figures on this site.</p>
    <div class="stats">${stat("Profit booked", signed(r.profit), `${r.sales} sales · ${r.wins} won · ${r.losses} lost`)}${stat("Short term / long term", html`${signed(r.shortProfit)} / ${signed(r.longProfit)}`)}
      ${stat("Dividends received", money(r.dividends))}${stat("Money added", money(r.added), r.withdrawn ? `Taken out ${money(r.withdrawn)}` : "To your trading accounts")}${stat("Bought", money(r.boughtAmount), `${r.bought} purchases`)}${stat("Charges paid on sales", money(r.charges))}</div>
    ${mm ? html`<p class="note">Tax is worked out for a whole year, so choose “Whole year” to see it.</p>` : t ? html`<div class="card"><h2>Estimated tax for FY ${fy}</h2>
      <p>Short-term profit ${money(t.shortProfit)}, long-term profit ${money(t.longProfit)}${t.setOff ? `, loss set off ${money(t.setOff)}` : ""}. Tax on short term ${money(t.shortTax)}, on long term ${money(t.longTax)}, cess ${money(t.cess)}: <b>total ${money(t.tax)}</b>.
      ${t.carry ? html` A loss of ${money(t.carry)} is carried forward.` : ""} ${r.dividends ? html`Dividend income of ${money(r.dividends)} is taxed separately at your slab rate (about ${money(dividendTax(r.dividends))}).` : ""}</p></div>` : html`<p class="note">No sales in this year, so no capital gains tax.</p>`}
    <div class="two"><div class="card"><h2>Best trades</h2>${tradeTable("r-best", r.best)}</div><div class="card"><h2>Worst trades</h2>${tradeTable("r-worst", r.worst)}</div></div>
    ${flowsBy.length ? html`<div class="card"><h2>Money added or taken out</h2>${sortedTable({ id: "r-flows", items: flowsBy, start: { col: 1, dir: -1 }, columns: [{ h: "Account", v: (f) => f.platform }, { h: "Added", v: (f) => f.added }, { h: "Taken out", v: (f) => f.taken }],
      row: (f) => html`<tr><td>${brokerLabel(f.platform)}</td><td>${money(f.added)}</td><td>${money(f.taken)}</td></tr>` })}</div>` : ""}
    ${divBy.length ? html`<div class="card"><h2>Dividends</h2>${sortedTable({ id: "r-div", items: divBy, start: { col: 1, dir: -1 }, columns: [{ h: "Stock or fund", v: (d) => d.name }, { h: "Received", v: (d) => d.total }], row: (d) => html`<tr><td class="wrap">${d.name}</td><td>${money(d.total)}</td></tr>` })}</div>` : ""}
    <div class="card"><h2>Your stocks today</h2><p>Invested ${money(now.invested)}, value ${money(now.value)}, gain ${signed(now.gain)} (${signed(now.returnPct, percent)}), today's change ${signed(now.day)}. These are today's figures, not the figures at the end of the period.</p>
      <div class="two"><div><h3>Best 5 holdings</h3>${sortedTable({ id: "r-top", items: byReturn.slice(0, 5), start: { col: 1, dir: -1 }, columns: [{ h: "Stock", v: (h) => h.symbol }, { h: "Return", v: (h) => h.returnPct }], row: (h) => html`<tr><td>${h.symbol}</td><td>${signed(h.returnPct, percent)}</td></tr>` })}</div>
      <div><h3>Weakest 5 holdings</h3>${sortedTable({ id: "r-bottom", items: byReturn.slice(-5).reverse(), start: { col: 1, dir: 1 }, columns: [{ h: "Stock", v: (h) => h.symbol }, { h: "Return", v: (h) => h.returnPct }], row: (h) => html`<tr><td>${h.symbol}</td><td>${signed(h.returnPct, percent)}</td></tr>` })}</div></div></div>
    <p class="note">To keep a copy, press “Print or save as PDF” and choose “Save as PDF” as the printer.</p></div>`;
}
