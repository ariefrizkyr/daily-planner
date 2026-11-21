import { protectedResourceMetadata, protectedResourceMetadataPreflight } from "@/lib/mcp/http";

// Root well-known fallback some MCP clients try; this origin has a single protected resource (/mcp).
export function GET(request: Request) {
  return protectedResourceMetadata(request);
}

export function OPTIONS() {
  return protectedResourceMetadataPreflight();
}
