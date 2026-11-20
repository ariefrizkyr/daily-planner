import type { SVGProps } from "react";

/** The DayDitto mark: three dots drifting up and growing, on a soft rounded square. Colours follow the theme. */
export function LogoMark({ size = 28, ...props }: { size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden focusable="false" {...props}>
      <rect x="2" y="2" width="60" height="60" rx="17" className="fill-accent" />
      <circle cx="18" cy="43" r="5.5" className="fill-accent-ink" fillOpacity=".55" />
      <circle cx="31" cy="33" r="6.5" className="fill-accent-ink" fillOpacity=".78" />
      <circle cx="45" cy="21" r="7.5" className="fill-accent-ink" />
    </svg>
  );
}

/** Mark plus lowercase wordmark. The wordmark hides below the md breakpoint. */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <LogoMark size={28} />
      <span className="text-[17px] font-semibold tracking-tight text-ink max-md:hidden">DayDitto</span>
    </span>
  );
}
