import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AIRequestPendingError } from "@/core/ai/instrumentation";
import { AI_TEXT_LIMITS } from "@/core/ai/limits";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import { finishGameSession, GameSessionForbiddenError, GameSessionNotFoundError } from "@/core/cases/case-service";
import { isAllowedRequestOrigin } from "@/shared/security/request-origin";
import { createNotification } from "@/core/notifications/notification-service";

const finishSchema = z.object({
  gameId: z.string().uuid(),
  hypothesis: z.string().max(AI_TEXT_LIMITS.diagnosisCharacters),
  reason: z.enum(["tempo", "diagnostico"]),
});

export async function POST(request: NextRequest) {
  if (!isAllowedRequestOrigin(request)) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }

  const user = await getCurrentFirebaseUser();
  if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 });

  try {
    const input = finishSchema.parse(await request.json());
    const result = await finishGameSession(user.uid, input.gameId, input.hypothesis, input.reason);
    try {
      await createNotification({
        uid: user.uid,
        eventType: "game.completed",
        category: "clinical_case",
        title: result.correct ? "Caso clínico concluído!" : "Atendimento concluído",
        description: result.correct ? `Você recebeu ${result.xpEarned} XP pelo seu raciocínio clínico.` : "Confira o feedback e continue treinando seu raciocínio clínico.",
        href: "/evolucao",
        deduplicationKey: `game.completed:${input.gameId}`,
      });
    } catch (notificationError) {
      console.error("Falha não bloqueante ao registrar notificação da partida", notificationError);
    }
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AIRequestPendingError) return NextResponse.json({ error: "Seu atendimento ainda está sendo processado. Aguarde e tente salvar novamente.", code: "diagnosis_pending" }, { status: 409, headers: { "Retry-After": "5", "Cache-Control": "private, no-store" } });
    if (error instanceof z.ZodError) return NextResponse.json({ error: "Dados do resultado inválidos." }, { status: 400 });
    if (error instanceof GameSessionForbiddenError) return NextResponse.json({ error: "Partida não autorizada." }, { status: 403 });
    if (error instanceof GameSessionNotFoundError) return NextResponse.json({ error: "Partida não encontrada." }, { status: 404 });
    console.error("Falha ao finalizar caso", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json({ error: "Não foi possível salvar o resultado." }, { status: 500 });
  }
}
