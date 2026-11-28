import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { AsaasGateway } from "@/infrastructure/payments/asaas-gateway";
import { getAsaasCredentials } from "@/core/payments/payment-settings-service";
import { recordAsaasFinancialFacts } from "./payment-facts";
import { financeId, FinanceConflictError } from "./ledger-service";
export const asaasReconciliationSchema = z.object({ id: z.string().uuid(), checkoutId: z.string().uuid(), paymentId: z.string().regex(/^pay_[a-zA-Z0-9_-]{1,100}$/) }).strict();
export async function reconcileAsaasPayment(raw: unknown, actorUid: string) {
  const input = asaasReconciliationSchema.parse(raw); const db = getFirebaseAdminFirestore();
  const auditRef = db.collection("adminAuditLogs").doc(financeId("asaas_import", input.id));
  const fingerprint = financeId(JSON.stringify(input));
  const previous = await auditRef.get();
  if (previous.exists) { if (previous.data()?.fingerprint !== fingerprint) throw new FinanceConflictError(); return { imported: true, duplicate: true, paymentId: input.paymentId }; }
  const [subscriptionDoc, settings] = await Promise.all([db.collection("subscriptions").doc(input.checkoutId).get(), getAsaasCredentials()]);
  const subscription = subscriptionDoc.data();
  if (!subscription || subscription.testMode === true || subscription.environment !== settings.environment) throw new FinanceConflictError();
  const payment = await new AsaasGateway().getPayment(input.paymentId);
  if (payment.id !== input.paymentId || !(payment.externalReference === input.checkoutId || typeof payment.subscription === "string" && payment.subscription === subscription.providerSubscriptionId || subscription.providerPaymentId === input.paymentId)) throw new FinanceConflictError();
  await recordAsaasFinancialFacts(`PAYMENT_${payment.status}`, payment, { ...subscription, checkoutId: input.checkoutId });
  await db.runTransaction(async transaction => {
    const current = await transaction.get(auditRef);
    if (current.exists) { if (current.data()?.fingerprint !== fingerprint) throw new FinanceConflictError(); return; }
    transaction.create(auditRef, { fingerprint, actorUid, action: "finance.asaas_reconciled", checkoutId: input.checkoutId, paymentId: input.paymentId, createdAt: Timestamp.now() });
  });
  return { imported: true, paymentId: input.paymentId, providerEnvironment: settings.environment };
}
