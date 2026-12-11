import { encryptJSON, decryptJSON } from "./crypto.js";
import { readWorkbook } from "./xlsx.js";
import { buildLedger } from "./importer.js";
import * as gh from "./github.js";
import {
  round, newId, today, summarise, groupBy, salePnl, sellShares, splitShares, bonusShares, taxByYear,
  fundValue, isLongTerm, financialYear, taxClassFor, xirr, LTCG_EXEMPTION,
} from "./calc.js";

const TOKEN_KEY = "portfolio-token";
const app = document.querySelector("#app");
const dialog = document.querySelector("#dialog");
const state = { password: "", ledger: null, sha: null, prices: {}, tab: "Overview", open: new Set(), broker: "", year: "", unsaved: false, busy: false };

// ---- safe HTML: every value is escaped unless it came from html`` itself ----
class Safe { constructor(value) { this.value = value; } }
const escape = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const piece = (v) => (v instanceof Safe ? v.value : Array.isArray(v) ? v.map(piece).join("") : v === null || v === undefined || v === false ? "" : escape(v));
const html = (strings, ...values) => new Safe(strings.reduce((out, part, i) => out + piece(values[i - 1]) + part));

function paint(target, content) {
  target.innerHTML = content.value;
  for (const bar of target.querySelectorAll("[data-w]")) bar.style.width = `${bar.dataset.w}%`;
}

// ---- formats ----
const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const fine = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
const money = (v) => (v === null || v === undefined ? "—" : `${v < 0 ? "−" : ""}₹${whole.format(Math.abs(v))}`);
const price = (v) => (v === null || v === undefined ? "—" : fine.format(v));
const percent = (v) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`);
const tone = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
const signed = (v, format = money) => html`<span class="${tone(v)}">${format(v)}</span>`;
const date = (v) => (v ? new Date(`${v}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) : "—");
const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);

let toastTimer;
function toast(message) {
  const box = document.querySelector("#toast");
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 6000);
}

const quotes = () => ({ ...state.ledger.seedQuotes, ...state.prices.quotes });
const navs = () => state.prices.navs || {};

// ---- dialog forms ----
function askForm(title, fields, submit, extra = {}) {
  const control = (f) => f.options
    ? html`<select name="${f.name}">${f.options.map((o) => html`<option value="${o.value ?? o}" ${(o.value ?? o) === f.value ? new Safe("selected") : ""}>${o.label ?? o}</option>`)}</select>`
    : html`<input name="${f.name}" type="${f.type || "text"}" value="${f.value ?? ""}" ${f.type === "number" ? new Safe('step="any" min="0"') : ""} ${f.optional ? "" : new Safe("required")} autocomplete="off">`;
  paint(dialog, html`<form novalidate><h2>${title}</h2>
    ${fields.map((f) => html`<label>${f.label}${control(f)}${f.hint ? html`<small>${f.hint}</small>` : ""}</label>`)}
    <p class="error" hidden></p>
    <div class="row">${extra.remove ? html`<button type="button" data-remove>Delete</button>` : ""}
      <button type="button" data-close>Cancel</button><button class="primary">${extra.ok || "Save"}</button></div></form>`);
  const form = dialog.querySelector("form");
  const run = async (action) => {
    const error = form.querySelector(".error");
    const buttons = form.querySelectorAll("button");
    error.hidden = true;
    buttons.forEach((b) => { b.disabled = true; });
    try {
      await action();
      dialog.close();
      render();
    } catch (problem) {
      error.textContent = problem.message;
      error.hidden = false;
      buttons.forEach((b) => { b.disabled = false; });
    }
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!form.checkValidity()) return form.reportValidity();
    const values = Object.fromEntries(new FormData(form));
    for (const f of fields) if (f.type === "number") values[f.name] = values[f.name] === "" ? null : Number(values[f.name]);
    run(() => submit(values));
  });
  form.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  form.querySelector("[data-remove]")?.addEventListener("click", () => { if (confirm("Delete this entry?")) run(extra.remove); });
  dialog.showModal();
}

// Apply a change to a copy and keep it only once GitHub has accepted it.
async function change(edit) {
  const next = structuredClone(state.ledger);
  edit(next);
  if (gh.hasToken()) {
    try {
      state.sha = await gh.writeFile("ledger.enc", await encryptJSON(next, state.password), state.sha);
    } catch (error) {
      if (error.status === 409 || error.status === 422) throw new Error("The data changed on another device. Reload the page and try again.");
      throw error;
    }
    state.unsaved = false;
  } else {
    state.unsaved = true;
  }
  state.ledger = next;
}

