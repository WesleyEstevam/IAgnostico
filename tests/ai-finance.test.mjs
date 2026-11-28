import assert from "node:assert/strict";
import test from "node:test";
import { runtime } from "./ai-test-runtime.mjs";
import { now, Timestamp, database } from "./ai-firestore-fixture.mjs";

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const from = "2026-11-20"; const to = "2026-11-21";
const at = `${from}T12:00:00Z`;
const sumInput = { from: `${from}T00:00:00Z`, to: `${to}T00:00:00Z`, basis: "accrual", providerEnvironment: "production" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
function harness({ env = {}, fetch, role = "superadmin", origin = true } = {}) {
  const db = database(); const calls = [];
  const load = runtime({ env: { AI_BUDGET_ENABLED: "true", AI_BUDGET_TOTAL_USD: "1", AI_BUDGET_DAILY_USD: "1", AI_BUDGET_MONTHLY_USD: "1", AI_BUDGET_USER_DAILY_USD: "1", OPENAI_ADMIN_API_KEY: "fake-admin-secret", OPENAI_PROJECT_ID: "proj_test", ...env }, fetch: async (url, init) => {
    assert.equal(Boolean(db.inTransaction), false, "No provider calls in transactions"); calls.push({ url, init });
    if (fetch) return fetch(url, init);
    const usage = url.includes("usage/completions");
    return json({ data: [{ start_time: Date.parse(from) / 1000, end_time: Date.parse(to) / 1000, results: usage ? [{ project_id: "proj_test", input_tokens: 1000, input_cached_tokens: 200, output_tokens: 100, num_model_requests: 1 }] : [{ project_id: "proj_test", amount: { currency: "usd", value: "0.00015" } }] }], has_more: false, next_page: null });
  }, mocks: {
    "firebase-admin/firestore": { Timestamp, FieldValue: { delete: () => ({ op: "delete" }), serverTimestamp: () => Timestamp.now(), increment: value => ({ op: "increment", value }), arrayUnion: (...values) => ({ op: "union", values }) } },
    "@/infrastructure/firebase/admin": { getFirebaseAdminFirestore: () => db },
    "@/infrastructure/firebase/session": { getCurrentFirebaseUser: async () => role ? { uid: "staff" } : null },
    "@/shared/security/request-origin": { isAllowedRequestOrigin: () => origin },
    "@/core/admin/plan-admin-service": { getPublicPlans: async () => [{ id: "pro", dailyShifts: 10 }] },
    "next/server": { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200, headers: options.headers }) } },
    "@/core/payments/payment-settings-service": { getAsaasCredentials: async () => ({ webhookToken: "fake-webhook-token", environment: "production", enabled: true, apiKey: "fake-asaas-secret" }) },
  } });
  db.docs.set("users/staff", { role });
  const ai = load("src/core/ai/instrumentation.ts"); const config = ai.getAIBudgetConfig();
  return { db, calls, load, ai, config, money: load("src/core/finance/money.ts"), ledger: load("src/core/finance/ledger-service.ts"), reconciliation: load("src/core/finance/openai-reconciliation.ts"), payments: load("src/core/finance/payment-facts.ts"), summary: load("src/core/finance/summary-service.ts"), credits: () => db.docs.get(`aiCreditAccounts/${config.namespace}`), topup: n => ({ id: uuid(n), kind: "topup", amountUsd: "1", occurredAt: at, evidenceRef: `invoice/${n}` }) };
}
function seedLocal(h, units = "100000000") {
  const id = "a".repeat(64); const budgetId = `${h.config.namespace}-total`;
  h.db.docs.set(`aiUsageEvents/${id}`, { project: "proj_test", environment: "development", provider: "openai", feature: "chat", phase: "settled", reservationState: "released", createdAt: Timestamp.fromMillis(Date.parse(at)), cost: { status: "estimated", amountUsd: h.money.moneyString(BigInt(units)) } });
  h.db.docs.set(`aiBudgets/${budgetId}`, { spentUnits: units, reservedUnits: "0", activeCount: 0 });
  return id;
}
const payment = { id: "pay_test", value: 49.9, netValue: 48.4, status: "CONFIRMED", confirmedDate: "2026-11-20", paymentDate: "2026-11-20", externalReference: uuid(99) };
const subscription = { uid: "owner", environment: "production", planId: "pro", cycle: "monthly", checkoutId: uuid(99) };

