"use client";

import { Ban, Check } from "lucide-react";
import { useState } from "react";
import { LogoMark } from "@/components/logo";
import { createClient } from "@/lib/supabase/client";
import { consentCard } from "./card";

interface ConsentCardProps {
  authorizationId: string;
  clientName: string;
  clientUri: string | null;
  redirectUri: string;
  email: string | null;
}

const ABILITIES = [
  { icon: Check, text: "Read your lists, tasks, subtasks, notes and history" },
  { icon: Check, text: "Create and change tasks and subtasks on your behalf" },
  { icon: Ban, text: "Never delete anything" },
];

/** Host of a URL for display, or null when it doesn't parse (custom schemes show their scheme). */
function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.host || `${parsed.protocol}//`;
  } catch {
    return null;
  }
}

/** Approve / Deny for one authorization request; both send the browser back to the app. */
export function ConsentCard({ authorizationId, clientName, clientUri, redirectUri, email }: ConsentCardProps) {
  const [pending, setPending] = useState<"approve" | "deny" | null>(null);
  const [sent, setSent] = useState<"approve" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const site = hostOf(clientUri);
  const returnsTo = hostOf(redirectUri);

  const decide = async (decision: "approve" | "deny") => {
    setPending(decision);
    setError(null);
    const { oauth } = createClient().auth;
    const { data, error: authError } =
      decision === "approve"
        ? await oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
        : await oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
    if (authError || !data?.redirect_url) {
      setPending(null);
      setError("Couldn't send your answer. The request may have expired: start again from your AI app.");
      return;
    }
    setSent(decision);
    window.location.assign(data.redirect_url);
  };

  if (sent) {
    return (
      <div role="status" className={consentCard}>
        <LogoMark size={44} />
        <h1 className="mt-5 text-xl font-semibold">{sent === "approve" ? "Connected" : "Access denied"}</h1>
        <p className="mt-2 text-[15px] text-ink-muted">
          {sent === "approve"
            ? `Going back to ${clientName}… You can close this tab once it has opened.`
            : `${clientName} won't get access. You can close this tab.`}
        </p>
      </div>
    );
  }

  return (
    <div className={consentCard}>
      <LogoMark size={44} />
      <h1 className="mt-5 text-xl font-semibold tracking-tight">{clientName} wants to access your DayDitto</h1>
      <p className="mt-2 text-sm text-ink-muted">
        {email ? `Signed in as ${email}` : "Signed in to DayDitto"}
        {site ? ` · ${site}` : ""}
      </p>

      <p className="mt-6 text-[15px]">It will be able to:</p>
      <ul className="mt-2 flex flex-col gap-2">
        {ABILITIES.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-2.5 text-[15px]">
            <Icon size={16} aria-hidden className="mt-1 shrink-0 text-done-ink" />
            {text}
          </li>
        ))}
      </ul>

      <p className="mt-6 rounded-2xl bg-panel px-4 py-3 text-sm text-ink-muted">
        Your task content is shared with that app’s AI provider under your account there. Your AI app asks before it
        changes anything, and you can disconnect it any time in Settings → MCP.
      </p>

      {error && (
        <p role="alert" className="mt-4 text-sm text-warn-ink">
          {error}
        </p>
      )}

      <div className="mt-6 flex gap-2">
        <button
          type="button"
          onClick={() => void decide("deny")}
          disabled={pending !== null}
          className="flex h-11 flex-1 items-center justify-center rounded-2xl border border-line bg-bg text-[15px] font-medium text-ink transition-colors duration-150 hover:bg-card-hover disabled:opacity-60"
        >
          {pending === "deny" ? "Denying…" : "Deny"}
        </button>
        <button
          type="button"
          onClick={() => void decide("approve")}
          disabled={pending !== null}
          className="flex h-11 flex-1 items-center justify-center rounded-2xl bg-accent text-[15px] font-medium text-accent-ink transition-opacity duration-150 disabled:opacity-60"
        >
          {pending === "approve" ? "Approving…" : "Approve"}
        </button>
      </div>
      {returnsTo && <p className="mt-3 text-center text-xs text-ink-faint">You’ll return to {returnsTo}</p>}
    </div>
  );
}
