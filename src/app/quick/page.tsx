import type { Metadata } from "next";
import { Suspense } from "react";
import { quickCard } from "./card";
import { QuickGate } from "./quick-gate";

export const metadata: Metadata = {
  title: "Quick capture",
};

// Target of the Mac app's global capture shortcut; also works in a browser tab.
// `.quick-root` makes the page background transparent (globals.css).
export default function QuickPage() {
  return (
    <main className="quick-root flex h-dvh items-center justify-center p-4">
      <Suspense fallback={<div aria-busy="true" aria-label="Loading" className={`${quickCard} h-[116px]`} />}>
        <QuickGate />
      </Suspense>
    </main>
  );
}
