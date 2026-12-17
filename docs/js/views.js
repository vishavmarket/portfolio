// The tabs. Each view returns HTML; buttons carry data-action names that app.js handles.
import {
  summarise, groupBy, serialKey, salePnl, taxByYear, BUCKETS, isLongTerm, financialYear, xirr, today, LTCG_EXEMPTION, dayChange,
  fundState, allSales, brokerStats, lotFlows, profitByYear, termOf, platformMoney, rankStrength, chartUrl, sectorStats, sectorsFromHistory, rankDay, nextSipDate, monthsBetween, TIERS, saleFlows,
} from "./calc.js";
import {
  html, raw, Safe, tone, money, price, whole0, price1, percent, rate, signed, date, sum, stat, button, bars, select, sortedTable, chartLink, lineChart,
} from "./ui.js";
import { state, quotes, navs, classOf, historyDays, companyName } from "./state.js";
import { stockCurve, fundCurve, fundSnapshots } from "./curve.js";
import { goalRow } from "./goals.js";
import { otherState } from "./other.js";
import { stockDividends, dividendFlows } from "./journal.js";
import { dividendsView, journalView, reportView, dividendTaxCard } from "./views_more.js";

const term = (buyDate) => (isLongTerm(buyDate, today()) ? "Long" : "Short");
const brokerLabel = (b) => b || "Not set";
const brokerNames = () => Array.from(new Set(state.ledger.lots.map((l) => l.broker))).sort();
const tierLabel = () => TIERS.find(([k]) => k === state.tier)[1];
const tierPicker = () => select("tier", state.tier, TIERS);

const otherRows = () => (state.ledger.other || []).map((o) => ({ o, s: otherState(o) }));
const otherTotals = () => { const r = otherRows(); return { invested: sum(r, (x) => x.s.invested), value: sum(r, (x) => x.s.value), n: r.length }; };

const rangePicker = () => select("chartRange", state.chartRange, [["1y", "Last year"], ["3y", "3 years"], ["all", "Everything"]]);
// Search box above a table: type part of a name and only matching rows stay. The words are matched in any order.
const hits = (query, ...fields) => {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => hay.includes(w));
};
const searchBox = (key, placeholder, shown, total) => html`<span class="search"><input type="search" data-search="${key}" value="${state[key] || ""}" placeholder="${placeholder}" aria-label="${placeholder}" autocomplete="off">${state[key] ? html`<span class="note">${shown} of ${total} match</span>` : ""}</span>`;
const brokerOnly = (value) => (value === "*" ? () => true : (b) => b === value);

function stockChart(lots) {
  const points = stockCurve(lots, state.curve, quotes(), state.chartRange);
  return lineChart("Stocks: money invested and value", points, points.length
    ? "Shares you hold today, as they were built up, using weekly closing prices. Shares already sold are not included."
    : "Press Refresh: the robot saves weekly prices for this chart on its next run.");
}

function fundChart(funds) {
  const made = fundCurve(funds, state.curve, navs(), state.chartRange);
  if (made.points.length >= 2) return lineChart("Mutual funds: money invested and value", made.points, `${made.used} of ${made.total} funds are drawn: those with transactions and a linked NAV. Add transactions to include the others.`);
  const rows = fundRows();
  const snaps = fundSnapshots(state.history, sum(rows, (r) => r.st.invested));
  return lineChart("Mutual funds: money invested and value", snaps, snaps.length >= 2
    ? "Built from the daily values saved by the robot. Import your transactions and link NAVs to see the full past."
    : "Import your fund transactions and link each fund's NAV (Mutual Funds tab). The chart then draws itself after the next Refresh.");
}

function fundRows() {
  return state.ledger.funds.map((f) => {
    const st = fundState(f, navs());
    const sipTotal = sum(f.sips, (s) => s.amount);
    return { f, st, sipTotal, sipDay: f.sips.length ? Math.min(...f.sips.map((s) => s.day ?? 99)) : null, label: `${f.house} ${f.name}`, gain: st.value - st.invested };
  });
}

// ---- Overview ----
function recentFlows() {
  const list = [...(state.ledger.flows || [])].sort((a, b) => b.date.localeCompare(a.date));
  const rows = platformMoney(state.ledger, quotes(), allSales(state.ledger)).filter((r) => r.flows);
  return html`${list.length ? html`<p>Net put into your trading accounts: <b>${money(sum(rows, (r) => r.net))}</b> (${money(sum(rows, (r) => r.added))} added, ${money(sum(rows, (r) => r.withdrawn))} taken out).</p>
      ${list.slice(0, 4).map((f) => html`<div class="split"><span>${date(f.date)} · ${brokerLabel(f.platform)}</span><span>${f.type === "Added" ? "Added" : "Taken out"} ${money(f.amount)}</span></div>`)}`
    : html`<p class="note">Record the money you put into or take out of each trading account, so returns are worked out on what you really invested.</p>`}
    <div class="row">${button("Add or withdraw money", "flow", "", "primary")}${button("Ledger", "tab", "Ledger")}</div>`;
}

function overview() {
  const q = quotes();
  const stocks = summarise(state.ledger.lots, q);
  const rows = fundRows();
  const funds = { invested: sum(rows, (r) => r.st.invested), value: sum(rows, (r) => r.st.value), day: sum(rows, (r) => r.st.day) };
  const extra = otherTotals();
  const invested = stocks.invested + funds.invested + extra.invested;
  const value = stocks.value + funds.value + extra.value;
  const alerts = state.ledger.lots.filter((l) => l.stopLoss && q[l.symbol] && q[l.symbol].price <= l.stopLoss);
  const symbols = Array.from(new Set(state.ledger.lots.map((l) => l.symbol)));
  const noPrice = symbols.filter((s) => !q[s]);
  const movers = symbols.filter((s) => q[s]?.prevClose).map((s) => ({ s, v: q[s].price / q[s].prevClose - 1 })).sort((a, b) => b.v - a.v);
  const shown = movers.length > 10 ? [...movers.slice(0, 5), ...movers.slice(-5)] : movers;
  const brokers = Array.from(groupBy(state.ledger.lots, (l) => l.broker), ([name, lots]) => [brokerLabel(name), summarise(lots, q).value]);
  const sectors = sectorStats(state.ledger.lots, q, classOf, "sector").filter((g) => g.name !== "Unclassified").sort((a, b) => b.day - a.day);
  return html`
    <div class="stats">
      ${stat("Total value", money(value), "Stocks, funds and additional investments")}
      ${stat("Invested", money(invested))}
      ${stat("Total gain", signed(value - invested), percent(invested ? (value - invested) / invested : null))}
      ${stat("Today's change", signed(stocks.day + funds.day), "Latest price against previous close")}
      ${stat("Stock XIRR", rate(stocks.xirr), "On current holdings")}
      ${stat("Booked profit", signed(sum(allSales(state.ledger), salePnl)), "All sold trades, before tax")}
    </div>
    <div class="row">${button("+ Buy a stock", "buy", "", "primary")}${button("+ Additional investment", "other", "", "")}${button("Strength (RS)", "tab", "Strength", "")}${button("Sectors today", "tab", "Sectors", "")}${button("Platform summary", "tab", "Platforms", "")}</div>
    ${Object.keys(state.prices.indices || {}).length ? html`<p class="row">${Object.entries(state.prices.indices).map(([name, i]) => html`<span><b>${name}</b> ${price(i.price)} ${i.prevClose ? signed(i.price / i.prevClose - 1, percent) : ""}</span>`)}</p>` : ""}
    ${alerts.length ? html`<div class="banner"><b>At or below stop loss:</b> ${alerts.map((l) => `${l.symbol} (${price(q[l.symbol].price)} against ${price(l.stopLoss)})`).join(", ")}</div>` : ""}
    ${noPrice.length ? html`<div class="banner"><b>No price yet:</b> ${noPrice.join(", ")}. Press Refresh. If it stays, the symbol may be misspelt (use the NSE symbol).</div>` : ""}
    <div class="row"><span class="note">Charts show</span>${rangePicker()}</div>
    <div class="two">${stockChart(state.ledger.lots)}${fundChart(state.ledger.funds)}</div>
    <div class="two">
      ${bars("Where the money is", [["Stocks", stocks.value], ["Mutual funds", funds.value], ...(extra.n ? [["Additional investments", extra.value]] : [])])}
      ${bars("Stocks by broker", brokers)}
      <div class="card"><h2>Money added and taken out</h2>${recentFlows()}</div>
      <div class="card"><h2>Today's movers</h2>${sortedTable({ id: "movers", columns: [{ h: "Stock", v: (m) => m.s }, { h: "Change", v: (m) => m.v }], items: shown, start: { col: 1, dir: -1 }, row: (m) => html`<tr><td>${m.s}</td><td>${signed(m.v, percent)}</td></tr>`, empty: "Press Refresh to fetch prices." })}</div>
      <div class="card"><h2>Sectors today</h2>${sectors.length ? html`
        ${sortedTable({ id: "ov-sectors", columns: [{ h: "Sector", v: (g) => g.name }, { h: "Today", v: (g) => g.day }], items: [...sectors.slice(0, 3), ...sectors.slice(-3).filter((g) => !sectors.slice(0, 3).includes(g))], start: { col: 1, dir: -1 }, row: (g) => html`<tr><td>${g.name}</td><td>${signed(g.day)}</td></tr>` })}
        ${button("Full ranking", "tab", "Sectors")}` : html`<p class="note">Sector data arrives after the next price update.</p>`}</div>
    </div>`;
}

