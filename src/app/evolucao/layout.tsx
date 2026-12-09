import type { ReactNode } from "react";
import { ProtectedRoute } from "@/presentation/auth/protected-route";
import { noIndexMetadata } from "@/core/seo/no-index";

export const metadata = noIndexMetadata;

export default function EvolucaoLayout({ children }: { children: ReactNode }) {
  return <ProtectedRoute>{children}</ProtectedRoute>;
}
