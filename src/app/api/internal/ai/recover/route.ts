import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { recoverPendingAI } from "@/core/ai/instrumentation";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  const received = request.headers.get("authorization") || "";
  const token = `Bearer ${expected}`;
  const headers = { "Cache-Control": "private, no-store" };
  if (!expected || expected.length < 32 || Buffer.byteLength(received) !== Buffer.byteLength(token) || !timingSafeEqual(Buffer.from(received), Buffer.from(token))) {
    return NextResponse.json({ error: "Acesso não autorizado." }, { status: 401, headers });
  }
  try { return NextResponse.json(await recoverPendingAI(), { headers }); }
  catch { return NextResponse.json({ error: "Recuperação temporariamente indisponível." }, { status: 503, headers }); }
}
