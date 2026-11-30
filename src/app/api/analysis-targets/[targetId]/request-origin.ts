import type { NextRequest } from "next/server";

/**
 * True unless a browser sent the request from another site. Used by state-changing routes that take
 * no JSON body (DELETE), where the JSON content-type requirement does not apply.
 */
export function browserOriginAllowed(request: NextRequest) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true; // Non-browser clients still need a verified session and ownership.
  try {
    const url = new URL(origin);
    // Next may normalize the internal URL to localhost. Like Server Actions, compare
    // Origin to the browser-facing Host (or the deployment proxy's forwarded Host).
    const host =
      request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ??
      request.headers.get("host") ??
      request.nextUrl.host;
    return (url.protocol === "http:" || url.protocol === "https:") && url.host === host;
  } catch {
    return false;
  }
}
