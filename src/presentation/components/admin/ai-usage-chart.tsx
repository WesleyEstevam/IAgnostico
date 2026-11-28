"use client";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
const labels: Record<string, string> = {
  input: "Entrada",
  output: "Saída",
  cache: "Cache leitura (subconjunto)",
  cacheWrite: "Cache escrita (subconjunto)",
  reasoning: "Raciocínio (subconjunto)",
  p50: "Latência p50",
  p95: "Latência p95",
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
const colors = ["#166534", "#1d4ed8", "#9333ea", "#c2410c", "#475569", "#be123c"];
export type ChartRow = { period: string; [key: string]: string | null };
export function AIUsageChart({
  title,
  subtitle,
  rows,
  keys,
  money,
  bar = false,
  grouped = false,
  scale = 1,
}: {
  title: string;
  subtitle: string;
  rows: ChartRow[];
  keys: string[];
  money: (v: string | null) => string;
  bar?: boolean;
  grouped?: boolean;
  scale?: number | null;
}) {
  const points = rows.map((r) => ({
    ...Object.fromEntries(
      keys.map((k) => [
        k,
        r[k] === null || r[k] === undefined ? null : scale === null ? null : Number(r[k]) * scale,
      ]),
    ),
    period: r.period,
  }));
  const tooltip = (
    <Tooltip
      content={({ active, label }) => {
        const row = rows.find((r) => r.period === String(label));
        return active && row ? (
          <div className="max-w-xs rounded-xl border-2 border-border bg-card p-3 text-xs shadow-lg">
            <strong>{row.period}</strong>
            {keys.map((k) => (
              <p key={k}>
                {labels[k] || k}: {money(row[k] ?? null)}
              </p>
            ))}
          </div>
        ) : null;
      }}
    />
  );
  return (
    <section className="card-pop min-w-0 p-4 sm:p-6">
      <h2 className="text-xl font-black">{title}</h2>
      <p className="mb-5 mt-1 text-sm text-muted-foreground">{subtitle}</p>
      {rows.length === 0 ? (
        <p>Nenhum registro neste período.</p>
      ) : (
        <>
          <div
            className="h-80 w-full"
            role="img"
            aria-label={`${title}. Os valores exatos estão na tabela abaixo.`}
          >
            <ResponsiveContainer width="100%" height="100%">
              {bar ? (
                <BarChart data={points} layout="vertical" margin={{ left: 10, right: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" />
                  <YAxis type="category" dataKey="period" width={135} tick={{ fontSize: 11 }} />
                  {tooltip}
                  <Legend formatter={(key) => labels[key] || key} />
                  {keys.map((key, i) => (
                    <Bar
                      isAnimationActive={false}
                      key={key}
                      dataKey={key}
                      name={key}
                      fill={colors[i % colors.length]}
                    />
                  ))}
                </BarChart>
              ) : grouped ? (
                <BarChart data={points} margin={{ left: 10, right: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="period" />
                  <YAxis />
                  {tooltip}
                  <Legend formatter={(key) => labels[key] || key} />
                  {keys.map((key, i) => (
                    <Bar
                      isAnimationActive={false}
                      key={key}
                      dataKey={key}
                      name={key}
                      fill={colors[i % colors.length]}
                    />
                  ))}
                </BarChart>
              ) : (
                <LineChart data={points} margin={{ left: 10, right: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                  <YAxis />
                  {tooltip}
                  <Legend formatter={(key) => labels[key] || key} />
                  {keys.map((key, i) => (
                    <Line
                      isAnimationActive={false}
                      key={key}
                      type="linear"
                      dataKey={key}
                      name={key}
                      stroke={colors[i % colors.length]}
                      strokeWidth={2}
                      strokeDasharray={i % 2 ? "6 3" : undefined}
                      connectNulls={false}
                      dot={{ r: 3 }}
                    />
                  ))}
                </LineChart>
              )}
            </ResponsiveContainer>
          </div>
          <details className="mt-3">
            <summary className="cursor-pointer font-extrabold">
              Ver tabela acessível e valores exatos
            </summary>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <caption className="sr-only">{title}</caption>
                <thead>
                  <tr>
                    <th className="p-2">Período / plano</th>
                    {keys.map((k) => (
                      <th key={k} className="p-2">
                        {labels[k] || k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.period} className="border-t border-border">
                      <th className="p-2">{r.period}</th>
                      {keys.map((k) => (
                        <td key={k} className="whitespace-nowrap p-2">
                          {money(r[k] ?? null)}
                        </td>
                      ))}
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