// The summary at the top of Stocks, in three looks (chosen with the "Look" box, remembered on this device).
function stocksHeader(total, dayPct) {
  const todayInvested = total.invested ? total.day / total.invested : null;
  const items = [
    ["Amount invested", money(total.invested), ""], ["Current value", money(total.value), ""], ["Gain / loss", signed(total.gain), "Value minus amount invested"], ["Absolute return", signed(total.returnPct, percent), "Gain on amount invested"],
    ["Today's change (₹)", signed(total.day), "Latest price against previous close"], ["Today's change (%)", signed(dayPct, percent), "Against yesterday's value"], ["Change vs invested (%)", signed(todayInvested, percent), "Today's change on the amount invested"], ["XIRR", rate(total.xirr), total.dividends ? "Yearly return counting dates, including dividends" : "Yearly return counting dates"],
  ];
  if (total.dividends) items.push(["Dividends received", money(total.dividends), "Not part of the gain above, but counted in the XIRR"]);
  if (state.headerStyle === "strip") return html`<div class="card strip">${items.map(([label, value, tip]) => html`<div title="${tip}"><small>${label}</small><b>${value}</b></div>`)}</div>`;
  if (state.headerStyle === "tiles") return html`<div class="tiles">${items.map(([label, value, tip]) => html`<div class="card" title="${tip}"><small>${label}</small><b>${value}</b></div>`)}</div>`;
  const base = Math.max(total.value, total.invested) || 1;
  const kept = (Math.min(total.value, total.invested) / base) * 100;
  return html`<div class="hero">
    <div class="card hero-main"><small>Current value</small><b class="big">${money(total.value)}</b>
      <p class="row"><span class="pill ${tone(total.gain)}">${total.gain >= 0 ? "▲" : "▼"} ${money(Math.abs(total.gain))} · ${percent(Math.abs(total.returnPct))}</span><span class="note">on ${money(total.invested)} invested</span></p>
      <div class="meter" title="Blue is the money you put in that is still there; green or red is your gain or loss"><i class="inv" data-w="${kept}"></i><i class="${total.gain >= 0 ? "up" : "down"}" data-w="${100 - kept}"></i></div></div>
    <div class="card"><small>Today's change</small><b class="mid">${signed(total.day)}</b>
      <p class="pairs"><span>${signed(dayPct, percent)} <small>vs yesterday</small></span><span>${signed(todayInvested, percent)} <small>vs invested</small></span></p></div>
    <div class="card"><small>Yearly return</small><b class="mid">${rate(total.xirr)} <small>XIRR</small></b>
      <p class="pairs"><span>${signed(total.returnPct, percent)} <small>absolute return</small></span>${total.dividends ? html`<span>${money(total.dividends)} <small>dividends, in XIRR</small></span>` : ""}</p></div>
  </div>`;
}

// ---- Stocks ----
function stocksView() {
  const q = quotes();
  const all = state.broker === "*";
  const lots = state.ledger.lots.filter((l) => all || l.broker === state.broker);
  const total = summarise(lots, q);
  const held = new Set(lots.map((l) => l.symbol));
  const myDivs = stockDividends(state.ledger).filter((d) => (all ? true : d.broker ? d.broker === state.broker : held.has(d.symbol)));
  if (myDivs.length) { total.dividends = sum(myDivs, (d) => d.amount); total.xirr = xirr([...lotFlows(lots, q), ...dividendFlows(myDivs)]); }
  const groups = Array.from(groupBy(lots, (l) => l.symbol), ([symbol, list]) => {
    const stops = list.map((l) => l.stopLoss).filter((x) => x > 0);
    return {
      symbol, list, quote: q[symbol], sector: classOf(symbol).sector, stop: stops.length ? Math.max(...stops) : null, stops,
      serial: list.map((l) => l.serial).filter((x) => serialKey(x) !== null).sort((a, b) => serialKey(a) - serialKey(b))[0] ?? null, ...summarise(list, q),
    };
  }).map((g) => {
    const own = myDivs.filter((d) => d.symbol === g.symbol);
    if (own.length) { g.dividends = sum(own, (d) => d.amount); g.xirr = xirr([...lotFlows(g.list, q), ...dividendFlows(own)]); }
    return g;
  });
  if (!groups.some((g) => g.symbol === state.pick)) state.pick = "";
  const move = (g) => (g.quote?.prevClose ? g.quote.price / g.quote.prevClose - 1 : null);
  const fromHigh = (g) => (g.quote?.high52 ? g.quote.price / g.quote.high52 - 1 : null);
  const columns = [
    { h: "No.", asc: true, v: (g) => serialKey(g.serial), tip: "Serial number from your sheet" }, { h: "Stock", v: (g) => g.symbol }, { h: "Sector", v: (g) => g.sector }, { h: "Qty", v: (g) => g.qty }, { h: "Avg cost", v: (g) => g.invested / g.qty },
    { h: "Price", v: (g) => g.quote?.price ?? null }, { h: "Today's change (₹)", v: (g) => (g.quote?.prevClose ? g.day : null) }, { h: "Today's change (%)", v: move }, { h: "Value", v: (g) => g.value }, { h: "Gain", v: (g) => g.gain },
    { h: "Return", v: (g) => g.returnPct }, { h: "XIRR", v: (g) => g.xirr, tip: "Yearly return counting dates. Includes dividends you recorded." }, { h: "Stop loss", v: (g) => g.stop, tip: "The highest stop loss among your lots. Hover a value to see how far the price is from it." },
    { h: "52-week high", v: (g) => g.quote?.high52 ?? null, tip: "Highest price in the last 52 weeks. Hover a value to see how far the price is from it." }, { h: "Weight", v: (g) => g.value },
  ];
  const row = (g) => {
    const hit = g.stop && g.quote && g.quote.price <= g.stop;
    const main = html`<tr class="${hit ? "alert" : ""}${state.pick === g.symbol ? " picked" : ""}"><td>${g.serial ?? "—"}</td><td class="wrap"><button class="link" data-action="toggle" data-id="${g.symbol}" title="Show the lots of this stock and choose it for the buttons above">${state.open.has(g.symbol) ? "▾" : "▸"} ${g.symbol}</button><small>${g.list[0].name || companyName(g.symbol)} · ${chartLink(chartUrl(g.symbol))}</small></td>
      <td class="wrap">${g.sector}</td><td>${whole0(g.qty)}</td><td>${price1(g.invested / g.qty)}</td><td>${price1(g.quote?.price)}</td>
      <td>${g.quote?.prevClose ? signed(g.day) : "—"}</td><td>${move(g) === null ? "—" : signed(move(g), percent)}</td><td>${money(g.value)}</td><td>${signed(g.gain)}</td><td>${signed(g.returnPct, percent)}</td><td>${rate(g.xirr)}</td>
      <td class="${hit ? "flag" : ""}" title="${g.stop && g.quote ? `The price is ${percent(Math.abs(g.quote.price / g.stop - 1))} ${g.quote.price >= g.stop ? "above" : "below"} the stop loss${g.stops.length > 1 ? ` (lots have: ${g.stops.map(price1).join(", ")})` : ""}` : ""}">${g.stop ? price1(g.stop) : "—"}</td>
      <td title="${fromHigh(g) === null ? "" : `The price is ${percent(Math.abs(fromHigh(g)))} ${fromHigh(g) < 0 ? "below" : "above"} the 52-week high`}">${price1(g.quote?.high52)}</td><td>${percent(g.value / (total.value || 1))}</td></tr>`;
    if (!state.open.has(g.symbol)) return main;
    const detail = g.list.slice().sort((a, b) => a.buyDate.localeCompare(b.buyDate)).map((l) => {
      const s = summarise([l], q);
      return html`<tr class="sub"><td>${l.serial ?? ""}</td><td class="wrap">${date(l.buyDate)} · ${brokerLabel(l.broker)} · ${term(l.buyDate)} term ${button("Edit", "edit-lot", l.id)}<small>${[l.charges ? `Charges ${money(l.charges)}` : "", l.target ? `Target ${price1(l.target)}` : "", l.remarks, l.notes].filter(Boolean).join(" · ")}</small></td><td></td><td>${whole0(l.qty)}</td><td>${price1(l.price)}</td><td></td><td></td><td></td>
        <td>${money(s.value)}</td><td>${signed(s.gain)}</td><td>${signed(s.returnPct, percent)}</td><td>${rate(s.xirr)}</td>
        <td>${l.stopLoss ? price1(l.stopLoss) : ""}</td><td></td><td></td></tr>`;
    });
    return [main, ...detail];
  };
  const found = groups.filter((g) => hits(state.stockSearch, g.symbol, g.list[0].name, companyName(g.symbol), g.sector));
  const dayPct = total.value - total.day ? total.day / (total.value - total.day) : null;
  const pick = state.pick;
  const act = (label, action) => html`<button class="small" data-action="${action}" data-id="${pick}" ${pick ? "" : raw("disabled")}>${label}</button>`;
  return html`<div class="row heading"><h2>My stocks</h2><span class="row"><span class="note">${all ? "All brokers" : brokerLabel(state.broker)} · ${groups.length} stocks in ${lots.length} lots</span>
      <label class="look">Look ${select("headerStyle", state.headerStyle, [["summary", "Summary"], ["strip", "One line"], ["tiles", "Tiles"]])}</label></span></div>
    ${stocksHeader(total, dayPct)}
    <div class="card actions"><div class="row">${button("+ Buy a stock", "buy", "", "primary")}
      ${select("broker", state.broker, [["*", "All brokers"], ...brokerNames().map((b) => [b, brokerLabel(b)])])}
      <span class="sep"></span><label class="look">Work on ${select("pick", pick, [["", "Choose a stock…"], ...groups.slice().sort((a, b) => a.symbol.localeCompare(b.symbol)).map((g) => [g.symbol, `${g.symbol} · ${g.list[0].name || companyName(g.symbol)}`])])}</label>
      ${act("Buy more", "buy")}${act("Sell", "sell")}${act("Split / bonus", "corporate")}${act("Edit", "edit-stock")}${act("Edit sector", "classify")}</div></div>
    <div class="card"><div class="row">${searchBox("stockSearch", "Search a stock, company or sector…", found.length, groups.length)}</div>
      ${sortedTable({ id: "stocks", columns, items: found, empty: "No stock matches your search.", row, start: { col: 8, dir: -1 }, sticky: 2 })}
      <p class="note">Choose a stock in the list above (or open its ▸ arrow) to buy more, sell, split, edit it or change its sector. Avg cost includes buying charges where they are recorded. Prices and costs are rounded to one decimal, quantities to whole numbers. A red stop loss means the price is at or below it.</p></div>`;
}

// ---- Chart: money invested against value for your shares ----
function stockChartView() {
  const all = state.broker === "*";
  const lots = state.ledger.lots.filter((l) => all || l.broker === state.broker);
  return html`<div class="row">${select("broker", state.broker, [["*", "All brokers"], ...brokerNames().map((b) => [b, brokerLabel(b)])])}<span class="note">Chart shows</span>${rangePicker()}</div>${stockChart(lots)}`;
}

