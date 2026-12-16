"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import CopyButton from "@/components/CopyButton";
import { LogoMark } from "@/components/Logo";
import {
  OVERDUE_AFTER_DAYS,
  balanceOf,
  daysOwed,
  formatKES,
  isClear,
  reminderText,
  todayISO,
  useDb,
  whatsappLink,
} from "@/lib/data";

export default function HomePage() {
  const db = useDb();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const rows = useMemo(
    () =>
      db.customers
        .map((c) => ({ customer: c, ...balanceOf(db.entries, c.id) }))
        .sort((a, b) => b.balance - a.balance),
    [db.customers, db.entries]
  );

  const owing = rows.filter((r) => !isClear(r) && r.balance > 0);
  const today = todayISO();
  const overdue = owing
    .map((row) => ({ ...row, days: daysOwed(db.entries, row.customer.id, today) ?? 0 }))
    .filter((row) => row.days >= OVERDUE_AFTER_DAYS)
    .sort((a, b) => b.days - a.days);
  const clear = rows.filter((r) => isClear(r));
  const fresh = rows.filter((r) => !isClear(r) && r.balance <= 0);
  const totalOwed = owing.reduce((sum, r) => sum + r.balance, 0);
  const shopName = db.settings.shopName;

  if (!mounted) {
    return <div className="h-40" />;
  }

  return (
    <div className="space-y-5">
      <header className="flex items-center justify-between">
        <div className="flex min-w-0 items-center gap-2.5">
          <LogoMark className="h-9 w-9 shrink-0" />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase leading-none tracking-widest text-emerald-700">
              CreditBook
            </p>
            <h1 className="mt-1 truncate text-lg font-bold leading-tight text-slate-900">
              {shopName}
            </h1>
          </div>
        </div>
        <Link
          href="/add"
          className="flex h-11 items-center rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white active:bg-emerald-700"
        >
          + Customer
        </Link>
      </header>

      <section className="rounded-2xl bg-gradient-to-br from-emerald-700 to-emerald-600 px-5 py-5 text-white shadow-sm">
        <p className="text-sm font-medium text-emerald-100">Total owed to you</p>
        <p className="mt-1 text-4xl font-extrabold tracking-tight">
          {formatKES(totalOwed)}
        </p>
        <p className="mt-2 text-sm text-emerald-100">
          {owing.length === 0
            ? "No one owes you money"
            : `${owing.length} ${owing.length === 1 ? "customer owes you" : "customers owe you"}`}
        </p>
      </section>

      {db.customers.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-8 text-center">
          <p className="text-base font-semibold text-slate-800">No customers yet</p>
          <p className="mt-1 text-sm text-slate-500">
            Add your first customer, or load 3 examples in Settings.
          </p>
          <div className="mt-4 space-y-2">
            <Link href="/add" className="btn-primary">
              Add a customer
            </Link>
            <Link href="/settings" className="btn-secondary">
              Open Settings
            </Link>
          </div>
        </section>
      ) : (
        <>
          <section>
            <h2 className="mb-2 px-1 text-sm font-semibold uppercase tracking-wide text-slate-500">
              Overdue · chase these
            </h2>
            {overdue.length === 0 ? (
              <p className="rounded-2xl border border-slate-200 bg-white px-4 py-4 text-sm text-slate-500">
                No one is overdue. Overdue means money still owed from goods taken{" "}
                {OVERDUE_AFTER_DAYS} days ago or more.
              </p>
            ) : (
              <ul className="space-y-2">
                {overdue.map((row) => {
                  const text = reminderText(row.customer.name, row.balance, shopName);
                  return (
                    <li
                      key={row.customer.id}
                      className="overflow-hidden rounded-2xl border border-red-200 bg-white shadow-sm"
                    >
                      <Link
                        href={`/customer/${row.customer.id}`}
                        className="flex items-center gap-3 px-4 py-3 active:bg-slate-50"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-50 text-base font-bold text-red-600">
                          {row.customer.name.charAt(0).toUpperCase()}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-base font-semibold text-slate-900">
                            {row.customer.name}
                          </span>
                          <span className="block truncate text-sm font-medium text-red-600">
                            {row.days} {row.days === 1 ? "day" : "days"} since first credit
                          </span>
                        </span>
                        <span className="shrink-0 text-base font-bold text-red-600">
                          {formatKES(row.balance)}
                        </span>
                      </Link>
                      <div className="flex gap-2 border-t border-red-100 bg-red-50/40 px-3 py-2">
                        <a
                          href={whatsappLink(row.customer.phone, text)}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Send a WhatsApp reminder to ${row.customer.name}`}
                          className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white active:bg-emerald-700"
                        >
                          💬 WhatsApp
                        </a>
                        <CopyButton text={text} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section>
            <h2 className="mb-2 px-1 text-sm font-semibold uppercase tracking-wide text-slate-500">
              Customers
            </h2>
            {owing.length === 0 && fresh.length === 0 ? (
              <p className="rounded-2xl border border-slate-200 bg-white px-4 py-5 text-sm text-slate-500">
                Everyone is clear. Good work!
              </p>
            ) : (
              <ul className="space-y-2">
                {[...owing, ...fresh].map((row) => {
                  const text = reminderText(
                    row.customer.name,
                    Math.max(row.balance, 0),
                    shopName
                  );
                  return (
                    <li
                      key={row.customer.id}
                      className="flex overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                    >
                      <Link
                        href={`/customer/${row.customer.id}`}
                        className="flex flex-1 items-center gap-3 px-4 py-3.5 active:bg-slate-50"
                      >
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-base font-bold text-emerald-800">
                          {row.customer.name.charAt(0).toUpperCase()}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-base font-semibold text-slate-900">
                            {row.customer.name}
                          </span>
                          <span className="block truncate text-sm text-slate-500">
                            {row.customer.phone || "No phone"}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                            Owed
                          </span>
                          <span
                            className={`block text-base font-bold ${
                              row.balance > 0 ? "text-red-600" : "text-slate-500"
                            }`}
                          >
                            {formatKES(row.balance)}
                          </span>
                        </span>
                      </Link>
                      <a
                        href={whatsappLink(row.customer.phone, text)}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Send a WhatsApp reminder to ${row.customer.name}`}
                        className="flex w-14 shrink-0 items-center justify-center border-l border-slate-200 bg-emerald-50 text-xl active:bg-emerald-100"
                      >
                        💬
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {clear.length > 0 && (
            <section>
              <h2 className="mb-2 px-1 text-sm font-semibold uppercase tracking-wide text-slate-500">
                Cleared
              </h2>
              <ul className="space-y-2">
                {clear.map((row) => (
                  <li
                    key={row.customer.id}
                    className="overflow-hidden rounded-2xl border border-slate-200 bg-white"
                  >
                    <Link
                      href={`/customer/${row.customer.id}`}
                      className="flex items-center gap-3 px-4 py-3 active:bg-slate-50"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-base font-bold text-emerald-700">
                        {row.customer.name.charAt(0).toUpperCase()}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-medium text-slate-700">
                          {row.customer.name}
                        </span>
                        <span className="block truncate text-sm text-slate-400">
                          {row.customer.phone}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-emerald-700">
                        Clear
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
