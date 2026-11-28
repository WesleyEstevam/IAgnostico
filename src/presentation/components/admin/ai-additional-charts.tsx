"use client";
import { useState } from "react";
import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import type { UsageDashboard } from "@/core/ai/analytics-service";
import { AIUsageChart as Chart } from "./ai-usage-chart";
import { parseMoney } from "@/core/finance/money";
const palette = ["#166534", "#1d4ed8", "#9333ea", "#c2410c", "#475569"];
const featureLabels: Record<string, string> = {
  chat: "Chat do paciente",
  diagnosis: "Avaliação por IA",
  local: "Correção local",
  exams: "Exames (sem custo de IA)",
  other: "Outros atribuídos",
};
const amount = (value: string | null) =>
  value === null ? "N/D" : new Intl.NumberFormat("pt-BR").format(Number(value));
function Donut({
  title,
  subtitle,
  rows,
  format,
}: {
  title: string;
  subtitle: string;
  rows: { name: string; value: string | null; percent: number | null }[];
  format: (v: string | null) => string;
}) {
  const positive = rows
    .map((r, i) => ({
      ...r,
      numeric: Number(r.value),
      color:
        (
          {
            "Chat do paciente": "#166534",
            "Avaliação por IA": "#1d4ed8",
            "Correção local": "#9333ea",
            "Outros atribuídos": "#c2410c",
            "Exames (sem custo de IA)": "#475569",
          } as Record<string, string>
        )[r.name] || palette[i % palette.length],
    }))
    .filter((r) => r.value !== null && r.numeric > 0);
  return (
    <section className="card-pop min-w-0 p-4 sm:p-6">
      <h2 className="text-xl font-black">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
      {positive.length ? (
        <div role="img" aria-label={`${title}; valores e percentuais na tabela`} className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                isAnimationActive={false}
                data={positive}
                dataKey="numeric"
                nameKey="name"
                innerRadius="45%"
                outerRadius="70%"
              >
                {positive.map((r) => (
                  <Cell key={r.name} fill={r.color} />
                ))}
              </Pie>
              <Legend />
              <Tooltip
                formatter={(_, name) => {
                  const r = rows.find((row) => row.name === name);
                  return r
                    ? `${format(r.value)} · ${r.percent === null ? "participação N/D" : `${r.percent.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`}`
                    : "N/D";
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p className="my-8 text-sm">Sem valores positivos conhecidos para desenhar fatias.</p>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption className="sr-only">{title}: alternativa acessível</caption>
          <thead>
            <tr>
              <th className="p-2">Categoria</th>
              <th className="p-2">Valor</th>
              <th className="p-2">Participação</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name} className="border-t border-border">
                <th className="p-2">{r.name}</th>
                <td className="whitespace-nowrap p-2">{format(r.value)}</td>
                <td className="p-2">
                  {r.percent === null
                    ? "N/D"
                    : `${r.percent.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
export function AIAdditionalCharts({
  data,
  money,
  scale,
  unit,
  period,
}: {
  data: UsageDashboard["complements"];
  money: (v: string | null) => string;
  scale: number | null;
  unit: string;
  period: string;
}) {
  const [details, setDetails] = useState(false);
  const [specialtyMode, setSpecialtyMode] = useState("cost");
  const diagnosis = data.diagnoses;
  const specialties = [...data.specialties].sort((a, b) => {
    const av = specialtyMode === "cost" ? a.cost : a.perGame;
    const bv = specialtyMode === "cost" ? b.cost : b.perGame;
    return av === null
      ? bv === null
        ? 0
        : 1
      : bv === null
        ? -1
        : parseMoney(av) === parseMoney(bv)
          ? 0
          : parseMoney(av) > parseMoney(bv)
            ? -1
            : 1;
  });
  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <Donut
          title="G02 · Gasto por funcionalidade"
          subtitle={`Custos locais em ${unit} · ${period}. Valores desconhecidos não viram fatias; diferenças do provedor permanecem globais.`}
          rows={data.functional.map((r) => ({
            name: featureLabels[r.feature],
            value: r.cost,
            percent: r.percent,
          }))}
          format={money}
        />
        <Donut
          title="G06 · Correções locais e por IA"
          subtitle={`Avaliações concluídas · ${period}. Pendentes: ${diagnosis.pending}; erros/indisponíveis: ${diagnosis.failed}. Chamadas evitadas: ${diagnosis.avoidedCalls}; economia monetária N/D sem referência medida.`}
          rows={[
            {
              name: "Correção local",
              value: String(diagnosis.local),
              percent: diagnosis.localPercent,
            },
            { name: "Avaliação por IA", value: String(diagnosis.ai), percent: diagnosis.aiPercent },
          ]}
          format={amount}
        />
      </div>
      <label className="flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" checked={details} onChange={(e) => setDetails(e.target.checked)} />{" "}
        Detalhar cache e raciocínio (subconjuntos)
      </label>
      <Chart
        title="G05 · Consumo de tokens"
        subtitle={`Tokens por período · ${period}. Entrada e saída compõem o total; cache e raciocínio não são somados novamente. Lacuna = medição ausente.`}
        rows={data.tokens}
        keys={
          details ? ["input", "output", "cache", "cacheWrite", "reasoning"] : ["input", "output"]
        }
        money={amount}
      />
      <label className="flex flex-wrap items-center gap-3 text-sm font-bold">
        Custo por especialidade
        <select
          className="rounded-xl border-2 border-border bg-background p-2"
          value={specialtyMode}
          onChange={(e) => setSpecialtyMode(e.target.value)}
        >
          <option value="cost">Total</option>
          <option value="perGame">Por atendimento concluído da coorte</option>
        </select>
      </label>
      <Chart
        title="G07 · Consumo por especialidade"
        subtitle={`${unit} · ${period}. Ordenado do maior custo conhecido para o menor; desconhecidos no final. Médias excluem partidas incompletas.`}
        rows={specialties.map((r) => ({
          period: r.specialty,
          [specialtyMode === "cost" ? "total" : "perGame"]:
            specialtyMode === "cost" ? r.cost : r.perGame,
        }))}
        keys={[specialtyMode === "cost" ? "total" : "perGame"]}
        bar
        scale={scale}
        money={money}
      />
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption>Volume por especialidade no período selecionado</caption>
          <thead>
            <tr>
              <th className="p-2">Especialidade</th>
              <th className="p-2">Iniciados</th>
              <th className="p-2">Concluídos</th>
            </tr>
          </thead>
          <tbody>
            {data.specialties.map((r) => (
              <tr key={r.specialty} className="border-t border-border">
                <th className="p-2">{r.specialty}</th>
                <td className="p-2">{r.started}</td>
                <td className="p-2">{r.completed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Chart
        title="G08 · Latência por modelo"
        subtitle={`Milissegundos · ${period}. Percentil pelo posto mais próximo; somente envios com latência medida. Sem texto clínico.`}
        rows={data.performance.map((r) => ({
          period: r.model,
          p50: r.p50 === null ? null : String(r.p50),
          p95: r.p95 === null ? null : String(r.p95),
        }))}
        keys={["p50", "p95"]}
        grouped
        money={(v) => (v === null ? "N/D" : `${amount(v)} ms`)}
      />
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <caption>Desempenho, erros e tentativas por modelo</caption>
          <thead>
            <tr>
              {[
                "Modelo",
                "Enviadas / latências medidas",
                "Erros",
                "Taxa de erros",
                "Tentativas adicionais",
                "Envios incertos",
              ].map((v) => (
                <th key={v} className="p-2">
                  {v}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.performance.map((r) => (
              <tr key={r.model} className="border-t border-border">
                <th className="p-2">{r.model}</th>
                <td className="p-2">
                  {r.calls} / {r.measuredLatency}
                </td>
                <td className="p-2">{r.errors}</td>
                <td className="p-2">
                  {r.errorPercent === null
                    ? "N/D"
                    : `${r.errorPercent.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`}
                </td>
                <td className="p-2">{r.additionalAttempts}</td>
                <td className="p-2">{r.uncertain}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
