import "server-only";
import { Timestamp, type DocumentData } from "firebase-admin/firestore";
import { z } from "zod";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { getAIBudgetConfig, getAITelemetryUserId } from "./instrumentation";
import { eventCostUnits } from "@/core/finance/openai-reconciliation";
import { moneyString, parseMoney } from "@/core/finance/money";
import { financialSummary, type FinanceReportData } from "@/core/finance/summary-service";

import type { AlertFacts } from "./alert-service";
import { createHash } from "node:crypto";
import { complementaryCharts } from "./complementary-charts";

const dayMs = 86400000;
export const usageFiltersSchema = z
  .object({
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
    granularity: z.enum(["day", "week", "month"]).default("day"),
    plan: z.enum(["all", "free", "pro_monthly", "pro_annual", "pro_unknown"]).default("all"),
    feature: z.enum(["all", "chat", "diagnosis", "local", "exams"]).default("all"),
    specialty: z.string().max(100).default(""),
    model: z.string().max(100).default(""),
    user: z
      .string()
      .regex(/^([a-f0-9]{64})?$/)
      .default(""),
    caseId: z
      .string()
      .regex(/^[\w-]{0,100}$/)
      .default(""),
    gameId: z
      .string()
      .regex(/^[\w-]{0,100}$/)
      .default(""),
    status: z
      .string()
      .regex(/^[\w-]{0,40}$/)
      .default(""),
    basis: z.enum(["cash", "accrual"]).default("accrual"),
    environment: z.enum(["production", "preview", "development", "test"]).optional(),
    providerEnvironment: z.enum(["production", "sandbox"]).default("production"),
    fxEntryId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    rankingPage: z.coerce.number().int().min(1).max(1000).default(1),
    sort: z.enum(["cost", "calls", "games"]).default("cost"),
    direction: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict()
  .refine(
    (v) =>
      Date.parse(v.from) < Date.parse(v.to) &&
      Date.parse(v.to) <= Date.now() &&
      Date.parse(v.to) - Date.parse(v.from) <= 366 * dayMs,
    { message: "Selecione até 366 dias, sem datas futuras." },
  );
export type UsageFilters = z.infer<typeof usageFiltersSchema>;
export const planKeys = ["free", "pro_monthly", "pro_annual", "pro_unknown", "unknown"] as const;
export type PlanKey = (typeof planKeys)[number];
export function recordedPlan(data: DocumentData): PlanKey {
  return data.planAtTime === "free"
    ? "free"
    : data.planAtTime !== "pro"
      ? "unknown"
      : data.billingCycleAtTime === "monthly"
        ? "pro_monthly"
        : data.billingCycleAtTime === "annual"
          ? "pro_annual"
          : "pro_unknown";
}
const instant = (v: unknown): number | null =>
  v instanceof Timestamp
    ? v.toMillis()
    : typeof v === "string" && Number.isFinite(Date.parse(v))
      ? Date.parse(v)
      : null;
const safe = (v: unknown) => (typeof v === "string" ? v : "");
const number = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
export function bucketKey(at: number, granularity: UsageFilters["granularity"]) {
  const local = new Date(at - 3 * 3600000);
  if (granularity === "month") return local.toISOString().slice(0, 7);
  if (granularity === "week") local.setUTCDate(local.getUTCDate() - ((local.getUTCDay() + 6) % 7));
  return local.toISOString().slice(0, 10);
}
export function usageEvent(id: string, data: DocumentData) {
  const notSent = data.generationSent === false;
  const tokens = (key: string) => (notSent ? 0 : number(data.usage?.[key]));
  const units = eventCostUnits(data);
  return {
    id,
    at: instant(data.createdAt) ?? 0,
    user: safe(data.userId),
    gameId: safe(data.gameId),
    caseId: safe(data.caseId),
    specialty: safe(data.specialty),
    plan: recordedPlan(data),
    feature: safe(data.feature),
    source: safe(data.processingSource),
    model: safe(data.modelReturned) || safe(data.modelRequested),
    status: safe(data.status) || safe(data.phase),
    phase: safe(data.phase),
    attempt: safe(data.attemptId),
    logicalId: safe(data.logicalRequestId) || id,
    sent: data.generationSent === true,
    uncertain:
      data.provider === "openai" && (data.phase === "dispatching" || data.generationSent === null),
    latency: number(data.latencyMs),
    input: tokens("inputTokens"),
    output: tokens("outputTokens"),
    cache: tokens("cachedInputTokens"),
    cacheWrite: tokens("cacheWriteTokens"),
    reasoning: tokens("reasoningTokens"),
    cost: units === null ? null : moneyString(units),
  };
}
type Event = ReturnType<typeof usageEvent>;
export type AnalyticsGame = {
  id: string;
  at: number;
  completedAt: number | null;
  user: string;
  plan: PlanKey;
  caseId: string;
  specialty: string;
  completed: boolean;
};
function matches(e: Event, f: UsageFilters) {
  return (
    e.at >= Date.parse(f.from) &&
    e.at < Date.parse(f.to) &&
    (f.plan === "all" || e.plan === f.plan) &&
    (!f.specialty || e.specialty === f.specialty) &&
    (!f.model || e.model === f.model) &&
    (!f.user || e.user === f.user) &&
    (!f.caseId || e.caseId === f.caseId) &&
    (!f.gameId || e.gameId === f.gameId) &&
    (!f.status || e.status === f.status) &&
    (f.feature === "all" || f.feature === "local"
      ? f.feature === "all" || e.source === "local"
      : e.feature === f.feature)
  );
}
function metrics(events: Event[]) {
  const subtotal = events.reduce(
    (n, e) => n + (e.cost === null ? BigInt(0) : parseMoney(e.cost)),
    BigInt(0),
  );
  const unknown = events.filter((e) => e.cost === null).length;
  const sum = (key: "input" | "output" | "cache" | "cacheWrite" | "reasoning") =>
    events.some((e) => e[key] === null) ? null : events.reduce((n, e) => n + e[key]!, 0);
  return {
    cost: unknown ? null : moneyString(subtotal),
    knownCost: moneyString(subtotal),
    unknown,
    calls: events.filter((e) => e.sent).length,
    uncertainAttempts: events.filter((e) => e.uncertain).length,
    successes: events.filter((e) => e.sent && e.status === "success").length,
    errors: events.filter(
      (e) =>
        e.sent && ["error", "timeout", "incomplete", "refused", "interrupted"].includes(e.status),
    ).length,
    logicalCalls: new Set(events.filter((e) => e.source === "ai").map((e) => e.logicalId)).size,
    input: sum("input"),
    output: sum("output"),
    cache: sum("cache"),
    cacheWrite: sum("cacheWrite"),
    reasoning: sum("reasoning"),
    localAvoided: events.filter((e) => e.source === "local").length,
  };
}
const divide = (value: string | null, n: number) =>
  value !== null && n > 0 ? moneyString(parseMoney(value) / BigInt(n)) : null;
export function aggregateUsage(all: Event[], games: AnalyticsGame[], f: UsageFilters) {
  const events = all.filter((e) => matches(e, f));
  const cohort = games.filter(
    (g) =>
      g.at >= Date.parse(f.from) &&
      g.at < Date.parse(f.to) &&
      (f.plan === "all" || g.plan === f.plan) &&
      (!f.specialty || g.specialty === f.specialty) &&
      (!f.user || g.user === f.user) &&
      (!f.caseId || g.caseId === f.caseId) &&
      (!f.gameId || g.id === f.gameId) &&
      (!(f.model || f.status || f.feature !== "all") || events.some((e) => e.gameId === g.id)),
  );
  const completed = cohort.filter(
    (g) => g.completed && g.completedAt !== null && g.completedAt < Date.parse(f.to),
  );
  const cohortEvents = events.filter((e) => completed.some((g) => g.id === e.gameId));
  const activeUsers = new Set(cohort.map((g) => g.user));
  const kpis = metrics(events);
  const points = new Map<string, Event[]>();
  for (
    let at = Math.floor((Date.parse(f.from) - 3 * 3600000) / dayMs) * dayMs + 3 * 3600000;
    at < Date.parse(f.to);
    at = Math.min(at + dayMs, Date.parse(f.to))
  )
    points.set(bucketKey(at, f.granularity), []);
  for (const e of events) {
    const key = bucketKey(e.at, f.granularity);
    points.set(key, [...(points.get(key) || []), e]);
  }
  const timeline = [...points]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, rows]) => ({
      period,
      total: rows.length ? metrics(rows).cost : null,
      ...Object.fromEntries(
        planKeys.map((plan) => {
          const selected = rows.filter((e) => e.plan === plan);
          return [plan, selected.length ? metrics(selected).cost : null];
        }),
      ),
    }));
  const plans = planKeys.map((plan) => {
    const rows = events.filter((e) => e.plan === plan);
    const ownGames = cohort.filter((g) => g.plan === plan);
    const done = completed.filter((g) => g.plan === plan);
    const costs = metrics(rows);
    const gameCost = metrics(rows.filter((e) => done.some((g) => g.id === e.gameId)));
    return {
      plan,
      ...costs,
      activeUsers: new Set(ownGames.map((g) => g.user)).size,
      started: ownGames.length,
      completed: done.length,
      perUser: divide(costs.cost, new Set(ownGames.map((g) => g.user)).size),
      perGame: divide(gameCost.cost, done.length),
    };
  });
  const users = [...new Set([...events.map((e) => e.user), ...cohort.map((g) => g.user)])]
    .filter(Boolean)
    .map((user) => {
      const rows = events.filter((e) => e.user === user);
      const ownGames = cohort.filter((g) => g.user === user);
      return {
        user,
        plans: [...new Set([...rows.map((e) => e.plan), ...ownGames.map((g) => g.plan)])],
        ...metrics(rows),
        started: ownGames.length,
        completed: completed.filter((g) => g.user === user).length,
      };
    });
  users.sort((a, b) => {
    const av =
      f.sort === "cost"
        ? a.cost === null
          ? null
          : parseMoney(a.cost)
        : BigInt(f.sort === "calls" ? a.calls : a.started);
    const bv =
      f.sort === "cost"
        ? b.cost === null
          ? null
          : parseMoney(b.cost)
        : BigInt(f.sort === "calls" ? b.calls : b.started);
    return av === null
      ? bv === null
        ? a.user.localeCompare(b.user)
        : 1
      : bv === null
        ? -1
        : av === bv
          ? a.user.localeCompare(b.user)
          : (av < bv ? -1 : 1) * (f.direction === "asc" ? 1 : -1);
  });
  const detailGames = cohort
    .filter((g) => !f.user || g.user === f.user)
    .map((g) => ({ ...g, ...metrics(events.filter((e) => e.gameId === g.id)) }));
  return {
    complements: complementaryCharts(events, cohort, points, f),
    kpis: {
      ...kpis,
      activeUsers: activeUsers.size,
      started: cohort.length,
      completed: completed.length,
      incomplete: cohort.length - completed.length,
      perUser: divide(kpis.cost, activeUsers.size),
      perCompletedGame: divide(metrics(cohortEvents).cost, completed.length),
      savingsUsd: null,
    },
    timeline,
    plans,
    ranking: {
      total: users.length,
      pages: Math.max(1, Math.ceil(users.length / 20)),
      rows: users.slice((f.rankingPage - 1) * 20, f.rankingPage * 20),
    },
    history: {
      total: events.length,
      pages: Math.max(1, Math.ceil(events.length / 20)),
      rows: [...events]
        .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
        .slice((f.page - 1) * 20, f.page * 20),
    },
    games: { total: detailGames.length, rows: f.user || f.gameId ? detailGames.slice(0, 100) : [] },
  };
}

