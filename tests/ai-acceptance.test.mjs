import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { runtime } from "./ai-test-runtime.mjs";
import { database, Timestamp, now } from "./ai-firestore-fixture.mjs";
const instant = "2026-11-28T11:59:00Z";
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function harness({ role = "superadmin", pro = false, env = {}, origin = true } = {}) {
  const db = database();
  const calls = [];
  const caseData = {
    patient: { name: "Fictício", age: 30 },
    specialty: "clinica-geral",
    setting: "Ambulatório",
    summary: "Caso fictício",
    diagnosis: "pneumonia",
    diagnosisAliases: ["pneumonia"],
    partialDiagnosisAliases: [],
    exams: [],
    initialMessages: [],
    durationSeconds: 480,
  };
  db.docs.set("users/staff", { role });
  db.docs.set("users/player", { plan: pro ? "pro" : "free" });
  db.docs.set("gameSessions/game", {
    uid: "player",
    caseId: "case",
    specialty: "clinica-geral",
    status: "active",
    startedAt: Timestamp.now(),
    chatMessageCount: 0,
    chatMessages: [],
  });
  db.docs.set("clinicalCases/case", caseData);
  const load = runtime({
    env: {
      OPENAI_API_KEY: "fake-private-key",
      OPENAI_PROJECT_ID: "test_project",
      AI_CREDIT_ENFORCED: "false",
      AI_BUDGET_ENABLED: "true",
      AI_BUDGET_TOTAL_USD: "10",
      AI_BUDGET_DAILY_USD: "10",
      AI_BUDGET_MONTHLY_USD: "10",
      AI_BUDGET_USER_DAILY_USD: "10",
      ...env,
    },
    fetch: async (url, init) => {
      calls.push(url); // Other requests may have unrelated transactions active concurrently.
      const body = JSON.parse(init.body);
      const text = body.text ? '{"evaluation":"correct"}' : "A dor começou ontem.";
      return new Response(
        JSON.stringify(
          url.endsWith("input_tokens")
            ? { input_tokens: 1000 }
            : {
                id: "resp_fake",
                model: "gpt-6-luna",
                service_tier: "default",
                status: "completed",
                output: [
                  { type: "message", role: "assistant", content: [{ type: "output_text", text }] },
                ],
                usage: {
                  input_tokens: 1000,
                  input_tokens_details: { cached_tokens: 200, cache_write_tokens: 0 },
                  output_tokens: 100,
                  output_tokens_details: { reasoning_tokens: 30 },
                  total_tokens: 1100,
                },
              },
        ),
        { headers: { "x-request-id": "fake-request" } },
      );
    },
    mocks: {
      "firebase-admin/firestore": {
        Timestamp,
        FieldValue: {
          serverTimestamp: () => Timestamp.now(),
          delete: () => ({ op: "delete" }),
          arrayUnion: (...values) => ({ op: "union", values }),
        },
      },
      "@/infrastructure/firebase/admin": { getFirebaseAdminFirestore: () => db },
      "@/infrastructure/firebase/session": {
        getCurrentFirebaseUser: async () => (role === null ? null : { uid: "staff" }),
      },
      "@/shared/security/request-origin": { isAllowedRequestOrigin: () => origin },
      "@/core/payments/billing-service": {
        hasActiveProAccess: async (uid) => db.docs.get(`users/${uid}`)?.plan === "pro",
        getTelemetryBillingCycle: async () => "monthly",
      },
      "@/core/admin/plan-admin-service": { getPlanShiftLimits: async () => ({ free: 3, pro: 10 }) },
      "@/core/cases/clinical-case-service": {
        ClinicalCaseNotFoundError: class extends Error {},
        selectPublishedCase: async () => ({ id: "case", data: () => caseData }),
      },
      "./clinical-case-service": { resolveClinicalCaseId: (id) => id },
      "next/server": {
        NextResponse: {
          json: (body, options = {}) => ({
            body,
            status: options.status || 200,
            headers: options.headers,
          }),
        },
      },
    },
  });
  const ai = load("src/core/ai/instrumentation.ts");
  const config = ai.getAIBudgetConfig();
  const analytics = load("src/core/ai/analytics-service.ts");
  const alerts = load("src/core/ai/alert-service.ts");
  return {
    db,
    load,
    calls,
    ai,
    config,
    analytics,
    alerts,
    settings: alerts.alertSettingsSchema.parse({}),
    filter: (extra = {}) =>
      analytics.usageFiltersSchema.parse({
        from: "2026-11-01T03:00:00Z",
        to: new Date(now).toISOString(),
        ...extra,
      }),
    events: () =>
      [...db.docs]
        .filter(([p]) => p.startsWith("aiUsageEvents/"))
        .map(([id, value]) => analytics.usageEvent(id.split("/")[1], value)),
  };
}
const raw = (i = 0, extra = {}) => ({
  project: "test_project",
  environment: "development",
  userId: "a".repeat(64),
  gameId: "game",
  caseId: "case",
  specialty: "clinica-geral",
  createdAt: Timestamp.fromMillis(Date.parse(instant) - i * 1000),
  planAtTime: "free",
  feature: "chat",
  provider: "openai",
  processingSource: "ai",
  generationSent: true,
  logicalRequestId: `logical-${i}`,
  attemptId: `attempt-${i}`,
  modelReturned: "gpt-6-luna",
  phase: "settled",
  status: "success",
  latencyMs: 100 + i,
  usage: {
    inputTokens: 1000,
    outputTokens: 100,
    cachedInputTokens: 200,
    cacheWriteTokens: 0,
    reasoningTokens: 30,
  },
  cost: { status: "estimated", amountUsd: "0.000132000000" },
  ...extra,
});
const facts = (extra = {}) => ({
  now: new Date(now).toISOString(),
  cycle: "2026-11-funding1",
  monthCostUsd: "0",
  referenceUsd: "1",
  balanceUsd: "1",
  depletionDays: 10,
  todayCostUsd: "0.01",
  priorSevenAverageUsd: null,
  todayCalls: 1,
  aiToRevenuePercent: "1",
  noPositiveRevenue: false,
  unknownRequests: 0,
  oldestUnreconciledHours: null,
  missingPricing: 0,
  limitAttempts: 0,
  ...extra,
});

