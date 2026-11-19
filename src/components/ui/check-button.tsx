import { Check } from "lucide-react";

interface CheckButtonProps {
  checked: boolean;
  onToggle: () => void;
  label: string;
  size?: "sm" | "md";
  /**
   * Why it can't be checked right now (e.g. "Finish the subtasks first"): shown
   * as its tooltip and announced as disabled. It stays focusable and a press
   * still calls `onToggle`, which explains.
   */
  blocked?: string;
}

/** Round, soft-green checkbox used for tasks and subtasks. */
export function CheckButton({ checked, onToggle, label, size = "md", blocked }: CheckButtonProps) {
  const box = size === "sm" ? "h-[18px] w-[18px]" : "h-5 w-5";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      aria-disabled={blocked ? true : undefined}
      title={blocked}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      className={`-m-2 inline-flex shrink-0 items-center justify-center rounded-full p-2 pointer-coarse:-m-3 pointer-coarse:p-3 ${
        blocked ? "cursor-not-allowed" : ""
      }`}
    >
      <span
        className={`inline-flex ${box} items-center justify-center rounded-full border transition-colors duration-150 ${
          checked
            ? "border-done bg-done text-accent-ink"
            : blocked
              ? "border-dashed border-ink-faint/70 bg-transparent"
              : "border-ink-faint bg-transparent hover:border-done"
        }`}
      >
        {checked && <Check size={size === "sm" ? 12 : 13} strokeWidth={3} aria-hidden />}
      </span>
    </button>
  );
}
