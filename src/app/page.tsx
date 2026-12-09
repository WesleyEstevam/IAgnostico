import Link from "next/link";
import { Nunito, Nunito_Sans } from "next/font/google";
import styles from "./landing.module.css";
import Image from "next/image";
import type { Metadata } from "next";
import { Instagram, Linkedin, Youtube } from "lucide-react";
import { Logo } from "@/presentation/components/shared/logo";
import { HelpButton } from "@/presentation/components/shared/help-button";
import { getCurrentFirebaseUser } from "@/infrastructure/firebase/session";
import { getPublicPlans } from "@/core/admin/plan-admin-service";
import { PricingSection } from "@/presentation/components/landing/pricing-section";
import { getSiteContent } from "@/core/admin/site-content-service";
import { getApplicationSettings } from "@/core/admin/application-settings-service";
import { PendingPaymentBanner } from "@/presentation/components/billing/pending-payment-banner";
import { PROFILE_AVATARS } from "@/shared/constants/profile";

const nunitoTitle = Nunito({ weight: "1000", subsets: ["latin", "latin-ext"], display: "swap", variable: "--font-landing-title" });
const nunitoSans = Nunito_Sans({ subsets: ["latin", "latin-ext"], display: "swap", variable: "--font-landing-body" });

export async function generateMetadata(): Promise<Metadata> {
  const content = await getSiteContent();
  const socialImagePath = content.socialImageUrl === "/iagnostico-logo-green-transparente.png"
    ? "/opengraph-image"
    : content.socialImageUrl;
  const socialImage = new URL(socialImagePath, content.canonicalUrl).toString();
  const logo = new URL(content.logoSquareUrl, content.canonicalUrl).toString();
  return { title: { absolute: content.seoTitle }, description: content.seoDescription, keywords: content.seoKeywords, alternates: { canonical: content.canonicalUrl }, robots: { index: content.allowIndexing, follow: content.allowIndexing }, icons: { icon: logo, apple: logo }, openGraph: { type: "website", locale: "pt_BR", url: content.canonicalUrl, siteName: "IAgnóstico", title: content.seoTitle, description: content.seoDescription, images: [{ url: socialImage, width: 1200, height: 630, alt: content.seoTitle }] }, twitter: { card: "summary_large_image", title: content.seoTitle, description: content.seoDescription, images: [socialImage] } };
}

