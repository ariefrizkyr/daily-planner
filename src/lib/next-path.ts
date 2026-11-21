// Where to go after signing in (e.g. back to /oauth/consent?authorization_id=…).
// The login page receives it as `?next=`; the Google button keeps it in a
// short-lived cookie, because the Mac app's sign-in comes back through
// dayditto://auth/callback?code=… and the app only forwards the code.

export const NEXT_COOKIE = "dayditto-next";
export const NEXT_COOKIE_MAX_AGE = 600;

/** A same-origin path, or null (never a protocol-relative or absolute URL). */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  return value;
}