test("money is precise, expands provider exponents and formats negative differences", () => {
  const { money } = harness();
  assert.equal(money.providerCents(49.9), 4990); assert.equal(money.providerCents("48.40"), 4840);
  assert.equal(money.providerDecimal(1e-10), BigInt(100));
  assert.equal(money.moneyString(money.parseMoney("-0.000000000001")), "-0.000000000001");
  assert.throws(() => money.providerCents(1.001)); assert.throws(() => money.providerDecimal(NaN));
});
test("calendar clamping and accrual partitions conserve the annual invoice exactly", () => {
  const { money } = harness();
  assert.equal(money.addMonthsClamped("2026-01-31T03:00:00Z", 1), "2026-02-28T03:00:00.000Z");
  const amount = money.centsUnits(41916); let total = BigInt(0);
  for (let month = 0; month < 12; month++) total += money.allocatePeriod(amount, "2026-01-01T00:00:00Z", "2027-01-01T00:00:00Z", new Date(Date.UTC(2026, month, 1)).toISOString(), new Date(Date.UTC(2026, month + 1, 1)).toISOString());
  assert.equal(total, amount);
});
test("topup is a manual record, idempotent under transaction retry, never an external purchase", async () => {
  const h = harness(); h.db.retryNextTransaction();
  await h.ledger.recordFinancialEntry(h.topup(1), "staff");
  assert.equal((await h.ledger.recordFinancialEntry(h.topup(1), "staff")).duplicate, true);
  assert.equal(h.credits().creditUnits, "1000000000000"); assert.equal(h.calls.length, 0);
  await assert.rejects(h.ledger.recordFinancialEntry({ ...h.topup(1), amountUsd: "2" }, "staff"), e => e instanceof h.ledger.FinanceConflictError);
  assert.equal([...h.db.docs].filter(([path]) => path.startsWith("financeLedger/")).length, 1);
});
test("no invented opening credits: no ledger blocks generation; concurrent reservations respect available credit", async () => {
  const h = harness();
  const reserve = uid => h.db.runTransaction(tx => h.ai.reserveChat(tx, { ...h.ai.requestIdentity(uid, "game", uid, "fixture"), uid, gameId: "game", caseId: "case", specialty: "clinica-geral", plan: "free" }));
  await assert.rejects(reserve("first"), e => e instanceof h.ai.AIBudgetError);
  await h.ledger.recordFinancialEntry({ ...h.topup(1), amountUsd: "0.0012" }, "staff");
  const results = await Promise.allSettled([reserve("first"), reserve("second")]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1); assert.equal(h.calls.length, 0);
  const state = h.ledger.creditState(h.credits(), BigInt(0), BigInt("1152000000"));
  assert.equal(state.availableAfterReservationsUsd, "0.000048000000");
});
test("expired credits block until evidenced remaining expiration is registered exactly once", async () => {
  const h = harness();
  await h.ledger.recordFinancialEntry({ ...h.topup(1), expiresAt: "2026-11-21T00:00:00Z" }, "staff");
  assert.equal(h.ledger.creditState(h.credits(), BigInt(0), BigInt(0)).status, "expiry_review_required");
  await h.ledger.recordFinancialEntry({ id: uuid(2), kind: "credit_expiration", amountUsd: "0.5", topupId: uuid(1), occurredAt: "2026-11-21T00:00:00Z", evidenceRef: "provider/expiry" }, "staff");
  assert.equal(h.credits().creditUnits, "500000000000");
  assert.equal(h.ledger.creditState(h.credits(), BigInt(0), BigInt(0)).status, "estimated");
  await assert.rejects(h.ledger.recordFinancialEntry({ id: uuid(3), kind: "credit_expiration", amountUsd: "0.5", topupId: uuid(1), occurredAt: "2026-11-21T00:00:00Z", evidenceRef: "provider/expiry" }, "staff"));
});
test("expense reversal is evidenced and cannot be applied twice with different request ids", async () => {
  const h = harness(); const expense = { id: uuid(1), kind: "expense", occurredAt: at, evidenceRef: "domain/receipt", amountBrlCents: 4000, category: "domain", serviceStart: "2026-01-01T00:00:00Z", serviceEnd: "2027-01-01T00:00:00Z" };
  await h.ledger.recordFinancialEntry(expense, "staff");
  await h.ledger.recordFinancialEntry({ id: uuid(2), kind: "expense_reversal", originalId: uuid(1), occurredAt: at, evidenceRef: "domain/refund" }, "staff");
  await assert.rejects(h.ledger.recordFinancialEntry({ id: uuid(3), kind: "expense_reversal", originalId: uuid(1), occurredAt: at, evidenceRef: "domain/refund" }, "staff"));
  const report = await h.summary.financialSummary({ ...sumInput, basis: "cash" });
  assert.equal(report.expensesBrl, "0.000000000000");
});
test("provider reconciliation replaces local cost and reruns adjust the difference, never add it twice", async () => {
  const h = harness(); seedLocal(h); await h.ledger.recordFinancialEntry(h.topup(1), "staff");
  await h.reconciliation.reconcileOpenAI({ id: uuid(2), from, to }, "staff");
  assert.equal(h.credits().reconciliationUnits, "50000000");
  const calls = h.calls.length;
  await h.reconciliation.reconcileOpenAI({ id: uuid(2), from, to }, "staff"); assert.equal(h.calls.length, calls);
  h.db.docs.get(`financeLocks/${h.config.namespace}`).until = Timestamp.fromMillis(0);
  await h.reconciliation.reconcileOpenAI({ id: uuid(3), from, to }, "staff");
  assert.equal(h.credits().reconciliationUnits, "50000000");
  const report = await h.summary.financialSummary(sumInput);
  assert.equal(report.ai.totalUsd, "0.000150000000"); assert.equal(report.ai.unattributedDifferenceUsd, "0.000050000000");
  assert.equal(report.credit.balanceUsd, "0.999850000000"); assert.equal(report.ai.reconciledDays, 1);
});
test("paginated Costs and Usage are fully collected and project-scoped without exposing credentials", async () => {
  const seen = [];
  const h = harness({ fetch: async url => {
    const parsed = new URL(url); seen.push(parsed); const second = parsed.searchParams.has("page");
    const start = Date.parse(second ? to : from) / 1000;
    return json({ data: [{ start_time: start, end_time: start + 86400, results: url.includes("usage/completions") ? [{ project_id: "proj_test", input_tokens: 10, input_cached_tokens: 2, output_tokens: 1, num_model_requests: 1 }] : [{ project_id: "proj_test", amount: { currency: "usd", value: second ? "0.0002" : "0.0001" } }] }], has_more: !second, next_page: second ? null : "next" });
  } });
  const result = await h.reconciliation.collectOpenAIFinancials(from, "2026-11-22");
  assert.equal(result.length, 2); assert.equal(seen.length, 4);
  assert.equal(seen.every(url => url.searchParams.get("project_ids[]") === "proj_test"), true);
  assert.equal(JSON.stringify(result, (_k, v) => typeof v === "bigint" ? String(v) : v).includes("fake-admin-secret"), false);
});
for (const scenario of ["currency", "project", "cursor", "coverage"]) test(`invalid provider ${scenario} fails without fabricating data`, async () => {
  const h = harness({ fetch: async url => json({ data: scenario === "coverage" ? [] : [{ start_time: Date.parse(from) / 1000, end_time: Date.parse(to) / 1000, results: url.includes("usage/completions") ? [{ project_id: "proj_test", input_tokens: 10, input_cached_tokens: 0, output_tokens: 1, num_model_requests: 1 }] : [{ project_id: scenario === "project" ? null : "proj_test", amount: { currency: scenario === "currency" ? "brl" : "usd", value: "0.1" } }] }], has_more: scenario === "cursor", next_page: null }) });
  await assert.rejects(h.reconciliation.collectOpenAIFinancials(from, to));
  assert.equal(h.credits(), undefined);
});
test("missing administrative credential never falls back to application key", async () => {
  const h = harness({ env: { OPENAI_ADMIN_API_KEY: "", OPENAI_API_KEY: "application-only" } });
  await assert.rejects(h.reconciliation.collectOpenAIFinancials(from, to)); assert.equal(h.calls.length, 0);
});
test("unknown request resolution requires evidence and does not double-count aggregate billed cost", async () => {
  const h = harness(); seedLocal(h);
  const id = "b".repeat(64); const budgetId = `${h.config.namespace}-total`;
  h.db.docs.get(`aiBudgets/${budgetId}`).reservedUnits = "1000000000";
  h.db.docs.set(`aiUsageEvents/${id}`, { project: "proj_test", environment: "development", provider: "openai", phase: "reconciliation_required", reservationState: "held", productFinalized: true, activeReleased: true, reservationUnits: "1000000000", budgetIds: [budgetId], createdAt: Timestamp.fromMillis(Date.parse(at)), cost: { status: "unavailable", amountUsd: null } });
  await h.reconciliation.reconcileOpenAI({ id: uuid(2), from, to }, "staff");
  const input = { id: uuid(3), eventId: id, amountUsd: "0.00005", evidenceRef: "openai/support-case-1" };
  await h.reconciliation.resolveUnknownCost(input, "staff");
  assert.equal(h.credits().reconciliationUnits, "0");
  const budget = h.db.docs.get(`aiBudgets/${budgetId}`); assert.equal(budget.spentUnits, "150000000"); assert.equal(budget.reservedUnits, "0");
  await h.reconciliation.resolveUnknownCost(input, "staff"); assert.equal(budget.spentUnits, "150000000");
  assert.equal(h.db.docs.get(`aiUsageEvents/${id}`).usage, undefined, "Resolution does not fabricate provider tokens");
});
test("unknown amount remains reserved after aggregate reconciliation, including provider zero", async () => {
  const h = harness(); const id = "b".repeat(64);
  h.db.docs.set(`aiUsageEvents/${id}`, { project: "proj_test", environment: "development", provider: "openai", phase: "reconciliation_required", reservationState: "held", createdAt: Timestamp.fromMillis(Date.parse(at)), cost: { status: "unavailable", amountUsd: null } });
  await h.reconciliation.reconcileOpenAI({ id: uuid(2), from, to }, "staff");
  assert.equal(h.db.docs.get(`aiUsageEvents/${id}`).reservationState, "held");
});
test("CONFIRMED then RECEIVED then redeliveries represent one invoice and its actual fee", async () => {
  const h = harness();
  await h.payments.recordAsaasFinancialFacts("PAYMENT_CONFIRMED", payment, subscription, at);
  let report = await h.summary.financialSummary({ ...sumInput, basis: "cash" }); assert.equal(report.revenueBrl.gross, "0.000000000000");
  for (const event of ["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"]) await h.payments.recordAsaasFinancialFacts(event, { ...payment, creditDate: "2026-11-20" }, subscription, at);
  report = await h.summary.financialSummary({ ...sumInput, basis: "cash" });
  assert.equal(report.revenueBrl.gross, "49.900000000000"); assert.equal(report.revenueBrl.paymentFees, "1.500000000000"); assert.equal(report.revenueBrl.net, "48.400000000000");
  assert.equal([...h.db.docs].filter(([path]) => path.startsWith("financePayments/")).length, 1);
});
test("partial then full refund does not count the partial amount again", async () => {
  const h = harness();
  await h.payments.recordAsaasFinancialFacts("PAYMENT_RECEIVED", { ...payment, creditDate: from }, subscription, at);
  const refunds = [{ id: "refund1", status: "DONE", value: 10, dateCreated: `${from} 13:00:00` }];
  await h.payments.recordAsaasFinancialFacts("PAYMENT_PARTIALLY_REFUNDED", { ...payment, refunds }, subscription, at);
  await h.payments.recordAsaasFinancialFacts("PAYMENT_REFUNDED", { ...payment, refunds }, subscription, at);
  const report = await h.summary.financialSummary({ ...sumInput, basis: "cash" });
  assert.equal(report.revenueBrl.refunds, "49.900000000000"); assert.equal(report.revenueBrl.gross, "49.900000000000");
});
test("missing fees and chargebacks yield N/D until an audited review supplies verified amounts", async () => {
  const h = harness(); const data = { ...payment }; delete data.netValue;
  await h.payments.recordAsaasFinancialFacts("PAYMENT_RECEIVED", { ...data, creditDate: from }, subscription, at);
  let report = await h.summary.financialSummary({ ...sumInput, basis: "cash" }); assert.equal(report.revenueBrl.net, null);
  await h.payments.recordAsaasFinancialFacts("PAYMENT_CHARGEBACK_REQUESTED", data, subscription, at);
  const id = report.dataQuality.reviewPayments[0].id;
  await h.ledger.recordFinancialEntry({ id: uuid(1), kind: "payment_review", occurredAt: at, evidenceRef: "asaas/statement", paymentFactId: id, feeCents: 150, refundedCents: 4990, refundAt: at }, "staff");
  report = await h.summary.financialSummary({ ...sumInput, basis: "cash" });
  assert.equal(report.revenueBrl.refunds, "49.900000000000"); assert.equal(report.revenueBrl.net, "-1.500000000000");
});
test("annual cash revenue is paid once and accrual revenue is only the serviced period", async () => {
  const h = harness();
  await h.payments.recordAsaasFinancialFacts("PAYMENT_RECEIVED", { ...payment, value: 419.16, netValue: 409.16, confirmedDate: "2026-01-01", paymentDate: "2026-01-01", creditDate: "2026-01-01" }, { ...subscription, cycle: "annual" }, "2026-01-01T03:00:00Z");
  const interval = { from: "2026-01-01T03:00:00Z", to: "2026-02-01T03:00:00Z", providerEnvironment: "production" };
  const cash = await h.summary.financialSummary({ ...interval, basis: "cash" });
  const accrual = await h.summary.financialSummary({ ...interval, basis: "accrual" });
  assert.equal(cash.revenueBrl.gross, "419.160000000000");
  assert.equal(h.money.parseMoney(accrual.revenueBrl.gross) < h.money.parseMoney("40"), true);
  assert.equal(h.money.parseMoney(accrual.revenueBrl.gross) > h.money.parseMoney("30"), true);
});
test("cash topups already include FX fees; consumption is not subtracted twice", async () => {
  const h = harness(); seedLocal(h);
  await h.ledger.recordFinancialEntry({ ...h.topup(1), paidBrlCents: 600, iofCents: 10, spreadCents: 20, feesCents: 30 }, "staff");
  await h.ledger.recordFinancialEntry({ id: uuid(2), kind: "fx_rate", usdBrl: "5.543", quality: "estimated", occurredAt: at, evidenceRef: "fx/snapshot" }, "staff");
  const report = await h.summary.financialSummary({ ...sumInput, basis: "cash", fxEntryId: uuid(2) });
  assert.equal(report.ai.cashTopupsBrl, "6.000000000000"); assert.equal(report.contributionBrl, "-6.000000000000");
  assert.equal(report.ai.totalBrl, "0.000554300000"); assert.equal(report.aiToNetRevenuePercent, null); assert.equal(report.marginPercent, null);
});
test("sandbox/test payments never enter production revenue", async () => {
  const h = harness();
  await h.payments.recordAsaasFinancialFacts("PAYMENT_RECEIVED", payment, { ...subscription, testMode: true }, at);
  assert.equal([...h.db.docs].some(([path]) => path.startsWith("financePayments/")), false);
  await h.payments.recordAsaasFinancialFacts("PAYMENT_RECEIVED", { ...payment, creditDate: from }, { ...subscription, environment: "sandbox" }, at);
  assert.equal((await h.summary.financialSummary({ ...sumInput, basis: "cash" })).revenueBrl.gross, "0.000000000000");
});
test("billing confirmation/receipt replay does not renew twice, reset shifts or redeem coupon twice", async () => {
  const h = harness(); const checkoutId = uuid(99);
  h.db.docs.set(`subscriptions/${checkoutId}`, { ...subscription, couponCode: "TEST" });
  h.db.docs.set("users/owner", { plan: "free" });
  const billing = h.load("src/core/payments/payment-event-service.ts");
  await billing.processPaymentEvent("PAYMENT_CONFIRMED", payment, at);
  const firstEnd = h.db.docs.get(`subscriptions/${checkoutId}`).currentPeriodEnd.toMillis();
  h.db.docs.get("users/owner").shifts.current = 1;
  await billing.processPaymentEvent("PAYMENT_RECEIVED", payment, at);
  assert.equal(h.db.docs.get(`subscriptions/${checkoutId}`).currentPeriodEnd.toMillis(), firstEnd);
  assert.equal(h.db.docs.get("users/owner").shifts.current, 1); assert.equal(h.db.docs.get("coupons/TEST").redemptions, 1);
});
test("late successful webhook after refund cannot reinstate Pro", async () => {
  const h = harness(); const checkoutId = uuid(99);
  h.db.docs.set(`subscriptions/${checkoutId}`, subscription); h.db.docs.set("users/owner", { plan: "pro" });
  const billing = h.load("src/core/payments/payment-event-service.ts");
  await billing.processPaymentEvent("PAYMENT_REFUNDED", { ...payment, status: "REFUNDED" }, at);
  await billing.processPaymentEvent("PAYMENT_CONFIRMED", payment, at);
  assert.equal(h.db.docs.get("users/owner").plan, "free"); assert.equal(h.db.docs.get(`subscriptions/${checkoutId}`).status, "refunded");
});
for (const role of ["superadmin", "admin", "support", "player", null]) test(`financial RBAC: ${role}`, async () => {
  const h = harness({ role }); const admin = h.load("src/core/admin/admin-service.ts");
  for (const permission of ["finance.read", "finance.manage"]) {
    const allowed = role === "superadmin" || role === "admin" && permission === "finance.read";
    if (allowed) await admin.requirePermission(permission); else await assert.rejects(admin.requirePermission(permission));
  }
});
test("financial route checks CSRF/permission, uses no-store and never exposes admin secrets", async () => {
  const h = harness({ role: "admin" }); const route = h.load("src/app/api/admin/ai/finance/route.ts");
  const request = { nextUrl: { searchParams: new URLSearchParams(sumInput) } };
  const report = await route.GET(request); assert.equal(report.status, 200); assert.equal(report.headers["Cache-Control"], "private, no-store");
  assert.equal(JSON.stringify(report).includes("fake-admin-secret"), false);
  assert.equal((await route.POST({})).status, 403);
  const denied = harness({ origin: false }); assert.equal((await denied.load("src/app/api/admin/ai/finance/route.ts").POST({})).status, 403);
});

