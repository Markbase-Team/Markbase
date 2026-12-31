import { NextResponse, type NextRequest } from "next/server";
import { MINE_COOKIE } from "@/lib/boss-tracking";

const YEAR = 365 * 24 * 60 * 60;

// Open /boss/mine once in each browser you test with, and its runs are no
// longer counted. /boss/mine?off=1 counts them again. The server sets the
// cookie: Safari forgets one a page sets after a week.
export function GET(req: NextRequest) {
  const off = req.nextUrl.searchParams.has("off");
  const res = new NextResponse(null, { status: 307, headers: { Location: "/boss", "Cache-Control": "no-store" } });
  res.cookies.set(MINE_COOKIE, "1", { path: "/boss", maxAge: off ? 0 : YEAR, httpOnly: true, sameSite: "lax", secure: req.nextUrl.protocol === "https:" });
  return res;
}
