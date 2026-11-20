"use client";

import Link from "next/link";
import { useIsDesktop } from "@/hooks/use-is-desktop";

/** "Get the Mac app", hidden inside the Mac app itself (and until that's known). */
export function MacAppLink({ className = "" }: { className?: string }) {
  if (useIsDesktop() !== false) return null;
  return (
    <Link href="/download" className={`text-sm text-ink-muted underline-offset-2 hover:text-ink hover:underline ${className}`}>
      Get the Mac app
    </Link>
  );
}