test("recent provider totals cannot reduce the credit guard while billing data is provisional", async () => {
  const start = "2026-11-27"; const end = "2026-11-28";
  const h = harness({ fetch: async url => json({ data: [{ start_time: Date.parse(start) / 1000, end_time: Date.parse(end) / 1000, results: url.includes("usage/completions") ? [{ project_id: "proj_test", input_tokens: 10, input_cached_tokens: 0, output_tokens: 1, num_model_requests: 1 }] : [{ project_id: "proj_test", amount: { currency: "usd", value: "0.0001" } }] }], has_more: false, next_page: null }) });
  const id = seedLocal(h, "200000000"); h.db.docs.get(`aiUsageEvents/${id}`).createdAt = Timestamp.fromMillis(Date.parse(`${start}T12:00:00Z`));
  await h.ledger.recordFinancialEntry(h.topup(1), "staff");
  await h.reconciliation.reconcileOpenAI({ id: uuid(2), from: start, to: end }, "staff");
  assert.equal(h.credits().reconciliationUnits, "0");
  const report = await h.summary.financialSummary({ ...sumInput, from: `${start}T00:00:00Z`, to: `${end}T00:00:00Z` });
  assert.equal(report.ai.totalUsd, "0.000200000000"); assert.equal(report.ai.provisionalDays, 1); assert.equal(report.credit.balanceUsd, "0.999800000000");
});
test("first paid Pix period is not extended by an earlier authorization, and early renewal uses the next service period", async () => {
  const h = harness(); const checkoutId = uuid(99);
  h.db.docs.set(`subscriptions/${checkoutId}`, { ...subscription, providerPaymentId: payment.id, status: "active", currentPeriodEnd: Timestamp.fromDate(new Date("2026-12-20T03:00:00Z")) });
  h.db.docs.set("users/owner", { plan: "pro" });
  const billing = h.load("src/core/payments/payment-event-service.ts");
  await billing.processPaymentEvent("PAYMENT_CONFIRMED", payment, at);
  const state = h.db.docs.get(`subscriptions/${checkoutId}`);
  assert.equal(state.currentPeriodEnd.toDate().toISOString(), "2026-12-20T03:00:00.000Z");
  await billing.processPaymentEvent("PAYMENT_CONFIRMED", { ...payment, id: "pay_renewal", confirmedDate: "2026-12-10", paymentDate: "2026-12-10" }, at);
  assert.equal(h.db.docs.get(`subscriptions/${checkoutId}`).currentPeriodEnd.toDate().toISOString(), "2027-01-20T03:00:00.000Z");
  const fact = [...h.db.docs].find(([key, value]) => key.startsWith("financePayments/") && value.paymentId === "pay_renewal")[1];
  assert.equal(fact.serviceStart, "2026-12-20T03:00:00.000Z");
});
test("failed reconciliation records a sanitized failure and preserves prior credit totals", async () => {
  const h = harness({ fetch: async () => { throw new Error("fake-admin-secret private provider payload"); } });
  await h.ledger.recordFinancialEntry(h.topup(1), "staff");
  await assert.rejects(h.reconciliation.reconcileOpenAI({ id: uuid(2), from, to }, "staff"));
  const run = [...h.db.docs].find(([path]) => path.startsWith("aiFinanceRuns/"))[1];
  assert.equal(run.status, "failed"); assert.equal(JSON.stringify(run).includes("fake-admin-secret"), false); assert.equal(h.credits().creditUnits, "1000000000000");
});
test("webhook inbox retries failures and expired leases; only completed events are acknowledged as duplicates", async () => {
  const db = database(); let calls = 0; let fail = true;
  const load = runtime({ mocks: {
    "firebase-admin/firestore": { Timestamp, FieldValue: { serverTimestamp: () => Timestamp.now() } },
    "@/infrastructure/firebase/admin": { getFirebaseAdminFirestore: () => db },
    "@/core/payments/payment-settings-service": { getAsaasCredentials: async () => ({ webhookToken: "token" }) },
    "@/core/payments/payment-event-service": { processPaymentEvent: async () => { calls++; if (fail) throw new Error("injected"); }, processPixAuthorization: async () => {} },
    "next/server": { NextResponse: { json: (body, options = {}) => ({ body, status: options.status || 200 }) } },
  } });
  const route = load("src/app/api/webhooks/asaas/route.ts");
  const request = id => ({ headers: { get: name => name === "asaas-access-token" ? "token" : null }, text: async () => JSON.stringify({ id, event: "PAYMENT_RECEIVED", payment: { id: "pay_fixture" } }) });
  assert.equal((await route.POST(request("evt_1"))).status, 500); assert.equal(db.docs.get("paymentWebhookEvents/evt_1").status, "failed");
  fail = false; assert.equal((await route.POST(request("evt_1"))).status, 200);
  assert.equal((await route.POST(request("evt_1"))).body.duplicate, true); assert.equal(calls, 2);
  db.docs.set("paymentWebhookEvents/evt_2", { status: "processing", leaseUntil: Timestamp.fromMillis(now + 1000), attempts: 1 });
  assert.equal((await route.POST(request("evt_2"))).status, 503); assert.equal(calls, 2);
  db.docs.get("paymentWebhookEvents/evt_2").leaseUntil = Timestamp.fromMillis(0);
  assert.equal((await route.POST(request("evt_2"))).status, 200); assert.equal(calls, 3);
});

