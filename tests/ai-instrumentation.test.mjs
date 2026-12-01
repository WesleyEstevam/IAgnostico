import assert from "node:assert/strict";
import test from "node:test";
import { runtime } from "./ai-test-runtime.mjs";

import { now, Timestamp, database } from "./ai-firestore-fixture.mjs";
const json = value => new Response(JSON.stringify(value), { headers: { "x-request-id": "req_test" } });
function harness({ pro = false, env = {}, fetchOverride } = {}) {
  const db = database(); const calls = [];
  db.docs.set("users/owner", { plan: pro ? "pro" : "free" });
  db.docs.set("gameSessions/game", { uid: "owner", caseId: "case", status: "active", chatMessageCount: 0, chatMessages: [], startedAt: Timestamp.now() });
  db.docs.set("clinicalCases/case", { patient: { name: "Fictício", age: 30 }, specialty: "clinica-geral", setting: "Ambulatório", summary: "Dor desde ontem", diagnosis: "gabarito privado", diagnosisAliases: [], exams: [], initialMessages: [] });
  const load = runtime({ env: { OPENAI_API_KEY: "fake-private-key", AI_CREDIT_ENFORCED: "false", AI_BUDGET_ENABLED: "true", AI_BUDGET_TOTAL_USD: "1", AI_BUDGET_DAILY_USD: "1", AI_BUDGET_MONTHLY_USD: "1", AI_BUDGET_USER_DAILY_USD: "1", ...env }, fetch: async (url, init) => {
    const events = [...db.docs].filter(([path]) => path.startsWith("aiUsageEvents/"));
    assert.equal(events.length > 0, true, "Durable event must exist before any provider call");
    if (!url.endsWith("input_tokens")) assert.equal(events.at(-1)[1].phase, "dispatching");
    calls.push({ url, init });
    if (fetchOverride) return fetchOverride(url, init, db);
    return url.endsWith("input_tokens") ? json({ input_tokens: 1000 }) : json({ id: "resp_test", model: "gpt-6-luna", service_tier: "default", status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "A dor começou ontem." }] }], usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 200, cache_write_tokens: 0 }, output_tokens: 100, output_tokens_details: { reasoning_tokens: 30 }, total_tokens: 1100 } });
  }, mocks: {
    "firebase-admin/firestore": { Timestamp, FieldValue: { delete: () => ({ op: "delete" }), serverTimestamp: () => Timestamp.now(), arrayUnion: (...values) => ({ op: "union", values }) } },
    "@/infrastructure/firebase/admin": { getFirebaseAdminFirestore: () => db },
    "@/core/payments/billing-service": { hasActiveProAccess: async () => pro },
    "./clinical-case-service": { resolveClinicalCaseId: id => id },
  } });
  return { db, calls, load, ...load("src/core/cases/patient-chat-service.ts"), ai: load("src/core/ai/instrumentation.ts"), events: () => [...db.docs].filter(([path]) => path.startsWith("aiUsageEvents/")).map(([, data]) => data), budgets: () => [...db.docs].filter(([path]) => path.startsWith("aiBudgets/")).map(([, data]) => data), game: () => db.docs.get("gameSessions/game") };
}
const question = "Quando começou?";

test("atomic durable reservation, settlement, sanitized telemetry and Free/Pro quotas", async () => {
  for (const pro of [false, true]) {
    const h = harness({ pro }); const response = await h.chatWithPatient("owner", "game", question, "request-1");
    assert.equal(response.reply, "A dor começou ontem."); assert.equal(response.remainingMessages, (pro ? 10 : 3) - 1);
    assert.equal(h.game().chatMessageCount, 1); assert.equal(h.game().chatMessages.length, 2);
    const event = h.events()[0]; assert.equal(event.phase, "settled"); assert.equal(event.cost.amountUsd, "0.000132000000"); assert.equal(event.planAtTime, pro ? "pro" : "free");
    for (const budget of h.budgets()) { assert.equal(budget.reservedUnits, "0"); assert.equal(budget.spentUnits, "132000000"); assert.equal(budget.activeCount, 0); }
    const telemetry = JSON.stringify(h.events());
    for (const forbidden of [question, "A dor começou ontem.", "gabarito privado", "fake-private-key"]) assert.equal(telemetry.includes(forbidden), false);
    assert.equal(h.calls[1].init.headers["X-Client-Request-Id"], event.attemptId);
    h.game().chatMessageCount = pro ? 10 : 3;
    await assert.rejects(h.chatWithPatient("owner", "game", question, "request-limit"), e => e instanceof h.PatientChatLimitError);
  }
});

