import type { MetadataRoute } from "next";
import { getSiteContent } from "@/core/admin/site-content-service";
import { absoluteUrl, isProductionDeployment } from "@/core/seo/site-url";

export const dynamic = "force-dynamic";

export default async function robots(): Promise<MetadataRoute.Robots> {
  const isProduction = isProductionDeployment();
  let allowIndexing = false;

  if (isProduction) {
    try {
      allowIndexing = (await getSiteContent()).allowIndexing;
    } catch {
      // A temporary configuration failure must not accidentally expose a preview to crawlers.
      allowIndexing = false;
    }
  }

  if (!allowIndexing) {
    return { rules: { userAgent: "*", disallow: "/" } };
  }

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/admin/",
        "/api/",
        "/caso/",
        "/checkout/",
        "/dashboard/",
        "/especialidade/",
        "/evolucao/",
        "/perfil/",
        "/planos-cobrancas/",
        "/preparacao/",
        "/ranking/",
      ],
    },
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}

