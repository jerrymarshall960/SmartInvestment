import type { Metadata, Viewport } from "next";
import "./globals.css";
import AuthGate from "@/components/AuthGate";
import BottomNav from "@/components/BottomNav";

export const metadata: Metadata = {
  title: "CreditBook",
  description: "A digital deni book for small shops in Kenya.",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#047857",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-slate-100 text-slate-900">
        <div className="mx-auto flex min-h-dvh max-w-md flex-col bg-slate-50">
          <AuthGate>
            <main className="flex-1 px-4 pb-28 pt-4">{children}</main>
            <BottomNav />
          </AuthGate>
        </div>
      </body>
    </html>
  );
}
