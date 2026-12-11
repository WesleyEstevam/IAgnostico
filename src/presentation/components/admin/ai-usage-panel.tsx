"use client";

import { useEffect, useRef, useState } from "react";
import { AIUsageChart as Chart, type ChartRow } from "./ai-usage-chart";
import { AIAdditionalCharts } from "./ai-additional-charts";
import { AIAlertsPanel } from "./ai-alerts-panel";
import { Activity, ArrowLeft, Coins, RefreshCw } from "lucide-react";
import { moneyString, parseMoney, MONEY_SCALE } from "@/core/finance/money";
import type { UsageDashboard } from "@/core/ai/analytics-service";

const labels: Record<string, string> = {
  perUser: "Por jogador ativo",
  perGame: "Por partida concluída",
  total: "Total local",
  free: "Gratuito",
  pro_monthly: "Pro mensal",
  pro_annual: "Pro anual",
  pro_unknown: "Pro — ciclo não registrado",
  unknown: "Plano não registrado",
  revenue: "Receita após estornos",
  ai: "IA",
  other: "Taxas e outras despesas",
  expenses: "Despesas totais",
  balance: "Saldo operacional",
};
const control =
  "min-w-0 rounded-xl border-2 border-border bg-background px-3 py-2 text-sm font-bold";
