import { moneyString } from "./money";
export function creditState(account: Record<string, unknown> | undefined, spent: bigint, reserved: bigint, now = Date.now()) {
  const data = account || {};
  const reviewRequired = Object.values(data.expirations as Record<string, { resolved: boolean; expiresAt: string }> || {}).some(item => !item.resolved && Date.parse(item.expiresAt) <= now);
  const balance = BigInt(String(data.creditUnits || "0")) - spent - BigInt(String(data.reconciliationUnits || "0"));
  return { status: !account?.fundingRecorded ? "not_registered" : reviewRequired ? "expiry_review_required" : "estimated",
    estimatedBalanceUsd: reviewRequired || !account?.fundingRecorded ? null : moneyString(balance),
    availableAfterReservationsUsd: reviewRequired || !account?.fundingRecorded ? null : moneyString(balance - reserved),
    balanceUnits: balance, blocked: !account?.fundingRecorded || reviewRequired };
}