// ---- views ----
const stat = (label, value, note = "") => html`<div class="card"><small>${label}</small><b>${value}</b><small>${note}</small></div>`;
const bars = (title, entries) => {
  const total = sum(entries, (e) => e[1]) || 1;
  return html`<div class="card"><h2>${title}</h2>${entries.sort((a, b) => b[1] - a[1]).map(([name, v]) => html`
    <div class="split"><span>${name || "Not set"}</span><span>${money(v)} · ${percent(v / total)}</span></div>
    <div class="bar"><i data-w="${(Math.max(0, v) / total) * 100}"></i></div>`)}</div>`;
};
const table = (heads, rows, empty = "Nothing here yet.") => rows.length
  ? html`<div class="scroll"><table><thead><tr>${heads.map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>`
  : html`<p class="note">${empty}</p>`;
const button = (label, action, id = "", extra = "small") => html`<button class="${extra}" data-action="${action}" data-id="${id}">${label}</button>`;

function fundTotals() {
  const out = { invested: 0, value: 0, day: 0 };
  for (const fund of state.ledger.funds) {
    const now = fundValue(fund, navs());
    out.invested += fund.invested;
    out.value += now.value;
    out.day += now.day;
  }
  return out;
}

function overview() {
  const q = quotes();
  const stocks = summarise(state.ledger.lots, q);
  const funds = fundTotals();
  const invested = stocks.invested + funds.invested;
  const value = stocks.value + funds.value;
  const alerts = state.ledger.lots.filter((l) => l.stopLoss && q[l.symbol] && q[l.symbol].price <= l.stopLoss);
  const movers = Array.from(new Set(state.ledger.lots.map((l) => l.symbol)))
    .filter((s) => q[s]?.prevClose).map((s) => [s, q[s].price / q[s].prevClose - 1]).sort((a, b) => b[1] - a[1]);
  const shown = movers.length > 10 ? [...movers.slice(0, 5), ...movers.slice(-5)] : movers;
  const brokers = Array.from(groupBy(state.ledger.lots, (l) => l.broker), ([name, lots]) => [name, summarise(lots, q).value]);
  const notes = state.ledger.importNotes;
  return html`
    <div class="stats">
      ${stat("Total value", money(value), "Stocks and mutual funds")}
      ${stat("Invested", money(invested))}
      ${stat("Total gain", signed(value - invested), percent(invested ? (value - invested) / invested : null))}
      ${stat("Today's change", signed(stocks.day + funds.day), "Latest price against previous close")}
      ${stat("Stock XIRR", percent(stocks.xirr), "On current holdings")}
      ${stat("Booked profit", signed(sum(state.ledger.sales, salePnl)), "All sold trades, before tax")}
    </div>
    ${Object.keys(state.prices.indices || {}).length ? html`<p class="row">${Object.entries(state.prices.indices).map(([name, i]) => html`<span><b>${name}</b> ${price(i.price)} ${i.prevClose ? signed(i.price / i.prevClose - 1, percent) : ""}</span>`)}</p>` : ""}
    ${alerts.length ? html`<div class="banner"><b>At or below stop loss:</b> ${alerts.map((l) => `${l.symbol} (${price(q[l.symbol].price)} against ${price(l.stopLoss)})`).join(", ")}</div>` : ""}
    <div class="two">
      ${bars("Stocks and funds", [["Stocks", stocks.value], ["Mutual funds", funds.value]])}
      ${bars("Stocks by broker", brokers)}
      <div class="card"><h2>Today's movers</h2>${table(["Stock", "Change"], shown.map(([s, v]) => html`<tr><td>${s}</td><td>${signed(v, percent)}</td></tr>`), "Press Refresh to fetch prices.")}</div>
      ${notes.unmatched.length || notes.dateDiffers.length ? html`<div class="card"><h2>To check from the import</h2>
        ${notes.dateDiffers.map((n) => html`<p>${n.symbol}, ${n.qty} shares: bought ${date(n.consolidated)} in Stock Portfolio but ${date(n.portfolio)} in Portfolio. The Stock Portfolio date is used.</p>`)}
        ${notes.unmatched.map((n) => html`<p>${n.symbol}, ${n.qty} shares (${date(n.date)}) is in Portfolio but not in Stock Portfolio, so it is not counted.</p>`)}
        ${button("Dismiss", "dismiss-notes")}</div>` : ""}
    </div>`;
}

const brokerNames = () => Array.from(new Set(state.ledger.lots.map((l) => l.broker))).sort();
const term = (buyDate) => (isLongTerm(buyDate, today()) ? "Long" : "Short");

