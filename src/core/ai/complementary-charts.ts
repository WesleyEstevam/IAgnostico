import "server-only";
import type { AnalyticsGame, UsageFilters } from "./analytics-service";
import { moneyString, parseMoney } from "@/core/finance/money";
export type UsageRow = {
  id: string;
  at: number;
  user: string;
  gameId: string;
  caseId: string;
  specialty: string;
  plan: string;
  feature: string;
  source: string;
  model: string;
  status: string;
  phase: string;
  attempt: string;
  logicalId: string;
  sent: boolean;
  uncertain: boolean;
  latency: number | null;
  input: number | null;
  output: number | null;
  cache: number | null;
  cacheWrite: number | null;
  reasoning: number | null;
  cost: string | null;
};
const cost = (rows: UsageRow[]) =>
  rows.some((e) => e.cost === null)
    ? null
    : moneyString(rows.reduce((n, e) => n + parseMoney(e.cost!), BigInt(0)));
const sum = (rows: UsageRow[], key: "input" | "output" | "cache" | "cacheWrite" | "reasoning") =>
  rows.length === 0 || rows.some((e) => e[key] === null)
    ? null
    : String(rows.reduce((n, e) => n + e[key]!, 0));
const percentile = (values: number[], percent: number) =>
  values.length ? [...values].sort((a, b) => a - b)[Math.ceil(percent * values.length) - 1] : null;
export function complementaryCharts(
  events: UsageRow[],
  cohort: AnalyticsGame[],
  groups: Map<string, UsageRow[]>,
  filters: UsageFilters,
) {
  const breakdown = ["chat", "diagnosis", "other", "local", "exams"].map((feature) => {
    const rows = events.filter((e) =>
      feature === "local"
        ? e.source === "local"
        : feature === "other"
          ? !["chat", "diagnosis", "exams"].includes(e.feature) && e.source !== "local"
          : e.feature === feature && e.source !== "local",
    );
    return {
      feature,
      count: rows.length,
      cost: cost(rows),
      unknown: rows.filter((e) => e.cost === null).length,
    };
  });
  const completeCost = cost(events);
  const denominator = completeCost === null ? null : parseMoney(completeCost);
  const functional = breakdown.map((r) => ({
    ...r,
    percent:
      denominator !== null && denominator > BigInt(0) && r.cost !== null
        ? Number((parseMoney(r.cost) * BigInt(100000000)) / denominator) / 1000000
        : null,
  }));
  const tokens = [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, rows]) => ({
      period,
      input: sum(rows, "input"),
      output: sum(rows, "output"),
      cache: sum(rows, "cache"),
      cacheWrite: sum(rows, "cacheWrite"),
      reasoning: sum(rows, "reasoning"),
    }));
  const diagnoses = events.filter((e) => e.feature === "diagnosis");
  const local = diagnoses.filter((e) => e.source === "local" && e.status === "local").length;
  const ai = diagnoses.filter((e) => e.source === "ai" && e.status === "success").length;
  const pending = diagnoses.filter((e) =>
    ["reserved", "dispatching", "pending"].includes(e.phase),
  ).length;
  const failed = diagnoses.length - local - ai - pending;
  const completed = local + ai;
  const specialties = [
    ...new Set([...events.map((e) => e.specialty), ...cohort.map((g) => g.specialty)]),
  ]
    .map((specialty) => {
      const rows = events.filter((e) => e.specialty === specialty);
      const games = cohort.filter((g) => g.specialty === specialty);
      const done = games.filter(
        (g) => g.completed && g.completedAt !== null && g.completedAt < Date.parse(filters.to),
      );
      const gameCost = cost(rows.filter((e) => done.some((g) => g.id === e.gameId)));
      return {
        specialty: specialty || "Não registrada",
        cost: cost(rows),
        knownCost: moneyString(
          rows.reduce((n, e) => n + (e.cost === null ? BigInt(0) : parseMoney(e.cost)), BigInt(0)),
        ),
        started: games.length,
        completed: done.length,
        perGame:
          gameCost !== null && done.length > 0
            ? moneyString(parseMoney(gameCost) / BigInt(done.length))
            : null,
      };
    })
    .sort((a, b) =>
      a.cost === null
        ? b.cost === null
          ? a.specialty.localeCompare(b.specialty)
          : 1
        : b.cost === null
          ? -1
          : parseMoney(a.cost) === parseMoney(b.cost)
            ? a.specialty.localeCompare(b.specialty)
            : parseMoney(a.cost) > parseMoney(b.cost)
              ? -1
              : 1,
    );
  const performance = [...new Set(events.filter((e) => e.source === "ai").map((e) => e.model))].map(
    (model) => {
      const rows = events.filter((e) => e.source === "ai" && e.model === model);
      const sent = rows.filter((e) => e.sent);
      const errors = sent.filter((e) =>
        ["error", "timeout", "incomplete", "refused", "interrupted"].includes(e.status),
      ).length;
      const latencies = sent.filter((e) => e.latency !== null).map((e) => e.latency!);
      const logical = new Set(sent.map((e) => e.logicalId)).size;
      return {
        model: model || "Não registrado",
        calls: sent.length,
        uncertain: rows.filter((e) => e.uncertain).length,
        p50: percentile(latencies, 0.5),
        p95: percentile(latencies, 0.95),
        measuredLatency: latencies.length,
        errors,
        errorPercent: sent.length ? (errors * 100) / sent.length : null,
        additionalAttempts: Math.max(0, sent.length - logical),
      };
    },
  );
  return {
    functional,
    tokens,
    diagnoses: {
      local,
      ai,
      pending,
      failed,
      completed,
      localPercent: completed ? (local * 100) / completed : null,
      aiPercent: completed ? (ai * 100) / completed : null,
      avoidedCalls: local,
      savingsUsd: null,
    },
    specialties,
    performance,
  };
}
