// Chuma Invest API — runs as an Appwrite Function.
// Data lives in Appwrite Databases (database "chuma": accounts, sessions, mpesa_transactions).
// Accounts keep their wallet, investments and activity list in one document per account.
import { Client, Databases, ID, Query } from "node-appwrite";
import crypto from "node:crypto";

const DB = process.env.CHUMA_DB_ID || "chuma";
const COL_ACCOUNTS = "accounts";
const COL_SESSIONS = "sessions";
const COL_MPESA = "mpesa_transactions";

const MIN_INVEST = 150;
const MIN_WITHDRAW = 500;
const MIN_DEPOSIT = 1; // temporarily lowered for webhook test
const MAX_DEPOSIT = 500000;
const WELCOME_BONUS = 50;
const SESSION_DAYS = 30;

const PRODUCTS = {
  "excavator": { name: "Mini Excavator", rate: 1.8, days: 21, min: 150 },
  "roller": { name: "Road Roller", rate: 1.6, days: 30, min: 500 },
  "dump-truck": { name: "Mining Dump Truck", rate: 2.0, days: 45, min: 1500 },
  "backhoe": { name: "Backhoe Loader", rate: 1.5, days: 30, min: 300 },
  "wheel-loader": { name: "Wheel Loader", rate: 1.9, days: 35, min: 2000 },
  "motor-grader": { name: "Motor Grader", rate: 2.1, days: 40, min: 800 },
};

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const nf = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });
const kes = (n) => "KSh " + nf.format(Math.max(0, r2(n)));
const paystackSecret = () => process.env.PAYSTACK_SECRET_KEY || "";
const paystackMode = () => (paystackSecret() ? "live" : "sandbox");

async function paystackFetch(path, method = "GET", body) {
  const key = paystackSecret();
  if (!key) throw new HttpError(503, "PAYSTACK_OFF", "Paystack is not configured yet.");
  const res = await fetch("https://api.paystack.co" + path, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status === false) {
    throw new HttpError(502, "PAYSTACK_ERROR", (json && json.message) || "Paystack request failed.");
  }
  return json.data;
}

function databases() {
  const endpoint =
    process.env.APPWRITE_FUNCTION_API_ENDPOINT || process.env.APPWRITE_ENDPOINT || "https://cloud.appwrite.io/v1";
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID || process.env.APPWRITE_PROJECT_ID;
  const key = process.env.APPWRITE_FUNCTION_API_KEY || process.env.CHUMA_API_KEY || process.env.APPWRITE_API_KEY;
  if (!projectId || !key) throw new HttpError(503, "NO_BACKEND", "The backend is not configured yet.");
  const client = new Client().setEndpoint(endpoint).setProject(projectId).setKey(key);
  return new Databases(client);
}

