"use strict";
/* FINANCE OS — standalone recreation (vanilla JS SPA, no build step). */
let S = null;               // full state from /api/state
let section = "dashboard";
let flowPeriod = "month";   // month | quarter | year
const shownBalances = new Set();

const SECTIONS = [
  ["dashboard", "Dashboard", "#2563eb"], ["accounts", "Accounts", "#0ea5e9"],
  ["sms", "SMS Import", "#0891b2"], ["transactions", "Transactions", "#64748b"],
  ["income", "Income", "#16a34a"], ["expenses", "Expenses", "#dc2626"],
  ["budget", "Monthly Budget", "#ea580c"], ["debts", "Debts", "#7c3aed"],
  ["owed", "Money Owed to Me", "#0d9488"], ["savings", "Savings Goals", "#2563eb"],
  ["wishlist", "Wishlist & Purchases", "#db2777"], ["telecom", "Telecom", "#0891b2"],
  ["forecast", "Forecast", "#7c3aed"], ["advisor", "AI Advisor", "#d97706"],
  ["reports", "Reports", "#475569"], ["settings", "Settings", "#334155"],
];
const INCOME_CATS = ["Salary", "Bonus", "Overtime", "Freelance", "Business",
  "Other Income", "Loan received", "Money owed repaid", "Parents' Bills"];
const EXPENSE_CATS = ["Transport", "Food", "Rent", "Internet", "Mobile Data",
  "Voice", "Electricity & Utilities", "Water", "Shopping", "Entertainment",
  "Education", "Health", "Family", "Business", "Taxes", "Debt Repayment",
  "Lending money to others", "Parents' Bills", "Other"];
const PARENTS = "Parents' Bills";
const NON_EARNED = ["Loan received", "Money owed repaid", PARENTS];

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g,
  c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const fmt = n => "ETB " + Number(n || 0).toLocaleString("en-US",
  {minimumFractionDigits: 2, maximumFractionDigits: 2});
const signed = (n, type) => (type === "income" ? "+" : "−") + fmt(Math.abs(n));
const today = () => new Date().toISOString().slice(0, 10);

/* ---- Ethiopian calendar ---- */
const ETH_MONTHS = ["Meskerem", "Tikimt", "Hidar", "Tahsas", "Tir", "Yekatit",
  "Megabit", "Miyazya", "Ginbot", "Sene", "Hamle", "Nehase", "Pagume"];
function toEthiopian(iso) {
  const d = new Date(iso + "T00:00:00Z");
  const a = Math.floor((14 - (d.getUTCMonth() + 1)) / 12);
  const y = d.getUTCFullYear() + 4800 - a;
  const m = (d.getUTCMonth() + 1) + 12 * a - 3;
  const jdn = d.getUTCDate() + Math.floor((153 * m + 2) / 5) + 365 * y
    + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
  const r = (jdn - 1723856) % 1461;
  const n = (r % 365) + 365 * Math.floor(r / 1460);
  return {year: 4 * Math.floor((jdn - 1723856) / 1461) + Math.floor(r / 365)
      - Math.floor(r / 1460),
    month: Math.floor(n / 30) + 1, day: (n % 30) + 1};
}
function fromEthiopian(year, month, day) {
  const jdn = 1723856 + 365 * (year - 1) + Math.floor(year / 4)
    + 30 * (month - 1) + day - 1;
  const a = jdn + 32044, b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor(146097 * b / 4), d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor(1461 * d / 4), m = Math.floor((5 * e + 2) / 153);
  const dd = e - Math.floor((153 * m + 2) / 5) + 1;
  const mm = m + 3 - 12 * Math.floor(m / 10);
  const yy = 100 * b + d - 4800 + Math.floor(m / 10);
  return `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}
const cal = () => (S && S.settings.calendar) || "ethiopian";
function fmtDate(iso) {
  if (!iso) return "—";
  if (cal() === "ethiopian") {
    const e = toEthiopian(iso);
    return `${e.day} ${ETH_MONTHS[e.month - 1]} ${e.year}`;
  }
  return new Date(iso + "T00:00:00").toLocaleDateString("en-GB",
    {day: "numeric", month: "short", year: "numeric"});
}
/* Date field: Ethiopian selects by default, Gregorian input when GC. */
function dateField(name, value) {
  value = value || today();
  if (cal() === "gregorian")
    return `<input type="date" name="${name}" value="${value}">`;
  const e = toEthiopian(value);
  const months = ETH_MONTHS.map((m, i) =>
    `<option value="${i + 1}" ${i + 1 === e.month ? "selected" : ""}>${m}</option>`).join("");
  const days = Array.from({length: 30}, (_, i) =>
    `<option ${i + 1 === e.day ? "selected" : ""}>${i + 1}</option>`).join("");
  return `<div class="row" data-ethdate="${name}">
    <select data-part="day" style="flex:1">${days}</select>
    <select data-part="month" style="flex:2">${months}</select>
    <input data-part="year" type="number" value="${e.year}" style="flex:1">
  </div><div class="stat-sub">${fmtDate(value)} · ${value} GC</div>`;
}
function readDate(form, name) {
  const wrap = form.querySelector(`[data-ethdate="${name}"]`);
  if (!wrap) return form.elements[name].value;
  return fromEthiopian(+wrap.querySelector('[data-part="year"]').value,
    +wrap.querySelector('[data-part="month"]').value,
    +wrap.querySelector('[data-part="day"]').value);
}

/* ---- API ---- */
async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body)});
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Request failed");
  return data;
}
async function refresh() {
  S = await api("/api/state");
  document.documentElement.dataset.theme = S.settings.theme || "light";
  document.documentElement.style.setProperty("--pulse", S.settings.pulse_speed || 1);
  $("#side-ready").textContent = fmt(S.totals.available);
  $("#side-networth").textContent = "Net worth " + fmt(S.totals.net_worth);
  document.querySelectorAll("#cal-toggle button").forEach(b =>
    b.classList.toggle("active", b.dataset.cal === cal()));
  render();
}
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2600);
}
async function act(fn, msg) {
  try { await fn(); closeModal(); await refresh(); if (msg) toast(msg); }
  catch (e) { toast(e.message); }
}

/* ---- derived helpers (mirror server rules) ---- */
const personal = txs => txs.filter(t => t.category !== PARENTS);
const earned = txs => txs.filter(t => t.type === "income" && !NON_EARNED.includes(t.category));
const spent = txs => txs.filter(t => t.type === "expense" && t.category !== PARENTS);
const sum = (txs, f = t => t.total) => txs.reduce((a, t) => a + Number(f(t) || 0), 0);
function inPeriod(iso, period) {
  const d = new Date(iso + "T00:00:00"), now = new Date();
  if (period === "month")
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  if (period === "quarter")
    return d.getFullYear() === now.getFullYear()
      && Math.floor(d.getMonth() / 3) === Math.floor(now.getMonth() / 3);
  return d.getFullYear() === now.getFullYear();
}
const accountName = id => (S.accounts.find(a => a.id === id) || {}).name || "—";
const options = (list, sel) => list.map(x =>
  `<option ${x === sel ? "selected" : ""}>${esc(x)}</option>`).join("");
const accountOptions = sel => S.accounts.map(a =>
  `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(a.name)}</option>`).join("");

/* ---- modal ---- */
function openModal(title, bodyHtml, onSubmit) {
  $("#modal-root").innerHTML = `<div class="modal-bg"><div class="modal">
    <div class="row spread"><h2 style="margin:0">${esc(title)}</h2>
    <button class="btn ghost small" id="modal-x">✕</button></div>
    <form id="modal-form">${bodyHtml}
    <div class="row" style="margin-top:20px">
      <button class="btn" type="submit">Save</button>
      <button class="btn ghost" type="button" id="modal-cancel">Cancel</button>
    </div></form></div></div>`;
  $("#modal-x").onclick = closeModal;
  $("#modal-cancel").onclick = closeModal;
  $(".modal-bg").onclick = e => { if (e.target.classList.contains("modal-bg")) closeModal(); };
  $("#modal-form").onsubmit = e => { e.preventDefault(); onSubmit(e.target); };
}
function closeModal() { $("#modal-root").innerHTML = ""; }
const field = (label, inner) => `<label>${label}</label>${inner}`;
const textIn = (name, val = "", extra = "") =>
  `<input name="${name}" value="${esc(val)}" ${extra}>`;
const numIn = (name, val = "") =>
  `<input name="${name}" type="number" step="0.01" min="0" value="${val}">`;

/* ---- navigation ---- */
function renderNav() {
  $("#nav").innerHTML = SECTIONS.map(([id, name, color]) =>
    `<button data-sec="${id}" class="${id === section ? "active" : ""}">
     <span class="dot" style="background:${color}"></span>${name}</button>`).join("");
  document.querySelectorAll("#nav button").forEach(b => b.onclick = () => {
    section = b.dataset.sec; $("#sidebar").classList.remove("open"); render();
  });
}
function render() {
  renderNav();
  $("#page-title").textContent =
    (SECTIONS.find(s => s[0] === section) || [])[1] || "FINANCE OS";
  const view = $("#view");
  view.className = "view-enter";
  VIEWS[section](view);
}
$("#menu-btn").onclick = () => $("#sidebar").classList.toggle("open");
$("#theme-btn").onclick = () => act(() => api("/api/settings",
  {theme: S.settings.theme === "dark" ? "light" : "dark"}));
document.querySelectorAll("#cal-toggle button").forEach(b =>
  b.onclick = () => act(() => api("/api/settings", {calendar: b.dataset.cal})));


/* ---- shared bits ---- */
function statCard(label, value, sub, color) {
  return `<div class="card"><div class="stat-label" style="color:${color || "var(--muted)"}">
    ${label}</div><div class="stat-value">${value}</div>
    <div class="stat-sub">${sub || ""}</div></div>`;
}
function txTable(txs, showActions = true) {
  if (!txs.length) return `<div class="empty">No transactions yet.</div>`;
  const rows = [...txs].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
    .map(t => `<tr>
      <td><b>${esc(t.description || t.category)}</b>
        ${t.needs_reason ? '<span class="pill" style="color:var(--warn)">needs reason</span>' : ""}
        <div class="stat-sub">${esc(t.category)}${t.reference ? " · " + esc(t.reference) : ""}</div></td>
      <td>${esc(accountName(t.account_id))}</td><td>${fmtDate(t.date)}</td>
      <td><span class="pill ${t.category === PARENTS ? "parents" : ""}">${esc(t.category)}</span></td>
      <td class="${t.type === "income" ? "pos" : "neg"}" style="text-align:right;font-weight:900">
        ${signed(t.total, t.type)}
        ${t.components && t.components.length
          ? `<div class="stat-sub">${fmt(t.amount)} + fees ${fmt(t.total - t.amount)}</div>` : ""}</td>
      ${showActions ? `<td style="white-space:nowrap">
        <button class="btn ghost small" onclick="editTx(${t.id})">Edit</button>
        <button class="btn ghost small" onclick="delRecord('transactions',${t.id})">Delete</button></td>` : ""}
    </tr>`).join("");
  return `<div style="overflow-x:auto"><table><thead><tr><th>Transaction</th>
    <th>Account</th><th>Date</th><th>Category</th><th style="text-align:right">Amount</th>
    ${showActions ? "<th></th>" : ""}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
