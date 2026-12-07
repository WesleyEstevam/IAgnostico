"use client";

import Link from "next/link";
import { useState } from "react";
import { X } from "lucide-react";
import { PRO_PLAN_CTA_HREF } from "@/shared/constants/plans";

type ShiftCtaProps = {
  shiftsAvailable: number;
  plan: "free" | "pro";
};

export function ShiftCta({ shiftsAvailable, plan }: ShiftCtaProps) {
  const [showUpgrade, setShowUpgrade] = useState(shiftsAvailable <= 0);
  const isPro = plan === "pro";

  if (!showUpgrade) {
    return (
      <Link
        href="/especialidade"
        className="btn-pop w-full max-w-80 gap-3 bg-primary px-8 py-5 text-base text-primary-foreground shadow-[0_14px_30px_rgba(70,163,2,0.3),0_6px_0_0_var(--primary-dark)] ring-4 ring-primary/15 hover:ring-primary/30 sm:text-lg"
      >
        <span className="grid h-9 w-9 place-items-center rounded-full bg-white/20 text-xl text-white">▶</span>
        Iniciar plantão
      </Link>
    );
  }

  return (
    <div className="card-pop animate-bounce-in relative border-primary/25 bg-card p-6 text-center sm:p-8">
      <button
        type="button"
        onClick={() => setShowUpgrade(false)}
        aria-label={isPro ? "Fechar aviso sobre o plano Max" : "Fechar oferta do plano Pro"}
        className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20"
      >
        <X className="h-5 w-5" strokeWidth={3} />
      </button>
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-primary/15 text-3xl" aria-hidden="true">⚡</div>
      <h1 className="mt-4 text-2xl font-black">{isPro ? "Você aproveitou todos os plantões Pro de hoje!" : "Quer continuar treinando hoje?"}</h1>
      <p className="mt-2 font-bold text-muted-foreground">{isPro ? "O plano Max está chegando com mais plantões para você treinar ainda mais." : "Seus plantões gratuitos acabaram. Com o plano Pro, sua rotina de casos não precisa parar."}</p>
      {isPro ? (
        <p className="mt-6 rounded-2xl bg-primary/10 px-4 py-3 text-sm font-extrabold text-primary">Plano Max · em breve</p>
      ) : (
        <Link href={PRO_PLAN_CTA_HREF} className="btn-pop mt-6 w-full bg-primary text-primary-foreground shadow-[var(--shadow-pop)]">
          Conhecer o plano Pro
        </Link>
      )}
      <p className="mt-3 text-xs font-bold text-muted-foreground">Seus plantões {isPro ? "Pro" : "gratuitos"} serão renovados amanhã.</p>
    </div>
  );
}
