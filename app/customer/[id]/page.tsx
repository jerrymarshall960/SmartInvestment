"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import CopyButton from "@/components/CopyButton";
import {
  addEntry,
  balanceOf,
  customerEntries,
  findCustomer,
  formatDate,
  formatKES,
  isClear,
  reminderText,
  todayISO,
  useDb,
  whatsappLink,
} from "@/lib/data";

type Form = "credit" | "payment" | null;

export default function CustomerPage() {
  const db = useDb();
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const [mounted, setMounted] = useState(false);
  const [form, setForm] = useState<Form>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayISO());
  const [error, setError] = useState("");

  useEffect(() => setMounted(true), []);

  const customer = findCustomer(db, id);

  if (!mounted) return <div className="h-40" />;

  if (!customer) {
    return (
      <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-center">
        <p className="text-base font-semibold text-slate-800">Customer not found</p>
        <Link href="/" className="btn-primary">
          Back to home
        </Link>
      </div>
    );
  }

  const totals = balanceOf(db.entries, customer.id);
  const clear = isClear(totals);
  const history = customerEntries(db.entries, customer.id);
  const text = reminderText(customer.name, Math.max(totals.balance, 0), db.settings.shopName);

  function open(next: Form) {
    setForm(form === next ? null : next);
    setAmount("");
    setNote("");
    setDate(todayISO());
    setError("");
  }

  function submit(e: React.FormEvent, type: "credit" | "payment") {
    e.preventDefault();
    const value = Number(amount);
    if (!amount.trim() || Number.isNaN(value) || value <= 0) {
      setError("Please write an amount bigger than zero.");
      return;
    }
    if (!date) {
      setError("Please pick a date.");
      return;
    }
    addEntry({
      customerId: customer!.id,
      type,
      amount: value,
      note: type === "credit" ? note : "",
      date,
    });
    setForm(null);
    setAmount("");
    setNote("");
    setError("");
  }

  return (
    <div className="space-y-5">
      <header className="flex items-center gap-3">
        <Link
          href="/"
          aria-label="Back to home"
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 bg-white text-lg active:bg-slate-100"
        >
          ←
        </Link>
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold text-slate-900">{customer.name}</h1>
          <p className="truncate text-sm text-slate-500">{customer.phone}</p>
        </div>
      </header>

      <section
        className={`rounded-2xl px-5 py-5 shadow-sm ${
          clear
            ? "bg-gradient-to-br from-emerald-700 to-emerald-600 text-white"
            : "bg-gradient-to-br from-red-600 to-red-500 text-white"
        }`}
      >
        <p className="text-sm font-medium text-white/80">
          {clear ? "This customer is clear" : "Amount owed"}
        </p>
        <p className="mt-1 text-4xl font-extrabold tracking-tight">
          {formatKES(Math.max(totals.balance, 0))}
        </p>
        <div className="mt-3 flex gap-4 text-sm text-white/80">
          <span>Credit: {formatKES(totals.credits)}</span>
          <span>Paid: {formatKES(totals.payments)}</span>
        </div>
        {clear && (
          <span className="mt-3 inline-block rounded-full bg-white/20 px-3 py-1 text-xs font-bold uppercase tracking-wide">
            Clear
          </span>
        )}
      </section>

      <section className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => open("credit")}
          className={`flex min-h-[52px] items-center justify-center rounded-xl px-3 text-sm font-semibold text-white ${
            form === "credit" ? "bg-red-700" : "bg-red-600 active:bg-red-700"
          }`}
        >
          + Add credit
        </button>
        <button
          type="button"
          onClick={() => open("payment")}
          className={`flex min-h-[52px] items-center justify-center rounded-xl px-3 text-sm font-semibold text-white ${
            form === "payment" ? "bg-emerald-700" : "bg-emerald-600 active:bg-emerald-700"
          }`}
        >
          ✓ Record payment
        </button>
      </section>

      {form && (
        <form
          onSubmit={(e) => submit(e, form)}
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <h2 className="text-base font-bold text-slate-900">
            {form === "credit" ? "Add credit" : "Record payment"}
          </h2>

          <div>
            <label htmlFor="amount" className="mb-1.5 block text-sm font-semibold text-slate-700">
              Amount (KSh)
            </label>
            <input
              id="amount"
              className="field"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 250"
              inputMode="decimal"
              autoFocus
            />
          </div>

          {form === "credit" && (
            <div>
              <label htmlFor="note" className="mb-1.5 block text-sm font-semibold text-slate-700">
                Note <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                id="note"
                className="field"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. 2kg sugar"
              />
            </div>
          )}

          <div>
            <label htmlFor="date" className="mb-1.5 block text-sm font-semibold text-slate-700">
              Date
            </label>
            <input
              id="date"
              type="date"
              className="field"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          {error && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
              {error}
            </p>
          )}

          <button type="submit" className="btn-primary">
            Save {form === "credit" ? "credit" : "payment"}
          </button>
        </form>
      )}

      {totals.balance > 0 && (
        <section className="space-y-2">
          <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-slate-500">
            Remind customer
          </h2>
          <div className="flex gap-2">
            <a
              href={whatsappLink(customer.phone, text)}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white active:bg-emerald-700"
            >
              💬 Send on WhatsApp
            </a>
            <CopyButton text={text} />
          </div>
          <p className="px-1 text-xs text-slate-500">
            The message opens in WhatsApp with the text ready. You only tap send.
          </p>
        </section>
      )}

      <section>
        <h2 className="mb-2 px-1 text-sm font-semibold uppercase tracking-wide text-slate-500">
          History
        </h2>
        {history.length === 0 ? (
          <p className="rounded-2xl border border-slate-200 bg-white px-4 py-5 text-sm text-slate-500">
            No credit or payment yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {history.map((entry) => (
              <li
                key={entry.id}
                className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3"
              >
                <span
                  aria-hidden
                  className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                    entry.type === "payment"
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-red-50 text-red-600"
                  }`}
                >
                  {entry.type === "payment" ? "✓" : "!"}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">
                    {entry.type === "payment" ? "Paid" : "Credit"}
                    {entry.note ? (
                      <span className="font-normal text-slate-600"> · {entry.note}</span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">{formatDate(entry.date)}</p>
                </div>
                <span
                  className={`shrink-0 text-sm font-bold ${
                    entry.type === "payment" ? "text-emerald-600" : "text-red-600"
                  }`}
                >
                  {entry.type === "payment" ? "−" : "+"} {formatKES(entry.amount)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
