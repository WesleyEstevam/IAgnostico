// Integer arithmetic shared by financial ledgers; never aggregate IEEE-754 currency values.
export const MONEY_SCALE = BigInt("1000000000000");
export function parseMoney(value: string): bigint {
  if (!/^-?\d{1,12}(\.\d{1,12})?$/.test(value)) throw new Error("Valor monetário inválido.");
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = (negative ? value.slice(1) : value).split(".");
  const units = BigInt(whole) * MONEY_SCALE + BigInt(fraction.padEnd(12, "0"));
  return negative ? -units : units;
}
export function moneyString(value: bigint) {
  const abs = value < BigInt(0) ? -value : value;
  return `${value < BigInt(0) ? "-" : ""}${abs / MONEY_SCALE}.${String(abs % MONEY_SCALE).padStart(12, "0")}`;
}
export function providerDecimal(value: unknown): bigint {
  if (typeof value === "string") return parseMoney(value);
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Valor do provedor inválido.");
  const text = String(value);
  if (!/[eE]/.test(text)) return parseMoney(text);
  // Expand scientific notation without arithmetic on currency floats.
  const match = /^(-?)(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(text);
  if (!match) throw new Error("Precisão monetária inválida.");
  const digits = match[2] + (match[3] || ""); const point = match[2].length + Number(match[4]);
  const expanded = point <= 0 ? `0.${"0".repeat(-point)}${digits}` : point >= digits.length ? digits + "0".repeat(point - digits.length) : `${digits.slice(0, point)}.${digits.slice(point)}`;
  return parseMoney(match[1] + expanded);
}
export function providerCents(value: unknown): number {
  const units = providerDecimal(value);
  if (units < BigInt(0) || units % BigInt("10000000000") !== BigInt(0)) throw new Error("Centavos inválidos.");
  const cents = Number(units / BigInt("10000000000"));
  if (!Number.isSafeInteger(cents)) throw new Error("Valor fora do limite.");
  return cents;
}
export const centsUnits = (value: number) => BigInt(value) * BigInt("10000000000");
export function allocatePeriod(amount: bigint, serviceStart: string, serviceEnd: string, from: string, to: string) {
  const start = Date.parse(serviceStart); const end = Date.parse(serviceEnd);
  if (!(end > start)) throw new Error("Período de competência inválido.");
  const left = Math.max(start, Math.min(end, Date.parse(from)));
  const right = Math.max(start, Math.min(end, Date.parse(to)));
  if (right <= left) return BigInt(0);
  const duration = BigInt(end - start);
  return amount * BigInt(right - start) / duration - amount * BigInt(left - start) / duration;
}
export function addMonthsClamped(iso: string, months: number) {
  const value = new Date(iso); const day = value.getUTCDate();
  value.setUTCDate(1); value.setUTCMonth(value.getUTCMonth() + months);
  const last = new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)).getUTCDate();
  value.setUTCDate(Math.min(day, last)); return value.toISOString();
}
