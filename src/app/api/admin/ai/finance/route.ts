import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission, AdminAccessError } from "@/core/admin/admin-service";
import { isAllowedRequestOrigin } from "@/shared/security/request-origin";
import { recordFinancialEntry, FinanceConflictError } from "@/core/finance/ledger-service";
import { reconcileOpenAI, resolveUnknownCost } from "@/core/finance/openai-reconciliation";
import { reconcileAsaasPayment } from "@/core/finance/asaas-reconciliation";
import { financialSummary } from "@/core/finance/summary-service";
export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const command = z.object({ action: z.enum(["record", "reconcile", "resolve", "import_payment"]), payload: z.unknown() }).strict();
const failure = (error: unknown) => NextResponse.json({ error: error instanceof z.ZodError ? "Dados financeiros inválidos." : error instanceof AdminAccessError ? "Acesso não autorizado." : error instanceof FinanceConflictError ? "Lançamento conflitante ou já processado; verifique o identificador e o estado atual." : "Operação financeira não concluída. Verifique os dados e a configuração no servidor." }, { status: error instanceof z.ZodError ? 400 : error instanceof AdminAccessError ? 403 : error instanceof FinanceConflictError ? 409 : 503, headers });
export async function GET(request: NextRequest) {
  try {
    await requirePermission("finance.read");
    return NextResponse.json(await financialSummary(Object.fromEntries(request.nextUrl.searchParams.entries())), { headers });
  } catch (error) { return failure(error); }
}
export async function POST(request: NextRequest) {
  if (!isAllowedRequestOrigin(request)) return NextResponse.json({ error: "Origem não autorizada." }, { status: 403, headers });
  try {
    const staff = await requirePermission("finance.manage");
    if (Number(request.headers.get("content-length") || 0) > 16000) return NextResponse.json({ error: "Payload muito grande." }, { status: 413, headers });
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > 16000) return NextResponse.json({ error: "Payload muito grande." }, { status: 413, headers });
    let body: unknown; try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "JSON inválido." }, { status: 400, headers }); }
    const input = command.parse(body);
    if (input.action === "reconcile") await requirePermission("ai.reconciliation.manage");
    if (input.action === "resolve") await requirePermission("ai.reconciliation.manage");
    const result = input.action === "import_payment" ? await reconcileAsaasPayment(input.payload, staff.user.uid) : input.action === "record" ? await recordFinancialEntry(input.payload, staff.user.uid) : input.action === "reconcile" ? await reconcileOpenAI(input.payload, staff.user.uid) : await resolveUnknownCost(input.payload, staff.user.uid);
    return NextResponse.json(result, { headers });
  } catch (error) { return failure(error); }
}