test("T01 — zero consumption has no fictitious balance, divisions or donut slices", async () => {
  const h = harness();
  const report = await h.analytics.usageDashboard(h.filter());
  assert.equal(report.global.credit.balanceUsd, null);
  assert.equal(report.kpis.cost, "0.000000000000");
  assert.equal(report.kpis.perUser, null);
  assert.equal(report.complements.diagnoses.localPercent, null);
  assert.equal(
    report.complements.tokens.every((row) => row.input === null),
    true,
  );
  assert.equal(
    report.complements.functional.every((row) => row.cost === "0.000000000000"),
    true,
  );
});
test("T02/T04 — a chat pair is one call; local diagnosis avoids dispatch; exact token cost", async () => {
  const h = harness();
  const chat = h.load("src/core/cases/patient-chat-service.ts");
  await chat.chatWithPatient("player", "game", "Quando começou?", uuid(1));
  assert.equal(h.db.docs.get("gameSessions/game").chatMessages.length, 2);
  assert.equal(h.events().length, 1);
  assert.equal(h.events()[0].cost, "0.000132000000");
  await h
    .load("src/core/cases/diagnosis-service.ts")
    .prepareDiagnosis("player", "game", "pneumonia", "diagnostico");
  const result = h.analytics.aggregateUsage(
    h.events().map((e) => ({ ...e, at: e.at - 1 })),
    [],
    h.filter(),
  );
  assert.equal(result.kpis.calls, 1);
  assert.equal(result.kpis.logicalCalls, 1);
  assert.equal(result.complements.diagnoses.local, 1);
  assert.equal(result.complements.diagnoses.avoidedCalls, 1);
  assert.equal(result.kpis.input, 1000);
  assert.equal(result.kpis.output, 100);
  assert.equal(h.calls.filter((url) => !url.endsWith("input_tokens")).length, 1);
});
for (const pro of [false, true])
  test(`T03 — ${pro ? "Pro 10" : "Free 3"} daily shifts atomic; reset in Fortaleza`, async () => {
    const h = harness({ pro });
    const shift = h.load("src/core/shifts/shift-service.ts");
    const limit = pro ? 10 : 3;
    h.db.docs.get("users/player").shifts = { current: 0, max: limit, lastRefillDate: "2026-11-27" };
    const starts = await Promise.allSettled(
      Array.from({ length: limit + 2 }, (_, i) =>
        shift.startShift("player", "clinica-geral", "facil", uuid(i)),
      ),
    );
    assert.equal(starts.filter((r) => r.status === "fulfilled").length, limit);
    assert.equal(h.db.docs.get("users/player").shifts.current, 0);
    assert.equal(shift.getShiftDateKey(new Date("2026-11-28T02:59:59Z")), "2026-11-27");
    assert.equal(shift.getShiftDateKey(new Date("2026-11-28T03:00:00Z")), "2026-11-28");
  });
