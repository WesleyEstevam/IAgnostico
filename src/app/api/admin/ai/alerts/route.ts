import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission, AdminAccessError } from "@/core/admin/admin-service";
import { isAllowedRequestOrigin } from "@/shared/security/request-origin";
import { alertOverview, saveAlertSettings, acknowledgeAlert } from "@/core/ai/alert-service";
import { evaluateAlerts } from "@/core/ai/alert-evaluation";
export const runtime = "nodejs";
export const maxDuration = 60;
const environment = z.enum(["production", "preview", "development", "test"]).optional();
const filters = z.object({ environment }).strict();
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("evaluate"), environment }).strict(),
  z
    .object({
      action: z.literal("acknowledge"),
      id: z.string().regex(/^[a-f0-9]{64}$/),
      environment,
    })
    .strict(),
  z
    .object({
      action: z.literal("settings"),
      settings: z.unknown(),
      revision: z.number().int().min(0),
      environment,
    })
    .strict(),
]);
const headers = { "Cache-Control": "private, no-store" };
const failure = (e: unknown) =>
  NextResponse.json(
    {
      error:
        e instanceof AdminAccessError
          ? "Acesso não autorizado."
          : e instanceof z.ZodError || e instanceof SyntaxError
            ? "Configuração ou solicitação inválida."
            : e instanceof Error && e.message === "SETTINGS_CONFLICT"
              ? "A configuração mudou. Atualize antes de salvar novamente."
              : "Não foi possível atualizar os alertas. Os dados anteriores não representam uma avaliação atual.",
    },
    {
      status:
        e instanceof AdminAccessError
          ? 403
          : e instanceof z.ZodError || e instanceof SyntaxError
            ? 400
            : e instanceof Error && e.message === "SETTINGS_CONFLICT"
              ? 409
              : 503,
      headers,
    },
  );
export async function GET(request: NextRequest) {
  try {
    const staff = await requirePermission("ai.usage.read");
    const input = filters.parse(Object.fromEntries(request.nextUrl.searchParams.entries()));
    return NextResponse.json(
      {
        ...(await alertOverview(input.environment)),
        canManage: staff.permissions.includes("ai.settings.manage"),
      },
      { headers },
    );
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: NextRequest) {
  if (!isAllowedRequestOrigin(request))
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403, headers });
  try {
    const staff = await requirePermission("ai.settings.manage");
    const text = await request.text();
    if (Buffer.byteLength(text) > 8192)
      return NextResponse.json({ error: "Solicitação muito grande." }, { status: 413, headers });
    const input = command.parse(JSON.parse(text));
    if (input.action === "settings")
      return NextResponse.json(
        await saveAlertSettings(input.settings, staff.user.uid, input.revision, input.environment),
        { headers },
      );
    if (input.action === "acknowledge") {
      await acknowledgeAlert(input.id, staff.user.uid, input.environment);
      return NextResponse.json({ ok: true }, { headers });
    }
    return NextResponse.json(await evaluateAlerts(input.environment), { headers });
  } catch (error) {
    return failure(error);
  }
}
