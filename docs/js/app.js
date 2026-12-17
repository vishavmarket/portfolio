import { encryptJSON, decryptJSON } from "./crypto.js";
import { readWorkbook } from "./xlsx.js";
import { buildLedger, mergeSheetInfo, migrate, mergeFundInfo, serialNo } from "./importer.js";
import { rowsFromFile, matchTransactions, templateCSV } from "./csv.js";
import * as gh from "./github.js";
import {
  round, newId, today, summarise, groupBy, sellShares, splitShares, bonusShares, fundState, fundPosition, fundTaxClass, nextSipDate, TXN_TYPES, BUY_TYPES,
  nextSerial,
} from "./calc.js";
import { SETUPS, EXIT_REASONS, MISTAKES, splitTags } from "./journal.js";
import { html, raw, paint, money, price, date, sum, toast, askForm, hooks, dialog, sortBy, button, signed } from "./ui.js";
import { state, quotes, navs, classOf, companyName } from "./state.js";
import { views, menu, brokerNames } from "./views.js";
import { KINDS } from "./other.js";
import { loadClassification } from "./classes.js";

const TOKEN_KEY = "portfolio-token";
const app = document.querySelector("#app");
let installPrompt = null;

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

function render() {
  const when = state.prices.updatedAt ? `Prices updated ${new Date(state.prices.updatedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : `Prices as saved in your sheet (${date(state.ledger.importedOn)})`;
  const group = menu.find((g) => g.tabs.some(([id]) => id === state.tab));
  paint(app, html`<header><div class="title"><h1>Portfolio Tracker</h1><small>${when}</small></div>
      <nav class="top">${menu.map((g) => html`<button class="${g === group ? "on" : ""}" data-action="group" data-id="${g.name}">${g.name}</button>`)}<button class="help${state.tab === "Help" ? " on" : ""}" data-action="tab" data-id="Help">Help</button></nav>
      <div class="row">${button(state.busy ? "Fetching…" : "↻ Refresh", "refresh", "", "primary")}${installPrompt ? button("Install app", "install", "", "") : ""}${button("Settings", "settings", "", "")}${button("Lock", "lock", "", "")}</div></header>
    ${group && group.tabs.length > 1 ? html`<nav class="sub">${group.tabs.map(([id, label]) => html`<button class="${id === state.tab ? "on" : ""}" data-action="tab" data-id="${id}">${label}</button>`)}</nav>` : ""}
    ${state.unsaved ? html`<div class="banner"><b>Not saved.</b> Add your GitHub token in Settings, or these changes are lost when the page closes.</div>` : ""}
    ${views[state.tab]()}`);
}
hooks.render = render;

// ---- helpers for forms ----
const dateField = (name, label, value = today(), extra = {}) => ({ name, label, type: "date", value, ...extra });
const numberField = (name, label, value, extra = {}) => ({ name, label, type: "number", value, ...extra });
const confidenceOf = (v) => { if (v === null || v === undefined || v === "") return null; if (!(v >= 1 && v <= 5)) throw new Error("Confidence must be from 1 to 5."); return Math.round(v); };
const yesNo = (name, label, value) => ({ name, label, value: value ? "Yes" : "No", options: ["No", "Yes"] });
// A price can be given as the price before charges plus the total charges, or typed directly as the price after charges.
// If the "after charges" box was changed, that price wins and the charges are the difference.
function priceWithCharges(side, v, key, firstAfter, qty, label) {
  const sign = side === "buy" ? 1 : -1;
  const base = v[key.base], total = v[key.charges] || 0, after = v[key.after];
  if (after !== null && Math.abs(after - firstAfter) > 0.00005) return { price: round(positive(after, label), 4), charges: Math.max(0, round(sign * (after - (base ?? after)) * qty, 2)) };
  return { price: round(positive(base, label) + (sign * total) / qty, 4), charges: total };
}
const afterNote = "Or type the price per share after charges here; the charges are then worked out for you.";
const positive = (v, label) => { if (!(v > 0)) throw new Error(`${label} must be more than zero.`); return v; };
const notFuture = (d, label) => { if (!d) throw new Error(`Choose the ${label.toLowerCase()}.`); if (d > today()) throw new Error(`${label} cannot be in the future.`); return d; };
const fundOf = (id) => state.ledger.funds.find((f) => f.id === id);
const strategies = () => Array.from(new Set(state.ledger.lots.map((l) => l.strategy).filter(Boolean))).sort();
const symbols = () => Array.from(new Set(state.ledger.lots.map((l) => l.symbol))).sort();

// ---- mutual fund transactions ----
function showTxns(id) {
  const f = fundOf(id);
  const list = [...f.txns].sort((a, b) => b.date.localeCompare(a.date));
  const st = fundState(f, navs());
  paint(dialog, html`<div class="wide"><h2>${f.house} ${f.name}</h2>
    <p class="note">${list.length ? `${list.length} transactions · ${price(st.units)} units · invested ${money(st.invested)}` : "No transactions yet. Add them one by one, or use “Import transactions”."}</p>
    ${list.length ? html`<div class="scroll tall"><table><thead><tr><th>Date</th><th>Type</th><th>Amount</th><th>Units</th><th>NAV</th><th></th></tr></thead><tbody>
      ${list.map((t, i) => html`<tr><td>${date(t.date)}</td><td>${t.type}</td><td>${money(t.amount)}</td><td>${price(t.units)}</td><td>${price(t.amount / t.units)}</td><td>${button("Edit", "x-edit", String(f.txns.indexOf(t)))}</td></tr>`)}</tbody></table></div>` : ""}
    <div class="row"><button class="primary" data-action="x-add">Add transaction</button><button data-action="x-close">Close</button></div></div>`);
  dialog.onclick = (event) => {
    const a = event.target.closest("[data-action]")?.dataset;
    if (!a) return;
    if (a.action === "x-close") dialog.close();
    if (a.action === "x-add") txnForm(id, null);
    if (a.action === "x-edit") txnForm(id, Number(a.id));
  };
  if (!dialog.open) dialog.showModal();
}

function txnForm(id, index) {
  const f = fundOf(id);
  const t = index === null ? { date: today(), type: "Purchase", amount: "", units: "" } : f.txns[index];
  askForm(index === null ? "Add transaction" : "Edit transaction", [
    dateField("date", "Date", t.date), { name: "type", label: "Type", options: TXN_TYPES, value: t.type },
    numberField("amount", "Amount (₹)", t.amount, { hint: "Money paid in, or received for a redemption." }), numberField("units", "Units", t.units, { hint: "From your statement." }),
  ], async (v) => {
    notFuture(v.date, "Date");
    const txn = { date: v.date, type: v.type, amount: round(positive(v.amount, "Amount")), units: round(positive(v.units, "Units"), 4), nav: round(v.amount / v.units, 4) };
    await change((l) => { const x = l.funds.find((z) => z.id === id).txns; if (index === null) x.push(txn); else x[index] = txn; });
    setTimeout(() => showTxns(id), 0);
  }, { ok: "Save", remove: index === null ? null : async () => { await change((l) => { l.funds.find((z) => z.id === id).txns.splice(index, 1); }); setTimeout(() => showTxns(id), 0); } });
}

function importTxns() {
  paint(dialog, html`<form class="wide"><h2>Import mutual fund transactions</h2>
    <p>Use a CSV or Excel file with the columns <b>Date, Fund, Type, Amount, Units</b>. Type is Purchase, SIP, Redemption, Switch in or Switch out.</p>
    <p class="note">Include the whole history since your first investment, or the units shown will be too low. Transactions already saved are skipped, so importing twice is safe.</p>
    <div class="row"><button type="button" data-d="template">Download template with your funds</button></div>
    <label>Your file<input type="file" name="file" accept=".csv,.xlsx,.txt" required></label>
    <p class="error" hidden></p><div class="row"><button type="button" data-d="close">Cancel</button><button class="primary">Read file</button></div></form>`);
  const form = dialog.querySelector("form");
  const fail = (message) => { const e = form.querySelector(".error"); e.textContent = message; e.hidden = false; };
  form.querySelector('[data-d="close"]').onclick = () => dialog.close();
  form.querySelector('[data-d="template"]').onclick = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([templateCSV(state.ledger.funds)], { type: "text/csv" }));
    link.download = "fund-transactions-template.csv";
    link.click();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    try {
      const rows = await rowsFromFile(form.file.files[0]);
      if (rows.length < 2) throw new Error("The file has no transactions.");
      reviewTxns(matchTransactions(rows, state.ledger.funds));
    } catch (problem) { fail(problem.message); }
  };
  if (!dialog.open) dialog.showModal();
}

function reviewTxns({ good, bad, skipped }) {
  const funds = new Set(good.map((g) => g.fundId));
  paint(dialog, html`<form class="wide"><h2>Check before adding</h2>
    <p><b>${good.length}</b> new transactions for <b>${funds.size}</b> funds will be added.${skipped ? ` ${skipped} were skipped (blank lines or already saved).` : ""}</p>
    ${bad.length ? html`<p class="error">${bad.length} lines could not be used and will be left out:</p><ul>${bad.slice(0, 12).map((b) => html`<li>Line ${b.line}: ${b.why}</li>`)}</ul>${bad.length > 12 ? html`<p class="note">…and ${bad.length - 12} more.</p>` : ""}` : ""}
    <p class="note">Funds that get transactions switch from your sheet's figures to figures worked out from the transactions.</p>
    <p class="error" hidden></p><div class="row"><button type="button" data-d="close">Cancel</button><button class="primary" ${good.length ? "" : raw("disabled")}>Add ${good.length}</button></div></form>`);
  const form = dialog.querySelector("form");
  form.querySelector('[data-d="close"]').onclick = () => dialog.close();
  form.onsubmit = async (event) => {
    event.preventDefault();
    try {
      await change((l) => { for (const g of good) l.funds.find((f) => f.id === g.fundId).txns.push(g.txn); });
      dialog.close();
      render();
      toast(`Added ${good.length} transactions.`);
    } catch (problem) { const e = form.querySelector(".error"); e.textContent = problem.message; e.hidden = false; }
  };
}

// ---- actions ----
const actions = {
  tab: (id) => {
    state.tab = id;
    const group = menu.find((g) => g.tabs.some(([tab]) => tab === id));
    if (group) state.lastTab[group.name] = id;
    render();
  },
  group: (name) => { const group = menu.find((g) => g.name === name); state.tab = state.lastTab[name] || group.tabs[0][0]; render(); },
  toggle: (id) => { if (state.open.has(id)) state.open.delete(id); else { state.open.add(id); state.pick = id; } render(); },
  "edit-stock": (symbol) => {
    const list = state.ledger.lots.filter((l) => l.symbol === symbol);
    if (list.length === 1) return actions["edit-lot"](list[0].id);
    state.open.add(symbol);
    render();
    toast(`${symbol} has ${list.length} lots. Press Edit next to the lot you want to change.`);
  },
  sort: (id) => { const [table, col] = id.split("|"); sortBy(table, Number(col)); render(); },
  lock: () => location.reload(),
  install: async () => { const p = installPrompt; installPrompt = null; await p.prompt(); render(); },

  buy: (symbol) => {
    const same = state.ledger.lots.filter((l) => l.symbol === symbol).at(-1);
    askForm(symbol ? `Buy more ${symbol}` : "Buy a stock", [
      { name: "symbol", label: "NSE symbol", value: symbol || "", suggest: symbols(), hint: "For example TCS or NIFTYBEES." },
      { name: "name", label: "Company name", value: same?.name || "", optional: true, hint: "Leave empty to fill it in automatically." },
      dateField("buyDate", "Purchase date"), numberField("qty", "Quantity"), numberField("price", "Price per share"),
      numberField("charges", "Total buy charges", 0, { optional: true, hint: "Brokerage, taxes and fees for this order. They are added to your cost." }),
      { name: "broker", label: "Broker", value: same?.broker ?? (brokerNames().at(-1) || ""), suggest: brokerNames().filter(Boolean) },
      { name: "strategy", label: "Strategy", value: same?.strategy || "", optional: true, suggest: strategies(), hint: "For example Momentum or Long term." },
      numberField("stopLoss", "Stop loss price", "", { optional: true }), numberField("target", "Target price", "", { optional: true }),
      { name: "notes", label: "Why you bought", optional: true },
      { name: "setup", label: "Setup (for your journal)", value: same?.setup || "", optional: true, suggest: SETUPS, hint: "For example Breakout or Pullback." },
      numberField("confidence", "Confidence, 1 to 5", "", { optional: true, hint: "How sure you are about this trade. 5 is very sure." }),
    ], async (v) => {
      const sym = v.symbol.toUpperCase().replace(/^(NSE|BOM):/, "");
      if (!/^[A-Z0-9&-]{1,20}$/.test(sym)) throw new Error("Enter the NSE symbol, like TCS.");
      notFuture(v.buyDate, "Purchase date");
      const qty = positive(v.qty, "Quantity");
      const cost = round(positive(v.price, "Price") + (v.charges || 0) / qty, 4);
      if (v.stopLoss && v.stopLoss >= cost) throw new Error("The stop loss should be below your buying price.");
      const confidence = confidenceOf(v.confidence);
      await change((l) => l.lots.push({
        id: newId(), symbol: sym, name: v.name || l.lots.find((x) => x.symbol === sym)?.name || companyName(sym), qty, price: cost, charges: v.charges || 0, serial: nextSerial(l.lots), buyDate: v.buyDate, broker: v.broker,
        remarks: "", strategy: v.strategy, stopLoss: v.stopLoss, target: v.target, notes: v.notes, setup: v.setup || "", confidence, link: "",
      }));
      state.open.add(sym);
      toast(`Added ${qty} ${sym}. Press Refresh to fetch its price and sector.`);
    }, { ok: "Add" });
  },

  sell: (symbol) => {
    const brokers = Array.from(groupBy(state.ledger.lots.filter((l) => l.symbol === symbol), (l) => l.broker), ([value, lots]) => ({ value, label: `${value || "No broker"} (${price(sum(lots, (l) => l.qty))} shares)` }));
    askForm(`Sell ${symbol}`, [
      { name: "broker", label: "Broker", options: brokers, value: brokers[0].value }, numberField("qty", "Quantity"),
      numberField("price", "Sell price per share", quotes()[symbol]?.price), dateField("date", "Sale date"),
      numberField("charges", "Total sell charges", 0, { optional: true, hint: "Brokerage, STT and other fees." }), { name: "reason", label: "Strategy", optional: true, hint: "Leave empty to keep the strategy of the shares." },
      { name: "exitReason", label: "Reason for selling", options: EXIT_REASONS.map((r) => ({ value: r, label: r || "Not stated" })), value: "" },
      { name: "lesson", label: "Lesson from this trade", optional: true },
    ], async (v) => {
      notFuture(v.date, "Sale date");
      await change((l) => sellShares(l, { symbol, broker: v.broker, qty: positive(v.qty, "Quantity"), price: positive(v.price, "Price"), date: v.date, charges: v.charges || 0, reason: v.reason, exitReason: v.exitReason, lesson: v.lesson }));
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
    const charges = lot.charges || 0;
    askForm(`Edit ${lot.symbol}`, [
      { name: "symbol", label: "NSE symbol", value: lot.symbol }, dateField("buyDate", "Purchase date", lot.buyDate), numberField("qty", "Quantity", lot.qty),
      numberField("base", "Price per share before charges", round(lot.price - charges / lot.qty, 4)),
      numberField("charges", "Total buy charges", charges, { optional: true, hint: "Brokerage, taxes and fees for this lot. Cost per share = price + charges ÷ quantity." }),
      numberField("after", "Price per share after charges", round(lot.price, 4), { optional: true, hint: afterNote }),
      { name: "broker", label: "Broker", value: lot.broker, optional: true, suggest: brokerNames().filter(Boolean) },
      { name: "serial", label: "Serial number", value: lot.serial ?? "", optional: true, hint: "Same as in your sheet (for example 12 or 12a); used to sort." },
      { name: "strategy", label: "Strategy", value: lot.strategy, optional: true, suggest: strategies() },
      numberField("stopLoss", "Stop loss price", lot.stopLoss ?? "", { optional: true }), numberField("target", "Target price", lot.target ?? "", { optional: true }),
      { name: "remarks", label: "Remarks", value: lot.remarks || "", optional: true }, { name: "notes", label: "Why you bought", value: lot.notes || "", optional: true },
    ], (v) => {
      const qty = positive(v.qty, "Quantity");
      const { price: cost, charges: total } = priceWithCharges("buy", v, { base: "base", charges: "charges", after: "after" }, round(lot.price, 4), qty, "Price");
      if (v.stopLoss && v.stopLoss >= cost) throw new Error("The stop loss should be below your buying price.");
      const { base, after, ...rest } = v;
      return change((l) => Object.assign(l.lots.find((x) => x.id === id), { ...rest, symbol: v.symbol.toUpperCase(), qty, price: cost, charges: total, serial: serialNo(v.serial) }));
    }, { remove: () => change((l) => { l.lots = l.lots.filter((x) => x.id !== id); }) });
  },

  "edit-sale": (id) => {
    const sale = state.ledger.sales.find((s) => s.id === id);
    const buyCharges = sale.buyCharges || 0, sellCharges = sale.sellCharges || 0;
    askForm(`Edit sale: ${sale.name}`, [
      numberField("qty", "Quantity", sale.qty), numberField("buyBase", "Buy price per share before charges", round(sale.buyPrice - buyCharges / sale.qty, 4)),
      numberField("buyCharges", "Total buy charges", buyCharges, { optional: true }), numberField("buyAfter", "Buy price per share after charges", round(sale.buyPrice, 4), { optional: true, hint: afterNote }),
      numberField("sellBase", "Sell price per share before charges", round(sale.sellPrice + sellCharges / sale.qty, 4)), numberField("sellCharges", "Total sell charges", sellCharges, { optional: true, hint: "Brokerage, STT and other fees on the sale." }),
      numberField("sellAfter", "Sell price per share after charges", round(sale.sellPrice, 4), { optional: true, hint: `${afterNote} This is what you actually receive per share.` }),
      dateField("buyDate", "Purchase date", sale.buyDate), dateField("sellDate", "Sale date", sale.sellDate), { name: "broker", label: "Broker", value: sale.broker, optional: true, suggest: brokerNames().filter(Boolean) },
      { name: "serial", label: "Serial number", value: sale.serial ?? "", optional: true },
      { name: "taxClass", label: "Taxed as", options: [{ value: "equity", label: "Equity" }, { value: "other", label: "Other asset" }, { value: "slab", label: "Debt fund (slab rate)" }], value: sale.taxClass },
      yesNo("excluded", "Leave out of profit and tax", sale.excluded), { name: "note", label: "Note", value: sale.note, optional: true },
    ], (v) => {
      const qty = positive(v.qty, "Quantity");
      const buy = priceWithCharges("buy", v, { base: "buyBase", charges: "buyCharges", after: "buyAfter" }, round(sale.buyPrice, 4), qty, "Buy price");
      const sell = priceWithCharges("sell", v, { base: "sellBase", charges: "sellCharges", after: "sellAfter" }, round(sale.sellPrice, 4), qty, "Sell price");
      const { buyBase, sellBase, buyAfter, sellAfter, ...rest } = v;
      return change((l) => Object.assign(l.sales.find((x) => x.id === id), {
        ...rest, qty, buyCharges: buy.charges, sellCharges: sell.charges, serial: serialNo(v.serial), excluded: v.excluded === "Yes", buyPrice: buy.price, sellPrice: sell.price,
      }));
    }, { remove: () => change((l) => { l.sales = l.sales.filter((x) => x.id !== id); }) });
  },

  // Trading journal: the plan before a trade (open lots) ...
  "journal-lot": (id) => {
    const lot = state.ledger.lots.find((l) => l.id === id);
    askForm(`Journal: ${lot.symbol}, bought ${lot.buyDate}`, [
      { name: "setup", label: "Setup", value: lot.setup || "", optional: true, suggest: SETUPS, hint: "The kind of trade, for example Breakout." },
      numberField("confidence", "Confidence, 1 to 5", lot.confidence ?? "", { optional: true }),
      numberField("stopLoss", "Stop loss price", lot.stopLoss ?? "", { optional: true }), numberField("target", "Target price", lot.target ?? "", { optional: true }),
      { name: "notes", label: "Why you bought", value: lot.notes || "", optional: true },
      { name: "link", label: "Chart link", value: lot.link || "", optional: true, hint: "Paste a TradingView chart link if you like (starting with https://)." },
    ], (v) => {
      if (v.stopLoss && v.stopLoss >= lot.price) throw new Error("The stop loss should be below your buying price.");
      if (v.link && !/^https?:\/\//i.test(v.link)) throw new Error("The link should start with https://");
      const confidence = confidenceOf(v.confidence);
      return change((l) => Object.assign(l.lots.find((x) => x.id === id), { setup: v.setup || "", confidence, stopLoss: v.stopLoss, target: v.target, notes: v.notes, link: v.link || "" }));
    });
  },

  // ... and the review after it (sold trades).
  "journal-sale": (id) => {
    const s = state.ledger.sales.find((x) => x.id === id);
    askForm(`Journal: ${s.name}, sold ${s.sellDate}`, [
      { name: "setup", label: "Setup", value: s.setup || "", optional: true, suggest: SETUPS },
      numberField("confidence", "Confidence, 1 to 5", s.confidence ?? "", { optional: true }),
      numberField("stopLoss", "Stop loss you had planned", s.stopLoss ?? "", { optional: true, hint: "Used to work out R, the gain compared with the risk you planned." }), numberField("target", "Target you had planned", s.target ?? "", { optional: true }),
      { name: "why", label: "Why you bought", value: s.why || "", optional: true },
      { name: "exitReason", label: "Reason for selling", options: EXIT_REASONS.map((r) => ({ value: r, label: r || "Not stated" })), value: s.exitReason || "" },
      { name: "mistakes", label: "Mistakes", value: (s.mistakes || []).join(", "), optional: true, hint: `Separate with commas. For example: ${MISTAKES.slice(0, 3).join(", ")}. Other choices: ${MISTAKES.slice(3).join(", ")}.` },
      { name: "lesson", label: "Lesson", value: s.lesson || "", optional: true },
      { name: "link", label: "Chart link", value: s.link || "", optional: true, hint: "A TradingView link starting with https://" },
    ], (v) => {
      if (v.stopLoss && v.stopLoss >= s.buyPrice) throw new Error("The stop loss should be below your buying price.");
      if (v.link && !/^https?:\/\//i.test(v.link)) throw new Error("The link should start with https://");
      const confidence = confidenceOf(v.confidence);
      return change((l) => Object.assign(l.sales.find((x) => x.id === id), { setup: v.setup || "", confidence, stopLoss: v.stopLoss, target: v.target, why: v.why, exitReason: v.exitReason, mistakes: splitTags(v.mistakes), lesson: v.lesson, link: v.link || "" }));
    });
  },

  // Dividends received on a stock or a fund.
  dividend: (id) => {
    const L = state.ledger;
    const old = id ? (L.dividends || []).find((d) => d.id === id) : null;
    const names = [...symbols(), ...Array.from(new Set(L.sales.filter((s) => !s.fund && s.symbol).map((s) => s.symbol)))];
    const options = Array.from(new Set(names)).sort();
    const fundNames = L.funds.map((f) => `${f.house} ${f.name}`.trim());
    askForm(old ? "Edit dividend" : "Add a dividend", [
      { name: "holding", label: "Stock symbol or fund", value: old?.kind === "fund" ? old.name : old?.symbol || "", suggest: [...options, ...fundNames], hint: "Start typing and choose from the list, for example ITC or a fund name." },
      dateField("date", "Date received", old?.date), numberField("amount", "Amount that reached your account", old?.amount ?? "", { hint: "In rupees, after any tax the company deducted." }),
      { name: "broker", label: "Trading account or platform", value: old?.broker ?? "", optional: true, suggest: brokerNames().filter(Boolean), hint: "Leave empty to use the account of the shares." },
      { name: "note", label: "Note", value: old?.note || "", optional: true },
    ], async (v) => {
      notFuture(v.date, "Date");
      const text = v.holding.trim().toLowerCase();
      const fund = L.funds.find((f) => `${f.house} ${f.name}`.trim().toLowerCase() === text);
      const symbol = options.find((s) => s.toLowerCase() === text.replace(/^(nse|bom):/, ""));
      if (!fund && !symbol) throw new Error("Choose a stock symbol or fund from the list.");
      const broker = v.broker || (fund ? fund.platform : L.lots.find((l) => l.symbol === symbol)?.broker || L.sales.find((s) => s.symbol === symbol)?.broker) || "";
      const entry = fund
        ? { kind: "fund", fundId: fund.id, symbol: "", name: `${fund.house} ${fund.name}`.trim() }
        : { kind: "stock", symbol, name: L.lots.find((l) => l.symbol === symbol)?.name || L.sales.find((s) => s.symbol === symbol)?.name || symbol };
      const row = { ...entry, date: v.date, amount: positive(v.amount, "Amount"), broker, note: v.note };
      await change((l) => {
        l.dividends ||= [];
        if (old) Object.assign(l.dividends.find((d) => d.id === id), row); else l.dividends.push({ id: newId(), ...row });
      });
      toast("Saved.");
    }, old ? { remove: () => change((l) => { l.dividends = l.dividends.filter((d) => d.id !== id); }) } : {});
  },

  print: () => window.print(),

  // Money put into or taken out of a trading account.
  flow: (id) => {
    const old = id ? state.ledger.flows.find((f) => f.id === id) : null;
    askForm(old ? "Edit money entry" : "Add or withdraw money", [
      dateField("date", "Date", old?.date), { name: "platform", label: "Trading account", value: old?.platform ?? "", suggest: brokerNames().filter(Boolean), hint: "For example Dhan. Use the same name as the broker on your shares." },
      { name: "type", label: "What happened", options: [{ value: "Added", label: "I added money" }, { value: "Withdrawn", label: "I took money out" }], value: old?.type || "Added" },
      numberField("amount", "Amount in rupees", old?.amount ?? ""), { name: "note", label: "Note", value: old?.note || "", optional: true },
    ], async (v) => {
      notFuture(v.date, "Date");
      if (!v.platform) throw new Error("Enter the trading account.");
      const known = brokerNames().find((b) => b && b.toLowerCase() === v.platform.toLowerCase());
      const entry = { date: v.date, platform: known || v.platform, type: v.type, amount: positive(v.amount, "Amount"), note: v.note };
      await change((l) => {
        l.flows ||= [];
        if (old) Object.assign(l.flows.find((f) => f.id === id), entry); else l.flows.push({ id: newId(), ...entry });
      });
      toast("Saved.");
    }, old ? { remove: () => change((l) => { l.flows = l.flows.filter((f) => f.id !== id); }) } : {});
  },

  goal: (id) => {
    const old = id ? state.ledger.goals.find((g) => g.id === id) : null;
    const thisYear = new Date().getFullYear();
    askForm(old ? `Edit goal: ${old.name}` : "Add a goal", [
      { name: "name", label: "Goal", value: old?.name || "", hint: "For example Education, Home or Retirement." },
      numberField("year", "Target year", old?.year ?? thisYear + 10), numberField("amount", "Target amount (in that year's rupees)", old?.amount ?? ""),
      numberField("sip", "SIP per month in the plan's first year", old?.sip ?? "", { hint: "The amount for the year entered below; it grows by the yearly increase." }),
      numberField("sipStartYear", "First year of the SIP", old?.sipStartYear ?? thisYear), numberField("stepUp", "Yearly increase in SIP (%)", old?.stepUp ?? 10),
      numberField("saved", "Already saved for this goal", old?.saved ?? 0, { optional: true }), numberField("age", "Age at the goal", old?.age ?? "", { optional: true }),
      { name: "note", label: "Note", value: old?.note || "", optional: true },
    ], async (v) => {
      if (!v.name) throw new Error("Give the goal a name.");
      if (!(v.year >= thisYear) || v.year > thisYear + 60) throw new Error("Enter a target year from this year onwards.");
      const goal = { name: v.name, year: v.year, amount: positive(v.amount, "Target amount"), sip: v.sip || 0, sipStartYear: v.sipStartYear || thisYear, stepUp: v.stepUp || 0, saved: v.saved || 0, age: v.age || null, note: v.note };
      await change((l) => { l.goals ||= []; if (old) Object.assign(l.goals.find((g) => g.id === id), goal); else l.goals.push({ id: newId(), ...goal }); });
    }, old ? { remove: () => change((l) => { l.goals = l.goals.filter((g) => g.id !== id); }) } : {});
  },

  "goal-settings": () => askForm("Return and inflation for the goals", [
    numberField("expectedReturn", "Expected return per year (%)", state.ledger.settings.expectedReturn), numberField("inflation", "Inflation per year (%)", state.ledger.settings.inflation),
    numberField("monthlyExpense", "Monthly expenses today", state.ledger.settings.monthlyExpense ?? "", { optional: true }), numberField("sipTarget", "Monthly SIP target", state.ledger.settings.sipTarget ?? "", { optional: true }),
  ], (v) => change((l) => { Object.assign(l.settings, { expectedReturn: v.expectedReturn, inflation: v.inflation, monthlyExpense: v.monthlyExpense || null, sipTarget: v.sipTarget || null }); })),

  "add-sip": () => {
    if (!state.ledger.funds.length) return toast("Add a fund first (Mutual Funds, My MF).");
    askForm("Add a SIP", [
      { name: "fund", label: "Fund", options: state.ledger.funds.map((f) => ({ value: f.id, label: `${f.house} ${f.name}` })) },
      numberField("amount", "SIP amount per month", ""), numberField("day", "Day of the month", "", { optional: true, hint: "1 to 31" }), dateField("start", "Started on"),
    ], (v) => {
      positive(v.amount, "SIP amount");
      if (v.day && (v.day < 1 || v.day > 31)) throw new Error("The day must be between 1 and 31.");
      return change((l) => l.funds.find((f) => f.id === v.fund).sips.push({ day: v.day || null, amount: v.amount, start: v.start, revised: "" }));
    }, { ok: "Add" });
  },

  "edit-sip": (key) => {
    const [fundId, index] = key.split("|");
    const f = fundOf(fundId);
    const sip = f.sips[Number(index)];
    askForm(`SIP: ${f.house} ${f.name}`, [
      numberField("amount", "SIP amount per month", sip.amount), numberField("day", "Day of the month", sip.day ?? "", { optional: true, hint: "1 to 31" }),
      dateField("start", "Started on", sip.start || "", { optional: true }), dateField("revised", "Amount last changed on", sip.revised || "", { optional: true, hint: "Left empty, it becomes today if you change the amount." }),
    ], (v) => {
      positive(v.amount, "SIP amount");
      if (v.day && (v.day < 1 || v.day > 31)) throw new Error("The day must be between 1 and 31.");
      return change((l) => Object.assign(l.funds.find((x) => x.id === fundId).sips[Number(index)], { amount: v.amount, day: v.day || null, start: v.start || "", revised: v.revised || (v.amount !== sip.amount ? today() : sip.revised || "") }));
    }, { removeLabel: "Stop this SIP", remove: () => change((l) => { l.funds.find((x) => x.id === fundId).sips.splice(Number(index), 1); }) });
  },

  other: (id) => {
    const old = id ? state.ledger.other.find((o) => o.id === id) : null;
    askForm(old ? `Edit ${old.name}` : "Add an investment", [
      { name: "name", label: "Name", value: old?.name || "", hint: "For example HDFC Bank FD 2027." }, { name: "kind", label: "Type", options: KINDS, value: old?.kind || "Fixed deposit" },
      { name: "institution", label: "Held with", value: old?.institution || "", optional: true, hint: "Bank, post office or company." },
      numberField("invested", "Amount invested", old?.invested ?? ""), numberField("rate", "Interest rate per year (%)", old?.rate ?? "", { optional: true }),
      dateField("start", "Started on", old ? old.start : today(), { optional: true }), dateField("maturity", "Matures on", old?.maturity || "", { optional: true }),
      numberField("value", "Value today", old?.value ?? "", { optional: true, hint: "Leave empty to have it worked out from the rate and dates." }),
      { name: "note", label: "Note", value: old?.note || "", optional: true },
    ], (v) => {
      if (!v.name) throw new Error("Give the investment a name.");
      positive(v.invested, "Amount invested");
      if (v.start && v.maturity && v.maturity <= v.start) throw new Error("The maturity date must be after the start date.");
      const item = { name: v.name, kind: v.kind, institution: v.institution, invested: v.invested, rate: v.rate || null, start: v.start || "", maturity: v.maturity || "", value: v.value || null, note: v.note };
      return change((l) => { l.other ||= []; if (old) Object.assign(l.other.find((o) => o.id === id), item); else l.other.push({ id: newId(), ...item }); });
    }, old ? { remove: () => change((l) => { l.other = l.other.filter((o) => o.id !== id); }) } : { ok: "Add" });
  },

  classify: (symbol) => {
    const c = classOf(symbol);
    askForm(`Sector of ${symbol}`, [
      { name: "macro", label: "Macro sector", value: c.macro === "Unclassified" ? "" : c.macro }, { name: "sector", label: "Sector", value: c.sector === "Unclassified" ? "" : c.sector },
      { name: "industry", label: "Industry", value: c.industry === "Unclassified" ? "" : c.industry }, { name: "basic", label: "Basic industry", value: c.basic === "Unclassified" ? "" : c.basic },
    ], (v) => change((l) => { l.classOverrides[symbol] = v; }), { intro: "Your entry is used instead of what is in your classification file." });
  },

  "add-fund": () => askForm("Add mutual fund", [
    { name: "house", label: "Fund house" }, { name: "name", label: "Fund name" }, { name: "category", label: "Category", value: "Equity/Flexi cap", hint: "Type/sub-type, like Equity/Small cap or Debt/Liquid." },
    { name: "platform", label: "Platform", optional: true }, numberField("invested", "Amount invested so far", 0, { hint: "You can add transactions later instead." }), numberField("value", "Current value", 0),
  ], (v) => change((l) => l.funds.push({ id: newId(), ...v, comments: "", sheetXirr: null, sips: [], schemeCode: null, schemeName: "", units: null, txns: [], taxClass: fundTaxClass(v.category), sipStart: "", sipRevised: "", threeYr: null, fiveYr: null, plan: null })), { ok: "Add" }),

  "edit-fund": (id) => {
    const f = fundOf(id);
    askForm(`Edit ${f.house} ${f.name}`, [
      { name: "name", label: "Fund name", value: f.name }, { name: "category", label: "Category", value: f.category }, { name: "platform", label: "Platform", value: f.platform, optional: true },
      { name: "taxClass", label: "Taxed as", options: [{ value: "equity", label: "Equity fund" }, { value: "other", label: "Other (gold, overseas, hybrid)" }, { value: "slab", label: "Debt fund (slab rate)" }], value: f.taxClass },
      numberField("invested", "Amount invested (used when there are no transactions)", f.invested), numberField("value", "Value when units are unknown", f.value), numberField("units", "Units held", f.units ?? "", { optional: true }),
      numberField("sipAmount", "Monthly SIP total", sum(f.sips, (s) => s.amount), { optional: true }), numberField("sipDay", "SIP day of month", f.sips[0]?.day ?? "", { optional: true, hint: "Changing either SIP box replaces all SIP dates of this fund." }),
    ], (v) => change((l) => {
      const fund = l.funds.find((x) => x.id === id);
      const { sipAmount, sipDay, ...rest } = v;
      if (sipAmount !== sum(f.sips, (s) => s.amount) || sipDay !== (f.sips[0]?.day ?? null)) fund.sips = sipAmount ? [{ day: sipDay, amount: sipAmount, start: f.sipStart, revised: "" }] : [];
      Object.assign(fund, rest);
    }), { remove: () => change((l) => { l.funds = l.funds.filter((x) => x.id !== id); }) });
  },

  // Searches public scheme names at mfapi.in: only the fund name typed here is sent.
  "link-fund": (id) => {
    const f = fundOf(id);
    askForm("Find this fund", [{ name: "query", label: "Search words", value: `${f.house.replace(/ MF$/, "")} ${f.name}`, hint: "Shorter searches find more." }], async (v) => {
      const found = await (await fetch(`https://api.mfapi.in/mf/search?q=${encodeURIComponent(v.query)}`)).json();
      if (!found.length) throw new Error("No scheme found. Try fewer words.");
      setTimeout(() => pickScheme(id, found.slice(0, 60)), 0);
    }, { ok: "Search" });
  },

  txns: (id) => showTxns(id),
  "import-txns": () => importTxns(),

  invest: (id) => {
    const f = fundOf(id);
    if (f.txns.length) return txnForm(id, null);
    askForm("Add an investment", [numberField("amount", "Amount invested"), numberField("units", "Units allotted", "", { optional: true, hint: "From the confirmation. Needed for daily valuation." })], (v) => change((l) => {
      const fund = l.funds.find((x) => x.id === id);
      const amount = positive(v.amount, "Amount");
      if (fund.units && !v.units) throw new Error("Enter the units allotted.");
      fund.invested += amount;
      fund.value += amount;
      if (fund.units) fund.units = round(fund.units + v.units, 4);
    }));
  },

  redeem: (id) => {
    const f = fundOf(id);
    const st = fundState(f, navs());
    if (f.txns.length) {
      return askForm(`Redeem ${f.name}`, [numberField("units", "Units redeemed", "", { hint: `You hold about ${price(st.units)} units.` }), numberField("nav", "Redemption NAV", st.nav), dateField("date", "Redemption date")], async (v) => {
        notFuture(v.date, "Redemption date");
        const units = positive(v.units, "Units");
        if (units > st.units + 1e-4) throw new Error("That is more units than you hold.");
        await change((l) => l.funds.find((x) => x.id === id).txns.push({ date: v.date, type: "Redemption", units: round(units, 4), amount: round(units * positive(v.nav, "NAV")), nav: v.nav }));
        toast("Recorded. It appears in Sold with its profit and tax.");
      }, { ok: "Redeem" });
    }
    if (!f.units) return toast("Link this fund (or enter its units) before redeeming.");
    askForm(`Redeem ${f.name}`, [
      numberField("units", "Units redeemed", "", { hint: `You hold about ${price(f.units)} units.` }), numberField("nav", "Redemption NAV", navs()[f.schemeCode]?.nav),
      dateField("buyDate", "Purchase date of these units", ""), dateField("date", "Redemption date"),
      { name: "taxClass", label: "Taxed as", options: [{ value: "equity", label: "Equity fund" }, { value: "other", label: "Other" }, { value: "slab", label: "Debt fund (slab rate)" }], value: f.taxClass },
    ], (v) => change((l) => {
      const fund = l.funds.find((x) => x.id === id);
      const units = positive(v.units, "Units");
      if (units > fund.units + 1e-6) throw new Error("That is more units than you hold.");
      const share = Math.min(1, units / fund.units);
      const cost = fund.invested * share; // average cost until transactions are added
      l.sales.push({ id: newId(), symbol: "", name: `${fund.house} ${fund.name}`, qty: units, buyPrice: cost / units, sellPrice: positive(v.nav, "NAV"),
        buyDate: v.buyDate, sellDate: v.date, broker: fund.platform, strategy: "Redemption", excluded: false, note: "Mutual fund, average cost", taxClass: v.taxClass });
      fund.invested = round(fund.invested - cost);
      fund.value = round(fund.value * (1 - share));
      fund.units = round(fund.units - units, 4);
    }), { ok: "Redeem" });
  },

  "record-sip": (id) => {
    const f = fundOf(id);
    const st = fundState(f, navs());
    const amount = sum(f.sips, (s) => s.amount);
    const day = String(Math.min(...f.sips.map((s) => s.day || 28))).padStart(2, "0");
    askForm(`Record SIP: ${f.name}`, [dateField("date", "SIP date", `${today().slice(0, 8)}${day}`), numberField("amount", "Amount", amount), numberField("units", "Units allotted", st.nav ? round(amount / st.nav, 4) : "", { hint: "Estimated from the latest NAV. Correct it from your SIP confirmation." })], async (v) => {
      notFuture(v.date, "SIP date");
      await change((l) => l.funds.find((x) => x.id === id).txns.push({ date: v.date, type: "SIP", amount: round(positive(v.amount, "Amount")), units: round(positive(v.units, "Units"), 4), nav: round(v.amount / v.units, 4) }));
    }, { ok: "Record" });
  },

  "refresh-funds": () => askForm("Update from your sheet", [{ name: "file", label: "Your sheet as .xlsx", type: "file", accept: ".xlsx" }], async (v) => {
    const fresh = buildLedger(await readWorkbook(await v.file.arrayBuffer()));
    let result, more;
    await change((l) => { result = mergeFundInfo(l, fresh); more = mergeSheetInfo(l, fresh); });
    // Show what was read, on the page, instead of a message that disappears.
    const lots = state.ledger.lots;
    const withSerial = lots.filter((l) => l.serial !== null && l.serial !== undefined).length;
    const saved = !state.unsaved;
    paint(dialog, html`<div><h2>Sheet read</h2>
      <p class="${saved ? "" : "flag"}"><b>${saved ? "Saved." : "NOT saved: add your GitHub token in Settings, otherwise this is lost when you close the page."}</b></p>
      <ul>
        <li>Stock rows in the sheet: <b>${more.sheetLots}</b>. Serial numbers found in the first column: <b>${more.sheetSerials}</b>.</li>
        <li>Your stock lots on the site: <b>${lots.length}</b>. With a serial number now: <b>${withSerial}</b>${more.missing.length ? html`. Not found in the sheet: ${more.missing.slice(0, 15).join(", ")}${more.missing.length > 15 ? "…" : ""}` : ""}.</li>
        <li>Sold rows in the sheet: <b>${more.sheetSales}</b>, with a serial number: <b>${more.sheetSaleSerials}</b>.</li>
        <li>Funds updated: <b>${result.updated}</b>${result.added ? `, new ${result.added}` : ""}. Charges filled in: <b>${more.charges}</b>.${more.goals ? html` Goals read: <b>${more.goals}</b>.` : ""}</li>
      </ul>
      ${more.sheetSerials === 0 ? html`<p class="flag">No serial numbers were found in the “Stock Portfolio” tab of this file. Make sure you chose the latest file (download it again from Google Sheets) and that the numbers are in the first column, under a heading such as “S. No.”.</p>` : ""}
      <p class="note">Your own entries on the site were kept.</p>
      <div class="row"><button class="primary" data-close-report>Close</button></div></div>`);
    dialog.querySelector("[data-close-report]").addEventListener("click", () => dialog.close());
  }, { ok: "Update", keepOpen: true, intro: "Reads fund details (categories, SIP dates, returns, platforms), serial numbers, charges and goals. Everything you typed on the site is kept; goals are read only if you have none." }),

  slab: () => askForm("Your income-tax slab rate", [numberField("slabRate", "Rate in %", state.ledger.settings.slabRate)], (v) => change((l) => { l.settings.slabRate = v.slabRate; })),
  "dismiss-notes": async () => { await change((l) => { l.importNotes = { unmatched: [], dateDiffers: [] }; }); render(); },

  settings: () => askForm("Settings", [
    { name: "token", label: "GitHub token for this device", type: "password", optional: true, hint: gh.hasToken() ? "A token is saved. Leave empty to keep it." : "Needed to save changes and to fetch fresh prices." },
    { name: "task", label: "Also", options: ["Nothing else", "Download encrypted backup", "Replace everything from a new sheet", "Remove token from this device"], value: "Nothing else" },
  ], async (v) => {
    if (v.token) await keepToken(v.token);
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
        toast("Fetching fresh prices and sectors. This takes one to two minutes.");
        let run = null;
        for (let i = 0; i < 60; i++) {
          await new Promise((done) => setTimeout(done, 5000));
          run = await gh.latestRun();
          if (run && Date.parse(run.created_at) >= started && run.status === "completed") break;
          run = null;
        }
        if (!run) throw new Error("Still running. Press Refresh again in a few minutes.");
        if (run.conclusion !== "success") throw new Error("The price update failed. Check the Actions tab of your repository and the PORTFOLIO_PASSWORD secret.");
      }
      await loadData();
      toast(gh.hasToken() ? "Prices refreshed." : "Loaded the last saved prices. Add a token in Settings to fetch new ones.");
    } catch (error) {
      toast(error.message);
    }
    state.busy = false;
    render();
  },
};