function stocksView() {
  const q = quotes();
  const lots = state.ledger.lots.filter((l) => !state.broker || l.broker === state.broker);
  const groups = Array.from(groupBy(lots, (l) => l.symbol), ([symbol, list]) => ({ symbol, list, ...summarise(list, q) }))
    .sort((a, b) => b.value - a.value);
  const rows = groups.map((g) => {
    const quote = q[g.symbol];
    const main = html`<tr><td><button class="link" data-action="toggle" data-id="${g.symbol}">${state.open.has(g.symbol) ? "▾" : "▸"} ${g.symbol}</button><small>${g.list[0].name}</small></td>
      <td>${price(g.qty)}</td><td>${price(g.invested / g.qty)}</td><td>${price(quote?.price)}</td>
      <td>${quote?.prevClose ? signed(quote.price / quote.prevClose - 1, percent) : "—"}</td>
      <td>${money(g.value)}</td><td>${signed(g.gain)}</td><td>${signed(g.returnPct, percent)}</td><td>${percent(g.xirr)}</td>
      <td>${price(quote?.high52)}<small>${quote?.high52 ? `${percent(quote.price / quote.high52 - 1)} from high` : ""}</small></td>
      <td>${button("Sell", "sell", g.symbol)} ${button("Split / bonus", "corporate", g.symbol)}</td></tr>`;
    if (!state.open.has(g.symbol)) return main;
    const detail = g.list.slice().sort((a, b) => a.buyDate.localeCompare(b.buyDate)).map((l) => {
      const s = summarise([l], q);
      return html`<tr class="sub"><td>${date(l.buyDate)} · ${l.broker || "No broker"} · ${term(l.buyDate)} term</td><td>${price(l.qty)}</td><td>${price(l.price)}</td>
        <td></td><td></td><td>${money(s.value)}</td><td>${signed(s.gain)}</td><td>${signed(s.returnPct, percent)}</td><td>${percent(s.xirr)}</td><td></td><td>${button("Edit", "edit-lot", l.id)}</td></tr>`;
    });
    return [main, ...detail];
  });
  const total = summarise(lots, q);
  return html`<div class="row">${button("+ Buy", "buy", "", "primary")}
      <select data-change="broker"><option value="">All brokers</option>${brokerNames().map((b) => html`<option value="${b}" ${b === state.broker ? new Safe("selected") : ""}>${b || "No broker"}</option>`)}</select>
      <span class="note">${groups.length} stocks · invested ${money(total.invested)} · value ${money(total.value)} · gain ${signed(total.gain)}</span></div>
    <div class="card">${table(["Stock", "Qty", "Avg cost", "Price", "Today", "Value", "Gain", "Return", "XIRR", "52-week high", ""], rows)}</div>`;
}

function trackedView() {
  const q = quotes();
  const lots = state.ledger.lots.filter((l) => l.tracked).sort((a, b) => b.buyDate.localeCompare(a.buyDate));
  const total = summarise(lots, q);
  const rows = lots.map((l) => {
    const s = summarise([l], q);
    const now = q[l.symbol]?.price;
    return html`<tr class="${l.stopLoss && now <= l.stopLoss ? "alert" : ""}"><td>${l.symbol}<small>${date(l.buyDate)}</small></td><td>${price(l.qty)}</td><td>${price(l.price)}</td><td>${price(now)}</td>
      <td>${signed(s.gain)}</td><td>${signed(s.returnPct, percent)}</td><td>${percent(s.xirr)}</td><td>${price(l.stopLoss)}<small>${l.stopLoss && now ? `${percent(now / l.stopLoss - 1)} above` : ""}</small></td>
      <td class="wrap">${l.strategy}</td><td>${button("Edit", "edit-lot", l.id)}</td></tr>`;
  });
  return html`<div class="stats">${stat("Invested", money(total.invested))}${stat("Value", money(total.value))}${stat("Gain", signed(total.gain), percent(total.returnPct))}${stat("XIRR", percent(total.xirr))}</div>
    <p class="note">Your tracked picks. These shares are already part of Stocks and are not counted again.</p>
    <div class="card">${table(["Stock", "Qty", "Buy", "Price", "Gain", "Return", "XIRR", "Stop loss", "Strategy", ""], rows, "Tick “Track this pick” when buying or editing a lot.")}</div>`;
}

function fundsView() {
  const n = navs();
  const funds = state.ledger.funds.map((f) => ({ ...f, now: fundValue(f, n) })).sort((a, b) => b.now.value - a.now.value);
  const total = fundTotals();
  const unlinked = funds.filter((f) => !f.units && f.now.value > 0).length;
  const sips = funds.flatMap((f) => f.sips.map((s) => ({ ...s, fund: `${f.house} ${f.name}` }))).sort((a, b) => (a.day || 99) - (b.day || 99));
  const rows = funds.map((f) => html`<tr><td class="wrap">${f.house} ${f.name}<small>${f.category}${f.platform ? ` · ${f.platform}` : ""}</small></td>
    <td>${money(f.invested)}</td><td>${money(f.now.value)}<small>${f.now.nav ? `NAV ${price(f.now.nav)}, ${date(f.now.date)}` : f.schemeCode ? "Awaiting NAV: Refresh" : "Value from sheet"}</small></td>
    <td>${signed(f.now.value - f.invested)}</td><td>${signed(f.invested ? f.now.value / f.invested - 1 : null, percent)}</td>
    <td>${f.sheetXirr === null ? "—" : `${price(f.sheetXirr)}%`}</td><td>${f.now.day ? signed(f.now.day) : "—"}</td>
    <td>${button(f.schemeCode ? "Relink" : "Link NAV", "link-fund", f.id)} ${button("Invest", "invest", f.id)} ${button("Redeem", "redeem", f.id)} ${button("Edit", "edit-fund", f.id)}</td></tr>`);
  return html`<div class="row">${button("+ Add fund", "add-fund", "", "primary")}<span class="note">Invested ${money(total.invested)} · value ${money(total.value)} · gain ${signed(total.value - total.invested)}</span></div>
    ${unlinked ? html`<p class="banner">${unlinked} funds still show the value typed in your sheet. “Link NAV” makes a fund update daily, using units estimated from that value until your statement is imported.</p>` : ""}
    <div class="card">${table(["Fund", "Invested", "Value", "Gain", "Return", "XIRR (sheet)", "Today", ""], rows)}</div>
    <div class="two">${bars("By category", Array.from(groupBy(funds, (f) => f.category), ([k, v]) => [k, sum(v, (f) => f.now.value)]))}
      <div class="card"><h2>SIP calendar</h2>${table(["Fund", "Day", "Amount"], sips.map((s) => html`<tr><td class="wrap">${s.fund}</td><td>${s.day ?? "—"}</td><td>${money(s.amount)}</td></tr>`))}</div></div>`;
}

