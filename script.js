"use strict";

/* =========================================
   BUDGETPLANNER PRO
   Dashboard + Finance + Kotak Market
========================================= */

const API = {
  status: "/api/status",
  market: "/api/market/status",
  quotes: "/api/market/quotes",
  movers: "/api/market/movers",
  crypto: "/api/crypto/status",
  holdings: "/api/portfolio/holdings"
};

const KEYS = {
  transactions: "bp_transactions",
  watchlist: "bp_watchlist",
  holdings: "bp_holdings",
  goals: "bp_goals",
  payments: "bp_payments"
};

let transactions = load(KEYS.transactions, []);
let watchlist = load(KEYS.watchlist, []);
let holdings = load(KEYS.holdings, []);
let goals = load(KEYS.goals, []);
let payments = load(KEYS.payments, []);

let incomeChart = null;
let expenseChart = null;
let analyticsChart = null;
let marketTimer = null;
let toastTimer = null;

const colors = [
  "#9b7bff", "#36d6a0", "#ff7188",
  "#56a7ff", "#f6c66b", "#e879f9",
  "#22c1c3", "#fb923c"
];

const $ = id => document.getElementById(id);

function load(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return Array.isArray(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function text(id, value) {
  const el = $(id);
  if (el) el.textContent = value;
}

function money(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  }).format(Number(value) || 0);
}

function number(value) {
  if (value === null || value === undefined || value === "") return 0;
  const n = Number(String(value).replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;"
  })[c]);
}

function toast(message) {
  const el = $("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function validDate(value) {
  const d = new Date(String(value || "") + "T00:00:00");
  return Number.isNaN(d.getTime()) ? null : d;
}

function todayString() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0")
  ].join("-");
}

/* =========================================
   NAVIGATION
========================================= */

const titles = {
  overview: "Overview",
  market: "Indian Market",
  crypto: "Crypto Market",
  watchlist: "Watchlist",
  portfolio: "Portfolio",
  finance: "Transactions",
  analytics: "Analytics",
  settings: "Settings"
};