/** Bounded reads: fail visibly rather than report a silently truncated total. No provider requests. */
export async function usageDashboard(
  raw: unknown,
  options?: { exportAll?: boolean; alertContext?: boolean },
) {
  const filters = usageFiltersSchema.parse(raw);
  const config = getAIBudgetConfig(
    filters.environment ? { ...process.env, VERCEL_ENV: filters.environment } : process.env,
  );
  const db = getFirebaseAdminFirestore();
  const now = Date.now();
  const today = bucketKey(now, "day");
  const monthStart = Date.parse(`${today.slice(0, 7)}-01T00:00:00-03:00`);
  const start = Math.min(Date.parse(filters.from), monthStart - 30 * dayMs);
  async function bounded(name: string, field: string, value: string) {
    const result = await db.collection(name).where(field, "==", value).limit(10001).get();
    if (result.size > 10000) throw new Error("REPORT_CAPACITY");
    return result.docs.map((d) => d.data());
  }
  async function range(name: string, field: string): Promise<(DocumentData & { _id: string })[]> {
    const result = await db
      .collection(name)
      .where(field, ">=", Timestamp.fromMillis(start))
      .where(field, "<", Timestamp.fromMillis(now))
      .limit(10001)
      .get();
    if (result.size > 10000) throw new Error("REPORT_CAPACITY");
    return result.docs.map((d) => ({ ...d.data(), _id: d.id }));
  }
  const [rawEvents, rawGames, payments, entries, reconciliations, account, budget] =
    await Promise.all([
      range("aiUsageEvents", "createdAt"),
      range("gameSessions", "startedAt"),
      bounded("financePayments", "environment", config.environment),
      bounded("financeLedger", "namespace", config.namespace),
      bounded("aiFinanceReconciliations", "namespace", config.namespace),
      db.collection("aiCreditAccounts").doc(config.namespace).get(),
      db.collection("aiBudgets").doc(`${config.namespace}-total`).get(),
    ]);
  const scoped = rawEvents.filter(
    (e) => e.environment === config.environment && e.project === config.project,
  );
  const events = scoped.map((e) => usageEvent(e._id, e));
  const games: AnalyticsGame[] = rawGames
    .filter(
      (g) =>
        (g.environment === config.environment && g.project === config.project) ||
        (!g.environment && scoped.some((e) => e.gameId === g._id)),
    )
    .map((g) => ({
      id: g._id,
      at: instant(g.startedAt) ?? 0,
      completedAt: instant(g.completedAt),
      user: typeof g.uid === "string" ? getAITelemetryUserId(g.uid) : "",
      plan: recordedPlan(g),
      specialty: safe(g.specialty),
      caseId: safe(g.caseId),
      completed: g.status === "completed",
    }));
  const source: FinanceReportData = {
    events: scoped,
    payments,
    entries,
    reconciliations,
    account: account.data(),
    totalBudget: budget.data(),
    config,
  };
  const financeInput = {
    basis: filters.basis,
    providerEnvironment: filters.providerEnvironment,
    ...(filters.fxEntryId ? { fxEntryId: filters.fxEntryId } : {}),
  };
  const [todayFinance, monthFinance] = await Promise.all([
    financialSummary(
      { ...financeInput, from: `${today}T00:00:00-03:00`, to: new Date(now).toISOString() },
      source,
    ),
    financialSummary(
      {
        ...financeInput,
        from: new Date(monthStart).toISOString(),
        to: new Date(now).toISOString(),
      },
      source,
    ),
  ]);
  const financial = [];
  const localStart = new Date(Date.parse(filters.from) - 3 * 3600000);
  let cursor = Date.UTC(localStart.getUTCFullYear(), localStart.getUTCMonth(), 1, 3);
  while (cursor < Date.parse(filters.to)) {
    const date = new Date(cursor);
    const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1, 3);
    const report = await financialSummary(
      {
        ...financeInput,
        from: new Date(Math.max(cursor, Date.parse(filters.from))).toISOString(),
        to: new Date(Math.min(next, Date.parse(filters.to))).toISOString(),
      },
      source,
    );
    const revenue = moneyString(
      parseMoney(report.revenueBrl.gross) - parseMoney(report.revenueBrl.refunds),
    );
    const other =
      report.revenueBrl.paymentFees === null
        ? null
        : moneyString(parseMoney(report.expensesBrl) + parseMoney(report.revenueBrl.paymentFees));
    const ai = filters.basis === "cash" ? report.ai.cashTopupsBrl : report.ai.totalBrl;
    const expenses =
      other === null || ai === null ? null : moneyString(parseMoney(other) + parseMoney(ai));
    financial.push({
      period: new Date(cursor - 3 * 3600000).toISOString().slice(0, 7),
      revenue,
      ai,
      other,
      expenses,
      balance: report.contributionBrl,
      quality: report.dataQuality,
    });
    cursor = next;
  }
  const completedDays = Number(today.slice(8)) - 1;
  const completedEvents = events.filter(
    (e) => e.at >= monthStart && e.at < Date.parse(`${today}T00:00:00-03:00`),
  );
  const activeDays = new Set(completedEvents.map((e) => bucketKey(e.at, "day"))).size;
  const unknown = completedEvents.some((e) => e.cost === null);
  const spent = monthFinance.ai.totalUsd;
  const completedFinance =
    completedDays > 0
      ? await financialSummary(
          {
            ...financeInput,
            from: new Date(monthStart).toISOString(),
            to: `${today}T00:00:00-03:00`,
          },
          source,
        )
      : null;
  const average =
    completedDays >= 3 && activeDays >= 3 && !unknown && monthFinance.ai.unknownRequests === 0
      ? divide(completedFinance?.ai.totalUsd ?? null, completedDays)
      : null;
  const daysInMonth = new Date(
    Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0),
  ).getUTCDate();
  const forecast =
    spent !== null && average !== null
      ? moneyString(
          parseMoney(spent) + parseMoney(average) * BigInt(daysInMonth - completedDays - 1),
        )
      : null;
  const available = monthFinance.credit.availableAfterReservationsUsd;
  const depletionDays =
    available !== null && average !== null && parseMoney(average) > BigInt(0)
      ? Number((parseMoney(available) * BigInt(100)) / parseMoney(average)) / 100
      : null;
  let alertContext: AlertFacts | undefined;
  if (options?.alertContext) {
    const midnight = Date.parse(`${today}T00:00:00-03:00`);
    const days = await Promise.all(
      Array.from({ length: 7 }, async (_, i) => {
        const from = midnight - (i + 1) * dayMs;
        const to = from + dayMs;
        const covered = events.some((e) => e.sent && e.at >= from && e.at < to);
        const value = await financialSummary(
          { ...financeInput, from: new Date(from).toISOString(), to: new Date(to).toISOString() },
          source,
        );
        return covered ? value.ai.totalUsd : null;
      }),
    );
    const priorAverage = days.some((d) => d === null)
      ? null
      : moneyString(days.reduce((n, d) => n + parseMoney(d!), BigInt(0)) / BigInt(7));
    const limits = await db
      .collection("aiPlanLimitEvents")
      .where("createdAt", ">=", Timestamp.fromMillis(midnight))
      .where("createdAt", "<", Timestamp.fromMillis(now))
      .limit(1001)
      .get();
    if (limits.size > 1000) throw new Error("REPORT_CAPACITY");
    const oldest = events
      .filter(
        (e) =>
          e.sent &&
          e.at < midnight - 2 * dayMs &&
          !reconciliations.some(
            (r) =>
              r.day === new Date(e.at).toISOString().slice(0, 10) && r.status !== "provisional",
          ),
      )
      .map((e) => e.at);
    const fundingVersion = createHash("sha256")
      .update(
        entries
          .filter(
            (e) =>
              e.kind === "topup" || (e.kind === "credit_adjustment" && e.direction === "credit"),
          )
          .map((e) => String(e.id))
          .sort()
          .join(",") || "unregistered",
      )
      .digest("hex")
      .slice(0, 16);
    alertContext = {
      now: new Date(now).toISOString(),
      cycle: `${today.slice(0, 7)}-${fundingVersion}`,
      monthCostUsd: monthFinance.ai.totalUsd,
      referenceUsd: moneyString(
        BigInt(config.month) > BigInt(0) ? BigInt(config.month) : BigInt(config.total),
      ),
      balanceUsd: available,
      depletionDays,
      todayCostUsd: todayFinance.ai.totalUsd,
      priorSevenAverageUsd: priorAverage,
      todayCalls: events.filter((e) => e.sent && e.at >= midnight).length,
      aiToRevenuePercent: monthFinance.aiToNetRevenuePercent,
      noPositiveRevenue: monthFinance.noPositiveRevenue,
      unknownRequests: scoped.filter((e) => e.provider === "openai" && eventCostUnits(e) === null)
        .length,
      oldestUnreconciledHours: oldest.length ? (now - Math.min(...oldest)) / 3600000 : null,
      missingPricing: scoped.filter((e) =>
        ["pricing_not_found", "context_tier_not_supported"].includes(e.cost?.reason),
      ).length,
      limitAttempts: limits.docs.filter(
        (d) => d.data().environment === config.environment && d.data().project === config.project,
      ).length,
    };
  }
  const report = aggregateUsage(events, games, filters);
  const exportRows = options?.exportAll
    ? events
        .filter((e) => matches(e, filters))
        .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
    : undefined;
  return {
    ...report,
    ...(alertContext ? { alertContext } : {}),
    ...(exportRows ? { exportRows } : {}),
    filters,
    environment: config.environment,
    project: config.project,
    updatedAt: new Date(now).toISOString(),
    creditHistory: entries
      .filter((e) => ["topup", "credit_adjustment", "credit_expiration"].includes(e.kind))
      .map((e) => ({
        id: String(e.id),
        kind: String(e.kind),
        at: String(e.occurredAt),
        amountUsd: String(e.amountUsd),
        paidBrlCents: typeof e.paidBrlCents === "number" ? e.paidBrlCents : null,
        direction: safe(e.direction),
      }))
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 100),
    global: {
      today: todayFinance.ai,
      month: monthFinance.ai,
      credit: monthFinance.credit,
      lastReconciledAt:
        reconciliations
          .map((r) => safe(r.observedAt))
          .filter(Boolean)
          .sort()
          .at(-1) ?? null,
      forecastUsd: forecast,
      depletionDays,
      averageDailyUsd: average,
      referenceBudgetUsd: moneyString(BigInt(config.total)),
      budgetPercent:
        BigInt(config.total) > BigInt(0) && monthFinance.credit.balanceUsd !== null
          ? Number(
              (parseMoney(monthFinance.credit.balanceUsd) * BigInt(10000)) / BigInt(config.total),
            ) / 100
          : null,
    },
    financial,
    options: {
      specialties: [...new Set(events.map((e) => e.specialty))].filter(Boolean).sort(),
      models: [...new Set(events.map((e) => e.model))].filter(Boolean).sort(),
      statuses: [...new Set(events.map((e) => e.status))].filter(Boolean).sort(),
      fx: entries
        .filter((e) => e.kind === "fx_rate")
        .map((e) => ({
          id: String(e.id),
          rate: String(e.usdBrl),
          quality: String(e.quality),
          at: String(e.occurredAt),
        })),
    },
    quality: {
      coverage: "recorded_data_only",
      noClinicalText: true,
      missingGamePlan: games.filter((g) => g.plan === "unknown").length,
      legacyGamesExcluded: rawGames.filter(
        (g) => !g.environment && !scoped.some((e) => e.gameId === g._id),
      ).length,
      uninstrumentedFeatures: ["exams"],
      financialScope: "global_project",
      datasetLimit: 10000,
      gamesDetailLimit: 100,
      capturedAt: new Date(now).toISOString(),
      fx: monthFinance.ai.fx,
    },
    units: { currency: "USD", tokens: "input_plus_output_cache_and_reasoning_are_subsets" },
  };
}
export type UsageDashboard = Awaited<ReturnType<typeof usageDashboard>>;
