import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runStreakReminders } from "@/core/notifications/streak-reminder-service";

export const maxDuration = 60;

function isAuthorized(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  const received = request.headers.get("authorization");
  if (!expected || expected.length < 32 || !received) return false;
  const expectedValue = Buffer.from(`Bearer ${expected}`);
  const receivedValue = Buffer.from(received);
  return expectedValue.length === receivedValue.length && timingSafeEqual(expectedValue, receivedValue);
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  try {
    return NextResponse.json(await runStreakReminders(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Falha no lembrete de sequência", error);
    return NextResponse.json({ error: "Não foi possível processar os lembretes." }, { status: 500 });
  }
}