function pickScheme(id, found) {
  const fund = fundOf(id);
  askForm("Choose the exact scheme", [
    { name: "code", label: "Scheme", options: found.map((s) => ({ value: String(s.schemeCode), label: s.schemeName })), value: String(found[0].schemeCode), hint: "Check Direct or Regular, and Growth or IDCW, against your statement." },
    numberField("units", "Units held", "", { optional: true, hint: fund.txns.length ? "Not needed: units come from your transactions." : "Leave empty to estimate from the current value." }),
  ], async (v) => {
    const latest = await (await fetch(`https://api.mfapi.in/mf/${Number(v.code)}/latest`)).json();
    const nav = Number(latest.data?.[0]?.nav);
    positive(nav, "The latest NAV");
    const [d, m, y] = latest.data[0].date.split("-");
    await change((l) => {
      const f = l.funds.find((x) => x.id === id);
      Object.assign(f, { schemeCode: v.code, schemeName: found.find((s) => String(s.schemeCode) === v.code).schemeName });
      if (!f.txns.length) f.units = v.units || round(f.value / nav, 3);
    });
    state.prices.navs = { ...navs(), [v.code]: { nav, date: `${y}-${m}-${d}`, prevNav: null } };
    toast(`Linked ${fund.name}.`);
  }, { ok: "Link" });
}

