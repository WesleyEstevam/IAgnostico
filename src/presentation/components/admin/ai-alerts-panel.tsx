"use client";
import { useEffect, useState } from "react";
import type { AlertOverview, AlertSettings } from "@/core/ai/alert-service";
type Overview = AlertOverview & { canManage: boolean };
const control = "rounded-xl border-2 border-border bg-background px-3 py-2 text-sm font-bold";
const fields = [
  ["depletionDays", "Esgotamento em dias", 0.1, 30, 0.1],
  ["anomalyMultiplier", "Múltiplo do consumo anormal", 1, 20, 0.1],
  ["anomalyMinimumCalls", "Mínimo de chamadas para anomalia", 1, 10000, 1],
  ["revenuePercent", "IA / receita líquida (%)", 1, 1000, 0.1],
  ["unknownTolerance", "Tolerância de usos desconhecidos", 0, 10000, 1],
  ["reconciliationHours", "Atraso de conciliação (horas)", 24, 720, 1],
  ["recurringPlanLimits", "Tentativas bloqueadas para alerta diário", 1, 1000, 1],
] as const;
export function AIAlertsPanel({
  environment,
  fxOptions,
}: {
  environment: string;
  fxOptions: { id: string; rate: string; quality: string; at: string }[];
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [thresholds, setThresholds] = useState("50,75,90");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch(
          `/api/admin/ai/alerts?environment=${encodeURIComponent(environment)}`,
          { cache: "no-store", signal: controller.signal },
        );
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Falha ao carregar alertas.");
        if (!controller.signal.aborted) {
          setData(body);
          setSettings(body.settings);
          setThresholds(body.settings.thresholds.join(","));
        }
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "Falha ao carregar alertas.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [environment, revision]);
  async function command(payload: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/ai/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, environment }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Operação não concluída.");
      setRevision((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Operação não concluída.");
    } finally {
      setBusy(false);
    }
  }
  const current = data?.environment === environment ? data : null;
  return (
    <section className="card-pop p-4 sm:p-6" aria-busy={loading || busy}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-black">Limites e alertas</h2>
        {current?.canManage && (
          <button
            type="button"
            disabled={loading || busy}
            className={`${control} disabled:opacity-50`}
            onClick={() => void command({ action: "evaluate" })}
          >
            Avaliar alertas agora
          </button>
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        Escopo global do ambiente {environment}. Avaliação diária agendada e manual; não é
        monitoramento em tempo real. Alertas não fazem recargas nem alteram os limites de bloqueio
        do backend.
      </p>
      {loading && (
        <p role="status" className="mt-3 text-sm">
          Consultando alertas…
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm font-bold text-destructive">
          {error}
        </p>
      )}
      {current && !loading && (
        <>
          <p className="mt-3 text-xs">
            Bloqueio de IA: {current.limits.enabled ? "ativo" : "chamadas desabilitadas"} · tetos
            USD total/dia/mês/usuário-dia: {current.limits.totalUsd} / {current.limits.dailyUsd} /{" "}
            {current.limits.monthlyUsd} / {current.limits.perUserDailyUsd} · segurança:{" "}
            {current.limits.safetyUsd} · concorrência: {current.limits.maxConcurrent} global /{" "}
            {current.limits.maxConcurrentUser} por jogador · créditos obrigatórios:{" "}
            {current.limits.creditEnforced ? "sim" : "não"}.
          </p>
          {current.alerts.length === 0 && (
            <p className="mt-4 text-sm">
              Nenhuma avaliação registrada. Execute a avaliação ou aguarde o agendamento
              configurado.
            </p>
          )}
          <ul className="mt-4 space-y-3">
            {current.alerts.map((alert) => (
              <li
                key={alert.id}
                className={`rounded-xl border-2 p-3 ${alert.status === "resolved" ? "border-border" : alert.severity === "critical" ? "border-destructive" : "border-amber-600"}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm">
                    {alert.severity === "critical" ? "Crítico" : "Atenção"} · {alert.message}
                  </strong>
                  {current.canManage && alert.status === "active" && (
                    <button
                      type="button"
                      className={control}
                      disabled={busy}
                      onClick={() => void command({ action: "acknowledge", id: alert.id })}
                    >
                      Marcar como visto
                    </button>
                  )}
                </div>
                <p className="mt-1 text-xs">
                  {(
                    { active: "Ativo", acknowledged: "Visto", resolved: "Resolvido" } as Record<
                      string,
                      string
                    >
                  )[alert.status] || alert.status}{" "}
                  · disparo:{" "}
                  {new Date(alert.firedAt).toLocaleString("pt-BR", {
                    timeZone: "America/Fortaleza",
                  })}{" "}
                  · verificado:{" "}
                  {new Date(alert.checkedAt).toLocaleString("pt-BR", {
                    timeZone: "America/Fortaleza",
                  })}{" "}
                  · ocorrências: {alert.occurrences}.
                </p>
              </li>
            ))}
          </ul>
          {current.canManage && settings && (
            <details className="mt-5">
              <summary className="cursor-pointer text-sm font-extrabold">
                Configurar alertas (revisão {current.revision})
              </summary>
              <form
                className="mt-4 space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void command({
                    action: "settings",
                    settings: {
                      ...settings,
                      thresholds: thresholds.split(",").map((v) => Number(v.trim())),
                    },
                    revision: current.revision,
                  });
                }}
              >
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={settings.enabled}
                    onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
                  />{" "}
                  Ativar avaliação dos alertas
                </label>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  <label className="grid gap-1 text-xs font-bold">
                    Patamares crescentes (%)
                    <input
                      className={control}
                      required
                      value={thresholds}
                      onChange={(e) => setThresholds(e.target.value)}
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-bold">
                    Orçamento de referência mensal USD (opcional)
                    <input
                      className={control}
                      inputMode="decimal"
                      placeholder="Usar teto mensal configurado"
                      value={settings.referenceUsd ?? ""}
                      onChange={(e) =>
                        setSettings({ ...settings, referenceUsd: e.target.value || null })
                      }
                    />
                  </label>
                  {fields.map(([key, label, min, max, step]) => (
                    <label key={key} className="grid gap-1 text-xs font-bold">
                      {label}
                      <input
                        type="number"
                        required
                        min={min}
                        max={max}
                        step={step}
                        className={control}
                        value={settings[key]}
                        onChange={(e) =>
                          setSettings({ ...settings, [key]: Number(e.target.value) })
                        }
                      />
                    </label>
                  ))}
                  <label className="grid gap-1 text-xs font-bold">
                    Câmbio para alerta de IA / receita
                    <select
                      className={control}
                      value={settings.fxEntryId ?? ""}
                      onChange={(e) =>
                        setSettings({ ...settings, fxEntryId: e.target.value || null })
                      }
                    >
                      <option value="">Sem conversão (percentual N/D)</option>
                      {fxOptions.map((fx) => (
                        <option key={fx.id} value={fx.id}>
                          {fx.rate} · {fx.quality} · {fx.at.slice(0, 10)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="text-xs text-muted-foreground">
                  Salvar altera somente alertas. Tetos financeiros continuam definidos no servidor.
                  Patamares rearmam após recarga ou novo mês; reconhecimento não libera créditos.
                </p>
                <button type="submit" disabled={busy} className={`${control} disabled:opacity-50`}>
                  Salvar configuração
                </button>
              </form>
            </details>
          )}
          <details className="mt-5">
            <summary className="cursor-pointer text-sm font-extrabold">
              Histórico de disparos e configurações
            </summary>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <caption>Últimos 50 disparos</caption>
                <thead>
                  <tr>
                    <th className="p-2">Data</th>
                    <th className="p-2">Severidade / condição</th>
                    <th className="p-2">Ciclo</th>
                  </tr>
                </thead>
                <tbody>
                  {current.events.map((event, i) => (
                    <tr
                      key={`${event.code}-${event.firedAt}-${i}`}
                      className="border-t border-border"
                    >
                      <td className="p-2">
                        {new Date(event.firedAt).toLocaleString("pt-BR", {
                          timeZone: "America/Fortaleza",
                        })}
                      </td>
                      <td className="p-2">
                        {event.severity} · {event.message}
                      </td>
                      <td className="p-2">{event.cycle}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table className="mt-4 w-full text-left text-xs">
                <caption>
                  Últimas 20 alterações de configuração (histórico completo preservado)
                </caption>
                <thead>
                  <tr>
                    <th className="p-2">Revisão</th>
                    <th className="p-2">Data</th>
                    <th className="p-2">Operador pseudônimo</th>
                    <th className="p-2">Patamares</th>
                  </tr>
                </thead>
                <tbody>
                  {current.history.map((entry) => (
                    <tr key={entry.revision} className="border-t border-border">
                      <td className="p-2">{entry.revision}</td>
                      <td className="p-2">{entry.at}</td>
                      <td className="break-all p-2">{entry.actor.slice(0, 12)}…</td>
                      <td className="p-2">{entry.settings.thresholds.join(" / ")}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
