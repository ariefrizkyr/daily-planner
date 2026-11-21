import type { Metadata } from "next";
import { Suspense } from "react";
import { consentCard } from "./card";
import { ConsentGate, type ConsentSearchParams } from "./consent-gate";

export const metadata: Metadata = {
  title: "Connect an app",
};

// Supabase Auth's OAuth server sends people here (Authorization path /oauth/consent) when an MCP
// client asks for access. The request-time part (session, authorization details) streams in.
export default function ConsentPage({ searchParams }: { searchParams: Promise<ConsentSearchParams> }) {
  return (
    <main className="flex h-dvh items-center justify-center overflow-y-auto p-6">
      <Suspense fallback={<div aria-busy="true" aria-label="Loading" className={`${consentCard} h-[30rem]`} />}>
        <ConsentGate searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
