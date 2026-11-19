// Row styles shared by the popover menus (task ⋯, subtask ⋯, promote).

const menuItemBase =
  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[15px] transition-colors duration-150 pointer-coarse:min-h-11";
export const menuItem = `${menuItemBase} text-ink hover:bg-card-hover`;
export const menuItemMuted = `${menuItemBase} text-ink-muted hover:bg-card-hover`;
export const menuHeading = "px-3 pb-1 pt-1.5 text-xs font-medium uppercase tracking-wide text-ink-faint";
export const menuDivider = "my-1 h-px bg-line";

/** The two-step delete row: "Delete" → "Tap again to delete". */
export const menuDangerItem = (armed: boolean) =>
  `${menuItemBase} text-danger-ink hover:bg-danger-soft ${armed ? "bg-danger-soft font-medium" : ""}`;