window.delRecord = (coll, id) => {
  if (confirm("Delete this record?")) act(() => api(`/api/${coll}/${id}`, {_delete: true}), "Deleted");
};
function txForm(type, t = {}) {
  const cats = type === "income" ? INCOME_CATS : EXPENSE_CATS;
  return field("Description", textIn("description", t.description || ""))
    + field("Amount (ETB)", numIn("amount", t.amount ?? ""))
    + field("Fees (ETB, optional — combined into the total)", numIn("fee",
        t.components ? t.components.reduce((a, c) => a + c.amount, 0) : ""))
    + field("Category", `<select name="category">${options(cats, t.category)}</select>`)
    + field("Account", `<select name="account_id">${accountOptions(t.account_id)}</select>`)
    + field("Date", dateField("date", t.date))
    + field("Borrower (only for “Lending money to others”)", textIn("borrower", ""))
    + field("Notes", textIn("notes", t.notes || ""));
}
function readTx(form, type) {
  const fee = Number(form.elements.fee.value || 0);
  return {type, description: form.elements.description.value,
    amount: Number(form.elements.amount.value || 0),
    components: fee ? [{label: "Fee", amount: fee}] : [],
    category: form.elements.category.value,
    account_id: Number(form.elements.account_id.value),
    date: readDate(form, "date"), borrower: form.elements.borrower.value,
    notes: form.elements.notes.value, needs_reason: false, source: "manual"};
}
window.addTx = type => openModal(type === "income" ? "Add Income" : "Add Expense",
  txForm(type), f => act(() => api("/api/transactions", readTx(f, type)), "Saved"));
window.editTx = id => {
  const t = S.transactions.find(x => x.id === id);
  openModal("Edit Transaction", txForm(t.type, t),
    f => act(() => api(`/api/transactions/${id}`, {...t, ...readTx(f, t.type)}), "Saved"));
};

/* ---- dashboard: Money flow ---- */
function flowPaths(n, flip) {
  // Laminar streamline bundles from each source card into the centre ring.
  let paths = "";
  for (let i = 0; i < n; i++) {
    const y0 = 30 + i * (170 / Math.max(n - 1, 1));
    const spread = (i - (n - 1) / 2) * 3;
    for (let k = -2; k <= 2; k++) {
      const y = y0 + k * 4, mid = 115 + spread + k * 2;
      const d = flip
        ? `M300 ${mid} C 380 ${mid}, 420 ${y}, 500 ${y}`
        : `M0 ${y} C 80 ${y}, 120 ${mid}, 200 ${mid}`;
      paths += `<path class="stream" d="${d}"/>`;
      if (k === 0) paths += `<path class="pulse ${flip ? "purple" : "green"}" d="${d}"
        style="animation-delay:${(i * 0.13).toFixed(2)}s"/>`;
    }
  }
  return paths;
}
function viewDashboard(view) {
  const txs = S.transactions.filter(t => inPeriod(t.date, flowPeriod));
  const inc = earned(txs), exp = spent(txs);
  const byCat = {};
  inc.forEach(t => byCat[t.category] = (byCat[t.category] || 0) + t.total);
  const sources = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 4);
  while (sources.length < 3) sources.push([["Salary", "Bonus", "Other Income"][sources.length], 0]);
  const totalIn = sum(inc), totalOut = sum(exp);
  const debtTotal = S.totals.liabilities;
  const needsReason = S.transactions.filter(t => t.needs_reason);
  view.innerHTML = `
  <div class="row spread" style="margin-bottom:14px">
    <div><div class="stat-label">${fmtDate(today())}</div>
    <div style="font-size:22px;font-weight:900">Welcome${S.settings.owner_name ? ", " + esc(S.settings.owner_name) : ""}</div></div>
    <div class="seg">${["month", "quarter", "year"].map(p =>
      `<button data-p="${p}" class="${p === flowPeriod ? "active" : ""}">
       ${p[0].toUpperCase() + p.slice(1)}</button>`).join("")}</div>
  </div>
  <div class="flow-wrap">
    <div class="stat-label" style="color:#cbd5e1">Money flow</div>
    <div class="flow-grid">
      <div class="flow-col">${sources.map(([n, v]) =>
        `<div class="flow-card"><div class="n">${esc(n)}</div>
         <div class="v pos" style="color:#4ade80">${fmt(v)}</div></div>`).join("")}</div>
      <div>
        <svg class="flow-svg" viewBox="0 0 500 230" preserveAspectRatio="none" aria-hidden="true">
          ${flowPaths(sources.length, false)}${flowPaths(3, true)}</svg>
        <div class="flow-ring"><div class="ring">
          <div class="n">Ready to spend</div><div class="v">${fmt(S.totals.available)}</div>
          <div class="n">Net worth ${fmt(S.totals.net_worth)}</div></div></div>
      </div>
      <div class="flow-col">
        <div class="flow-card"><div class="n">Spending</div>
          <div class="v" style="color:#c084fc">${fmt(totalOut)}</div></div>
        <div class="flow-card"><div class="n">Savings</div>
          <div class="v" style="color:#4ade80">${fmt(sum(S.savings_tx.filter(s => inPeriod(s.date, flowPeriod)), s => s.amount))}</div></div>
        <div class="flow-card"><div class="n">Debt</div>
          <div class="v">${fmt(debtTotal)}</div></div>
      </div>
    </div>
    <div class="row" style="margin-top:16px">
      <span class="pill">In ${fmt(totalIn)}</span><span class="pill">Out ${fmt(totalOut)}</span>
      <span class="pill">Kept ${fmt(totalIn - totalOut)}</span>
      <span class="pill">Money owed to you ${fmt(S.totals.money_owed)} (not cash)</span>
    </div>
  </div>
  ${needsReason.length ? `<h2 class="sec">Needs a reason (${needsReason.length})</h2>
    <div class="card">${needsReason.map(t => `
      <div class="row spread" style="padding:8px 0;border-bottom:1px solid var(--border)">
        <div><b>${signed(t.total, t.type)}</b> · ${esc(t.description || "")}
          <div class="stat-sub">${esc(accountName(t.account_id))} · ${fmtDate(t.date)}</div></div>
        ${t.type === "expense" && accountName(t.account_id) === "Telebirr" && t.total < 100
          ? `<span>Was it transport?
             <button class="btn small" onclick="fileReason(${t.id},'Transport')">Yes</button>
             <button class="btn ghost small" onclick="editTx(${t.id})">Something else</button></span>`
          : `<button class="btn ghost small" onclick="editTx(${t.id})">Set reason</button>`}
      </div>`).join("")}</div>` : ""}
  <h2 class="sec">Overview</h2>
  <div class="grid c4">
    ${statCard("Available cash", fmt(S.totals.available), "Across all accounts", "var(--savings)")}
    ${statCard("Net worth", fmt(S.totals.net_worth), "Assets − liabilities")}
    ${statCard("Outstanding debt", fmt(debtTotal), S.debts.filter(d => d.remaining > 0).length + " active", "var(--debt)")}
    ${statCard("Money owed to me", fmt(S.totals.money_owed), "Not counted as cash", "var(--owed)")}
  </div>
  <h2 class="sec">Recent transactions</h2>
  <div class="card">${txTable(S.transactions.slice(-8), false)}</div>`;
  view.querySelectorAll("[data-p]").forEach(b => b.onclick = () => {
    flowPeriod = b.dataset.p; render(); });
}
window.fileReason = (id, category) => {
  const t = S.transactions.find(x => x.id === id);
  act(() => api(`/api/transactions/${id}`, {...t, category, needs_reason: false}),
    "Filed as " + category);
};