// ---- Platforms: money added and taken out, then profit and XIRR ----
function moneyCards() {
  const rows = platformMoney(state.ledger, quotes(), allSales(state.ledger));
  const has = (r) => r.flows > 0;
  const or = (r, v) => (has(r) ? v : null);
  const columns = [
    { h: "Platform", v: (r) => brokerLabel(r.name) }, { h: "Money added", v: (r) => or(r, r.added) }, { h: "Taken out", v: (r) => or(r, r.withdrawn) }, { h: "Net put in", v: (r) => or(r, r.net) },
    { h: "Shares at cost", v: (r) => r.heldCost }, { h: "Shares value", v: (r) => r.holdings }, { h: "Cash left", v: (r) => or(r, r.cash) }, { h: "Account value", v: (r) => or(r, r.equity) },
    { h: "Profit", v: (r) => or(r, r.profit) }, { h: "Return on money added", v: (r) => r.returnPct }, { h: "XIRR", v: (r) => r.xirr },
  ];
  const withMoney = rows.filter(has);
  const foot = withMoney.length > 1 ? html`<tr class="sub"><td><b>All with money recorded</b></td><td>${money(sum(withMoney, (r) => r.added))}</td><td>${money(sum(withMoney, (r) => r.withdrawn))}</td><td>${money(sum(withMoney, (r) => r.net))}</td>
    <td>${money(sum(withMoney, (r) => r.heldCost))}</td><td>${money(sum(withMoney, (r) => r.holdings))}</td><td>${money(sum(withMoney, (r) => r.cash))}</td><td>${money(sum(withMoney, (r) => r.equity))}</td><td>${signed(sum(withMoney, (r) => r.profit))}</td>
    <td>${signed(sum(withMoney, (r) => r.added) ? sum(withMoney, (r) => r.profit) / sum(withMoney, (r) => r.added) : null, percent)}</td><td></td></tr>` : "";
  return html`<div class="card"><h2>Money in each trading account</h2>
      <p class="note">Record each time you put money into a trading account or take it out (see the Ledger tab). Cash left is worked out from that money, your buys and your sales. Brokerage on interest or dividends is not tracked, so it can drift a little.</p>
      <div class="row">${button("Add or withdraw money", "flow", "", "primary")}${button("Open the ledger", "tab", "Ledger", "")}</div>
      ${sortedTable({ id: "money", columns, items: rows, foot, start: { col: 3, dir: -1 }, empty: "No trading accounts yet.",
        row: (r) => html`<tr><td>${brokerLabel(r.name)}<small>${has(r) ? `${r.flows} entries` : "No money recorded yet"}</small>${r.short ? html`<small class="flag">Buys are ${money(r.short)} more than the money recorded. Add your earlier deposits.</small>` : ""}</td>
          <td>${has(r) ? money(r.added) : "—"}</td><td>${has(r) ? money(r.withdrawn) : "—"}</td><td>${has(r) ? money(r.net) : "—"}</td><td>${money(r.heldCost)}</td><td>${money(r.holdings)}</td>
          <td>${has(r) ? money(r.cash) : "—"}</td><td>${has(r) ? money(r.equity) : "—"}</td><td>${has(r) ? signed(r.profit) : "—"}</td><td>${signed(r.returnPct, percent)}</td><td>${rate(r.xirr)}</td></tr>` })}
      <p class="note">Return on money added is profit divided by everything you added. XIRR also counts when each amount went in or came out.</p></div>`;
}

// ---- Ledger: every deposit and withdrawal, the money trail of each trading account ----
function ledgerView() {
  const flows = (state.ledger.flows || []).slice();
  const names = Array.from(new Set(flows.map((f) => f.platform || ""))).sort();
  const running = new Map();
  const after = new Map();
  for (const f of flows.slice().sort((a, b) => a.date.localeCompare(b.date))) {
    const value = (running.get(f.platform || "") || 0) + (f.type === "Added" ? f.amount : -f.amount);
    running.set(f.platform || "", value);
    after.set(f.id, value);
  }
  const shown = flows.filter((f) => state.ledgerPlatform === "*" || (f.platform || "") === state.ledgerPlatform);
  const added = sum(shown.filter((f) => f.type === "Added"), (f) => f.amount);
  const taken = sum(shown.filter((f) => f.type !== "Added"), (f) => f.amount);
  const columns = [{ h: "Date", v: (f) => f.date }, { h: "Platform", v: (f) => brokerLabel(f.platform) }, { h: "What", v: (f) => f.type }, { h: "Amount", v: (f) => (f.type === "Added" ? f.amount : -f.amount) }, { h: "Net put in so far", v: (f) => after.get(f.id) }, { h: "Note", v: (f) => f.note }, { h: "" }];
  return html`<div class="stats">${stat("Money added", money(added), `${shown.filter((f) => f.type === "Added").length} entries`)}${stat("Taken out", money(taken), `${shown.filter((f) => f.type !== "Added").length} entries`)}${stat("Net put in", money(added - taken), "Added minus taken out")}</div>
    <div class="row">${button("Add or withdraw money", "flow", "", "primary")}${select("ledgerPlatform", state.ledgerPlatform, [["*", "All platforms"], ...names.map((n) => [n, brokerLabel(n)])])}</div>
    <div class="card"><h2>Money trail</h2>${sortedTable({ id: "ledger", columns, items: shown, start: { col: 0, dir: -1 }, sticky: 1, empty: "Nothing recorded yet. Press “Add or withdraw money” each time you put money into a trading account or take it out.",
      row: (f) => html`<tr><td>${date(f.date)}</td><td>${brokerLabel(f.platform)}</td><td>${f.type === "Added" ? "Added" : "Taken out"}</td><td>${signed(f.type === "Added" ? f.amount : -f.amount)}</td><td>${money(after.get(f.id))}</td><td class="wrap">${f.note}</td><td>${button("Edit", "flow", f.id)}</td></tr>` })}
      <p class="note">“Net put in so far” is the running total for that platform up to and including the entry. The Platform summary tab uses these entries to work out cash left, profit and XIRR.</p></div>`;
}

// ---- Brokers ----
function brokersView() {
  const q = quotes();
  const sales = allSales(state.ledger).filter((s) => !s.fund);
  const stats = brokerStats(state.ledger, q, sales);
  const years = Array.from(new Set(sales.filter((s) => !s.excluded).map((s) => financialYear(s.sellDate)))).sort().reverse();
  const bookedBy = (name, year) => sum(sales.filter((s) => s.broker === name && !s.excluded && financialYear(s.sellDate) === year), salePnl);
  const all = {
    invested: sum(stats, (b) => b.invested), value: sum(stats, (b) => b.value), gain: sum(stats, (b) => b.gain), booked: sum(stats, (b) => b.booked), day: sum(stats, (b) => b.day),
  };
  const real = sales.filter((s) => !s.excluded);
  const allXirr = xirr([...state.ledger.lots.flatMap((l) => [{ date: l.buyDate, amount: -l.qty * l.price }, { date: today(), amount: l.qty * (q[l.symbol]?.price ?? l.price) }]), ...saleFlows(real), ...dividendFlows(stockDividends(state.ledger).filter((d) => d.broker))]);
  const columns = [
    { h: "Broker", v: (b) => brokerLabel(b.name) }, { h: "Invested", v: (b) => b.invested }, { h: "Value", v: (b) => b.value }, { h: "Unrealised", v: (b) => b.gain },
    { h: "Return", v: (b) => b.returnPct }, { h: "XIRR (held)", v: (b) => b.xirr }, { h: "Booked", v: (b) => b.booked }, { h: "Booked XIRR", v: (b) => b.bookedXirr },
    { h: "Total profit", v: (b) => b.total }, { h: "Overall XIRR", v: (b) => b.overallXirr }, { h: "Today", v: (b) => b.day },
  ];
  const foot = html`<tr class="sub"><td><b>All brokers</b></td><td>${money(all.invested)}</td><td>${money(all.value)}</td><td>${signed(all.gain)}</td><td>${signed(all.invested ? all.gain / all.invested : null, percent)}</td><td></td>
    <td>${signed(all.booked)}</td><td></td><td>${signed(all.gain + all.booked)}</td><td>${rate(allXirr)}</td><td>${signed(all.day)}</td></tr>`;
  const matrix = [{ h: "Broker", v: (b) => brokerLabel(b.name) }, ...years.map((y) => ({ h: `FY ${y}`, v: (b) => bookedBy(b.name, y) })), { h: "All years", v: (b) => b.booked }];
  const platforms = Array.from(groupBy(fundRows(), (r) => r.f.platform || ""), ([name, list]) => ({ name, n: list.length, invested: sum(list, (r) => r.st.invested), value: sum(list, (r) => r.st.value), day: sum(list, (r) => r.st.day) }));
  return html`
    ${moneyCards()}
    <p class="note">“Held” covers shares you still own. “Booked” covers shares you sold (mutual fund redemptions are included once you add transactions). “Overall XIRR” combines both and counts dividends you recorded for that broker. Rates from holding periods under a year can look extreme.</p>
    <div class="card"><h2>Stocks by broker</h2>${sortedTable({ id: "brokers", columns, items: stats, foot, start: { col: 8, dir: -1 },
      row: (b) => html`<tr><td>${brokerLabel(b.name)}<small>${b.lots} lots · ${b.trades} sold trades</small></td><td>${money(b.invested)}</td><td>${money(b.value)}</td><td>${signed(b.gain)}</td><td>${signed(b.returnPct, percent)}</td><td>${rate(b.xirr)}</td>
        <td>${signed(b.booked)}</td><td>${rate(b.bookedXirr)}</td><td>${signed(b.total)}</td><td>${rate(b.overallXirr)}</td><td>${signed(b.day)}</td></tr>` })}</div>
    <div class="card"><h2>Booked profit by financial year</h2>${sortedTable({ id: "broker-years", columns: matrix, items: stats, start: { col: matrix.length - 1, dir: -1 },
      row: (b) => html`<tr><td>${brokerLabel(b.name)}</td>${years.map((y) => html`<td>${signed(bookedBy(b.name, y))}</td>`)}<td>${signed(b.booked)}</td></tr>` })}</div>
    <div class="card"><h2>Mutual funds by platform</h2>${sortedTable({ id: "platforms", start: { col: 3, dir: -1 }, items: platforms,
      columns: [{ h: "Platform", v: (p) => brokerLabel(p.name) }, { h: "Funds", v: (p) => p.n }, { h: "Invested", v: (p) => p.invested }, { h: "Value", v: (p) => p.value }, { h: "Gain", v: (p) => p.value - p.invested }, { h: "Return", v: (p) => (p.invested ? p.value / p.invested - 1 : null) }, { h: "Today", v: (p) => p.day }],
      row: (p) => html`<tr><td>${brokerLabel(p.name)}</td><td>${p.n}</td><td>${money(p.invested)}</td><td>${money(p.value)}</td><td>${signed(p.value - p.invested)}</td><td>${signed(p.invested ? p.value / p.invested - 1 : null, percent)}</td><td>${signed(p.day)}</td></tr>` })}
      <p class="note">Fund XIRR per platform appears once fund transactions are added.</p></div>`;
}

