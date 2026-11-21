import Link from "next/link";
import { redirect } from "next/navigation";
import { LogoMark } from "@/components/logo";
import { isDemoMode } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { consentCard } from "./card";
import { ConsentCard } from "./consent-card";

function ConsentProblem({ title, body }: { title: string; body: string }) {
  return (
    <div role="alert" className={consentCard}>
      <LogoMark size={44} />
      <h1 className="mt-5 text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-[15px] text-ink-muted">{body}</p>
      <Link
        href="/"
        className="mt-6 inline-flex h-11 items-center justify-center rounded-2xl border border-line bg-bg px-5 text-[15px] font-medium text-ink hover:bg-card-hover"
      >
        Open DayDitto
      </Link>
    </div>
  );
}

export type ConsentSearchParams = Record<string, string | string[] | undefined>;

/** Reads the session and the authorization request (request-time); signed out goes to /login and back. */
export async function ConsentGate({ searchParams }: { searchParams: Promise<ConsentSearchParams> }) {
  if (isDemoMode) {
    return <ConsentProblem title="Not available in demo mode" body="Connecting AI apps needs a real DayDitto account." />;
  }

  const raw = (await searchParams).authorization_id;
  const authorizationId = typeof raw === "string" ? raw.trim() : "";
  if (!authorizationId) {
    return <ConsentProblem title="This link is incomplete" body="Start connecting DayDitto again from your AI app." />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/oauth/consent?authorization_id=${encodeURIComponent(authorizationId)}`)}`);
  }

  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
  if (error || !data) {
    return (
      <ConsentProblem
        title="This request has expired"
        body="It may have timed out or already been answered. Start connecting DayDitto again from your AI app."
      />
    );
  }
  // Already approved before: Supabase hands back the redirect straight away.
  if (!("authorization_id" in data)) redirect(data.redirect_url);

  return (
    <ConsentCard
      authorizationId={data.authorization_id}
      clientName={data.client.name?.trim() || "An app"}
      clientUri={data.client.uri || null}
      redirectUri={data.redirect_uri}
      email={data.user.email || user.email || null}
    />
  );
}