const count = (v: number | null) => (v === null ? "N/D" : new Intl.NumberFormat("pt-BR").format(v));
const localDate = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Fortaleza",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
function initialFilters() {
  const today = localDate(new Date());
  return {
    fromDate: `${today.slice(0, 7)}-01`,
    toDate: today,
    granularity: "day",
    plan: "all",
    feature: "all",
    specialty: "",
    model: "",
    user: "",
    caseId: "",
    gameId: "",
    status: "",
    basis: "accrual",
    environment: "",
    providerEnvironment: "production",
    fxEntryId: "",
    sort: "cost",
    direction: "desc",
  };
}
type Filters = ReturnType<typeof initialFilters>;
function query(filters: Filters, page: number, rankingPage: number) {
  const { fromDate, toDate, fxEntryId, environment, ...rest } = filters;
  const end = Math.min(Date.parse(`${toDate}T00:00:00-03:00`) + 86400000, Date.now());
  return new URLSearchParams({
    ...rest,
    ...(environment ? { environment } : {}),
    ...(fxEntryId ? { fxEntryId } : {}),
    from: new Date(`${fromDate}T00:00:00-03:00`).toISOString(),
    to: new Date(end).toISOString(),
    page: String(page),
    rankingPage: String(rankingPage),
  });
}
function Pager({
  page,
  pages,
  onChange,
}: {
  page: number;
  pages: number;
  onChange: (page: number) => void;
}) {
  return (
    <div className="mt-4 flex items-center justify-end gap-3 text-sm">
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        className={`${control} disabled:opacity-40`}
      >
        Anterior
      </button>
      <span>
        Página {page} de {pages}
      </span>
      <button
        type="button"
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
        className={`${control} disabled:opacity-40`}
      >
        Próxima
      </button>
    </div>
  );
}
function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <article className="card-pop p-5">
      <p className="text-xs font-extrabold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-3 break-words text-2xl font-black">{value}</p>
      <p className="mt-2 text-xs text-muted-foreground">{note}</p>
    </article>
  );
}
export function AIUsagePanel() {
  const [draft, setDraft] = useState<Filters>(initialFilters);
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [data, setData] = useState<UsageDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [rankingPage, setRankingPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [currency, setCurrency] = useState("USD");
  const [planMode, setPlanMode] = useState("total");
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState("");
  const generation = useRef(0);
  useEffect(() => {
    const controller = new AbortController();
    const id = ++generation.current;
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(`/api/admin/ai/usage?${query(filters, page, rankingPage)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Falha ao carregar o painel.");
        if (id === generation.current && !controller.signal.aborted) {
          if (page > body.history.pages) {
            setPage(body.history.pages);
            return;
          }
          if (rankingPage > body.ranking.pages) {
            setRankingPage(body.ranking.pages);
            return;
          }
          setData(body);
        }
      } catch (e) {
        if (!controller.signal.aborted && id === generation.current)
          setError(e instanceof Error ? e.message : "Falha ao atualizar.");
      } finally {
        if (!controller.signal.aborted && id === generation.current) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [filters, page, rankingPage, refresh]);
  async function exportCsv() {
    if (!data) return;
    setExporting(true);
    setExportStatus("Preparando snapshot da exportação…");
    try {
      const response = await fetch("/api/admin/ai/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data.filters),
      });
      const manifest = await response.json();
      if (!response.ok) throw new Error(manifest.error || "Não foi possível preparar o CSV.");
      const chunks = ["\ufeff"];
      for (let page = 1; page <= manifest.pages; page++) {
        setExportStatus(`Recebendo parte ${page} de ${manifest.pages}…`);
        const part = await fetch(`/api/admin/ai/export?id=${manifest.id}&page=${page}`, {
          cache: "no-store",
        });
        if (!part.ok) throw new Error("Exportação interrompida. Nenhum arquivo parcial foi salvo.");
        chunks.push(await part.text());
      }
      const text = chunks.join("");
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      const hash = Array.from(new Uint8Array(digest))
        .map((v) => v.toString(16).padStart(2, "0"))
        .join("");
      if (hash !== manifest.sha256)
        throw new Error("O CSV falhou na verificação de integridade. Tente novamente.");
      const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `iagnostico-consumo-ia-${manifest.id}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      setExportStatus(
        `${manifest.rows} registros exportados. Snapshot ${manifest.createdAt}; integridade SHA-256 verificada.`,
      );
    } catch (e) {
      setExportStatus(e instanceof Error ? e.message : "Falha na exportação.");
    } finally {
      setExporting(false);
    }
  }
  const apply = (next: Filters) => {
    setLoading(true);
    setFilters(next);
    setDraft(next);
    setPage(1);
    setRankingPage(1);
  };
  const set = (name: keyof Filters, value: string) =>
    setDraft((prev) => ({ ...prev, [name]: value }));
  function preset(value: string) {
    const now = new Date();
    const end = localDate(now);
    const start =
      value === "today"
        ? end
        : value === "week"
          ? localDate(new Date(now.getTime() - 6 * 86400000))
          : value === "year"
            ? `${end.slice(0, 4)}-01-01`
            : `${end.slice(0, 7)}-01`;
    setDraft((prev) => ({ ...prev, fromDate: start, toDate: end }));
  }
  const fx = data?.quality.fx ? Number(data.quality.fx.rate) : null;
  const money = (value: string | null, unit = currency) =>
    value === null || (unit === "BRL" && fx === null)
      ? "N/D"
      : `${unit === "USD" ? "US$" : "R$"} ${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 12 }).format(Number(unit === "BRL" ? moneyString((parseMoney(value) * parseMoney(data!.quality.fx!.rate)) / MONEY_SCALE) : value))}`;
  const brl = (value: string | null) =>
    value === null
      ? "N/D"
      : `R$ ${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 12 }).format(Number(value))}`;
  const k = data?.kpis;
  return (
    <main
      className="mx-auto max-w-[1600px] space-y-6 px-4 py-8 sm:px-6 lg:px-8"
      aria-busy={loading}
    >
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full bg-primary/15 px-3 py-1 text-xs font-extrabold uppercase text-primary">
            <Activity size={14} /> Operação e custos
          </div>
          <h1 className="mt-3 text-3xl font-black sm:text-4xl">Consumo de IA</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Uso registrado, créditos e resultado financeiro. Horário de Fortaleza (UTC−3).
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setRefresh((v) => v + 1);
          }}
          disabled={loading}
          className={`${control} flex items-center gap-2 disabled:opacity-50`}
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} /> Atualizar
        </button>
      </header>
      <form
        className="card-pop p-4 sm:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          apply(draft);
        }}
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="mr-2 text-sm font-extrabold">Período</span>
          {[
            ["today", "Hoje"],
            ["week", "Últimos 7 dias"],
            ["month", "Mês atual"],
            ["year", "Este ano"],
          ].map(([value, label]) => (
            <button key={value} type="button" className={control} onClick={() => preset(value)}>
              {label}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="grid gap-1 text-xs font-extrabold">
            De
            <input
              type="date"
              required
              className={control}
              value={draft.fromDate}
              onChange={(e) => set("fromDate", e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-extrabold">
            Até (inclusive)
            <input
              type="date"
              required
              max={localDate(new Date())}
              className={control}
              value={draft.toDate}
              onChange={(e) => set("toDate", e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-xs font-extrabold">
            Plano no momento do uso
            <select
              className={control}
              value={draft.plan}
              onChange={(e) => set("plan", e.target.value)}
            >
              <option value="all">Todos</option>
              {Object.entries(labels)
                .filter(([key]) => key.startsWith("pro_") || key === "free")
                .map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-extrabold">
            Funcionalidade
            <select
              className={control}
              value={draft.feature}
              onChange={(e) => set("feature", e.target.value)}
            >
              {[
                ["all", "Todas"],
                ["chat", "Chat do paciente"],
                ["diagnosis", "Diagnóstico (local + IA)"],
                ["local", "Classificação local"],
                ["exams", "Exames — sem instrumentação"],
              ].map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-extrabold">
            Especialidade
            <select
              className={control}
              value={draft.specialty}
              onChange={(e) => set("specialty", e.target.value)}
            >
              <option value="">Todas</option>
              {data?.options.specialties.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-extrabold">
            Modelo (retornado ou solicitado)
            <select
              className={control}
              value={draft.model}
              onChange={(e) => set("model", e.target.value)}
            >
              <option value="">Todos</option>
              {data?.options.models.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs font-extrabold">
            Agrupamento
            <select
              className={control}
              value={draft.granularity}
              onChange={(e) => set("granularity", e.target.value)}
            >
              <option value="day">Diário</option>
              <option value="week">Semanal (segunda a domingo)</option>
              <option value="month">Mensal</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs font-extrabold">
            Status
            <select
              className={control}
              value={draft.status}
              onChange={(e) => set("status", e.target.value)}
            >
              <option value="">Todos</option>
              {data?.options.statuses.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-extrabold">
            Jogador, caso, partida e financeiro
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ["user", "ID pseudônimo do jogador"],
              ["caseId", "ID do caso"],
              ["gameId", "ID da partida"],
            ].map(([name, label]) => (
              <label key={name} className="grid gap-1 text-xs font-extrabold">
                {label}
                <input
                  className={control}
                  value={draft[name as keyof Filters]}
                  onChange={(e) => set(name as keyof Filters, e.target.value)}
                />
              </label>
            ))}
            <label className="grid gap-1 text-xs font-extrabold">
              Regime financeiro
              <select
                className={control}
                value={draft.basis}
                onChange={(e) => set("basis", e.target.value)}
              >
                <option value="accrual">Competência</option>
                <option value="cash">Caixa</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs font-extrabold">
              Ambiente da aplicação
              <select
                className={control}
                value={draft.environment}
                onChange={(e) => set("environment", e.target.value)}
              >
                <option value="">Ambiente atual do servidor</option>
                {["production", "preview", "development", "test"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-extrabold">
              Pagamentos Asaas
              <select
                className={control}
                value={draft.providerEnvironment}
                onChange={(e) => set("providerEnvironment", e.target.value)}
              >
                <option value="production">Produção</option>
                <option value="sandbox">Sandbox (resultado indisponível)</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs font-extrabold">
              Câmbio registrado
              <select
                className={control}
                value={draft.fxEntryId}
                onChange={(e) => set("fxEntryId", e.target.value)}
              >
                <option value="">Sem conversão BRL</option>
                {data?.options.fx.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.rate} · {v.quality} · {v.at.slice(0, 10)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-xs font-extrabold">
              Ordenar ranking
              <select
                className={control}
                value={draft.sort}
                onChange={(e) => set("sort", e.target.value)}
              >
                <option value="cost">Custo</option>
                <option value="calls">Chamadas enviadas</option>
                <option value="games">Partidas iniciadas</option>
              </select>
            </label>
            <label className="grid gap-1 text-xs font-extrabold">
              Ordem
              <select
                className={control}
                value={draft.direction}
                onChange={(e) => set("direction", e.target.value)}
              >
                <option value="desc">Maior primeiro</option>
                <option value="asc">Menor primeiro</option>
              </select>
            </label>
          </div>
        </details>
        <div className="mt-5 flex flex-wrap gap-3">
          <button
            type="submit"
            className="btn-pop bg-primary px-5 py-2 text-sm font-extrabold text-primary-foreground"
          >
            Aplicar filtros
          </button>
          <button type="button" className={control} onClick={() => apply(initialFilters())}>
            Limpar filtros
          </button>
          <label className="ml-auto flex items-center gap-2 text-sm font-bold">
            Moeda do uso
            <select
              className={control}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              <option>USD</option>
              <option>BRL</option>
            </select>
          </label>
        </div>
      </form>
      <div role="status" className="text-sm text-muted-foreground">
        {loading
          ? "Atualizando registros…"
          : data
            ? `Atualizado em ${new Date(data.updatedAt).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" })} · Ambiente: ${data.environment} · Projeto: ${data.project}`
            : "Aguardando dados."}
      </div>
      {error && (
        <div role="alert" className="rounded-xl border-2 border-destructive p-4 text-sm font-bold">
          {error}{" "}
          {data
            ? "Os dados anteriores foram ocultados para evitar apresentar filtros ou valores desatualizados."
            : ""}
        </div>
      )}
      {data && !error && !loading && (
        <section
          aria-label="Resumo de créditos disponíveis"
          className="card-pop border-primary/35 bg-primary/5 p-5 sm:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/15 text-primary">
                <Coins size={22} aria-hidden="true" />
              </span>
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wide text-primary">
                  Créditos disponíveis
                </p>
                <p className="mt-1 text-3xl font-black">
                  {money(data.global.credit.availableAfterReservationsUsd, "USD")}
                </p>
              </div>
            </div>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
              {data.global.credit.availableAfterReservationsUsd === null
                ? "Saldo indisponível até que uma recarga seja registrada ou a conciliação dos créditos seja concluída."
                : `Saldo estimado após reservas de ${money(data.global.credit.reservedUsd, "USD")}.`}{" "}
              Estado: {data.global.credit.status}. Última conciliação: {data.global.lastReconciledAt
                ? new Date(data.global.lastReconciledAt).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" })
                : "N/D"}.
            </p>
          </div>
        </section>
      )}
      {data && !error && !loading && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void exportCsv()}
              disabled={exporting}
              className={`${control} disabled:opacity-50`}
            >
              {exporting ? "Exportando…" : "Exportar histórico CSV (todos os registros filtrados)"}
            </button>
            <p role="status" className="break-words text-xs text-muted-foreground">
              {exportStatus}
            </p>
          </div>
          <AIAlertsPanel environment={data.environment} fxOptions={data.options.fx} />
          <p className="break-words rounded-xl bg-muted p-3 text-xs">
            <strong>Filtros ativos:</strong> {data.filters.from} a {data.filters.to} · plano:{" "}
            {labels[data.filters.plan] || "Todos"} · função: {data.filters.feature} ·{" "}
            {data.filters.granularity}
            {[
              data.filters.specialty,
              data.filters.model,
              data.filters.status,
              data.filters.user,
              data.filters.caseId,
              data.filters.gameId,
            ]
              .filter(Boolean)
              .map((v) => ` · ${v}`)}
            . Intervalo final exclusivo.
          </p>
          <section aria-label="Créditos e custos globais" className="space-y-3">
            <h2 className="flex items-center gap-2 text-xl font-black">
              <Coins size={20} /> Visão global do projeto
            </h2>
            <p className="text-xs text-muted-foreground">
              Saldo, gasto de hoje/mês, projeção e G04 não mudam com filtros de jogador, plano ou
              especialidade. Saldo estimado pelo livro de créditos; não é o saldo oficial da OpenAI.
            </p>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <Metric
                label="Gasto hoje"
                value={money(data.global.today.totalUsd)}
                note={`${data.global.today.reconciledDays} dia(s) conciliado(s), ${data.global.today.provisionalDays} provisório(s), ${data.global.today.estimatedDays} estimado(s).`}
              />
              <Metric
                label="Gasto no mês"
                value={money(data.global.month.totalUsd)}
                note={`Diferença global sem atribuição: ${money(data.global.month.unattributedDifferenceUsd, "USD")}.`}
              />
              <Metric
                label="Projeção mensal"
                value={money(data.global.forecastUsd)}
                note={`Média dos dias completos do mês; exige ≥3 dias com uso. Esgotamento: ${data.global.depletionDays === null ? "N/D" : `${count(data.global.depletionDays)} dias`}.`}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Orçamento de referência: {money(data.global.referenceBudgetUsd, "USD")} · saldo /
              referência:{" "}
              {data.global.budgetPercent === null ? "N/D" : `${data.global.budgetPercent}%`} ·
              câmbio:{" "}
              {data.quality.fx
                ? `${data.quality.fx.rate} (${data.quality.fx.quality}), versão ${data.quality.fx.id}`
                : "N/D; selecione um lançamento de câmbio"}
              .
            </p>
          </section>
          <details className="card-pop p-4">
            <summary className="cursor-pointer font-extrabold">
              Histórico global de recargas e ajustes de crédito
            </summary>
            <p className="mt-2 text-xs text-muted-foreground">
              Últimos 100 lançamentos imutáveis; não altera os filtros de consumo.
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    {["Data", "Tipo / ID", "Crédito USD", "Desembolso BRL"].map((v) => (
                      <th key={v} className="p-2">
                        {v}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.creditHistory.map((e) => (
                    <tr key={e.id} className="border-t border-border">
                      <td className="p-2">
                        {new Date(e.at).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" })}
                      </td>
                      <td className="p-2">
                        {e.kind} {e.direction}
                        <p>{e.id}</p>
                      </td>
                      <td className="p-2">{money(e.amountUsd, "USD")}</td>
                      <td className="p-2">
                        {e.paidBrlCents === null ? "N/D" : brl(String(e.paidBrlCents / 100))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.creditHistory.length === 0 && <p>Nenhuma recarga ou ajuste registrado.</p>}
            </div>
          </details>
          <section
            aria-label="Indicadores filtrados"
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            <Metric
              label="Custo local filtrado"
              value={money(k!.cost)}
              note={`Subtotal conhecido: ${money(k!.knownCost)}. ${k!.unknown} evento(s) com custo pendente.`}
            />
            <Metric
              label="Chamadas enviadas"
              value={count(k!.calls)}
              note={`${k!.successes} sucessos · ${k!.errors} erros · ${k!.logicalCalls} chamadas lógicas · ${k!.uncertainAttempts} tentativas incertas.`}
            />
            <Metric
              label="Tokens de entrada / saída"
              value={`${count(k!.input)} / ${count(k!.output)}`}
              note={`Total (entrada + saída): ${count(k!.input === null || k!.output === null ? null : k!.input + k!.output)}. Cache leitura / escrita: ${count(k!.cache)} / ${count(k!.cacheWrite)} · raciocínio: ${count(k!.reasoning)}. Subconjuntos, sem soma duplicada.`}
            />
            <Metric
              label="Custo / partida concluída"
              value={money(k!.perCompletedGame)}
              note={`${k!.completed} concluídas / ${k!.started} iniciadas na coorte; ${k!.incomplete} incompletas excluídas da média.`}
            />
            <Metric
              label="Custo / jogador ativo"
              value={money(k!.perUser)}
              note={`${k!.activeUsers} jogadores com partida iniciada no período. Custo filtrado / ativos.`}
            />
            <Metric
              label="Chamadas evitadas"
              value={count(k!.localAvoided)}
              note="Classificações locais. Economia monetária: N/D, sem referência comparável medida."
            />
          </section>
          {data.history.total === 0 && (
            <p className="rounded-xl border-2 border-border p-4 text-sm">
              Nenhum evento registrado para estes filtros. Isso não comprova ausência de consumo no
              provedor.
              {filters.feature === "exams" ? " Exames ainda não possuem instrumentação de IA." : ""}
            </p>
          )}
          <Chart
            title="G01 · Consumo ao longo do tempo"
            subtitle={`Custos locais ${currency}; incluem apenas registros atribuídos. Lacunas indicam ausência de medição. Cache e raciocínio não são somados novamente.`}
            rows={data.timeline as ChartRow[]}
            keys={["total", "free", "pro_monthly", "pro_annual", "pro_unknown", "unknown"]}
            scale={currency === "BRL" ? fx : 1}
            money={money}
          />
          <section className="space-y-3">
            <label className="flex flex-wrap items-center gap-3 text-sm font-extrabold">
              Comparar planos por
              <select
                className={control}
                value={planMode}
                onChange={(e) => setPlanMode(e.target.value)}
              >
                <option value="total">Custo total</option>
                <option value="perUser">Custo / jogador ativo</option>
                <option value="perGame">Custo / partida concluída</option>
              </select>
            </label>
            <Chart
              title="G03 · Consumo por plano"
              subtitle={`Valores locais em ${currency}. Denominadores por plano na tabela abaixo; sem atribuir diferenças globais da conciliação.`}
              bar
              rows={data.plans.map((p) => ({
                period: labels[p.plan],
                [planMode]:
                  planMode === "perUser" ? p.perUser : planMode === "perGame" ? p.perGame : p.cost,
              }))}
              keys={[planMode]}
              scale={currency === "BRL" ? fx : 1}
              money={money}
            />
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <caption className="sr-only">Denominadores do G03</caption>
                <thead>
                  <tr>
                    {["Plano", "Jogadores ativos", "Iniciadas", "Concluídas"].map((v) => (
                      <th key={v} className="p-2">
                        {v}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.plans.map((p) => (
                    <tr key={p.plan} className="border-t border-border">
                      <th className="p-2">{labels[p.plan]}</th>
                      <td className="p-2">{p.activeUsers}</td>
                      <td className="p-2">{p.started}</td>
                      <td className="p-2">{p.completed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <Chart
            grouped
            title="G04 · Receita, despesas e saldo"
            subtitle={`Global do projeto · BRL · ${data.filters.basis === "cash" ? "caixa: desembolsos das recargas" : "competência: consumo da IA convertido pelo câmbio selecionado"}. Meses nas bordas são parciais. Apenas dados registrados; pagamentos históricos não foram importados automaticamente.`}
            rows={data.financial.map((r) => ({
              period: r.period,
              revenue: r.revenue,
              ai: r.ai,
              other: r.other,
              expenses: r.expenses,
              balance: r.balance,
            }))}
            keys={["revenue", "ai", "other", "expenses", "balance"]}
            money={brl}
          />
          {data.financial.some((r) => !r.quality.revenueComplete || !r.quality.aiCostsComplete) && (
            <p role="status" className="rounded-xl bg-muted p-3 text-sm">
              Financeiro parcial: há custos, taxas ou pagamentos pendentes de revisão. Saldo
              operacional indisponível quando faltam componentes.
            </p>
          )}
          <AIAdditionalCharts
            data={data.complements}
            money={money}
            scale={currency === "BRL" ? fx : 1}
            unit={currency}
            period={`${data.filters.from} a ${data.filters.to}`}
          />
          <section className="card-pop p-4 sm:p-6">
            <h2 className="text-xl font-black">Ranking de consumo</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.ranking.total} jogadores · IDs pseudônimos · clique para detalhar. Custos
              desconhecidos ficam no final.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    {[
                      "Jogador",
                      "Planos registrados",
                      "Iniciadas / concluídas",
                      "Chamadas",
                      "Tokens entrada / saída",
                      "USD",
                      "BRL",
                    ].map((v) => (
                      <th key={v} className="whitespace-nowrap p-2">
                        {v}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.ranking.rows.map((r) => (
                    <tr key={r.user} className="border-t border-border">
                      <td className="p-2">
                        <button
                          type="button"
                          title={r.user}
                          className="font-bold text-primary underline"
                          onClick={() => apply({ ...filters, user: r.user, gameId: "" })}
                        >
                          {r.user.slice(0, 12)}…
                        </button>
                      </td>
                      <td className="p-2">{r.plans.map((v) => labels[v]).join(", ")}</td>
                      <td className="p-2">
                        {r.started} / {r.completed}
                      </td>
                      <td className="p-2">{r.calls}</td>
                      <td className="p-2">
                        {count(r.input)} / {count(r.output)}
                      </td>
                      <td className="whitespace-nowrap p-2">{money(r.cost, "USD")}</td>
                      <td className="whitespace-nowrap p-2">{money(r.cost, "BRL")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              page={rankingPage}
              pages={data.ranking.pages}
              onChange={(value) => {
                setLoading(true);
                setRankingPage(value);
              }}
            />
          </section>
          {(filters.user || filters.gameId) && (
            <section className="card-pop p-4 sm:p-6">
              <button
                type="button"
                className="mb-4 flex items-center gap-2 text-sm font-bold text-primary"
                onClick={() => apply({ ...filters, user: "", gameId: "" })}
              >
                <ArrowLeft size={16} /> Todos os jogadores
              </button>
              <h2 className="text-xl font-black">Detalhamento por partida</h2>
              <p className="mt-2 break-all text-xs">
                Jogador: {filters.user || "Todos"}. Até 100 de {data.games.total} partidas. Alertas:{" "}
                {k!.unknown} custos pendentes; {k!.uncertainAttempts} envios incertos.
              </p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr>
                      {["Partida", "Especialidade", "Caso", "Estado", "Custo no período"].map(
                        (v) => (
                          <th className="p-2" key={v}>
                            {v}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {data.games.rows.map((g) => (
                      <tr key={g.id} className="border-t border-border">
                        <td className="p-2">
                          <button
                            type="button"
                            className="text-primary underline"
                            onClick={() => apply({ ...filters, gameId: g.id })}
                          >
                            {g.id}
                          </button>
                        </td>
                        <td className="p-2">{g.specialty}</td>
                        <td className="p-2">
                          <button
                            type="button"
                            className="text-primary underline"
                            onClick={() => apply({ ...filters, caseId: g.caseId })}
                          >
                            {g.caseId}
                          </button>
                        </td>
                        <td className="p-2">{g.completed ? "Concluída" : "Incompleta"}</td>
                        <td className="whitespace-nowrap p-2">{money(g.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <section className="card-pop p-4 sm:p-6">
            <h2 className="text-xl font-black">Histórico de eventos</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.history.total} registros. Sem prompts, respostas, diagnóstico ou dados pessoais.
              Modelo solicitado usado quando o retornado não está disponível.
            </p>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr>
                    {[
                      "Data (Fortaleza) / ID",
                      "Jogador / plano",
                      "Função / caso",
                      "Modelo / status",
                      "Latência",
                      "Entrada / saída",
                      "Cache leitura / escrita / raciocínio",
                      "Custo",
                      "Tentativa",
                    ].map((v) => (
                      <th key={v} className="whitespace-nowrap p-2">
                        {v}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.history.rows.map((e) => (
                    <tr key={e.id} className="border-t border-border">
                      <td className="whitespace-nowrap p-2">
                        {new Date(e.at).toLocaleString("pt-BR", { timeZone: "America/Fortaleza" })}
                        <details>
                          <summary className="cursor-pointer">ID</summary>
                          <span className="break-all">{e.id}</span>
                        </details>
                      </td>
                      <td className="p-2">
                        <button
                          type="button"
                          className="text-primary underline"
                          onClick={() => apply({ ...filters, user: e.user })}
                        >
                          {e.user.slice(0, 12)}…
                        </button>
                        <p>{labels[e.plan]}</p>
                      </td>
                      <td className="p-2">
                        {e.feature} · {e.source}
                        <p>{e.caseId}</p>
                      </td>
                      <td className="p-2">
                        {e.model || "N/D"}
                        <p>{e.status}</p>
                      </td>
                      <td className="p-2">{e.latency === null ? "N/D" : `${e.latency} ms`}</td>
                      <td className="p-2">
                        {count(e.input)} / {count(e.output)}
                      </td>
                      <td className="p-2">
                        {count(e.cache)} / {count(e.cacheWrite)} / {count(e.reasoning)}
                      </td>
                      <td className="whitespace-nowrap p-2">{money(e.cost)}</td>
                      <td className="max-w-40 break-all p-2">{e.attempt || "Sem envio"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              page={page}
              pages={data.history.pages}
              onChange={(value) => {
                setLoading(true);
                setPage(value);
              }}
            />
          </section>
          <footer className="text-xs leading-relaxed text-muted-foreground">
            Cobertura: somente registros existentes. {data.quality.legacyGamesExcluded} partidas
            antigas sem vínculo seguro de ambiente/projeto excluídas; {data.quality.missingGamePlan}{" "}
            sem plano histórico. Eventos não são uma fatura. Diferenças de conciliação permanecem
            globais; o G01 e G03 mostram estimativas atribuídas. A média por partida usa os custos
            no período das partidas iniciadas e concluídas na mesma coorte. Dados consultados sob
            demanda; use Atualizar para recuperar pendências resolvidas.
          </footer>
        </>
      )}
    </main>
  );
}
