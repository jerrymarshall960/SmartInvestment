"use client";

/**
 * ===========================================================================
 *  CREDITBOOK DATA LAYER
 * ===========================================================================
 *  ALL reads and writes of saved data happen in this file and nowhere else.
 *
 *  Data is stored in Supabase (Postgres). Every row has an `owner` column set
 *  to the signed-in shop owner's user id, and Row Level Security makes sure a
 *  shop owner can only read and write their own customers and entries.
 *
 *  SIGN IN: phone number + 6-digit PIN. Supabase accounts use an internal
 *  email address built from the phone number, so the app sends no SMS and no
 *  email and costs nothing. The pages never see the email.
 *
 *  The pages call the functions below. They stay unchanged if you later add
 *  another backend: only this file would change.
 * ===========================================================================
 */

import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";

export type EntryType = "credit" | "payment";

export interface Customer {
  id: string;
  name: string;
  phone: string;
  createdAt: string;
}

export interface Entry {
  id: string;
  customerId: string;
  type: EntryType; // "credit" = they took goods, "payment" = they paid
  amount: number; // KES, whole shillings
  note: string; // e.g. "2kg sugar"
  date: string; // yyyy-mm-dd, the day the credit or payment happened
  createdAt: string; // ISO timestamp when it was entered
}

export interface Settings {
  shopName: string;
  ownerPhone: string;
}

export interface DB {
  customers: Customer[];
  entries: Entry[];
  settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = { shopName: "My Shop", ownerPhone: "" };

export const EMPTY_DB: DB = {
  customers: [],
  entries: [],
  settings: DEFAULT_SETTINGS,
};

/* ---------------------------------------------------------------------------
 * Supabase client
 * ------------------------------------------------------------------------- */

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

/*
 * Internal account domain. Shop owners sign in with a phone number and a PIN,
 * so this address is never shown and never receives mail. example.com is the
 * reserved domain for examples.
 */
const ACCOUNT_DOMAIN = "email.example.com";

let client: SupabaseClient | null = null;

function supabase(): SupabaseClient {
  if (!client) {
    if (!SUPABASE_URL || !SUPABASE_KEY) {
      throw new Error(
        "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY."
      );
    }
    client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return client;
}

function accountEmail(phone: string): string {
  return `${normalizePhone(phone)}@${ACCOUNT_DOMAIN}`;
}

/* ---------------------------------------------------------------------------
 * Shared state: auth + data cache, so every page re-renders on change
 * ------------------------------------------------------------------------- */

export type AuthStatus = "loading" | "signed-out" | "signed-in";

export interface AuthState {
  status: AuthStatus;
  phone: string; // the number the owner signed in with
  pending: boolean; // sign-in request running
  ready: boolean; // the shop data is loaded
  error: string;
}

const SERVER_AUTH: AuthState = {
  status: "loading",
  phone: "",
  pending: false,
  ready: false,
  error: "",
};

let auth: AuthState = SERVER_AUTH;
let db: DB = EMPTY_DB;
let ownerId: string | null = null;

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((fn) => fn());
}

function setAuth(next: AuthState) {
  auth = next;
  notify();
}

function setDb(next: DB) {
  db = next;
  notify();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Read the live data in any client component. */
export function useDb(): DB {
  return useSyncExternalStore(subscribe, () => db, () => EMPTY_DB);
}

/** Read the sign-in state in the auth gate. */
export function useAuth(): AuthState {
  return useSyncExternalStore(subscribe, () => auth, () => SERVER_AUTH);
}

/* ---------------------------------------------------------------------------
 * Auth
 * ------------------------------------------------------------------------- */

let booted = false;

function boot() {
  if (booted || typeof window === "undefined") return;
  booted = true;
  supabase()
    .auth.getSession()
    .then(({ data }) => {
      if (data.session?.user) startSession(data.session.user);
      else setAuth({ ...auth, status: "signed-out", ready: false });
    })
    .catch(() => {
      setAuth({
        ...auth,
        status: "signed-out",
        ready: false,
        error: "Could not reach the server. Check your internet and try again.",
      });
    });
}

function simpleAuthError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("invalid login")) return "That phone number and PIN do not match.";
  if (text.includes("already registered")) {
    return "This phone number already has an account. Please sign in.";
  }
  if (text.includes("password")) return "The PIN must have 6 digits or more.";
  if (text.includes("fetch") || text.includes("network")) {
    return "Could not reach the server. Check your internet and try again.";
  }
  return "Something went wrong. Please try again.";
}