app.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (target) actions[target.dataset.action]?.(target.dataset.id);
});
// Charts: a vertical line follows the pointer and shows both amounts for that date.
const chartData = new WeakMap();
const chartPoints = (svg) => {
  if (!chartData.has(svg)) chartData.set(svg, svg.dataset.points.split(";").map((p) => { const [d, i, v] = p.split(","); return { d, t: Date.parse(d), i: Number(i), v: Number(v) }; }));
  return chartData.get(svg);
};
const svgText = (node, text) => { node.textContent = text; };
function probe(event) {
  const svg = event.target.closest?.("svg[data-chart]");
  if (!svg) return;
  const [W, L, R, T, bottom, top] = svg.dataset.chart.split("|").map(Number);
  const pts = chartPoints(svg);
  const box = svg.getBoundingClientRect();
  const vx = ((event.clientX - box.left) / box.width) * W;
  const t0 = pts[0].t, t1 = pts.at(-1).t;
  const want = t0 + ((vx - L) / (W - L - R)) * (t1 - t0);
  let best = pts[0];
  for (const p of pts) if (Math.abs(p.t - want) < Math.abs(best.t - want)) best = p;
  const px = L + ((best.t - t0) / (t1 - t0 || 1)) * (W - L - R);
  const py = (n) => T + (1 - n / top) * (bottom - T);
  const g = svg.querySelector("[data-probe]");
  g.removeAttribute("hidden");
  g.querySelector(".probe-line").setAttribute("x1", px.toFixed(1)); g.querySelector(".probe-line").setAttribute("x2", px.toFixed(1));
  g.querySelector(".dot-invested").setAttribute("cx", px.toFixed(1)); g.querySelector(".dot-invested").setAttribute("cy", py(best.i).toFixed(1));
  g.querySelector(".dot-value").setAttribute("cx", px.toFixed(1)); g.querySelector(".dot-value").setAttribute("cy", py(best.v).toFixed(1));
  g.querySelector(".probe-tip").setAttribute("transform", `translate(${(px > W - 150 ? px - 142 : px + 10).toFixed(1)} ${T + 4})`);
  svgText(g.querySelector(".tip-date"), date(best.d));
  svgText(g.querySelector(".tip-invested"), `Invested ${money(best.i)}`);
  svgText(g.querySelector(".tip-value"), `Value ${money(best.v)}`);
}
app.addEventListener("pointermove", probe);
app.addEventListener("pointerdown", probe);
app.addEventListener("pointerleave", (event) => { const g = event.target.querySelector?.("[data-probe]"); if (g) g.setAttribute("hidden", ""); }, true);

