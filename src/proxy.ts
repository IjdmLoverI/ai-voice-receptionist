import { NextResponse, type NextRequest } from "next/server";
import { adminAllowed } from "@/server/access";

export function proxy(request: NextRequest) {
  if (adminAllowed(request, request.nextUrl.pathname, process.env)) return NextResponse.next();
  return new NextResponse("Password required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="AI receptionist", charset="UTF-8"', "Cache-Control": "no-store" },
  });
}

export const config = { matcher: ["/((?!_next/static/).*)"] };