test("same id replays response after case closure without quota, history or spend duplication", async () => {
  const h = harness(); const first = await h.chatWithPatient("owner", "game", question, "request-1");
  h.game().status = "completed";
  const replay = await h.chatWithPatient("owner", "game", question, "request-1");
  assert.equal(replay.reply, first.reply); assert.equal(replay.remainingMessages, first.remainingMessages);
  assert.equal(h.calls.length, 2); assert.equal(h.game().chatMessages.length, 2); assert.equal(h.game().chatMessageCount, 1);
  await assert.rejects(h.chatWithPatient("owner", "game", "Outra pergunta", "request-1"), e => e instanceof h.ai.AIRequestConflictError);
});

test("simultaneous same/different ids do not create multiple provider calls", async () => {
  let release; let started;
  const ready = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  const h = harness({ fetchOverride: async url => { started(); await gate; return url.endsWith("input_tokens") ? json({ input_tokens: 10 }) : json({}); } });
  const first = h.chatWithPatient("owner", "game", question, "request-1");
  await ready;
  for (const id of ["request-1", "request-2"]) await assert.rejects(h.chatWithPatient("owner", "game", question, id), e => e instanceof h.ai.AIRequestPendingError);
  assert.equal(h.events().length, 1); assert.equal(h.game().chatMessageCount, 1);
  release(); await assert.rejects(first); assert.equal(h.calls.length, 2); assert.equal(h.game().chatMessageCount, 0);
});

for (const env of [{ AI_BUDGET_ENABLED: "false" }, { AI_BUDGET_TOTAL_USD: "0" }, { AI_BUDGET_DAILY_USD: "0.001" }, { AI_BUDGET_MONTHLY_USD: "0.001" }, { AI_BUDGET_USER_DAILY_USD: "0.001" }, { AI_BUDGET_SAFETY_USD: "1" }]) {
  test(`budget blocks before dispatch or quota consumption: ${JSON.stringify(env)}`, async () => {
    const h = harness({ env }); await assert.rejects(h.chatWithPatient("owner", "game", question, "request-1"), e => e instanceof h.ai.AIBudgetError);
    assert.equal(h.calls.length, 0); assert.equal(h.events().length, 0); assert.equal(h.game().chatMessageCount, 0);
  });
}

test("zero disables optional daily, monthly and per-user caps while preserving the global cap", async () => {
  const h = harness({ env: { AI_BUDGET_DAILY_USD: "0", AI_BUDGET_MONTHLY_USD: "0", AI_BUDGET_USER_DAILY_USD: "0", AI_BUDGET_SAFETY_USD: "0" } });
  const scopes = h.ai.budgetScopes("owner", new Date());
  assert.notEqual(scopes[0].limit, null);
  assert.equal(scopes[1].limit, null);
  assert.equal(scopes[2].limit, null);
  assert.equal(scopes[3].limit, null);
  const response = await h.chatWithPatient("owner", "game", question, "request-unlimited-periods");
  assert.equal(response.reply, "A dor começou ontem.");
  assert.equal(h.events()[0].phase, "settled");
});

test("invalid budget values identify the setting without exposing its value", () => {
  const h = harness({ env: { AI_BUDGET_DAILY_USD: "0.00\\" } });
  assert.throws(() => h.ai.getAIBudgetConfig(), error => error instanceof h.ai.AIConfigurationError && error.setting === "AI_BUDGET_DAILY_USD");
});

