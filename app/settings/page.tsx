"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LogoMark } from "@/components/Logo";
import {
  changePin,
  clearAllData,
  saveSettings,
  seedExampleData,
  useDb,
} from "@/lib/data";

export default function SettingsPage() {
  const db = useDb();
  const [mounted, setMounted] = useState(false);
  const [shopName, setShopName] = useState("");
  const [ownerPhone, setOwnerPhone] = useState("");
  const [saved, setSaved] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [repeatPin, setRepeatPin] = useState("");
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState("");
  const [pinDone, setPinDone] = useState(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    setShopName(db.settings.shopName);
    setOwnerPhone(db.settings.ownerPhone);
  }, [db.settings.shopName, db.settings.ownerPhone]);

  if (!mounted) return <div className="h-40" />;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    saveSettings({ shopName, ownerPhone });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  async function submitPin(e: React.FormEvent) {
    e.preventDefault();
    setPinDone(false);
    if (newPin !== repeatPin) {
      setPinError("The two new PINs are not the same.");
      return;
    }
    setPinError("");
    setPinBusy(true);
    const problem = await changePin(currentPin, newPin);
    setPinBusy(false);
    if (problem) {
      setPinError(problem);
      return;
    }
    setCurrentPin("");
    setNewPin("");
    setRepeatPin("");
    setPinDone(true);
  }

  return (
    <div className="space-y-5">
      <header className="flex items-center gap-2.5">
        <LogoMark className="h-9 w-9 shrink-0" />
        <div>
          <p className="text-[11px] font-semibold uppercase leading-none tracking-widest text-emerald-700">
            CreditBook
          </p>
          <h1 className="mt-1 text-lg font-bold leading-tight text-slate-900">Settings</h1>
        </div>
      </header>

      <form
        onSubmit={submit}
        className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <h2 className="text-base font-bold text-slate-900">Your shop</h2>

        <div>
          <label htmlFor="shop" className="mb-1.5 block text-sm font-semibold text-slate-700">
            Shop name
          </label>
          <input
            id="shop"
            className="field"
            value={shopName}
            onChange={(e) => setShopName(e.target.value)}
            placeholder="e.g. Mama Njeri Shop"
          />
        </div>

        <div>
          <label htmlFor="owner" className="mb-1.5 block text-sm font-semibold text-slate-700">
            Your phone number
          </label>
          <input
            id="owner"
            className="field"
            value={ownerPhone}
            onChange={(e) => setOwnerPhone(e.target.value)}
            placeholder="07XX XXX XXX"
            inputMode="tel"
          />
        </div>

        <button type="submit" className="btn-primary">
          {saved ? "Saved" : "Save shop details"}
        </button>
      </form>

      <form
        onSubmit={submitPin}
        className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <h2 className="text-base font-bold text-slate-900">Your PIN</h2>
        <p className="text-sm text-slate-600">Change the PIN you use to open your book.</p>

        <div>
          <label htmlFor="pin-old" className="mb-1.5 block text-sm font-semibold text-slate-700">
            Current PIN
          </label>
          <input
            id="pin-old"
            className="field"
            type="password"
            value={currentPin}
            onChange={(e) => setCurrentPin(e.target.value)}
            placeholder="Your PIN now"
            inputMode="numeric"
            autoComplete="current-password"
          />
        </div>

        <div>
          <label htmlFor="pin-new" className="mb-1.5 block text-sm font-semibold text-slate-700">
            New PIN
          </label>
          <input
            id="pin-new"
            className="field"
            type="password"
            value={newPin}
            onChange={(e) => setNewPin(e.target.value)}
            placeholder="6 digits or more"
            inputMode="numeric"
            autoComplete="new-password"
          />
        </div>

        <div>
          <label htmlFor="pin-repeat" className="mb-1.5 block text-sm font-semibold text-slate-700">
            Repeat new PIN
          </label>
          <input
            id="pin-repeat"
            className="field"
            type="password"
            value={repeatPin}
            onChange={(e) => setRepeatPin(e.target.value)}
            placeholder="Write it again"
            inputMode="numeric"
            autoComplete="new-password"
          />
        </div>

        {pinError && (
          <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{pinError}</p>
        )}
        {pinDone && (
          <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">
            Your PIN is changed. Use the new PIN next time you sign in.
          </p>
        )}

        <button type="submit" className="btn-primary" disabled={pinBusy}>
          {pinBusy ? "Please wait…" : "Change PIN"}
        </button>
      </form>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Plan</h2>
          <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-emerald-700">
            Free
          </span>
        </div>
        <p className="mt-2 text-sm text-slate-600">
          You are on the free plan during the test. No payment now.
        </p>
        <div className="mt-3 rounded-xl bg-slate-50 px-3 py-3">
          <p className="text-sm font-semibold text-slate-800">Paid plan · KSh 300 per month</p>
          <p className="mt-1 text-xs text-slate-500">
            Coming soon. You will pay with M-Pesa.
          </p>
        </div>
      </section>

      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <h2 className="text-base font-bold text-slate-900">Data</h2>
        <p className="text-sm text-slate-600">
          Your customers and history are saved to your account. They open when you sign in.
        </p>

        <button type="button" onClick={seedExampleData} className="btn-secondary">
          Load 3 example customers
        </button>

        {confirmClear ? (
          <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
            <p className="text-sm font-medium text-red-800">
              This deletes all customers and history on this phone. Are you sure?
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  clearAllData();
                  setConfirmClear(false);
                }}
                className="flex min-h-[48px] items-center justify-center rounded-xl bg-red-600 text-sm font-semibold text-white active:bg-red-700"
              >
                Yes, delete all
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="flex min-h-[48px] items-center justify-center rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 active:bg-slate-100"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmClear(true)} className="btn-danger">
            Clear all data
          </button>
        )}
      </section>

      <p className="px-1 text-center text-xs text-slate-400">
        CreditBook · <Link href="/" className="underline">Back to home</Link>
      </p>
    </div>
  );
}