/* ---- accounts ---- */
function viewAccounts(view) {
  view.innerHTML = `<div class="row spread" style="margin-bottom:16px">
      <div class="stat-sub">Balances are calculated from opening balance + movements.
      Hidden by default — tap the eye to show.</div>
      <span><button class="btn ghost" onclick="transferForm()">Transfer</button>
      <button class="btn" onclick="accountForm()">Add Account</button></span></div>
    <div class="grid c3">${S.accounts.map(a => `
      <div>
        <div class="debit" style="background:linear-gradient(135deg,${a.color1},${a.color2})"
             onclick="accountDetail(${a.id})">
          <div class="row spread"><span class="bank">${esc(a.name)}</span>
            <span>${esc(a.network || "")}</span></div>
          <div class="chip"></div>
          <div><div class="stat-label" style="color:rgba(255,255,255,.8)">Balance</div>
            <div class="bal">${shownBalances.has(a.id) ? fmt(a.balance) : "ETB ••••"}</div>
            <div class="row spread"><span>${a.last4 ? "•••• " + esc(a.last4) : "ETB"}</span>
            <button class="eye" onclick="event.stopPropagation();toggleBal(${a.id})">
              ${shownBalances.has(a.id) ? "Hide" : "Tap to view"}</button></div>
          </div>
        </div>
      </div>`).join("")}</div>
    <div id="account-detail" style="margin-top:20px"></div>`;
}
window.toggleBal = id => {
  shownBalances.has(id) ? shownBalances.delete(id) : shownBalances.add(id); render(); };
window.accountDetail = id => {
  const a = S.accounts.find(x => x.id === id);
  const txs = S.transactions.filter(t => t.account_id === id);
  $("#account-detail").innerHTML = `<div class="card">
    <div class="row spread"><h2 style="margin:0">${esc(a.name)}</h2>
    <span><button class="btn ghost small" onclick="accountForm(${id})">Edit</button>
    <button class="btn ghost small" onclick="transferForm(${id})">Transfer</button></span></div>
    <div class="stat-value">${fmt(a.balance)}</div>
    <div class="stat-sub">Opening balance ${fmt(a.opening_balance)}</div>
    ${txTable(txs)}</div>`;
};
window.accountForm = id => {
  const a = S.accounts.find(x => x.id === id) || {};
  openModal(id ? "Edit Account" : "Add Account",
    field("Name", textIn("name", a.name || ""))
    + field("Type", `<select name="type">${options(["bank", "mobile", "cash"], a.type)}</select>`)
    + field("Opening balance (ETB)", numIn("opening_balance", a.opening_balance ?? 0))
    + field("Card network (optional, only if real)", textIn("network", a.network || ""))
    + field("Last 4 digits (optional)", textIn("last4", a.last4 || ""))
    + field("Colour 1", `<input name="color1" type="color" value="${a.color1 || "#2563eb"}">`)
    + field("Colour 2", `<input name="color2" type="color" value="${a.color2 || "#7c3aed"}">`),
    f => {
      const data = {name: f.elements.name.value, type: f.elements.type.value,
        opening_balance: Number(f.elements.opening_balance.value || 0),
        network: f.elements.network.value, last4: f.elements.last4.value,
        color1: f.elements.color1.value, color2: f.elements.color2.value};
      act(() => api(id ? `/api/accounts/${id}` : "/api/accounts", data), "Saved");
    });
};
window.transferForm = fromId => openModal("Transfer Money",
  field("From", `<select name="from_account_id">${accountOptions(fromId)}</select>`)
  + field("To", `<select name="to_account_id">${accountOptions()}</select>`)
  + field("Amount (ETB)", numIn("amount"))
  + field("Fee (ETB)", numIn("fee"))
  + field("Date", dateField("date")),
  f => act(() => api("/api/transfer", {
    from_account_id: Number(f.elements.from_account_id.value),
    to_account_id: Number(f.elements.to_account_id.value),
    amount: Number(f.elements.amount.value || 0),
    fee: Number(f.elements.fee.value || 0), date: readDate(f, "date")}),
    "Transfer recorded (not counted as income/expense)"));


/* ---- transactions / income / expenses ---- */
function viewTransactions(view) {
  const txs = S.transactions;
  const parentsIn = sum(txs.filter(t => t.category === PARENTS && t.type === "income"));
  const parentsOut = sum(txs.filter(t => t.category === PARENTS && t.type === "expense"));
  view.innerHTML = `
    <div class="grid c4" style="margin-bottom:16px">
      ${statCard("Total income", fmt(sum(earned(txs))), "Earned only", "var(--income)")}
      ${statCard("Total expenses", fmt(sum(spent(txs))), "Personal spending", "var(--expense)")}
      ${statCard("Net cashflow", fmt(sum(earned(txs)) - sum(spent(txs))), "")}
      ${statCard("Parents' Bills held", fmt(parentsIn - parentsOut),
        "Pass-through, excluded from totals", "var(--parents)")}
    </div>
    <div class="card">
      <div class="row" style="margin-bottom:14px">
        <input id="tx-search" placeholder="Search description, category, reference…" style="flex:2">
        <select id="tx-type" style="flex:1"><option value="">All types</option>
          <option value="income">Income</option><option value="expense">Expenses</option></select>
        <button class="btn ghost" onclick="exportCsv()">Export CSV</button>
        <button class="btn" onclick="addTx('expense')">Add Expense</button>
        <button class="btn" style="background:var(--income)" onclick="addTx('income')">Add Income</button>
      </div>
      <div id="tx-list">${txTable(txs)}</div>
    </div>`;
  const apply = () => {
    const q = $("#tx-search").value.toLowerCase(), ty = $("#tx-type").value;
    $("#tx-list").innerHTML = txTable(txs.filter(t =>
      (!ty || t.type === ty) &&
      JSON.stringify(t).toLowerCase().includes(q)));
  };
  $("#tx-search").oninput = apply; $("#tx-type").onchange = apply;
}
window.exportCsv = () => {
  const head = "date,type,description,category,account,amount,fees,total,reference\n";
  const lines = S.transactions.map(t => [t.date, t.type,
    `"${(t.description || "").replace(/"/g, '""')}"`, `"${t.category}"`,
    `"${accountName(t.account_id)}"`, t.amount,
    (t.total - t.amount).toFixed(2), t.total, t.reference || ""].join(","));
  download("finance-os-transactions.csv", head + lines.join("\n"), "text/csv");
};
function download(name, content, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], {type}));
  a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
