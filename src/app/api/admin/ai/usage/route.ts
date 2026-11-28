import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission, AdminAccessError } from "@/core/admin/admin-service";
import { usageDashboard } from "@/core/ai/analytics-service";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    await requirePermission("ai.usage.read");
    await requirePermission("finance.read");
    return NextResponse.json(await usageDashboard(Object.fromEntries(request.nextUrl.searchParams.entries())), { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof AdminAccessError ? "Acesso não autorizado." : error instanceof z.ZodError ? "Filtros inválidos. Selecione até 366 dias, sem datas futuras." : error instanceof Error && error.message === "REPORT_CAPACITY" ? "O volume excedeu 10.000 registros. Reduza o período; nenhum total parcial foi apresentado." : "Não foi possível atualizar o painel. Verifique a configuração e tente novamente." }, { status: error instanceof AdminAccessError ? 403 : error instanceof z.ZodError ? 400 : 503, headers });
  }
}
