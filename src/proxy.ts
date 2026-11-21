import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/next-path";

// /quick checks the session itself and shows a message instead of redirecting.
const PUBLIC_PREFIXES = ["/api", "/auth", "/login", "/quick", "/download", "/desktop", "/manifest.webmanifest"];
// The MCP endpoint and its OAuth metadata use bearer tokens, not the session cookie: no refresh, no redirect.
const TOKEN_PREFIXES = ["/mcp", "/.well-known"];

const matches = (pathname: string, prefixes: string[]) =>
  prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

// Next.js 16 renamed `middleware.ts` to `proxy.ts`. Refreshes the Supabase
// session cookie on every request and sends signed-out visitors to /login
// (with ?next= so they come back, e.g. to the MCP consent screen).
export async function proxy(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === "1") return NextResponse.next();
  if (matches(request.nextUrl.pathname, TOKEN_PREFIXES)) return NextResponse.next();

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );

  // Refresh the session if expired; required for Server Components.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search, searchParams } = request.nextUrl;
  const isPublic = matches(pathname, PUBLIC_PREFIXES);
  const target =
    !user && !isPublic
      ? pathname === "/" && !search
        ? "/login"
        : `/login?next=${encodeURIComponent(pathname + search)}`
      : user && pathname === "/login"
        ? (safeNextPath(searchParams.get("next")) ?? "/")
        : null;
  if (!target) return response;

  // Redirect, keeping any refreshed auth cookies.
  const redirect = NextResponse.redirect(new URL(target, request.url));
  response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  return redirect;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
