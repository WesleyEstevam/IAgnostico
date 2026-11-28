import "server-only";
import type { AICost, AIUsage } from "./contracts";

export type AIPricingVersion = {
  id: string;
  model: string;
  serviceTier: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  inputContextMaxTokens: number;
  inputPerMillionUsd: string;
  cachedInputPerMillionUsd: string;
  cacheWritePerMillionUsd: string;
  outputPerMillionUsd: string;
  source: string;
  verifiedAt: string;
};

// Append a new version for price changes. Never edit a version used by events.
// No explicit cache writes/TTL are requested by the current gateway.
export const AI_PRICING_VERSIONS: readonly Readonly<AIPricingVersion>[] = Object.freeze([
  Object.freeze({
    id: "openai-gpt-6-luna-standard-short-2026-11-28-v1",
    model: "gpt-6-luna", serviceTier: "default",
    effectiveFrom: "2026-11-28T00:00:00.000Z", effectiveTo: null,
    inputContextMaxTokens: 272000,
    inputPerMillionUsd: "0.10", cachedInputPerMillionUsd: "0.01",
    cacheWritePerMillionUsd: "0.125", outputPerMillionUsd: "0.50",
    source: "https://developers.openai.com/api/docs/models/gpt-6-luna",
    verifiedAt: "2026-11-28T00:00:00.000Z",
  }),
]);

export function resolveAIPricing(model: string, serviceTier: string, at: string, versions = AI_PRICING_VERSIONS) {
  const time = Date.parse(at);
  if (!Number.isFinite(time)) return null;
  const matches = versions.filter((v) => v.model === model && v.serviceTier === serviceTier && Date.parse(v.effectiveFrom) <= time && (!v.effectiveTo || time < Date.parse(v.effectiveTo)));
  // Ambiguous versions must not silently choose a rate.
  return matches.length === 1 ? matches[0] : null;
}

// Integer pico-USD arithmetic (12 decimal places), serialized as decimal strings.
// A tariff with up to 6 decimals per million converts exactly to pico-USD/token.
function ratePicoUsdPerToken(rate: string) {
  if (!/^\d+(\.\d{1,6})?$/.test(rate)) throw new Error("Tarifa inválida.");
  const [whole, fraction = ""] = rate.split(".");
  return BigInt(whole) * BigInt(1000000) + BigInt(fraction.padEnd(6, "0"));
}
function usdString(picoUsd: bigint) {
  const scale = BigInt(1000000000000);
  return `${picoUsd / scale}.${String(picoUsd % scale).padStart(12, "0")}`;
}

export function estimateAICost(usage: AIUsage, model: string | null, tier: string | null, at: string, versions = AI_PRICING_VERSIONS): AICost {
  const tariff = model && tier ? resolveAIPricing(model, tier, at, versions) : null;
  if (!tariff) return { status: "unavailable", amountUsd: null, pricingVersionId: null, reason: "pricing_not_found" };
  const base = { pricingVersionId: tariff.id, amountUsd: null };
  if (usage.status !== "known" || usage.inputTokens === null || usage.outputTokens === null) return { ...base, status: "unavailable", reason: "usage_unknown" };
  if (usage.inputTokens > tariff.inputContextMaxTokens) return { ...base, status: "unavailable", reason: "context_tier_not_supported" };
  if (usage.cachedInputTokens === null || usage.cacheWriteTokens === null) return { ...base, status: "partial", reason: "cache_details_unknown" };
  const uncached = usage.inputTokens - usage.cachedInputTokens - usage.cacheWriteTokens;
  if (uncached < 0) return { ...base, status: "unavailable", reason: "usage_inconsistent" };
  const cost = BigInt(uncached) * ratePicoUsdPerToken(tariff.inputPerMillionUsd)
    + BigInt(usage.cachedInputTokens) * ratePicoUsdPerToken(tariff.cachedInputPerMillionUsd)
    + BigInt(usage.cacheWriteTokens) * ratePicoUsdPerToken(tariff.cacheWritePerMillionUsd)
    + BigInt(usage.outputTokens) * ratePicoUsdPerToken(tariff.outputPerMillionUsd);
  // Reasoning tokens are already part of outputTokens.
  return { status: "estimated", amountUsd: usdString(cost), pricingVersionId: tariff.id, reason: null };
}
