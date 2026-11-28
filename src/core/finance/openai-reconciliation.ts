import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { getAIBudgetConfig } from "@/core/ai/instrumentation";
import { financeId, FinanceConflictError } from "./ledger-service";
import { providerDecimal, parseMoney, moneyString } from "./money";
import { z } from "zod";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value);
export const reconciliationSchema = z.object({ id: z.string().uuid(), from: day, to: day }).strict().refine(v => Date.parse(v.to) > Date.parse(v.from) && Date.parse(v.to) - Date.parse(v.from) <= 31 * 86400000 && Date.parse(v.to) <= Date.now(), { message: "Use até 31 dias UTC completos, intervalo [from,to)." });
const object = (v: unknown): Record<string, unknown> => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const integer = (v: unknown) => { if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new Error("Usage inválido."); return v; };
export async function collectOpenAIFinancials(from: string, to: string) {
  const key = process.env.OPENAI_ADMIN_API_KEY?.trim(); const project = process.env.OPENAI_PROJECT_ID?.trim();
  if (!key || !project) throw new Error("Configure a chave administrativa e o projeto OpenAI no servidor.");
  const signal = AbortSignal.timeout(45000);
  const collect = async (endpoint: string, usage: boolean) => {
    const buckets = new Map<string, { units: bigint; inputTokens: number; cachedInputTokens: number; outputTokens: number; requests: number }>();
    const cursors = new Set<string>(); let cursor: string | null = null;
    for (let page = 0; page < 10; page++) {
      const query = new URLSearchParams({ start_time: String(Date.parse(from) / 1000), end_time: String(Date.parse(to) / 1000), bucket_width: "1d", limit: "31" });
      query.append("project_ids[]", project); query.append("group_by[]", "project_id");
      if (cursor) query.set("page", cursor);
      const response = await fetch(`https://api.openai.com/v1/organization/${endpoint}?${query}`, { headers: { Authorization: `Bearer ${key}` }, signal, cache: "no-store" });
      if (!response.ok) throw new Error(`Consulta financeira OpenAI indisponível (${response.status}).`);
      const payload = object(await response.json());
      if (!Array.isArray(payload.data) || typeof payload.has_more !== "boolean") throw new Error("Página financeira inválida.");
      for (const raw of payload.data) {
        const bucket = object(raw); const start = integer(bucket.start_time); const end = integer(bucket.end_time);
        if (start * 1000 < Date.parse(from) || end * 1000 > Date.parse(to) || end - start !== 86400 || start % 86400 !== 0 || !Array.isArray(bucket.results)) throw new Error("Intervalo financeiro inesperado.");
        const dayKey = new Date(start * 1000).toISOString().slice(0, 10);
        if (buckets.has(dayKey)) throw new Error("Bucket financeiro duplicado.");
        const data = { units: BigInt(0), inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, requests: 0 };
        for (const rawResult of bucket.results) {
          const row = object(rawResult);
          if (row.project_id !== project) throw new Error("Custos sem atribuição ao projeto solicitado.");
          if (usage) {
            data.inputTokens += integer(row.input_tokens); data.cachedInputTokens += integer(row.input_cached_tokens);
            data.outputTokens += integer(row.output_tokens); data.requests += integer(row.num_model_requests);
          } else {
            const amount = object(row.amount);
            if (amount.currency !== "usd") throw new Error("Moeda de custos inesperada.");
            data.units += providerDecimal(amount.value);
          }
        }
        if (data.cachedInputTokens > data.inputTokens || ![data.inputTokens, data.outputTokens, data.requests].every(Number.isSafeInteger)) throw new Error("Usage inconsistente.");
        buckets.set(dayKey, data);
      }
      if (!payload.has_more) return buckets;
      if (typeof payload.next_page !== "string" || !payload.next_page || cursors.has(payload.next_page)) throw new Error("Paginação financeira inválida.");
      cursor = payload.next_page; cursors.add(cursor);
    }
    throw new Error("Limite de páginas financeiras atingido; reduza o período.");
  };
  const [costs, usage] = await Promise.all([collect("costs", false), collect("usage/completions", true)]);
  const result = [];
  for (let at = Date.parse(from); at < Date.parse(to); at += 86400000) {
    const date = new Date(at).toISOString().slice(0, 10);
    // Missing bucket is incomplete data, never an inferred zero.
    if (!costs.has(date) || !usage.has(date)) throw new Error("Cobertura incompleta de custos/usage.");
    result.push({ day: date, providerUnits: costs.get(date)!.units.toString(), usage: usage.get(date)! });
  }
  return result;
}
export function eventCostUnits(data: Record<string, unknown>): bigint | null {
  const resolved = object(data.financialResolution);
  if (typeof resolved.amountUsd === "string") return parseMoney(resolved.amountUsd);
  const cost = object(data.cost);
  if (["estimated", "not_sent"].includes(String(cost.status)) && typeof cost.amountUsd === "string") return parseMoney(cost.amountUsd);
  return null;
}
export async function reconcileOpenAI(raw: unknown, actorUid: string) {
  const input = reconciliationSchema.parse(raw); const db = getFirebaseAdminFirestore(); const config = getAIBudgetConfig();
  const runRef = db.collection("aiFinanceRuns").doc(financeId(config.namespace, input.id));
  const lockRef = db.collection("financeLocks").doc(config.namespace);
  const claim = await db.runTransaction(async transaction => {
    const [run, lock] = await Promise.all([transaction.get(runRef), transaction.get(lockRef)]);
    if (run.exists) {
      const data = run.data()!;
      if (data.from !== input.from || data.to !== input.to) throw new FinanceConflictError();
      if (data.status === "complete") return data.result;
      throw new FinanceConflictError("Use um novo ID após falha ou aguarde a execução atual.");
    }
    if (lock.data()?.until?.toMillis() > Date.now()) throw new FinanceConflictError("Conciliação já em curso.");
    transaction.create(runRef, { ...input, namespace: config.namespace, actorUid, status: "running", startedAt: Timestamp.now() });
    transaction.set(lockRef, { until: Timestamp.fromMillis(Date.now() + 90000) });
    return null;
  });
  if (claim) return claim;
  try {
    const provider = await collectOpenAIFinancials(input.from, input.to);
    let deltaTotal = BigInt(0);
    for (const bucket of provider) {
      const start = Date.parse(bucket.day); const end = start + 86400000;
      await db.runTransaction(async transaction => {
        const snapshotRef = db.collection("aiFinanceReconciliations").doc(financeId(config.namespace, bucket.day));
        const accountRef = db.collection("aiCreditAccounts").doc(config.namespace);
        const eventsQuery = db.collection("aiUsageEvents").where("createdAt", ">=", Timestamp.fromMillis(start)).where("createdAt", "<", Timestamp.fromMillis(end)).limit(2001);
        const [previous, account, events] = await Promise.all([transaction.get(snapshotRef), transaction.get(accountRef), transaction.get(eventsQuery)]);
        if (events.size > 2000) throw new Error("Excesso de eventos; período exige processamento paginado adicional.");
        let local = BigInt(0); let unknown = 0;
        for (const doc of events.docs) {
          const event = doc.data();
          if (event.environment !== config.environment || event.project !== config.project || event.provider !== "openai") continue;
          const units = eventCostUnits(event); if (units === null) unknown++; else local += units;
        }
        const delta = BigInt(bucket.providerUnits) - local;
        const oldDelta = BigInt(previous.data()?.appliedDeltaUnits || "0");
        const phase = end <= Date.now() - 48 * 3600000 ? "aggregate_reconciled" : "provisional";
        const applied = phase === "provisional" && delta < BigInt(0) ? BigInt(0) : delta;
        const { units: _unused, ...usage } = bucket.usage; void _unused;
        transaction.set(snapshotRef, { namespace: config.namespace, project: config.project, environment: config.environment,
          day: bucket.day, providerUnits: bucket.providerUnits, localUnits: local.toString(), deltaUnits: delta.toString(), appliedDeltaUnits: applied.toString(), unknownRequests: unknown,
          usage, status: phase, runId: input.id, observedAt: Timestamp.now(), source: "openai_costs", requestAttribution: "aggregate_only" });
        transaction.set(accountRef, { reconciliationUnits: (BigInt(account.data()?.reconciliationUnits || "0") + applied - oldDelta).toString(), updatedAt: Timestamp.now() }, { merge: true });
        transaction.create(db.collection("adminAuditLogs").doc(financeId(config.namespace, input.id, bucket.day)), { actorUid, action: "finance.openai_reconciled", targetId: snapshotRef.id, beforeDeltaUnits: oldDelta.toString(), afterDeltaUnits: applied.toString(), createdAt: Timestamp.now() });
        // No external requests in the transaction. The callback may retry.
      });
      deltaTotal += BigInt(bucket.providerUnits);
    }
    const result = { days: provider.length, providerCostUsd: moneyString(deltaTotal), attribution: "aggregate_only" };
    await runRef.set({ status: "complete", result, completedAt: Timestamp.now() }, { merge: true });
    return result;
  } catch {
    await runRef.set({ status: "failed", errorCode: "financial_reconciliation_failed", completedAt: Timestamp.now() }, { merge: true });
    throw new Error("Conciliação não concluída. Verifique credencial, projeto, cobertura e logs de execução sanitizados.");
  }
}