// ---- Strength: how each stock is doing against the Nifty ----
function strengthView() {
  const data = state.strength.stocks || {};
  const q = quotes();
  const groups = Array.from(groupBy(state.ledger.lots, (l) => l.symbol), ([symbol, list]) => ({ symbol, m: data[symbol], sector: classOf(symbol).sector, ...summarise(list, q) }));
  const { rank, count } = rankStrength(Object.fromEntries(groups.filter((g) => g.m).map((g) => [g.symbol, g.m])));
  const have = groups.filter((g) => g.m);
  const idx = state.strength.index || {};
  const above = (price, avg) => (price && avg ? price / avg - 1 : null);
  const cell = (v) => (v === null || v === undefined ? "—" : signed(v, percent));
  const columns = [
    { h: "Stock", v: (g) => g.symbol }, { h: "Sector", v: (g) => g.sector }, { h: "Price", v: (g) => g.m?.price ?? null },
    { h: "1M", v: (g) => g.m?.r1m ?? null }, { h: "3M", v: (g) => g.m?.r3m ?? null }, { h: "6M", v: (g) => g.m?.r6m ?? null }, { h: "12M", v: (g) => g.m?.r12m ?? null },
    { h: "RS 3M", v: (g) => g.m?.rs3 ?? null }, { h: "RS 6M", v: (g) => g.m?.rs6 ?? null }, { h: "RS 12M", v: (g) => g.m?.rs12 ?? null },
    { h: "RS rank", v: (g) => rank.get(g.symbol) ?? null }, { h: "RS line", v: (g) => g.m?.rsLine ?? null },
    { h: "From 52W high", v: (g) => g.m?.from52 ?? null }, { h: "Vs 50-day", v: (g) => above(g.m?.price, g.m?.dma50) }, { h: "Vs 200-day", v: (g) => above(g.m?.price, g.m?.dma200) }, { h: "Value", v: (g) => g.value },
  ];
  const row = (g) => html`<tr><td>${g.symbol}<small>${chartLink(chartUrl(g.symbol))}</small></td><td class="wrap">${g.sector}</td><td>${price(g.m?.price)}</td>
    <td>${cell(g.m?.r1m)}</td><td>${cell(g.m?.r3m)}</td><td>${cell(g.m?.r6m)}</td><td>${cell(g.m?.r12m)}</td><td>${cell(g.m?.rs3)}</td><td>${cell(g.m?.rs6)}</td><td>${cell(g.m?.rs12)}</td>
    <td>${rank.has(g.symbol) ? `${rank.get(g.symbol)} of ${count}` : "—"}</td><td>${g.m?.rsLine || "—"}</td><td>${cell(g.m?.from52)}</td><td>${cell(above(g.m?.price, g.m?.dma50))}</td><td>${cell(above(g.m?.price, g.m?.dma200))}</td><td>${money(g.value)}</td></tr>`;
  const best = Array.from(rank).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([s]) => s);
  const worst = Array.from(rank).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([s]) => s);
  return html`${have.length ? "" : html`<div class="banner">No strength figures yet. Press Refresh: the robot calculates them from daily closing prices and they appear after its run.</div>`}
    <div class="stats">
      ${stat("Beating Nifty (3 months)", `${have.filter((g) => g.m.rs3 > 0).length} of ${have.filter((g) => g.m.rs3 !== null).length}`, idx.r3m === undefined ? "" : `Nifty 50: ${percent(idx.r3m)} over 3 months`)}
      ${stat("Above 200-day average", `${have.filter((g) => g.m.dma200 && g.m.price > g.m.dma200).length} of ${have.filter((g) => g.m.dma200).length}`)}
      ${stat("Within 10% of 52-week high", `${have.filter((g) => g.m.from52 !== null && g.m.from52 >= -0.1).length} of ${have.length}`)}
      ${stat("Strongest", best.join(", ") || "—", "Best RS score in your stocks")}
      ${stat("Weakest", worst.join(", ") || "—", "Lowest RS score in your stocks")}
    </div>
    <div class="card"><h2>Relative strength of your stocks</h2>
      <p class="note">${state.strength.asOf ? `Closing prices to ${date(state.strength.asOf)}. ` : ""}“RS 3M” is how much the stock beat the Nifty 50 over 3 months (positive means it did better). RS score blends 3, 6, 9 and 12 months, the recent months counting more, and RS rank orders only the stocks you hold. “RS line” is the stock divided by the Nifty: High means it is near its 1-year best, Rising means above its 50-day average. This is my own calculation, not a published RS rating, and stocks listed less than 6 months have no score.</p>
      ${sortedTable({ id: "strength", columns, items: groups, row, start: { col: 10, dir: 1 } })}</div>`;
}

// ---- Sectors ----
function sectorsView() {
  const q = quotes();
  const days = historyDays();
  const dates = Object.keys(days).sort();
  const live = sectorStats(state.ledger.lots, q, classOf, state.tier);
  const unclassified = Array.from(new Set(state.ledger.lots.map((l) => l.symbol))).filter((s) => classOf(s).sector === "Unclassified");
  const periods = [["today", "Latest session"], ["5", "Last 5 days"], ["20", "Last 20 days"], ["0", "Everything recorded"]];
  let groups;
  let caption;
  if (state.period === "today") {
    groups = live.map((g) => ({ name: g.name, day: g.day, value: g.value, gain: g.gain, stocks: g.stocks.map((s) => ({ symbol: s.symbol, day: s.day })) }));
    caption = "Move of the latest trading session, from current prices.";
  } else {
    const h = sectorsFromHistory(days, classOf, state.tier, Number(state.period));
    const byName = new Map(live.map((g) => [g.name, g]));
    groups = h.groups.map((g) => ({ ...g, value: byName.get(g.name)?.value ?? 0, gain: byName.get(g.name)?.gain ?? 0 }));
    caption = h.dates.length ? `Added up over ${h.dates.length} recorded days, ${date(h.dates[0])} to ${date(h.dates.at(-1))}.` : "No days recorded yet.";
  }
  const totalValue = sum(live, (g) => g.value) || 1;
  const totalDay = sum(groups, (g) => g.day);
  const ranked = groups.slice().sort((a, b) => b.day - a.day);
  const rankOf = new Map(ranked.map((g, i) => [g.name, i + 1]));
  const columns = [
    { h: "Rank", v: (g) => rankOf.get(g.name) }, { h: tierLabel(), v: (g) => g.name }, { h: "Stocks", v: (g) => g.stocks.length }, { h: "Value", v: (g) => g.value }, { h: "Weight", v: (g) => g.value },
    { h: "Move", v: (g) => g.day }, { h: "Share of move", v: (g) => (totalDay ? g.day / Math.abs(totalDay) : null) }, { h: "Move %", v: (g) => (g.value - g.day > 0 ? g.day / (g.value - g.day) : null) }, { h: "Total gain", v: (g) => g.gain },
  ];
  const row = (g) => {
    const key = `sec:${state.tier}:${g.name}`;
    const main = html`<tr><td>${rankOf.get(g.name)}</td><td class="wrap"><button class="link" data-action="toggle" data-id="${key}">${state.open.has(key) ? "▾" : "▸"} ${g.name}</button></td><td>${g.stocks.length}</td>
      <td>${money(g.value)}</td><td>${percent(g.value / totalValue)}</td><td>${signed(g.day)}</td><td>${totalDay ? signed(g.day / Math.abs(totalDay), percent) : "—"}</td>
      <td>${g.value - g.day > 0 ? signed(g.day / (g.value - g.day), percent) : "—"}</td><td>${signed(g.gain)}</td></tr>`;
    if (!state.open.has(key)) return main;
    const inner = g.stocks.slice().sort((a, b) => b.day - a.day).map((s) => html`<tr class="sub"><td></td><td class="wrap">${s.symbol}${chartLink(chartUrl(s.symbol))}${g.name === "Unclassified" ? html` ${button("Set sector", "classify", s.symbol)}` : ""}</td><td></td><td></td><td></td><td>${signed(s.day)}</td><td></td><td></td><td></td></tr>`);
    return [main, ...inner];
  };
  // best and worst sector of each recorded day
  const dayRows = dates.map((d) => { const r = rankDay(days[d], classOf, state.tier); return { d, r, total: sum(r, (g) => g.day), best: r[0], worst: r.at(-1) }; });
  const dayCols = [{ h: "Date", v: (x) => x.d }, { h: "Portfolio move", v: (x) => x.total }, { h: "Best", v: (x) => x.best?.day ?? null }, { h: "Worst", v: (x) => x.worst?.day ?? null }, { h: "Sectors up / down", v: (x) => x.r.filter((g) => g.day > 0).length }];
  const dayRow = (x) => {
    const key = `day:${state.tier}:${x.d}`;
    const main = html`<tr><td><button class="link" data-action="toggle" data-id="${key}">${state.open.has(key) ? "▾" : "▸"} ${date(x.d)}</button></td><td>${signed(x.total)}</td>
      <td class="wrap">${x.best?.name}<small>${signed(x.best?.day)}</small></td><td class="wrap">${x.worst?.name}<small>${signed(x.worst?.day)}</small></td><td>${x.r.filter((g) => g.day > 0).length} / ${x.r.filter((g) => g.day < 0).length}</td></tr>`;
    if (!state.open.has(key)) return main;
    return [main, ...x.r.map((g, i) => html`<tr class="sub"><td>#${i + 1}</td><td>${signed(g.day)}</td><td class="wrap">${g.name}</td><td></td><td></td></tr>`)];
  };
  const fundsDay = sum(fundRows(), (r) => r.st.day);
  return html`<div class="row">${tierPicker()}${select("period", state.period, periods)}<span class="note">${caption}</span></div>
    ${unclassified.length ? html`<div class="banner">${unclassified.length} of your stocks are not in your classification file${state.classes.file ? html` (${state.classes.file}, ${Object.keys(state.classes.stocks).length} stocks)` : html` (no file found)`}: ${unclassified.slice(0, 12).join(", ")}${unclassified.length > 12 ? "…" : ""}. Add them to the file (see the Help tab) or use “Set sector” on the Unclassified row.</div>` : ""}
    <div class="stats">${stat("Portfolio move", signed(totalDay), "Stocks only")}${stat("Biggest contributor", ranked[0] ? html`${ranked[0].name}` : "—", ranked[0] ? signed(ranked[0].day) : "")}${stat("Biggest drag", ranked.at(-1) && ranked.at(-1).day < 0 ? html`${ranked.at(-1).name}` : "—", ranked.at(-1) && ranked.at(-1).day < 0 ? signed(ranked.at(-1).day) : "")}${stat("Mutual funds today", signed(fundsDay), "Not part of sectors")}</div>
    <div class="two">${bars(`Where the money is (${tierLabel().toLowerCase()})`, live.map((g) => [g.name, g.value]))}
      <div class="card"><h2>Ranking</h2>${sortedTable({ id: `sectors-${state.tier}`, columns, items: groups, row, start: { col: 5, dir: -1 }, empty: "No data yet." })}</div></div>
    <div class="card"><h2>Day by day</h2><p class="note">Recorded each evening by the price robot. Sectors always come from your classification file, so changing the file also changes the past days. Click a date for the full ranking of that day.</p>
      ${sortedTable({ id: `days-${state.tier}`, columns: dayCols, items: dayRows, row: dayRow, start: { col: 0, dir: -1 }, empty: "Nothing recorded yet. The first day appears after the next price update." })}</div>`;
}

