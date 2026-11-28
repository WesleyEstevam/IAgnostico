import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { getAIBudgetConfig, getAITelemetryUserId } from "./instrumentation";
import { moneyString, parseMoney } from "@/core/finance/money";
export const alertSettingsSchema = z
  .object({
    enabled: z.boolean().default(true),
    thresholds: z.array(z.number().int().min(1).max(100)).min(1).max(5).default([50, 75, 90]),
    referenceUsd: z
      .string()
      .regex(/^\d{1,8}(\.\d{1,12})?$/)
      .nullable()
      .default(null),
    depletionDays: z.number().min(0.1).max(30).default(3),
    anomalyMultiplier: z.number().min(1).max(20).default(2),
    anomalyMinimumCalls: z.number().int().min(1).max(10000).default(5),
    revenuePercent: z.number().min(1).max(1000).default(20),
    unknownTolerance: z.number().int().min(0).max(10000).default(0),
    reconciliationHours: z.number().int().min(24).max(720).default(72),
    recurringPlanLimits: z.number().int().min(1).max(1000).default(3),
    fxEntryId: z.string().uuid().nullable().default(null),
  })
  .strict()
  .refine(
    (v) =>
      new Set(v.thresholds).size === v.thresholds.length &&
      v.thresholds.every((n, i) => i === 0 || n > v.thresholds[i - 1]) &&
      (v.referenceUsd === null || parseMoney(v.referenceUsd) > BigInt(0)),
    { message: "Patamares devem ser únicos e crescentes; referência deve ser positiva." },
  );
export type AlertSettings = z.infer<typeof alertSettingsSchema>;
export type AlertFacts = {
  now: string;
  cycle: string;
  monthCostUsd: string | null;
  referenceUsd: string;
  balanceUsd: string | null;
  depletionDays: number | null;
  todayCostUsd: string | null;
  priorSevenAverageUsd: string | null;
  todayCalls: number;
  aiToRevenuePercent: string | null;
  noPositiveRevenue: boolean | null;
  unknownRequests: number;
  oldestUnreconciledHours: number | null;
  missingPricing: number;
  limitAttempts: number;
  collectionError?: boolean;
};
export type AlertCondition = {
  code: string;
  severity: "warning" | "critical";
  message: string;
  value: string | number | null;
};
export function alertConditions(f: AlertFacts, s: AlertSettings): AlertCondition[] {
  if (!s.enabled) return [];
  const out: AlertCondition[] = [];
  const add = (
    code: string,
    severity: AlertCondition["severity"],
    message: string,
    value: AlertCondition["value"],
  ) => out.push({ code, severity, message, value });
  const reference = parseMoney(s.referenceUsd ?? f.referenceUsd);
  if (f.monthCostUsd !== null && reference > BigInt(0))
    for (const threshold of s.thresholds)
      if (parseMoney(f.monthCostUsd) * BigInt(100) >= reference * BigInt(threshold))
        add(
          `budget_${threshold}`,
          threshold >= 90 ? "critical" : "warning",
          `Consumo do mês atingiu ${threshold}% do orçamento de referência.`,
          threshold,
        );
  if (f.balanceUsd === null)
    add(
      "credit_unknown",
      "critical",
      "Saldo utilizável desconhecido. Registre ou concilie os créditos.",
      null,
    );
  else if (
    parseMoney(f.balanceUsd) <= BigInt(0) ||
    (f.depletionDays !== null && f.depletionDays <= s.depletionDays)
  )
    add(
      "depletion",
      "critical",
      "Saldo disponível esgotado ou com esgotamento próximo.",
      f.depletionDays,
    );
  if (
    f.todayCostUsd !== null &&
    f.priorSevenAverageUsd !== null &&
    f.todayCalls >= s.anomalyMinimumCalls &&
    parseMoney(f.todayCostUsd) * BigInt(1000) >
      parseMoney(f.priorSevenAverageUsd) * BigInt(Math.round(s.anomalyMultiplier * 1000))
  )
    add(
      "anomaly",
      "warning",
      "Consumo diário acima do múltiplo configurado da média dos sete dias completos anteriores.",
      f.todayCostUsd,
    );
  if (f.noPositiveRevenue === true)
    add(
      "no_revenue",
      "warning",
      "Sem receita líquida positiva registrada no mês; percentual de IA indisponível.",
      null,
    );
  else if (f.noPositiveRevenue === null || f.aiToRevenuePercent === null)
    add(
      "revenue_unknown",
      "warning",
      "Relação IA/receita indisponível: confira câmbio, taxas e conciliação.",
      null,
    );
  else if (Number(f.aiToRevenuePercent) > s.revenuePercent)
    add(
      "revenue_ratio",
      "warning",
      "Custo de IA acima do percentual configurado da receita líquida no mês.",
      f.aiToRevenuePercent,
    );
  if (
    f.unknownRequests > s.unknownTolerance ||
    f.missingPricing > 0 ||
    (f.oldestUnreconciledHours !== null && f.oldestUnreconciledHours >= s.reconciliationHours) ||
    f.collectionError
  )
    add(
      "telemetry",
      "critical",
      "Telemetria incompleta, tarifa ausente, coleta com erro ou conciliação atrasada.",
      f.unknownRequests,
    );
  if (f.limitAttempts >= s.recurringPlanLimits)
    add(
      "plan_limits",
      "warning",
      "Tentativas recorrentes acima das cotas funcionais do plano hoje.",
      f.limitAttempts,
    );
  return out;
}
const cfg = (environment?: string) =>
  getAIBudgetConfig(environment ? { ...process.env, VERCEL_ENV: environment } : process.env);
