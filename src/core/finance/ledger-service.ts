import "server-only";
import { createHash } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { getAIBudgetConfig } from "@/core/ai/instrumentation";
import { parseMoney } from "./money";

export const financeId = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const amount = z.string().regex(/^\d{1,9}(\.\d{1,12})?$/).refine(value => parseMoney(value) > BigInt(0));
const cents = z.number().int().min(0).max(100000000000);
const instant = z.string().datetime({ offset: true });
const base = { id: z.string().uuid(), occurredAt: instant, evidenceRef: z.string().regex(/^[a-zA-Z0-9_.:/-]{1,160}$/) };
export const financialEntrySchema = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("topup"), amountUsd: amount, paidBrlCents: cents.optional(), fxRateBrl: amount.optional(), fxQuality: z.enum(["effective", "estimated"]).optional(), iofCents: cents.optional(), spreadCents: cents.optional(), feesCents: cents.optional(), expiresAt: instant.optional() }).strict(),
  z.object({ ...base, kind: z.literal("credit_adjustment"), amountUsd: amount, direction: z.enum(["credit", "debit"]), reasonCode: z.enum(["provider_credit", "invoice_correction", "opening_credit_total"]) }).strict(),
  z.object({ ...base, kind: z.literal("credit_expiration"), amountUsd: z.string().regex(/^\d{1,9}(\.\d{1,12})?$/), topupId: z.string().uuid() }).strict(),
  z.object({ ...base, kind: z.literal("expense"), amountBrlCents: cents.refine(value => value > 0), category: z.enum(["domain", "hosting", "other"]), serviceStart: instant, serviceEnd: instant }).strict(),
  z.object({ ...base, kind: z.literal("expense_reversal"), originalId: z.string().uuid() }).strict(),
  z.object({ ...base, kind: z.literal("payment_review"), paymentFactId: z.string().regex(/^[a-f0-9]{64}$/), feeCents: cents, refundedCents: cents, refundAt: instant.optional(), cashReceivedAt: instant.optional(), serviceStart: instant.optional(), serviceEnd: instant.optional() }).strict(),
  z.object({ ...base, kind: z.literal("fx_rate"), usdBrl: amount, quality: z.enum(["effective", "estimated"]) }).strict(),
]);
export type FinancialEntryInput = z.infer<typeof financialEntrySchema>;
export class FinanceConflictError extends Error {}
export async function recordFinancialEntry(raw: unknown, actorUid: string) {
  const input = financialEntrySchema.parse(raw); const config = getAIBudgetConfig();
  if (Date.parse(input.occurredAt) > Date.now()) throw new Error("Lançamento futuro não confirmado.");
  if (input.kind === "topup" && input.expiresAt && Date.parse(input.expiresAt) <= Date.parse(input.occurredAt)) throw new Error("Expiração inválida.");
  if (input.kind === "payment_review" && (Boolean(input.serviceStart) !== Boolean(input.serviceEnd) || input.serviceStart && input.serviceEnd && Date.parse(input.serviceEnd) <= Date.parse(input.serviceStart) || input.cashReceivedAt && Date.parse(input.cashReceivedAt) > Date.now())) throw new Error("Datas da revisão inválidas.");
  if (input.kind === "payment_review" && input.refundAt && Date.parse(input.refundAt) > Date.now()) throw new Error("Estorno futuro não confirmado.");
  if (input.kind === "expense" && Date.parse(input.serviceEnd) <= Date.parse(input.serviceStart)) throw new Error("Competência inválida.");
  if (input.kind === "topup" && input.paidBrlCents !== undefined && (input.iofCents || 0) + (input.spreadCents || 0) + (input.feesCents || 0) > input.paidBrlCents) throw new Error("Taxas superiores ao desembolso.");
  const db = getFirebaseAdminFirestore(); const key = financeId(config.namespace, input.id);
  const ref = db.collection("financeLedger").doc(key); const creditRef = db.collection("aiCreditAccounts").doc(config.namespace);
  const fingerprint = financeId(JSON.stringify(input));
  return db.runTransaction(async transaction => {
    const previous = await transaction.get(ref);
    if (previous.exists) {
      if (previous.data()?.fingerprint !== fingerprint) throw new FinanceConflictError();
      return { id: input.id, duplicate: true };
    }
    const creditSnapshot = await transaction.get(creditRef); const credit = creditSnapshot.data() || {};
    let delta = BigInt(0); const expirations = { ...(credit.expirations || {}) };
    let reversal: Record<string, unknown> = {};
    if (input.kind === "topup") {
      delta = parseMoney(input.amountUsd);
      if (input.expiresAt) {
        if (Object.keys(expirations).length >= 200) throw new Error("Limite de créditos com validade: revisar cadastro.");
        expirations[input.id] = { expiresAt: input.expiresAt, resolved: false };
      }
    }
    if (input.kind === "credit_adjustment") delta = parseMoney(input.amountUsd) * BigInt(input.direction === "credit" ? 1 : -1);
    if (input.kind === "credit_expiration") {
      const topup = await transaction.get(db.collection("financeLedger").doc(financeId(config.namespace, input.topupId)));
      if (topup.data()?.kind !== "topup" || !expirations[input.topupId] || expirations[input.topupId].resolved || Date.parse(expirations[input.topupId].expiresAt) > Date.parse(input.occurredAt) || parseMoney(input.amountUsd) > parseMoney(topup.data()!.amountUsd)) throw new FinanceConflictError();
      expirations[input.topupId] = { ...expirations[input.topupId], resolved: true, evidenceEntryId: input.id };
      delta = -parseMoney(input.amountUsd);
    }
    if (input.kind === "payment_review") {
      const factRef = db.collection("financePayments").doc(input.paymentFactId);
      const fact = await transaction.get(factRef); const data = fact.data();
      if (!data || data.environment !== config.environment || input.feeCents > data.grossCents || input.refundedCents > data.grossCents || input.refundedCents > 0 && !input.refundAt) throw new FinanceConflictError();
      transaction.update(factRef, { reviewRequired: false,
        ...(input.cashReceivedAt ? { confirmed: true, received: true, cashReceivedAt: input.cashReceivedAt } : {}),
        ...(input.serviceStart && input.serviceEnd ? { confirmed: true, serviceStart: input.serviceStart, serviceEnd: input.serviceEnd } : {}),
        reviewResolution: { feeCents: input.feeCents, refundedCents: input.refundedCents,
        refundAt: input.refundAt || null, evidenceRef: input.evidenceRef, recordedAt: new Date().toISOString() }, updatedAt: Timestamp.now() });
    }
    if (input.kind === "expense_reversal") {
      const original = await transaction.get(db.collection("financeLedger").doc(financeId(config.namespace, input.originalId)));
      const reversalRef = db.collection("financeReversals").doc(financeId(config.namespace, input.originalId));
      const reversed = await transaction.get(reversalRef);
      if (original.data()?.kind !== "expense" || reversed.exists) throw new FinanceConflictError();
      const data = original.data()!;
      reversal = { amountBrlCents: data.amountBrlCents, category: data.category, serviceStart: data.serviceStart, serviceEnd: data.serviceEnd };
      transaction.create(reversalRef, { entryId: input.id, createdAt: Timestamp.now() });
    }
    transaction.create(ref, { ...input, ...reversal, fingerprint, namespace: config.namespace, environment: config.environment, project: config.project, actorUid, recordedAt: Timestamp.now() });
    if (["topup", "credit_adjustment", "credit_expiration"].includes(input.kind)) transaction.set(creditRef, {
      fundingRecorded: true, creditUnits: (BigInt(credit.creditUnits || "0") + delta).toString(), expirations, updatedAt: Timestamp.now(),
    }, { merge: true });
    transaction.create(db.collection("adminAuditLogs").doc(key), { actorUid, action: `finance.${input.kind}`, targetId: key, evidenceRef: input.evidenceRef, createdAt: Timestamp.now() });
    return { id: input.id, duplicate: false };
  });
}
export { creditState } from "./credit-state";
