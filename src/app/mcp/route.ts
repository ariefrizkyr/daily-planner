import { handleMcp } from "@/lib/mcp/http";

// The MCP endpoint users paste into their AI app: https://<host>/mcp (see README → MCP).
export function GET(request: Request) {
  return handleMcp(request);
}

export function POST(request: Request) {
  return handleMcp(request);
}

export function DELETE(request: Request) {
  return handleMcp(request);
}

export function OPTIONS(request: Request) {
  return handleMcp(request);
}
