import { forwardRef, type ButtonHTMLAttributes } from "react";

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  active?: boolean;
  size?: "sm" | "md";
}

/** Square, labelled icon button with a 44px touch target on coarse pointers. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, active = false, size = "md", className = "", children, ...props },
  ref,
) {
  const dims = size === "sm" ? "h-8 w-8 pointer-coarse:h-11 pointer-coarse:w-11" : "h-10 w-10 pointer-coarse:h-11 pointer-coarse:w-11";
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex shrink-0 items-center justify-center rounded-xl text-ink-muted transition-colors duration-150 hover:bg-card-hover hover:text-ink disabled:opacity-40 ${
        active ? "bg-accent-soft text-ink" : ""
      } ${dims} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
});