export const resolutionSchema = z.object({ id: z.string().uuid(), eventId: z.string().regex(/^[a-f0-9]{64}$/), amountUsd: z.string().regex(/^\d{1,9}(\.\d{1,12})?$/), evidenceRef: z.string().regex(/^[a-zA-Z0-9_.:/-]{1,160}$/) }).strict();
export async function resolveUnknownCost(raw: unknown, actorUid: string) {
  const input = resolutionSchema.parse(raw); const config = getAIBudgetConfig(); const db = getFirebaseAdminFirestore();
  return db.runTransaction(async transaction => {
    const auditRef = db.collection("financeResolutions").doc(financeId(config.namespace, input.id));
    const [existing, snapshot] = await Promise.all([transaction.get(auditRef), transaction.get(db.collection("aiUsageEvents").doc(input.eventId))]);
    const fingerprint = financeId(JSON.stringify(input));
    if (existing.exists) { if (existing.data()?.fingerprint !== fingerprint) throw new FinanceConflictError(); return { duplicate: true }; }
    const event = snapshot.data();
    if (!event || event.project !== config.project || event.environment !== config.environment || event.phase !== "reconciliation_required" || event.reservationState !== "held" || !event.productFinalized || !event.activeReleased) throw new FinanceConflictError();
    const date = new Date(event.createdAt.toMillis()).toISOString().slice(0, 10);
    const dayRef = db.collection("aiFinanceReconciliations").doc(financeId(config.namespace, date));
    const accountRef = db.collection("aiCreditAccounts").doc(config.namespace);
    const [daySnapshot, account, ...budgets] = await Promise.all([transaction.get(dayRef), transaction.get(accountRef), ...(event.budgetIds as string[]).map(id => transaction.get(db.collection("aiBudgets").doc(id)))]);
    const amount = parseMoney(input.amountUsd); const reserved = BigInt(event.reservationUnits);
    budgets.forEach((budget, i) => {
      const data = budget.data(); if (!data || BigInt(data.reservedUnits) < reserved) throw new FinanceConflictError();
      transaction.update(db.collection("aiBudgets").doc(event.budgetIds[i]), { reservedUnits: (BigInt(data.reservedUnits) - reserved).toString(), spentUnits: (BigInt(data.spentUnits) + amount).toString() });
    });
    if (daySnapshot.exists) {
      const day = daySnapshot.data()!;
      const nextDelta = BigInt(day.deltaUnits) - amount;
      const applied = day.status === "provisional" && nextDelta < BigInt(0) ? BigInt(0) : nextDelta;
      transaction.update(dayRef, { appliedDeltaUnits: applied.toString(), localUnits: (BigInt(day.localUnits) + amount).toString(), deltaUnits: nextDelta.toString(), unknownRequests: Math.max(0, day.unknownRequests - 1) });
      transaction.set(accountRef, { reconciliationUnits: (BigInt(account.data()?.reconciliationUnits || "0") + applied - BigInt(day.appliedDeltaUnits || day.deltaUnits)).toString() }, { merge: true });
    }
    transaction.update(db.collection("aiUsageEvents").doc(input.eventId), { phase: "settled", reservationState: "released", reconciliationStatus: "resolved_by_evidence", financialResolution: { amountUsd: moneyString(amount), evidenceRef: input.evidenceRef, actorUid, resolvedAt: Timestamp.now() } });
    transaction.create(auditRef, { ...input, fingerprint, namespace: config.namespace, actorUid, createdAt: Timestamp.now() });
    transaction.create(db.collection("adminAuditLogs").doc(financeId("resolve", config.namespace, input.id)), { actorUid, action: "finance.cost_resolved", targetId: input.eventId, evidenceRef: input.evidenceRef, createdAt: Timestamp.now() });
    return { duplicate: false };
  });
}