function viewIncome(view) { moneyList(view, "income"); }
function viewExpenses(view) { moneyList(view, "expense"); }
function moneyList(view, type) {
  const month = today().slice(0, 7);
  const all = S.transactions.filter(t => t.type === type);
  const personalTxs = type === "income" ? earned(all) : spent(all);
  const monthTxs = personalTxs.filter(t => t.date.startsWith(month));
  const parents = all.filter(t => t.category === PARENTS);
  const byCat = {};
  monthTxs.forEach(t => byCat[t.category] = (byCat[t.category] || 0) + t.total);
  const total = sum(monthTxs) || 1;
  view.innerHTML = `
    <div class="row spread" style="margin-bottom:16px">
      <div class="stat-sub">This month · Parents' Bills shown separately, never in your totals.</div>
      <button class="btn" style="background:${type === "income" ? "var(--income)" : "var(--expense)"}"
        onclick="addTx('${type}')">Add ${type === "income" ? "Income" : "Expense"}</button></div>
    <div class="grid c2" style="margin-bottom:16px">
      ${statCard(type === "income" ? "Earned this month" : "Spent this month",
        fmt(sum(monthTxs)), monthTxs.length + " transactions",
        type === "income" ? "var(--income)" : "var(--expense)")}
      <div class="card" style="border:1.5px dashed var(--parents)">
        <div class="stat-label" style="color:var(--parents)">Parents' Bills (pass-through)</div>
        <div class="stat-value">${fmt(sum(parents.filter(t => t.date.startsWith(month))))}</div>
        <div class="stat-sub">Moves the real balance, excluded from your figures.</div></div>
    </div>
    <div class="card" style="margin-bottom:16px"><h2 style="margin-top:0">By category</h2>
      ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `
        <div style="margin:10px 0"><div class="row spread"><span>${esc(c)}</span>
        <b>${fmt(v)} · ${Math.round(v / total * 100)}%</b></div>
        <div class="bar"><i style="width:${v / total * 100}%;
          background:${type === "income" ? "var(--income)" : "var(--expense)"}"></i></div></div>`).join("")
        || '<div class="empty">Nothing recorded this month.</div>'}
    </div>
    <div class="card">${txTable(all)}</div>`;
}

/* ---- budget ---- */
function viewBudget(view) {
  const month = today().slice(0, 7);
  const lines = S.budget_lines.filter(b => b.month === month);
  const bm = S.budget_months.find(b => b.month === month) || {};
  const actual = {};
  spent(S.transactions.filter(t => t.date.startsWith(month)))
    .forEach(t => actual[t.category] = (actual[t.category] || 0) + t.total);
  view.innerHTML = `
    <div class="row spread" style="margin-bottom:16px">
      <div class="stat-sub">Budget for ${month} · Parents' Bills never count against it.</div>
      <span><button class="btn ghost" onclick="budgetTargets()">Targets</button>
      <button class="btn" style="background:var(--budget)" onclick="budgetLine()">Add Category Budget</button></span></div>
    <div class="grid c3" style="margin-bottom:16px">
      ${statCard("Income target", fmt(bm.income_target || 0), "", "var(--income)")}
      ${statCard("Savings target", fmt(bm.savings_target || 0), "", "var(--savings)")}
      ${statCard("Debt target", fmt(bm.debt_target || 0), "", "var(--debt)")}
    </div>
    <div class="grid c3">${lines.map(b => {
      const used = actual[b.category] || 0, pct = b.amount ? used / b.amount * 100 : 0;
      return `<div class="card"><div class="row spread">
        <b>${esc(b.category)}</b><span class="pill">${Math.round(pct)}%</span></div>
        <div class="stat-value">${fmt(b.amount - used)}</div>
        <div class="stat-sub">left of ${fmt(b.amount)} · spent ${fmt(used)}</div>
        <div class="bar" style="margin:12px 0"><i style="width:${Math.min(pct, 100)}%;
          background:${pct > 100 ? "var(--expense)" : pct > 80 ? "var(--warn)" : "var(--income)"}"></i></div>
        <button class="btn ghost small" onclick="delRecord('budget_lines',${b.id})">Remove</button></div>`;
    }).join("") || '<div class="empty">No budget lines for this month yet.</div>'}</div>`;
}
window.budgetLine = () => openModal("Category Budget",
  field("Category", `<select name="category">${options(EXPENSE_CATS)}</select>`)
  + field("Monthly amount (ETB)", numIn("amount")),
  f => act(() => api("/api/budget_lines", {month: today().slice(0, 7),
    category: f.elements.category.value,
    amount: Number(f.elements.amount.value || 0)}), "Saved"));
window.budgetTargets = () => {
  const month = today().slice(0, 7);
  const bm = S.budget_months.find(b => b.month === month) || {};
  openModal("Monthly Targets",
    field("Income target", numIn("income_target", bm.income_target ?? ""))
    + field("Savings target", numIn("savings_target", bm.savings_target ?? ""))
    + field("Debt repayment target", numIn("debt_target", bm.debt_target ?? "")),
    f => {
      const data = {month, income_target: Number(f.elements.income_target.value || 0),
        savings_target: Number(f.elements.savings_target.value || 0),
        debt_target: Number(f.elements.debt_target.value || 0)};
      act(() => api(bm.id ? `/api/budget_months/${bm.id}` : "/api/budget_months", data), "Saved");
    });
};

/* ---- debts ---- */
function debtOrder(method) {
  const active = S.debts.filter(d => d.remaining > 0);
  return method === "avalanche"
    ? [...active].sort((a, b) => (b.interest_rate ?? -1) - (a.interest_rate ?? -1))
    : [...active].sort((a, b) => a.remaining - b.remaining);
}
function viewDebts(view) {
  const active = S.debts.filter(d => d.remaining > 0);
  const overdue = active.filter(d => d.due_date && d.due_date < today());
  view.innerHTML = `
    <div class="row spread" style="margin-bottom:16px">
      <div class="stat-sub">Unknown interest is shown as unknown — never assumed 0%.</div>
      <button class="btn" style="background:var(--debt)" onclick="debtForm()">Add Debt</button></div>
    <div class="grid c4" style="margin-bottom:16px">
      ${statCard("Outstanding", fmt(S.totals.liabilities), active.length + " active", "var(--debt)")}
      ${statCard("Total repaid", fmt(sum(S.debt_payments, p => p.amount)), "", "var(--income)")}
      ${statCard("Overdue", overdue.length, overdue.map(d => esc(d.creditor)).join(", "), "var(--expense)")}
      ${statCard("Next due", active.filter(d => d.due_date).sort((a, b) =>
        a.due_date.localeCompare(b.due_date)).map(d => fmtDate(d.due_date))[0] || "—", "")}
    </div>
    <div class="grid c2" style="margin-bottom:16px">
      ${["snowball", "avalanche"].map(m => `<div class="card">
        <h2 style="margin-top:0">${m === "snowball" ? "Snowball (smallest first)"
          : "Avalanche (highest interest first)"}</h2>
        ${debtOrder(m).map((d, i) => `<div class="row spread" style="padding:6px 0">
          <span>${i + 1}. ${esc(d.creditor)}</span><b>${fmt(d.remaining)}</b>
          <span class="pill">${d.interest_rate == null || d.interest_rate === ""
            ? "interest unknown" : d.interest_rate + "%"}</span></div>`).join("")
          || '<div class="empty">No active debts.</div>'}</div>`).join("")}
    </div>
    <div class="grid c2">${S.debts.map(d => {
      const pct = d.amount ? d.paid / d.amount * 100 : 0;
      const late = d.remaining > 0 && d.due_date && d.due_date < today();
      return `<div class="card" style="${d.remaining <= 0 ? "opacity:.65" : ""}">
        <div class="row spread"><b style="${d.remaining <= 0 ? "text-decoration:line-through" : ""}">
          ${esc(d.creditor)}</b>
          <span class="pill" style="color:${d.remaining <= 0 ? "var(--income)"
            : late ? "var(--expense)" : "var(--debt)"}">
            ${d.remaining <= 0 ? "Paid" : late ? "Overdue" : "Active"}</span></div>
        <div class="stat-value">${fmt(d.remaining)}</div>
        <div class="stat-sub">of ${fmt(d.amount)} · repaid ${fmt(d.paid)}
          ${d.due_date ? " · due " + fmtDate(d.due_date) : ""}
          · interest ${d.interest_rate == null || d.interest_rate === "" ? "unknown" : d.interest_rate + "%"}</div>
        <div class="bar" style="margin:12px 0"><i style="width:${pct}%;background:var(--debt)"></i></div>
        ${d.remaining > 0 ? `<button class="btn small" style="background:var(--debt)"
          onclick="repayForm(${d.id})">Record Repayment</button>` : ""}
        <button class="btn ghost small" onclick="debtForm(${d.id})">Edit</button>
      </div>`; }).join("") || '<div class="empty">No debts recorded.</div>'}</div>`;
}
window.debtForm = id => {
  const d = S.debts.find(x => x.id === id) || {};
  openModal(id ? "Edit Debt" : "Add Debt",
    field("Creditor", textIn("creditor", d.creditor || ""))
    + field("Amount owed (ETB)", numIn("amount", d.amount ?? ""))
    + field("Interest rate % (leave blank if unknown)",
        `<input name="interest_rate" type="number" step="0.01" value="${d.interest_rate ?? ""}">`)
    + field("Borrowed date", dateField("borrowed_date", d.borrowed_date))
    + field("Due date", dateField("due_date", d.due_date))
    + field("Notes", textIn("notes", d.notes || "")),
    f => act(() => api(id ? `/api/debts/${id}` : "/api/debts", {
      creditor: f.elements.creditor.value,
      amount: Number(f.elements.amount.value || 0),
      interest_rate: f.elements.interest_rate.value === ""
        ? null : Number(f.elements.interest_rate.value),
      borrowed_date: readDate(f, "borrowed_date"), due_date: readDate(f, "due_date"),
      notes: f.elements.notes.value}), "Saved"));
};
window.repayForm = id => {
  const d = S.debts.find(x => x.id === id);
  openModal("Record Repayment — " + d.creditor,
    `<div class="stat-sub">Remaining ${fmt(d.remaining)}. Principal stays exact;
     any fee is added to the money leaving your account.</div>`
    + field("Principal amount (ETB)", numIn("amount"))
    + field("Fee (ETB)", numIn("fee"))
    + field("Paid from", `<select name="account_id">${accountOptions()}</select>`)
    + field("Date", dateField("date")),
    f => act(() => api("/api/debt-repayment", {debt_id: id,
      amount: Number(f.elements.amount.value || 0),
      fee: Number(f.elements.fee.value || 0),
      account_id: Number(f.elements.account_id.value),
      date: readDate(f, "date")}), "Repayment recorded"));
};

/* ---- money owed to me ---- */
function viewOwed(view) {
  view.innerHTML = `
    <div class="row spread" style="margin-bottom:16px">
      <div class="stat-sub">Money owed to you is not available cash and never
      counts toward your balance until repaid into an account.</div>
      <button class="btn" style="background:var(--owed)" onclick="owedForm()">Add Record</button></div>
    <div class="grid c3" style="margin-bottom:16px">
      ${statCard("Still owed to you", fmt(S.totals.money_owed), "", "var(--owed)")}
      ${statCard("Active records", S.receivables.filter(r => r.remaining > 0).length, "")}
      ${statCard("Repaid so far", fmt(sum(S.receivable_payments, p => p.amount)), "", "var(--income)")}
    </div>
    <div class="grid c2">${S.receivables.map(r => {
      const pct = r.amount ? r.repaid / r.amount * 100 : 0;
      return `<div class="card" style="${r.remaining <= 0 ? "opacity:.65" : ""}">
        <div class="row spread"><b>${esc(r.person)}</b>
        <span class="pill" style="color:var(--owed)">${r.status}</span></div>
        <div class="stat-value">${fmt(r.remaining)}</div>
        <div class="stat-sub">of ${fmt(r.amount)} · repaid ${fmt(r.repaid)}
          ${r.expected_date ? " · expected " + fmtDate(r.expected_date) : ""}</div>
        <div class="bar" style="margin:12px 0"><i style="width:${pct}%;background:var(--owed)"></i></div>
        ${r.remaining > 0 ? `<button class="btn small" style="background:var(--owed)"
          onclick="owedRepay(${r.id})">Record Repayment</button>` : ""}
      </div>`; }).join("") || '<div class="empty">Nobody owes you money on record.</div>'}</div>`;
}
window.owedForm = () => openModal("Money Owed to Me",
  field("Person", textIn("person")) + field("Amount (ETB)", numIn("amount"))
  + field("Date borrowed", dateField("date_borrowed"))
  + field("Expected back", dateField("expected_date"))
  + field("Notes", textIn("notes")),
  f => act(() => api("/api/receivables", {person: f.elements.person.value,
    amount: Number(f.elements.amount.value || 0),
    date_borrowed: readDate(f, "date_borrowed"),
    expected_date: readDate(f, "expected_date"),
    notes: f.elements.notes.value}), "Saved"));
window.owedRepay = id => openModal("Record Repayment",
  field("Amount (ETB)", numIn("amount"))
  + field("Received into account (leave as none if not into an account)",
      `<select name="account_id"><option value="">None</option>${accountOptions()}</select>`)
  + field("Date", dateField("date")),
  f => act(() => api("/api/receivable-repayment", {receivable_id: id,
    amount: Number(f.elements.amount.value || 0),
    account_id: f.elements.account_id.value
      ? Number(f.elements.account_id.value) : null,
    date: readDate(f, "date")}), "Recorded"));


/* ---- savings & wishlist ---- */
function viewSavings(view) {
  view.innerHTML = `<div class="row spread" style="margin-bottom:16px">
      <div class="stat-sub">Goal savings are tracked pots; they do not change
      account balances unless you also record a transfer.</div>
      <button class="btn" onclick="goalForm()">Add Goal</button></div>
    <div class="grid c2">${S.savings_goals.map(g => {
      const pct = g.target ? g.saved / g.target * 100 : 0;
      return `<div class="card"><div class="row spread"><b>${esc(g.name)}</b>
        <span class="pill">${Math.round(pct)}%</span></div>
        <div class="stat-value">${fmt(g.saved)}</div>
        <div class="stat-sub">of ${fmt(g.target)}${g.target_date
          ? " · by " + fmtDate(g.target_date) : ""}</div>
        <div class="bar" style="margin:12px 0"><i style="width:${Math.min(pct, 100)}%;
          background:var(--savings)"></i></div>
        <button class="btn small" onclick="goalTx(${g.id})">Add / Withdraw</button>
        <button class="btn ghost small" onclick="delRecord('savings_goals',${g.id})">Delete</button>
      </div>`; }).join("") || '<div class="empty">No savings goals yet.</div>'}</div>`;
}
window.goalForm = () => openModal("Savings Goal",
  field("Name", textIn("name")) + field("Target (ETB)", numIn("target"))
  + field("Target date", dateField("target_date")),
  f => act(() => api("/api/savings_goals", {name: f.elements.name.value,
    target: Number(f.elements.target.value || 0),
    target_date: readDate(f, "target_date")}), "Saved"));
window.goalTx = id => openModal("Goal Deposit / Withdrawal",
  field("Amount (ETB, negative to withdraw)",
    `<input name="amount" type="number" step="0.01">`)
  + field("Date", dateField("date")),
  f => act(() => api("/api/savings_tx", {goal_id: id,
    amount: Number(f.elements.amount.value || 0), date: readDate(f, "date")}), "Saved"));

function viewWishlist(view) {
  view.innerHTML = `<div class="row spread" style="margin-bottom:16px">
      <div class="stat-sub">Virtual Allocation earmarks money only (balances
      untouched, never double-counted). Actual Transfer really moves it.</div>
      <button class="btn" style="background:var(--wishlist)" onclick="wishForm()">Add Item</button></div>
    <div class="grid c3">${S.wishlist_items.map(w => {
      const pct = w.price ? w.saved / w.price * 100 : 0;
      return `<div class="card">
        ${w.image_url ? `<img src="${esc(w.image_url)}" alt=""
          style="width:100%;height:140px;object-fit:cover;border-radius:14px">` : ""}
        <div class="row spread" style="margin-top:10px"><b>${esc(w.name)}</b>
        <span class="pill" style="color:var(--wishlist)">${esc(w.priority || "")}</span></div>
        <div class="stat-value">${fmt(w.price)}</div>
        <div class="stat-sub">saved ${fmt(w.saved)} · ${Math.round(pct)}%
          ${w.category ? " · " + esc(w.category) : ""}
          ${w.link ? ` · <a href="${esc(w.link)}" target="_blank" rel="noopener">store link</a>` : ""}</div>
        <div class="bar" style="margin:12px 0"><i style="width:${Math.min(pct, 100)}%;
          background:var(--wishlist)"></i></div>
        <button class="btn small" style="background:var(--wishlist)"
          onclick="wishTx(${w.id})">Add Savings</button>
        <button class="btn ghost small" onclick="wishForm(${w.id})">Edit</button>
        <button class="btn ghost small" onclick="delRecord('wishlist_items',${w.id})">Delete</button>
      </div>`; }).join("") || '<div class="empty">Wishlist is empty.</div>'}</div>`;
}
window.wishForm = id => {
  const w = S.wishlist_items.find(x => x.id === id) || {};
  openModal(id ? "Edit Item" : "Add Wishlist Item",
    field("Name", textIn("name", w.name || ""))
    + field("Estimated price (ETB)", numIn("price", w.price ?? ""))
    + field("Priority", `<select name="priority">${options(
        ["Essential", "High", "Medium", "Low"], w.priority)}</select>`)
    + field("Category", textIn("category", w.category || ""))
    + field("Image URL (optional)", textIn("image_url", w.image_url || ""))
    + field("Store link (optional)", textIn("link", w.link || ""))
    + field("Deadline", dateField("deadline", w.deadline)),
    f => act(() => api(id ? `/api/wishlist_items/${id}` : "/api/wishlist_items", {
      name: f.elements.name.value, price: Number(f.elements.price.value || 0),
      priority: f.elements.priority.value, category: f.elements.category.value,
      image_url: f.elements.image_url.value, link: f.elements.link.value,
      deadline: readDate(f, "deadline"), status: w.status || "Saving"}), "Saved"));
};
window.wishTx = id => openModal("Add Savings",
  field("Amount (ETB)", numIn("amount"))
  + field("Kind", `<select name="kind">
      <option value="virtual">Virtual Allocation (earmark only)</option>
      <option value="transfer">Actual Transfer (moves real money)</option></select>`)
  + field("From account (for Actual Transfer)",
      `<select name="account_id">${accountOptions()}</select>`)
  + field("Date", dateField("date")),
  f => act(() => api("/api/wishlist_tx", {item_id: id,
    amount: Number(f.elements.amount.value || 0), kind: f.elements.kind.value,
    account_id: Number(f.elements.account_id.value),
    date: readDate(f, "date")}), "Saved"));

/* ---- telecom ---- */
function viewTelecom(view) {
  const pkgs = S.telecom_packages;
  const byCat = {};
  pkgs.forEach(p => byCat[p.category] = (byCat[p.category] || 0) + Number(p.amount || 0));
  view.innerHTML = `<div class="row spread" style="margin-bottom:16px">
      <div class="stat-sub">Package purchases detected from SMS or added manually.
      Allowances are only what the SMS stated — never assumed.</div>
      <button class="btn" style="background:var(--telecom)" onclick="telecomForm()">Add Package</button></div>
    <div class="grid c4" style="margin-bottom:16px">
      ${statCard("Total telecom", fmt(sum(pkgs, p => p.amount)), pkgs.length + " purchases", "var(--telecom)")}
      ${["Data", "Voice", "SMS"].map(c =>
        statCard(c, fmt(byCat[c] || 0), "", "var(--telecom)")).join("")}
    </div>
    <div class="card"><div style="overflow-x:auto"><table>
      <thead><tr><th>Package</th><th>Type</th><th>Date</th><th>Allowance</th>
      <th style="text-align:right">Amount</th><th></th></tr></thead><tbody>
      ${[...pkgs].sort((a, b) => b.date.localeCompare(a.date)).map(p => `<tr>
        <td><b>${esc(p.package_name || "Package")}</b>
          <div class="stat-sub">${esc(p.reference || "")}</div></td>
        <td><span class="pill">${esc(p.category || "")}</span></td>
        <td>${fmtDate(p.date)}</td>
        <td>${[p.data_mb ? p.data_mb + " MB" : "", p.voice_min ? p.voice_min + " min" : "",
               p.sms_units ? p.sms_units + " SMS" : ""].filter(Boolean).join(" · ") || "unknown"}</td>
        <td style="text-align:right;font-weight:900">${fmt(p.amount)}</td>
        <td><button class="btn ghost small" onclick="delRecord('telecom_packages',${p.id})">Delete</button></td>
      </tr>`).join("") || '<tr><td colspan="6" class="empty">No packages recorded.</td></tr>'}
      </tbody></table></div></div>`;
}
window.telecomForm = () => openModal("Add Telecom Package",
  field("Package name", textIn("package_name"))
  + field("Type", `<select name="category">${options(["Data", "Voice", "SMS", "Combo", "Airtime"])}</select>`)
  + field("Amount (ETB)", numIn("amount"))
  + field("Data (MB, if stated)", numIn("data_mb"))
  + field("Voice minutes (if stated)", numIn("voice_min"))
  + field("Phone", textIn("phone")) + field("Date", dateField("date")),
  f => act(() => api("/api/telecom_packages", {
    package_name: f.elements.package_name.value, category: f.elements.category.value,
    amount: Number(f.elements.amount.value || 0),
    data_mb: f.elements.data_mb.value ? Number(f.elements.data_mb.value) : null,
    voice_min: f.elements.voice_min.value ? Number(f.elements.voice_min.value) : null,
    sms_units: null, phone: f.elements.phone.value,
    date: readDate(f, "date"), reference: ""}), "Saved"));

/* ---- forecast & advisor ---- */
function monthlyAverages() {
  const months = {};
  personal(S.transactions).forEach(t => {
    const k = t.date.slice(0, 7);
    months[k] = months[k] || {inc: 0, exp: 0};
    if (t.type === "income" && !NON_EARNED.includes(t.category)) months[k].inc += t.total;
    if (t.type === "expense") months[k].exp += t.total;
  });
  const keys = Object.keys(months).sort().slice(-3);
  if (!keys.length) return {inc: 0, exp: 0, months: 0};
  return {inc: keys.reduce((a, k) => a + months[k].inc, 0) / keys.length,
          exp: keys.reduce((a, k) => a + months[k].exp, 0) / keys.length,
          months: keys.length};
}
function viewForecast(view) {
  const avg = monthlyAverages();
  let balance = S.totals.available, rowsHtml = "";
  const now = new Date();
  for (let i = 1; i <= 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    balance += avg.inc - avg.exp;
    rowsHtml += `<tr><td>${d.toLocaleDateString("en-GB", {month: "short", year: "numeric"})}</td>
      <td class="pos">${fmt(avg.inc)}</td><td class="neg">${fmt(avg.exp)}</td>
      <td><b>${fmt(balance)}</b></td></tr>`;
  }
  view.innerHTML = `<div class="card">
    <div class="pill" style="color:var(--warn)">Estimates — not guaranteed outcomes</div>
    <p class="stat-sub">Based on your average of the last ${avg.months} month(s) with
    recorded personal transactions (Parents' Bills excluded): income ${fmt(avg.inc)}/month,
    expenses ${fmt(avg.exp)}/month. Record more history for a better estimate.</p>
    <table><thead><tr><th>Month</th><th>Expected income</th><th>Expected expenses</th>
    <th>Projected balance</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
}
function healthScore() {
  const avg = monthlyAverages();
  const parts = [];
  if (avg.inc > 0) {
    const rate = (avg.inc - avg.exp) / avg.inc;
    parts.push(["Savings rate", Math.max(0, Math.min(100, rate * 200)),
      `${Math.round(rate * 100)}% of income kept`]);
    const dti = S.totals.liabilities / (avg.inc * 12);
    parts.push(["Debt load", Math.max(0, 100 - dti * 100),
      `Debt is ${Math.round(dti * 100)}% of a year's income`]);
  }
  const emergency = avg.exp > 0 ? S.totals.available / avg.exp : 0;
  parts.push(["Emergency cover", Math.min(100, emergency / 3 * 100),
    `${emergency.toFixed(1)} months of expenses available`]);
  parts.push(["Cash flow", avg.inc >= avg.exp ? 80 : 30,
    avg.inc >= avg.exp ? "Income covers expenses on average"
                        : "Expenses exceed income on average"]);
  const score = Math.round(parts.reduce((a, p) => a + p[1], 0) / parts.length);
  return {score, parts, provisional: S.transactions.length < 10};
}
function viewAdvisor(view) {
  const h = healthScore(), avg = monthlyAverages();
  const topCat = Object.entries(spent(S.transactions).reduce((m, t) => {
    m[t.category] = (m[t.category] || 0) + t.total; return m; }, {}))
    .sort((a, b) => b[1] - a[1])[0];
  const firstDebt = debtOrder("avalanche")[0];
  view.innerHTML = `
    <div class="grid c2" style="margin-bottom:16px">
      <div class="card"><div class="stat-label">Financial health score
        ${h.provisional ? "(provisional — little data yet)" : ""}</div>
        <div class="stat-value">${h.score} / 100</div>
        ${h.parts.map(([n, v, note]) => `<div style="margin:10px 0">
          <div class="row spread"><span>${n}</span><b>${Math.round(v)}</b></div>
          <div class="bar"><i style="width:${v}%;background:var(--warn)"></i></div>
          <div class="stat-sub">${note}</div></div>`).join("")}</div>
      <div class="card"><h2 style="margin-top:0">Facts (from your records)</h2>
        <p>Available cash <b>${fmt(S.totals.available)}</b> · net worth
        <b>${fmt(S.totals.net_worth)}</b> · debt <b>${fmt(S.totals.liabilities)}</b> ·
        owed to you <b>${fmt(S.totals.money_owed)}</b>.</p>
        ${topCat ? `<p>Biggest spending category: <b>${esc(topCat[0])}</b>
          at ${fmt(topCat[1])} all-time.</p>` : ""}
        <h2>Estimates</h2>
        <p>Average month: income ${fmt(avg.inc)}, expenses ${fmt(avg.exp)},
        keeping ${fmt(avg.inc - avg.exp)}.</p>
        <h2>Recommendations</h2>
        ${firstDebt ? `<p>Repay <b>${esc(firstDebt.creditor)}</b> first
          (${fmt(firstDebt.remaining)}${firstDebt.interest_rate != null
            ? ", " + firstDebt.interest_rate + "% interest" : ", interest unknown"}).</p>` : ""}
        <p>${avg.inc > avg.exp
          ? `You can realistically save about ${fmt((avg.inc - avg.exp) * 0.8)} a month
             and keep a buffer.`
          : "Close the gap between income and expenses before adding new commitments."}</p>
        <p class="stat-sub">No invented numbers, no risky investments, no guaranteed returns.</p>
      </div>
    </div>`;
}

