// Bridge to the DayDitto Mac app (a Tauri shell around this site). The app adds
// `DayDitto-Desktop/<version>` to the user agent and injects `window.__TAURI__`;
// it only lets this origin call the three commands below and listen to events.
// Every helper is a no-op in a normal browser.

interface TauriGlobal {
  core: { invoke(command: string, args?: Record<string, unknown>): Promise<unknown> };
  event: { listen(event: string, handler: (event: { payload: unknown }) => void): Promise<() => void> };
}

declare global {
  interface Window {
    __TAURI__?: TauriGlobal;
  }
}

/** Actions sent by the app's native menu (Go menu). */
export type MenuAction = "today" | "week" | "focus" | "quick-dump" | "settings";

const MENU_ACTIONS: readonly string[] = ["today", "week", "focus", "quick-dump", "settings"] satisfies MenuAction[];

export function isDesktop(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("DayDitto-Desktop");
}

function tauri(): TauriGlobal | null {
  return isDesktop() ? (window.__TAURI__ ?? null) : null;
}

/** Resolves to whether the command ran; never rejects. */
async function invoke(command: string, args?: Record<string, unknown>): Promise<boolean> {
  const api = tauri();
  if (!api) return false;
  try {
    await api.core.invoke(command, args);
    return true;
  } catch {
    return false;
  }
}

/** Dock badge: the number of open items today; 0 clears it. */
export function setBadge(count: number): Promise<boolean> {
  return invoke("set_badge", { count: Math.max(0, Math.floor(count)) });
}

/** Hides the quick capture window. */
export function hideQuick(): Promise<boolean> {
  return invoke("hide_quick");
}

/** Opens an https URL in the system browser. */
export function openExternal(url: string): Promise<boolean> {
  try {
    if (new URL(url).protocol !== "https:") return Promise.resolve(false);
  } catch {
    return Promise.resolve(false);
  }
  return invoke("open_external", { url });
}

/** Subscribes to native menu actions; returns the unsubscribe function. */
export function onMenu(handler: (action: MenuAction) => void): () => void {
  const api = tauri();
  if (!api) return () => {};
  let unlisten: (() => void) | null = null;
  let disposed = false;
  api.event
    .listen("menu", ({ payload }) => {
      if (typeof payload === "string" && MENU_ACTIONS.includes(payload)) handler(payload as MenuAction);
    })
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch(() => undefined);
  return () => {
    disposed = true;
    unlisten?.();
  };
}