function startSession(user: User) {
  ownerId = user.id;
  const metaPhone = (user.user_metadata?.phone as string | undefined) ?? "";
  const phone = metaPhone || (user.email ? user.email.split("@")[0] : "");
  setAuth({ status: "signed-in", phone, pending: false, ready: false, error: "" });
  void loadData();
}

/** Sign in with phone number and PIN. Returns true when signed in. */
export async function signInWithPin(phone: string, pin: string): Promise<boolean> {
  const digits = normalizePhone(phone);
  if (digits.length < 9) {
    setAuth({ ...auth, error: "Write a phone number with 9 or 10 digits.", pending: false });
    return false;
  }
  if (pin.length < 6) {
    setAuth({ ...auth, error: "The PIN must have 6 digits or more.", pending: false });
    return false;
  }

  setAuth({ ...auth, pending: true, error: "" });
  try {
    const { data, error } = await supabase().auth.signInWithPassword({
      email: accountEmail(phone),
      password: pin,
    });
    if (error) {
      setAuth({ ...auth, status: "signed-out", pending: false, error: simpleAuthError(error.message) });
      return false;
    }
    if (data.user) {
      startSession(data.user);
      return true;
    }
    return false;
  } catch {
    setAuth({ ...auth, status: "signed-out", pending: false, error: "Could not reach the server." });
    return false;
  }
}

/** Create a shop account with phone number and PIN. Returns true when signed in. */
export async function signUpWithPin(phone: string, pin: string): Promise<boolean> {
  const digits = normalizePhone(phone);
  if (digits.length < 9) {
    setAuth({ ...auth, error: "Write a phone number with 9 or 10 digits.", pending: false });
    return false;
  }
  if (pin.length < 6) {
    setAuth({ ...auth, error: "The PIN must have 6 digits or more.", pending: false });
    return false;
  }

  setAuth({ ...auth, pending: true, error: "" });
  try {
    const { data, error } = await supabase().auth.signUp({
      email: accountEmail(phone),
      password: pin,
      options: { data: { phone: phone.trim() } },
    });
    if (error) {
      setAuth({ ...auth, status: "signed-out", pending: false, error: simpleAuthError(error.message) });
      return false;
    }
    if (data.session?.user) {
      startSession(data.session.user);
      return true;
    }

    // No session: this phone number already has an account. If the PIN is
    // right, sign the owner in straight away.
    const again = await supabase().auth.signInWithPassword({
      email: accountEmail(phone),
      password: pin,
    });
    if (!again.error && again.data.user) {
      startSession(again.data.user);
      return true;
    }
    setAuth({
      ...auth,
      status: "signed-out",
      pending: false,
      error: "This phone number already has an account with another PIN. Please sign in.",
    });
    return false;
  } catch {
    setAuth({ ...auth, status: "signed-out", pending: false, error: "Could not reach the server." });
    return false;
  }
}

/**
 * Change the PIN of the signed-in owner. Checks the current PIN first, so
 * someone who only picks up an open phone cannot change it.
 * Returns an empty text when the PIN changed, or a message to show.
 */
export async function changePin(currentPin: string, newPin: string): Promise<string> {
  if (!ownerId) return "Please sign in again.";
  if (newPin.length < 6) return "The new PIN must have 6 digits or more.";
  if (newPin === currentPin) return "The new PIN must be different from the old PIN.";

  const email = accountEmail(auth.phone);
  try {
    const check = await supabase().auth.signInWithPassword({ email, password: currentPin });
    if (check.error) return "The current PIN is not right.";

    const { error } = await supabase().auth.updateUser({ password: newPin });
    if (error) return simpleAuthError(error.message);
    return "";
  } catch {
    return "Could not reach the server. Check your internet and try again.";
  }
}

