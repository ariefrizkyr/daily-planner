import type { Metadata } from "next";
import Link from "next/link";
import { LogoMark } from "@/components/logo";
import { MacAppLink } from "@/components/mac-app-link";
import { isDemoMode } from "@/lib/env";
import { GoogleSignInButton } from "./google-sign-in-button";

export const metadata: Metadata = {
  title: "Sign in",
};

export default function LoginPage() {
  return (
    <main className="flex h-dvh items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-sm rounded-3xl border border-line bg-card p-8 shadow-soft">
        <LogoMark size={44} />
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">DayDitto</h1>
        <p className="mt-2 text-[15px] text-ink-muted">
          Empty your head into a list, then give each task a day. Calm, simple, yours.
        </p>
        <div className="mt-8">
          {isDemoMode ? (
            <Link
              href="/"
              className="flex h-12 items-center justify-center rounded-2xl bg-accent text-[15px] font-medium text-accent-ink"
            >
              Open the demo planner
            </Link>
          ) : (
            <GoogleSignInButton />
          )}
        </div>
        <MacAppLink className="mt-6 block text-center" />
      </div>
    </main>
  );
}
