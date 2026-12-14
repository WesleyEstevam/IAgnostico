"use client";

import { AI_TEXT_LIMITS } from "@/core/ai/limits";
import Link from "next/link";
import Image from "next/image";
import { Navbar } from "@/presentation/components/shared/navbar";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEmergencyAmbience } from "@/presentation/hooks/use-emergency-ambience";
import { useChatBubbleSound } from "@/presentation/hooks/use-chat-bubble-sound";
import { refreshAuthSession } from "@/presentation/auth/auth-store";

type Msg = { who: "patient" | "you"; text: string };
type CaseResult = {
  reason: "tempo" | "diagnostico";
  evaluation: "correct" | "partial" | "incorrect" | "unavailable";
  correct: boolean;
  xpEarned: number;
  remainingSeconds: number;
  feedback: string;
};
type ClinicalCase = {
  id: string;
  specialtyLabel: string;
  requestedSpecialty: "cardiologia" | "clinica-geral" | "infectologia" | "aleatorio";
  difficulty: "facil" | "intermediario" | "dificil";
  title: string;
  setting: string;
  summary: string;
  patient: { name: string; age: number; avatar: string };
  initialMessages: Msg[];
  fallbackReply: string;
  exams: Array<{
    id: string;
    name: string;
    category: string;
    result: string;
    state: "normal" | "alterado" | "inespecifico";
  }>;
  durationSeconds: number;
  remainingSeconds: number;
  maxXp: number;
  sourceRefs: string[];
  chatMessages: Msg[];
  remainingChatMessages: number;
};

