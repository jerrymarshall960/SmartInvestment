"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { addCustomer } from "@/lib/data";

export default function AddCustomerPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Please write the customer's name.");
      return;
    }
    if (!phone.trim()) {
      setError("Please write the phone number, so you can send a reminder.");
      return;
    }
    const id = addCustomer(name, phone);
    router.push(`/customer/${id}`);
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
        <h1 className="text-xl font-bold text-slate-900">Add customer</h1>
      </header>

      <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <label htmlFor="name" className="mb-1.5 block text-sm font-semibold text-slate-700">
            Name
          </label>
          <input
            id="name"
            className="field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Mama Njeri"
            autoComplete="off"
            autoFocus
          />
        </div>

        <div>
          <label htmlFor="phone" className="mb-1.5 block text-sm font-semibold text-slate-700">
            Phone number
          </label>
          <input
            id="phone"
            className="field"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="07XX XXX XXX"
            inputMode="tel"
            autoComplete="off"
          />
          <p className="mt-1.5 text-xs text-slate-500">
            Use the number that has WhatsApp.
          </p>
        </div>

        {error && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
            {error}
          </p>
        )}

        <button type="submit" className="btn-primary">
          Save customer
        </button>
      </form>
    </div>
  );
}