function showPage(name) {
  if (!$ (name)) return;

  document.querySelectorAll(".page").forEach(page =>
    page.classList.toggle("active", page.id === name)
  );

  document.querySelectorAll("[data-page]").forEach(btn =>
    btn.classList.toggle("active", btn.dataset.page === name)
  );

  text("pageTitle", titles[name] || name);

  if (name === "finance") updateFinance();
  if (name === "analytics") updateAnalytics();
  if (name === "portfolio") updatePortfolio();
  if (name === "watchlist") renderWatchlist();
  if (name === "market") {
    fetchMarketQuotes();
    fetchMarketMovers();
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function initializeNavigation() {
  document.querySelectorAll("[data-page]").forEach(button => {
    button.addEventListener("click", () => {
      const page = button.dataset.page;
      if (page) showPage(page);
    });
  });
}

/* =========================================
   TRANSACTIONS
========================================= */

function openTransactionModal() {
  const modal = $("transactionModal");
  if (!modal) return;
  modal.style.display = "flex";

  if ($("date")) $("date").value = todayString();
  if ($("description")) $("description").focus();
}

function closeTransactionModal() {
  const modal = $("transactionModal");
  if (modal) modal.style.display = "none";
}

function initializeTransactionForm() {
  document.querySelectorAll("[data-open-transaction]").forEach(btn =>
    btn.addEventListener("click", openTransactionModal)
  );

  document.querySelectorAll("[data-close-modal]").forEach(btn =>
    btn.addEventListener("click", closeTransactionModal)
  );

  const form = $("recordForm");
  if (!form) return;

  form.addEventListener("submit", event => {
    event.preventDefault();

    const description = $("description").value.trim();
    const amount = number($("amount").value);
    const type = $("type").value.toLowerCase();
    const category = $("category").value;
    const date = $("date").value || todayString();

    if (!description || amount <= 0 || !["income", "expense"].includes(type)) {
      toast("Please enter valid transaction details.");
      return;
    }

    transactions.unshift({
      id: Date.now(),
      description,
      amount,
      type,
      category,
      date
    });

    save(KEYS.transactions, transactions);
    form.reset();
    closeTransactionModal();
    updateAll();
    toast("Transaction added successfully!");
  });
}

function deleteTransaction(id) {
  if (!confirm("Are you sure you want to delete this transaction?")) return;

  transactions = transactions.filter(t => String(t.id) !== String(id));
  save(KEYS.transactions, transactions);
  updateAll();
  toast("Transaction deleted.");
}

function getTotals() {
  let income = 0;
  let expense = 0;
  let monthIncome = 0;
  let monthExpense = 0;

  const now = new Date();

  transactions.forEach(t => {
    const amount = number(t.amount);
    const type = String(t.type).toLowerCase();
    const date = validDate(t.date);

    if (type === "income") income += amount;
    if (type === "expense") expense += amount;

    if (date &&
        date.getMonth() === now.getMonth() &&
        date.getFullYear() === now.getFullYear()) {
      if (type === "income") monthIncome += amount;
      if (type === "expense") monthExpense += amount;
    }
  });

  return {
    income,
    expense,
    balance: income - expense,
    savings: income - expense,
    monthIncome,
    monthExpense
  };
}

/* =========================================
   FINANCE DASHBOARD
========================================= */

function updateDashboard() {
  const t = getTotals();

  text("balance", money(t.balance));
  text("income", money(t.income));
  text("expense", money(t.expense));
  text("savings", money(t.savings));

  text("monthIncome", money(t.monthIncome));
  text("monthExpense", money(t.monthExpense));

  text("financeIncome", money(t.income));
  text("financeExpense", money(t.expense));
  text("financeBalance", money(t.balance));
  text("monthlyExpenses", money(t.monthExpense));

  text("expenseDonutTotal", money(t.expense));

  renderRecentActivity();
  renderTransactionList();
  renderCharts();
  renderGoals();
  renderPayments();
}

function renderRecentActivity() {
  const container = $("recentActivity");
  if (!container) return;

  if (!transactions.length) {
    container.innerHTML = '<tr><td colspan="5" class="empty">No transactions yet.</td></tr>';
    return;
  }

  container.innerHTML = transactions.slice(0, 6).map(t => {
    const isIncome = String(t.type).toLowerCase() === "income";

    return `
      <tr>
        <td><strong>${escapeHTML(t.description)}</strong></td>
        <td>${escapeHTML(t.category || "Other")}</td>
        <td>${escapeHTML(t.date || "-")}</td>
        <td class="${isIncome ? "positive-text" : "negative-text"}">${isIncome ? "Income" : "Expense"}</td>
        <td class="${isIncome ? "positive-text" : "negative-text"}">${isIncome ? "+" : "-"}${money(t.amount)}</td>
      </tr>
    `;
  }).join("");
}

function renderTransactionList() {
  const container = $("transactionList");
  if (!container) return;

  if (!transactions.length) {
    container.innerHTML = '<tr><td colspan="6" class="empty">No transactions yet.</td></tr>';
    return;
  }

  container.innerHTML = transactions.map(t => `
    <tr>
      <td>${escapeHTML(t.description)}</td>
      <td>${escapeHTML(t.category || "Other")}</td>
      <td>${escapeHTML(t.date || "-")}</td>
      <td>${escapeHTML(t.type)}</td>
      <td>${money(t.amount)}</td>
      <td><button class="delete-btn" data-delete="${escapeHTML(t.id)}">Delete</button></td>
    </tr>
  `).join("");

  container.querySelectorAll("[data-delete]").forEach(btn => {
    btn.addEventListener("click", () => deleteTransaction(btn.dataset.delete));
  });
}

function updateFinance() {
  const t = getTotals();
  text("financeIncome", money(t.income));
  text("financeExpense", money(t.expense));
  text("financeBalance", money(t.balance));
  text("monthlyExpenses", money(t.monthExpense));
  renderTransactionList();
}

/* =========================================
   CHARTS
========================================= */

function chartDefaults() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        labels: { color: "#aeb8ce", usePointStyle: true, boxWidth: 7, font: { size: 10 } }
      },
      tooltip: {
        backgroundColor: "#20283b",
        titleColor: "#fff",
        bodyColor: "#dce4f5",
        callbacks: {
          label: context => `${context.dataset.label}: ${money(context.parsed.y ?? context.parsed)}`
        }
      }
    }
  };
}

