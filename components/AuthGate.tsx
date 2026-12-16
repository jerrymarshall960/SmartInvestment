"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { retryLoad, signInWithPin, signOut, signUpWithPin, useAuth } from "@/lib/data";
import { LogoMark } from "@/components/Logo";

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const auth = useAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");

  async function leave() {
    await signOut();
    setMode("signin");
    setPin("");
    router.replace("/");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const ok = mode === "signup" ? await signUpWithPin(phone, pin) : await signInWithPin(phone, pin);
    if (ok) router.replace("/");
  }

  if (auth.status === "loading") {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
      </div>
    );
  }

  if (auth.status === "signed-out") {
    const isSignUp = mode === "signup";
    return (
      <div className="flex min-h-dvh flex-col justify-center px-5 py-8">
        <div className="mb-6 text-center">
          <LogoMark className="mx-auto mb-3 h-12 w-12" />
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-700">
            CreditBook
          </p>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            {isSignUp ? "Make your shop account" : "Welcome back"}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {isSignUp
              ? "Use your phone number and a 6-digit PIN."
              : "Sign in with your phone number and PIN."}
          </p>
        </div>

        <form
          onSubmit={submit}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
        >
          <div>
            <label htmlFor="auth-phone" className="mb-1.5 block text-sm font-semibold text-slate-700">
              Phone number
            </label>
            <input
              id="auth-phone"
              className="field"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0712 345 678"
              inputMode="tel"
              autoComplete="tel"
            />
          </div>

          <div>
            <label htmlFor="auth-pin" className="mb-1.5 block text-sm font-semibold text-slate-700">
              PIN
            </label>
            <input
              id="auth-pin"
              className="field"
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="6 digits or more"
              inputMode="numeric"
              autoComplete={isSignUp ? "new-password" : "current-password"}
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Keep this PIN safe. You need it each time you open your book.
            </p>
          </div>

          {auth.error && (
            <p className="rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">
              {auth.error}
            </p>
          )}

          <button type="submit" className="btn-primary" disabled={auth.pending}>
            {auth.pending ? "Please wait…" : isSignUp ? "Create account" : "Sign in"}
          </button>

          <button
            type="button"
            onClick={() => {
              setMode(isSignUp ? "signin" : "signup");
              setPin("");
            }}
            className="w-full py-1 text-sm font-semibold text-emerald-700"
          >
            {isSignUp ? "I already have an account · Sign in" : "New here? Make an account"}
          </button>
        </form>

        <p className="mt-4 px-2 text-center text-xs text-slate-400">
          Your book is private. Only you can see your customers.
        </p>
      </div>
    );
  }

  if (!auth.ready) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        {auth.error ? (
          <>
            <p className="text-sm font-medium text-red-700">{auth.error}</p>
            <div className="flex w-full max-w-xs flex-col gap-2">
              <button type="button" onClick={retryLoad} className="btn-primary">
                Try again
              </button>
              <button type="button" onClick={() => void leave()} className="btn-secondary">
                Sign out
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
            <p className="text-sm text-slate-500">Opening your book…</p>
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-1.5 text-xs text-slate-500">
        <span className="truncate">Signed in · {auth.phone}</span>
        <button
          type="button"
          onClick={() => void leave()}
          className="rounded-lg px-2 py-1 font-semibold text-emerald-700 active:bg-emerald-50"
        >
          Sign out
        </button>
      </div>
      {children}
    </>
  );
}