const key = (...parts: string[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");
export async function alertOverview(environment?: string) {
  const config = cfg(environment);
  const db = getFirebaseAdminFirestore();
  const [settings, states, history, events] = await Promise.all([
    db.collection("aiAlertSettings").doc(config.namespace).get(),
    db.collection("aiAlerts").where("namespace", "==", config.namespace).limit(201).get(),
    db
      .collection("aiAlertSettingsHistory")
      .where("namespace", "==", config.namespace)
      .orderBy("revision", "desc")
      .limit(20)
      .get(),
    db
      .collection("aiAlertEvents")
      .where("namespace", "==", config.namespace)
      .orderBy("createdAt", "desc")
      .limit(50)
      .get(),
  ]);
  if (states.size > 200) throw new Error("ALERT_HISTORY_CAPACITY");
  return {
    environment: config.environment,
    settings: alertSettingsSchema.parse(settings.data()?.settings ?? {}),
    revision: Number(settings.data()?.revision ?? 0),
    events: events.docs.map((d) => {
      const e = d.data();
      return {
        code: String(e.code),
        message: String(e.message),
        firedAt: String(e.firedAt),
        severity: String(e.severity),
        cycle: String(e.cycle),
      };
    }),
    alerts: states.docs
      .map((d) => {
        const e = d.data();
        return {
          id: d.id,
          code: String(e.code),
          severity: String(e.severity),
          message: String(e.message),
          status: String(e.status),
          firedAt: String(e.firedAt),
          checkedAt: String(e.checkedAt),
          resolvedAt: e.resolvedAt ? String(e.resolvedAt) : null,
          cycle: String(e.cycle),
          occurrences: Number(e.occurrences),
          value: e.value as string | number | null,
        };
      })
      .sort((a, b) => b.firedAt.localeCompare(a.firedAt)),
    history: history.docs
      .map((d) => {
        const e = d.data();
        return {
          revision: Number(e.revision),
          at: String(e.at),
          actor: String(e.actor),
          settings: alertSettingsSchema.parse(e.settings),
        };
      })
      .sort((a, b) => b.revision - a.revision),
    limits: {
      enabled: config.enabled,
      totalUsd: moneyString(BigInt(config.total)),
      dailyUsd: moneyString(BigInt(config.day)),
      monthlyUsd: moneyString(BigInt(config.month)),
      perUserDailyUsd: moneyString(BigInt(config.userDay)),
      safetyUsd: moneyString(BigInt(config.safety)),
      creditEnforced: config.creditEnforced,
      maxConcurrent: config.maxConcurrent,
      maxConcurrentUser: config.maxConcurrentUser,
    },
  };
}
export async function saveAlertSettings(
  raw: unknown,
  actorUid: string,
  revision: number,
  environment?: string,
) {
  const settings = alertSettingsSchema.parse(raw);
  const config = cfg(environment);
  const db = getFirebaseAdminFirestore();
  const ref = db.collection("aiAlertSettings").doc(config.namespace);
  await db.runTransaction(async (tx) => {
    const old = (await tx.get(ref)).data();
    if (Number(old?.revision ?? 0) !== revision) throw new Error("SETTINGS_CONFLICT");
    const entry = {
      namespace: config.namespace,
      revision: revision + 1,
      settings,
      at: new Date().toISOString(),
      actor: getAITelemetryUserId(actorUid),
    };
    tx.set(ref, entry);
    tx.create(
      db.collection("aiAlertSettingsHistory").doc(`${config.namespace}-${revision + 1}`),
      entry,
    );
    tx.create(db.collection("adminAuditLogs").doc(randomUUID()), {
      action: "ai.alerts.settings",
      actorUid,
      targetType: "aiAlertSettings",
      targetId: config.namespace,
      before: old?.settings ?? null,
      after: settings,
      ...entry,
      createdAt: Timestamp.now(),
    });
  });
  return { revision: revision + 1 };
}
/** One document per condition; crossing history is append-only. Stable keys deduplicate concurrent runs. */
export async function persistAlertEvaluation(
  facts: AlertFacts,
  settings: AlertSettings,
  environment?: string,
) {
  const config = cfg(environment);
  const db = getFirebaseAdminFirestore();
  const conditions = alertConditions(facts, settings);
  const recorded = await db
    .collection("aiAlerts")
    .where("namespace", "==", config.namespace)
    .limit(201)
    .get();
  if (recorded.size > 200) throw new Error("ALERT_CAPACITY");
  const codes = new Set([
    ...settings.thresholds.map((n) => `budget_${n}`),
    "budget_50",
    "budget_75",
    "budget_90",
    "credit_unknown",
    "depletion",
    "anomaly",
    "no_revenue",
    "revenue_unknown",
    "revenue_ratio",
    "telemetry",
    "plan_limits",
    ...recorded.docs.map((d) => String(d.data().code)),
  ]);
  await db.runTransaction(async (tx) => {
    const current = (await tx.get(db.collection("aiAlertSettings").doc(config.namespace))).data();
    if (
      current &&
      JSON.stringify(alertSettingsSchema.parse(current.settings)) !== JSON.stringify(settings)
    )
      throw new Error("SETTINGS_CONFLICT");
    const refs = [...codes].map((code) => ({
      code,
      ref: db.collection("aiAlerts").doc(key(config.namespace, code)),
    }));
    const previous = await Promise.all(refs.map(({ ref }) => tx.get(ref)));
    refs.forEach(({ code, ref }, index) => {
      const old = previous[index].data();
      const condition = conditions.find((c) => c.code === code);
      const sameCycle = old?.cycle === facts.cycle;
      if (condition) {
        // Budget thresholds latch until a new funding/month cycle; other conditions rearm after resolution.
        const latch = code.startsWith("budget_") && sameCycle && old?.firedAt;
        const fire = !latch && (!sameCycle || !old || old.status === "resolved");
        const next = {
          ...condition,
          namespace: config.namespace,
          cycle: facts.cycle,
          status: old?.status === "acknowledged" && sameCycle && !fire ? "acknowledged" : "active",
          firedAt: fire ? facts.now : old.firedAt,
          checkedAt: facts.now,
          resolvedAt: null,
          occurrences: (old?.occurrences || 0) + (fire ? 1 : 0),
        };
        tx.set(ref, next);
        if (fire)
          tx.create(
            db
              .collection("aiAlertEvents")
              .doc(key(config.namespace, code, facts.cycle, String(next.occurrences))),
            { ...next, alertId: ref.id, createdAt: Timestamp.now() },
          );
      } else if (old && old.status !== "resolved")
        tx.set(ref, { ...old, status: "resolved", resolvedAt: facts.now, checkedAt: facts.now });
    });
  });
  return conditions;
}
export async function acknowledgeAlert(id: string, actorUid: string, environment?: string) {
  const config = cfg(environment);
  const db = getFirebaseAdminFirestore();
  const ref = db.collection("aiAlerts").doc(id);
  await db.runTransaction(async (tx) => {
    const old = (await tx.get(ref)).data();
    if (!old || old.namespace !== config.namespace) throw new Error("ALERT_NOT_FOUND");
    if (old.status !== "active") return;
    tx.update(ref, {
      status: "acknowledged",
      acknowledgedAt: new Date().toISOString(),
      acknowledgedBy: getAITelemetryUserId(actorUid),
    });
    tx.create(db.collection("adminAuditLogs").doc(randomUUID()), {
      action: "ai.alerts.acknowledge",
      actorUid,
      targetType: "aiAlert",
      targetId: id,
      before: { status: "active" },
      after: { status: "acknowledged" },
      actor: getAITelemetryUserId(actorUid),
      alertId: id,
      namespace: config.namespace,
      createdAt: Timestamp.now(),
    });
  });
}
/** Record blocked requests separately from billable usage. Repeated request IDs count once. */
export async function recordPlanLimit(
  uid: string,
  kind: "shifts" | "chat",
  requestId: string,
  gameId = "",
) {
  const config = cfg();
  const db = getFirebaseAdminFirestore();
  const ref = db
    .collection("aiPlanLimitEvents")
    .doc(key(config.namespace, uid, kind, requestId, gameId));
  await db.runTransaction(async (tx) => {
    const old = await tx.get(ref);
    if (old.exists) return;
    tx.create(ref, {
      environment: config.environment,
      project: config.project,
      userId: getAITelemetryUserId(uid),
      kind,
      gameId,
      createdAt: Timestamp.now(),
      expiresAt: Timestamp.fromMillis(Date.now() + 30 * 86400000),
    });
  });
}

export async function recordAlertCollectionFailure(environment?: string) {
  const config = cfg(environment);
  const db = getFirebaseAdminFirestore();
  const ref = db.collection("aiAlerts").doc(key(config.namespace, "telemetry"));
  await db.runTransaction(async (tx) => {
    const old = (await tx.get(ref)).data();
    const fire = !old || old.status === "resolved";
    const at = new Date().toISOString();
    const next = {
      namespace: config.namespace,
      code: "telemetry",
      severity: "critical",
      message:
        "Falha ao coletar dados para os alertas; última avaliação não representa o estado atual.",
      status: !fire && old?.status === "acknowledged" ? "acknowledged" : "active",
      checkedAt: at,
      firedAt: fire ? at : old.firedAt,
      cycle: old?.cycle || at.slice(0, 7),
      resolvedAt: null,
      value: null,
      occurrences: (old?.occurrences || 0) + (fire ? 1 : 0),
    };
    tx.set(ref, next);
    if (fire)
      tx.create(db.collection("aiAlertEvents").doc(key(config.namespace, "telemetry", at)), {
        ...next,
        createdAt: Timestamp.now(),
      });
  });
}
export type AlertOverview = Awaited<ReturnType<typeof alertOverview>>;