function buildLast30Days() {
  const labels = [];
  const income = [];
  const expense = [];

  for (let i = 29; i >= 0; i--) {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - i);

    const key = todayKey(date);
    labels.push(date.toLocaleDateString("en-IN", { day: "numeric", month: "short" }));

    let inc = 0;
    let exp = 0;

    transactions.forEach(t => {
      if (t.date !== key) return;
      if (String(t.type).toLowerCase() === "income") inc += number(t.amount);
      if (String(t.type).toLowerCase() === "expense") exp += number(t.amount);
    });

    income.push(inc);
    expense.push(exp);
  }

  return { labels, income, expense };
}

function todayKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function renderCharts() {
  if (typeof Chart === "undefined") return;

  const canvas = $("incomeChart");
  if (canvas) {
    if (incomeChart) incomeChart.destroy();

    const data = buildLast30Days();
    const ctx = canvas.getContext("2d");
    const incomeGradient = ctx.createLinearGradient(0, 0, 0, 230);
    incomeGradient.addColorStop(0, "rgba(54,214,160,.28)");
    incomeGradient.addColorStop(1, "rgba(54,214,160,0)");

    const expenseGradient = ctx.createLinearGradient(0, 0, 0, 230);
    expenseGradient.addColorStop(0, "rgba(255,113,136,.22)");
    expenseGradient.addColorStop(1, "rgba(255,113,136,0)");

    incomeChart = new Chart(canvas, {
      type: "line",
      data: {
        labels: data.labels,
        datasets: [
          {
            label: "Income",
            data: data.income,
            borderColor: "#36d6a0",
            backgroundColor: incomeGradient,
            fill: true,
            tension: .4,
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4
          },
          {
            label: "Expense",
            data: data.expense,
            borderColor: "#ff7188",
            backgroundColor: expenseGradient,
            fill: true,
            tension: .4,
            borderWidth: 2,
            pointRadius: 0,
            pointHoverRadius: 4
          }
        ]
      },
      options: {
        ...chartDefaults(),
        interaction: { intersect: false, mode: "index" },
        scales: {
          x: {
            ticks: { color: "#7f8aa4", maxTicksLimit: 8, font: { size: 9 } },
            grid: { color: "rgba(150,165,200,.06)" }
          },
          y: {
            beginAtZero: true,
            ticks: {
              color: "#7f8aa4",
              font: { size: 9 },
              callback: value => "₹" + Number(value).toLocaleString("en-IN")
            },
            grid: { color: "rgba(150,165,200,.09)" }
          }
        }
      }
    });
  }

  const donut = $("expenseChart");
  if (donut) {
    if (expenseChart) expenseChart.destroy();

    const categories = {};
    transactions
      .filter(t => String(t.type).toLowerCase() === "expense")
      .forEach(t => {
        const name = t.category || "Other";
        categories[name] = (categories[name] || 0) + number(t.amount);
      });

    const names = Object.keys(categories);
    expenseChart = new Chart(donut, {
      type: "doughnut",
      data: {
        labels: names.length ? names : ["No expenses"],
        datasets: [{
          data: names.length ? Object.values(categories) : [1],
          backgroundColor: names.length ? names.map((_, i) => colors[i % colors.length]) : ["#293147"],
          borderWidth: 0,
          hoverOffset: 5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: "76%",
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: c => names.length ? `${c.label}: ${money(c.raw)}` : "No expenses"
            }
          }
        }
      }
    });

    renderExpenseLegend(categories);
  }

  renderSparklines();
}

function renderExpenseLegend(categories) {
  const el = $("expenseLegend");
  if (!el) return;

  const entries = Object.entries(categories);
  if (!entries.length) {
    el.innerHTML = '<p class="empty">No expenses yet.</p>';
    return;
  }

  el.innerHTML = entries.map(([name, amount], i) => `
    <div class="legend-row">
      <span class="legend-name"><i class="legend-dot" style="background:${colors[i % colors.length]}"></i>${escapeHTML(name)}</span>
      <strong>${money(amount)}</strong>
    </div>
  `).join("");
}

