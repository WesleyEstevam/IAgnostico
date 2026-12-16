import "server-only";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { getPublicPlans } from "@/core/admin/plan-admin-service";
import { recordAsaasFinancialFacts, providerInstant, paymentServiceStart } from "@/core/finance/payment-facts";
import { addMonthsClamped } from "@/core/finance/money";
import { createNotification } from "@/core/notifications/notification-service";
type JsonObject = Record<string, unknown>;
const successfulPayments = new Set(["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"]);

export async function processPaymentEvent(event: string, payment?: JsonObject, eventAt?: string) {
  if (!payment || typeof payment.id !== "string") return;
  const firestore = getFirebaseAdminFirestore();
  let checkoutId = typeof payment.externalReference === "string" ? payment.externalReference : "";
  if (!checkoutId && typeof payment.subscription === "string") {
    const match = await firestore.collection("subscriptions").where("providerSubscriptionId", "==", payment.subscription).limit(1).get();
    checkoutId = match.docs[0]?.id ?? "";
  }
  if (!checkoutId) {
    const match = await firestore.collection("subscriptions").where("providerPaymentId", "==", payment.id).limit(1).get();
    checkoutId = match.docs[0]?.id ?? "";
  }
  if (!checkoutId) return;
  const subscriptionRef = firestore.collection("subscriptions").doc(checkoutId);
  const subscriptionDocument = await subscriptionRef.get();
  const subscription = subscriptionDocument.data();
  if (!subscriptionDocument.exists || typeof subscription?.uid !== "string") return;
  const uid = subscription.uid as string;
  const paymentRef = firestore.collection("users").doc(uid).collection("billingPayments").doc(payment.id);
  // Finance stores only allowlisted canonical payment facts; provider redelivery never adds revenue twice.
  await recordAsaasFinancialFacts(event, payment, { ...subscription, checkoutId }, eventAt);
  const plans = successfulPayments.has(event) ? await getPublicPlans() : [];
  await firestore.runTransaction(async transaction => {
    const [paymentDocument, currentSubscription] = await Promise.all([transaction.get(paymentRef), transaction.get(subscriptionRef)]);
    const previous = paymentDocument.data() || {};
    const data = currentSubscription.data() || subscription;
    const refunded = ["PAYMENT_REFUNDED", "PAYMENT_PARTIALLY_REFUNDED"].includes(event);
    const alreadyRefunded = previous.refundSeen === true || ["REFUNDED", "PARTIALLY_REFUNDED", "REFUND_REQUESTED"].includes(previous.status);
    const alreadyGranted = previous.entitlementGranted === true || Boolean(previous.paidAt);
    const paidAt = providerInstant(payment.confirmedDate) || providerInstant(payment.paymentDate) || providerInstant(eventAt) || new Date().toISOString();
    const amountCents = typeof payment.value === "number" ? Math.round(payment.value * 100) : data.amountCents ?? 0;
    const status = typeof payment.status === "string" ? payment.status : event.replace("PAYMENT_", "");
    if (data.testMode !== true) transaction.set(paymentRef, {
      provider: "asaas", providerPaymentId: payment.id, providerSubscriptionId: payment.subscription ?? data.providerSubscriptionId ?? null,
      checkoutId, description: `Plano ${data.planId ?? "IAgnóstico"}`, method: payment.billingType ?? data.method ?? null,
      amountCents, status: alreadyRefunded && successfulPayments.has(event) ? previous.status : status,
      paidAt: previous.paidAt || (successfulPayments.has(event) ? Timestamp.fromDate(new Date(paidAt)) : null),
      entitlementGranted: alreadyGranted || successfulPayments.has(event) && !alreadyRefunded,
      refundSeen: alreadyRefunded || refunded, createdAt: previous.createdAt ?? FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    if (!(successfulPayments.has(event) && (alreadyRefunded || alreadyGranted))) transaction.set(subscriptionRef, { providerPaymentId: payment.id, status: status.toLowerCase(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (successfulPayments.has(event) && data.testMode !== true && !alreadyRefunded) {
      if (!alreadyGranted) {
        const start = paymentServiceStart(data, String(payment.id), paidAt);
        const end = addMonthsClamped(start, data.cycle === "annual" ? 12 : 1);
        const plan = plans.find(item => item.id === data.planId);
        transaction.set(subscriptionRef, { status: "active", lastEntitlementPaymentId: payment.id, currentPeriodStart: Timestamp.fromDate(new Date(start)), currentPeriodEnd: Timestamp.fromDate(new Date(end)), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        transaction.set(firestore.collection("users").doc(uid), { plan: data.planId ?? "pro", subscriptionStatus: "active", ...(plan ? { shifts: { current: plan.dailyShifts, max: plan.dailyShifts } } : {}), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        if (typeof data.couponCode === "string" && data.couponCode) transaction.set(firestore.collection("coupons").doc(data.couponCode), { redemptions: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
      transaction.set(firestore.collection("checkoutSessions").doc(checkoutId), { status: "paid", paymentConfirmed: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    if (refunded && data.testMode !== true) {
      transaction.set(subscriptionRef, { status: "refunded", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      transaction.set(firestore.collection("users").doc(uid), { plan: "free", subscriptionStatus: "refunded", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
  });
  if (successfulPayments.has(event) && subscription.testMode !== true) {
    try {
      await createNotification({ uid, eventType: "payment.confirmed", category: "billing", priority: "high", title: "Pagamento confirmado", description: "Seu pagamento foi validado e o acesso ao seu plano está ativo.", href: "/planos-cobrancas", deduplicationKey: `payment.confirmed:${payment.id}` });
    } catch (error) { console.error("Falha não bloqueante ao notificar pagamento", error); }
  }
}

export async function processPixAuthorization(event: string, authorization?: JsonObject) {
  if (!authorization || typeof authorization.id !== "string") return;
  const firestore = getFirebaseAdminFirestore();
  const match = await firestore.collection("subscriptions").where("providerSubscriptionId", "==", authorization.id).limit(1).get();
  const subscriptionDocument = match.docs[0]; if (!subscriptionDocument) return; const checkoutId = subscriptionDocument.id; const subscriptionRef = subscriptionDocument.ref; const subscription = subscriptionDocument.data();
  const status = typeof authorization.status === "string" ? authorization.status.toLowerCase() : event.replace("PIX_AUTOMATIC_RECURRING_AUTHORIZATION_", "").toLowerCase();
  const batch = firestore.batch(); batch.set(subscriptionRef, { status, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  if (status === "active" && typeof subscription.uid === "string" && subscription.testMode !== true) {
    const plans = await getPublicPlans(); const plan = plans.find((item) => item.id === subscription.planId); const start = new Date(); const end = new Date(start); if (subscription.cycle === "annual") end.setFullYear(end.getFullYear() + 1); else end.setMonth(end.getMonth() + 1);
    batch.set(subscriptionRef, { currentPeriodStart: Timestamp.fromDate(start), currentPeriodEnd: Timestamp.fromDate(end) }, { merge: true });
    batch.set(firestore.collection("users").doc(subscription.uid), { plan: subscription.planId ?? "pro", subscriptionStatus: "active", ...(plan ? { shifts: { current: plan.dailyShifts, max: plan.dailyShifts } } : {}), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    batch.set(firestore.collection("checkoutSessions").doc(checkoutId), { status: "paid", paymentConfirmed: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  await batch.commit();
}