function soldView() {
  const years = Array.from(new Set(state.ledger.sales.map((s) => financialYear(s.sellDate)))).sort().reverse();
  const list = state.ledger.sales.filter((s) => !state.year || financialYear(s.sellDate) === state.year).sort((a, b) => b.sellDate.localeCompare(a.sellDate));
  const rows = list.map((s) => {
    const pnl = salePnl(s);
    return html`<tr><td class="wrap">${s.name}<small>${s.note || s.strategy}</small></td><td>${price(s.qty)}</td><td>${price(s.buyPrice)}</td><td>${price(s.sellPrice)}</td>
      <td>${date(s.buyDate)}</td><td>${date(s.sellDate)}</td><td>${isLongTerm(s.buyDate, s.sellDate) ? "Long" : "Short"}</td>
      <td>${s.excluded ? "Not counted" : signed(pnl)}</td><td>${s.excluded ? "—" : signed(pnl / (s.buyPrice * s.qty), percent)}</td>
      <td>${s.excluded ? "—" : percent(xirr([{ date: s.buyDate, amount: -s.buyPrice * s.qty }, { date: s.sellDate, amount: s.sellPrice * s.qty }]))}</td>
      <td>${s.broker}</td><td>${button("Edit", "edit-sale", s.id)}</td></tr>`;
  });
  return html`<div class="row"><select data-change="year"><option value="">All years</option>${years.map((y) => html`<option ${y === state.year ? new Safe("selected") : ""}>${y}</option>`)}</select>
      <span class="note">${list.length} trades · profit ${signed(sum(list, salePnl))}</span></div>
    <div class="card">${table(["Name", "Qty", "Buy", "Sell", "Bought", "Sold", "Term", "Profit", "Return", "XIRR", "Broker", ""], rows)}</div>
    ${bars("Profit by broker", Array.from(groupBy(list, (s) => s.broker), ([k, v]) => [k, sum(v, salePnl)]))}`;
}

function taxView() {
  const rows = taxByYear(state.ledger.sales, state.ledger.settings.slabRate).map((t) => html`<tr><td>FY ${t.year}</td><td>${signed(t.profit)}</td>
    <td>${signed(t.st)}</td><td>${signed(t.lt)}</td><td>${signed(t.otherSt + t.otherLt)}</td><td>${money(t.exemption)}</td><td><b>${money(t.tax)}</b></td><td>${money(t.profit - t.tax)}</td><td>${money(t.carry)}</td></tr>`);
  return html`<div class="card">${table(["Year", "Profit", "Short-term equity", "Long-term equity", "Other assets", "Exemption used", "Estimated tax", "After tax", "Loss left over"], rows)}</div>
    <div class="card"><h2>How this is estimated</h2><p>Equity: short term (12 months or less) at 20%; long term at 12.5% above ${money(LTCG_EXEMPTION)} a year. 4% cess is added. Losses are set off within the same year.</p>
    <p>Other assets (gold or overseas ETFs and funds): long term at 12.5%, short term at your slab rate of ${state.ledger.settings.slabRate}%. ${button("Change slab rate", "slab")}</p>
    <p class="note">This is an estimate. It leaves out surcharge, losses carried from earlier years and special rules for hybrid or debt funds. Confirm with your tax adviser before filing.</p></div>`;
}

const views = { Overview: overview, Stocks: stocksView, Tracked: trackedView, "Mutual Funds": fundsView, Sold: soldView, Tax: taxView };