test("legacy Asaas import is read-only, validates checkout ownership and is idempotent", async () => {
  const h = harness({ fetch: async url => { assert.equal(url, "https://api.asaas.com/v3/payments/pay_test"); return json(payment); } });
  h.db.docs.set(`subscriptions/${uuid(99)}`, subscription);
  const service = h.load("src/core/finance/asaas-reconciliation.ts");
  const input = { id: uuid(1), checkoutId: uuid(99), paymentId: "pay_test" };
  await service.reconcileAsaasPayment(input, "staff");
  assert.equal((await service.reconcileAsaasPayment(input, "staff")).duplicate, true); assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].init.method || "GET", "GET");
  assert.equal(h.db.docs.has("users/owner"), false, "Financial import never activates a subscription");
  const unbound = harness({ fetch: async () => json({ ...payment, externalReference: uuid(98) }) });
  unbound.db.docs.set(`subscriptions/${uuid(99)}`, subscription);
  await assert.rejects(unbound.load("src/core/finance/asaas-reconciliation.ts").reconcileAsaasPayment(input, "staff"));
  assert.equal([...unbound.db.docs.keys()].some(key => key.startsWith("financePayments/")), false);
});
test("refund fee treatment remains unknown until review rather than assuming fees were returned", async () => {
  const h = harness();
  await h.payments.recordAsaasFinancialFacts("PAYMENT_RECEIVED", { ...payment, creditDate: from }, subscription, at);
  await h.payments.recordAsaasFinancialFacts("PAYMENT_REFUNDED", payment, subscription, at);
  const report = await h.summary.financialSummary({ ...sumInput, basis: "cash" });
  assert.equal(report.revenueBrl.refunds, "49.900000000000"); assert.equal(report.revenueBrl.net, null); assert.equal(report.dataQuality.paymentReviewRequired, 1);
});

test("incomplete AI consumption or revenue never masquerades as a zero total or absent revenue", async () => {
  const h = harness();
  h.db.docs.set(`aiUsageEvents/${"d".repeat(64)}`, { provider: "openai", environment: "development", project: "proj_test", createdAt: Timestamp.fromMillis(Date.parse(at)), cost: { status: "unavailable", amountUsd: null } });
  await h.payments.recordAsaasFinancialFacts("PAYMENT_RECEIVED", { ...payment, netValue: undefined, creditDate: from }, subscription, at);
  const report = await h.summary.financialSummary(sumInput);
  assert.equal(report.ai.totalUsd, null); assert.equal(report.ai.knownSubtotalUsd, "0.000000000000"); assert.equal(report.revenueBrl.net, null);
  assert.equal(report.aiToNetRevenuePercent, null); assert.equal(report.contributionBrl, null); assert.equal(report.noPositiveRevenue, null);
});
