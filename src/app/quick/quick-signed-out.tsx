"use client";

import Link from "next/link";
import { useEffect } from "react";
import { LogoMark } from "@/components/logo";
import { useIsDesktop } from "@/hooks/use-is-desktop";
import { hideQuick, isDesktop } from "@/lib/desktop";
import { quickCard } from "./card";

const action = "shrink-0 rounded-xl border border-line px-3 py-2 text-sm text-ink hover:bg-card-hover";

export function QuickSignedOut() {
  const desktop = useIsDesktop();

  // The Mac app keeps this window alive while hidden: check the session again each time it's shown.
  useEffect(() => {
    if (!isDesktop()) return;
    const recheck = () => window.location.reload();
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, []);

  return (
    <div className={`${quickCard} flex items-center gap-3`}>
      <LogoMark size={32} />
      <p className="min-w-0 flex-1 text-[15px]">Open DayDitto to sign in</p>
      {desktop ? (
        <button type="button" onClick={() => void hideQuick()} className={action}>
          OK
        </button>
      ) : (
        desktop === false && (
          <Link href="/login" className={action}>
            Sign in
          </Link>
        )
      )}
    </div>
  );
}
