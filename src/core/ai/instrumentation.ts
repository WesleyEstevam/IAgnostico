import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { FieldValue, Timestamp, type Transaction } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { getAIConfig } from "./config";
import { creditState } from "@/core/finance/credit-state";
import { resolveAIPricing } from "./pricing";
import type { DiagnosisOutcome } from "@/core/cases/diagnosis-classifier";
import type { AIFeature, AIGenerationResult } from "./contracts";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const scale = BigInt("1000000000000");
export function usdUnits(value: string): bigint {
  if (!/^\d{1,12}(\.\d{1,12})?$/.test(value)) throw new Error("Valor USD inválido.");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * scale + BigInt(fraction.padEnd(12, "0"));
}
export function unitsUsd(value: bigint) { return `${value / scale}.${String(value % scale).padStart(12, "0")}`; }
export type AIBudgetBlockReason = "budget_disabled" | "pricing_unavailable" | "credit_guard" | "rate_limit" | "budget_limit";
export class AIBudgetError extends Error {
  constructor(public readonly reason: AIBudgetBlockReason = "budget_limit") {
    super("Orçamento de IA indisponível.");
    this.name = "AIBudgetError";
  }
}
export class AIConfigurationError extends Error {
  constructor(public readonly setting: string) {
    super("Configuração de orçamento de IA inválida.");
    this.name = "AIConfigurationError";
  }
}
export class AIRequestPendingError extends Error {}
export class AIRequestConflictError extends Error {}
export class AIRequestFailedError extends Error {}
export function getAITelemetryUserId(uid: string) { return hash(uid); }
export function requestIdentity(uid: string, gameId: string, requestId: string, question: string) {
  const id = hash(JSON.stringify([uid, gameId, requestId]));
  return { id, fingerprint: hash(JSON.stringify([id, question])) };
}
function positiveInteger(value: string | undefined, fallback: number) {
  if (value === undefined || value === "") return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > 1000) throw new AIConfigurationError("AI_MAX_CONCURRENT_REQUESTS, AI_MAX_CONCURRENT_USER_REQUESTS ou AI_MAX_USER_REQUESTS_PER_MINUTE");
  return Number(value);
}
export function getAIBudgetConfig(env = process.env) {
  const amount = (key: string) => {
    try { return usdUnits(env[key]?.trim() || "0").toString(); }
    catch { throw new AIConfigurationError(key); }
  };
  const environment = env.VERCEL_ENV || env.NODE_ENV || "development";
  const project = env.OPENAI_PROJECT_ID?.trim() || "default-project";
  return {
    enabled: env.AI_BUDGET_ENABLED === "true", creditEnforced: env.AI_CREDIT_ENFORCED !== "false", environment, project,
    namespace: hash(JSON.stringify([environment, project])),
    total: amount("AI_BUDGET_TOTAL_USD"), day: amount("AI_BUDGET_DAILY_USD"),
    month: amount("AI_BUDGET_MONTHLY_USD"), userDay: amount("AI_BUDGET_USER_DAILY_USD"),
    safety: amount("AI_BUDGET_SAFETY_USD"),
    maxConcurrent: positiveInteger(env.AI_MAX_CONCURRENT_REQUESTS, 10),
    maxConcurrentUser: positiveInteger(env.AI_MAX_CONCURRENT_USER_REQUESTS, 1),
    maxUserRequestsPerMinute: positiveInteger(env.AI_MAX_USER_REQUESTS_PER_MINUTE, 10),
  };
}
export function maximumChatReservation(at = new Date().toISOString(), feature: AIFeature = "chat") {
  const config = getAIConfig();
  const price = resolveAIPricing(config.model, config.serviceTier, at);
  if (!price || config.limits[feature].maxInputTokens > price.inputContextMaxTokens) throw new AIBudgetError("pricing_unavailable");
  // Reserve the most expensive input category, including explicit cache writes.
  const rate = [price.inputPerMillionUsd, price.cachedInputPerMillionUsd, price.cacheWritePerMillionUsd]
    .map(usdUnits).reduce((a, b) => a > b ? a : b);
  const numerator = rate * BigInt(config.limits[feature].maxInputTokens)
    + usdUnits(price.outputPerMillionUsd) * BigInt(config.limits[feature].maxOutputTokens);
  return { units: (numerator + BigInt(999999)) / BigInt(1000000), pricingVersionId: price.id };
}
export function budgetScopes(uid: string, at: Date, config = getAIBudgetConfig()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Fortaleza", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at).map(p => [p.type, p.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  const prefix = config.namespace;
  return [
    { id: `${prefix}-total`, limit: BigInt(config.total) - BigInt(config.safety) },
    // Zero disables only the optional period/player ceiling. The global total remains mandatory.
    { id: `${prefix}-day-${day}`, limit: BigInt(config.day) > BigInt(0) ? BigInt(config.day) : null },
    { id: `${prefix}-month-${day.slice(0, 7)}`, limit: BigInt(config.month) > BigInt(0) ? BigInt(config.month) : null },
    { id: `${prefix}-user-${hash(uid)}-${day}`, limit: BigInt(config.userDay) > BigInt(0) ? BigInt(config.userDay) : null },
    // Stable across midnight: concurrency and rate limiting must not reset with the daily budget.
    { id: `${prefix}-user-${hash(uid)}-total`, limit: BigInt(config.total) },
  ];
}
export function eventRef(id: string) { return getFirebaseAdminFirestore().collection("aiUsageEvents").doc(id); }
export function productRequestRef(gameId: string, id: string) { return getFirebaseAdminFirestore().collection("gameSessions").doc(gameId).collection("aiChatRequests").doc(id); }

