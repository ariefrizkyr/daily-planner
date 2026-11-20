import type { Metadata } from "next";
import Link from "next/link";
import { LogoMark } from "@/components/logo";

export const metadata: Metadata = {
  title: "DayDitto for Mac",
};

export default function DownloadPage() {
  return (
    <main className="flex h-dvh items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-sm rounded-3xl border border-line bg-card p-8 shadow-soft">
        <LogoMark size={44} />
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">DayDitto for Mac</h1>
        <p className="mt-2 text-[15px] text-ink-muted">
          Your planner in its own window, with today’s count on the Dock and a quick capture shortcut (⌃⌥D) from
          anywhere.
        </p>
        {/* A route handler, not a page: a plain link, no prefetch. */}
        <a
          href="/download/mac"
          className="mt-8 flex h-12 items-center justify-center rounded-2xl bg-accent text-[15px] font-medium text-accent-ink"
        >
          Download for macOS
        </a>
        <p className="mt-3 text-center text-xs text-ink-faint">Requires macOS 11 or later. Signed and notarized.</p>
        <Link href="/" className="mt-6 block text-center text-sm text-ink-muted underline-offset-2 hover:text-ink hover:underline">
          Use it in your browser instead
        </Link>
      </div>
    </main>
  );
}
