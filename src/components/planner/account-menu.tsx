"use client";

import { Download, LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { ThemeChoice } from "@/components/theme-choice";
import { Popover } from "@/components/ui/popover";
import { usePlanner } from "@/hooks/planner/provider";
import { useIsDesktop } from "@/hooks/use-is-desktop";
import { setBadge } from "@/lib/desktop";
import { isDemoMode } from "@/lib/env";
import type { PlannerUser } from "@/lib/types";
import { useView } from "./view-context";

export function AccountMenu({ user }: { user: PlannerUser }) {
  const { signOut, notify } = usePlanner();
  const { setSettingsOpen } = useView();
  const anchorRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const desktop = useIsDesktop();
  const initial = (user.name || user.email || "?").trim().charAt(0).toUpperCase();

  const onSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      // The page is replaced below, so the badge component never gets to unmount.
      await setBadge(0);
      window.location.assign(isDemoMode ? "/" : "/login");
    } catch {
      setSigningOut(false);
      notify("Couldn't sign out. Try again.");
    }
  };

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-label="Account menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-accent-soft text-sm font-semibold text-ink pointer-coarse:h-11 pointer-coarse:w-11"
      >
        {user.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- remote Google avatar, tiny and uncached
          <img src={user.avatarUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
        ) : (
          initial
        )}
      </button>
      <Popover anchorRef={anchorRef} open={open} onClose={() => setOpen(false)} label="Account" align="end" className="w-72">
        <div className="flex flex-col gap-3 p-1">
          <div className="px-2 pt-1">
            <p className="truncate font-medium">{user.name}</p>
            {user.email && <p className="truncate text-sm text-ink-muted">{user.email}</p>}
            {isDemoMode && <p className="mt-1 text-xs text-ink-faint">Demo mode: data stays in this browser.</p>}
          </div>
          <ThemeChoice />
          <div className="flex flex-col border-t border-line pt-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setSettingsOpen(true);
              }}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[15px] hover:bg-card-hover pointer-coarse:min-h-11"
            >
              <Settings size={16} className="text-ink-muted" aria-hidden /> Settings
            </button>
            {desktop === false && (
              <Link
                href="/download"
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[15px] hover:bg-card-hover pointer-coarse:min-h-11"
              >
                <Download size={16} className="text-ink-muted" aria-hidden /> Get the Mac app
              </Link>
            )}
            <button
              type="button"
              disabled={signingOut}
              onClick={onSignOut}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[15px] hover:bg-card-hover disabled:opacity-50 pointer-coarse:min-h-11"
            >
              <LogOut size={16} className="text-ink-muted" aria-hidden />
              {isDemoMode ? "Reset demo data" : signingOut ? "Signing out…" : "Sign out"}
            </button>
          </div>
        </div>
      </Popover>
    </>
  );
}
