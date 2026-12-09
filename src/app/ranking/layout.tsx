import { noIndexMetadata } from "@/core/seo/no-index";

export const metadata = noIndexMetadata;

export default function RankingLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
