import Link from "next/link";
import { ArrowRight, BrainCircuit, ClipboardList, MessageCircleQuestion } from "lucide-react";
import { Navbar } from "@/presentation/components/shared/navbar";
import { publicPageMetadata } from "@/core/seo/public-page-metadata";

export const metadata = publicPageMetadata({
  title: "Simulador de casos clínicos com IA",
  description: "Pratique raciocínio clínico com pacientes simulados, perguntas, exames e feedback em uma plataforma online para estudantes de medicina.",
  pathname: "/simulador-de-casos-clinicos",
});

const questions = [
  {
    question: "O que é o simulador de casos clínicos IAgnóstico?",
    answer: "É uma ferramenta educacional online para praticar raciocínio clínico em casos simulados, com diálogo, solicitação de exames e formulação de hipóteses.",
  },
  {
    question: "O simulador é indicado para pacientes reais?",
    answer: "Não. O IAgnóstico foi desenvolvido para estudo e treinamento. Ele não substitui avaliação, diagnóstico, conduta ou supervisão profissional em situações reais.",
  },
  {
    question: "Quem pode usar casos clínicos simulados?",
    answer: "A plataforma é voltada a estudantes de medicina, internos e pessoas em preparação para residência que desejam treinar o raciocínio clínico.",
  },
];

export default function ClinicalCasesSimulatorPage() {
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: questions.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };

  return (
    <div className="min-h-screen bg-background">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema).replace(/</g, "\\u003c") }} />
      <Navbar />
      <main>
        <section className="border-b border-border bg-gradient-to-b from-primary/10 to-background">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <p className="text-sm font-extrabold uppercase tracking-wider text-primary">Treinamento médico online</p>
            <h1 className="mt-4 max-w-4xl text-4xl font-black tracking-tight sm:text-6xl">Simulador de casos clínicos para treinar o raciocínio clínico</h1>
            <p className="mt-6 max-w-3xl text-lg font-bold leading-relaxed text-muted-foreground">No IAgnóstico, você conversa com pacientes simulados, solicita exames e organiza hipóteses em cenários clínicos criados para estudo.</p>
            <div className="mt-8 flex flex-wrap gap-3"><Link href="/registro" className="btn-pop bg-primary text-primary-foreground shadow-[var(--shadow-pop)]">Começar gratuitamente <ArrowRight className="h-4 w-4" /></Link><Link href="/#planos" className="btn-pop bg-card text-foreground shadow-[var(--shadow-pop-muted)]">Conhecer os planos</Link></div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <h2 className="text-3xl font-black tracking-tight sm:text-4xl">Como funciona a simulação clínica online</h2>
          <div className="mt-8 grid gap-5 md:grid-cols-3">
            {[
              { icon: MessageCircleQuestion, title: "Converse com o paciente", text: "Faça perguntas para compreender o quadro relatado no caso simulado." },
              { icon: ClipboardList, title: "Solicite exames", text: "Use os exames disponíveis para complementar a investigação clínica do cenário." },
              { icon: BrainCircuit, title: "Formule hipóteses", text: "Registre seu raciocínio e receba um retorno educacional ao concluir a partida." },
            ].map(({ icon: Icon, title, text }) => <article key={title} className="card-pop p-6"><span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/15 text-primary"><Icon className="h-6 w-6" /></span><h3 className="mt-5 text-xl font-black">{title}</h3><p className="mt-2 font-bold leading-relaxed text-muted-foreground">{text}</p></article>)}
          </div>
        </section>

        <section className="bg-muted/40"><div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20"><h2 className="text-3xl font-black tracking-tight sm:text-4xl">Um jogo de diagnóstico médico para fins educacionais</h2><p className="mt-5 max-w-3xl font-bold leading-relaxed text-muted-foreground">Cada partida transforma o estudo em prática deliberada: você coleta informações, avalia possibilidades e aprende com o feedback. O IAgnóstico não realiza atendimento nem oferece diagnóstico para pacientes reais.</p><div className="mt-8 flex flex-wrap gap-x-6 gap-y-3 text-sm font-extrabold"><Link className="text-primary hover:underline" href="/diagnostico-com-ia">Como a IA apoia o treinamento médico</Link><Link className="text-primary hover:underline" href="/ajuda">Precisa de ajuda?</Link></div></div></section>

        <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6 sm:py-20"><h2 className="text-3xl font-black tracking-tight sm:text-4xl">Perguntas frequentes</h2><div className="mt-8 space-y-4">{questions.map(({ question, answer }) => <article key={question} className="card-pop p-6"><h3 className="text-lg font-black">{question}</h3><p className="mt-2 font-bold leading-relaxed text-muted-foreground">{answer}</p></article>)}</div></section>
      </main>
    </div>
  );
}

