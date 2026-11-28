import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission, AdminAccessError } from "@/core/admin/admin-service";
import { isAllowedRequestOrigin } from "@/shared/security/request-origin";
import {
  createUsageExport,
  readUsageExport,
  ExportAccessError,
  ExportRateError,
} from "@/core/ai/export-service";
export const runtime = "nodejs";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
function failure(error: unknown) {
  return NextResponse.json(
    {
      error:
        error instanceof AdminAccessError || error instanceof ExportAccessError
          ? "Exportação não autorizada, expirada ou indisponível."
          : error instanceof ExportRateError
            ? "Limite de duas exportações a cada dez minutos. Aguarde antes de tentar novamente."
            : error instanceof z.ZodError || error instanceof SyntaxError
              ? "Filtros de exportação inválidos."
              : "Não foi possível concluir a exportação. Nenhum arquivo parcial deve ser utilizado.",
    },
    {
      status:
        error instanceof AdminAccessError || error instanceof ExportAccessError
          ? 403
          : error instanceof ExportRateError
            ? 429
            : error instanceof z.ZodError || error instanceof SyntaxError
              ? 400
              : 503,
      headers,
    },
  );
}
export async function POST(request: NextRequest) {
  if (!isAllowedRequestOrigin(request))
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403, headers });
  try {
    const staff = await requirePermission("ai.usage.export");
    await requirePermission("finance.read");
    const text = await request.text();
    if (Buffer.byteLength(text) > 8192)
      return NextResponse.json({ error: "Solicitação muito grande." }, { status: 413, headers });
    return NextResponse.json(await createUsageExport(JSON.parse(text), staff.user.uid), {
      headers,
    });
  } catch (error) {
    return failure(error);
  }
}
export async function GET(request: NextRequest) {
  try {
    const staff = await requirePermission("ai.usage.export");
    await requirePermission("finance.read");
    const data = await readUsageExport(
      Object.fromEntries(request.nextUrl.searchParams.entries()),
      staff.user.uid,
    );
    return new Response(data.csv, {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="iagnostico-ia-${data.id}-parte-${data.page}.csv"`,
        "X-Export-Pages": String(data.pages),
      },
    });
  } catch (error) {
    return failure(error);
  }
}
