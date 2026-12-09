const PRODUCTION_SITE_URL = "https://iagnostico.com.br";

function asHttpsOrigin(value: string | undefined) {
  if (!value) return undefined;

  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

export const siteUrl =
  asHttpsOrigin(process.env.NEXT_PUBLIC_APP_URL) ??
  asHttpsOrigin(process.env.APP_URL) ??
  PRODUCTION_SITE_URL;

export function isProductionDeployment() {
  if (process.env.VERCEL_ENV) return process.env.VERCEL_ENV === "production";
  return siteUrl === PRODUCTION_SITE_URL && process.env.NODE_ENV === "production";
}

export function absoluteUrl(pathname = "/") {
  return new URL(pathname, `${siteUrl}/`).toString();
}

