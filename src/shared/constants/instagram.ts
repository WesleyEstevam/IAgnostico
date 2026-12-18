const HANDLE_PATTERN = /^[A-Za-z0-9._]{1,30}$/;

export function normalizeInstagramHandle(value: unknown) {
  if (typeof value !== "string") return null;
  const handle = value.trim().replace(/^@/, "");
  return HANDLE_PATTERN.test(handle) ? handle : null;
}

export function instagramProfileUrl(handle: string) {
  const normalized = normalizeInstagramHandle(handle);
  return normalized ? `https://www.instagram.com/${encodeURIComponent(normalized)}/` : null;
}