export default function CasePage() {
  const [clinicalCase, setClinicalCase] = useState<ClinicalCase>();
  const [loadError, setLoadError] = useState<string>();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [revealedExams, setRevealedExams] = useState<Set<string>>(() => new Set());
  const [examSearch, setExamSearch] = useState("");
  const [examCategory, setExamCategory] = useState("Todos");
  const [input, setInput] = useState("");
  const [sendingMessage, setSendingMessage] = useState(false);
  const [chatError, setChatError] = useState<string>();
  const [remainingChatMessages, setRemainingChatMessages] = useState(3);
  const [mobileChatHeight, setMobileChatHeight] = useState<number>();
  const [showExitConfirmation, setShowExitConfirmation] = useState(false);
  const [hypothesis, setHypothesis] = useState("");
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [finishedReason, setFinishedReason] = useState<"tempo" | "diagnostico" | null>(null);
  const [result, setResult] = useState<CaseResult>();
  const [savingResult, setSavingResult] = useState(false);
  const [resultError, setResultError] = useState<string>();
  const hypothesisRef = useRef(hypothesis);
  const finishRef = useRef<(reason: "tempo" | "diagnostico") => void>(() => undefined);
  const savingRef = useRef(false);
  const chatInFlightRef = useRef(false);
  const pendingChatRef = useRef<{ message: string; requestId: string; appended: boolean } | null>(null);
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const chatMessageRefs = useRef(new Map<number, HTMLDivElement>());
  const { playing, start, stop, toggle } = useEmergencyAmbience();
  const { play: playChatBubble, unlock: unlockChatBubble } = useChatBubbleSound();
  const examCategories = clinicalCase
    ? ["Todos", ...new Set(clinicalCase.exams.map((exam) => exam.category))]
    : ["Todos"];
  const normalizedExamSearch = examSearch
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  const filteredExams = clinicalCase?.exams.filter((exam) => {
    const searchable = `${exam.name} ${exam.category}`
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    return (examCategory === "Todos" || exam.category === examCategory) &&
      (!normalizedExamSearch || searchable.includes(normalizedExamSearch));
  }) ?? [];

  useEffect(() => {
    const gameId = new URLSearchParams(window.location.search).get("partida");
    const controller = new AbortController();
    const load = async () => {
      try {
        if (!gameId)
          throw new Error(
            "Esta partida não foi encontrada. Volte ao dashboard e inicie um novo plantão.",
          );
        const response = await fetch(`/api/games/${encodeURIComponent(gameId)}`, {
          signal: controller.signal,
        });
        const payload = (await response.json()) as ClinicalCase & { error?: string };
        if (!response.ok) throw new Error(payload.error ?? "Não foi possível carregar o caso.");
        setClinicalCase(payload);
        setMsgs([...payload.initialMessages, ...payload.chatMessages]);
        setRemainingChatMessages(payload.remainingChatMessages);
        setSecondsRemaining(payload.remainingSeconds);
      } catch (error) {
        if (!controller.signal.aborted)
          setLoadError(
            error instanceof Error ? error.message : "Não foi possível carregar o caso.",
          );
      }
    };
    void load();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    hypothesisRef.current = hypothesis;
  });

  useEffect(() => {
    const chatMessages = chatMessagesRef.current;
    if (!chatMessages) return;

    chatMessages.scrollTo({ top: chatMessages.scrollHeight, behavior: "smooth" });
  }, [msgs, sendingMessage]);

  useLayoutEffect(() => {
    const firstVisibleMessage = Math.max(0, msgs.length - 4);
    const visibleMessages = msgs.slice(firstVisibleMessage);
    if (!visibleMessages.length) return;

    const messageHeight = visibleMessages.reduce((total, _, index) => {
      return total + (chatMessageRefs.current.get(firstVisibleMessage + index)?.offsetHeight ?? 0);
    }, 0);
    const gapsHeight = Math.max(visibleMessages.length - 1, 0) * 12;
    const verticalPadding = 40;

    setMobileChatHeight(messageHeight + gapsHeight + verticalPadding);
  }, [msgs]);

  const persistResult = async (reason: "tempo" | "diagnostico") => {
    if (savingRef.current || result) return;
    const gameId = new URLSearchParams(window.location.search).get("partida");
    savingRef.current = true;
    setFinishedReason(reason);
    setSavingResult(true);
    setResultError(undefined);
    stop();

    if (!gameId) {
      setResultError(
        "Esta partida não foi encontrada. Volte ao dashboard e inicie um novo plantão.",
      );
      savingRef.current = false;
      setSavingResult(false);
      return;
    }

    try {
      const response = await fetch("/api/games/finish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ gameId, hypothesis: hypothesisRef.current, reason }),
      });
      const payload = (await response.json()) as CaseResult & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? "Não foi possível salvar o resultado.");
      setResult(payload);
      setSecondsRemaining(payload.remainingSeconds);
      await refreshAuthSession();
    } catch (error) {
      setResultError(
        error instanceof Error ? error.message : "Não foi possível salvar o resultado.",
      );
    } finally {
      savingRef.current = false;
      setSavingResult(false);
    }
  };

  useEffect(() => {
    finishRef.current = (reason) => {
      void persistResult(reason);
    };
  });

  // Navegadores exigem um gesto do usuário para liberar áudio
  useEffect(() => {
    if (finishedReason || !clinicalCase) return;

    const kick = () => start();
    window.addEventListener("pointerdown", kick, { once: true });
    window.addEventListener("keydown", kick, { once: true });
    return () => {
      window.removeEventListener("pointerdown", kick);
      window.removeEventListener("keydown", kick);
    };
  }, [clinicalCase, finishedReason, start]);

  useEffect(() => {
    if (finishedReason || !clinicalCase) return;

    if (clinicalCase.remainingSeconds === 0) {
      finishRef.current("tempo");
      return;
    }
    const deadline = Date.now() + clinicalCase.remainingSeconds * 1000;
    const timer = window.setInterval(() => {
      const nextValue = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setSecondsRemaining(nextValue);

      if (nextValue === 0) {
        window.clearInterval(timer);
        finishRef.current("tempo");
      }
    }, 250);

    return () => window.clearInterval(timer);
  }, [clinicalCase, finishedReason]);

  const send = async () => {
    const message = input.trim();
    if (!message || chatInFlightRef.current || sendingMessage || finishedReason || remainingChatMessages <= 0) return;
    const gameId = new URLSearchParams(window.location.search).get("partida");
    if (!gameId) return;

    if (pendingChatRef.current?.message !== message) pendingChatRef.current = { message, requestId: crypto.randomUUID(), appended: false };
    const pending = pendingChatRef.current;
    if (!pending) return;
    chatInFlightRef.current = true;
    unlockChatBubble();
    setInput("");
    setChatError(undefined);
    setSendingMessage(true);
    if (!pending.appended) { setMsgs((current) => [...current, { who: "you", text: message }]); pending.appended = true; }

    try {
      // Preserve only an opaque id and a digest through reloads, never the question text.
      const storageKey = `iagnostico:chat:${gameId}`;
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(message)))).map(byte => byte.toString(16).padStart(2, "0")).join("");
      try {
        const stored = JSON.parse(sessionStorage.getItem(storageKey) || "null") as { digest?: string; requestId?: string } | null;
        if (stored?.digest === digest && stored.requestId && /^[a-f0-9-]{36}$/i.test(stored.requestId)) pending.requestId = stored.requestId;
        sessionStorage.setItem(storageKey, JSON.stringify({ digest, requestId: pending.requestId }));
      } catch { /* Browsers may disable storage; in-memory deduplication still applies. */ }
      const response = await fetch(`/api/games/${encodeURIComponent(gameId)}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message, requestId: pending.requestId }),
      });
      const payload = (await response.json()) as {
        reply?: string;
        remainingMessages?: number;
        error?: string;
        code?: string;
      };
      if (!response.ok || !payload.reply) {
        if (payload.code === "ai_request_failed") {
          pendingChatRef.current = null;
          try { sessionStorage.removeItem(storageKey); } catch { /* Storage can be unavailable. */ }
        }
        throw new Error(payload.error ?? "O paciente não conseguiu responder agora.");
      }
      pendingChatRef.current = null;
      try { sessionStorage.removeItem(storageKey); } catch { /* Storage can be unavailable. */ }
      setMsgs((current) => [...current, { who: "patient", text: payload.reply! }]);
      playChatBubble();
      if (typeof payload.remainingMessages === "number")
        setRemainingChatMessages(payload.remainingMessages);
    } catch (error) {
      setInput(message);
      setChatError(
        error instanceof Error ? error.message : "O paciente não conseguiu responder agora.",
      );
    } finally {
      chatInFlightRef.current = false;
      setSendingMessage(false);
    }
  };

  const finishCase = () => {
    void persistResult("diagnostico");
  };

  const formattedTime = `${String(Math.floor(secondsRemaining / 60)).padStart(2, "0")}:${String(secondsRemaining % 60).padStart(2, "0")}`;
  const resultTime = result
    ? `${String(Math.floor(result.remainingSeconds / 60)).padStart(2, "0")}:${String(result.remainingSeconds % 60).padStart(2, "0")}`
    : formattedTime;

  if (!clinicalCase)
    return (
      <div className="min-h-screen bg-background">
        <Navbar />
        <main className="grid min-h-[calc(100svh-4rem)] place-items-center px-4">
          <div className="card-pop max-w-md p-8 text-center">
            <div className="text-5xl">{loadError ? "🩺" : "⏳"}</div>
            <h1 className="mt-4 text-2xl font-extrabold">
              {loadError ? "Não foi possível abrir o caso" : "Preparando o caso clínico"}
            </h1>
            <p className="mt-2 font-bold text-muted-foreground">
              {loadError ?? "Carregando os dados do paciente com segurança…"}
            </p>
            {loadError && (
              <Link
                href="/dashboard"
                className="btn-pop mt-6 bg-primary text-primary-foreground shadow-[var(--shadow-pop)]"
              >
                Voltar ao dashboard
              </Link>
            )}
          </div>
        </main>
      </div>
    );

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <main data-clarity-mask className="mx-auto max-w-7xl px-4 sm:px-6 py-6">
        {/* Case header */}
        <div className="card-pop p-5 mb-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <div className="h-16 w-16 rounded-2xl bg-info/15 grid place-items-center text-4xl">
                {clinicalCase.patient.avatar}
              </div>
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-muted-foreground">
                  {clinicalCase.specialtyLabel} · {clinicalCase.setting} · {clinicalCase.difficulty}
                </div>
                <h1 className="text-2xl font-extrabold tracking-tight">{clinicalCase.title}</h1>
                <p className="text-sm text-muted-foreground font-bold">{clinicalCase.summary}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggle}
                aria-label={playing ? "Desligar trilha sonora" : "Ligar trilha sonora"}
                title={playing ? "Trilha de emergência: ligada" : "Trilha de emergência: desligada"}
                className="rounded-full border-2 border-border bg-card px-3 py-1.5 text-xs font-extrabold hover:border-primary transition-colors"
              >
                {playing ? "🔊 Trilha ON" : "🔇 Trilha OFF"}
              </button>
              <div
                className={`rounded-full px-3 py-1.5 text-xs font-extrabold tabular-nums ${
                  secondsRemaining <= 60
                    ? "bg-destructive/15 text-destructive animate-pulse"
                    : "bg-streak/15 text-streak"
                }`}
                role="timer"
                aria-label={`Tempo restante: ${formattedTime}`}
              >
                ⏱ {formattedTime}
              </div>
              <div className="rounded-full bg-xp/20 text-xp-foreground px-3 py-1.5 text-xs font-extrabold">
                ★ +{clinicalCase.maxXp} XP
              </div>
            </div>
          </div>
        </div>

        <div className="grid lg:grid-cols-3 gap-5">
          {/* Chat */}
          <div className="lg:col-span-2 card-pop p-0 overflow-hidden flex flex-col lg:h-[640px]">
            <div className="px-5 py-3 border-b-2 border-border flex items-center gap-3 bg-muted/40">
              <div className="h-9 w-9 rounded-full bg-info grid place-items-center text-info-foreground font-extrabold">
                P
              </div>
              <div>
                <div className="font-extrabold text-sm">
                  Paciente · {clinicalCase.patient.name}, {clinicalCase.patient.age}
                </div>
                <div className="text-[11px] text-primary font-bold">
                  ● online ·{" "}
                  {sendingMessage
                    ? "digitando…"
                    : remainingChatMessages > 0
                      ? `${remainingChatMessages} perguntas disponíveis`
                      : "cota de perguntas esgotada"}
                </div>
              </div>
            </div>

            <div
              ref={chatMessagesRef}
              className="max-lg:max-h-[var(--mobile-chat-height)] overflow-y-auto p-5 space-y-3 lg:max-h-none lg:flex-1"
              style={
                mobileChatHeight
                  ? ({ "--mobile-chat-height": `${mobileChatHeight}px` } as CSSProperties)
                  : undefined
              }
            >
              {msgs.map((m, i) => (
                <div
                  key={i}
                  ref={(element) => {
                    if (element) chatMessageRefs.current.set(i, element);
                    else chatMessageRefs.current.delete(i);
                  }}
                  className={`flex gap-2 ${m.who === "you" ? "justify-end" : ""}`}
                >
                  {m.who === "patient" && (
                    <div className="h-8 w-8 rounded-full bg-info grid place-items-center text-xs text-info-foreground font-extrabold">
                      P
                    </div>
                  )}
                  <div
                    className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-sm font-medium ${m.who === "you" ? "bg-primary text-primary-foreground rounded-tr-sm" : "bg-muted rounded-tl-sm"}`}
                  >
                    {m.text}
                  </div>
                </div>
              ))}
              {sendingMessage && (
                <div className="flex items-center gap-2">
                  <div className="h-8 w-8 rounded-full bg-info grid place-items-center text-xs text-info-foreground font-extrabold">
                    P
                  </div>
                  <div className="rounded-2xl rounded-tl-sm bg-muted px-4 py-2.5 text-sm font-bold text-muted-foreground animate-pulse">
                    Digitando…
                  </div>
                </div>
              )}
            </div>

            <div className="border-t-2 border-border bg-card p-3">
              {chatError && (
                <p role="alert" className="mb-2 text-xs font-bold text-destructive">
                  {chatError}
                </p>
              )}
              {remainingChatMessages <= 0 && !finishedReason && (
                <p
                  role="status"
                  className="mb-2 text-center text-xs font-semibold text-muted-foreground"
                >
                  Sua cota de perguntas para esse paciente se esgotou
                </p>
              )}
              <div className="flex gap-2">
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  maxLength={AI_TEXT_LIMITS.questionCharacters}
                  disabled={sendingMessage || Boolean(finishedReason) || remainingChatMessages <= 0}
                  placeholder={
                    remainingChatMessages > 0
                      ? "Pergunte ao paciente…"
                      : "Cota de perguntas esgotada"
                  }
                  className="flex-1 rounded-2xl border-2 border-border bg-muted/30 px-4 py-3 text-sm font-medium focus:outline-none focus:border-primary disabled:cursor-not-allowed disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={
                    sendingMessage ||
                    !input.trim() ||
                    Boolean(finishedReason) ||
                    remainingChatMessages <= 0
                  }
                  onClick={() => void send()}
                  className="btn-pop bg-primary text-primary-foreground shadow-[var(--shadow-pop)] text-sm disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {sendingMessage ? "Enviando…" : "Enviar"}
                </button>
              </div>
            </div>
          </div>

          {/* Right column */}
          <div className="space-y-5 lg:sticky lg:top-20 lg:h-[640px] lg:overflow-y-auto lg:overscroll-contain lg:pr-2">
            {/* Exams */}
            <div className="card-pop p-5">
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 font-extrabold">🧪 Solicitar exames</h3>
                </div>
                <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-[10px] font-extrabold text-muted-foreground">
                  {clinicalCase.exams.length} opções
                </span>
              </div>
              <div className="space-y-2 border-y border-border py-3">
                <label className="sr-only" htmlFor="exam-search">Pesquisar exame</label>
                <input
                  id="exam-search"
                  type="search"
                  value={examSearch}
                  onChange={(event) => setExamSearch(event.target.value)}
                  placeholder="Pesquisar exame..."
                  className="w-full rounded-xl border-2 border-border bg-muted/30 px-3 py-2 text-xs font-bold outline-none focus:border-primary"
                />
                <label className="sr-only" htmlFor="exam-category">Categoria de exame</label>
                <select
                  id="exam-category"
                  value={examCategory}
                  onChange={(event) => setExamCategory(event.target.value)}
                  className="w-full rounded-xl border-2 border-border bg-background px-3 py-2 text-xs font-bold outline-none focus:border-primary"
                >
                  {examCategories.map((category) => <option key={category}>{category}</option>)}
                </select>
              </div>
              <div className="mt-3 grid max-h-72 grid-cols-2 gap-2 overflow-y-auto pr-1">
                {filteredExams.map((exam) => (
                  <button
                    key={exam.id}
                    type="button"
                    onClick={() => setRevealedExams((current) => new Set(current).add(exam.id))}
                    className={`relative rounded-xl border-2 px-3 py-2.5 text-left text-xs font-extrabold transition-colors ${
                      revealedExams.has(exam.id)
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-card hover:border-primary hover:bg-accent"
                    }`}
                  >
                    <span className="block">{exam.name}</span>
                    <span className="mt-1 block text-[10px] font-bold text-muted-foreground">{exam.category}</span>
                  </button>
                ))}
                {filteredExams.length === 0 && (
                  <p className="col-span-2 rounded-xl bg-muted p-3 text-center text-xs font-bold text-muted-foreground">
                    Nenhum exame encontrado para a pesquisa.
                  </p>
                )}
              </div>
              {revealedExams.size > 0 && (
                <div className="mt-3 space-y-2 border-t border-border pt-3">
                  {clinicalCase.exams
                    .filter((exam) => revealedExams.has(exam.id))
                    .map((exam) => (
                      <article key={exam.id} className="rounded-xl bg-muted p-3 text-xs font-bold">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-info">{exam.name}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] ${
                            exam.state === "alterado"
                              ? "bg-destructive/10 text-destructive"
                              : exam.state === "inespecifico"
                                ? "bg-xp/15 text-xp-foreground"
                                : "bg-primary/10 text-primary"
                          }`}>
                            {exam.state === "alterado" ? "Alterado" : exam.state === "inespecifico" ? "Inespecífico" : "Sem alterações"}
                          </span>
                        </div>
                        <p className="mt-1 text-muted-foreground">{exam.result}</p>
                      </article>
                    ))}
                </div>
              )}
            </div>

            {/* Hypothesis */}
            <div className="card-pop p-5">
              <h3 className="font-extrabold mb-3 flex items-center gap-2">
                🎯 Hipótese diagnóstica
              </h3>
              <textarea
                value={hypothesis}
                maxLength={AI_TEXT_LIMITS.diagnosisCharacters}
                disabled={Boolean(finishedReason)}
                onChange={(e) => setHypothesis(e.target.value)}
                rows={4}
                placeholder="Digite sua principal hipótese diagnóstica…"
                className="w-full rounded-xl border-2 border-border bg-muted/30 p-3 text-sm font-medium focus:outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={finishCase}
                disabled={sendingMessage || savingResult || Boolean(result)}
                className="mt-3 btn-pop w-full bg-primary text-primary-foreground shadow-[var(--shadow-pop)] text-sm"
              >
                {savingResult
                  ? "Salvando resultado..."
                  : resultError
                    ? "Tentar salvar novamente"
                    : "Enviar diagnóstico"}
              </button>
              {resultError && (
                <p role="alert" className="mt-3 text-sm font-bold text-destructive">
                  {resultError}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowExitConfirmation(true)}
              className="block text-center text-sm font-extrabold text-muted-foreground hover:text-foreground"
            >
              ← Sair do caso
            </button>
          </div>
        </div>
      </main>

      {showExitConfirmation && !result && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-foreground/60 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="exit-case-title"
            aria-describedby="exit-case-description"
            className="card-pop animate-bounce-in w-full max-w-md p-6 text-center sm:p-8"
          >
            <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-streak/15 text-3xl" aria-hidden="true">
              ⚠️
            </div>
            <h2 id="exit-case-title" className="mt-4 text-2xl font-extrabold">
              Deseja sair deste caso?
            </h2>
            <p id="exit-case-description" className="mt-2 text-sm font-bold leading-relaxed text-muted-foreground">
              Se você sair agora, todo o progresso deste caso será perdido.
            </p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                autoFocus
                onClick={() => setShowExitConfirmation(false)}
                className="btn-pop bg-primary text-primary-foreground shadow-[var(--shadow-pop)]"
              >
                Continuar no caso
              </button>
              <Link
                href="/dashboard"
                className="btn-pop bg-muted text-foreground shadow-[var(--shadow-pop-muted)]"
              >
                Sair mesmo assim
              </Link>
            </div>
          </section>
        </div>
      )}

      {result && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-foreground/70 p-4 backdrop-blur-md">
          <section
            className="card-pop animate-bounce-in w-full max-w-2xl overflow-hidden border-0 bg-card shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="result-title"
          >
            <div
              className={`p-7 text-center text-white sm:p-9 ${result.evaluation === "correct" ? "bg-primary" : (result.evaluation === "partial" || result.evaluation === "unavailable") ? "bg-info" : "bg-streak"}`}
            >
              <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-white/20 text-4xl">
                {result.evaluation === "correct" ? (
                  "✓"
                ) : result.evaluation === "partial" ? (
                  "🎯"
                ) : result.reason === "tempo" ? (
                  "⏱"
                ) : (
                  <Image
                    src="/feedback-medica-3d.png"
                    alt="Médica em estilo 3D"
                    width={64}
                    height={64}
                    className="h-16 w-16 object-contain"
                  />
                )}
              </div>
              <div className="mt-5 flex justify-center">
                <span className="inline-flex items-center gap-2 rounded-full border-2 border-white/35 bg-white/20 px-5 py-2 text-sm font-extrabold uppercase tracking-[0.16em] shadow-lg backdrop-blur-sm">
                  <span aria-hidden="true">
                    {result.evaluation === "correct"
                      ? "✓"
                      : result.evaluation === "partial"
                        ? "◐"
                        : result.evaluation === "unavailable" ? "…" : "✕"}
                  </span>
                  {result.evaluation === "correct"
                    ? "Resposta correta"
                    : result.evaluation === "partial"
                      ? "Chegou perto"
                      : result.evaluation === "unavailable" ? "Avaliação indisponível" : "Resposta incorreta"}
                </span>
              </div>
              <h2 id="result-title" className="mt-2 text-3xl font-extrabold sm:text-4xl">
                {result.evaluation === "correct"
                  ? "Diagnóstico correto!"
                  : result.evaluation === "partial"
                    ? "Você chegou perto!"
                    : result.evaluation === "unavailable"
                      ? "Atendimento concluído"
                      : result.reason === "tempo"
                      ? "O tempo acabou"
                      : "Vamos revisar o caso"}
              </h2>
            </div>

            <div className="p-6 sm:p-8">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-xp/15 p-4 text-center">
                  <div className="text-2xl font-extrabold text-xp-foreground">
                    ★ +{result.xpEarned}
                  </div>
                  <div className="mt-1 text-xs font-bold uppercase text-muted-foreground">
                    XP ganho
                  </div>
                </div>
                <div className="rounded-2xl bg-info/10 p-4 text-center">
                  <div className="text-2xl font-extrabold text-info">{resultTime}</div>
                  <div className="mt-1 text-xs font-bold uppercase text-muted-foreground">
                    Tempo restante
                  </div>
                </div>
              </div>

              <div className="mt-5 rounded-2xl border-2 border-primary/25 bg-primary/5 p-5">
                <h3 className="flex items-center gap-2 font-extrabold">
                  <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/15">
                    <Image
                      src="/feedback-medica-3d.png"
                      alt=""
                      width={34}
                      height={34}
                      className="h-[34px] w-[34px] object-contain"
                      aria-hidden="true"
                    />
                  </span>
                  Feedback do caso
                </h3>
                <p className="mt-3 text-sm font-medium leading-relaxed text-muted-foreground">
                  {result.feedback}
                </p>
              </div>

              {clinicalCase.sourceRefs.length > 0 && (
                <div className="mt-4 rounded-2xl border border-border bg-muted/40 p-4">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
                    📚 Fontes do caso
                  </h3>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {clinicalCase.sourceRefs.map((source, index) => (
                      <a
                        key={source}
                        href={source}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-full bg-card px-3 py-1.5 text-xs font-extrabold text-info underline decoration-info/40 underline-offset-2 hover:decoration-info"
                        title={source}
                      >
                        {clinicalCase.sourceRefs.length === 1
                          ? "Abrir referência clínica ↗"
                          : `Abrir referência ${index + 1} ↗`}
                      </a>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                <Link
                  href={
                    result.evaluation === "correct"
                      ? `/preparacao/${clinicalCase.requestedSpecialty}?dificuldade=${clinicalCase.difficulty}`
                      : "/especialidade"
                  }
                  className="btn-pop bg-primary text-primary-foreground shadow-[var(--shadow-pop)]"
                >
                  {result.evaluation === "correct" ? "Continuar" : "Novo plantão"}
                </Link>
                <Link
                  href="/dashboard"
                  className="btn-pop bg-muted text-foreground shadow-[var(--shadow-pop-muted)]"
                >
                  Voltar ao dashboard
                </Link>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