/* ---- reports ---- */
function viewReports(view) {
  const parents = S.transactions.filter(t => t.category === PARENTS);
  const pIn = sum(parents.filter(t => t.type === "income"));
  const pOut = sum(parents.filter(t => t.type === "expense"));
  const byCat = {};
  spent(S.transactions).forEach(t => byCat[t.category] = (byCat[t.category] || 0) + t.total);
  const total = sum(spent(S.transactions)) || 1;
  view.innerHTML = `
    <div class="grid c3" style="margin-bottom:16px">
      ${statCard("All-time earned", fmt(sum(earned(S.transactions))), "", "var(--income)")}
      ${statCard("All-time spent", fmt(sum(spent(S.transactions))), "", "var(--expense)")}
      ${statCard("Telecom total", fmt(sum(S.telecom_packages, p => p.amount)),
        S.telecom_packages.length + " packages", "var(--telecom)")}
    </div>
    <div class="card" style="border:1.5px dashed var(--parents);margin-bottom:16px">
      <h2 style="margin-top:0;color:var(--parents)">Parents' Bills (separate)</h2>
      <div class="row"><span>Received <b>${fmt(pIn)}</b></span>
      <span>Paid out <b>${fmt(pOut)}</b></span>
      <span>Still held for them <b>${fmt(pIn - pOut)}</b></span></div>
      <p class="stat-sub">Excluded from your income, expenses, budget, health
      score and forecast; included in real account balances.</p></div>
    <div class="card"><h2 style="margin-top:0">Spending breakdown (all time)</h2>
      ${Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => `
        <div style="margin:10px 0"><div class="row spread"><span>${esc(c)}</span>
        <b>${fmt(v)} · ${Math.round(v / total * 100)}%</b></div>
        <div class="bar"><i style="width:${v / total * 100}%;background:var(--expense)"></i></div></div>`).join("")
        || '<div class="empty">No spending recorded yet.</div>'}
      <div class="row" style="margin-top:16px">
        <button class="btn ghost" onclick="exportCsv()">Transactions CSV</button>
        <button class="btn ghost" onclick="downloadBackup()">Download JSON backup</button>
      </div></div>`;
}
window.downloadBackup = async () => {
  const backup = await api("/api/backup");
  download("finance-os-backup-" + today() + ".json",
    JSON.stringify(backup, null, 2), "application/json");
  toast("Backup downloaded — keep it somewhere safe");
};