function render() {
  const when = state.prices.updatedAt ? `Prices updated ${new Date(state.prices.updatedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : `Prices as saved in your sheet (${date(state.ledger.importedOn)})`;
  paint(app, html`<header><div><h1>Portfolio Tracker</h1><small>${when}</small></div>
      <div class="row">${button(state.busy ? "Fetching…" : "↻ Refresh", "refresh", "", "primary")}${button("Settings", "settings", "", "")}${button("Lock", "lock", "", "")}</div></header>
    <nav>${Object.keys(views).map((name) => html`<button class="${name === state.tab ? "on" : ""}" data-action="tab" data-id="${name}">${name}</button>`)}</nav>
    ${state.unsaved ? html`<div class="banner"><b>Not saved.</b> Add your GitHub token in Settings, or these changes are lost when the page closes.</div>` : ""}
    ${views[state.tab]()}`);
}

// ---- actions ----
const dateField = (name, label, value = today()) => ({ name, label, type: "date", value });
const numberField = (name, label, value, extra = {}) => ({ name, label, type: "number", value, ...extra });
const positive = (v, label) => { if (!(v > 0)) throw new Error(`${label} must be more than zero.`); return v; };
const yesNo = (name, label, value) => ({ name, label, value: value ? "Yes" : "No", options: ["No", "Yes"] });

const actions = {
  tab: (id) => { state.tab = id; render(); },
  toggle: (id) => { state.open.has(id) ? state.open.delete(id) : state.open.add(id); render(); },
  lock: () => location.reload(),

  buy: () => askForm("Buy shares", [
    { name: "symbol", label: "NSE symbol", hint: "For example TCS or NIFTYBEES" }, { name: "name", label: "Company name", optional: true },
    dateField("buyDate", "Purchase date"), numberField("qty", "Quantity"), numberField("price", "Price per share"),
    numberField("charges", "Total buy charges", 0, { optional: true }), { name: "broker", label: "Broker", value: brokerNames().at(-1) || "" },
    yesNo("tracked", "Track this pick", false), { name: "strategy", label: "Strategy", optional: true }, numberField("stopLoss", "Stop loss price", "", { optional: true }),
  ], async (v) => {
    const symbol = v.symbol.trim().toUpperCase().replace(/^NSE:/, "");
    const qty = positive(v.qty, "Quantity");
    await change((l) => l.lots.push({
      id: newId(), symbol, name: v.name.trim() || l.lots.find((x) => x.symbol === symbol)?.name || symbol, qty,
      price: round(positive(v.price, "Price") + (v.charges || 0) / qty, 4), buyDate: v.buyDate, broker: v.broker.trim(), remarks: "",
      tracked: v.tracked === "Yes", strategy: v.strategy.trim(), stopLoss: v.stopLoss,
    }));
    toast("Added. Press Refresh to fetch its price.");
  }, { ok: "Add" }),

  sell: (symbol) => {
    const brokers = Array.from(groupBy(state.ledger.lots.filter((l) => l.symbol === symbol), (l) => l.broker), ([value, lots]) => ({ value, label: `${value || "No broker"} (${price(sum(lots, (l) => l.qty))} shares)` }));
    askForm(`Sell ${symbol}`, [
      { name: "broker", label: "Broker", options: brokers, value: brokers[0].value }, numberField("qty", "Quantity"),
      numberField("price", "Sell price per share", quotes()[symbol]?.price), dateField("date", "Sale date"),
      numberField("charges", "Total sell charges, without STT", 0, { optional: true }), { name: "reason", label: "Reason or strategy", optional: true },
    ], async (v) => {
      await change((l) => sellShares(l, { symbol, broker: v.broker, qty: positive(v.qty, "Quantity"), price: positive(v.price, "Price"), date: v.date, charges: v.charges || 0, reason: v.reason.trim() }));
      toast("Moved to Sold, oldest purchases first.");
    }, { ok: "Sell" });
  },

  corporate: (symbol) => askForm(`Split or bonus: ${symbol}`, [
    { name: "type", label: "Action", options: ["Split", "Bonus"], value: "Split" },
    numberField("first", "First number", "", { hint: "Split: new shares (5 for “1 into 5”). Bonus: bonus shares (1 for “1:2”)." }),
    numberField("second", "Second number", "", { hint: "Split: old shares (1). Bonus: shares held (2)." }),
    dateField("date", "Bonus allotment date (not used for a split)"),
  ], async (v) => {
    await change((l) => (v.type === "Split" ? splitShares(l, symbol, v.first, v.second) : bonusShares(l, symbol, v.first, v.second, v.date)));
    toast("Holding adjusted. Press Refresh to get the new price.");
  }, { ok: "Apply" }),

  "edit-lot": (id) => {
    const lot = state.ledger.lots.find((l) => l.id === id);
    askForm(`Edit ${lot.symbol}`, [
      { name: "symbol", label: "NSE symbol", value: lot.symbol }, dateField("buyDate", "Purchase date", lot.buyDate), numberField("qty", "Quantity", lot.qty),
      numberField("price", "Cost per share", lot.price), { name: "broker", label: "Broker", value: lot.broker, optional: true },
      yesNo("tracked", "Track this pick", lot.tracked), { name: "strategy", label: "Strategy", value: lot.strategy, optional: true },
      numberField("stopLoss", "Stop loss price", lot.stopLoss ?? "", { optional: true }),
    ], (v) => change((l) => Object.assign(l.lots.find((x) => x.id === id), { ...v, symbol: v.symbol.trim().toUpperCase(), qty: positive(v.qty, "Quantity"), tracked: v.tracked === "Yes" })),
    { remove: () => change((l) => { l.lots = l.lots.filter((x) => x.id !== id); }) });
  },

  "edit-sale": (id) => {
    const sale = state.ledger.sales.find((s) => s.id === id);
    askForm(`Edit sale: ${sale.name}`, [
      numberField("qty", "Quantity", sale.qty), numberField("buyPrice", "Cost per share", sale.buyPrice), numberField("sellPrice", "Net sale price per share", sale.sellPrice),
      dateField("buyDate", "Purchase date", sale.buyDate), dateField("sellDate", "Sale date", sale.sellDate), { name: "broker", label: "Broker", value: sale.broker, optional: true },
      { name: "taxClass", label: "Taxed as", options: [{ value: "equity", label: "Equity" }, { value: "other", label: "Other asset" }], value: sale.taxClass },
      yesNo("excluded", "Leave out of profit and tax", sale.excluded), { name: "note", label: "Note", value: sale.note, optional: true },
    ], (v) => change((l) => Object.assign(l.sales.find((x) => x.id === id), { ...v, excluded: v.excluded === "Yes" })),
    { remove: () => change((l) => { l.sales = l.sales.filter((x) => x.id !== id); }) });
  },

  "add-fund": () => askForm("Add mutual fund", [
    { name: "house", label: "Fund house" }, { name: "name", label: "Fund name" }, { name: "category", label: "Category", value: "Equity/Flexi cap" },
    { name: "platform", label: "Platform", optional: true }, numberField("invested", "Amount invested", 0), numberField("value", "Current value", 0),
  ], (v) => change((l) => l.funds.push({ id: newId(), ...v, comments: "", sheetXirr: null, sips: [], schemeCode: null, schemeName: "", units: null })), { ok: "Add" }),

  "edit-fund": (id) => {
    const f = state.ledger.funds.find((x) => x.id === id);
    askForm(`Edit ${f.house} ${f.name}`, [
      { name: "name", label: "Fund name", value: f.name }, { name: "category", label: "Category", value: f.category }, { name: "platform", label: "Platform", value: f.platform, optional: true },
      numberField("invested", "Amount invested", f.invested), numberField("value", "Value when units are unknown", f.value), numberField("units", "Units held", f.units ?? "", { optional: true }),
      numberField("sipAmount", "Monthly SIP total", sum(f.sips, (s) => s.amount), { optional: true }), numberField("sipDay", "SIP day of month", f.sips[0]?.day ?? "", { optional: true, hint: "Changing either SIP box replaces all SIP dates of this fund." }),
    ], (v) => change((l) => {
      const fund = l.funds.find((x) => x.id === id);
      const { sipAmount, sipDay, ...rest } = v;
      if (sipAmount !== sum(f.sips, (s) => s.amount) || sipDay !== (f.sips[0]?.day ?? null)) fund.sips = sipAmount ? [{ day: sipDay, amount: sipAmount }] : [];
      Object.assign(fund, rest);
    }), { remove: () => change((l) => { l.funds = l.funds.filter((x) => x.id !== id); }) });
  },

  // Searches public scheme names at mfapi.in: only the fund name typed here is sent.
  "link-fund": (id) => {
    const f = state.ledger.funds.find((x) => x.id === id);
    askForm("Find this fund", [{ name: "query", label: "Search words", value: `${f.house.replace(/ MF$/, "")} ${f.name}`, hint: "Shorter searches find more." }], async (v) => {
      const found = await (await fetch(`https://api.mfapi.in/mf/search?q=${encodeURIComponent(v.query)}`)).json();
      if (!found.length) throw new Error("No scheme found. Try fewer words.");
      setTimeout(() => pickScheme(id, found.slice(0, 60)), 0);
    }, { ok: "Search" });
  },

  invest: (id) => askForm("Add an investment", [numberField("amount", "Amount invested"), numberField("units", "Units allotted", "", { optional: true, hint: "From the confirmation. Needed for daily valuation." })], (v) => change((l) => {
    const fund = l.funds.find((x) => x.id === id);
    const amount = positive(v.amount, "Amount");
    if (fund.units && !v.units) throw new Error("Enter the units allotted.");
    fund.invested += amount;
    fund.value += amount;
    if (fund.units) fund.units = round(fund.units + v.units, 4);
  })),

  redeem: (id) => {
    const f = state.ledger.funds.find((x) => x.id === id);
    if (!f.units) return toast("Link this fund (or enter its units) before redeeming.");
    askForm(`Redeem ${f.name}`, [
      numberField("units", "Units redeemed", "", { hint: `You hold about ${price(f.units)} units.` }), numberField("nav", "Redemption NAV", navs()[f.schemeCode]?.nav),
      dateField("buyDate", "Purchase date of these units", ""), dateField("date", "Redemption date"),
      { name: "taxClass", label: "Taxed as", options: [{ value: "equity", label: "Equity fund" }, { value: "other", label: "Other (gold, overseas, debt)" }], value: /Equity/.test(f.category) ? "equity" : "other" },
    ], (v) => change((l) => {
      const fund = l.funds.find((x) => x.id === id);
      const units = positive(v.units, "Units");
      if (units > fund.units + 1e-6) throw new Error("That is more units than you hold.");
      const share = Math.min(1, units / fund.units);
      const cost = fund.invested * share; // average cost until the statement is imported
      l.sales.push({ id: newId(), symbol: "", name: `${fund.house} ${fund.name}`, qty: units, buyPrice: cost / units, sellPrice: positive(v.nav, "NAV"),
        buyDate: v.buyDate, sellDate: v.date, broker: fund.platform, strategy: "Redemption", excluded: false, note: "Mutual fund, average cost", taxClass: v.taxClass });
      fund.invested = round(fund.invested - cost);
      fund.value = round(fund.value * (1 - share));
      fund.units = round(fund.units - units, 4);
    }), { ok: "Redeem" });
  },

  slab: () => askForm("Your income-tax slab rate", [numberField("slabRate", "Rate in %", state.ledger.settings.slabRate)], (v) => change((l) => { l.settings.slabRate = v.slabRate; })),
  "dismiss-notes": async () => { await change((l) => { l.importNotes = { unmatched: [], dateDiffers: [] }; }); render(); },

  settings: () => askForm("Settings", [
    { name: "token", label: "GitHub token for this device", type: "password", optional: true, hint: gh.hasToken() ? "A token is saved. Leave empty to keep it." : "Needed to save changes and to fetch fresh prices." },
    { name: "task", label: "Also", options: ["Nothing else", "Download encrypted backup", "Replace everything from a new sheet", "Remove token from this device"], value: "Nothing else" },
  ], async (v) => {
    if (v.token) await keepToken(v.token.trim());
    if (v.task === "Remove token from this device") { localStorage.removeItem(TOKEN_KEY); gh.setToken(""); }
    if (v.task === "Download encrypted backup") {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([await encryptJSON(state.ledger, state.password)]));
      link.download = `portfolio-backup-${today()}.enc`;
      link.click();
    }
    if (v.task === "Replace everything from a new sheet") setTimeout(() => setup(true), 0);
    if (v.token && state.unsaved) await change(() => {});
  }),

  refresh: async () => {
    if (state.busy) return;
    state.busy = true;
    render();
    try {
      if (gh.hasToken()) {
        const started = Date.now() - 15000;
        await gh.startPriceUpdate();
        toast("Fetching fresh prices. This takes about a minute.");
        let run = null;
        for (let i = 0; i < 48; i++) {
          await new Promise((done) => setTimeout(done, 5000));
          run = await gh.latestRun();
          if (run && Date.parse(run.created_at) >= started && run.status === "completed") break;
          run = null;
        }
        if (!run) throw new Error("Still running. Press Refresh again in a few minutes.");
        if (run.conclusion !== "success") throw new Error("The price update failed. Check the Actions tab of your repository and the PORTFOLIO_PASSWORD secret.");
      }
      await loadPrices();
      toast(gh.hasToken() ? "Prices refreshed." : "Loaded the last saved prices. Add a token in Settings to fetch new ones.");
    } catch (error) {
      toast(error.message);
    }
    state.busy = false;
    render();
  },
};

