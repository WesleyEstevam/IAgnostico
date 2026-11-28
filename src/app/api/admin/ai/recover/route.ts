import { NextResponse, type NextRequest } from "next/server";
import { requirePermission, AdminAccessError } from "@/core/admin/admin-service";
import { recoverPendingAI } from "@/core/ai/instrumentation";
import { isAllowedRequestOrigin } from "@/shared/security/request-origin";
export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: NextRequest) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!isAllowedRequestOrigin(request)) return NextResponse.json({ error: "Origem não autorizada." }, { status: 403, headers });
  try {
    await requirePermission("ai.reconciliation.manage");
    return NextResponse.json(await recoverPendingAI(), { headers });
  } catch (error) {
    return NextResponse.json({ error: "Não foi possível recuperar pendências." }, { status: error instanceof AdminAccessError ? 403 : 503, headers });
  }
}
