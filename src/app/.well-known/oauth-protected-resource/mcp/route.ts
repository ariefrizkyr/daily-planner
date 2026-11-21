import { protectedResourceMetadata, protectedResourceMetadataPreflight } from "@/lib/mcp/http";

// RFC 9728 well-known location for the resource /mcp (clients that probe instead of reading the 401 header).
export function GET(request: Request) {
  return protectedResourceMetadata(request);
}

export function OPTIONS() {
  return protectedResourceMetadataPreflight();
}