export async function signOut() {
  try {
    await supabase().auth.signOut();
  } catch {
    /* sign out locally even if the server is unreachable */
  }
  ownerId = null;
  setDb(EMPTY_DB);
  setAuth({ status: "signed-out", phone: "", pending: false, ready: false, error: "" });
}

/* ---------------------------------------------------------------------------
 * Load the shop data
 * ------------------------------------------------------------------------- */

interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  created_at: string;
}

interface EntryRow {
  id: string;
  customer_id: string;
  type: EntryType;
  amount: number;
  note: string;
  date: string;
  created_at: string;
}

interface SettingsRow {
  owner: string;
  shop_name: string;
  owner_phone: string;
}

async function loadData() {
  const uid = ownerId;
  if (!uid) return;

  try {
    const s = supabase();
    const [customers, entries, settings] = await Promise.all([
      s
        .from("customers")
        .select("id, name, phone, created_at")
        .order("created_at", { ascending: true }),
      s
        .from("entries")
        .select("id, customer_id, type, amount, note, date, created_at")
        .order("created_at", { ascending: true }),
      s.from("settings").select("owner, shop_name, owner_phone").eq("owner", uid).maybeSingle(),
    ]);

    if (uid !== ownerId) return; // the owner changed while loading
    if (customers.error || entries.error) throw customers.error ?? entries.error;

    setDb({
      customers: (customers.data as CustomerRow[]).map((row) => ({
        id: row.id,
        name: row.name,
        phone: row.phone,
        createdAt: row.created_at,
      })),
      entries: (entries.data as EntryRow[]).map((row) => ({
        id: row.id,
        customerId: row.customer_id,
        type: row.type,
        amount: row.amount,
        note: row.note,
        date: row.date,
        createdAt: row.created_at,
      })),
      settings: settings.data
        ? {
            shopName: (settings.data as SettingsRow).shop_name,
            ownerPhone: (settings.data as SettingsRow).owner_phone,
          }
        : DEFAULT_SETTINGS,
    });
    setAuth({ ...auth, status: "signed-in", ready: true, error: "" });
  } catch {
    if (uid !== ownerId) return;
    setAuth({
      ...auth,
      ready: false,
      error: "Could not load your shop. Check your internet and try again.",
    });
  }
}

/** Try to load the shop data again after a network error. */
export function retryLoad() {
  setAuth({ ...auth, error: "", ready: false });
  void loadData();
}

/* ---------------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------------- */

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function todayISO(): string {
  const d = new Date();
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tz).toISOString().slice(0, 10);
}

/** KSh 1,250 */
export function formatKES(amount: number): string {
  const rounded = Math.round(amount);
  return `KSh ${rounded.toLocaleString("en-KE")}`;
}

