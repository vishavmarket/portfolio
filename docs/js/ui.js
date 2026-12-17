// Page building blocks: safe HTML, number formats, sortable tables and the pop-up form.
export class Safe { constructor(value) { this.value = value; } }
const escape = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const piece = (v) => (v instanceof Safe ? v.value : Array.isArray(v) ? v.map(piece).join("") : v === null || v === undefined || v === false ? "" : escape(v));
export const html = (strings, ...values) => new Safe(strings.reduce((out, part, i) => out + piece(values[i - 1]) + part));
export const raw = (text) => new Safe(text);

export function paint(target, content) {
  target.innerHTML = content.value;
  for (const bar of target.querySelectorAll("[data-w]")) bar.style.width = `${bar.dataset.w}%`;
  // Text columns (names, sectors, terms) read left to right: heading and cells line up on the left.
  for (const table of target.querySelectorAll("table")) {
    const heads = Array.from(table.tHead?.rows[0]?.cells || []);
    heads.forEach((th, i) => {
      if (!th.classList.contains("txt")) return;
      for (const row of table.tBodies[0].rows) if (row.cells.length === heads.length) row.cells[i].style.textAlign = "left";
    });
  }
}

// ---- formats ----
const whole = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const fine = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
export const money = (v) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}₹${whole.format(Math.abs(v))}`);
export const price = (v) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : fine.format(v));
// Shares and quantities are shown rounded: whole numbers for quantities, one decimal for prices.
export const whole0 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : whole.format(Math.round(v)));
export const price1 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : new Intl.NumberFormat("en-IN", { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(v));
export const percent = (v) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(1)}%`);
// Annual rates from short holding periods explode; show them as a cap instead.
export const rate = (v) => (v !== null && v !== undefined && v > 10 ? ">1000%" : percent(v));
export const tone = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
export const signed = (v, format = money) => html`<span class="${tone(v)}">${format(v)}</span>`;
export const date = (v) => (v ? new Date(`${v}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" }) : "—");
export const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);

let toastTimer;
export function toast(message) {
  const box = document.querySelector("#toast");
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 6000);
}

export const hooks = { render() {} };

// ---- small pieces ----
export const stat = (label, value, note = "") => html`<div class="card"><small>${label}</small><b>${value}</b><small>${note}</small></div>`;
export const button = (label, action, id = "", extra = "small") => html`<button class="${extra}" data-action="${action}" data-id="${id}">${label}</button>`;
// Opens the share on TradingView in a new tab.
export const chartLink = (url) => html`<a class="chart" href="${url}" target="_blank" rel="noopener noreferrer" title="Open the TradingView chart">Chart ↗</a>`;
export const bars = (title, entries) => {
  const total = sum(entries, (e) => Math.max(0, e[1])) || 1;
  return html`<div class="card"><h2>${title}</h2>${entries.slice().sort((a, b) => b[1] - a[1]).map(([name, v]) => html`
    <div class="split"><span>${name || "Not set"}</span><span>${money(v)} · ${percent(v / total)}</span></div>
    <div class="bar"><i data-w="${(Math.max(0, v) / total) * 100}"></i></div>`)}</div>`;
};
export const select = (name, value, options) => html`<select data-change="${name}">${options.map(([v, label]) => html`<option value="${v}" ${v === value ? raw("selected") : ""}>${label}</option>`)}</select>`;

// ---- sortable tables: click a heading to sort, click again to reverse ----
export const sorting = {}; // table id -> { col, dir }

export function sortBy(id, col) {
  const now = sorting[id];
  sorting[id] = now && now.col === col ? { col, dir: -now.dir } : { col, dir: 0 }; // dir 0 = pick by data type
}

// columns: [{ h: heading, v: item => number | text | null }]. A column without v cannot be sorted.
// sticky: 1 or 2 freezes the headings (and that many first columns) while you scroll.
export function sortedTable({ id, columns, items, row, foot = "", empty = "Nothing here yet.", start = { col: 0, dir: 1 }, sticky = 0 }) {
  if (!items.length) return html`<p class="note">${empty}</p>`;
  const now = sorting[id] || start;
  const column = columns[now.col];
  let ordered = items;
  if (column?.v) {
    const probe = items.map(column.v).find((x) => x !== null && x !== undefined);
    const dir = now.dir || (typeof probe === "string" || column.asc ? 1 : -1);
    now.dir = dir;
    ordered = items.map((item, i) => [item, column.v(item), i]).sort((a, b) => {
      const empty1 = a[1] === null || a[1] === undefined || Number.isNaN(a[1]);
      const empty2 = b[1] === null || b[1] === undefined || Number.isNaN(b[1]);
      if (empty1 || empty2) return empty1 - empty2 || a[2] - b[2]; // blanks always last
      const diff = typeof a[1] === "string" ? a[1].localeCompare(b[1], undefined, { sensitivity: "base" }) : a[1] - b[1];
      return diff * dir || a[2] - b[2];
    }).map((x) => x[0]);
  }
  const head = columns.map((c, i) => {
    const text = i > 0 && c.v && typeof items.map(c.v).find((x) => x !== null && x !== undefined && x !== "") === "string" && !c.right;
    if (!c.v) return html`<th>${c.h}</th>`;
    const on = i === now.col;
    return html`<th class="${text ? "txt" : ""}" title="${c.tip || ""}" aria-sort="${on ? (now.dir > 0 ? "ascending" : "descending") : "none"}"><button class="sorter" data-action="sort" data-id="${id}|${i}">${c.h}${on ? (now.dir > 0 ? " ▲" : " ▼") : ""}</button></th>`;
  });
  return html`<div class="scroll${sticky ? ` sticky sticky-${sticky}` : ""}"><table><thead><tr>${head}</tr></thead><tbody>${ordered.map(row)}${foot}</tbody></table></div>`;
}

// ---- pop-up form ----
const dialog = document.querySelector("#dialog");
export { dialog };

export function askForm(title, fields, submit, extra = {}) {
  const control = (f) => {
    if (f.options) return html`<select name="${f.name}">${f.options.map((o) => html`<option value="${o.value ?? o}" ${(o.value ?? o) === f.value ? raw("selected") : ""}>${o.label ?? o}</option>`)}</select>`;
    const list = f.suggest ? raw(`list="dl-${f.name}"`) : "";
    if (f.type === "file") return html`<input name="${f.name}" type="file" accept="${f.accept || ""}" required>`;
    return html`<input name="${f.name}" type="${f.type || "text"}" value="${f.value ?? ""}" ${list} ${f.type === "number" ? raw('step="any"') : ""} ${f.optional ? "" : raw("required")} autocomplete="off">
      ${f.suggest ? html`<datalist id="dl-${f.name}">${f.suggest.map((s) => html`<option value="${s}">`)}</datalist>` : ""}`;
  };
  paint(dialog, html`<form novalidate><h2>${title}</h2>${extra.intro ? html`<p class="note">${extra.intro}</p>` : ""}
    ${fields.map((f) => html`<label>${f.label}${control(f)}${f.hint ? html`<small>${f.hint}</small>` : ""}</label>`)}
    <p class="error" hidden></p>
    <div class="row">${extra.remove ? html`<button type="button" data-remove>${extra.removeLabel || "Delete"}</button>` : ""}
      <button type="button" data-close>Cancel</button><button class="primary">${extra.ok || "Save"}</button></div></form>`);
  const form = dialog.querySelector("form");
  const run = async (action) => {
    const error = form.querySelector(".error");
    const buttons = form.querySelectorAll("button");
    error.hidden = true;
    buttons.forEach((b) => { b.disabled = true; });
    try {
      await action();
      if (!extra.keepOpen) dialog.close();
      hooks.render();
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
    for (const f of fields) {
      if (f.type === "number") values[f.name] = values[f.name] === "" ? null : Number(values[f.name]);
      else if (typeof values[f.name] === "string") values[f.name] = values[f.name].trim();
    }
    run(() => submit(values));
  });
  form.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  form.querySelector("[data-remove]")?.addEventListener("click", () => { if (confirm("Delete this entry?")) run(extra.remove); });
  if (!dialog.open) dialog.showModal();
}

// ---- line chart: invested against value over time (plain SVG, no library) ----
const compact = (v) => (Math.abs(v) >= 1e7 ? `₹${fine.format(v / 1e7)} Cr` : Math.abs(v) >= 1e5 ? `₹${fine.format(v / 1e5)} L` : `₹${whole.format(v)}`);
const niceStep = (span) => {
  const raw = span / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((x) => x >= raw);
};

// points: [{ date: "YYYY-MM-DD", invested, value }]
export function lineChart(title, points, note = "") {
  if (points.length < 2) return html`<div class="card"><h2>${title}</h2><p class="note">${note || "Not enough history to draw a chart yet."}</p></div>`;
  const W = 640, H = 250, L = 64, R = 12, T = 12, B = 28;
  const max = Math.max(...points.flatMap((p) => [p.invested, p.value]));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const t0 = Date.parse(points[0].date), t1 = Date.parse(points.at(-1).date);
  const x = (d) => L + ((Date.parse(d) - t0) / (t1 - t0 || 1)) * (W - L - R);
  const y = (v) => T + (1 - v / top) * (H - T - B);
  const path = (key) => points.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p[key]).toFixed(1)}`).join("");
  const grid = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const months = Math.max(1, Math.round((t1 - t0) / 2.6e9 / 5));
  const labels = [];
  for (let d = new Date(t0), n = 0; d <= t1; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1)), n++) labels.push(new Date(d));
  const last = points.at(-1);
  const gain = last.value - last.invested;
  return html`<div class="card chart-card"><h2>${title}</h2>
    <p class="row"><span class="key key-invested">Invested ${money(last.invested)}</span><span class="key key-value">Value ${money(last.value)}</span><span>${gain >= 0 ? "Gain" : "Loss"} ${money(Math.abs(gain))}</span></p>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}: invested against value" data-chart="${W}|${L}|${R}|${T}|${H - B}|${top}" data-points="${points.map((p) => `${p.date},${Math.round(p.invested)},${Math.round(p.value)}`).join(";")}">
      ${grid.map((g) => raw(`<line class="grid" x1="${L}" x2="${W - R}" y1="${y(g).toFixed(1)}" y2="${y(g).toFixed(1)}"/><text class="axis" x="${L - 6}" y="${(y(g) + 4).toFixed(1)}" text-anchor="end">${compact(g)}</text>`))}
      ${labels.map((d) => raw(`<text class="axis" x="${x(d.toISOString().slice(0, 10)).toFixed(1)}" y="${H - 8}" text-anchor="middle">${d.toLocaleString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })}</text>`))}
      <path class="line line-invested" d="${path("invested")}"/><path class="line line-value" d="${path("value")}"/>
      <g class="probe" data-probe hidden><line class="probe-line" y1="${T}" y2="${H - B}"/><circle class="probe-dot dot-invested" r="4"/><circle class="probe-dot dot-value" r="4"/>
        <g class="probe-tip"><rect width="132" height="48" rx="5"/><text class="tip-date" x="8" y="14"></text><text class="tip-invested" x="8" y="28"></text><text class="tip-value" x="8" y="42"></text></g></g>
    </svg>${note ? html`<p class="note">${note}</p>` : ""}</div>`;
}
