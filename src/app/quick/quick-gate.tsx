import { isDemoMode } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { QuickCapture } from "./quick-capture";
import { QuickSignedOut } from "./quick-signed-out";

/** Reads the session (request-time); signed out shows a message instead of redirecting. */
export async function QuickGate() {
  if (isDemoMode) return <QuickCapture />;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user ? <QuickCapture /> : <QuickSignedOut />;
}
