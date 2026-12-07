"use client";

import Clarity from "@microsoft/clarity";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

const projectId = process.env.NEXT_PUBLIC_CLARITY_PROJECT_ID?.trim();

function interestArea(pathname: string) {
  if (pathname === "/") return "landing";
  if (pathname === "/registro") return "registration";
  if (pathname === "/login") return "login";
  if (pathname === "/dashboard") return "dashboard";
  if (pathname === "/especialidade") return "specialty_selection";
  if (pathname.startsWith("/preparacao/")) return "shift_preparation";
  if (pathname === "/caso") return "clinical_case";
  if (pathname === "/planos-cobrancas") return "billing";
  if (pathname === "/checkout") return "checkout";
  if (pathname === "/ajuda") return "support";
  return "other";
}

/** Behavioral analytics only: no user identifiers, query parameters or clinical content are sent. */
export function MicrosoftClarity() {
  const pathname = usePathname();
  const initialized = useRef(false);

  useEffect(() => {
    if (!projectId) return;
    if (!initialized.current) {
      Clarity.init(projectId);
      initialized.current = true;
    }
    Clarity.event(`interest:${interestArea(pathname)}`);
  }, [pathname]);

  return null;
}