function renderSparklines() {
  if (typeof Chart === "undefined") return;

  const t = getTotals();
  const items = [
    ["balanceSpark", t.balance, "#56a7ff"],
    ["incomeSpark", t.income, "#36d6a0"],
    ["expenseSpark", t.expense, "#ff7188"],
    ["savingsSpark", t.savings, "#a58aff"]
  ];

  items.forEach(([id, value, color]) => {
    const canvas = $(id);
    if (!canvas) return;

    const old = Chart.getChart(canvas);
    if (old) old.destroy();

    new Chart(canvas, {
      type: "line",
      data: {
        labels: [1, 2, 3, 4, 5, 6, 7],
        datasets: [{
          data: [value * .72, value * .78, value * .74, value * .86, value * .81, value * .94, value],
          borderColor: color,
          borderWidth: 1.5,
          tension: .4,
          pointRadius: 0
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { enabled: false } },
        scales: { x: { display: false }, y: { display: false } }
      }
    });
  });
}

/* =========================================
   ANALYTICS
========================================= */

function updateAnalytics() {
  const t = getTotals();
  text("analyticsIncome", money(t.income));
  text("analyticsExpense", money(t.expense));
  text("analyticsSavings", money(t.savings));
  text("analyticsCount", transactions.length);

  const canvas = $("analyticsChart");
  if (!canvas || typeof Chart === "undefined") return;

  if (analyticsChart) analyticsChart.destroy();

  const months = {};
  transactions.forEach(item => {
    const date = validDate(item.date);
    if (!date) return;

    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    if (!months[key]) {
      months[key] = {
        label: date.toLocaleDateString("en-IN", { month: "short", year: "numeric" }),
        income: 0,
        expense: 0
      };
    }

    if (String(item.type).toLowerCase() === "income") months[key].income += number(item.amount);
    if (String(item.type).toLowerCase() === "expense") months[key].expense += number(item.amount);
  });

  const keys = Object.keys(months).sort();

  analyticsChart = new Chart(canvas, {
    type: "line",
    data: {
      labels: keys.length ? keys.map(k => months[k].label) : ["No data"],
      datasets: [
        {
          label: "Income",
          data: keys.length ? keys.map(k => months[k].income) : [0],
          borderColor: "#36d6a0",
          backgroundColor: "rgba(54,214,160,.12)",
          fill: true,
          tension: .4
        },
        {
          label: "Expense",
          data: keys.length ? keys.map(k => months[k].expense) : [0],
          borderColor: "#ff7188",
          backgroundColor: "rgba(255,113,136,.1)",
          fill: true,
          tension: .4
        }
      ]
    },
    options: {
      ...chartDefaults(),
      scales: {
        x: { ticks: { color: "#8790a8" }, grid: { color: "#ffffff0b" } },
        y: { beginAtZero: true, ticks: { color: "#8790a8" }, grid: { color: "#ffffff0b" } }
      }
    }
  });
}

/* =========================================
   GOALS AND PAYMENTS
========================================= */

function renderGoals() {
  const el = $("goalPreview");
  if (!el) return;

  if (!goals.length) {
    el.innerHTML = '<p class="empty">No saving goals added yet.</p>';
    return;
  }

  el.innerHTML = goals.slice(0, 4).map(g => {
    const target = number(g.target);
    const saved = number(g.saved);
    const percent = target > 0 ? Math.min(100, saved / target * 100) : 0;

    return `
      <div class="goal-item">
        <div class="goal-info"><strong>${escapeHTML(g.name || "Saving goal")}</strong><span>${Math.round(percent)}%</span></div>
        <div class="goal-info"><span>${money(saved)} saved</span><span>${money(target)}</span></div>
        <div class="progress"><span style="width:${percent}%"></span></div>
      </div>
    `;
  }).join("");
}

function renderPayments() {
  const el = $("upcomingPayments");
  if (!el) return;

  if (!payments.length) {
    el.innerHTML = '<p class="empty">No upcoming payments.</p>';
    return;
  }

  el.innerHTML = payments.slice(0, 5).map(p => `
    <div class="simple-row">
      <div><strong>${escapeHTML(p.name || p.description || "Payment")}</strong><small>${escapeHTML(p.date || "Date not set")}</small></div>
      <strong>${money(p.amount)}</strong>
    </div>
  `).join("");
}

/* =========================================
   PORTFOLIO
========================================= */

function updatePortfolio() {
  const investment = holdings.reduce((sum, h) => sum + number(h.investment), 0);
  const current = holdings.reduce((sum, h) => sum + number(h.currentValue), 0);

  text("portfolioInvestment", money(investment));
  text("portfolioCurrentValue", money(current));
  text("portfolioPL", money(current - investment));
  text("holdingCount", holdings.length);
  text("totalInvestment", money(investment));
  text("currentValue", money(current));
  text("totalPL", "P/L: " + money(current - investment));

  const table = $("portfolioTable");
  if (!table) return;

  if (!holdings.length) {
    table.innerHTML = '<tr><td colspan="4" class="empty">No holdings added yet.</td></tr>';
    return;
  }

  table.innerHTML = holdings.map(h => {
    const pl = number(h.currentValue) - number(h.investment);
    return `<tr>
      <td>${escapeHTML(h.name || h.symbol || "Asset")}</td>
      <td>${money(h.investment)}</td>
      <td>${money(h.currentValue)}</td>
      <td class="${pl >= 0 ? "positive-text" : "negative-text"}">${money(pl)}</td>
    </tr>`;
  }).join("");
}

function addHolding() {
  const name = prompt("Enter stock or asset name:");
  if (!name || !name.trim()) return;

  const investment = number(prompt("Enter invested amount (₹):"));
  if (investment <= 0) {
    toast("Enter a valid investment amount.");
    return;
  }

  const currentValue = number(prompt("Enter current value (₹):", String(investment)));
  holdings.push({
    id: Date.now(),
    name: name.trim(),
    investment,
    currentValue
  });

  save(KEYS.holdings, holdings);
  updatePortfolio();
  toast("Holding added.");
}

/* =========================================
   WATCHLIST
========================================= */

function renderWatchlist() {
  const container = $("savedWatchlist");
  const preview = $("overviewWatchlist");

  const html = watchlist.length
    ? watchlist.map(item => `
        <div class="watch-card">
          <strong>${escapeHTML(item.symbol)}</strong>
          <button data-remove-watch="${escapeHTML(item.symbol)}">Remove</button>
        </div>
      `).join("")
    : '<p class="empty">No watchlist items yet.</p>';

  if (container) container.innerHTML = html;
  if (preview) preview.innerHTML = watchlist.length
    ? watchlist.slice(0, 4).map(item => `<div class="simple-row"><strong>${escapeHTML(item.symbol)}</strong><span>Saved</span></div>`).join("")
    : '<p class="empty">Your watchlist is empty.</p>';

  document.querySelectorAll("[data-remove-watch]").forEach(btn => {
    btn.addEventListener("click", () => {
      watchlist = watchlist.filter(x => x.symbol !== btn.dataset.removeWatch);
      save(KEYS.watchlist, watchlist);
      renderWatchlist();
    });
  });
}

function addWatchlistSymbol() {
  const symbol = prompt("Enter symbol (example: RELIANCE):");
  if (!symbol || !symbol.trim()) return;

  const clean = symbol.trim().toUpperCase();
  if (watchlist.some(x => x.symbol === clean)) {
    toast("Symbol already in watchlist.");
    return;
  }

  watchlist.push({ symbol: clean });
  save(KEYS.watchlist, watchlist);
  renderWatchlist();
  toast("Symbol added to watchlist.");
}

/* =========================================
   MARKET DATA HELPERS
========================================= */

async function getJSON(url) {
  const response = await fetch(url, { cache: "no-store" });
  const raw = await response.text();

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("Server returned an invalid response.");
  }

  if (!response.ok) {
    throw new Error(data.message || data.error || `HTTP ${response.status}`);
  }

  return data;
}