/** Must run inside the SAME transaction that reserves the player's message. All reads precede writes. */
export async function reserveChat(transaction: Transaction, input: {
  id: string; fingerprint: string; uid: string; gameId: string; caseId: string; specialty: string; plan: "free" | "pro"; feature?: AIFeature; promptVersion?: string;
}) {
  const db = getFirebaseAdminFirestore();
  const config = getAIBudgetConfig();
  if (!config.enabled) throw new AIBudgetError("budget_disabled");
  const reservation = maximumChatReservation(new Date().toISOString(), input.feature ?? "chat");
  const scopes = budgetScopes(input.uid, new Date(), config);
  const snapshots = await Promise.all(scopes.map(scope => transaction.get(db.collection("aiBudgets").doc(scope.id))));
  if (config.creditEnforced) {
    const credit = await transaction.get(db.collection("aiCreditAccounts").doc(config.namespace));
    const total = snapshots[0].data();
    const state = creditState(credit.data(), BigInt(total?.spentUnits || "0"), BigInt(total?.reservedUnits || "0"));
    if (state.blocked || state.balanceUnits - BigInt(total?.reservedUnits || "0") - BigInt(config.safety) < reservation.units) throw new AIBudgetError("credit_guard");
  }
  scopes.forEach((scope, i) => {
    const data = snapshots[i].data();
    if (i === 0 && (data?.activeCount || 0) >= config.maxConcurrent || i === 4 && (data?.activeCount || 0) >= config.maxConcurrentUser) throw new AIRequestPendingError();
    if (i === 4 && Date.now() - (data?.windowStartedAt || 0) < 60000 && (data?.windowAttempts || 0) >= config.maxUserRequestsPerMinute) throw new AIBudgetError("rate_limit");
    if (scope.limit !== null && (scope.limit <= BigInt(0) || BigInt(data?.spentUnits || "0") + BigInt(data?.reservedUnits || "0") + reservation.units > scope.limit)) throw new AIBudgetError("budget_limit");
  });
  const gameSnapshot = await transaction.get(db.collection("gameSessions").doc(input.gameId));
  const cycle = gameSnapshot.data()?.billingCycleAtTime;
  const now = Timestamp.now();
  const attemptId = randomUUID();
  transaction.create(eventRef(input.id), {
    schemaVersion: 1, eventId: randomUUID(), logicalRequestId: input.id, attemptId, clientRequestId: attemptId,
    userId: hash(input.uid), gameId: input.gameId, caseId: input.caseId, specialty: input.specialty,
    billingCycleAtTime: input.plan === "pro" && gameSnapshot.data()?.planAtTime === "pro" && ["monthly", "annual"].includes(cycle) ? cycle : null,
    planAtTime: input.plan, feature: input.feature ?? "chat", processingSource: "ai", provider: "openai", project: config.project, environment: config.environment,
    promptVersion: input.promptVersion ?? "patient-chat-v2", modelRequested: getAIConfig().model, serviceTierRequested: "default",
    pricingVersionId: reservation.pricingVersionId, reservationUnits: reservation.units.toString(),
    budgetIds: scopes.map(scope => scope.id), phase: "reserved", reservationState: "held",
    reconciliationStatus: "pending", quotaReleased: false, activeReleased: false, productFinalized: false, createdAt: now,
    recoveryAt: Timestamp.fromMillis(now.toMillis() + 120000),
  });
  transaction.create(productRequestRef(input.gameId, input.id), { fingerprint: input.fingerprint, state: "pending", createdAt: now });
  scopes.forEach((scope, i) => transaction.set(db.collection("aiBudgets").doc(scope.id), {
    schemaVersion: 1, currency: "USD", unit: "pico_usd",
    reservedUnits: (BigInt(snapshots[i].data()?.reservedUnits || "0") + reservation.units).toString(),
    spentUnits: snapshots[i].data()?.spentUnits || "0", updatedAt: now,
    activeCount: (snapshots[i].data()?.activeCount || 0) + 1,
    ...(i === 4 ? {
      windowStartedAt: Date.now() - (snapshots[i].data()?.windowStartedAt || 0) < 60000 ? snapshots[i].data()!.windowStartedAt : Date.now(),
      windowAttempts: Date.now() - (snapshots[i].data()?.windowStartedAt || 0) < 60000 ? (snapshots[i].data()?.windowAttempts || 0) + 1 : 1,
    } : {}),
  }, { merge: true }));
  return attemptId;
}