// ---- Mutual funds ----
// One block of the sheet's "MF Plan Summary": groups that open into smaller groups, with their share of the total.
function treeRows(id, items, levels, value, grand, fmt, sortKeys, depth = 0, path = "") {
  const groups = Array.from(groupBy(items, levels[depth]), ([key, list]) => ({ key, list, total: value(list) }))
    .sort((a, b) => (sortKeys ? String(a.key).localeCompare(String(b.key), undefined, { numeric: true }) : b.total - a.total));
  return groups.flatMap((g) => {
    const open = state.open.has(`${id}${path}/${g.key}`);
    const more = depth + 1 < levels.length;
    const label = g.key === "" || g.key === undefined ? "Not set" : g.key;
    const row = html`<tr class="lvl${depth}"><td class="wrap">${more ? html`<button class="link" data-action="toggle" data-id="${id}${path}/${g.key}">${open ? "▾" : "▸"} ${label}</button>` : label}</td><td>${fmt(g.total)}</td><td>${percent(g.total / (grand || 1))}</td></tr>`;
    return [row, ...(more && open ? treeRows(id, g.list, levels, value, grand, fmt, sortKeys, depth + 1, `${path}/${g.key}`) : [])];
  });
}

function summaryBlock(id, title, items, levels, { value = (list) => sum(list, (x) => x.amount), fmt = money, head = "Per month", sortKeys = false, extra = "" } = {}) {
  const grand = value(items);
  return html`<div class="card"><h2>${title}</h2>${items.length ? html`<div class="scroll"><table><thead><tr><th>${""}</th><th>${head}</th><th>Share</th></tr></thead>
    <tbody>${treeRows(id, items, levels, value, grand, fmt, sortKeys)}<tr class="sub"><td><b>Total</b></td><td><b>${fmt(grand)}</b></td><td>100%</td></tr></tbody></table></div>${extra}` : html`<p class="note">Nothing to show yet.</p>`}</div>`;
}

function fundData() {
  const rows = fundRows();
  const sips = rows.flatMap((r) => r.f.sips.map((s, i) => ({
    ...s, i, fundId: r.f.id, fund: r.label, house: r.f.house, category: r.f.category || "Other", platform: r.f.platform || "", next: s.day ? nextSipDate(s.day) : null,
  })).filter((s) => s.amount > 0));
  return { rows, sips, sipTotal: sum(sips, (s) => s.amount), target: state.ledger.settings.sipTarget };
}

function dueCard(rows) {
  const due = rows.filter((r) => r.st.mode === "transactions" && r.f.schemeCode && r.f.sips.some((s) => s.day && s.day <= Number(today().slice(8)) && !(r.f.txns || []).some((t) => t.type === "SIP" && t.date.slice(0, 7) === today().slice(0, 7))));
  return due.length ? html`<div class="card"><h2>SIPs to record this month</h2>${due.map((r) => html`<div class="split"><span>${r.label}: ${money(r.sipTotal)}</span>${button("Record", "record-sip", r.f.id)}</div>`)}</div>` : "";
}

