"use client";

import { useState } from "react";
import { useIsDesktop } from "@/hooks/use-is-desktop";
import { openExternal } from "@/lib/desktop";
import { NEXT_COOKIE, NEXT_COOKIE_MAX_AGE, safeNextPath } from "@/lib/next-path";
import { createClient } from "@/lib/supabase/client";

// Google blocks sign-in inside embedded webviews, so the Mac app signs in through the system
// browser: Supabase sends the browser back to dayditto://auth/callback?code=…, and the app opens
// /auth/callback?code=… in this webview, where the PKCE verifier cookie was set.
const DESKTOP_REDIRECT = "dayditto://auth/callback";

/** `?next=` of this page, kept for /auth/callback in a cookie next to the PKCE verifier (cleared when absent). */
function rememberNextPath() {
  const next = safeNextPath(new URLSearchParams(window.location.search).get("next"));
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = next
    ? `${NEXT_COOKIE}=${encodeURIComponent(next)}; Path=/; Max-Age=${NEXT_COOKIE_MAX_AGE}; SameSite=Lax${secure}`
    : `${NEXT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

export function GoogleSignInButton() {
  const desktop = useIsDesktop();
  const [pending, setPending] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signIn = async () => {
    setPending(true);
    setError(null);
    rememberNextPath();
    const { data, error: authError } = await createClient().auth.signInWithOAuth({
      provider: "google",
      options: desktop
        ? { redirectTo: DESKTOP_REDIRECT, skipBrowserRedirect: true }
        : { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (authError) setError(authError.message);
    // In the browser, success means it is already navigating to Google.
    else if (!desktop) return;
    else if (data.url && (await openExternal(data.url))) setWaiting(true);
    else setError("Couldn't open your browser. Try again.");
    setPending(false);
  };

  if (waiting) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <p className="text-[15px] font-medium">Finish signing in in your browser…</p>
        <p className="text-sm text-ink-muted">DayDitto opens again by itself once you’re signed in.</p>
        <div className="mt-1 flex gap-2">
          <button
            type="button"
            onClick={() => setWaiting(false)}
            className="flex h-11 flex-1 items-center justify-center rounded-2xl text-[15px] text-ink-muted transition-colors duration-150 hover:bg-card-hover hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={signIn}
            disabled={pending}
            className="flex h-11 flex-1 items-center justify-center rounded-2xl border border-line bg-bg text-[15px] font-medium text-ink transition-colors duration-150 hover:bg-card-hover disabled:opacity-60"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        onClick={signIn}
        disabled={pending || desktop === null}
        className="flex h-12 items-center justify-center gap-3 rounded-2xl border border-line bg-bg text-[15px] font-medium text-ink transition-colors duration-150 hover:bg-card-hover disabled:opacity-60"
      >
        <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
          <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z" />
          <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z" />
          <path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z" />
          <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.8l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
        </svg>
        {pending ? (desktop ? "Opening your browser…" : "Redirecting…") : "Continue with Google"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-warn-ink">
          {error}
        </p>
      )}
    </div>
  );
}