/** "12 Dec 2026" */
export function formatDate(isoDate: string): string {
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export interface Balance {
  balance: number; // positive = owed to the shop, zero or below = clear
  credits: number;
  payments: number;
  entries: number;
}

export function balanceOf(entries: Entry[], customerId: string): Balance {
  let credits = 0;
  let payments = 0;
  let count = 0;
  for (const e of entries) {
    if (e.customerId !== customerId) continue;
    count += 1;
    if (e.type === "credit") credits += e.amount;
    else payments += e.amount;
  }
  return { balance: credits - payments, credits, payments, entries: count };
}

export function isClear(b: Balance): boolean {
  return b.entries > 0 && b.balance <= 0;
}

/**
 * A customer is overdue when money is still owed from credit taken this many
 * days ago or more. Two weeks is easy for a shop owner to remember.
 */
export const OVERDUE_AFTER_DAYS = 14;

/**
 * How many days ago the customer took the oldest goods they still owe for.
 * Payments clear the oldest credit first. Returns null when nothing is owed.
 */
export function daysOwed(
  entries: Entry[],
  customerId: string,
  today: string = todayISO()
): number | null {
  const list = entries
    .filter((e) => e.customerId === customerId)
    .sort((a, b) => {
      if (a.date === b.date) return a.createdAt.localeCompare(b.createdAt);
      return a.date.localeCompare(b.date);
    });

  const open: { date: string; amount: number }[] = [];
  for (const e of list) {
    if (e.type === "credit") {
      open.push({ date: e.date, amount: e.amount });
      continue;
    }
    let left = e.amount;
    while (left > 0 && open.length > 0) {
      const used = Math.min(open[0].amount, left);
      open[0].amount -= used;
      left -= used;
      if (open[0].amount <= 0) open.shift();
    }
  }

  if (open.length === 0) return null;
  const then = Date.parse(open[0].date);
  const now = Date.parse(today);
  if (Number.isNaN(then) || Number.isNaN(now)) return null;
  return Math.max(0, Math.floor((now - then) / 86400000));
}

/** True when the customer owes money from credit of OVERDUE_AFTER_DAYS or more. */
export function isOverdue(entries: Entry[], customerId: string, today?: string): boolean {
  const days = daysOwed(entries, customerId, today);
  return days !== null && days >= OVERDUE_AFTER_DAYS && balanceOf(entries, customerId).balance > 0;
}

export function customerEntries(entries: Entry[], customerId: string): Entry[] {
  return entries
    .filter((e) => e.customerId === customerId)
    .sort((a, b) => {
      if (a.date === b.date) return a.createdAt.localeCompare(b.createdAt);
      return a.date.localeCompare(b.date);
    })
    .reverse(); // newest first
}

export function findCustomer(db: DB, id: string): Customer | undefined {
  return db.customers.find((c) => c.id === id);
}

/* ---------------------------------------------------------------------------
 * Actions: the screen updates at once, then the row is saved in Supabase
 * ------------------------------------------------------------------------- */

export function addCustomer(name: string, phone: string): string {
  const customer: Customer = {
    id: uid(),
    name: name.trim(),
    phone: phone.trim(),
    createdAt: new Date().toISOString(),
  };
  setDb({ ...db, customers: [...db.customers, customer] });
  void saveCustomer(customer);
  return customer.id;
}

async function saveCustomer(customer: Customer) {
  const { error } = await supabase().from("customers").insert({
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    created_at: customer.createdAt,
  });
  if (error) undoCustomer(customer.id, error.message);
}

function undoCustomer(customerId: string, reason: string) {
  console.error("Could not save the customer:", reason);
  setDb({ ...db, customers: db.customers.filter((c) => c.id !== customerId) });
}

export function addEntry(input: {
  customerId: string;
  type: EntryType;
  amount: number;
  note?: string;
  date: string;
}) {
  const entry: Entry = {
    id: uid(),
    customerId: input.customerId,
    type: input.type,
    amount: Math.round(input.amount),
    note: (input.note ?? "").trim(),
    date: input.date || todayISO(),
    createdAt: new Date().toISOString(),
  };
  setDb({ ...db, entries: [...db.entries, entry] });
  void saveEntry(entry);
}

async function saveEntry(entry: Entry) {
  const { error } = await supabase().from("entries").insert({
    id: entry.id,
    customer_id: entry.customerId,
    type: entry.type,
    amount: entry.amount,
    note: entry.note,
    date: entry.date,
    created_at: entry.createdAt,
  });
  if (error) {
    console.error("Could not save the entry:", error.message);
    setDb({ ...db, entries: db.entries.filter((e) => e.id !== entry.id) });
  }
}

export function saveSettings(settings: Settings) {
  const next: Settings = {
    shopName: settings.shopName.trim() || "My Shop",
    ownerPhone: settings.ownerPhone.trim(),
  };
  setDb({ ...db, settings: next });
  void saveSettingsRow(next);
}

async function saveSettingsRow(settings: Settings) {
  const uidValue = ownerId;
  if (!uidValue) return;
  const { error } = await supabase().from("settings").upsert({
    owner: uidValue,
    shop_name: settings.shopName,
    owner_phone: settings.ownerPhone,
    updated_at: new Date().toISOString(),
  });
  if (error) console.error("Could not save the shop details:", error.message);
}

export function clearAllData() {
  const previous = db;
  setDb(EMPTY_DB);
  void (async () => {
    const s = supabase();
    const uidValue = ownerId;
    if (!uidValue) return;
    const entries = await s.from("entries").delete().eq("owner", uidValue);
    const customers = await s.from("customers").delete().eq("owner", uidValue);
    const settings = await s.from("settings").delete().eq("owner", uidValue);
    const error = entries.error ?? customers.error ?? settings.error;
    if (error) {
      console.error("Could not clear the data:", error.message);
      setDb(previous);
    }
  })();
}

/** Load 3 example customers so the app can be shown to a shop owner at once. */
export function seedExampleData() {
  const now = new Date();
  const dayAgo = (n: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() - n);
    const tz = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - tz).toISOString().slice(0, 10);
  };

  const njeri: Customer = {
    id: uid(),
    name: "Mama Njeri",
    phone: "0712 345 678",
    createdAt: new Date().toISOString(),
  };
  const kiptoo: Customer = {
    id: uid(),
    name: "Kiptoo",
    phone: "0722111222",
    createdAt: new Date().toISOString(),
  };
  const achieng: Customer = {
    id: uid(),
    name: "Achieng",
    phone: "0733 222 333",
    createdAt: new Date().toISOString(),
  };

  const makeEntry = (
    customerId: string,
    type: EntryType,
    amount: number,
    note: string,
    daysAgo: number,
    hour: number
  ): Entry => {
    const created = new Date(now);
    created.setHours(hour, 0, 0, 0);
    return {
      id: uid(),
      customerId,
      type,
      amount,
      note,
      date: dayAgo(daysAgo),
      createdAt: created.toISOString(),
    };
  };

  const customers = [njeri, kiptoo, achieng];
  const entries = [
    makeEntry(njeri.id, "credit", 900, "2kg sugar, 1kg rice", 6, 9),
    makeEntry(njeri.id, "credit", 600, "Cooking oil 2L", 3, 11),
    makeEntry(njeri.id, "payment", 250, "Paid cash", 1, 16),
    makeEntry(kiptoo.id, "credit", 480, "Bread and milk", 4, 8),
    makeEntry(achieng.id, "credit", 600, "Soap and salt", 5, 10),
    makeEntry(achieng.id, "payment", 600, "Paid cash", 2, 15),
  ];

  const previous = db;
  setDb({
    ...db,
    customers: [...db.customers, ...customers],
    entries: [...db.entries, ...entries],
  });

  void (async () => {
    const s = supabase();
    const { error: customerError } = await s.from("customers").insert(
      customers.map((c) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        created_at: c.createdAt,
      }))
    );
    if (customerError) {
      console.error("Could not save the example customers:", customerError.message);
      setDb(previous);
      return;
    }
    const { error: entryError } = await s.from("entries").insert(
      entries.map((e) => ({
        id: e.id,
        customer_id: e.customerId,
        type: e.type,
        amount: e.amount,
        note: e.note,
        date: e.date,
        created_at: e.createdAt,
      }))
    );
    if (entryError) console.error("Could not save the example history:", entryError.message);
  })();
}

/* ---------------------------------------------------------------------------
 * WhatsApp reminder
 * ------------------------------------------------------------------------- */

/** Turn a Kenyan phone number into the digits wa.me expects (2547...). */
export function normalizePhone(phone: string): string {
  let digits = phone.replace(/[^\d]/g, "");
  if (digits.startsWith("254")) return digits;
  if (digits.startsWith("0")) return `254${digits.slice(1)}`;
  if (digits.length === 9 && digits.startsWith("7")) return `254${digits}`;
  if (digits.length === 9 && digits.startsWith("1")) return `254${digits}`;
  return digits;
}

export function reminderText(name: string, balance: number, shopName: string): string {
  return `Hello ${name}, this is ${shopName}. You owe ${formatKES(
    balance
  )}. Please pay when you can. Thank you!`;
}

export function whatsappLink(phone: string, text: string): string {
  return `https://wa.me/${normalizePhone(phone)}?text=${encodeURIComponent(text)}`;
}

/* ---------------------------------------------------------------------------
 * Start: check for an existing session in the browser
 * ------------------------------------------------------------------------- */

if (typeof window !== "undefined") boot();
