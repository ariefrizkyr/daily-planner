import { StoreError } from "../errors";
import { createClient } from "../supabase/client";
import { must, type Row } from "./rows";

// Settings → MCP: connected apps (Supabase Auth OAuth grants), the MCP activity
// log with its Undo, and summary formats. Supabase only: demo mode has no MCP.

export interface ConnectedApp {
  clientId: string;
  name: string;
  grantedAt: string;
}

export interface McpActivity {
  id: string;
  createdAt: string;
  clientName: string;
  tool: string;
  summary: string;
  /** Has an undo snapshot. */
  reversible: boolean;
  undoneAt: string | null;
}

export interface SummaryTemplate {
  id: string;
  name: string;
  instructions: string;
}

export type UndoOutcome =
  | { ok: true; summary: string }
  | { ok: false; reason: "changed" | "gone" | "already_undone" | "not_reversible" };

/** Same limits as the summary_templates checks in 0008_mcp.sql. */
export const TEMPLATE_NAME_MAX = 80;
export const TEMPLATE_INSTRUCTIONS_MAX = 4000;

const TEMPLATE_COLUMNS = "id, name, instructions";

function toTemplate(row: Row): SummaryTemplate {
  return { id: row.id as string, name: row.name as string, instructions: row.instructions as string };
}

export function createMcpApi() {
  const sb = createClient();

  return {
    async listConnectedApps(): Promise<ConnectedApp[]> {
      const { data, error } = await sb.auth.oauth.listGrants();
      if (error) throw new StoreError(error.message, error.code);
      return (data ?? []).map((grant) => ({
        clientId: grant.client.id,
        name: grant.client.name?.trim() || "Unnamed app",
        grantedAt: grant.granted_at,
      }));
    },
    async revokeApp(clientId: string): Promise<void> {
      const { error } = await sb.auth.oauth.revokeGrant({ clientId });
      if (error) throw new StoreError(error.message, error.code);
    },

    async listActivity(limit = 50): Promise<McpActivity[]> {
      // Only whether a snapshot exists, not the snapshot itself.
      const rows = must(
        await sb
          .from("mcp_activity")
          .select("id, created_at, client_name, tool, summary, undone_at, undo_kind:undo->changes->0->>kind")
          .order("created_at", { ascending: false })
          .limit(limit),
      ) as Row[];
      return rows.map((r) => ({
        id: r.id as string,
        createdAt: r.created_at as string,
        clientName: (r.client_name as string | null) ?? "MCP client",
        tool: r.tool as string,
        summary: r.summary as string,
        reversible: Boolean(r.undo_kind),
        undoneAt: (r.undone_at as string | null) ?? null,
      }));
    },
    async undo(activityId: string): Promise<UndoOutcome> {
      return must(await sb.rpc("mcp_undo", { p_activity: activityId })) as UndoOutcome;
    },

    async listTemplates(): Promise<SummaryTemplate[]> {
      return (must(await sb.from("summary_templates").select(TEMPLATE_COLUMNS).order("name")) as Row[]).map(toTemplate);
    },
    async createTemplate(input: Omit<SummaryTemplate, "id">): Promise<SummaryTemplate> {
      return toTemplate(must(await sb.from("summary_templates").insert(input).select(TEMPLATE_COLUMNS).single()));
    },
    async updateTemplate(id: string, input: Omit<SummaryTemplate, "id">): Promise<SummaryTemplate> {
      return toTemplate(must(await sb.from("summary_templates").update(input).eq("id", id).select(TEMPLATE_COLUMNS).single()));
    },
    async deleteTemplate(id: string): Promise<void> {
      must(await sb.from("summary_templates").delete().eq("id", id));
    },
  };
}

export type McpApi = ReturnType<typeof createMcpApi>;