// Search boxes above the tables: filter as you type, and keep the cursor where it was.
app.addEventListener("input", (event) => {
  const key = event.target.dataset.search;
  if (!key) return;
  const at = event.target.selectionStart;
  state[key] = event.target.value;
  render();
  const box = app.querySelector(`[data-search="${key}"]`);
  box?.focus();
  box?.setSelectionRange(at, at);
});
app.addEventListener("change", (event) => {
  const key = event.target.dataset.change;
  if (key) {
    state[key] = event.target.value;
    if (key === "headerStyle") { try { localStorage.setItem("portfolio-header", state[key]); } catch { /* the choice is simply not remembered */ } }
    render();
  }
});
dialog.addEventListener("close", () => { dialog.onclick = null; });

// ---- start: unlock or first-time setup ----
async function keepToken(token) {
  gh.setToken(token);
  localStorage.setItem(TOKEN_KEY, await encryptJSON(token, state.password));
}

async function loadData() {
  // Sectors come from the file kept in the repository, not from the robot.
  const list = await loadClassification().catch(() => null);
  state.classes = list ? { stocks: list.stocks, file: list.file } : {};
  for (const [file, key] of [["prices.enc", "prices"], ["strength.enc", "strength"], ["history.enc", "history"], ["curve.enc", "curve"]]) {
    const found = await gh.readFile(file).catch(() => null);
    if (!found) continue;
    try { state[key] = await decryptJSON(found.text, state.password); } catch { /* written with another password */ }
  }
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
      state.ledger = migrate(await decryptJSON(file.text, password));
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
    await loadData().catch((error) => toast(error.message));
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
    <p>${ledger.lots.length} purchase lots, ${ledger.sales.length} sold trades, ${ledger.funds.length} mutual funds.</p>
    <table><thead><tr><th>Stocks</th><th>Website</th><th>Your sheet</th><th></th></tr></thead><tbody>${check("Invested", mine.invested, sheet.invested)}${check("Value", mine.value, sheet.value)}</tbody></table>
    <p class="error" hidden></p><div class="row"><button class="primary" data-save>${saving ? "Encrypt and save" : "Open without saving"}</button><button data-back>Back</button></div></div>`);
  app.querySelector("[data-back]").addEventListener("click", () => setup(replacing));
  app.querySelector("[data-save]").addEventListener("click", async (event) => {
    event.target.disabled = true;
    try {
      state.password = password;
      if (token) await keepToken(token);
      if (gh.hasToken()) state.sha = await gh.writeFile("ledger.enc", await encryptJSON(ledger, password), state.sha);
      else state.unsaved = true;
      if (replacing) { ledger.flows = state.ledger.flows || []; ledger.classOverrides = state.ledger.classOverrides || {}; if (state.ledger.goals?.length) ledger.goals = state.ledger.goals; ledger.other = state.ledger.other || []; }
      state.ledger = ledger;
      state.tab = "Stocks";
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

// ---- installable app ----
window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); installPrompt = event; if (state.ledger) render(); });
window.addEventListener("appinstalled", () => { installPrompt = null; if (state.ledger) render(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

try {
  const file = await gh.readFile("ledger.enc");
  if (file) unlock(file);
  else setup();
} catch (error) {
  paint(app, html`<div class="card gate"><p class="error">Could not reach GitHub. ${error.message}</p><p>Wait a few minutes and reload the page.</p></div>`);
}
