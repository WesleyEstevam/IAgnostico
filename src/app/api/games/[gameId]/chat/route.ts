import { recordPlanLimit } from "@/core/ai/alert-service";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AIBudgetError, AIConfigurationError, AIRequestPendingError, AIRequestConflictError, AIRequestFailedError } from "@/core/ai/instrumentation";
import { AITextConfigurationError } from "@/core/ai/config";
import { AI_TEXT_LIMITS } from "@/core/ai/limits";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import {
  chatWithPatient,
  PatientChatClosedError,
  PatientChatForbiddenError,
  PatientChatLimitError,
  PatientChatNotFoundError,
  PatientChatUnavailableError,
  PatientChatInfrastructureError,
} from "@/core/cases/patient-chat-service";
import { isAllowedRequestOrigin } from "@/shared/security/request-origin";

const chatSchema = z.object({
  requestId: z.string().uuid(),
  message: z.string().trim().min(1).max(AI_TEXT_LIMITS.questionCharacters),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ gameId: string }> }) {
  if (!isAllowedRequestOrigin(request)) {
    return NextResponse.json({ error: "Origem não autorizada." }, { status: 403 });
  }

  const user = await getCurrentFirebaseUser();
  if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 });

  let limitIdentity: { requestId: string; gameId: string } | null = null;
  try {
    const { gameId } = await params;
    if (!z.string().uuid().safeParse(gameId).success) {
      return NextResponse.json({ error: "Partida inválida." }, { status: 400 });
    }
    const input = chatSchema.parse(await request.json());
    limitIdentity = { requestId: input.requestId, gameId };
    return NextResponse.json(await chatWithPatient(user.uid, gameId, input.message, input.requestId));
  } catch (error) {
    if (error instanceof AIConfigurationError) {
      console.error("Configuração de IA inválida no chat", { setting: error.setting });
      return NextResponse.json({ error: "O chat está temporariamente indisponível. A configuração de IA precisa ser revisada." }, { status: 503 });
    }
    if (error instanceof AITextConfigurationError) {
      console.error("Configuração de geração de IA inválida no chat", { settings: error.settings });
      return NextResponse.json({ error: "O chat está temporariamente indisponível. A configuração de IA precisa ser revisada." }, { status: 503 });
    }
    if (error instanceof AIBudgetError) {
      console.error("Orçamento de IA bloqueou o chat", { reason: error.reason });
      return NextResponse.json({ error: "O chat está temporariamente indisponível. Você pode continuar o atendimento e utilizar os exames.", code: "ai_budget_unavailable" }, { status: 503 });
    }
    if (error instanceof AIRequestPendingError) return NextResponse.json({ error: "Uma pergunta ainda está sendo processada. Aguarde e tente novamente.", code: "ai_pending" }, { status: 409, headers: { "Retry-After": "5" } });
    if (error instanceof AIRequestConflictError) return NextResponse.json({ error: "Identificador de envio já utilizado para outra pergunta.", code: "ai_request_conflict" }, { status: 409 });
    if (error instanceof AIRequestFailedError) return NextResponse.json({ error: "Este envio foi encerrado sem resposta. Envie uma nova pergunta.", code: "ai_request_failed" }, { status: 409 });
    if (error instanceof z.ZodError) return NextResponse.json({ error: `Digite uma pergunta de até ${AI_TEXT_LIMITS.questionCharacters} caracteres.` }, { status: 400 });
    if (error instanceof PatientChatForbiddenError) return NextResponse.json({ error: "Partida não autorizada." }, { status: 403 });
    if (error instanceof PatientChatNotFoundError) return NextResponse.json({ error: "Partida não encontrada." }, { status: 404 });
    if (error instanceof PatientChatClosedError) return NextResponse.json({ error: "Este caso já foi encerrado." }, { status: 409 });
    if (error instanceof PatientChatLimitError) {
      if (limitIdentity) await recordPlanLimit(user.uid, "chat", limitIdentity.requestId, limitIdentity.gameId).catch(() => console.error("plan_limit_telemetry_failed"));
      return NextResponse.json({ error: "Sua cota de perguntas para esse paciente se esgotaram" }, { status: 429 });
    }
    if (error instanceof PatientChatUnavailableError) return NextResponse.json({ error: "O chat do paciente está indisponível no momento. Sua cota de perguntas foi preservada. Tente novamente mais tarde." }, { status: 503 });
    if (error instanceof PatientChatInfrastructureError) {
      console.error("Falha de infraestrutura no chat", { stage: error.stage });
      return NextResponse.json({ error: "O chat está temporariamente indisponível. Tente novamente mais tarde." }, { status: 503 });
    }
    console.error("Falha no chat do paciente", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json({ error: "O paciente não conseguiu responder agora." }, { status: 500 });
  }
}