export default async function Landing() {
  const [user, plans, content, settings] = await Promise.all([getCurrentFirebaseUser(), getPublicPlans(), getSiteContent(), getApplicationSettings()]);
  const ctaHref = user ? "/dashboard" : "/login";
  const canonicalUrl = new URL(content.canonicalUrl).origin;
  const socialProfiles = [settings.instagramUrl, settings.linkedinUrl, settings.youtubeUrl].filter(Boolean);
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${canonicalUrl}/#organization`,
        name: settings.productName,
        legalName: settings.legalName,
        alternateName: ["IAgnostico", "IA Gnostico"],
        email: settings.supportEmail,
        url: canonicalUrl,
        logo: new URL(content.logoSquareUrl, canonicalUrl).toString(),
        ...(socialProfiles.length ? { sameAs: socialProfiles } : {}),
      },
      {
        "@type": "WebSite",
        "@id": `${canonicalUrl}/#website`,
        name: settings.productName,
        url: canonicalUrl,
        inLanguage: "pt-BR",
        publisher: { "@id": `${canonicalUrl}/#organization` },
      },
      {
        "@type": "WebPage",
        "@id": `${canonicalUrl}/#webpage`,
        url: canonicalUrl,
        name: content.seoTitle,
        description: content.seoDescription,
        inLanguage: "pt-BR",
        isPartOf: { "@id": `${canonicalUrl}/#website` },
        about: { "@id": `${canonicalUrl}/#organization` },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${canonicalUrl}/#software`,
        name: settings.productName,
        applicationCategory: "EducationalApplication",
        operatingSystem: "Web",
        url: canonicalUrl,
        description: content.seoDescription,
        inLanguage: "pt-BR",
        publisher: { "@id": `${canonicalUrl}/#organization` },
        audience: { "@type": "EducationalAudience", educationalRole: "student" },
        featureList: ["Casos clínicos simulados", "Pacientes simulados por IA", "Solicitação de exames", "Feedback educacional"],
      },
    ],
  };
  const socialLinks = [
    { label: "Instagram", href: settings.instagramUrl, icon: Instagram },
    { label: "LinkedIn", href: settings.linkedinUrl, icon: Linkedin },
    { label: "YouTube", href: settings.youtubeUrl, icon: Youtube },
  ].filter((item) => item.href);

  return (
    <div className={`${styles.landing} ${nunitoTitle.variable} ${nunitoSans.variable} min-h-screen bg-background`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }} />
      <HelpButton floating />
      <PendingPaymentBanner />
      {/* HERO */}
      <section className="relative overflow-hidden">
        <div className="absolute -top-32 -left-32 h-96 w-96 rounded-full bg-primary blob" />
        <div className="absolute top-20 -right-32 h-96 w-96 rounded-full bg-info blob" />
        <div className="relative mx-auto max-w-7xl px-4 sm:px-6 pt-16 pb-24 grid lg:grid-cols-2 gap-12 items-center">
          <div className="animate-pop-in">
            <Image
              src="/iagnostico-logo-green-transparente.png"
              width={2035}
              height={773}
              alt="IAgnóstico"
              loading="eager"
              fetchPriority="high"
              className="h-20 w-auto object-contain sm:h-24"
            />
            <h1 className="mt-5 text-5xl sm:text-6xl lg:text-7xl font-extrabold tracking-tight leading-[0.95]">
              {content.heroTitle}
              <span className="block text-primary">{content.heroHighlight}</span>
            </h1>
            <p className="mt-5 text-lg text-muted-foreground max-w-xl">
              {content.heroDescription}
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href={ctaHref}
                className="btn-pop bg-primary text-primary-foreground text-base shadow-[var(--shadow-pop)] animate-glow-pulse"
              >
                {user ? "Acessar dashboard" : content.primaryCta}
              </Link>
              <Link
                href={ctaHref}
                className="btn-pop bg-card border-2 border-border text-foreground text-base shadow-[var(--shadow-pop-muted)]"
              >
                {content.secondaryCta}
              </Link>
            </div>
            <div className="mt-8 flex items-center gap-6 text-sm text-muted-foreground">
              <div className="flex -space-x-2">
                {PROFILE_AVATARS.map((avatar, index) => (
                  <Image
                    key={avatar.id}
                    src={avatar.src}
                    width={40}
                    height={40}
                    alt={`Avatar de jogador: ${avatar.label}`}
                    title={avatar.label}
                    className={`h-9 w-9 rounded-full border-2 border-background object-cover shadow-sm transition-transform duration-200 ease-out hover:z-10 hover:-translate-y-1.5 hover:scale-105 ${["bg-primary/20", "bg-info/20", "bg-xp/25", "bg-streak/20"][index]}`}
                  />
                ))}
              </div>
              <span>
                {content.socialProof}
              </span>
            </div>
          </div>

          {/* Phone mockup */}
          <div className="relative mx-auto w-full max-w-md">
            <div className="absolute inset-0 -z-10 rounded-[3rem] bg-primary/20 blur-3xl" />
            <div className="relative animate-float rounded-[2.5rem] bg-card border-2 border-border p-4 shadow-2xl">
              <div className="rounded-[2rem] bg-gradient-to-b from-accent/40 to-card p-5">
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-full bg-streak/20 grid place-items-center text-streak font-extrabold">
                      <Image
                        src="/dashboard-streak-3d.png"
                        alt=""
                        width={28}
                        height={28}
                        className="h-7 w-7 object-contain"
                      />
                    </div>
                    <span className="font-extrabold">12</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-8 w-8 rounded-full bg-xp/20 grid place-items-center text-xp-foreground font-extrabold">
                      <Image
                        src="/dashboard-xp-3d.png"
                        alt=""
                        width={28}
                        height={28}
                        className="h-7 w-7 object-contain"
                      />
                    </div>
                    <span className="font-extrabold">2.840 XP</span>
                  </div>
                </div>

                <div className="card-pop p-4 mb-3">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Caso #128 · Cardiologia
                  </div>
                  <div className="mt-1 font-extrabold">Homem, 54, dor torácica</div>
                  <div className="mt-3 flex items-center gap-2">
                    <div className="h-2 flex-1 rounded-full bg-muted overflow-hidden">
                      <div className="h-full w-3/4 rounded-full bg-primary" />
                    </div>
                    <span className="text-xs font-bold text-muted-foreground">75%</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex gap-2">
                    <div className="h-9 w-9 rounded-full bg-info grid place-items-center text-info-foreground font-extrabold">
                      P
                    </div>
                    <div className="rounded-2xl rounded-tl-sm bg-muted px-3 py-2 text-sm max-w-[80%]">
                      Comecei a sentir aperto no peito subindo escadas, doutor…
                    </div>
                  </div>
                  <div className="flex gap-2 justify-end">
                    <div className="rounded-2xl rounded-tr-sm bg-primary px-3 py-2 text-sm text-primary-foreground max-w-[80%]">
                      Há quanto tempo isso começou?
                    </div>
                  </div>
                </div>

                <button className="btn-pop w-full mt-4 bg-primary text-primary-foreground shadow-[var(--shadow-pop)]">
                  Solicitar exame
                </button>
              </div>
            </div>
            {/* Floating badges */}
            <div
              className="absolute -left-6 top-20 card-pop p-3 animate-float"
              style={{ animationDelay: "0.5s" }}
            >
              <Image
                src="/landing-trophy-3d.png"
                alt=""
                width={32}
                height={32}
                className="mx-auto h-8 w-8 animate-wiggle object-contain"
              />
              <div className="text-[10px] font-extrabold uppercase">+50 XP</div>
            </div>
            <div
              className="absolute -right-4 bottom-20 card-pop p-3 animate-float"
              style={{ animationDelay: "1.5s" }}
            >
              <Image
                src="/landing-stethoscope-3d.png"
                alt=""
                width={32}
                height={32}
                className="mx-auto h-8 w-8 animate-wiggle object-contain"
              />
              <div className="text-[10px] font-extrabold uppercase">Nível 14</div>
            </div>
          </div>
        </div>
      </section>

      {/* FEATURES */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-20">
        <div className="text-center max-w-2xl mx-auto">
          <div className="inline-flex rounded-full bg-info/15 text-info px-3 py-1 text-xs font-bold uppercase tracking-wider">
            {content.featuresEyebrow}
          </div>
          <h2 className="mt-4 text-4xl sm:text-5xl font-extrabold tracking-tight">
            {content.featuresTitle}
          </h2>
          <p className="mt-3 text-muted-foreground">
            {content.featuresDescription}
          </p>
        </div>

        <div className="mt-12 grid md:grid-cols-3 gap-5 stagger">
          {[
            {
              icon: "/landing-chat-3d.png",
              title: "Converse com o paciente",
              desc: "Anamnese guiada por IA, em linguagem natural. O paciente reage ao seu raciocínio.",
              tone: "info",
            },
            {
              icon: "/landing-exam-3d.png",
              title: "Solicite exames",
              desc: "Escolha entre laboratoriais e imagens. Cada pedido importa no seu score final.",
              tone: "primary",
            },
            {
              icon: "/dashboard-accuracy-3d.png",
              title: "Formule a hipótese",
              desc: "Receba feedback inteligente, com explicação clínica e referências.",
              tone: "xp",
            },
          ].map((f, i) => (
            <div key={i} className="card-pop card-jelly p-6">
              <div
                className={`h-14 w-14 rounded-2xl grid place-items-center text-3xl animate-wiggle ${f.tone === "info" ? "bg-info/15" : f.tone === "xp" ? "bg-xp/20" : "bg-accent"}`}
              >
                <Image
                  src={f.icon}
                  alt=""
                  width={48}
                  height={48}
                  className="h-12 w-12 object-contain"
                />
              </div>
              <h3 className="mt-4 text-xl font-extrabold">{f.title}</h3>
              <p className="mt-2 text-muted-foreground text-sm">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* GAMIFICATION */}
      <section className="bg-accent/30 border-y-2 border-border">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-20 grid lg:grid-cols-2 gap-12 items-center">
          <div>
            <div className="inline-flex rounded-full bg-xp/25 text-xp-foreground px-3 py-1 text-xs font-bold uppercase tracking-wider">
              Gamificação
            </div>
            <h2 className="mt-4 text-4xl sm:text-5xl font-extrabold tracking-tight">
              {content.gamificationTitle}
            </h2>
            <p className="mt-4 text-muted-foreground text-lg">
              {content.gamificationDescription}
            </p>
            <ul className="mt-6 space-y-3">
              {[
                { icon: "/dashboard-streak-3d.png", text: "Sequências diárias que motivam" },
                { icon: "/dashboard-xp-3d.png", text: "XP por raciocínio correto" },
                { icon: "/dashboard-level-3d.png", text: "Conquistas por especialidade" },
                { icon: "/landing-progress-3d.png", text: "Curva de evolução visual" },
              ].map((s, i) => (
                <li key={i} className="flex items-center gap-3 font-bold">
                  <Image
                    src={s.icon}
                    alt=""
                    width={30}
                    height={30}
                    className="h-[30px] w-[30px] object-contain"
                  />
                  {s.text}
                </li>
              ))}
            </ul>
          </div>
          <div className="grid grid-cols-2 gap-4 stagger">
            {[
              {
                v: "12",
                icon: "/dashboard-streak-3d.png",
                l: "Sequência de dias",
                bg: "bg-streak/15",
                c: "text-streak",
              },
              {
                v: "2.840",
                icon: "/dashboard-xp-3d.png",
                l: "XP total",
                bg: "bg-xp/20",
                c: "text-xp-foreground",
              },
              { v: "Nv 14", l: "Diagnosta", bg: "bg-info/15", c: "text-info" },
              { v: "87%", l: "Acerto médio", bg: "bg-primary/15", c: "text-primary" },
            ].map((s, i) => (
              <div key={i} className={`card-pop card-jelly p-6 ${s.bg}`}>
                <div
                  className={`flex items-center gap-2 text-3xl font-extrabold animate-tick ${s.c}`}
                >
                  {s.icon && (
                    <Image
                      src={s.icon}
                      alt=""
                      width={34}
                      height={34}
                      className="h-[34px] w-[34px] object-contain"
                    />
                  )}
                  {s.v}
                </div>
                <div className="mt-1 text-sm font-bold text-muted-foreground">{s.l}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* RANKING */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-20">
        <div className="grid lg:grid-cols-2 gap-12 items-center">
          <div className="card-pop p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="flex items-center gap-2 font-extrabold text-lg">
                <Image
                  src="/landing-trophy-3d.png"
                  alt=""
                  width={30}
                  height={30}
                  className="h-[30px] w-[30px] object-contain"
                />
                Ranking semanal
              </h3>
              <span className="text-xs font-bold text-muted-foreground">USP · Med</span>
            </div>
            <div className="space-y-2 stagger">
              {[
                { n: "Lara M.", xp: 1820, p: 1, c: "bg-xp" },
                { n: "Você", xp: 1640, p: 2, c: "bg-info", me: true },
                { n: "Pedro V.", xp: 1510, p: 3, c: "bg-streak" },
                { n: "Júlia R.", xp: 1240, p: 4, c: "bg-muted-foreground" },
                { n: "Caio A.", xp: 980, p: 5, c: "bg-muted-foreground" },
              ].map((u, i) => (
                <div
                  key={i}
                  className={`flex items-center gap-3 rounded-xl p-3 ${u.me ? "bg-info/10 border-2 border-info/40" : "bg-muted/40"}`}
                >
                  <div
                    className={`h-8 w-8 rounded-lg grid place-items-center text-sm font-extrabold text-white ${u.c}`}
                  >
                    {u.p}
                  </div>
                  <div className="flex-1 font-bold">{u.n}</div>
                  <div className="flex items-center gap-1 text-sm font-extrabold text-xp-foreground">
                    <Image
                      src="/dashboard-xp-3d.png"
                      alt=""
                      width={20}
                      height={20}
                      className="h-5 w-5 object-contain"
                    />
                    {u.xp}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div>
            <div className="inline-flex rounded-full bg-primary/15 text-primary px-3 py-1 text-xs font-bold uppercase tracking-wider">
              Comunidade
            </div>
            <h2 className="mt-4 text-4xl sm:text-5xl font-extrabold tracking-tight">
              {content.communityTitle}
            </h2>
            <p className="mt-4 text-muted-foreground text-lg">
              {content.communityDescription}
            </p>
            <Link
              href={ctaHref}
              className="mt-6 inline-flex btn-pop bg-primary text-primary-foreground shadow-[var(--shadow-pop)]"
            >
              Entrar na liga
            </Link>
          </div>
        </div>
      </section>

      {/* TESTIMONIALS */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 py-20">
        <h2 className="text-center text-4xl sm:text-5xl font-extrabold tracking-tight">
          {content.testimonialsTitle}
        </h2>
        <div className="mt-12 grid md:grid-cols-3 gap-5 stagger">
          {[
            {
              n: "Marina S.",
              u: "6º ano · UFMG",
              t: "Mudou meu jeito de estudar pra residência. Vicia.",
              c: "#58CC02",
            },
            {
              n: "Rafael T.",
              u: "Interno · UNIFESP",
              t: "Cada caso parece uma fase de jogo. Já cheguei a uma sequência de 45 dias.",
              c: "#1CB0F6",
            },
            {
              n: "Bia L.",
              u: "4º ano · USP",
              t: "Finalmente um app que ensina raciocínio, não decoreba.",
              c: "#FFC800",
            },
          ].map((t, i) => (
            <div key={i} className="card-pop card-jelly p-6">
              <Image
                src="/landing-chat-3d.png"
                alt=""
                width={36}
                height={36}
                className="mb-3 h-9 w-9 animate-wiggle object-contain"
              />
              <p className="font-bold text-lg leading-snug">“{t.t}”</p>
              <div className="mt-5 flex items-center gap-3">
                <Image
                  src={PROFILE_AVATARS[i].src}
                  alt={`Avatar de ${t.n}`}
                  title={PROFILE_AVATARS[i].label}
                  width={48}
                  height={48}
                  className="h-11 w-11 rounded-full border-2 border-background object-cover shadow-sm transition-transform duration-200 ease-out hover:-translate-y-1 hover:scale-105"
                  style={{ background: t.c }}
                />
                <div>
                  <div className="font-extrabold text-sm">{t.n}</div>
                  <div className="text-xs text-muted-foreground font-bold">{t.u}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <PricingSection plans={plans} ctaHref={ctaHref} authenticated={Boolean(user)} title={content.pricingTitle} description={content.pricingDescription} />

      <footer className="border-t-2 border-border">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-10 flex flex-col sm:flex-row items-center justify-between gap-4">
          <Logo />
          <div className="text-center sm:text-right"><p className="text-sm text-muted-foreground font-bold">{content.footerText}</p>{socialLinks.length > 0 && <nav aria-label="Redes sociais" className="mt-3 flex flex-wrap justify-center gap-2 sm:justify-end">{socialLinks.map(({ label, href, icon: Icon }) => <a key={label} href={href} target="_blank" rel="noreferrer" aria-label={`Acessar ${label}`} title={label} className="grid h-9 w-9 place-items-center rounded-full border-2 border-primary/20 bg-primary/10 text-primary transition hover:-translate-y-0.5 hover:border-primary/40 hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/20"><Icon className="h-4 w-4" aria-hidden="true" /></a>)}</nav>}</div>
        </div>
      </footer>
    </div>
  );
}
