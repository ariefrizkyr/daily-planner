import { protectedResourceMetadata, protectedResourceMetadataPreflight } from "@/lib/mcp/http";

// Where the endpoint's 401 (WWW-Authenticate: Bearer resource_metadata=…) points.
export function GET(request: Request) {
  return protectedResourceMetadata(request);
}

export function OPTIONS() {
  return protectedResourceMetadataPreflight();
}