/* ---- SMS import (manual paste) ---- */
let smsPreviews = [];
function viewSms(view) {
  view.innerHTML = `<div class="card">
    <p class="stat-sub">Paste one or more SMS messages (Telebirr 127, Awash Bank,
    Dashen Bank), separated by a blank line. Fees (charge, service fee, VAT,
    EDRRF, interest) are combined into the parent transaction total; the
    original amount stays recorded. Duplicates are blocked by reference.
    Credit reminders and due notices are skipped.</p>
    <label>Sender</label>
    <select id="sms-sender"><option>127</option><option>Awash Bank</option>
      <option>DashenBank</option><option value="">Detect from text</option></select>
    <label>SMS text</label>
    <textarea id="sms-text" rows="7" placeholder="Paste SMS here…"></textarea>
    <div class="row" style="margin-top:14px">
      <button class="btn" style="background:var(--telecom)" onclick="smsPreview()">Preview</button>
    </div>
    <div id="sms-results" style="margin-top:18px"></div></div>`;
}
window.smsPreview = async () => {
  const texts = $("#sms-text").value.split(/\n\s*\n/).filter(t => t.trim());
  const sender = $("#sms-sender").value;
  try {
    const {previews} = await api("/api/sms-preview", {texts, sender});
    smsPreviews = previews.map((p, i) => ({...p, text: texts[i], sender}));
    $("#sms-results").innerHTML = smsPreviews.map((p, i) => `
      <div class="card" style="margin-bottom:12px;box-shadow:none">
        <div class="row spread"><b class="${p.type === "income" ? "pos" : "neg"}">
          ${signed(p.total, p.type)}</b>
          <span class="pill">${esc(p.account_name)}</span>
          ${p.duplicate ? '<span class="pill" style="color:var(--warn)">duplicate — will skip</span>' : ""}
          ${p.is_notice ? '<span class="pill" style="color:var(--warn)">notice — will skip</span>' : ""}
        </div>
        <div class="stat-sub">Original ${fmt(p.amount)}
          ${p.components.length ? " + " + p.components.map(c =>
            `${esc(c.label)} ${fmt(c.amount)}`).join(" + ") : ""}
          ${p.party ? " · " + esc(p.party) : ""}${p.reference ? " · " + esc(p.reference) : ""}
          ${p.package ? " · " + esc(p.package.category) + " package" : ""}</div>
        ${p.type === "income" ? `<label>What is this money?</label>
          <select id="sms-class-${i}">
            <option value="regular">Regular income</option>
            <option value="loan">Loan I'm taking (goes to Debts)</option>
            <option value="owed">Money owed to me — repaid</option></select>` : ""}
        ${p.transport_suggestion ? `<div style="margin-top:10px">Was it transport?
          <button class="btn small" onclick="document.getElementById('sms-cat-${i}').value='Transport'">Yes</button></div>` : ""}
        <label>Category</label>
        <select id="sms-cat-${i}">${options(
          p.type === "income" ? INCOME_CATS : EXPENSE_CATS, "Uncategorised")}</select>
      </div>`).join("")
      + (smsPreviews.length
        ? `<button class="btn" onclick="smsImport()">Import ${smsPreviews.length} message(s)</button>` : "");
  } catch (e) { toast(e.message); }
};
window.smsImport = () => {
  const items = smsPreviews.map((p, i) => ({
    text: p.text, sender: p.sender, date: today(),
    category: document.getElementById("sms-cat-" + i).value,
    classification: p.type === "income"
      ? document.getElementById("sms-class-" + i).value : "regular",
  }));
  act(async () => {
    const r = await api("/api/sms-import", {items});
    toast(`Imported ${r.imported.length} transaction(s)`);
  });
};