test("missing key releases all reservations exactly once and refunds quota", async () => {
  const h = harness({ env: { OPENAI_API_KEY: "" } });
  await assert.rejects(h.chatWithPatient("owner", "game", question, "request-1"));
  assert.equal(h.calls.length, 0); assert.equal(h.game().chatMessageCount, 0); assert.equal(h.events()[0].phase, "settled");
  await h.ai.settleChat(h.events()[0].logicalRequestId, null);
  assert.equal(h.budgets().every(b => b.reservedUnits === "0" && b.spentUnits === "0" && b.activeCount === 0), true);
});

test("lost connection never retries, refunds player quota and preserves unknown consumption", async () => {
  const h = harness({ fetchOverride: async url => { if (url.endsWith("input_tokens")) return json({ input_tokens: 10 }); throw new Error("lost-private-prompt"); } });
  await assert.rejects(h.chatWithPatient("owner", "game", question, "request-1"));
  assert.equal(h.events()[0].phase, "reconciliation_required"); assert.equal(h.events()[0].cost.amountUsd, null);
  assert.equal(h.game().chatMessageCount, 0); assert.equal(h.calls.length, 2);
  assert.equal(h.budgets().every(b => BigInt(b.reservedUnits) > 0 && b.spentUnits === "0" && b.activeCount === 0), true);
  await assert.rejects(h.chatWithPatient("owner", "game", question, "request-1"), e => e instanceof h.ai.AIRequestFailedError);
  assert.equal(h.calls.length, 2); assert.equal((await h.ai.recoverPendingAI()).scanned, 0);
});

async function seedPending(h, dispatch = false, id = "interrupted") {
  const identity = h.ai.requestIdentity("owner", "game", id, question);
  await h.db.runTransaction(async tx => {
    await h.ai.reserveChat(tx, { ...identity, uid: "owner", gameId: "game", caseId: "case", specialty: "clinica-geral", plan: "free" });
    tx.update(h.db.collection("gameSessions").doc("game"), { chatMessageCount: 1, aiChatPending: identity.id });
  });
  if (dispatch) await h.ai.markChatDispatch(identity.id);
  return identity.id;
}

test("stale pre-dispatch reservation is released; stale dispatched attempt stays held; recovery repeats safely", async () => {
  for (const dispatch of [false, true]) {
    const h = harness(); const id = await seedPending(h, dispatch);
    assert.equal((await h.ai.recoverPendingAI()).scanned, 0);
    h.db.docs.get(`aiUsageEvents/${id}`).recoveryAt = Timestamp.fromMillis(now - 1);
    assert.equal((await h.ai.recoverPendingAI()).scanned, 1); assert.equal((await h.ai.recoverPendingAI()).scanned, 0);
    assert.equal(h.game().chatMessageCount, 0); assert.equal(h.game().aiChatPending, undefined);
    assert.equal(h.events()[0].phase, dispatch ? "reconciliation_required" : "settled");
    assert.equal(h.budgets().every(b => dispatch ? BigInt(b.reservedUnits) > 0 : b.reservedUnits === "0"), true);
    assert.equal(h.budgets().every(b => b.activeCount === 0), true); assert.equal(h.calls.length, 0);
    await assert.rejects(h.ai.markChatDispatch(id));
  }
});

test("settlement commit failure preserves reservation and quota for later recovery", async () => {
  const h = harness(); const id = await seedPending(h, true);
  h.db.failNextCommit();
  await assert.rejects(h.ai.settleChat(id, null));
  assert.equal(h.events()[0].phase, "dispatching"); assert.equal(h.game().chatMessageCount, 1); assert.equal(h.budgets().every(b => b.activeCount === 1), true);
  h.db.docs.get(`aiUsageEvents/${id}`).recoveryAt = Timestamp.fromMillis(now - 1);
  await h.ai.recoverPendingAI(); assert.equal(h.game().chatMessageCount, 0); assert.equal(h.events()[0].phase, "reconciliation_required");
});

