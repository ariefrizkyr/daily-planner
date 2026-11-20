import { NextResponse } from "next/server";

// The updater endpoint baked into the Mac app. Pointing it here (not at GitHub) lets the
// release hosting move without breaking apps already installed.
export function GET() {
  return NextResponse.redirect("https://github.com/ariefrizkyr/dayditto-desktop/releases/latest/download/latest.json", 307);
}
