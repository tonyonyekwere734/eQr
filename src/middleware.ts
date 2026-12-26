import { NextResponse, type NextRequest } from "next/server";

// Cheap first gate only: no cookie, no dashboard. The real check (is the session valid,
// not revoked, which organization) happens on the server in requireAuth/requireContext.
export function middleware(req: NextRequest) {
  if (!req.cookies.get("session")?.value) return NextResponse.redirect(new URL("/login", req.url));
  return NextResponse.next();
}

export const config = { matcher: ["/dashboard/:path*"] };