/* ---- settings ---- */
function viewSettings(view) {
  const st = S.settings;
  view.innerHTML = `<div class="grid c3">
    <div class="card"><h2 style="margin-top:0">Profile</h2>
      <label>Your name</label>
      <input id="set-name" value="${esc(st.owner_name || "")}">
      <div class="stat-sub" style="margin:10px 0">${S.accounts.length} accounts ·
        ${S.transactions.length} transactions · ${S.debts.length} debts</div>
      <button class="btn small" onclick="saveName()">Save</button></div>
    <div class="card"><h2 style="margin-top:0">Appearance</h2>
      <label>Theme</label>
      <div class="seg">${["light", "dark"].map(t =>
        `<button class="${st.theme === t ? "active" : ""}"
          onclick="setSetting('theme','${t}')">${t}</button>`).join("")}</div>
      <label>Light pulse speed — <span id="pulse-label">${st.pulse_speed || 1}×</span></label>
      <input id="pulse-slider" type="range" min="0.25" max="4" step="0.05"
        value="${st.pulse_speed || 1}">
      <div class="row spread stat-sub"><span>0.25× calm</span><span>4× turbo</span></div>
      <button class="btn ghost small" style="margin-top:8px"
        onclick="setSetting('pulse_speed',1)">Reset to 1×</button></div>
    <div class="card"><h2 style="margin-top:0">Calendar &amp; Region</h2>
      <label>Calendar (Ethiopian is the default)</label>
      <div class="seg">
        <button class="${cal() === "ethiopian" ? "active" : ""}"
          onclick="setSetting('calendar','ethiopian')">Ethiopian (ET)</button>
        <button class="${cal() === "gregorian" ? "active" : ""}"
          onclick="setSetting('calendar','gregorian')">Gregorian (GC)</button></div>
      <p class="stat-sub">Today: ${fmtDate(today())}. Budget/report month
      periods stay Gregorian-labelled.</p></div>
    <div class="card"><h2 style="margin-top:0">Data &amp; Backup</h2>
      <p class="stat-sub">Export everything to one JSON file, or restore from
      a backup. Restoring replaces current data and asks you to type RESTORE.</p>
      <div class="row">
        <button class="btn" onclick="downloadBackup()">Download backup (JSON)</button>
        <label class="btn ghost" style="margin:0;cursor:pointer">Restore from backup
          <input id="restore-file" type="file" accept=".json,application/json" hidden>
        </label>
      </div>
      <div id="restore-preview" style="margin-top:14px"></div></div>
    <div class="card" style="border-color:var(--expense)">
      <h2 style="margin-top:0;color:var(--expense)">Danger Zone</h2>
      <p class="stat-sub">Reset FINANCE OS / start fresh: deletes transactions,
      debts, money owed, wishlist, budgets, goals and telecom; keeps your
      accounts at ETB 0. Download a backup first.</p>
      <button class="btn danger" onclick="resetFlow()">Reset FINANCE OS</button></div>
  </div>`;
  const slider = $("#pulse-slider");
  slider.oninput = () => {
    document.documentElement.style.setProperty("--pulse", slider.value);
    $("#pulse-label").textContent = Number(slider.value).toFixed(2) + "×";
  };
  slider.onchange = () => setSetting("pulse_speed", Number(slider.value), true);
  $("#restore-file").onchange = restorePreview;
}
window.saveName = () => setSetting("owner_name", $("#set-name").value);
window.setSetting = (k, v, quiet) =>
  act(() => api("/api/settings", {[k]: v}), quiet ? "" : "Saved");