// ---- My MF: every fund, with value, return and XIRR ----
function fundsView() {
  const { rows, sips, sipTotal, target } = fundData();
  const platforms = Array.from(new Set(rows.map((r) => r.f.platform || ""))).sort();
  const shown = state.fundPlatform === "*" ? rows : rows.filter((r) => (r.f.platform || "") === state.fundPlatform);
  const totalValue = sum(shown, (r) => r.st.value) || 1;
  const found = shown.filter((r) => hits(state.fundSearch, r.label, r.f.house, r.f.name, r.f.category, r.f.platform));
  const invested = sum(rows, (r) => r.st.invested);
  const value = sum(rows, (r) => r.st.value);
  const planned = sum(rows, (r) => r.f.plan || 0);
  const avg = (key) => { const v = rows.map((r) => r.f[key]).filter((x) => x !== null && x !== undefined); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const nextDate = sips.filter((s) => s.next).map((s) => s.next).sort()[0];
  const sheetOnly = rows.filter((r) => r.st.mode === "sheet" && r.st.value > 0).length;
  const xirrOf = (r) => (r.st.mode === "transactions" ? r.st.xirr : r.f.sheetXirr === null ? null : r.f.sheetXirr / 100);
  const days = (r) => r.f.sips.map((s) => s.day).filter(Boolean).sort((a, b) => a - b);
  const columns = [
    { h: "Fund", v: (r) => r.label }, { h: "Platform", v: (r) => r.f.platform || "Not set" }, { h: "Category", v: (r) => r.f.category }, { h: "SIP", v: (r) => r.sipTotal || null },
    { h: "SIP day", v: (r) => days(r)[0] ?? null }, { h: "Since", v: (r) => r.st.first || null },
    { h: "Invested", v: (r) => r.st.invested }, { h: "Value", v: (r) => r.st.value }, { h: "Gain", v: (r) => r.gain }, { h: "Return", v: (r) => (r.st.invested ? r.st.value / r.st.invested - 1 : null) },
    { h: "XIRR", v: xirrOf }, { h: "Weight", v: (r) => r.st.value }, { h: "" },
  ];
  const fundRow = (r) => html`<tr><td class="wrap">${r.label}<small>${r.st.mode === "transactions" ? "from your transactions" : r.st.nav ? `NAV ${price(r.st.nav)}, ${date(r.st.navDate)}` : r.f.schemeCode ? "Awaiting NAV: press Refresh" : "value from sheet"}</small></td>
    <td>${r.f.platform || "Not set"}</td><td class="wrap">${r.f.category}</td><td>${r.sipTotal ? money(r.sipTotal) : "—"}</td><td>${days(r).length ? days(r).join(", ") : "—"}</td>
    <td>${date(r.st.first)}<small>${r.st.first ? `${monthsBetween(r.st.first)} months` : ""}</small></td>
    <td>${money(r.st.invested)}${r.st.mode === "transactions" ? html`<small>sheet said ${money(r.f.invested)}</small>` : ""}</td><td>${money(r.st.value)}</td><td>${signed(r.gain)}</td>
    <td>${signed(r.st.invested ? r.st.value / r.st.invested - 1 : null, percent)}</td><td>${rate(xirrOf(r))}<small>${r.st.mode === "transactions" ? "" : "from sheet"}</small></td><td>${percent(r.st.value / totalValue)}</td>
    <td>${button("Transactions", "txns", r.f.id)} ${button(r.f.schemeCode ? "Relink" : "Link NAV", "link-fund", r.f.id)} ${button("Invest", "invest", r.f.id)} ${button("Redeem", "redeem", r.f.id)} ${button("Edit", "edit-fund", r.f.id)}</td></tr>`;
  return html`<div class="row">${button("+ Add fund", "add-fund", "", "primary")}${button("Import transactions", "import-txns", "", "")}${button("Update from sheet", "refresh-funds", "", "")}${rangePicker()}</div>
    <div class="stats">${stat("Funds", String(rows.length), `${rows.filter((r) => r.sipTotal).length} with a SIP`)}${stat("Invested", money(invested))}${stat("Value", money(value), `Gain ${money(value - invested)}`)}
      ${stat("Return", signed(invested ? value / invested - 1 : null, percent))}${stat("Monthly SIPs", money(sipTotal), nextDate ? `Next on ${date(nextDate)}` : "")}
      ${stat("Planned SIP (future plan)", planned ? money(planned) : "—", target ? `Target ${money(target)}` : "")}${stat("Average 3 year return", avg("threeYr") === null ? "—" : `${price(avg("threeYr"))}%`, "Figures typed in your sheet")}
      ${stat("Average 5 year return", avg("fiveYr") === null ? "—" : `${price(avg("fiveYr"))}%`, "Figures typed in your sheet")}${stat("Today", signed(sum(rows, (r) => r.st.day)))}</div>
    ${state.ledger.version < 2 ? html`<div class="banner">Fund dates (SIP start, revised date, returns) are missing. Press “Update from sheet” and choose your sheet again. Nothing you entered here is lost.</div>` : ""}
    ${sheetOnly ? html`<div class="banner">${sheetOnly} funds still use the figures typed in your sheet. Add their transactions (Import transactions) for exact units, XIRR and tax. “Link NAV” makes a fund update daily meanwhile.</div>` : ""}
    ${dueCard(rows)}
    ${fundChart(state.ledger.funds)}
    <div class="card"><div class="row heading"><h2>My MF</h2>${select("fundPlatform", state.fundPlatform, [["*", "All platforms"], ...platforms.map((p) => [p, p || "Not set"])])}<span class="note">${shown.length} funds · ${money(sum(shown, (r) => r.st.value))}</span></div>
      <div class="row">${searchBox("fundSearch", "Search a fund, fund house, category or platform…", found.length, shown.length)}</div>
      ${sortedTable({ id: "funds", columns, items: found, empty: "No fund matches your search.", row: fundRow, start: { col: 6, dir: -1 }, sticky: 1 })}</div>`;
}

// ---- Active SIPs: every running SIP, editable ----
function sipsView() {
  const { rows, sips, sipTotal, target } = fundData();
  const platforms = Array.from(new Set(sips.map((s) => s.platform))).sort();
  const shown = (state.sipPlatform === "*" ? sips : sips.filter((s) => s.platform === state.sipPlatform)).filter((s) => hits(state.sipSearch, s.fund, s.category, s.platform));
  const upcoming = sips.filter((s) => s.next).sort((a, b) => a.next.localeCompare(b.next));
  const planned = sum(rows, (r) => r.f.plan || 0);
  const byDay = Array.from(groupBy(shown.filter((s) => s.day), (s) => s.day), ([day, list]) => ({ day, list, amount: sum(list, (s) => s.amount), next: nextSipDate(day) }));
  const columns = [
    { h: "Day", v: (s) => s.day }, { h: "Fund", v: (s) => s.fund }, { h: "Platform", v: (s) => s.platform || "Not set" }, { h: "Category", v: (s) => s.category }, { h: "Amount", v: (s) => s.amount },
    { h: "Started", v: (s) => s.start || null }, { h: "Revised", v: (s) => s.revised || null }, { h: "Next date", v: (s) => s.next }, { h: "Running", v: (s) => (s.start ? monthsBetween(s.start) : null) }, { h: "" },
  ];
  return html`<div class="row">${button("+ Add SIP", "add-sip", "", "primary")}${select("sipPlatform", state.sipPlatform, [["*", "All platforms"], ...platforms.map((p) => [p, p || "Not set"])])}${searchBox("sipSearch", "Search a fund or category…", shown.length, sips.length)}</div>
    <div class="stats">${stat("Active SIPs", String(sips.length), `${new Set(sips.map((s) => s.fundId)).size} funds`)}${stat("Every month", money(sipTotal), target ? `Target ${money(target)}: ${sipTotal >= target ? `${money(sipTotal - target)} above` : `${money(target - sipTotal)} to add`}` : "")}
      ${stat("Next SIP", upcoming[0] ? date(upcoming[0].next) : "—", upcoming[0] ? `${money(upcoming[0].amount)} · ${upcoming[0].fund}` : "")}${stat("Planned SIP (future plan)", planned ? money(planned) : "—", "From the Future plan column of your sheet")}</div>
    ${dueCard(rows)}
    <div class="card"><div class="row heading"><h2>Active SIPs</h2><span class="note">${shown.length} SIPs · ${money(sum(shown, (s) => s.amount))} a month</span></div>
      ${sortedTable({ id: "sips", items: shown, columns, start: { col: 0, dir: 1 }, empty: "No SIPs yet. Press “+ Add SIP”.", sticky: 1,
        row: (s) => html`<tr><td>${s.day ?? "—"}</td><td class="wrap">${s.fund}</td><td>${s.platform || "Not set"}</td><td class="wrap">${s.category}</td><td>${money(s.amount)}</td><td>${date(s.start)}</td><td>${date(s.revised)}</td><td>${date(s.next)}</td>
          <td>${s.start ? `${monthsBetween(s.start)} months` : "—"}</td><td>${button("Edit", "edit-sip", `${s.fundId}|${s.i}`)}</td></tr>` })}
      <p class="note">Press Edit to change the amount, the date of the month or the dates, or to stop a SIP. Changing the amount sets the “Revised” date to today unless you enter one.</p></div>
    <div class="card"><h2>SIP calendar</h2>${sortedTable({ id: "sip-days", items: byDay, start: { col: 0, dir: 1 }, empty: "No SIPs with a date.",
      columns: [{ h: "Day", v: (d) => d.day }, { h: "Next", v: (d) => d.next }, { h: "Amount", v: (d) => d.amount }, { h: "Funds", v: (d) => d.list.map((x) => x.fund).sort().join(", ") }],
      row: (d) => html`<tr><td>${d.day}</td><td>${date(d.next)}</td><td>${money(d.amount)}</td><td class="wrap">${d.list.map((s) => s.fund).join(", ")}</td></tr>` })}</div>`;
}

// ---- Summary: the tables of your sheet's "MF Plan Summary" ----
function fundSummaryView() {
  const { rows, sips, sipTotal, target } = fundData();
  const main = (r) => r.f.category.split("/")[0] || "Other";
  const groupBars = (title, key) => bars(title, Array.from(groupBy(rows, key), ([k, list]) => [k, sum(list, (r) => r.st.value)]));
  const sipBlock = (id, title, levels, opts) => summaryBlock(id, title, sips.map((s) => ({ ...s, day: s.day ? `Day ${String(s.day).padStart(2, "0")}` : "No date" })), levels, opts);
  return html`<h2 class="section">Summary, as in your sheet</h2>
    <div class="two">
      ${sipBlock("mf-house", "Fund house wise: monthly SIP", [(s) => s.house, (s) => s.fund])}
      ${sipBlock("mf-date", "Date wise: monthly SIP", [(s) => s.day, (s) => s.house, (s) => s.fund], { sortKeys: true })}
      ${sipBlock("mf-cat", "Category wise: monthly SIP", [(s) => s.category, (s) => s.house, (s) => s.fund])}
      ${sipBlock("mf-platform", "Platform wise: monthly SIP", [(s) => s.platform, (s) => s.fund], { extra: target ? html`<p class="note">Target ${money(target)} a month: ${sipTotal >= target ? `reached, ${money(sipTotal - target)} above` : `${money(target - sipTotal)} still to add`}.</p>` : "" })}
      ${sipBlock("mf-fund", "Fund wise: monthly SIP", [(s) => s.fund, (s) => s.category])}
      ${summaryBlock("mf-value", "Category wise: current value", rows.map((r) => ({ category: r.f.category || "Other", house: r.f.house, fund: r.label, amount: r.st.value })), [(x) => x.category, (x) => x.house, (x) => x.fund], { head: "Current value" })}
      ${summaryBlock("mf-count", "Number of funds by category", rows.map((r) => ({ category: r.f.category || "Other", fund: r.label, amount: 1 })), [(x) => x.category, (x) => x.fund], { value: (list) => list.length, fmt: (n) => String(n), head: "Funds" })}
    </div>
    <div class="two">${groupBars("By type", main)}${groupBars("By category", (r) => r.f.category)}${groupBars("By fund house", (r) => r.f.house)}${groupBars("By platform", (r) => r.f.platform || "")}</div>
    <div class="card"><h2>SIP dates and returns from your sheet</h2><p class="note">3 and 5 year returns are the figures typed in your sheet and do not update.</p>${sortedTable({ id: "fund-dates", items: rows, start: { col: 0, dir: 1 },
      columns: [{ h: "Fund", v: (r) => r.label }, { h: "SIP started", v: (r) => r.f.sipStart || null }, { h: "Revised", v: (r) => r.f.sipRevised || null }, { h: "3Y", v: (r) => r.f.threeYr }, { h: "5Y", v: (r) => r.f.fiveYr }, { h: "Planned SIP", v: (r) => r.f.plan }],
      row: (r) => html`<tr><td class="wrap">${r.label}</td><td>${date(r.f.sipStart)}</td><td>${date(r.f.sipRevised)}</td><td>${r.f.threeYr === null ? "—" : `${price(r.f.threeYr)}%`}</td><td>${r.f.fiveYr === null ? "—" : `${price(r.f.fiveYr)}%`}</td><td>${r.f.plan ? money(r.f.plan) : "—"}</td></tr>` })}</div>`;
}

// ---- Additional investments: deposits, PPF, EPF, NPS, gold, property ----
function additionalView() {
  const list = otherRows();
  const t = otherTotals();
  const soon = list.filter((x) => x.s.daysLeft !== null && x.s.daysLeft >= 0 && x.s.daysLeft <= 90);
  const columns = [
    { h: "Name", v: (x) => x.o.name }, { h: "Type", v: (x) => x.o.kind }, { h: "Held with", v: (x) => x.o.institution }, { h: "Invested", v: (x) => x.s.invested }, { h: "Value", v: (x) => x.s.value }, { h: "Gain", v: (x) => x.s.gain },
    { h: "Return", v: (x) => x.s.returnPct }, { h: "Rate", v: (x) => x.o.rate || null }, { h: "Started", v: (x) => x.o.start || null }, { h: "Matures", v: (x) => x.o.maturity || null }, { h: "At maturity", v: (x) => x.s.atMaturity }, { h: "" },
  ];
  return html`<div class="row">${button("+ Add investment", "other", "", "primary")}</div>
    <div class="stats">${stat("Invested", money(t.invested), `${t.n} investments`)}${stat("Value", money(t.value))}${stat("Gain", signed(t.value - t.invested), percent(t.invested ? t.value / t.invested - 1 : null))}${stat("Maturing in 90 days", String(soon.length), soon.length ? soon.map((x) => x.o.name).join(", ") : "")}</div>
    <div class="card"><h2>Additional investments</h2>${sortedTable({ id: "other", columns, items: list, start: { col: 4, dir: -1 }, sticky: 1, empty: "Nothing here yet. Press “+ Add investment” for a fixed deposit, PPF, EPF, NPS, gold or anything else outside shares and mutual funds.",
      row: ({ o, s }) => html`<tr><td class="wrap">${o.name}<small>${o.note}</small></td><td>${o.kind}</td><td class="wrap">${o.institution}</td><td>${money(s.invested)}</td><td>${money(s.value)}${s.estimated ? html`<small>worked out from the rate</small>` : ""}</td><td>${signed(s.gain)}</td><td>${signed(s.returnPct, percent)}</td>
        <td>${o.rate ? `${price(o.rate)}%` : "—"}</td><td>${date(o.start)}</td><td>${date(o.maturity)}${s.daysLeft === null ? "" : html`<small class="${s.matured ? "flag" : ""}">${s.matured ? "matured" : `in ${s.daysLeft} days`}</small>`}</td><td>${s.atMaturity ? money(s.atMaturity) : "—"}</td><td>${button("Edit", "other", o.id)}</td></tr>` })}
      <p class="note">Type the current value yourself, or leave it empty and enter the rate and start date: the value is then worked out (fixed deposits with interest every quarter, others once a year).</p></div>
    ${list.length > 1 ? bars("By type", Array.from(groupBy(list, (x) => x.o.kind), ([k, v]) => [k, sum(v, (x) => x.s.value)])) : ""}`;
}

// ---- Sold ----
function soldView() {
  const sales = allSales(state.ledger);
  const years = Array.from(new Set(sales.map((s) => financialYear(s.sellDate)))).sort().reverse();
  const brokers = Array.from(new Set(sales.map((s) => s.broker))).sort();
  const list = sales.filter((s) => (!state.year || financialYear(s.sellDate) === state.year) && brokerOnly(state.soldBroker)(s.broker) && hits(state.soldSearch, s.name, s.symbol, s.strategy, s.note));
  const real = list.filter((s) => !s.excluded);
  const ret = (s) => (s.excluded ? null : (s.sellPrice - s.buyPrice) / s.buyPrice);
  const x = (s) => (s.excluded ? null : xirr(saleFlows([s])));
  const charges = (s) => (s.buyCharges || 0) + (s.sellCharges || 0);
  const bought = (s) => (s.excluded ? null : s.qty * s.buyPrice);
  const received = (s) => (s.excluded ? null : s.qty * s.sellPrice);
  const totalBought = sum(real, (s) => s.qty * s.buyPrice);
  const totalReceived = sum(real, (s) => s.qty * s.sellPrice);
  const columns = [
    { h: "No.", asc: true, v: (s) => serialKey(s.serial) }, { h: "Name", v: (s) => s.name }, { h: "Qty", v: (s) => s.qty }, { h: "Buy", v: (s) => s.buyPrice, tip: "Per share, after charges where recorded" }, { h: "Sell", v: (s) => s.sellPrice, tip: "Per share, after charges where recorded" },
    { h: "Bought", v: (s) => s.buyDate }, { h: "Sold", v: (s) => s.sellDate }, { h: "Term", v: (s) => (isLongTerm(s.buyDate, s.sellDate) ? "Long" : "Short") },
    { h: "Amount invested", v: bought, tip: "Quantity × buy price" }, { h: "Amount received", v: received, tip: "Quantity × sell price: what you get in your account after selling charges" },
    { h: "Profit / loss", v: (s) => (s.excluded ? null : salePnl(s)) }, { h: "Return", v: ret }, { h: "XIRR", v: x }, { h: "Charges", v: charges }, { h: "Broker", v: (s) => s.broker }, { h: "" },
  ];
  const foot = html`<tr class="sub"><td></td><td><b>Total</b> (${real.length} trades)</td><td></td><td></td><td></td><td></td><td></td><td></td><td><b>${money(totalBought)}</b></td><td><b>${money(totalReceived)}</b></td><td><b>${signed(sum(real, salePnl))}</b></td><td>${signed(totalBought ? sum(real, salePnl) / totalBought : null, percent)}</td><td>${rate(xirr(saleFlows(real)))}</td><td>${money(sum(real, charges))}</td><td></td><td></td></tr>`;
  return html`<div class="row">${select("year", state.year, [["", "All years"], ...years.map((y) => [y, `FY ${y}`])])}${select("soldBroker", state.soldBroker, [["*", "All brokers"], ...brokers.map((b) => [b, brokerLabel(b)])])}
      ${searchBox("soldSearch", "Search a sold stock…", list.length, sales.length)}<span class="note">${list.length} trades${state.soldSearch ? " (totals below follow the search)" : ""}</span></div>
    <div class="stats">${stat("Amount invested", money(totalBought), "Quantity × buy price")}${stat("Amount received", money(totalReceived), "Quantity × sell price, after charges")}${stat("Profit / loss", signed(sum(real, salePnl)), percent(totalBought ? sum(real, salePnl) / totalBought : null))}${stat("Charges paid", money(sum(real, charges)), "Buying and selling")}</div>
    <div class="card">${sortedTable({ id: "sold", columns, items: list, foot, start: { col: 6, dir: -1 }, sticky: 2,
      row: (s) => html`<tr><td>${s.serial ?? "—"}</td><td class="wrap">${s.name}<small>${s.note || s.strategy}</small></td><td>${whole0(s.qty)}</td><td>${price1(s.buyPrice)}</td><td>${price1(s.sellPrice)}</td><td>${date(s.buyDate)}</td><td>${date(s.sellDate)}</td>
        <td>${isLongTerm(s.buyDate, s.sellDate) ? "Long" : "Short"}</td><td>${s.excluded ? "—" : money(bought(s))}</td><td>${s.excluded ? "—" : money(received(s))}</td><td>${s.excluded ? "Not counted" : signed(salePnl(s))}</td><td>${s.excluded ? "—" : signed(ret(s), percent)}</td><td>${s.excluded ? "—" : rate(x(s))}</td>
        <td>${charges(s) ? money(charges(s)) : "—"}</td><td>${brokerLabel(s.broker)}</td><td>${s.fund ? "" : button("Edit", "edit-sale", s.id)}</td></tr>` })}
      <p class="note">Buy and Sell prices are per share and already include charges where they are recorded. Amount received is quantity × sell price. Press Edit on a trade to change charges, or to type the price after charges directly.</p></div>
    ${bars("Profit by broker", Array.from(groupBy(list, (s) => s.broker), ([k, v]) => [brokerLabel(k), sum(v, salePnl)]))}`;
}

// ---- Tax ----
function taxPage(part) {
  const everything = allSales(state.ledger);
  const pick = { all: () => true, shares: (s) => !s.fund, funds: (s) => s.fund }[part];
  const all = everything.filter(pick);
  const label = { all: "shares and funds", shares: "shares", funds: "mutual funds" }[part];
  const rows = taxByYear(all, state.ledger.settings.slabRate);
  const columns = [{ h: "Year", v: (t) => t.year }, { h: "Short-term profit", v: (t) => t.shortProfit }, { h: "Long-term profit", v: (t) => t.longProfit }, { h: "Loss set off", v: (t) => t.setOff },
    { h: "Short-term taxable", v: (t) => t.shortTaxable }, { h: "Long-term taxable", v: (t) => t.longTaxable }, { h: "Exemption used", v: (t) => t.exemption },
    { h: "Tax on short term", v: (t) => t.shortTax }, { h: "Tax on long term", v: (t) => t.longTax }, { h: "Cess (4%)", v: (t) => t.cess }, { h: "Total tax", v: (t) => t.tax }, { h: "After tax", v: (t) => t.profit - t.tax }, { h: "Loss carried forward", v: (t) => t.carry }];
  const mine = all.filter((s) => brokerOnly(state.fyBroker)(s.broker));
  const byYear = profitByYear(mine);
  const yearRows = byYear.years.map((y) => ({ year: y, st: sum(byYear.rows, (r) => r.byYear[y].st), lt: sum(byYear.rows, (r) => r.byYear[y].lt), n: sum(byYear.rows, (r) => r.byYear[y].n) }));
  const perBroker = profitByYear(all, (s) => s.broker);
  const flat = perBroker.rows.flatMap((r) => perBroker.years.map((y) => ({ broker: r.key, year: y, ...r.byYear[y] }))).filter((r) => r.n);
  const pairs = [
    { h: "Financial year", v: (t) => t.year }, { h: "Short term", v: (t) => t.st }, { h: "Long term", v: (t) => t.lt }, { h: "Total profit", v: (t) => t.st + t.lt }, { h: "Trades", v: (t) => t.n },
  ];
  const plain = (t) => html`<td>${signed(t.st)}</td><td>${signed(t.lt)}</td><td><b>${signed(t.st + t.lt)}</b></td><td>${t.n}</td>`;
  const summary = html`<div class="card"><h2>Profit by financial year: ${label}</h2>
      <div class="row">${select("fyBroker", state.fyBroker, [["*", part === "funds" ? "All platforms" : "All brokers and platforms"], ...Array.from(new Set(all.map((s) => s.broker))).sort().map((b) => [b, brokerLabel(b)])])}</div>
      ${sortedTable({ id: "fy", columns: pairs, items: yearRows, start: { col: 0, dir: -1 }, empty: "No sales yet.",
        foot: yearRows.length > 1 ? html`<tr class="sub"><td><b>All years</b></td><td>${signed(sum(yearRows, (t) => t.st))}</td><td>${signed(sum(yearRows, (t) => t.lt))}</td><td><b>${signed(sum(yearRows, (t) => t.st + t.lt))}</b></td><td>${sum(yearRows, (t) => t.n)}</td></tr>` : "",
        row: (t) => html`<tr><td>FY ${t.year}</td>${plain(t)}</tr>` })}
      <p class="note">Short term means held 12 months or less. Debt funds taxed at your slab rate count as short term. Trades left out of profit (such as the Tata Motors DVR corporate action) are not counted.</p></div>
    <div class="card"><h2>Profit by ${part === "funds" ? "platform" : "broker"} and financial year</h2>
      ${sortedTable({ id: "fy-broker", columns: [{ h: part === "funds" ? "Platform" : "Broker", v: (t) => brokerLabel(t.broker) }, ...pairs], items: flat, start: { col: 1, dir: -1 }, empty: "No sales yet.",
        row: (t) => html`<tr><td>${brokerLabel(t.broker)}</td><td>FY ${t.year}</td>${plain(t)}</tr>` })}</div>`;
  return html`${summary}<div class="card"><h2>Estimated tax${part === "all" ? "" : `: ${label} alone`}</h2>${part === "all" ? "" : html`<p class="note">The yearly exemption of ${money(LTCG_EXEMPTION)} is shared by shares and funds, so this part is shown as if it stood alone. The Total tab has the combined figure to rely on.</p>`}${sortedTable({ id: `tax-${part}`, columns, items: rows, start: { col: 0, dir: -1 }, empty: "No sales yet.",
      foot: rows.length > 1 ? html`<tr class="sub"><td><b>All years</b></td><td>${signed(sum(rows, (t) => t.shortProfit))}</td><td>${signed(sum(rows, (t) => t.longProfit))}</td><td>${money(sum(rows, (t) => t.setOff))}</td><td>${money(sum(rows, (t) => t.shortTaxable))}</td><td>${money(sum(rows, (t) => t.longTaxable))}</td><td>${money(sum(rows, (t) => t.exemption))}</td><td>${money(sum(rows, (t) => t.shortTax))}</td><td>${money(sum(rows, (t) => t.longTax))}</td><td>${money(sum(rows, (t) => t.cess))}</td><td><b>${money(sum(rows, (t) => t.tax))}</b></td><td>${money(sum(rows, (t) => t.profit - t.tax))}</td><td></td></tr>` : "",
      row: (t) => html`<tr><td>FY ${t.year}</td><td>${signed(t.shortProfit)}</td><td>${signed(t.longProfit)}</td><td>${t.setOff ? money(t.setOff) : "—"}</td><td>${money(t.shortTaxable)}</td><td>${money(t.longTaxable)}</td><td>${money(t.exemption)}</td><td>${money(t.shortTax)}</td><td>${money(t.longTax)}</td><td>${money(t.cess)}</td><td><b>${money(t.tax)}</b></td><td>${money(t.profit - t.tax)}</td><td>${t.carry ? money(t.carry) : "—"}</td></tr>` })}
    <h3>How each year was worked out</h3>
    ${rows.length ? rows.map((t) => html`<p><b>FY ${t.year}.</b> Short-term profit ${money(t.shortProfit)}, long-term profit ${money(t.longProfit)}.
      ${t.moves.map((m) => html` A loss of ${money(m.amount)} in ${BUCKETS[m.from]} is set off against gains in ${BUCKETS[m.to]}.`)}
      ${t.carryLong ? html` A long-term loss of ${money(t.carryLong)} cannot be set against short-term gains, so it is carried forward for up to 8 years.` : ""}${t.carryShort ? html` A short-term loss of ${money(t.carryShort)} is left after set-off and carried forward.` : ""}
      Taxable: short term ${money(t.shortTaxable)} (tax ${money(t.shortTax)}), long term ${money(t.longTaxable)} after the ${money(t.exemption)} exemption (tax ${money(t.longTax)}). With 4% cess ${money(t.cess)}, <b>total tax ${money(t.tax)}</b>.</p>`) : ""}
    </div>
    ${part === "funds" ? "" : dividendTaxCard()}
    ${part !== "all" ? "" : html`<div class="card"><h2>How this is estimated</h2><p>Equity: short term (12 months or less) at 20%; long term at 12.5% above ${money(LTCG_EXEMPTION)} a year. 4% cess is added. Tax is worked out on the short-term part and the long-term part, then added together.</p>
    <p>Losses are set off within the same year: a short-term loss can be set against short-term and long-term gains, but a long-term loss only against long-term gains. What cannot be set off is carried forward (up to 8 years) and is not used here.</p>
    <p>Other assets (gold or overseas ETFs and funds): long term at 12.5%, short term at your slab rate of ${state.ledger.settings.slabRate}%. Debt funds bought after March 2023 are always taxed at your slab rate. ${button("Change slab rate", "slab")}</p>
    <p class="note">Mutual fund redemptions are included once you add their transactions. This is an estimate: it leaves out surcharge, losses carried from earlier years and special rules for hybrid funds. Confirm with your tax adviser before filing.</p></div>`}`;
}
const taxTotal = () => taxPage("all");
const taxStocks = () => taxPage("shares");
const taxFunds = () => taxPage("funds");

// ---- Goals ----
function goalsView() {
  const settings = state.ledger.settings;
  const rows = (state.ledger.goals || []).map((g) => goalRow(g, settings));
  const q = quotes();
  const stocks = summarise(state.ledger.lots, q).value;
  const funds = sum(fundRows(), (r) => r.st.value);
  const extra = otherTotals().value;
  const currentSips = sum(state.ledger.funds, (f) => sum(f.sips, (s) => s.amount));
  const planned = sum(rows, (r) => r.planned);
  const columns = [
    { h: "Goal", v: (r) => r.goal.name }, { h: "Target year", v: (r) => r.goal.year }, { h: "Years left", v: (r) => r.yearsLeft }, { h: "Target", v: (r) => r.goal.amount }, { h: "In today's money", v: (r) => r.todayMoney },
    { h: "Planned SIP now", v: (r) => r.planned }, { h: "Projected", v: (r) => r.value }, { h: "Reached", v: (r) => r.pct }, { h: "SIP needed now", v: (r) => r.needed }, { h: "Status", v: (r) => r.gap }, { h: "" },
  ];
  return html`<div class="stats">
      ${stat("Total target", money(sum(rows, (r) => r.goal.amount)), `${rows.length} goals`)}
      ${stat("Planned SIP this year", money(planned), "Goal plans added together")}
      ${stat("Your SIPs running now", money(currentSips), planned ? `${currentSips >= planned ? "Above" : "Below"} the plan by ${money(Math.abs(currentSips - planned))}` : "Active SIPs tab")}
      ${stat("Everything today", money(stocks + funds + extra), `Stocks ${money(stocks)} · funds ${money(funds)} · additional ${money(extra)}`)}
    </div>
    <div class="row">${button("+ Add goal", "goal", "", "primary")}${button("Return and inflation", "goal-settings", "", "")}${button("Update from sheet", "refresh-funds", "", "")}</div>
    <div class="card"><h2>Your goals</h2>${sortedTable({ id: "goals", columns, items: rows, start: { col: 1, dir: 1 }, empty: "Add your first goal, or use “Update from sheet” to read the Goal tab of your Excel.",
      row: (r) => html`<tr><td class="wrap"><b>${r.goal.name}</b><small>${r.goal.age ? `Age ${r.goal.age} · ` : ""}${r.goal.note}</small></td><td>${r.goal.year}</td><td>${r.yearsLeft}</td><td>${money(r.goal.amount)}</td><td>${money(r.todayMoney)}</td>
        <td>${money(r.planned)}<small>+${r.goal.stepUp}% a year</small></td><td>${money(r.value)}${r.goal.saved ? html`<small>with ${money(r.goal.saved)} saved</small>` : ""}</td>
        <td>${percent(r.pct)}<div class="bar"><i data-w="${Math.min(100, (r.pct || 0) * 100)}"></i></div></td><td>${money(r.needed)}</td>
        <td class="${r.gap >= 0 ? "" : "flag"}">${r.gap >= 0 ? `On track, ${money(r.gap)} ahead` : `Short by ${money(-r.gap)}`}</td><td>${button("Edit", "goal", r.goal.id)}</td></tr>` })}
      <p class="note">Each SIP grows by its yearly increase every January and earns ${settings.expectedReturn}% a year. Projected is the value at the end of the target year. Target amounts are in the money of that year; “In today's money” takes ${settings.inflation}% yearly inflation off. Put money you already hold for a goal in “Already saved” when you edit it. This is a plan, not a promise.</p></div>
    ${settings.monthlyExpense ? html`<div class="card"><h2>Monthly expenses</h2><p>Today ${money(settings.monthlyExpense)}. ${(() => { const r = rows.find((x) => /retire/i.test(x.goal.name)); return r ? html`At ${settings.inflation}% inflation they become about <b>${money(settings.monthlyExpense * Math.pow(1 + settings.inflation / 100, r.yearsLeft))}</b> a month in ${r.goal.year}.` : ""; })()}</p></div>` : ""}`;
}

// ---- Help ----
function helpView() {
  const step = (title, items) => html`<div class="card"><h2>${title}</h2><ol>${items.map((i) => html`<li>${i}</li>`)}</ol></div>`;
  return html`<div class="two">
    ${step("Install it like an app on your phone", [
      "Open this website in Chrome (Android) or Safari (iPhone).",
      "Android: tap the three dots at the top right, then “Install app” (or “Add to Home screen”). iPhone: tap the Share button, then “Add to Home Screen”.",
      "Tap Install or Add. An icon called Portfolio appears with your other apps.",
      "Open it from the icon. Enter your password. To buy, sell or refresh from the phone, open Settings and paste your GitHub token once; viewing works without it.",
    ])}
    ${step("Install it on a computer", ["Open the website in Chrome or Edge.", "Click the small install icon at the right end of the address bar (or the three dots, then “Install Portfolio”).", "Confirm. It opens in its own window and can be pinned to the taskbar."])}
    ${step("Record a share you bought", ["Press “+ Buy a stock”.", "Fill the NSE symbol, date, quantity, price and broker. Put all charges in “Total buy charges”.", "Add a stop loss, target and a note if you wish. The stop loss then shows in the My stocks table.", "Press Add, then Refresh to get its price."])}
    ${step("Record money you added or took out", ["Open Stocks, then the Ledger tab, and press “Add or withdraw money” (also on the Total investments tab).", "Choose the date, the trading account (for example Dhan), whether you added or took out money, and the amount.", "The Platform summary tab (under Stocks) then shows cash left, account value, profit, return on money added and XIRR for each account. If it says buys are more than the money recorded, add your earlier deposits too."])}
    ${step("Show sectors from your own file", ["Prepare a file called classification.csv (or classification.xlsx) with columns Symbol, Macro, Sector, Industry, Basic Industry. Company name and Market cap columns are optional.", "On github.com open your portfolio repository, click the folder “docs”, then “Add file”, “Upload files”.", "Drag your file in (keep the name classification.csv) and press “Commit changes”.", "Wait 2 or 3 minutes, then reload this page. Changes to the file also update the past days in the Sectors ranking."])}
    ${step("Open a chart", ["On the Stocks, Strength or Sectors tab, press “Chart ↗” under a stock name.", "TradingView opens in a new tab with that share."])}
    ${step("Bring in serial numbers, charges and goals from your Excel", ["Open Settings is not needed: under Mutual Funds (My MF) or on the Goals tab press “Update from sheet”.", "Choose your Excel file. Serial numbers, buying and selling charges, fund details and goals are read in.", "Nothing you typed on the site is lost. Goals are only read if you have none yet."])}
    ${step("Add charges to a bought or sold share", ["On My stocks choose the stock in the “Work on” list and press Edit (or open it with the ▸ arrow and press Edit on one lot).", "Enter the price before charges and the total charges. The cost per share is worked out for you.", "On the Sold tab press Edit on a trade to change its buying and selling charges."])}
    ${step("Add a fixed deposit, PPF or other investment", ["Open “Additional investments” in the top menu and press “+ Add investment”.", "Choose the type, enter the amount, the interest rate and the start and maturity dates. Type today's value if you know it; otherwise it is worked out.", "These are included in the Total investments and Goals tabs."])}
    ${step("Change a SIP", ["Open Mutual Funds, then Active SIPs.", "Press Edit on a SIP to change its amount, day of the month or dates. “Stop this SIP” removes it.", "Press “+ Add SIP” for a new one."])}
    ${step("Change how the Stocks summary looks", ["On Stocks, My stocks, use the small “Look” box at the top right.", "Choose Summary, One line or Tiles. Your choice is remembered on that device."])}
    ${step("Record a share you sold", ["Open My stocks, choose the stock in the “Work on” list and press “Sell”.", "Choose the broker, quantity, sell price and date.", "The oldest purchases are sold first and move to the Sold tab with profit, XIRR and tax."])}
    ${step("Add your mutual fund history", ["Request a detailed statement (see the guide you were sent) and save it.", "Under Mutual Funds, on My MF, press “Import transactions”, then “Download template” if you want to type them yourself.", "Choose the finished file. The page shows what it understood; press Add to save.", "Every fund with transactions then shows exact units, XIRR and tax."])}
    ${step("Record a dividend", ["Open Stocks, then the Dividends tab, and press “+ Add dividend”.", "Type the stock symbol or fund name and choose it from the list. Enter the date and the amount that reached your account.", "Stock dividends are then counted in the XIRR of My stocks and the Platform summary, and dividend income appears on the Tax tab."])}
    ${step("Use the trading journal", ["When you buy, fill the optional Setup and Confidence boxes, with your stop loss, target and the reason. When you sell, choose the reason for selling and write a lesson.", "Open Stocks, then Journal, and press “Journal” on any row to add or change these later, including for older sold trades. Mistakes are typed with commas between them.", "The Journal page shows win rate, average gain and loss, R (gain compared with planned risk), results by strategy and setup, your mistakes and your best and worst months."])}
    ${step("Print a yearly or monthly report", ["Open Total investments, then Report.", "Choose the financial year and, if you like, one month.", "Press “Print or save as PDF”. To keep a file, choose “Save as PDF” as the printer."])}
    ${step("If something looks wrong", ["Wrong figures after a refresh: press Refresh again in a minute.", "“No price yet”: check the stock symbol is the NSE symbol.", "Forgot the password: it cannot be recovered. Start again from your sheet.", "Lost your phone: delete the token at github.com, Settings, Developer settings."])}
  </div>`;
}

// The top menu: a heading and the tabs under it. Each tab id is a key of `views`.
export const menu = [
  { name: "Stocks", tabs: [["Stocks", "My stocks"], ["StockChart", "Chart"], ["Strength", "Strength"], ["Sectors", "Sectors"], ["Ledger", "Ledger"], ["Platforms", "Platform summary"], ["Sold", "Sold"], ["Dividends", "Dividends"], ["Journal", "Journal"]] },
  { name: "Mutual Funds", tabs: [["Funds", "My MF"], ["Sips", "Active SIPs"], ["FundSummary", "Summary"]] },
  { name: "Additional investments", tabs: [["Additional", "Additional investments"]] },
  { name: "Total investments", tabs: [["Total", "Total investments"], ["Report", "Report"]] },
  { name: "Goals", tabs: [["Goals", "Goals"]] },
  { name: "Tax", tabs: [["TaxTotal", "Total"], ["TaxStocks", "Stocks"], ["TaxFunds", "Mutual funds"]] },
];
export const views = {
  Stocks: stocksView, StockChart: stockChartView, Strength: strengthView, Sectors: sectorsView, Ledger: ledgerView, Platforms: brokersView, Sold: soldView,
  Funds: fundsView, Sips: sipsView, FundSummary: fundSummaryView, Additional: additionalView, Total: overview, Goals: goalsView, Dividends: dividendsView, Journal: journalView, Report: reportView,
  TaxTotal: taxTotal, TaxStocks: taxStocks, TaxFunds: taxFunds, Help: helpView,
};
export { brokerNames };
