import "server-only";
import { randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { hasActiveProAccess } from "@/core/payments/billing-service";
import { AIBudgetError, AIRequestPendingError, requestIdentity, reserveChat, settleChat, eventRef, getAITelemetryUserId } from "@/core/ai/instrumentation";
import { parseDiagnosisResponse } from "@/core/ai/diagnosis-response";
import { AI_TEXT_LIMITS } from "@/core/ai/limits";
import { classifyDiagnosisLocally, DIAGNOSIS_PROMPT_VERSION } from "./diagnosis-classifier";
import { evaluateDiagnosisWithAI, DIAGNOSIS_EXTERNAL_TRANSMISSION_ENABLED } from "./diagnosis-ai-adapter";
import { resolveClinicalCaseId } from "./clinical-case-service";
import type { ClinicalCaseDocument } from "./clinical-case-types";

export class GameSessionNotFoundError extends Error {}
export class GameSessionForbiddenError extends Error {}
export type FinishReason = "tempo" | "diagnostico";

/** Freeze first submission/clock; external assessment adapters NEVER run inside transaction retries. */
export async function prepareDiagnosis(uid: string, gameId: string, hypothesis: string, requestedReason: FinishReason) {
  if (Array.from(hypothesis).length > AI_TEXT_LIMITS.diagnosisCharacters) throw new Error("Diagnóstico inválido.");
  const db = getFirebaseAdminFirestore();
  const gameRef = db.collection("gameSessions").doc(gameId);
  const initial = await gameRef.get();
  if (!initial.exists) throw new GameSessionNotFoundError();
  if (initial.data()?.uid !== uid) throw new GameSessionForbiddenError();
  if (initial.data()?.status === "completed") return;
  if (typeof initial.data()?.aiDiagnosisPending === "string") await settleChat(initial.data()!.aiDiagnosisPending, null, undefined, true);
  const user = await db.collection("users").doc(uid).get();
  const pro = await hasActiveProAccess(uid, user.data());
  const prepared = await db.runTransaction(async transaction => {
    const gameSnapshot = await transaction.get(gameRef);
    if (!gameSnapshot.exists) throw new GameSessionNotFoundError();
    const game = gameSnapshot.data()!;
    if (game.uid !== uid) throw new GameSessionForbiddenError();
    if (game.status === "completed" && game.result) return null;
    if (game.diagnosisSubmission) {
      if (game.diagnosisAssessment) return null;
      throw new AIRequestPendingError();
    }
    const caseRef = db.collection("clinicalCases").doc(resolveClinicalCaseId(game.caseId));
    const caseSnapshot = await transaction.get(caseRef);
    if (!user.exists || !caseSnapshot.exists) throw new GameSessionNotFoundError();
    const clinicalCase = caseSnapshot.data() as ClinicalCaseDocument;
    const duration = typeof game.durationSeconds === "number" ? game.durationSeconds : 480;
    const startedAt = game.startedAt instanceof Timestamp ? game.startedAt.toMillis() : Date.now();
    const remainingSeconds = Math.max(0, duration - Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    const reason: FinishReason = remainingSeconds === 0 ? "tempo" : requestedReason;
    const cleanHypothesis = hypothesis.trim();
    const submission = { hypothesis: cleanHypothesis, reason, remainingSeconds, submittedAt: Timestamp.now() };
    const local = reason === "tempo" ? "incorrect" : classifyDiagnosisLocally(cleanHypothesis, [clinicalCase.diagnosis, ...clinicalCase.diagnosisAliases], clinicalCase.partialDiagnosisAliases ?? []);
    const identity = requestIdentity(uid, gameId, "diagnosis-v1", cleanHypothesis);
    let blockedReason: string | null = local === null && !DIAGNOSIS_EXTERNAL_TRANSMISSION_ENABLED ? "diagnosis_disabled" : null;
    let attemptId: string | undefined;
    if (local === null && !blockedReason) {
      try {
        attemptId = await reserveChat(transaction, { ...identity, uid, gameId, caseId: caseRef.id,
          specialty: clinicalCase.specialty, plan: pro ? "pro" : "free", feature: "diagnosis", promptVersion: DIAGNOSIS_PROMPT_VERSION });
      } catch (error) {
        if (!(error instanceof AIBudgetError)) throw error;
        blockedReason = "budget_blocked";
      }
    }
    if (local !== null || blockedReason) {
      transaction.create(eventRef(identity.id), {
        schemaVersion: 1, logicalRequestId: identity.id, eventId: randomUUID(), attemptId: null,
        userId: getAITelemetryUserId(uid), environment: process.env.VERCEL_ENV || process.env.NODE_ENV || "development",
        project: process.env.OPENAI_PROJECT_ID?.trim() || "default-project", localOutcome: local ?? "unavailable",
        feature: "diagnosis", processingSource: blockedReason ? "unavailable" : "local", provider: null,
        billingCycleAtTime: pro && game.planAtTime === "pro" && ["monthly", "annual"].includes(game.billingCycleAtTime) ? game.billingCycleAtTime : null,
        gameId, caseId: caseRef.id, specialty: clinicalCase.specialty, planAtTime: pro ? "pro" : "free",
        promptVersion: DIAGNOSIS_PROMPT_VERSION, phase: "settled", status: blockedReason ?? "local",
        generationSent: false, reservationState: "not_required", reconciliationStatus: "not_sent",
        usage: { status: "not_applicable" }, cost: { status: "not_sent", amountUsd: "0.000000000000" }, createdAt: Timestamp.now(),
      });
      transaction.update(gameRef, { diagnosisSubmission: submission,
        diagnosisAssessment: { evaluation: local ?? "unavailable", source: blockedReason ? "unavailable" : "local", eventId: identity.id } });
      return null;
    }
    transaction.update(gameRef, { diagnosisSubmission: submission, aiDiagnosisPending: identity.id });
    return { diagnosis: clinicalCase.diagnosis, correctAliases: clinicalCase.diagnosisAliases,
      partialAliases: clinicalCase.partialDiagnosisAliases ?? [], hypothesis: cleanHypothesis, eventId: identity.id, attemptId: attemptId! };
  });
  if (!prepared) return;
  const result = await evaluateDiagnosisWithAI(prepared);
  const evaluation = result.status === "success" && result.text ? parseDiagnosisResponse(result.text) : null;
  await settleChat(prepared.eventId, result, { diagnosisEvaluation: evaluation ?? "unavailable" });
}