test("late known result reconciles held reserve without duplicating quota or history", async () => {
  const h = harness(); const id = await seedPending(h, true);
  h.db.docs.get(`aiUsageEvents/${id}`).recoveryAt = Timestamp.fromMillis(now - 1);
  await h.ai.recoverPendingAI();
  const result = { generationSent: true, status: "success", modelReturned: "gpt-6-luna", serviceTier: "default", providerRequestId: "req_late", responseId: "resp_late", errorCode: null, httpStatus: 200, preflightInputTokens: 1000, startedAt: new Date(now).toISOString(), completedAt: new Date(now).toISOString(), latencyMs: 1, usage: { status: "known" }, cost: { status: "estimated", amountUsd: "0.0001", pricingVersionId: "test" } };
  assert.equal(await h.ai.settleChat(id, result, { question, reply: "Tarde", messageLimit: 3 }), false);
  await h.ai.settleChat(id, result);
  assert.equal(h.game().chatMessageCount, 0); assert.equal(h.game().chatMessages.length, 0);
  assert.equal(h.budgets().every(b => b.reservedUnits === "0" && b.spentUnits === "100000000" && b.activeCount === 0), true);
});

test("per-user concurrency and rate limits apply across sessions", async () => {
  const h = harness({ env: { AI_MAX_USER_REQUESTS_PER_MINUTE: "1" } });
  const id = await seedPending(h);
  const second = h.ai.requestIdentity("owner", "other-game", "request-2", question);
  await assert.rejects(h.db.runTransaction(tx => h.ai.reserveChat(tx, { ...second, uid: "owner", gameId: "other-game", caseId: "case", specialty: "clinica-geral", plan: "free" })), e => e instanceof h.ai.AIRequestPendingError);
  h.db.docs.get(`aiUsageEvents/${id}`).recoveryAt = Timestamp.fromMillis(now - 1); await h.ai.recoverPendingAI();
  await assert.rejects(h.chatWithPatient("owner", "game", question, "request-2"), e => e instanceof h.ai.AIBudgetError);
});

test("budget arithmetic is exact, uses worst input category and Fortaleza calendar boundaries", () => {
  const h = harness(); assert.equal(h.ai.maximumChatReservation().units.toString(), "1152000000");
  assert.equal(h.ai.unitsUsd(h.ai.usdUnits("0.000000000001")), "0.000000000001");
  assert.throws(() => h.ai.usdUnits("NaN")); assert.throws(() => h.ai.usdUnits("-1"));
  const scopes = h.ai.budgetScopes("owner", new Date("2026-12-01T02:59:59Z"));
  assert.equal(scopes[1].id.endsWith("2026-11-30"), true); assert.equal(scopes[2].id.endsWith("2026-11"), true);
});

test("admin recovery enforces permission and origin; cron rejects missing/invalid secret", async () => {
  for (const origin of [false, true]) {
    let permitted = false; let recoveries = 0;
    class AdminAccessError extends Error {}
    const load = runtime({ mocks: {
      "next/server": { NextResponse: { json: (body, options) => ({ body, ...options }) } },
      "@/shared/security/request-origin": { isAllowedRequestOrigin: () => origin },
      "@/core/admin/admin-service": { AdminAccessError, requirePermission: async permission => { assert.equal(permission, "ai.reconciliation.manage"); if (!permitted) throw new AdminAccessError(); } },
      "@/core/ai/instrumentation": { recoverPendingAI: async () => { recoveries++; return { scanned: 0 }; } },
    } });
    const route = load("src/app/api/admin/ai/recover/route.ts");
    assert.equal((await route.POST({})).status, 403); assert.equal(recoveries, 0);
    permitted = true; const r = await route.POST({}); assert.equal(r.status ?? 200, origin ? 200 : 403); assert.equal(recoveries, origin ? 1 : 0);
  }
  const secret = "a".repeat(32);
  for (const token of [null, "Bearer wrong", `Bearer ${secret}`]) {
    let recovered = false;
    const load = runtime({ env: { CRON_SECRET: secret }, mocks: {
      "next/server": { NextResponse: { json: (body, options) => ({ body, ...options }) } },
      "@/core/ai/instrumentation": { recoverPendingAI: async () => { recovered = true; return { scanned: 0 }; } },
    } });
    const r = await load("src/app/api/internal/ai/recover/route.ts").GET({ headers: { get: () => token } });
    assert.equal(r.status ?? 200, token === `Bearer ${secret}` ? 200 : 401); assert.equal(recovered, token === `Bearer ${secret}`);
  }
});