function pickScheme(id, found) {
  const fund = state.ledger.funds.find((x) => x.id === id);
  askForm("Choose the exact scheme", [
    { name: "code", label: "Scheme", options: found.map((s) => ({ value: String(s.schemeCode), label: s.schemeName })), value: String(found[0].schemeCode), hint: "Check Direct or Regular, and Growth or IDCW, against your statement." },
    numberField("units", "Units held", "", { optional: true, hint: "Leave empty to estimate from the current value." }),
  ], async (v) => {
    const latest = await (await fetch(`https://api.mfapi.in/mf/${Number(v.code)}/latest`)).json();
    const nav = Number(latest.data?.[0]?.nav);
    positive(nav, "The latest NAV");
    const [d, m, y] = latest.data[0].date.split("-");
    await change((l) => {
      const f = l.funds.find((x) => x.id === id);
      Object.assign(f, { schemeCode: v.code, schemeName: found.find((s) => String(s.schemeCode) === v.code).schemeName, units: v.units || round(f.value / nav, 3) });
    });
    state.prices.navs = { ...navs(), [v.code]: { nav, date: `${y}-${m}-${d}`, prevNav: null } };
    toast(`Linked ${fund.name}.`);
  }, { ok: "Link" });
}

app.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (target) actions[target.dataset.action]?.(target.dataset.id);
});
app.addEventListener("change", (event) => {
  const key = event.target.dataset.change;
  if (key) { state[key] = event.target.value; render(); }
});