/** Commit dispatch intent BEFORE fetch. The provider header is correlation, not provider-side deduplication. */
export async function markChatDispatch(id: string) {
  await getFirebaseAdminFirestore().runTransaction(async transaction => {
    const ref = eventRef(id); const snapshot = await transaction.get(ref); const data = snapshot.data();
    if (!data || data.phase !== "reserved" || data.recoveryAt.toMillis() <= Date.now()) throw new AIRequestFailedError();
    transaction.update(ref, { phase: "dispatching", dispatchedAt: Timestamp.now() });
  });
}

/** Idempotent settlement; product history, quota and accounting commit together. No provider call in a transaction. */
export async function settleChat(id: string, result: AIGenerationResult | null, product?: { question: string; reply: string; messageLimit: number } | { diagnosisEvaluation: DiagnosisOutcome }, expiredOnly = false) {
  const db = getFirebaseAdminFirestore();
  return db.runTransaction(async transaction => {
    const ref = eventRef(id); const snapshot = await transaction.get(ref); const event = snapshot.data();
    if (!event || event.phase === "settled") return false;
    if (expiredOnly && (!event.recoveryAt || event.recoveryAt.toMillis() > Date.now())) return false;
    if (!result && event.phase === "reconciliation_required") return false;
    const gameRef = db.collection("gameSessions").doc(event.gameId);
    const requestRef = productRequestRef(event.gameId, id);
    const [gameSnapshot, requestSnapshot, ...budgets] = await Promise.all([
      transaction.get(gameRef), transaction.get(requestRef),
      ...(event.budgetIds as string[]).map(budgetId => transaction.get(db.collection("aiBudgets").doc(budgetId))),
    ]);
    const game = gameSnapshot.data();
    const notSent = result ? !result.generationSent : event.phase === "reserved";
    const known = notSent || result?.cost.status === "estimated";
    const cost = notSent ? BigInt(0) : known ? usdUnits(result!.cost.amountUsd!) : null;
    const reserved = BigInt(event.reservationUnits);
    budgets.forEach((budget, i) => {
      const data = budget.data();
      if (!data || BigInt(data.reservedUnits) < (event.reservationState === "held" ? reserved : BigInt(0))) throw new Error("Reserva de IA inconsistente.");
      const update: Record<string, unknown> = { updatedAt: Timestamp.now() };
      if (known && event.reservationState === "held") {
        update.reservedUnits = (BigInt(data.reservedUnits) - reserved).toString();
        update.spentUnits = (BigInt(data.spentUnits) + cost!).toString();
      }
      if (!event.activeReleased) update.activeCount = Math.max(0, (data.activeCount || 0) - 1);
      transaction.update(db.collection("aiBudgets").doc(event.budgetIds[i]), update);
    });
    const chatProduct = product && "question" in product ? product : undefined;
    const diagnosisProduct = product && "diagnosisEvaluation" in product ? product : undefined;
    const isDiagnosis = event.feature === "diagnosis";
    const deliver = Boolean(chatProduct && result?.status === "success" && !event.productFinalized && !event.quotaReleased && game && requestSnapshot.exists);
    if (isDiagnosis && !event.productFinalized && game) {
      transaction.update(gameRef, {
        aiDiagnosisPending: FieldValue.delete(),
        diagnosisAssessment: { evaluation: diagnosisProduct?.diagnosisEvaluation ?? "unavailable",
          source: diagnosisProduct && diagnosisProduct.diagnosisEvaluation !== "unavailable" ? "ai" : "unavailable",
          eventId: id, assessedAt: Timestamp.now() },
      });
      if (requestSnapshot.exists) transaction.update(requestRef, { state: "completed", completedAt: Timestamp.now() });
    }
    if (!isDiagnosis && !event.productFinalized && !event.quotaReleased && game) {
      const gameUpdate: Record<string, unknown> = {};
      if (game.aiChatPending === id) gameUpdate.aiChatPending = FieldValue.delete();
      if (deliver) {
        gameUpdate.chatMessages = FieldValue.arrayUnion(
          { who: "you", text: chatProduct!.question, createdAt: Timestamp.now(), requestId: id },
          { who: "patient", text: chatProduct!.reply, createdAt: Timestamp.now(), requestId: id },
        );
      } else gameUpdate.chatMessageCount = Math.max(0, (game.chatMessageCount || 0) - 1);
      transaction.update(gameRef, gameUpdate);
    }
    if (!isDiagnosis && requestSnapshot.exists && !event.productFinalized && !event.quotaReleased) transaction.update(requestRef, deliver ? {
      state: "completed", reply: chatProduct!.reply,
      remainingMessages: Math.max(0, chatProduct!.messageLimit - (game?.chatMessageCount || 0)), completedAt: Timestamp.now(),
    } : { state: "failed", completedAt: Timestamp.now() });
    // Explicit allowlist: no prompt, question, reply, credentials or provider error messages in telemetry.
    const metadata = result ? {
      modelReturned: result.modelReturned, serviceTier: result.serviceTier, providerRequestId: result.providerRequestId,
      responseId: result.responseId, status: result.status, errorCode: result.errorCode, httpStatus: result.httpStatus,
      generationSent: result.generationSent, preflightInputTokens: result.preflightInputTokens,
      startedAt: result.startedAt, completedAt: result.completedAt, latencyMs: result.latencyMs,
      usage: result.usage, cost: result.cost,
    } : { status: notSent ? "not_sent" : "interrupted", generationSent: notSent ? false : null,
      startedAt: new Date(event.createdAt.toMillis()).toISOString(), completedAt: new Date().toISOString(), latencyMs: null,
      usage: { status: "unknown", inputTokens: null, cachedInputTokens: null, cacheWriteTokens: null, outputTokens: null, reasoningTokens: null, totalTokens: null, raw: null },
      cost: { status: notSent ? "not_sent" : "unavailable", amountUsd: notSent ? "0.000000000000" : null, pricingVersionId: event.pricingVersionId, reason: notSent ? "recovered_before_dispatch" : "dispatch_outcome_unknown" } };
    transaction.update(ref, { ...metadata, phase: known ? "settled" : "reconciliation_required",
      reservationState: known ? "released" : "held", reconciliationStatus: notSent ? "not_sent" : known ? "estimated" : "required",
      quotaReleased: event.productFinalized ? event.quotaReleased : event.quotaReleased || !deliver, activeReleased: true, productFinalized: true, recoveryAt: FieldValue.delete(), updatedAt: Timestamp.now(),
      overReservation: cost !== null && cost > reserved,
    });
    return isDiagnosis ? !event.productFinalized : deliver;
  });
}

/** Bounded, repeatable recovery; uncertain dispatches retain funds and are NEVER resent. */
export async function recoverPendingAI(limit = 50) {
  const pageSize = Math.min(50, Math.max(1, Math.floor(limit)));
  const pending = await getFirebaseAdminFirestore().collection("aiUsageEvents")
    .where("recoveryAt", "<=", Timestamp.now()).orderBy("recoveryAt").limit(pageSize).get();
  let recovered = 0;
  for (const doc of pending.docs) { await settleChat(doc.id, null, undefined, true); recovered++; }
  return { scanned: pending.size, recovered, morePossible: pending.size === pageSize };
}