function firstValue(obj, fields) {
  for (const field of fields) {
    const value = obj?.[field];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return null;
}

function getPrice(q) {
  return number(firstValue(q, [
    "ltp", "last_traded_price", "lastPrice", "last_price",
    "price", "close", "close_price", "lastTradedPrice"
  ]));
}

function getChange(q) {
  return number(firstValue(q, [
    "change", "net_change", "netChange", "change_value", "price_change"
  ]));
}

function getPercent(q) {
  const v = firstValue(q, [
    "per_change", "percent_change", "change_percent",
    "pChange", "percentChange", "changePercent"
  ]);
  return number(v);
}

function getSymbol(q) {
  return String(firstValue(q, [
    "display_symbol", "tradingSymbol", "trading_symbol",
    "symbol", "pSymbol", "exchange_token", "instrumentName",
    "name", "company_name"
  ]) || "").trim();
}

function getVolume(q) {
  return firstValue(q, ["volume", "total_volume", "tradedVolume", "qty", "ttq"]);
}

function unwrapRows(data) {
  if (Array.isArray(data)) return data;

  if (!data || typeof data !== "object") return [];

  for (const key of ["data", "quotes", "result", "results", "items", "stocks", "records"]) {
    const value = data[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === "object") {
      const nested = unwrapRows(value);
      if (nested.length) return nested;
    }
  }

  // Some APIs return quote objects keyed by token/symbol.
  const values = Object.values(data).filter(v =>
    v && typeof v === "object" &&
    !Array.isArray(v) &&
    (getPrice(v) > 0 || getSymbol(v))
  );

  return values;
}

function formatChange(q) {
  const change = getChange(q);
  const percent = getPercent(q);
  const sign = change > 0 ? "+" : "";
  return `${sign}${change.toFixed(2)} (${sign}${percent.toFixed(2)}%)`;
}

function setChangeStyle(id, change) {
  const el = $(id);
  if (!el) return;
  el.classList.remove("positive-text", "negative-text", "green-text", "red-text");
  el.classList.add(change >= 0 ? "positive-text" : "negative-text");
}

function findQuote(rows, names) {
  const wanted = names.map(x => x.toLowerCase());

  return rows.find(q => {
    const values = [
      q.symbol, q.name, q.tradingSymbol, q.trading_symbol,
      q.display_symbol, q.pSymbol, q.exchange_token,
      q.instrumentName, q.company_name
    ].filter(Boolean).map(x => String(x).toLowerCase());

    return values.some(v => wanted.some(w => v === w || v.includes(w)));
  });
}

function updateIndexCard(q, priceId, changeId) {
  if (!q) return;

  const price = getPrice(q);
  const change = getChange(q);

  text(priceId, price > 0 ? price.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }) : "--");

  text(changeId, formatChange(q));
  setChangeStyle(changeId, change);
}

