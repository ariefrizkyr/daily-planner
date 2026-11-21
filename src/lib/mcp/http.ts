import { createMcpHandler } from "@modelcontextprotocol/server";
import { pipeline } from "@supabase/middleware";
import { withCors } from "@supabase/middleware/cors";
import { fromSupabaseUrl, resourceMetadataResponse, withOAuthProtectedResource, withSupabase } from "@supabase/server";
import { isDemoMode } from "@/lib/env";
import type { McpContext } from "./context";
import { createPlannerServer } from "./server";

// The MCP endpoint (Streamable HTTP, stateless: a fresh server per request).
// Auth: Supabase Auth is the OAuth 2.1 authorization server. A request without
// a valid user token gets 401 + WWW-Authenticate pointing at the RFC 9728
// metadata; with one, every tool runs through a Supabase client scoped to that
// user (RLS). No secret / service-role key is configured here at all.

export const MCP_PATH = "/mcp";
const FALLBACK_CLIENT_NAME = "MCP client";

const supabaseUrl = () => process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publishableKey = () => process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

/** Origin the client used (behind a proxy: the forwarded host and scheme). */
function publicOrigin(req: Request): string {
  const url = new URL(req.url);
  const first = (value: string | null) => value?.split(",")[0]?.trim() || null;
  const host = first(req.headers.get("x-forwarded-host")) ?? req.headers.get("host") ?? url.host;
  const proto = first(req.headers.get("x-forwarded-proto")) ?? url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

/** The resource identifier: exactly the URL clients connect to, e.g. https://dayditto.prototypolab.com/mcp. */
const resourceUrl = (req: Request) => `${publicOrigin(req)}${MCP_PATH}`;

const notFound = () => new Response("Not found", { status: 404 });

/** RFC 9728 Protected Resource Metadata, for every path clients look it up on. */
export function protectedResourceMetadata(req: Request): Response {
  if (isDemoMode) return notFound();
  return resourceMetadataResponse(req, {
    resource: resourceUrl(req),
    authorizationServers: [fromSupabaseUrl(supabaseUrl())],
  });
}

/** CORS preflight of the metadata document (browser-based clients such as MCP Inspector). */
export function protectedResourceMetadataPreflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, mcp-protocol-version",
    },
  });
}

/**
 * The client's display name for the activity log: the `client_id` claim of its
 * OAuth token, looked up in the user's own grants. Falls back to "MCP client".
 */
async function clientDisplayName(token: string, clientId: unknown): Promise<string> {
  if (typeof clientId !== "string" || !clientId || !token) return FALLBACK_CLIENT_NAME;
  try {
    const res = await fetch(`${supabaseUrl()}/auth/v1/user/oauth/grants`, {
      headers: { apikey: publishableKey(), Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return FALLBACK_CLIENT_NAME;
    const grants = (await res.json()) as { client?: { id?: string; name?: string } }[];
    const name = Array.isArray(grants) ? grants.find((g) => g.client?.id === clientId)?.client?.name?.trim() : undefined;
    return name ? name.slice(0, 80) : FALLBACK_CLIENT_NAME;
  } catch {
    return FALLBACK_CLIENT_NAME;
  }
}

function createEndpoint() {
  const issuer = fromSupabaseUrl(supabaseUrl());
  return pipeline(
    [
      // Answers preflight and stamps CORS headers on every response, the gate's 401 included.
      withCors({
        origin: "*",
        methods: ["GET", "POST", "DELETE", "OPTIONS"],
        exposedHeaders: ["WWW-Authenticate", "Mcp-Session-Id", "Mcp-Protocol-Version"],
        maxAge: 86400,
      }),
      withOAuthProtectedResource({ resourceServer: resourceUrl, authorizationServer: issuer }),
      withSupabase({
        auth: "user",
        cors: "disabled",
        issuer,
        // Only the publishable key: ctx.supabaseAdmin can never be built here.
        env: { url: supabaseUrl(), publishableKeys: { default: publishableKey() }, secretKeys: {} },
      }),
    ],
    async (req, { supabase, jwtClaims }) => {
      const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
      let clientName: Promise<string> | undefined;
      const ctx: McpContext = {
        supabase,
        clientName: () => (clientName ??= clientDisplayName(token, jwtClaims?.client_id)),
      };
      const handler = createMcpHandler(() => createPlannerServer(ctx), {
        onerror: (error) => console.error("MCP request failed:", error.name, error.message),
      });
      return handler.fetch(req);
    },
  );
}

let endpoint: ReturnType<typeof createEndpoint> | undefined;

/** GET / POST / DELETE / OPTIONS on /mcp. */
export function handleMcp(req: Request): Promise<Response> {
  if (isDemoMode) return Promise.resolve(notFound());
  endpoint ??= createEndpoint();
  return endpoint(req);
}
