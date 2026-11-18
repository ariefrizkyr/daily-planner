// Small DOM helpers shared by the client components.

/** Rewrites the query string in place: no navigation, no new history entry. */
export function replaceQuery(update: (params: URLSearchParams) => void) {
  const params = new URLSearchParams(window.location.search);
  update(params);
  const search = params.toString();
  const url = `${window.location.pathname}${search ? `?${search}` : ""}`;
  if (url !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", url);
}

/** The user is typing in a field, so single-key shortcuts must not fire. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)));
}

/** A modal, sheet or popover (all `role="dialog"`) is open. */
export function hasOpenDialog(): boolean {
  return document.querySelector('[role="dialog"]') !== null;
}