// ---- start: unlock or first-time setup ----
async function keepToken(token) {
  gh.setToken(token);
  localStorage.setItem(TOKEN_KEY, await encryptJSON(token, state.password));
}

async function loadPrices() {
  const file = await gh.readFile("prices.enc");
  if (file) state.prices = await decryptJSON(file.text, state.password);
}

function unlock(file) {
  paint(app, html`<form class="card gate"><h1>Portfolio Tracker</h1>
    <label>Password<input type="password" name="password" autocomplete="current-password" required autofocus></label>
    <p class="error" hidden></p><button class="primary">Unlock</button></form>`);
  const form = app.querySelector("form");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const password = form.password.value;
    try {
      state.ledger = await decryptJSON(file.text, password);
    } catch {
      const error = form.querySelector(".error");
      error.textContent = "Wrong password.";
      error.hidden = false;
      return;
    }
    state.password = password;
    state.sha = file.sha;
    try {
      const saved = localStorage.getItem(TOKEN_KEY);
      if (saved) gh.setToken(await decryptJSON(saved, password));
    } catch { /* token from an older password: add it again in Settings */ }
    await loadPrices().catch((error) => toast(error.message));
    render();
  });
}

function setup(replacing = false) {
  paint(app, html`<form class="card gate"><h1>${replacing ? "Replace from a new sheet" : "Set up your tracker"}</h1>
    <p class="note">The Excel file is read inside this browser. Only an encrypted copy is saved to GitHub.</p>
    ${replacing ? html`<p class="banner">This replaces all holdings, sales and funds with what is in the file.</p>` : html`
      <label>Choose a password (12 characters or more)<input type="password" name="password" minlength="12" autocomplete="new-password" required></label>
      <label>Type it again<input type="password" name="again" autocomplete="new-password" required></label>
      <label>GitHub token<input type="password" name="token" autocomplete="off"><small>Leave empty to try the site without saving.</small></label>`}
    <label>Your sheet as .xlsx (Google Sheets: File, Download, Microsoft Excel)<input type="file" name="file" accept=".xlsx" required></label>
    <p class="error" hidden></p><div class="row"><button class="primary">Read the sheet</button>${replacing ? html`<button type="button" data-back>Cancel</button>` : ""}</div></form>`);
  const form = app.querySelector("form");
  form.querySelector("[data-back]")?.addEventListener("click", render);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const error = form.querySelector(".error");
    error.hidden = true;
    try {
      if (!replacing && form.password.value !== form.again.value) throw new Error("The two passwords differ.");
      const ledger = buildLedger(await readWorkbook(await form.file.files[0].arrayBuffer()));
      review(ledger, replacing, replacing ? state.password : form.password.value, replacing ? "" : form.token.value.trim());
    } catch (problem) {
      error.textContent = problem.message;
      error.hidden = false;
    }
  });
}