for (const pro of [false, true])
  test(`T03 — ${pro ? "Pro 10" : "Free 3"} interactions: competing final messages cannot exceed quota`, async () => {
    const h = harness({ pro });
    const chat = h.load("src/core/cases/patient-chat-service.ts");
    const limit = pro ? 10 : 3;
    h.db.docs.get("gameSessions/game").chatMessageCount = limit - 1;
    const outcomes = await Promise.allSettled([
      chat.chatWithPatient("player", "game", "Quando começou?", uuid(1)),
      chat.chatWithPatient("player", "game", "Onde dói?", uuid(2)),
    ]);
    assert.equal(
      outcomes.filter((v) => v.status === "fulfilled").length,
      1,
      JSON.stringify(
        outcomes.map((v) => (v.status === "rejected" ? String(v.reason.stack) : "fulfilled")),
      ),
    );
    assert.equal(h.db.docs.get("gameSessions/game").chatMessageCount, limit);
    await assert.rejects(
      chat.chatWithPatient("player", "game", "Outra pergunta?", uuid(3)),
      (e) => e instanceof chat.PatientChatLimitError,
    );
  });
test("T05/T06 — immutable paginated CSV matches frozen KPI; later settlements and inserts cannot change it", async () => {
  const h = harness();
  for (let i = 0; i < 501; i++) h.db.docs.set(`aiUsageEvents/${i}`, raw(i));
  const exporter = h.load("src/core/ai/export-service.ts");
  const manifest = await exporter.createUsageExport(h.filter(), "staff");
  assert.equal(manifest.pages, 2);
  assert.equal(manifest.rows, 501);
  assert.equal(manifest.totals.cost, "0.066132000000");
  h.db.docs.set("aiUsageEvents/new", raw(600));
  h.db.docs.get("aiUsageEvents/0").cost.amountUsd = "999";
  const one = await exporter.readUsageExport({ id: manifest.id, page: 1 }, "staff");
  const two = await exporter.readUsageExport({ id: manifest.id, page: 2 }, "staff");
  const csv = "\ufeff" + one.csv + two.csv;
  assert.equal(csv.split("\r\n").filter(Boolean).length, 502);
  assert.equal(createHash("sha256").update(csv).digest("hex"), manifest.sha256);
  assert.doesNotMatch(csv, /fake-private-key|Quando começou/);
  await assert.rejects(
    exporter.readUsageExport({ id: manifest.id, page: 1 }, "other"),
    (e) => e instanceof exporter.ExportAccessError,
  );
  await assert.rejects(exporter.readUsageExport({ id: manifest.id, page: 3 }, "staff"));
});
test("T06 — CSV escapes quotes/newlines and neutralizes formulas with whitespace or control prefixes", () => {
  const h = harness();
  const x = h.load("src/core/ai/export-service.ts");
  for (const value of ["=1+1", "+cmd", "-1", "@SUM(A1)", ' \t=HYPERLINK("x")', "\r\n+1"])
    assert.equal(x.csvCell(value).startsWith("\"'"), true);
  assert.equal(x.csvCell('a,"b"\nc'), '"a,""b""\nc"');
  assert.equal(x.csvCell(null), '"N/D"');
});
test("T06 — export rate limit and expiration are enforced server-side", async () => {
  const h = harness();
  const x = h.load("src/core/ai/export-service.ts");
  const first = await x.createUsageExport(h.filter(), "staff");
  await x.createUsageExport(h.filter(), "staff");
  await assert.rejects(
    x.createUsageExport(h.filter(), "staff"),
    (e) => e instanceof x.ExportRateError,
  );
  h.db.docs.get(`aiUsageExports/${first.id}`).expiresAt = Timestamp.fromMillis(now - 1);
  await assert.rejects(
    x.readUsageExport({ id: first.id, page: 1 }, "staff"),
    (e) => e instanceof x.ExportAccessError,
  );
});
test("T08 — 50/75/90 thresholds fire once across concurrent evaluations and rearm after funding/month", async () => {
  const h = harness();
  for (const value of ["0.49", "0.50", "0.75", "0.90"])
    await Promise.all([
      h.alerts.persistAlertEvaluation(facts({ monthCostUsd: value }), h.settings),
      h.alerts.persistAlertEvaluation(facts({ monthCostUsd: value }), h.settings),
    ]);
  const count = () =>
    [...h.db.docs].filter(
      ([p, e]) => p.startsWith("aiAlertEvents/") && e.code.startsWith("budget_"),
    ).length;
  assert.equal(count(), 3);
  await h.alerts.persistAlertEvaluation(facts({ monthCostUsd: "0.99" }), h.settings);
  assert.equal(count(), 3);
  await h.alerts.persistAlertEvaluation(
    facts({ monthCostUsd: "0.99", cycle: "2026-11-funding2" }),
    h.settings,
  );
  assert.equal(count(), 6);
  await h.alerts.persistAlertEvaluation(
    facts({ monthCostUsd: "0.99", cycle: "2026-12-funding2" }),
    h.settings,
  );
  assert.equal(count(), 9);
});
test("T08 — depletion, anomaly, revenue, unknown usage and recurring limits use independent conditions", () => {
  const h = harness();
  const codes = h.alerts
    .alertConditions(
      facts({
        depletionDays: 3,
        todayCostUsd: "0.21",
        priorSevenAverageUsd: "0.10",
        todayCalls: 5,
        aiToRevenuePercent: "20.1",
        unknownRequests: 1,
        limitAttempts: 3,
      }),
      h.settings,
    )
    .map((c) => c.code);
  for (const code of ["depletion", "anomaly", "revenue_ratio", "telemetry", "plan_limits"])
    assert.equal(codes.includes(code), true);
  assert.equal(
    h.alerts.alertConditions(facts(), h.settings).some((c) => c.code === "anomaly"),
    false,
  );
  const noRevenue = h.alerts.alertConditions(
    facts({ noPositiveRevenue: true, aiToRevenuePercent: null }),
    h.settings,
  );
  assert.equal(
    noRevenue.some((c) => c.code === "no_revenue"),
    true,
  );
  assert.equal(
    noRevenue.some((c) => c.code === "revenue_ratio"),
    false,
  );
});
test("T08 — acknowledgment is durable, resolution rearms non-budget conditions, disabling resolves", async () => {
  const h = harness();
  const f = facts({ unknownRequests: 1 });
  await h.alerts.persistAlertEvaluation(f, h.settings);
  const first = await h.alerts.alertOverview();
  const alert = first.alerts.find((a) => a.code === "telemetry");
  await h.alerts.acknowledgeAlert(alert.id, "staff");
  await h.alerts.persistAlertEvaluation(f, h.settings);
  assert.equal(
    (await h.alerts.alertOverview()).alerts.find((a) => a.code === "telemetry").status,
    "acknowledged",
  );
  await h.alerts.persistAlertEvaluation(facts(), h.settings);
  await h.alerts.persistAlertEvaluation(f, h.settings);
  assert.equal(
    (await h.alerts.alertOverview()).alerts.find((a) => a.code === "telemetry").occurrences,
    2,
  );
  await h.alerts.persistAlertEvaluation(f, { ...h.settings, enabled: false });
  assert.equal(
    (await h.alerts.alertOverview()).alerts.find((a) => a.code === "telemetry").status,
    "resolved",
  );
});
test("T08 — settings optimistic revision, audit and history; blocked request IDs deduplicate", async () => {
  const h = harness();
  await h.alerts.saveAlertSettings(h.settings, "staff", 0);
  await assert.rejects(h.alerts.saveAlertSettings(h.settings, "staff", 0), /SETTINGS_CONFLICT/);
  await h.alerts.recordPlanLimit("player", "chat", uuid(1), "game");
  await h.alerts.recordPlanLimit("player", "chat", uuid(1), "game");
  const records = [...h.db.docs].filter(([p]) => p.startsWith("aiPlanLimitEvents/"));
  assert.equal(records.length, 1);
  assert.doesNotMatch(JSON.stringify(records[0][1]), /"player"/);
  const overview = await h.alerts.alertOverview();
  assert.equal(overview.history.length, 1);
  assert.equal(overview.revision, 1);
});
test("T09 — expiry cleanup deletes only expired disposable records, never ledger, clinical or usage records", async () => {
  const h = harness();
  for (const collection of [
    "aiUsageExports",
    "aiUsageExportChunks",
    "aiExportRateLimits",
    "aiPlanLimitEvents",
    "financeLedger",
    "aiUsageEvents",
    "clinicalCases",
  ])
    h.db.docs.set(`${collection}/expired`, { expiresAt: Timestamp.fromMillis(now - 1) });
  h.db.docs.set("aiUsageExports/current", { expiresAt: Timestamp.fromMillis(now + 1) });
  const result = await h.load("src/core/ai/retention-service.ts").cleanupExpiredAIArtifacts();
  assert.equal(result.deleted, 4);
  for (const collection of ["financeLedger", "aiUsageEvents", "clinicalCases"])
    assert.equal(h.db.docs.has(`${collection}/expired`), true);
  assert.equal(h.db.docs.has("aiUsageExports/current"), true);
});
for (const role of [null, "player", "support", "admin", "superadmin"])
  test(`T09 — exports/alerts RBAC: ${role}`, async () => {
    const h = harness({ role });
    const exp = h.load("src/app/api/admin/ai/export/route.ts");
    const alerts = h.load("src/app/api/admin/ai/alerts/route.ts");
    const exportResult = await exp.POST({ text: async () => JSON.stringify(h.filter()) });
    const manageResult = await alerts.POST({
      text: async () => JSON.stringify({ action: "settings", settings: h.settings, revision: 0 }),
    });
    const overview = await alerts.GET({ nextUrl: new URL("http://localhost/api") });
    assert.equal(exportResult.status, ["admin", "superadmin"].includes(role) ? 200 : 403);
    assert.equal(manageResult.status, role === "superadmin" ? 200 : 403);
    assert.equal(overview.status, ["admin", "superadmin"].includes(role) ? 200 : 403);
  });
