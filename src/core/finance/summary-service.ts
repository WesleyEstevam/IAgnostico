import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { getAIBudgetConfig } from "@/core/ai/instrumentation";
import { eventCostUnits } from "./openai-reconciliation";
import { creditState } from "./credit-state";
import { moneyString, parseMoney, centsUnits, allocatePeriod, MONEY_SCALE } from "./money";

export const financialSummarySchema = z.object({ from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }), basis: z.enum(["cash", "accrual"]).default("accrual"), providerEnvironment: z.enum(["production", "sandbox"]).default("production"), fxEntryId: z.string().uuid().optional() }).strict().refine(v => Date.parse(v.to) > Date.parse(v.from) && Date.parse(v.to) - Date.parse(v.from) <= 31 * 86400000 && Date.parse(v.to) <= Date.now(), { message: "Intervalo inválido; máximo 31 dias." });
export type SummaryInput = z.infer<typeof financialSummarySchema>;
type Data = Record<string, unknown>;
const inside = (at: unknown, input: SummaryInput) => typeof at === "string" && Date.parse(at) >= Date.parse(input.from) && Date.parse(at) < Date.parse(input.to);
const scalar = (data: Data, key: string) => typeof data[key] === "number" ? data[key] as number : 0;
export function calculateRevenue(payments: Data[], input: SummaryInput) {
  let gross = BigInt(0); let refunds = BigInt(0); let fees = BigInt(0); let unknownFees = 0; let pendingReview = 0;
  for (const payment of payments) {
    if (payment.providerEnvironment !== input.providerEnvironment) continue;
    const reviewed = payment.reviewResolution as { feeCents: number; refundedCents: number; refundAt: string | null } | null;
    const effectivePayment = reviewed ? { ...payment, feeCents: reviewed.feeCents } : payment;
    const amount = centsUnits(scalar(payment, "grossCents"));
    const refunded = centsUnits(reviewed ? reviewed.refundedCents : scalar(payment, "refundedCents"));
    const start = String(payment.serviceStart); const end = String(payment.serviceEnd);
    const relevant = input.basis === "cash" ? inside(payment.cashReceivedAt, input) || inside(payment.fullRefundAt, input) || inside(reviewed?.refundAt, input) || Object.values(payment.refunds as Record<string, { at: string }> || {}).some(r => inside(r.at, input)) : Date.parse(start) < Date.parse(input.to) && Date.parse(end) > Date.parse(input.from);
    if (!relevant) continue;
    if (payment.reviewRequired) pendingReview++;
    if (input.basis === "accrual" && payment.confirmed) {
      gross += allocatePeriod(amount, start, end, input.from, input.to);
      refunds += allocatePeriod(refunded, start, end, input.from, input.to);
      if (effectivePayment.feeCents === null || effectivePayment.feeCents === undefined) unknownFees++;
      else fees += allocatePeriod(centsUnits(scalar(effectivePayment, "feeCents")), start, end, input.from, input.to);
    }
    if (input.basis === "cash" && payment.received) {
      if (inside(payment.cashReceivedAt, input)) {
        gross += amount;
        if (effectivePayment.feeCents === null || effectivePayment.feeCents === undefined) unknownFees++; else fees += centsUnits(scalar(effectivePayment, "feeCents"));
      }
      if (reviewed) {
        if (inside(reviewed.refundAt, input)) refunds += refunded;
        continue;
      }
      let listed = BigInt(0);
      for (const refund of Object.values(payment.refunds as Record<string, { cents: number; at: string }> || {})) {
        const units = centsUnits(refund.cents); listed += units; if (inside(refund.at, input)) refunds += units;
      }
      if (payment.fullRefundAt && inside(payment.fullRefundAt, input)) refunds += amount > listed ? amount - listed : BigInt(0);
    }
  }
  return { gross, refunds, fees, net: unknownFees || pendingReview ? null : gross - refunds - fees, unknownFees, pendingReview };
}
export type FinanceReportData = { payments: Data[]; entries: Data[]; reconciliations: Data[]; events: Data[]; account: Data | undefined; totalBudget: Data | undefined; config?: ReturnType<typeof getAIBudgetConfig> };
export async function financialSummary(raw: unknown, source?: FinanceReportData) {
  const input = financialSummarySchema.parse(raw); const db = getFirebaseAdminFirestore(); const config = source?.config ?? getAIBudgetConfig();
  const bounded = async (name: string, field: string, value: string) => {
    const result = await db.collection(name).where(field, "==", value).limit(2001).get();
    if (result.size > 2000) throw new Error("Volume exige paginação adicional; relatório não foi truncado.");
    return result.docs.map(doc => doc.data());
  };
  const [payments, entries, reconciliations, account, totalBudget] = source ? [source.payments, source.entries, source.reconciliations, { data: () => source.account }, { data: () => source.totalBudget }] : await Promise.all([
    bounded("financePayments", "environment", config.environment), bounded("financeLedger", "namespace", config.namespace), bounded("aiFinanceReconciliations", "namespace", config.namespace),
    db.collection("aiCreditAccounts").doc(config.namespace).get(), db.collection("aiBudgets").doc(`${config.namespace}-total`).get(),
  ]);
  const revenue = calculateRevenue(payments, input);
  let cost = BigInt(0); let unknownRequests = 0; let reconciledDays = 0; let provisionalDays = 0; let estimatedDays = 0;
  let unmatched = BigInt(0); let localTotal = BigInt(0);
  const from = Date.parse(input.from); const to = Date.parse(input.to);
  for (let day = Math.floor(from / 86400000) * 86400000; day < to; day += 86400000) {
    const result = source ? { size: 0, docs: source.events.filter(e => { const t = (e.createdAt as Timestamp).toMillis(); return t >= Math.max(day, from) && t < Math.min(day + 86400000, to); }).map(e => ({ data: () => e })) } : await db.collection("aiUsageEvents").where("createdAt", ">=", Timestamp.fromMillis(Math.max(day, from))).where("createdAt", "<", Timestamp.fromMillis(Math.min(day + 86400000, to))).limit(2001).get();
    if (result.size > 2000) throw new Error("Mais de 2000 eventos/dia; ampliar processamento paginado antes de gerar o relatório.");
    let local = BigInt(0);
    for (const doc of result.docs) {
      const event = doc.data();
      if (event.environment !== config.environment || event.project !== config.project || event.provider !== "openai") continue;
      const units = eventCostUnits(event); if (units === null) unknownRequests++; else local += units;
    }
    localTotal += local;
    const snapshot = reconciliations.find(r => r.day === new Date(day).toISOString().slice(0, 10));
    if (snapshot && day >= from && day + 86400000 <= to) {
      const provider = BigInt(snapshot.providerUnits); unmatched += provider - local;
      if (snapshot.status === "provisional") { cost += provider > local ? provider : local; provisionalDays++; }
      else { cost += provider; reconciledDays++; }
    } else { cost += local; estimatedDays++; }
  }
  let expenses = BigInt(0); let topupCash = BigInt(0); let unknownTopupCash = 0;
  const fx = input.fxEntryId ? entries.find(e => e.kind === "fx_rate" && e.id === input.fxEntryId) : null;
  if (input.fxEntryId && !fx) throw new Error("Versão de câmbio não encontrada.");
  for (const entry of entries) {
    if (["expense", "expense_reversal"].includes(entry.kind)) {
      const sign = BigInt(entry.kind === "expense" ? 1 : -1); const amount = centsUnits(entry.amountBrlCents);
      expenses += sign * (input.basis === "cash" ? inside(entry.occurredAt, input) ? amount : BigInt(0) : allocatePeriod(amount, entry.serviceStart, entry.serviceEnd, input.from, input.to));
    }
    if (entry.kind === "topup" && inside(entry.occurredAt, input)) {
      if (entry.paidBrlCents === undefined) unknownTopupCash++; else topupCash += centsUnits(entry.paidBrlCents);
    }
  }
  const costsComplete = unknownRequests === 0 || estimatedDays === 0 && provisionalDays === 0;
  const costBrl = fx ? cost * parseMoney(fx.usdBrl) / MONEY_SCALE : null;
  const aiExpense = input.basis === "cash" ? unknownTopupCash ? null : topupCash : costsComplete ? costBrl : null;
  const contribution = input.providerEnvironment !== "production" || revenue.net === null || aiExpense === null ? null : revenue.net - aiExpense - expenses;
  const ratio = input.providerEnvironment === "production" && revenue.net !== null && revenue.net > BigInt(0) && costBrl !== null && costsComplete ? moneyString(costBrl * BigInt(100) * MONEY_SCALE / revenue.net) : null;
  const balance = creditState(account.data(), BigInt(totalBudget.data()?.spentUnits || "0"), BigInt(totalBudget.data()?.reservedUnits || "0"));
  return {
    from: new Date(from).toISOString(), to: new Date(to).toISOString(), basis: input.basis, timezone: "America/Fortaleza", interval: "[from,to)", lastUpdated: new Date().toISOString(), providerEnvironment: input.providerEnvironment,
    revenueBrl: { gross: moneyString(revenue.gross), refunds: moneyString(revenue.refunds), paymentFees: revenue.unknownFees ? null : moneyString(revenue.fees), net: revenue.net === null ? null : moneyString(revenue.net) },
    ai: { totalUsd: costsComplete ? moneyString(cost) : null, knownSubtotalUsd: moneyString(cost), localEstimateUsd: moneyString(localTotal), unattributedDifferenceUsd: moneyString(unmatched), totalBrl: !costsComplete || costBrl === null ? null : moneyString(costBrl), cashTopupsBrl: unknownTopupCash ? null : moneyString(topupCash), reconciledDays, provisionalDays, estimatedDays, unknownRequests, fx: fx ? { id: fx.id, rate: fx.usdBrl, quality: fx.quality, evidenceRef: fx.evidenceRef } : null },
    credit: { status: balance.status, balanceKind: "estimated", balanceUsd: balance.estimatedBalanceUsd, availableAfterReservationsUsd: balance.availableAfterReservationsUsd, reservedUsd: moneyString(BigInt(totalBudget.data()?.reservedUnits || "0")), enforced: config.creditEnforced },
    expensesBrl: moneyString(expenses), contributionBrl: contribution === null ? null : moneyString(contribution), marginPercent: contribution !== null && revenue.gross > BigInt(0) ? moneyString(contribution * BigInt(100) * MONEY_SCALE / revenue.gross) : null,
    aiToNetRevenuePercent: ratio, noPositiveRevenue: revenue.net === null ? null : revenue.net <= BigInt(0),
    dataQuality: { revenueComplete: revenue.net !== null, coverage: "recorded_data_only", unknownPaymentFees: revenue.unknownFees, paymentReviewRequired: revenue.pendingReview, unknownTopupCash, unknownRequests, unrecordedHistoricalPayments: "not_backfilled", aiCostsComplete: costsComplete, reviewPayments: payments.filter(p => p.providerEnvironment === input.providerEnvironment && (p.reviewRequired || !p.reviewResolution && p.feeCents === null)).slice(0, 50).map(p => ({ id: p.financeFactId, paymentId: p.paymentId, reviewRequired: p.reviewRequired, feeUnknown: !p.reviewResolution && p.feeCents === null })), costsBasis: "provider_replaces_local_for_complete_utc_days", cashBasis: "topup_cash_outflows_not_token_consumption" },
  };
}