test("Firestore transaction retry never sends external calls or duplicates reservations", async () => {
  const h = harness(); h.db.retryNextTransaction();
  await h.chatWithPatient("owner", "game", question, "retry-test");
  assert.equal(h.calls.length, 2); assert.equal(h.events().length, 1);
  assert.equal(h.game().chatMessageCount, 1);
  assert.equal(h.budgets().every(b => b.spentUnits === "132000000" && b.reservedUnits === "0"), true);
});

test("concurrent users cannot oversubscribe a shared global budget", async () => {
  const h = harness({ env: { AI_BUDGET_TOTAL_USD: "0.002" } });
  const attempts = await Promise.allSettled(["first", "second"].map(uid => h.db.runTransaction(tx => h.ai.reserveChat(tx, {
    ...h.ai.requestIdentity(uid, uid, "same-client-id", question), uid, gameId: uid, caseId: "case", specialty: "clinica-geral", plan: "free",
  }))));
  assert.equal(attempts.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(attempts.filter(r => r.status === "rejected").length, 1);
  assert.equal(h.events().length, 1); assert.equal(h.calls.length, 0);
});

test("unknown-cost success can settle later without delivering twice or refunding a successful message", async () => {
  const h = harness({ fetchOverride: async url => url.endsWith("input_tokens") ? json({ input_tokens: 10 }) : json({ status: "completed", model: "gpt-6-luna", service_tier: "default", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "Ontem." }] }] }) });
  await h.chatWithPatient("owner", "game", question, "request-1");
  const id = h.events()[0].logicalRequestId;
  assert.equal(h.events()[0].phase, "reconciliation_required");
  const result = { generationSent: true, status: "success", modelReturned: "gpt-6-luna", serviceTier: "default", providerRequestId: "req_known", responseId: "resp_known", errorCode: null, httpStatus: 200, preflightInputTokens: 10, startedAt: new Date(now).toISOString(), completedAt: new Date(now).toISOString(), latencyMs: 1, usage: { status: "known" }, cost: { status: "estimated", amountUsd: "0.0001", pricingVersionId: "test" } };
  await h.ai.settleChat(id, result);
  await h.ai.settleChat(id, result, { question, reply: "Duplicada", messageLimit: 3 });
  assert.equal(h.game().chatMessageCount, 1); assert.equal(h.game().chatMessages.length, 2);
  assert.equal(h.events()[0].quotaReleased, false);
  assert.equal(h.budgets().every(b => b.reservedUnits === "0" && b.spentUnits === "100000000" && b.activeCount === 0), true);
});

test("gateway requires durable lifecycle and stops generation if dispatch persistence fails", async () => {
  const h = harness();
  const gateway = h.load("src/infrastructure/ai/text-generation.ts");
  const input = { feature: "chat", promptVersion: "test-v1", instructions: "Caso fictício", messages: [{ role: "user", content: question }] };
  assert.equal((await gateway.generateText(input)).errorCode, "instrumentation_required");
  assert.equal(h.calls.length, 0);
  await seedPending(h);
  const result = await gateway.generateText(input, { clientRequestId: "test-attempt", beforeDispatch: async () => { throw new Error("DB unavailable"); } });
  assert.equal(result.generationSent, false); assert.equal(result.status, "not_sent");
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].url.endsWith("input_tokens"), true);
});
