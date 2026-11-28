import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { getAIBudgetConfig } from "@/core/ai/instrumentation";
import { financeId } from "./ledger-service";
import { providerCents, addMonthsClamped } from "./money";
type Data = Record<string, unknown>;
export function providerInstant(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00-03:00` : /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}-03:00` : value;
  const time = Date.parse(normalized); return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
export function paymentServiceStart(subscription: Data, paymentId: string, paidAt: string) {
  const last = subscription.lastEntitlementPaymentId;
  const previousPaidPeriod = typeof last === "string" && last !== paymentId || !last && typeof subscription.providerPaymentId === "string" && subscription.providerPaymentId !== paymentId && subscription.status === "active";
  const end = subscription.currentPeriodEnd;
  return previousPaidPeriod && end instanceof Timestamp && end.toMillis() > Date.parse(paidAt) ? end.toDate().toISOString() : paidAt;
}
/** Canonical facts per payment, never an additive revenue entry per webhook. */
export async function recordAsaasFinancialFacts(event: string, payment: Data, subscription: Data, eventAt?: string) {
  if (subscription.testMode === true || typeof payment.id !== "string") return;
  const config = getAIBudgetConfig(); const db = getFirebaseAdminFirestore();
  const providerEnvironment = subscription.environment === "production" ? "production" : "sandbox";
  const ref = db.collection("financePayments").doc(financeId(config.environment, providerEnvironment, payment.id));
  const observed = providerInstant(eventAt) || new Date().toISOString();
  const success = ["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"].includes(event);
  const received = event === "PAYMENT_RECEIVED";
  const gross = providerCents(payment.value);
  return db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref); const old = snapshot.data() || {};
    const paidAt = providerInstant(payment.confirmedDate) || providerInstant(payment.paymentDate) || observed;
    const serviceStart = old.confirmed ? old.serviceStart : success ? paymentServiceStart(subscription, String(payment.id), paidAt) : old.serviceStart || paidAt;
    const cycle = subscription.cycle === "annual" ? "annual" : "monthly";
    let feeCents = old.feeCents ?? null;
    if (success && payment.netValue !== undefined && payment.netValue !== null && (!old.observedAt || Date.parse(observed) >= Date.parse(old.observedAt))) {
      const net = providerCents(payment.netValue);
      if (net > gross) throw new Error("Valor líquido Asaas superior ao bruto.");
      feeCents = gross - net;
    }
    const refunds: Record<string, { cents: number; at: string }> = { ...(old.refunds || {}) };
    if (Array.isArray(payment.refunds)) for (const item of payment.refunds) {
      if (!item || typeof item !== "object") continue;
      const refund = item as Data;
      if (!["DONE", "CONFIRMED"].includes(String(refund.status))) continue;
      const at = providerInstant(refund.dateCreated); if (!at) throw new Error("Data do estorno não confirmada.");
      const cents = providerCents(refund.value);
      const key = financeId(String(payment.id), String(refund.id || refund.endToEndIdentifier || ""), at, String(cents));
      refunds[key] = { cents, at };
    }
    const refunded = Object.values(refunds).reduce((sum, item) => sum + item.cents, 0);
    if (refunded > gross) throw new Error("Estornos acima do pagamento.");
    const fullRefundAt = old.fullRefundAt || (event === "PAYMENT_REFUNDED" ? observed : null);
    const partialUnknown = event === "PAYMENT_PARTIALLY_REFUNDED" && refunded === 0;
    const refundReview = ["PAYMENT_REFUNDED", "PAYMENT_PARTIALLY_REFUNDED"].includes(event);
    const disputed = event.startsWith("PAYMENT_CHARGEBACK_") || event === "PAYMENT_AWAITING_CHARGEBACK_REVERSAL" || event === "PAYMENT_RECEIVED_IN_CASH_UNDONE";
    const manual = old.reviewResolution || null;
    const financialChange = old.grossCents !== undefined && (old.grossCents !== gross || old.refundedCents !== (fullRefundAt ? gross : refunded));
    const keepManual = manual && !financialChange && !(disputed && Date.parse(observed) > Date.parse(manual.recordedAt));
    const reviewRequired = old.confirmed && old.grossCents !== gross ? true : keepManual ? false : partialUnknown || refundReview || disputed || Boolean(old.reviewRequired && !fullRefundAt && refunded === 0) || Boolean(manual && financialChange);
    const facts = {
      schemaVersion: 1, financeFactId: ref.id, provider: "asaas", environment: config.environment, providerEnvironment,
      paymentId: payment.id, checkoutId: String(subscription.checkoutId || payment.externalReference || ""), cycle,
      planId: typeof subscription.planId === "string" ? subscription.planId : "pro",
      grossCents: gross, feeCents, feeSource: feeCents === null ? null : "asaas_net_value",
      confirmed: Boolean(old.confirmed || success), received: Boolean(old.received || received),
      confirmedAt: old.confirmedAt || (success ? paidAt : null),
      cashReceivedAt: old.cashReceivedAt || (received ? providerInstant(payment.creditDate) || observed : null),
      serviceStart, serviceEnd: old.confirmed ? old.serviceEnd : addMonthsClamped(serviceStart, cycle === "annual" ? 12 : 1),
      refunds, fullRefundAt, refundedCents: fullRefundAt ? gross : refunded,
      reviewResolution: keepManual ? manual : null, reviewRequired, status: !old.observedAt || Date.parse(observed) >= Date.parse(old.observedAt) ? String(payment.status || event) : old.status,
      observedAt: !old.observedAt || Date.parse(observed) >= Date.parse(old.observedAt) ? observed : old.observedAt,
      updatedAt: Timestamp.now(),
    };
    const { updatedAt, observedAt, ...version } = facts;
    const revisionRef = db.collection("financePaymentRevisions").doc(financeId(ref.id, JSON.stringify(version)));
    const revision = await transaction.get(revisionRef);
    if (!revision.exists) transaction.create(revisionRef, { ...version, observedAt, recordedAt: updatedAt });
    transaction.set(ref, facts);
  });
}
