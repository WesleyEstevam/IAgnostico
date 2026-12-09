import type { MetadataRoute } from "next";
import { getSiteContent } from "@/core/admin/site-content-service";
import { absoluteUrl, isProductionDeployment } from "@/core/seo/site-url";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!isProductionDeployment()) return [];

  try {
    const content = await getSiteContent();
    if (!content.allowIndexing) return [];

    return [
      { url: absoluteUrl("/") },
      { url: absoluteUrl("/ajuda") },
      { url: absoluteUrl("/simulador-de-casos-clinicos") },
      { url: absoluteUrl("/diagnostico-com-ia") },
    ];
  } catch {
    return [];
  }
}

