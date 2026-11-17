import { redirect } from "next/navigation";
import { PlannerApp } from "@/components/planner/planner-app";
import { isDemoMode } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import type { PlannerUser } from "@/lib/types";

const DEMO_USER: PlannerUser = {
  id: "demo-user",
  email: "demo@example.com",
  name: "Demo User",
  avatarUrl: null,
};

/** Reads the session (request-time) and hands a narrow user to the client board. */
export async function PlannerGate() {
  if (isDemoMode) return <PlannerApp user={DEMO_USER} />;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const meta = user.user_metadata as Record<string, string | undefined>;
  return (
    <PlannerApp
      user={{
        id: user.id,
        email: user.email ?? null,
        name: meta.full_name ?? meta.name ?? user.email ?? "You",
        avatarUrl: meta.avatar_url ?? meta.picture ?? null,
      }}
    />
  );
}