let pendingBackup = null;
async function restorePreview(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    pendingBackup = JSON.parse(await file.text());
    const {counts} = await api("/api/backup-preview", {backup: pendingBackup});
    $("#restore-preview").innerHTML = `
      <div class="pill" style="color:var(--warn)">This replaces your current data</div>
      <p class="stat-sub">${Object.entries(counts).filter(([, n]) => n)
        .map(([k, n]) => `${n} ${k.replace(/_/g, " ")}`).join(" · ") || "empty backup"}</p>
      <button class="btn ghost small" onclick="downloadBackup()">Download current data first</button>
      <label>Type RESTORE to confirm</label>
      <input id="restore-confirm" placeholder="RESTORE">
      <button class="btn danger" style="margin-top:10px" onclick="doRestore()">Restore backup</button>`;
  } catch (err) { toast(err.message); }
}
window.doRestore = () => act(async () => {
  await api("/api/backup-restore", {backup: pendingBackup,
    confirm: $("#restore-confirm").value});
  toast("Backup restored");
});
window.resetFlow = () => openModal("Reset FINANCE OS",
  `<p>This deletes ${S.transactions.length} transactions, ${S.debts.length} debts,
   ${S.wishlist_items.length} wishlist items and everything else, keeping your
   ${S.accounts.length} accounts at ETB 0.00.</p>
   <button class="btn ghost small" type="button" onclick="downloadBackup()">
     Download backup first</button>`
  + field("Type RESET to confirm", textIn("confirm")),
  f => act(() => api("/api/reset", {confirm: f.elements.confirm.value}),
    "FINANCE OS reset — fresh start"));

const VIEWS = {
  dashboard: viewDashboard, accounts: viewAccounts, sms: viewSms,
  transactions: viewTransactions, income: viewIncome, expenses: viewExpenses,
  budget: viewBudget, debts: viewDebts, owed: viewOwed, savings: viewSavings,
  wishlist: viewWishlist, telecom: viewTelecom, forecast: viewForecast,
  advisor: viewAdvisor, reports: viewReports, settings: viewSettings,
};
refresh().catch(e => { $("#view").innerHTML =
  `<div class="empty">Could not load FINANCE OS: ${esc(e.message)}</div>`; });
