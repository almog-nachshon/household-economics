import { NextResponse } from "next/server";
import { COOKIE, verifySession } from "@/lib/session";

export async function middleware(req) {
  if (await verifySession(req.cookies.get(COOKIE)?.value)) return NextResponse.next();
  const login = new URL("/login", req.url);
  const { pathname, search } = req.nextUrl;
  if (pathname !== "/" && !pathname.startsWith("/api/")) {
    login.searchParams.set("next", pathname + search);
  }
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/((?!login|api/cron|_next|favicon.ico|icon).*)"] };
