import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { z } from "zod";
import { getFirebaseAdminFirestore } from "@/infrastructure/firebase/admin";
import { getAITelemetryUserId } from "./instrumentation";
import { usageDashboard, usageFiltersSchema } from "./analytics-service";
import { parseMoney, moneyString, MONEY_SCALE } from "@/core/finance/money";
import type { UsageRow } from "./complementary-charts";
export class ExportAccessError extends Error {}
export class ExportRateError extends Error {}
/** Quote every cell; protect spreadsheet formula injection, including leading control characters. */
export function csvCell(value: unknown) {
  let text = value === null || value === undefined ? "N/D" : String(value);
  if (/^[\s\u0000-\u001f]*[=+\-@]/u.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}
const columns = [
  "event_id",
  "created_at_utc",
  "created_at_fortaleza",
  "user_pseudonym",
  "plan_at_time",
  "feature",
  "processing_source",
  "case_id",
  "game_id",
  "specialty",
  "model",
  "status",
  "logical_request_id",
  "attempt_id",
  "generation_sent",
  "send_uncertain",
  "latency_ms",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_write_tokens",
  "reasoning_tokens",
  "cost_usd",
  "cost_brl_estimated",
  "fx_version",
  "fx_rate_brl",
  "fx_quality",
  "environment",
  "project",
];
export function csvRow(
  row: UsageRow,
  context?: {
    environment: string;
    project: string;
    fx: { id: string; rate: string; quality: string } | null;
  },
) {
  const utc = new Date(row.at).toISOString();
  const local = `${new Date(row.at - 10800000).toISOString().slice(0, -1)}-03:00`;
  return (
    [
      row.id,
      utc,
      local,
      row.user,
      row.plan,
      row.feature,
      row.source,
      row.caseId,
      row.gameId,
      row.specialty,
      row.model,
      row.status,
      row.logicalId,
      row.attempt || null,
      row.sent,
      row.uncertain,
      row.latency,
      row.input,
      row.output,
      row.cache,
      row.cacheWrite,
      row.reasoning,
      row.cost,
      row.cost !== null && context?.fx
        ? moneyString((parseMoney(row.cost) * parseMoney(context.fx.rate)) / MONEY_SCALE)
        : null,
      context?.fx?.id,
      context?.fx?.rate,
      context?.fx?.quality,
      context?.environment,
      context?.project,
    ]
      .map(csvCell)
      .join(",") + "\r\n"
  );
}
export const exportPageSchema = z
  .object({ id: z.string().uuid(), page: z.coerce.number().int().min(1).max(20) })
  .strict();
export async function createUsageExport(raw: unknown, actorUid: string) {
  const filters = usageFiltersSchema.parse(raw);
  const db = getFirebaseAdminFirestore();
  const actor = getAITelemetryUserId(actorUid);
  const rate = db.collection("aiExportRateLimits").doc(actor);
  await db.runTransaction(async (tx) => {
    const previous = (await tx.get(rate)).data();
    const current = previous && Date.now() - previous.windowAt < 600000;
    if (current && previous.count >= 2) throw new ExportRateError();
    tx.set(rate, {
      windowAt: current ? previous.windowAt : Date.now(),
      count: current ? previous.count + 1 : 1,
      expiresAt: Timestamp.fromMillis(Date.now() + 600000),
    });
  });
  const data = await usageDashboard(filters, { exportAll: true });
  const rows = data.exportRows!;
  const id = randomUUID();
  const pages = Math.max(1, Math.ceil(rows.length / 500));
  const expiresAt = Timestamp.fromMillis(Date.now() + 1800000);
  const chunks = Array.from(
    { length: pages },
    (_, i) =>
      (i === 0 ? columns.map(csvCell).join(",") + "\r\n" : "") +
      rows
        .slice(i * 500, (i + 1) * 500)
        .map((row) =>
          csvRow(row, {
            environment: data.environment,
            project: data.project,
            fx: data.quality.fx,
          }),
        )
        .join(""),
  );
  if (chunks.some((chunk) => Buffer.byteLength(chunk) > 900000)) throw new Error("EXPORT_CAPACITY");
  const sha256 = createHash("sha256")
    .update("\ufeff" + chunks.join(""))
    .digest("hex");
  const manifest = {
    id,
    actor,
    filters,
    environment: data.environment,
    project: data.project,
    createdAt: new Date().toISOString(),
    expiresAt,
    pages,
    rows: rows.length,
    sha256,
    totals: data.kpis,
    status: "ready",
  };
  await db.runTransaction(async (tx) => {
    tx.create(db.collection("aiUsageExports").doc(id), manifest);
    chunks.forEach((csv, index) =>
      tx.create(db.collection("aiUsageExportChunks").doc(`${id}-${index + 1}`), {
        csv,
        actor,
        exportId: id,
        expiresAt,
      }),
    );
    tx.create(db.collection("adminAuditLogs").doc(randomUUID()), {
      action: "ai.usage.export",
      actorUid,
      targetType: "aiExport",
      targetId: id,
      after: { rows: rows.length, sha256, environment: data.environment, project: data.project },
      exportId: id,
      environment: data.environment,
      project: data.project,
      rows: rows.length,
      sha256,
      createdAt: Timestamp.now(),
    });
  });
  return {
    id,
    pages,
    rows: rows.length,
    sha256,
    totals: data.kpis,
    createdAt: manifest.createdAt,
    expiresAt: expiresAt.toDate().toISOString(),
  };
}
export async function readUsageExport(raw: unknown, actorUid: string) {
  const input = exportPageSchema.parse(raw);
  const db = getFirebaseAdminFirestore();
  const actor = getAITelemetryUserId(actorUid);
  const manifest = (await db.collection("aiUsageExports").doc(input.id).get()).data();
  if (
    !manifest ||
    manifest.actor !== actor ||
    manifest.expiresAt.toMillis() <= Date.now() ||
    input.page > manifest.pages
  )
    throw new ExportAccessError();
  const chunk = (
    await db.collection("aiUsageExportChunks").doc(`${input.id}-${input.page}`).get()
  ).data();
  if (!chunk || chunk.actor !== actor || chunk.exportId !== input.id) throw new ExportAccessError();
  return { csv: String(chunk.csv), pages: Number(manifest.pages), id: input.id, page: input.page };
}
