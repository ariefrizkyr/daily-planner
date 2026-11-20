import type { MetadataRoute } from "next";

// Installable web app (Chrome/Edge "Install", Safari "Add to Dock"). No service worker: online only.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "DayDitto",
    short_name: "DayDitto",
    description: "A calm daily planner: brain dump your tasks, then plan them into your days.",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f3ee",
    theme_color: "#6e8c70",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