/* =========================================
   MARKET QUOTES
========================================= */

async function fetchMarketQuotes() {
  try {
    const data = await getJSON(API.quotes);
    const rows = unwrapRows(data);

    if (!rows.length) {
      text("marketUpdate", "No stock quotes returned by API.");
      return;
    }

    renderMarketQuotes(rows);
    text("marketUpdate", "Updated: " + new Date().toLocaleTimeString("en-IN"));
  } catch (error) {
    console.error("Market quotes:", error);
    text("marketUpdate", "Market quotes unavailable: " + error.message);
  }
}

function renderMarketQuotes(rows) {
  const nifty = findQuote(rows, ["NIFTY 50", "NIFTY"]);
  const bank = findQuote(rows, ["NIFTY BANK", "BANK NIFTY", "NIFTYBANK"]);
  const sensex = findQuote(rows, ["SENSEX", "BSE SENSEX"]);

  updateIndexCard(nifty, "niftyPrice", "niftyChange");
  updateIndexCard(bank, "bankNiftyPrice", "bankNiftyChange");
  updateIndexCard(sensex, "sensexPrice", "sensexChange");

  updateIndexCard(nifty, "overviewNifty", "overviewNiftyChange");
  updateIndexCard(bank, "overviewBankNifty", "overviewBankChange");
  updateIndexCard(sensex, "overviewSensex", "overviewSensexChange");

  const table = $("nseStockTable");
  if (!table) return;

  const stocks = rows.filter(q => {
    const symbol = getSymbol(q);
    return symbol && getPrice(q) > 0 &&
      !/NIFTY|SENSEX/i.test(symbol);
  });

  if (!stocks.length) {
    table.innerHTML = '<tr><td colspan="4" class="empty">No individual stock quotes returned. Only index quotes may be available.</td></tr>';
    return;
  }

  table.innerHTML = stocks.slice(0, 30).map(q => {
    const symbol = getSymbol(q);
    const change = getChange(q);
    const volume = getVolume(q);

    return `<tr>
      <td><strong>${escapeHTML(symbol)}</strong></td>
      <td>${money(getPrice(q))}</td>
      <td class="${change >= 0 ? "positive-text" : "negative-text"}">${formatChange(q)}</td>
      <td>${volume === null ? "--" : escapeHTML(Number(volume).toLocaleString("en-IN"))}</td>
    </tr>`;
  }).join("");
}

/* =========================================
   TOP GAINERS AND LOSERS
========================================= */

