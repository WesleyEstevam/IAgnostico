import type { Metadata } from "next";
import { absoluteUrl } from "./site-url";

type PublicPageMetadataInput = {
  title: string;
  description: string;
  pathname: string;
};

export function publicPageMetadata({ title, description, pathname }: PublicPageMetadataInput): Metadata {
  const url = absoluteUrl(pathname);
  const image = absoluteUrl("/opengraph-image");

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      locale: "pt_BR",
      url,
      siteName: "IAgnóstico",
      title: `${title} — IAgnóstico`,
      description,
      images: [{ url: image, width: 1200, height: 630, alt: "IAgnóstico — treinamento de raciocínio clínico" }],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} — IAgnóstico`,
      description,
      images: [image],
    },
  };
}

