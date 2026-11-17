// Inlined at build time: without NEXT_PUBLIC_DEMO_MODE=1 every demo branch is
// dead code and the in-memory store is never bundled.
export const isDemoMode = process.env.NEXT_PUBLIC_DEMO_MODE === "1";