function findMoverArrays(data) {
  const root = data?.data && typeof data.data === "object" ? data.data : data;

  const gainers =
    root?.gainers || root?.topGainers || root?.top_gainers ||
    root?.top_15_gainers || root?.top15Gainers || [];

  const losers =
    root?.losers || root?.topLosers || root?.top_losers ||
    root?.top_15_losers || root?.top15Losers || [];

  return {
    gainers: unwrapRows(gainers),
    losers: unwrapRows(losers)
  };
}

function renderMoversList(id, stocks, isGainer) {
  const el = $(id);
  if (!el) return;

  if (!stocks.length) {
    el.innerHTML = '<p class="empty">No mover data returned by API.</p>';
    return;
  }

  el.innerHTML = stocks.slice(0, 15).map(q => {
    const symbol = getSymbol(q) || "Unknown";
    const change = getChange(q);
    const percent = getPercent(q);
    const price = getPrice(q);

    return `
      <div class="mover-row">
        <strong>${escapeHTML(symbol)}</strong>
        <span>${price > 0 ? money(price) : "--"}</span>
        <b class="${isGainer ? "positive-text" : "negative-text"}">
          ${percent > 0 ? "+" : ""}${percent.toFixed(2)}%
        </b>
      </div>
    `;
  }).join("");
}

async function fetchMarketMovers() {
  try {
    const data = await getJSON(API.movers);
    const lists = findMoverArrays(data);

    renderMoversList("topGainers", lists.gainers, true);
    renderMoversList("topLosers", lists.losers, false);
  } catch (error) {
    console.error("Market movers:", error);
    text("topGainers", "Gainers unavailable: " + error.message);
    text("topLosers", "Losers unavailable: " + error.message);
  }
}

/* =========================================
   SERVER / API STATUS
========================================= */

async function checkServerStatus() {
  try {
    const data = await getJSON(API.status);
    const connected = data.server === "running" || data.success === true;

    text("serverStatus", connected ? "● Server Connected" : "● Server Offline");
    text("appStatus", connected ? "Connected" : "Disconnected");
    text("kotakStatus", data.kotakConnected ? "Connected" : "Not connected");
    text("cryptoStatus", data.cryptoApiConfigured ? "Configured" : "Not configured");
  } catch (error) {
    text("serverStatus", "● Server Offline");
    text("appStatus", "Disconnected");
    console.error(error);
  }
}

async function checkMarketStatus() {
  try {
    const data = await getJSON(API.market);
    if (data.connected) {
      text("marketUpdate", "Kotak connected • Loading quotes...");
      fetchMarketQuotes();
      fetchMarketMovers();
      startMarketRefresh();
    } else {
      text("marketUpdate", "Connect Kotak Neo to access market data.");
    }
  } catch (error) {
    text("marketUpdate", "Market connection unavailable.");
    console.error(error);
  }
}

async function checkCryptoStatus() {
  try {
    const data = await getJSON(API.crypto);
    if (!data.connected) {
      const table = $("cryptoTable");
      if (table) table.innerHTML = '<tr><td colspan="4" class="empty">Crypto API is not connected.</td></tr>';
    }
  } catch (error) {
    console.error("Crypto status:", error);
  }
}

function startMarketRefresh() {
  if (marketTimer) clearInterval(marketTimer);

  fetchMarketQuotes();
  fetchMarketMovers();

  marketTimer = setInterval(() => {
    fetchMarketQuotes();
    fetchMarketMovers();
  }, 60000);
}

/* =========================================
   MAIN UPDATE
========================================= */

function updateAll() {
  updateDashboard();
  updateFinance();
  updatePortfolio();
  renderWatchlist();
  updateAnalytics();
}

function initializeButtons() {
  const holdingBtn = $("addHoldingBtn");
  if (holdingBtn) holdingBtn.addEventListener("click", addHolding);

  const watchBtn = $("addWatchBtn");
  if (watchBtn) watchBtn.addEventListener("click", addWatchlistSymbol);
}

document.addEventListener("DOMContentLoaded", () => {
  const today = $("todayLabel");
  if (today) {
    today.textContent = new Date().toLocaleDateString("en-IN", {
      day: "numeric", month: "short", year: "numeric"
    });
  }

  initializeNavigation();
  initializeTransactionForm();
  initializeButtons();
  updateAll();

  checkServerStatus();
  checkMarketStatus();
  checkCryptoStatus();

  console.log("BudgetPlanner Pro dashboard initialized.");
})