test("T09 — mutations reject foreign origins before work; cron never runs without valid secret", async () => {
  const h = harness({ origin: false });
  const exp = h.load("src/app/api/admin/ai/export/route.ts");
  assert.equal((await exp.POST({})).status, 403);
  assert.equal((await h.load("src/app/api/admin/ai/alerts/route.ts").POST({})).status, 403);
  const cron = h.load("src/app/api/internal/ai/alerts/route.ts");
  assert.equal((await cron.GET({ headers: { get: () => "Bearer unknown" } })).status, 401);
});
test("T07/T10 — reconciliation remains global while G02 totals equal attributed KPI and token series", async () => {
  const h = harness();
  h.db.docs.set(
    "aiUsageEvents/old",
    raw(0, { createdAt: Timestamp.fromMillis(Date.parse("2026-11-20T12:00:00Z")) }),
  );
  h.db.docs.set("aiFinanceReconciliations/day", {
    namespace: h.config.namespace,
    day: "2026-11-20",
    status: "aggregate_reconciled",
    providerUnits: "200000000",
    observedAt: instant,
  });
  const report = await h.analytics.usageDashboard(h.filter());
  assert.equal(report.global.month.totalUsd, "0.000200000000");
  assert.equal(
    report.complements.functional.find((r) => r.feature === "chat").cost,
    report.kpis.cost,
  );
  assert.equal(
    report.complements.tokens
      .filter((r) => r.input !== null)
      .reduce((n, r) => n + Number(r.input), 0),
    report.kpis.input,
  );
  assert.equal(
    report.complements.functional.find((r) => r.feature === "exams").cost,
    "0.000000000000",
  );
});
test("G06/G08 — exclude pending/errors from diagnosis denominator; p50/p95 and additional attempts", () => {
  const h = harness();
  const rows = [
    raw(0, {
      feature: "diagnosis",
      processingSource: "local",
      status: "local",
      generationSent: false,
      provider: null,
      latencyMs: null,
      cost: { status: "not_sent", amountUsd: "0" },
    }),
    raw(1, { feature: "diagnosis", logicalRequestId: "repeated", latencyMs: 100 }),
    raw(2, { feature: "diagnosis", status: "error", logicalRequestId: "repeated", latencyMs: 900 }),
    raw(3, {
      feature: "diagnosis",
      phase: "reserved",
      generationSent: undefined,
      status: undefined,
      latencyMs: null,
      cost: { status: "unavailable" },
    }),
  ].map((e, i) => h.analytics.usageEvent(String(i), e));
  const r = h.analytics.aggregateUsage(rows, [], h.filter()).complements;
  assert.equal(r.diagnoses.completed, 2);
  assert.equal(r.diagnoses.localPercent, 50);
  assert.equal(r.diagnoses.pending, 1);
  assert.equal(r.diagnoses.failed, 1);
  assert.equal(r.performance[0].p50, 100);
  assert.equal(r.performance[0].p95, 900);
  assert.equal(r.performance[0].additionalAttempts, 1);
  assert.equal(r.performance[0].errorPercent, 50);
});

