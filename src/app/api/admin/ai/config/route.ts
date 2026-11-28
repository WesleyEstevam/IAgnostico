import { NextResponse } from "next/server";
import { requirePermission, AdminAccessError } from "@/core/admin/admin-service";
import { getAIBudgetConfig } from "@/core/ai/instrumentation";
import { DIAGNOSIS_EXTERNAL_TRANSMISSION_ENABLED } from "@/core/cases/diagnosis-ai-adapter";
import { getAIConfig } from "@/core/ai/config";
import { AI_TEXT_LIMITS } from "@/core/ai/limits";
import { AI_PRICING_VERSIONS } from "@/core/ai/pricing";

const headers = { "Cache-Control": "private, no-store" };
export async function GET() {
  try {
    const staff = await requirePermission("ai.usage.read");
    return NextResponse.json({
      config: getAIConfig(), textLimits: AI_TEXT_LIMITS, pricingVersions: AI_PRICING_VERSIONS,
      permissions: staff.permissions.filter((permission) => permission.startsWith("ai.")),
      diagnosis: { localClassification: "exact-alias-v1", externalTransmissionEnabled: DIAGNOSIS_EXTERNAL_TRANSMISSION_ENABLED, status: DIAGNOSIS_EXTERNAL_TRANSMISSION_ENABLED ? "ready" : "disabled" },
      instrumentation: "durable-v1", budgets: getAIBudgetConfig(), reconciliation: "aggregate_costs_and_usage_v1", finance: "ledger_cash_accrual_v1",
    }, { headers });
  } catch (error) {
    if (error instanceof AdminAccessError) return NextResponse.json({ error: "Acesso não autorizado." }, { status: 403, headers });
    return NextResponse.json({ error: "Não foi possível carregar a configuração de IA." }, { status: 503, headers });
  }
}
