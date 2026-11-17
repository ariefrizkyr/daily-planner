import Link from "next/link";

export default function AuthCodeError() {
  return (
    <main className="flex h-dvh items-center justify-center p-6">
      <div className="w-full max-w-sm rounded-3xl border border-line bg-card p-8 text-center shadow-soft">
        <h1 className="text-xl font-semibold">Sign-in didn’t complete</h1>
        <p className="mt-2 text-[15px] text-ink-muted">The sign-in link expired or was already used. Please try again.</p>
        <Link
          href="/login"
          className="mt-6 inline-flex h-11 items-center justify-center rounded-2xl bg-accent px-5 text-[15px] font-medium text-accent-ink"
        >
          Back to sign in
        </Link>
      </div>
    </main>
  );
}
