import { NextResponse } from "next/server";
import { destroySession } from "@/lib/session";

export async function POST() {
  await destroySession(); // revokes the session in the database, not just the cookie
  return NextResponse.json({ ok: true });
}