function review(ledger, replacing, password, token) {
  const mine = summarise(ledger.lots, ledger.seedQuotes);
  const sheet = ledger.sheetTotals;
  const check = (label, here, there) => html`<tr><td>${label}</td><td>${money(here)}</td><td>${money(there)}</td><td>${there !== null && Math.abs(here - there) < 1 ? "✓" : "Differs"}</td></tr>`;
  const saving = token || (replacing && gh.hasToken());
  paint(app, html`<div class="card gate"><h1>Check before saving</h1>
    <p>${ledger.lots.length} purchase lots (${ledger.lots.filter((l) => l.tracked).length} tracked), ${ledger.sales.length} sold trades, ${ledger.funds.length} mutual funds.</p>
    ${table(["Stocks", "Website", "Your sheet", ""], [check("Invested", mine.invested, sheet.invested), check("Value", mine.value, sheet.value)])}
    <p class="error" hidden></p><div class="row"><button class="primary" data-save>${saving ? "Encrypt and save" : "Open without saving"}</button><button data-back>Back</button></div></div>`);
  app.querySelector("[data-back]").addEventListener("click", () => setup(replacing));
  app.querySelector("[data-save]").addEventListener("click", async (event) => {
    event.target.disabled = true;
    try {
      state.password = password;
      if (token) await keepToken(token);
      if (gh.hasToken()) state.sha = await gh.writeFile("ledger.enc", await encryptJSON(ledger, password), state.sha);
      else state.unsaved = true;
      state.ledger = ledger;
      state.tab = "Overview";
      render();
      if (gh.hasToken()) toast("Saved. Next: add the PORTFOLIO_PASSWORD secret in GitHub, then press Refresh.");
    } catch (problem) {
      const error = app.querySelector(".error");
      error.textContent = problem.message;
      error.hidden = false;
      event.target.disabled = false;
    }
  });
}

try {
  const file = await gh.readFile("ledger.enc");
  if (file) unlock(file);
  else setup();
} catch (error) {
  paint(app, html`<div class="card gate"><p class="error">Could not reach GitHub. ${error.message}</p><p>Wait a few minutes and reload the page.</p></div>`);
}
