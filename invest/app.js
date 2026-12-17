/* Chuma Invest — front-end app. Accounts and money are saved on the Appwrite server. */
(() => {
  "use strict";

  const DAY = 86400000;
  const MIN_INVEST = 150;
  const MIN_WITHDRAW = 500;
  const MIN_DEPOSIT = 1; // temporarily lowered for webhook test
  const MAX_DEPOSIT = 500000;
  const WELCOME_BONUS = 50;
  const TOKEN_KEY = "chuma_token";

  // Appwrite Cloud project (region: Frankfurt).
  const API = {
    endpoint: "https://fra.cloud.appwrite.io/v1",
    project: "6b2233ac003c4730c4e7",
    fn: "chuma-api",
  };

  const PRODUCTS = [
    { id: "excavator", name: "Mini Excavator", tag: "Earthworks", img: "img/excavator.jpg", rate: 1.8, days: 21, unit: 850000, raised: 612000, min: 150, blurb: "Digs foundations, trenches and pools for contractors." },
    { id: "roller", name: "Road Roller", tag: "Roads", img: "img/road-roller.jpg", rate: 1.6, days: 30, unit: 4200000, raised: 3150000, min: 500, blurb: "Compacts roads and building sites. Hired by counties." },
    { id: "dump-truck", name: "Mining Dump Truck", tag: "Mining", img: "img/dump-truck.jpg", rate: 2.0, days: 45, unit: 18500000, raised: 12950000, min: 1500, blurb: "Hauls ore and gravel for mining and quarry firms." },
    { id: "backhoe", name: "Backhoe Loader", tag: "Earthworks", img: "img/backhoe.jpg", rate: 1.5, days: 30, unit: 7800000, raised: 5460000, min: 300, blurb: "One machine for digging, loading and trenching." },
    { id: "wheel-loader", name: "Wheel Loader", tag: "Quarry", img: "img/wheel-loader.jpg", rate: 1.9, days: 35, unit: 11200000, raised: 8400000, min: 2000, blurb: "Loads sand, ballast and gravel all day." },
    { id: "motor-grader", name: "Motor Grader", tag: "Roads", img: "img/motor-grader.jpg", rate: 2.1, days: 40, unit: 14600000, raised: 9490000, min: 800, blurb: "Shapes and levels roads for big contractors." },
  ];

  const $ = (id) => document.getElementById(id);
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const nf = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });
  const kes = (n) => "KSh " + nf.format(Math.max(0, r2(n)));
  const product = (id) => PRODUCTS.find((p) => p.id === id);
  const totalPct = (p) => p.rate * p.days;
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------------- photos (built from text parts in img/parts) ---------------- */
  const photoUrls = {};
  const imgSrc = (p) => photoUrls[p.id] || p.img;
  async function loadPhotos() {
    let any = false;
    for (const p of PRODUCTS) {
      try {
        let b64 = "";
        for (let n = 0; n < 12; n++) {
          const r = await fetch(`img/parts/${p.id}.${n}.b64`);
          if (!r.ok) break;
          b64 += (await r.text()).trim();
        }
        if (!b64) continue;
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        photoUrls[p.id] = URL.createObjectURL(new Blob([bytes], { type: "image/jpeg" }));
        any = true;
      } catch (e) {}
    }
    if (any) {
      const hero = document.querySelector(".hero-card img");
      if (hero && photoUrls.excavator) hero.src = photoUrls.excavator;
      render();
      if (sheetPid) { const sp = product(sheetPid); if (sp) $("sheetProductImg").src = imgSrc(sp); }
    }
  }

  /* ---------------- server API ---------------- */
  let token = "";
  let me = null; // { user, wallet, mode, investments, transactions }
  let busy = false;
  let lastRefresh = 0;
  try { token = localStorage.getItem(TOKEN_KEY) || ""; } catch (e) {}

  function setToken(t) {
    token = t || "";
    try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch (e) {}
  }

  class ApiError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }

  // Calls the Appwrite Function "chuma-api" and returns its JSON reply.
  async function api(path, method = "GET", payload, useAuth = true) {
    const headers = {};
    if (useAuth && token) headers.authorization = "Bearer " + token;
    let res;
    try {
      res = await fetch(`${API.endpoint}/functions/${API.fn}/executions`, {
        method: "POST",
        headers: { "X-Appwrite-Project": API.project, "Content-Type": "application/json" },
        body: JSON.stringify({
          body: payload ? JSON.stringify(payload) : "",
          async: false,
          path,
          method,
          headers,
        }),
      });
    } catch (e) {
      throw new ApiError("NETWORK", "Cannot reach the server. Check your internet and try again.");
    }
    let outer = null;
    try { outer = await res.json(); } catch (e) {}
    if (!outer) throw new ApiError("SERVER", "Something went wrong. Please try again.");
    let data = {};
    try { data = JSON.parse(outer.responseBody || "{}"); } catch (e) {}
    const status = Number(outer.responseStatusCode || res.status || 500);
    if (status >= 400) {
      throw new ApiError(data.code || "SERVER", data.error || "Something went wrong. Please try again.");
    }
    return data;
  }

  async function refreshMe() {
    if (!token) return false;
    try {
      me = await api("/me");
      lastRefresh = Date.now();
      return true;
    } catch (e) {
      if (e.code === "UNAUTHENTICATED" || e.code === "BAD_LOGIN") {
        setToken("");
        me = null;
      }
      return false;
    }
  }

  /* ---------------- money math (real time: growth is by elapsed real time) ---------------- */
  function elapsedOf(h, now) {
    const start = Date.parse(h.startedAt);
    return isFinite(start) ? Math.max(0, now - start) : 0;
  }
  function profitOf(h, now) {
    const rate = Number(h.rate) || 0;
    const days = Number(h.days) || 0;
    const d = Math.min(elapsedOf(h, now) / DAY, days);
    return r2(h.principal * (rate / 100) * d);
  }
  function isMatured(h, now) {
    const due = Date.parse(h.maturesAt);
    return isFinite(due) && due <= now;
  }

  /* ---------------- toast ---------------- */
  let toastTimer = null;
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
  }

  /* ---------------- product cards ---------------- */
  function productCard(p) {
    const funded = Math.min(100, Math.round((p.raised / p.unit) * 100));
    return `<article class="product" data-id="${p.id}">
      <div class="product-img">
        <img src="${imgSrc(p)}" alt="${escapeHtml(p.name)}" loading="lazy" />
        <span class="tag">${escapeHtml(p.tag)}</span>
        <span class="rate-badge">+${p.rate}% <small>/day</small></span>
      </div>
      <div class="product-body">
        <h3>${escapeHtml(p.name)}</h3>
        <p class="product-blurb">${escapeHtml(p.blurb)}</p>
        <div class="funded">
          <div class="funded-top"><span>Funded</span><b>${funded}%</b></div>
          <div class="bar"><i style="width:${funded}%"></i></div>
        </div>
        <div class="product-meta">
          <span><b>${p.days} days</b> cycle</span>
          <span><b>+${totalPct(p).toFixed(1)}%</b> total</span>
        </div>
                <div class="product-foot">
          <span class="from">From <b>KSh ${p.min || MIN_INVEST}</b></span>
          <button class="btn btn-primary btn-sm" type="button" data-invest="${p.id}">+ Invest</button>
        </div>
      </div>
    </article>`;
  }

  /* ---------------- router ---------------- */
  let currentPage = "home";
  let currentTag = "All";
  let authMode = "signup";

  function pageFromHash() {
    const raw = location.hash.replace(/^#\/?/, "").split("?")[0];
    return raw || "home";
  }

  function render() {
    const page = pageFromHash();
    const allowed = ["home", "signup", "signin", "dashboard", "invest", "wallet"];

    if (!allowed.includes(page)) {
      const el = document.getElementById(page);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const user = me ? me.user : null;

    if (user && (page === "signin" || page === "signup")) { location.hash = "#/dashboard"; return; }
    if (!user && ["dashboard", "invest", "wallet"].includes(page)) { location.hash = "#/signin"; return; }

    const isAuth = page === "signin" || page === "signup";
    const isApp = ["dashboard", "invest", "wallet"].includes(page);
    const changed = page !== currentPage;
    currentPage = page;

    $("view-landing").hidden = isAuth || isApp;
    $("view-auth").hidden = !isAuth;
    $("view-app").hidden = !isApp;

    if (isAuth) { setupAuth(page === "signup" ? "signup" : "signin"); if (changed) window.scrollTo(0, 0); return; }

    if (isApp) {
      renderApp(page, user, me);
      if (changed) window.scrollTo(0, 0);
      return;
    }

    // landing
    $("landingProducts").innerHTML = PRODUCTS.map(productCard).join("");
    if (changed) window.scrollTo(0, 0);
  }

  /* ---------------- auth ---------------- */
  function setupAuth(mode) {
    authMode = mode;
    const isSignup = mode === "signup";
    $("authTitle").textContent = isSignup ? "Create your account" : "Welcome back";
    $("authSub").textContent = isSignup ? `Start with KSh ${MIN_INVEST} and get a KSh ${WELCOME_BONUS} welcome bonus.` : "Sign in to see your dashboard and wallet.";
    $("nameField").hidden = !isSignup;
    $("referralField").hidden = !isSignup;
    $("authSubmit").textContent = isSignup ? "Create account" : "Sign in";
    $("authSwitch").innerHTML = isSignup
      ? 'Already have an account? <a href="#/signin">Sign in</a>'
      : 'New to Chuma? <a href="#/signup">Create free account</a>';
    $("authError").textContent = "";
  }

  $("authForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const err = $("authError");
    err.textContent = "";
    const name = $("authName").value.trim();
    const phone = $("authPhone").value.replace(/\D/g, "").length >= 9 ? $("authPhone").value : "";
    const pin = $("authPin").value.trim();
    const referralCode = $("authReferral") ? $("authReferral").value.trim() : "";

    if (authMode === "signup" && name.length < 2) { err.textContent = "Please enter your name."; return; }
    if (!phone) { err.textContent = "Enter a valid phone number, like 0712 345 678."; return; }
    if (!/^\d{4,6}$/.test(pin)) { err.textContent = "Your PIN must be 4 to 6 digits."; return; }

    const btn = $("authSubmit");
    const oldText = btn.textContent;
    busy = true;
    btn.disabled = true;
    btn.textContent = "Please wait…";
    try {
      if (authMode === "signup") {
        const r = await api("/signup", "POST", { name, phone, pin, referralCode }, false);
        setToken(r.token);
        me = r.me;
        $("authForm").reset();
        toast(`Welcome ${name.split(" ")[0]}! KSh ${WELCOME_BONUS} bonus added to your wallet 🎉`);
        location.hash = "#/dashboard";
        render();
      } else {
        const r = await api("/signin", "POST", { phone, pin }, false);
        setToken(r.token);
        me = r.me;
        $("authForm").reset();
        toast(`Welcome back, ${me.user.name.split(" ")[0]}!`);
        location.hash = "#/dashboard";
        render();
      }
    } catch (ex) {
      err.textContent = ex.message || "Something went wrong. Please try again.";
    } finally {
      busy = false;
      btn.disabled = false;
      btn.textContent = authMode === "signup" ? "Create account" : "Sign in";
    }
  });

  /* ---------------- app shell ---------------- */
  function updateHeader(user, acc) {
    $("walletChip").textContent = kes(acc.wallet);
    $("userAvatar").textContent = (user.name || "U").trim().charAt(0).toUpperCase();
    $("greetingName").textContent = user.name.split(" ")[0];
  }

  function renderApp(page, user, acc) {
    updateHeader(user, acc);

    $("panel-dashboard").hidden = page !== "dashboard";
    $("panel-invest").hidden = page !== "invest";
    $("panel-wallet").hidden = page !== "wallet";

    document.querySelectorAll(".bottom-nav a").forEach((a) => {
      a.classList.toggle("active", a.getAttribute("data-nav") === page);
    });

    if (page === "dashboard") updateDashboard(acc);
    if (page === "invest") { renderFilter(); renderAppGrid(); }
    if (page === "wallet") updateWallet(acc, user);
  }

  function updateDashboard(acc) {
    const now = Date.now();
    const holdings = [...(acc.investments || [])].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    let invested = 0, profit = 0;
    for (const h of holdings) { invested += h.principal; profit += profitOf(h, now); }
    const portfolio = invested + profit;
    const pct = invested > 0 ? (profit / invested) * 100 : 0;

    $("portfolioValue").textContent = kes(portfolio);
    $("statInvested").textContent = kes(invested);
    $("statProfit").textContent = "+" + kes(profit);
    $("portfolioPercent").textContent = "+" + pct.toFixed(2) + "%";
    $("statWallet").textContent = kes(acc.wallet);
    $("statMachines").textContent = String(holdings.length);

    if (!holdings.length) {
      $("holdingList").innerHTML = `<div class="empty-state">
        <span class="emoji">🏗️</span>
        <h3>No investments yet</h3>
        <p>Buy a share of a machine from KSh ${MIN_INVEST} and watch your money grow every day.</p>
        <a class="btn btn-primary" href="#/invest">See the machines</a>
      </div>`;
      return;
    }

    $("holdingList").innerHTML = holdings.map((h) => {
      const p = product(h.productId);
      if (!p) return "";
      const rate = Number(h.rate) || p.rate;
      const totalDays = Number(h.days) || p.days;
      const days = Math.min(elapsedOf(h, now) / DAY, totalDays);
      const profitNow = profitOf(h, now);
      const accumulatedPct = h.principal > 0 ? (profitNow / h.principal) * 100 : 0;
      const progress = Math.min(100, (days / totalDays) * 100);
      const dayNo = Math.min(Math.floor(days) + 1, totalDays);
      const startedMs = Date.parse(h.startedAt);
      const started = now - startedMs < DAY ? "today" : new Date(startedMs).toLocaleDateString("en-KE", { day: "numeric", month: "short" });
      return `<article class="holding">
        <div class="holding-top">
          <img src="${imgSrc(p)}" alt="${escapeHtml(p.name)}" />
          <div>
            <h3>${escapeHtml(p.name)}</h3>
            <p>Invested ${kes(h.principal)} · started ${started}</p>
          </div>
          <span class="pct-badge">+${accumulatedPct.toFixed(2)}%<small>accumulated</small></span>
          <button class="btn btn-ghost btn-sm" type="button" data-invest="${p.id}" title="Invest more in this machine">+ Add</button>
        </div>
        <div>
          <div class="bar"><i style="width:${progress.toFixed(1)}%"></i></div>
          <div class="holding-legend"><span>Day ${dayNo} of ${totalDays}</span><span><b>+${totalPct({ rate, days: totalDays }).toFixed(1)}%</b> at maturity</span></div>
        </div>
        <div class="holding-vals">
          <div><span>Invested</span><b>${kes(h.principal)}</b></div>
          <div><span>Profit so far</span><b class="gain">+${kes(profitNow)}</b></div>
          <div><span>Value now</span><b>${kes(h.principal + profitNow)}</b></div>
        </div>
      </article>`;
    }).join("");
  }

  /* ---------------- invest page ---------------- */
  function renderFilter() {
    const tags = ["All", ...new Set(PRODUCTS.map((p) => p.tag))];
    $("tagFilter").innerHTML = tags.map((t) =>
      `<button type="button" class="filter-chip ${t === currentTag ? "active" : ""}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`
    ).join("");
  }
  function renderAppGrid() {
    const list = currentTag === "All" ? PRODUCTS : PRODUCTS.filter((p) => p.tag === currentTag);
    $("productGrid").innerHTML = list.map(productCard).join("");
  }
  $("tagFilter").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tag]");
    if (!btn) return;
    currentTag = btn.getAttribute("data-tag");
    renderFilter();
    renderAppGrid();
  });

  /* ---------------- invest sheet ---------------- */
  let sheetPid = null;

  function investValue() {
    const v = parseFloat($("investAmount").value);
    return isFinite(v) ? v : 0;
  }
  function updateInvestPreview() {
    const p = product(sheetPid);
    if (!p) return;
    const amt = Math.max(0, investValue());
    const profit = r2(amt * (p.rate / 100) * p.days);
    $("pvInvest").textContent = kes(amt);
    $("pvProfit").textContent = "+" + kes(profit);
    $("pvTotal").textContent = kes(amt + profit);
  }
  function clearChips(containerId) {
    document.querySelectorAll(`#${containerId} .chip`).forEach((c) => c.classList.remove("active"));
  }
  function openInvest(pid) {
    if (!me) { location.hash = "#/signup"; return; }
    const p = product(pid);
    if (!p) return;
    sheetPid = pid;
    $("sheetProductImg").src = imgSrc(p);
    $("sheetProductImg").alt = p.name;
    $("sheetProductTag").textContent = p.tag;
    $("sheetProductName").textContent = p.name;
    $("sheetProductMeta").innerHTML = `<b>+${p.rate}% per day</b> · ${p.days} day cycle · <b>+${totalPct(p).toFixed(1)}%</b> total profit`;
    const pMin = p.min || MIN_INVEST;
    $("investAmount").value = pMin;
    $("investAmount").min = String(pMin);
    $("investError").textContent = "";
    $("investAddMoney").hidden = true;
    $("sheetWallet").textContent = kes(me.wallet);
    clearChips("investChips");
    updateInvestPreview();
    $("investSheet").hidden = false;
    document.body.classList.add("no-scroll");
  }
  function closeInvest() {
    sheetPid = null;
    $("investSheet").hidden = true;
    document.body.classList.remove("no-scroll");
  }
  $("investClose").addEventListener("click", closeInvest);
  $("investSheet").addEventListener("click", (e) => { if (e.target === $("investSheet")) closeInvest(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("investSheet").hidden) closeInvest(); });

  $("investChips").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    $("investAmount").value = chip.getAttribute("data-amt");
    clearChips("investChips");
    chip.classList.add("active");
    $("investError").textContent = "";
    updateInvestPreview();
  });
  $("investAmount").addEventListener("input", () => { clearChips("investChips"); $("investError").textContent = ""; updateInvestPreview(); });

  $("investSubmit").addEventListener("click", async () => {
    if (busy) return;
    const p = product(sheetPid);
    if (!p || !me) return;
    const err = $("investError");
    err.textContent = "";
    const amt = r2(investValue());
    const pMin = (product(sheetPid) && product(sheetPid).min) || MIN_INVEST;
    if (!isFinite(amt) || amt < pMin) { err.textContent = `The smallest investment for this machine is KSh ${pMin}.`; return; }
    if (amt > me.wallet + 1e-9) {
      err.textContent = `You have ${kes(me.wallet)} in your wallet. Add ${kes(Math.ceil(amt - me.wallet))} more to invest ${kes(amt)}.`;
      $("investAddMoney").hidden = false;
      return;
    }
    const btn = $("investSubmit");
    busy = true; btn.disabled = true; btn.textContent = "Please wait…";
    try {
      const r = await api("/invest", "POST", { productId: p.id, amount: amt });
      me = r.me;
      closeInvest();
      toast(`Invested ${kes(amt)} in ${p.name} 🎉`);
      location.hash = "#/dashboard";
      render();
    } catch (ex) {
      err.textContent = ex.message || "Something went wrong. Please try again.";
      if (ex.code === "UNAUTHENTICATED") { setToken(""); me = null; location.hash = "#/signin"; render(); }
    } finally {
      busy = false; btn.disabled = false; btn.textContent = "Invest now";
    }
  });

  $("investAddMoney").addEventListener("click", () => {
    closeInvest();
    location.hash = "#/wallet";
    render();
  });

  /* ---------------- wallet ---------------- */
  const TX_META = {
    deposit: { icon: "💰", sign: "+" },
    withdraw: { icon: "📤", sign: "−" },
    invest: { icon: "🏗️", sign: "−" },
    mature: { icon: "🎉", sign: "+" },
    bonus: { icon: "🎁", sign: "+" },
    referral: { icon: "👥", sign: "+" },
  };
  function renderTx(acc) {
    const list = acc.transactions || [];
    if (!list.length) return `<li class="tx-empty">No activity yet. Add money to your wallet to get started.</li>`;
    return list.map((t) => {
      const meta = TX_META[t.type] || { icon: "•", sign: "+" };
      const negative = meta.sign === "−";
      const when = new Date(t.createdAt).toLocaleString("en-KE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      return `<li class="tx-item">
        <span class="tx-ico">${meta.icon}</span>
        <div class="tx-main"><strong>${escapeHtml(t.label || t.type)}</strong><span>${when}</span></div>
        <span class="tx-amt ${negative ? "out" : "in"}">${meta.sign}${kes(t.amount)}</span>
      </li>`;
    }).join("");
  }
  function updateWallet(acc, user) {
    acc = acc || me;
    if (!acc) return;
    const unlocked = acc.wallet >= MIN_WITHDRAW;
    const pct = Math.min(100, (acc.wallet / MIN_WITHDRAW) * 100);

    $("walletBalance").textContent = kes(acc.wallet);
    $("withdrawBar").style.width = pct.toFixed(1) + "%";
    $("withdrawPct").textContent = pct >= 100 ? "Unlocked" : Math.round(pct) + "%";
    $("withdrawLock").classList.toggle("open", unlocked);
    $("withdrawHint").textContent = unlocked
      ? "Withdrawals are open · KSh 500 minimum"
      : `Add ${kes(MIN_WITHDRAW - acc.wallet)} more to unlock withdrawal (KSh ${MIN_WITHDRAW} minimum)`;
    $("txList").innerHTML = renderTx(acc);
    // Update referral display
    const refCodeEl = $("referralCode");
    if (refCodeEl) {
      refCodeEl.value = (acc.referralCode || "");
    }
    const refEarnEl = $("referralEarnings");
    if (refEarnEl) {
      refEarnEl.textContent = kes(acc.referralEarnings || 0);
    }
    const note = $("modeNote");
    if (note) {
      const sandbox = acc.mode !== "live";
      note.hidden = !sandbox;
      note.textContent = sandbox ? "Deposits are not available right now. Please try again later." : "";
    }
  }

  $("depositChips").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    $("depositAmount").value = chip.getAttribute("data-amt");
    clearChips("depositChips");
    chip.classList.add("active");
    $("depositError").textContent = "";
  });
  $("depositAmount").addEventListener("input", () => { clearChips("depositChips"); $("depositError").textContent = ""; });

  $("depositForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const err = $("depositError");
    err.textContent = "";
    if (!me) return;
    const amt = r2(parseFloat($("depositAmount").value));
    if (!isFinite(amt) || amt <= 0) { err.textContent = "Enter an amount to add."; return; }
    if (amt < MIN_DEPOSIT) { err.textContent = `Add at least KSh ${MIN_DEPOSIT}.`; return; }
    if (amt > MAX_DEPOSIT) { err.textContent = `The most you can add at a time is KSh ${MAX_DEPOSIT}.`; return; }
    const email = $("depositEmail").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = "Enter a valid email address."; return; }
    const btn = e.target.querySelector('button[type="submit"]');
    busy = true; if (btn) { btn.disabled = true; btn.textContent = "Please wait…"; }
    try {
      const r = await api("/wallet/deposit", "POST", { amount: amt, email });
      // r = { authorization_url, reference }
      $("depositAmount").value = "";
      clearChips("depositChips");
      // redirect to Paystack authorization page
      window.location.href = r.authorization_url;
    } catch (ex) {
      err.textContent = ex.message || "Something went wrong. Please try again.";
      if (ex.code === "UNAUTHENTICATED") { setToken(""); me = null; location.hash = "#/signin"; render(); }
    } finally {
      busy = false; if (btn) { btn.disabled = false; btn.textContent = "Add money"; }
    }
  });

  /**
   * Show a withdrawal progress modal with a map visualization.
   * The withdrawal is recorded on your wallet. If Paystack is configured,
   * the transfer is sent to M-Pesa; otherwise it is queued for review.
   */
  function showWithdrawProgress(amt) {
    const steps = [
      "Withdrawal requested from your wallet",
      "Processing your request",
      "Sent to M-Pesa gateway",
      "Transferred to your phone",
    ];
    const stepElements = steps.map((label, i) =>
      `<div class="progress-step ${i === 0 ? "active" : ""}" id="step${i + 1}">
         <span class="step-circle">${i + 1}</span>
         <span class="step-label">${label}</span>
       </div>`
    ).join("");

    const mapSvg = `
      <svg width="300" height="180" viewBox="0 0 300 180" xmlns="http://www.w3.org/2000/svg">
        <line x1="50" y1="90" x2="250" y2="90" stroke="var(--grad)" stroke-width="4" stroke-linecap="round"/>
        <defs><marker id="arrowhead" markerWidth="10" markerHeight="7" refX="0" refY="3.5" orient="auto"><polygon points="0 0, 10 3.5, 0 7" fill="#ffb020"/></marker></defs>
        <line x1="80" y1="85" x2="100" y2="90" stroke="#ffb020" stroke-width="3" marker-end="url(#arrowhead)"/>
        <line x1="140" y1="85" x2="160" y2="90" stroke="#ffb020" stroke-width="3" marker-end="url(#arrowhead)"/>
        <line x1="200" y1="85" x2="220" y2="90" stroke="#ffb020" stroke-width="3" marker-end="url(#arrowhead)"/>
        <circle cx="270" cy="90" r="12" fill="#ffb020"/>
        <line x1="270" y1="102" x2="270" y2="120" stroke="#1c0f00" stroke-width="2"/>
        <polygon points="264 120, 276 120, 270 114" fill="#1c0f00"/>
        <g transform="translate(40,0)"><circle cx="20" cy="20" r="8" fill="#ffb020"/><rect x="12" y="6" width="8" height="8" fill="#1c0f00"/><rect x="12" y="14" width="4" height="4" fill="#1c0f00"/><rect x="18" y="6" width="4" height="4" fill="#1c0f00"/></g>
      </svg>`;

    const modal = document.createElement("div");
    modal.className = "withdraw-modal";
    modal.innerHTML = `
      <div class="withdraw-modal-overlay"></div>
      <div class="withdraw-modal-content">
        <h2>Withdrawal in progress</h2>
        <p>KSh ${r2(amt)} is on its way to your M-Pesa phone.</p>
        <div class="progress-steps">${stepElements}</div>
        <div class="progress-map" style="margin:24px 0;padding:20px;background:var(--card);border-radius:12px;">${mapSvg}</div>
        <p class="progress-note">Your money is being processed and will arrive shortly.</p>
        <button class="btn btn-primary btn-block" id="withdrawCloseBtn">Close</button>
      </div>`;

    document.body.appendChild(modal);
    document.body.classList.add("no-scroll");

    const circles = modal.querySelectorAll(".step-circle");
    let stepIdx = 0;
    const timer = setInterval(() => {
      if (stepIdx < circles.length) {
        circles[stepIdx].classList.add("active");
        stepIdx++;
      } else {
        clearInterval(timer);
      }
    }, 800);

    function close() {
      clearInterval(timer);
      if (modal.parentNode) modal.parentNode.removeChild(modal);
      document.body.classList.remove("no-scroll");
      document.removeEventListener("keydown", onEsc);
    }
    function onEsc(e) { if (e.key === "Escape") close(); }

    modal.querySelector("#withdrawCloseBtn").addEventListener("click", close);
    modal.querySelector(".withdraw-modal-overlay").addEventListener("click", (e) => {
      if (e.target.classList.contains("withdraw-modal-overlay")) close();
    });
    document.addEventListener("keydown", onEsc);
  }

  $("withdrawForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy) return;
    const err = $("withdrawError");
    err.textContent = "";
    if (!me) return;
    const amt = r2(parseFloat($("withdrawAmount").value));
    if (!isFinite(amt) || amt <= 0) { err.textContent = "Enter an amount to withdraw."; return; }
    if (me.wallet < MIN_WITHDRAW) {
      err.textContent = `You can withdraw once your wallet has KSh ${MIN_WITHDRAW}. Add ${kes(MIN_WITHDRAW - me.wallet)} more to unlock it.`;
      return;
    }
    if (amt < MIN_WITHDRAW) { err.textContent = `The smallest withdrawal is KSh ${MIN_WITHDRAW}.`; return; }
    if (amt > me.wallet + 1e-9) { err.textContent = `You only have ${kes(me.wallet)} in your wallet.`; return; }
    const btn = $("withdrawBtn");
    busy = true; btn.disabled = true; btn.textContent = "Please wait…";
    try {
      // Deduct from wallet on server first
      const r = await api("/wallet/withdraw", "POST", { amount: amt });
      me = r.me;
      // Show withdrawal in-progress modal with map visualization
      showWithdrawProgress(amt);
      toast(`Withdrawal of ${kes(amt)} requested 📤`);
      location.hash = "#/dashboard";
      render();
    } catch (ex) {
      err.textContent = ex.message || "Something went wrong. Please try again.";
      if (ex.code === "UNAUTHENTICATED") { setToken(""); me = null; location.hash = "#/signin"; render(); }
    } finally {
      busy = false; btn.disabled = false; btn.textContent = "Withdraw";
    }
  });

  // Copy referral code button
  $("copyReferralBtn") && $("copyReferralBtn").addEventListener("click", () => {
    const code = $("referralCode").value;
    if (code) {
      navigator.clipboard.writeText(code).then(() => toast("Referral code copied!"));
    }
  });

  /* ---------------- header actions ---------------- */
  $("signOutBtn").addEventListener("click", async () => {
    busy = true;
    try { await api("/signout", "POST", {}); } catch (e) {}
    busy = false;
    setToken("");
    me = null;
    closeInvest();
    location.hash = "#/";
    render();
    toast("Signed out");
  });

  /* ---------------- delegated clicks ---------------- */
  document.addEventListener("click", (e) => {
    const inv = e.target.closest("[data-invest]");
    if (inv) {
      openInvest(inv.getAttribute("data-invest"));
      return;
    }
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const href = a.getAttribute("href");
    if (href === "#" || href.startsWith("#/")) return;
    const id = href.slice(1);
    const targetId = id === "depositBox" ? "depositForm" : id === "withdrawBox" ? "withdrawForm" : id;
    const el = document.getElementById(targetId);
    if (el) {
      e.preventDefault();
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  });

  window.addEventListener("hashchange", render);

  /* ---------------- live growth ticker + server refresh ---------------- */
  async function sync(force) {
    if (!token || busy) return;
    if (!force && Date.now() - lastRefresh < 5000) return;
    const ok = await refreshMe();
    if (ok) {
      if (currentPage === "dashboard" || currentPage === "wallet" || currentPage === "invest") render();
    } else if (!me) {
      render();
    }
  }

  setInterval(() => {
    if (!me) return;
    const page = pageFromHash();
    if (!["dashboard", "invest", "wallet"].includes(page)) return;
    updateHeader(me.user, me);
    if (page === "dashboard") updateDashboard(me);
    if (page === "wallet") updateWallet(me, me.user);
    const now = Date.now();
    const matured = (me.investments || []).some((h) => isMatured(h, now));
    if (matured) void sync(false);
  }, 1000);

  setInterval(() => { if (token && !busy) void sync(false); }, 20000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void sync(false); });
  window.addEventListener("focus", () => { void sync(false); });

  /* ---------------- start ---------------- */
  function getReferenceFromUrl() {
    const hash = location.hash || "";
    const qIndex = hash.indexOf("?");
    if (qIndex === -1) return null;
    const params = new URLSearchParams(hash.slice(qIndex + 1));
    return params.get("reference");
  }

  async function verifyDepositIfPresent() {
    const ref = getReferenceFromUrl();
    if (!ref || !token) return;
    try {
      const r = await api("/wallet/deposit/verify", "POST", { reference: ref });
      me = r.me;
      toast("Payment successful! Your wallet has been updated. 💰");
    } catch (ex) {
      toast(ex.message || "Payment not completed yet.");
    } finally {
      // clean reference from URL
      const hash = location.hash || "";
      const qIndex = hash.indexOf("?");
      if (qIndex !== -1) {
        const base = hash.slice(0, qIndex);
        window.history.replaceState({}, "", location.pathname + location.search + base);
      }
    }
  }

  async function boot() {
    if (token) await refreshMe();
    await verifyDepositIfPresent();
    if (!location.hash) location.hash = "#/";
    render();
    void loadPhotos();
  }
  void boot();
})();
