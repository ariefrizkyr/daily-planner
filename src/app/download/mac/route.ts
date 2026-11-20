import { cacheLife } from "next/cache";
import { connection, NextResponse } from "next/server";

const REPO = "ariefrizkyr/dayditto-desktop";
const RELEASES_PAGE = `https://github.com/${REPO}/releases`;

/** The latest release's DMG, cached for ~5 minutes. Throws (uncached) when there is none. */
async function latestDmgUrl(): Promise<string> {
  "use cache";
  cacheLife({ revalidate: 300, expire: 3600 });
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw new Error(`GitHub responded ${res.status}`);
  const release = (await res.json()) as { assets?: { name: string; browser_download_url: string }[] };
  const dmg = release.assets?.find((asset) => asset.name.endsWith(".dmg"));
  if (!dmg) throw new Error("The latest release has no DMG");
  return dmg.browser_download_url;
}

/** Redirects to the latest Mac DMG, or to the releases page if that can't be found. */
export async function GET() {
  // Request time only: a failed lookup must never be baked into the build.
  await connection();
  const url = await latestDmgUrl().catch(() => RELEASES_PAGE);
  return NextResponse.redirect(url, 302);
}