test("T08 — funding cycle changes on each immutable topup even if net credit units return to an old value", async () => {
  const h = harness();
  const first = await h.analytics.usageDashboard(h.filter(), { alertContext: true });
  h.db.docs.set("financeLedger/one", {
    namespace: h.config.namespace,
    id: uuid(1),
    kind: "topup",
    amountUsd: "1",
    occurredAt: instant,
  });
  const second = await h.analytics.usageDashboard(h.filter(), { alertContext: true });
  h.db.docs.set("financeLedger/two", {
    namespace: h.config.namespace,
    id: uuid(2),
    kind: "topup",
    amountUsd: "1",
    occurredAt: instant,
  });
  const third = await h.analytics.usageDashboard(h.filter(), { alertContext: true });
  assert.notEqual(first.alertContext.cycle, second.alertContext.cycle);
  assert.notEqual(second.alertContext.cycle, third.alertContext.cycle);
});

test("T08 — stale settings cannot resolve or recreate alerts after a revision change", async () => {
  const h = harness();
  await h.alerts.saveAlertSettings({ ...h.settings, unknownTolerance: 5 }, "staff", 0);
  await assert.rejects(
    h.alerts.persistAlertEvaluation(facts({ unknownRequests: 1 }), h.settings),
    /SETTINGS_CONFLICT/,
  );
  assert.equal((await h.alerts.alertOverview()).alerts.length, 0);
});