function normalizePhone(raw) {
  let d = String(raw || "").replace(/\D/g, "");
  if (d.startsWith("254")) d = "0" + d.slice(3);
  else if (d.length === 9 && (d[0] === "7" || d[0] === "1")) d = "0" + d;
  return /^0[17]\d{8}$/.test(d) ? d : "";
}

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString("hex");
  return "scrypt$" + salt + "$" + crypto.scryptSync(pin, salt, 32).toString("hex");
}
function checkPin(pin, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const a = Buffer.from(parts[2], "hex");
  const b = crypto.scryptSync(pin, parts[1], 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
// Appwrite document IDs may be at most 36 characters, so shorten the token hash.
const sessionDocId = (token) => sha256(String(token).trim()).slice(0, 36);
const newToken = () => crypto.randomBytes(32).toString("base64url");
const nowIso = () => new Date().toISOString();

function readJson(s, fallback) {
  try {
    const v = JSON.parse(s || "");
    return Array.isArray(v) ? v : fallback;
  } catch (e) {
    return fallback;
  }
}

function addTx(a, tx) {
  a.transactions.unshift({ type: tx.type, amount: r2(tx.amount), label: tx.label, createdAt: tx.createdAt || nowIso() });
  if (a.transactions.length > 100) a.transactions.length = 100;
}

function settleAccount(a, nowMs) {
  let changed = false;
  const keep = [];
  for (const inv of a.investments) {
    const due = Date.parse(inv.maturesAt);
    if (isFinite(due) && due <= nowMs) {
      const profit = r2(inv.principal * (inv.rate / 100) * inv.days);
      const payout = r2(inv.principal + profit);
      a.wallet = r2(a.wallet + payout);
      const name = (PRODUCTS[inv.productId] && PRODUCTS[inv.productId].name) || "Investment";
      addTx(a, {
        type: "mature",
        amount: payout,
        label: name + " finished · profit " + kes(profit),
        createdAt: new Date(nowMs).toISOString(),
      });
      changed = true;
    } else {
      keep.push(inv);
    }
  }
  a.investments = keep;
  return changed;
}

function toAccount(doc) {
  return {
    id: doc.$id,
    name: doc.name,
    phone: doc.phone,
    pinHash: doc.pinHash,
    wallet: Number(doc.wallet) || 0,
    investments: readJson(doc.investments, []),
    transactions: readJson(doc.transactions, []),
    referralCode: doc.referralCode || "",
    referredId: doc.referredId || "",
    referralEarnings: Number(doc.referralEarnings) || 0,
  };
}

async function saveAccount(a) {
  await databases().updateDocument(DB, COL_ACCOUNTS, a.id, {
    wallet: r2(a.wallet),
    investments: JSON.stringify(a.investments),
    transactions: JSON.stringify(a.transactions.slice(0, 100)),
    referralEarnings: r2(a.referralEarnings),
  });
}

async function findAccountByPhone(phone) {
  const r = await databases().listDocuments(DB, COL_ACCOUNTS, [Query.equal("phone", phone), Query.limit(1)]);
  return r.documents[0] ? toAccount(r.documents[0]) : null;
}

async function findAccountById(id) {
  try {
    return toAccount(await databases().getDocument(DB, COL_ACCOUNTS, id));
  } catch (e) {
    return null;
  }
}

async function createSession(accountId) {
  const token = newToken();
  const now = Date.now();
  await databases().createDocument(DB, COL_SESSIONS, sessionDocId(token), {
    accountId,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_DAYS * 86400000).toISOString(),
  });
  return token;
}

async function authAccount(reqHeaders) {
  const h = reqHeaders && (reqHeaders.authorization || reqHeaders.Authorization);
  const m = /^Bearer\s+(.+)$/i.exec(String(h || ""));
  if (!m) return null;
  const hash = sessionDocId(m[1].trim());
  let session;
  try {
    session = await databases().getDocument(DB, COL_SESSIONS, hash);
  } catch (e) {
    return null;
  }
  if (!session || Date.parse(session.expiresAt) <= Date.now()) {
    try { await databases().deleteDocument(DB, COL_SESSIONS, hash); } catch (e) {}
    return null;
  }
  const a = await findAccountById(session.accountId);
  return a || null;
}

async function buildMe(a) {
  const changed = settleAccount(a, Date.now());
  if (changed) await saveAccount(a);
  return {
    user: { name: a.name, phone: a.phone },
    wallet: r2(a.wallet),
    mode: paystackMode(),
    investments: [...a.investments].sort((x, y) => Date.parse(y.startedAt) - Date.parse(x.startedAt)),
    transactions: a.transactions.slice(0, 60),
    referralCode: a.referralCode || "",
    referralEarnings: r2(a.referralEarnings),
  };
}

function parseBody(req) {
  let b = req.body;
  if (typeof b === "string") {
    try { b = JSON.parse(b || "{}"); } catch (e) { b = null; }
  }
  return b && typeof b === "object" && !Array.isArray(b) ? b : null;
}

async function recordMpesa(a, kind, amount, receiptPrefix, desc) {
  const receipt = receiptPrefix + "-" + crypto.randomBytes(5).toString("hex").toUpperCase();
  await databases().createDocument(DB, COL_MPESA, ID.unique(), {
    accountId: a.id,
    kind,
    phone: a.phone,
    amount: r2(amount),
    status: "sandbox_paid",
    mpesaReceipt: receipt,
    resultDesc: desc,
    createdAt: nowIso(),
  });
  return receipt;
}

async function route(req) {
  const path = "/" + String(req.path || "/").replace(/^\/+/, "").replace(/\/+$/, "");
  const method = String(req.method || "GET").toUpperCase();

  if (path === "/health" && method === "GET") {
    const r = await databases().listDocuments(DB, COL_SESSIONS, [Query.limit(1)]);
    return [200, { ok: true, mode: paystackMode(), sessions: r.total }];
  }

  if (path === "/signup" && method === "POST") {
    const b = parseBody(req);
    if (!b) throw new HttpError(400, "BAD_REQUEST", "Send a valid request.");
    const name = String(b.name || "").trim().replace(/\s+/g, " ");
    const phone = normalizePhone(b.phone);
    const pin = String(b.pin == null ? "" : b.pin).trim();
    if (name.length < 2 || name.length > 60) throw new HttpError(400, "BAD_NAME", "Please enter your name.");
    if (!phone) throw new HttpError(400, "BAD_PHONE", "Enter a valid phone number, like 0712 345 678.");
    if (!/^\d{4,6}$/.test(pin)) throw new HttpError(400, "BAD_PIN", "Your PIN must be 4 to 6 digits.");
    if (await findAccountByPhone(phone)) {
      throw new HttpError(409, "PHONE_EXISTS", "This phone number already has an account. Sign in instead.");
    }
    // Generate a unique referral code for this account
    const referralCode = crypto.randomBytes(4).toString("hex").toUpperCase();
    // Look up referrer by referral code if provided
    let referredId = null;
    const refCode = String(b.referralCode || "").trim().toUpperCase();
    if (refCode) {
      const r = await databases().listDocuments(DB, COL_ACCOUNTS, [Query.equal("referralCode", refCode), Query.limit(1)]);
      if (r.documents[0]) referredId = r.documents[0].$id;
    }
    const account = {
      name,
      phone,
      pinHash: hashPin(pin),
      wallet: WELCOME_BONUS,
      investments: [],
      transactions: [],
      referralCode,
      referredId: referredId || "",
      referralEarnings: 0,
    };
    addTx(account, { type: "bonus", amount: WELCOME_BONUS, label: "Welcome bonus" });
    let doc;
    try {
      doc = await databases().createDocument(DB, COL_ACCOUNTS, ID.unique(), {
        name,
        phone,
        pinHash: account.pinHash,
        wallet: WELCOME_BONUS,
        investments: "[]",
        transactions: JSON.stringify(account.transactions),
        referralCode,
        referredId: referredId || "",
        referralEarnings: 0,
        createdAt: nowIso(),
      });
    } catch (e) {
      if (await findAccountByPhone(phone)) {
        throw new HttpError(409, "PHONE_EXISTS", "This phone number already has an account. Sign in instead.");
      }
      throw e;
    }
    const saved = toAccount(doc);
    saved.referralCode = referralCode;
    saved.referredId = referredId;
    saved.referralEarnings = 0;
    const token = await createSession(saved.id);
    return [200, { token, me: await buildMe(saved) }];
  }

  if (path === "/signin" && method === "POST") {
    const b = parseBody(req);
    if (!b) throw new HttpError(400, "BAD_REQUEST", "Send a valid request.");
    const phone = normalizePhone(b.phone);
    const pin = String(b.pin == null ? "" : b.pin).trim();
    if (!phone || !/^\d{4,6}$/.test(pin)) throw new HttpError(400, "BAD_LOGIN", "Enter your phone number and PIN.");
    const a = await findAccountByPhone(phone);
    if (!a || !checkPin(pin, a.pinHash)) throw new HttpError(401, "BAD_LOGIN", "Wrong phone number or PIN.");
    const token = await createSession(a.id);
    return [200, { token, me: await buildMe(a) }];
  }

  if (path === "/signout" && method === "POST") {
    const h = req.headers && (req.headers.authorization || req.headers.Authorization);
    const m = /^Bearer\s+(.+)$/i.exec(String(h || ""));
    if (m) {
      try { await databases().deleteDocument(DB, COL_SESSIONS, sessionDocId(m[1].trim())); } catch (e) {}
    }
    return [200, { ok: true }];
  }

  // Paystack webhook: credits the wallet when a deposit payment succeeds.
  // No user session is sent; Paystack signs the request with the secret key.
  if (path === "/wallet/deposit/webhook" && method === "POST") {
    const raw = typeof req.bodyText === "string" ? req.bodyText : (typeof req.body === "string" ? req.body : JSON.stringify(req.body || {}));
    const sig = String((req.headers && (req.headers["x-paystack-signature"] || req.headers["X-Paystack-Signature"])) || "");
    const secret = paystackSecret();
    if (!secret) throw new HttpError(503, "PAYSTACK_OFF", "Paystack is not configured yet.");
    const hmac = crypto.createHmac("sha512", secret).update(raw).digest("hex");
    if (!sig || hmac !== sig) throw new HttpError(401, "BAD_SIGNATURE", "Webhook signature did not match.");
    let event;
    try { event = JSON.parse(raw || "{}"); } catch (e) { throw new HttpError(400, "BAD_BODY", "Invalid webhook body."); }
    if (event && event.event === "charge.success" && event.data && event.data.reference) {
      const reference = String(event.data.reference).trim();
      const r = await databases().listDocuments(DB, COL_MPESA, [Query.equal("mpesaReceipt", reference), Query.limit(1)]);
      const txDoc = r.documents[0];
      if (txDoc && txDoc.status !== "success") {
        const accountDoc = await databases().getDocument(DB, COL_ACCOUNTS, txDoc.accountId);
        const a = toAccount(accountDoc);
        settleAccount(a, Date.now());
        a.wallet = r2(a.wallet + Number(txDoc.amount));
        addTx(a, { type: "deposit", amount: Number(txDoc.amount), label: "Paystack deposit" });
        await databases().updateDocument(DB, COL_MPESA, txDoc.$id, { status: "success", resultDesc: "Paid (webhook)" });
        await saveAccount(a);
      }
    }
    return [200, { ok: true }];
  }

  // Everything below needs a signed-in account.
  const a = await authAccount(req.headers);
  if (!a) throw new HttpError(401, "UNAUTHENTICATED", "Please sign in again.");

  if (path === "/me" && method === "GET") {
    return [200, await buildMe(a)];
  }

  async function distributeReferralEarnings(startReferredId, amount) {
    // Walk up to 3 levels of referrers: 3%, 2%, 1%.
    const percentages = [0.03, 0.02, 0.01];
    let currentId = startReferredId || "";
    for (let level = 0; level < 3 && currentId; level++) {
      const referrer = await findAccountById(currentId);
      if (!referrer) break;
      const earn = r2(amount * percentages[level]);
      if (earn > 0) {
        referrer.wallet = r2(referrer.wallet + earn);
        referrer.referralEarnings = r2(referrer.referralEarnings + earn);
        addTx(referrer, { type: "referral", amount: earn, label: "Referral level " + (level + 1) + " earnings" });
        await saveAccount(referrer);
      }
      currentId = referrer.referredId || "";
    }
  }

  if (path === "/invest" && method === "POST") {
    const b = parseBody(req);
    if (!b) throw new HttpError(400, "BAD_REQUEST", "Send a valid request.");
    const product = PRODUCTS[String(b.productId || "")];
    if (!product) throw new HttpError(404, "NO_PRODUCT", "This machine was not found.");
    const amount = r2(Number(b.amount));
    if (!isFinite(amount) || amount <= 0) throw new HttpError(400, "BAD_AMOUNT", "Enter an amount to invest.");
    const minInvest = product.min || MIN_INVEST;
    if (amount < minInvest) throw new HttpError(400, "MIN_INVEST", "The smallest investment for " + product.name + " is KSh " + minInvest + ".");
    settleAccount(a, Date.now());
    if (a.wallet + 1e-9 < amount) throw new HttpError(400, "INSUFFICIENT", "You do not have enough money in your wallet.");
    const now = Date.now();
    a.wallet = r2(a.wallet - amount);
    a.investments.unshift({
      id: crypto.randomBytes(8).toString("hex"),
      productId: String(b.productId),
      principal: amount,
      rate: product.rate,
      days: product.days,
      startedAt: new Date(now).toISOString(),
      maturesAt: new Date(now + product.days * 86400000).toISOString(),
    });
    addTx(a, { type: "invest", amount, label: "Bought " + product.name });
    // Distribute referral earnings to upline (3 levels: 3%, 2%, 1%)
    await distributeReferralEarnings(a.referredId, amount);
    await saveAccount(a);
    return [200, { me: await buildMe(a) }];
  }

  if (path === "/wallet/deposit" && method === "POST") {
    const b = parseBody(req);
    if (!b) throw new HttpError(400, "BAD_REQUEST", "Send a valid request.");
    const amount = r2(Number(b.amount));
    if (!isFinite(amount) || amount <= 0) throw new HttpError(400, "BAD_AMOUNT", "Enter an amount to add.");
    if (amount < MIN_DEPOSIT) throw new HttpError(400, "MIN_DEPOSIT", "Add at least KSh " + MIN_DEPOSIT + ".");
    if (amount > MAX_DEPOSIT) throw new HttpError(400, "MAX_DEPOSIT", "The most you can add at a time is KSh " + MAX_DEPOSIT + ".");
    const email = String(b.email || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "BAD_EMAIL", "Enter a valid email address.");
    settleAccount(a, Date.now());
    const reference = "dep_" + crypto.randomBytes(8).toString("hex");
    const data = await paystackFetch("/transaction/initialize", "POST", {
      email,
      amount: Math.round(amount * 100),
      currency: "KES",
      reference,
      callback_url: (process.env.APP_URL || "https://chuma-invest-jerrymarshall960.vercel.app") + "/#/wallet?reference=" + reference,
      channels: ["mobile_money", "card"],
    });
    await databases().createDocument(DB, COL_MPESA, ID.unique(), {
      accountId: a.id,
      kind: "deposit",
      phone: a.phone,
      amount: r2(amount),
      status: "pending",
      mpesaReceipt: reference,
      resultDesc: "Paystack deposit initiated",
      createdAt: nowIso(),
    });
    return [200, { authorization_url: data.authorization_url, reference }];
  }

  if (path === "/wallet/deposit/verify" && method === "POST") {
    const b = parseBody(req);
    if (!b) throw new HttpError(400, "BAD_REQUEST", "Send a valid request.");
    const reference = String(b.reference || "").trim();
    if (!reference) throw new HttpError(400, "BAD_REFERENCE", "Missing reference.");
    const r = await databases().listDocuments(DB, COL_MPESA, [Query.equal("mpesaReceipt", reference), Query.limit(1)]);
    const txDoc = r.documents[0];
    if (!txDoc) throw new HttpError(404, "NOT_FOUND", "Transaction not found.");
    if (txDoc.accountId !== a.id) throw new HttpError(403, "FORBIDDEN", "This transaction does not belong to your account.");
    if (txDoc.status === "success") {
      return [200, { me: await buildMe(a) }];
    }
    const data = await paystackFetch(`/transaction/verify/${encodeURIComponent(reference)}`);
    if (data.status !== "success") {
      await databases().updateDocument(DB, COL_MPESA, txDoc.$id, { status: data.status || "failed", resultDesc: data.gateway_response || "Not paid" });
      throw new HttpError(400, "NOT_PAID", "Payment not completed yet.");
    }
    settleAccount(a, Date.now());
    a.wallet = r2(a.wallet + Number(txDoc.amount));
    addTx(a, { type: "deposit", amount: Number(txDoc.amount), label: "Paystack deposit" });
    await databases().updateDocument(DB, COL_MPESA, txDoc.$id, { status: "success", resultDesc: "Paid" });
    await saveAccount(a);
    return [200, { me: await buildMe(a) }];
  }

  if (path === "/wallet/withdraw" && method === "POST") {
    const b = parseBody(req);
    if (!b) throw new HttpError(400, "BAD_REQUEST", "Send a valid request.");
    settleAccount(a, Date.now());
    if (!a.transactions.some((t) => t.type === "invest")) {
      throw new HttpError(400, "NO_INVESTMENT", "You must invest in a machine before you can withdraw.");
    }
    if (a.wallet < MIN_WITHDRAW) {
      throw new HttpError(400, "LOCKED", "You can withdraw once your wallet has KSh " + MIN_WITHDRAW + ".");
    }
    const amount = r2(Number(b.amount));
    if (!isFinite(amount) || amount <= 0) throw new HttpError(400, "BAD_AMOUNT", "Enter an amount to withdraw.");
    if (amount < MIN_WITHDRAW) throw new HttpError(400, "MIN_WITHDRAW", "The smallest withdrawal is KSh " + MIN_WITHDRAW + ".");
    if (amount > a.wallet + 1e-9) throw new HttpError(400, "INSUFFICIENT", "You only have " + kes(a.wallet) + " in your wallet.");

    // If Paystack is not configured, record the withdrawal for manual processing.
    if (!paystackSecret()) {
      const reference = "wd_" + crypto.randomBytes(8).toString("hex");
      a.wallet = r2(a.wallet - amount);
      addTx(a, { type: "withdraw", amount, label: "Withdrawal to M-Pesa " + a.phone });
      await databases().createDocument(DB, COL_MPESA, ID.unique(), {
        accountId: a.id,
        kind: "withdrawal",
        phone: a.phone,
        amount: r2(amount),
        status: "pending",
        mpesaReceipt: reference,
        resultDesc: "Withdrawal recorded; transfer pending manual processing.",
        createdAt: nowIso(),
      });
      await saveAccount(a);
      return [200, { me: await buildMe(a), transfer: { status: "pending", reference } }];
    }

    const phoneIntl = a.phone.replace(/^0/, "+254");
    const recipient = await paystackFetch("/transferrecipient", "POST", {
      type: "mobile_money",
      name: a.name,
      account_number: phoneIntl,
      bank_code: "MPESA",
      currency: "KES",
    });
    const reference = "wd_" + crypto.randomBytes(8).toString("hex");
    const transfer = await paystackFetch("/transfer", "POST", {
      source: "balance",
      amount: Math.round(amount * 100),
      currency: "KES",
      reference,
      recipient: recipient.recipient_code,
      reason: "Withdrawal to M-Pesa " + a.phone,
    });
    a.wallet = r2(a.wallet - amount);
    addTx(a, { type: "withdraw", amount, label: "Withdrawal to M-Pesa " + a.phone });
    await databases().createDocument(DB, COL_MPESA, ID.unique(), {
      accountId: a.id,
      kind: "withdrawal",
      phone: a.phone,
      amount: r2(amount),
      status: transfer.status || "pending",
      mpesaReceipt: reference,
      resultDesc: "Paystack transfer initiated",
      createdAt: nowIso(),
    });
    await saveAccount(a);
    return [200, { me: await buildMe(a), transfer: { status: transfer.status, reference } }];
  }

  throw new HttpError(404, "NOT_FOUND", "Unknown action.");
}

export default async ({ req, res, log, error }) => {
  try {
    const [status, body] = await route(req);
    return res.json(body, status);
  } catch (e) {
    if (e instanceof HttpError) return res.json({ code: e.code, error: e.message }, e.status);
    error("API error: " + (e && (e.stack || e.message || e)));
    return res.json({ code: "SERVER", error: "Something went wrong. Please try again." }, 500);
  }
};