test("T06 — CSV includes exact BRL conversion and immutable FX version; empty export still has a header", async () => {
  const h = harness();
  const exporter = h.load("src/core/ai/export-service.ts");
  const row = h.analytics.usageEvent("one", raw());
  const csv = exporter.csvRow(row, {
    environment: "development",
    project: "test_project",
    fx: { id: uuid(1), rate: "5.20", quality: "estimated" },
  });
  assert.match(csv, /0.000686400000/);
  assert.match(csv, new RegExp(uuid(1)));
  const empty = await exporter.createUsageExport(h.filter(), "staff");
  const page = await exporter.readUsageExport({ id: empty.id, page: 1 }, "staff");
  assert.equal(empty.rows, 0);
  assert.equal(page.csv.split("\r\n").filter(Boolean).length, 1);
});

test("T02 — diagnosis via the real adapter adds exactly one logical provider call", async () => {
  const h = harness();
  await h
    .load("src/core/cases/patient-chat-service.ts")
    .chatWithPatient("player", "game", "Quando começou?", uuid(1));
  h.db.docs.set("gameSessions/game-ai", {
    ...h.db.docs.get("gameSessions/game"),
    aiChatPending: undefined,
    diagnosisSubmission: undefined,
    diagnosisAssessment: undefined,
  });
  await h
    .load("src/core/cases/diagnosis-service.ts")
    .prepareDiagnosis("player", "game-ai", "suspeita de pneumonia", "diagnostico");
  const result = h.analytics.aggregateUsage(
    h.events().map((e) => ({ ...e, at: e.at - 1 })),
    [],
    h.filter(),
  );
  assert.equal(result.kpis.calls, 2);
  assert.equal(result.kpis.logicalCalls, 2);
  assert.equal(result.complements.diagnoses.ai, 1);
  assert.equal(h.calls.filter((url) => !url.endsWith("input_tokens")).length, 2);
});

test("T09 — export and settings appear in existing administrative audit with restricted operator identity", async () => {
  const h = harness();
  const exp = await h.load("src/core/ai/export-service.ts").createUsageExport(h.filter(), "staff");
  await h.alerts.saveAlertSettings(h.settings, "staff", 0);
  const result = await h.load("src/core/admin/audit-service.ts").listAuditLogs({ category: "ai" });
  assert.equal(result.logs.length, 2);
  assert.equal(
    result.logs.some((e) => e.action === "ai.usage.export" && e.targetId === exp.id),
    true,
  );
  assert.equal(
    result.logs.every((e) => e.actorUid === "staff"),
    true,
  );
  assert.doesNotMatch(JSON.stringify(await h.alerts.alertOverview()), /"actor":"staff"/);
});
