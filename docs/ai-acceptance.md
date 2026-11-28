# Etapa 6 — Complementos e aceite local

## Escopo e decisão de homologação

O usuário escolheu **“Validar localmente por enquanto”**. A homologação desta etapa usa componentes reais em uma aplicação temporária isolada e Firebase/provedores simulados nos testes. Não houve acesso a registros reais, escrita em Firebase de produção, pagamento, geração paga por IA ou deploy. A aplicação do produto mantém autenticação e RBAC; o harness visual não integra suas rotas.

A homologação externa com um projeto Firebase de testes, credenciais, modelo e tarifas reais continua como condição de publicação. Não registrar o ambiente real como homologado com base nestes mocks.

## Implementação entregue

- **G02:** rosca de gasto local por funcionalidade, custos e percentuais. Categorias sem custo não ganham fatias artificiais; custo desconhecido continua N/D. Diferenças do provedor permanecem globais.
- **G05:** série de tokens de entrada e saída; checkbox mostra leitura/escrita de cache e raciocínio como subconjuntos. Não soma cache/raciocínio novamente. Lacunas permanecem N/D.
- **G06:** quantidade e participação de correções locais versus avaliações por IA concluídas; pendências e erros/indisponíveis separados. Chamadas evitadas explícitas, economia monetária N/D sem referência medida.
- **G07:** custo por especialidade, total ou por atendimento concluído da mesma coorte; ordenação decrescente com desconhecidos ao final e volumes iniciados/concluídos em tabela.
- **G08:** latência p50/p95 por modelo pelo método do posto mais próximo, amostra medida, taxa de erros, tentativas adicionais por chamada lógica e envios incertos. Não considera ausência de latência como zero.
- Legendas, tooltips, tabelas alternativas, cores estáveis por categoria, gráficos sem animações transitórias e layout responsivo.
- CSV completo dos eventos filtrados, snapshot imutável paginado e checksum SHA-256 conferido antes de oferecer o download.
- Alertas configuráveis e duráveis, reconhecimento, histórico de disparos e versões da configuração, limites financeiros de leitura e auditoria administrativa existente.

## CSV

POST `/api/admin/ai/export` aceita o mesmo objeto validado de filtros do painel. Exige `ai.usage.export`, `finance.read` e origem autorizada. Retorna ID UUID, contagem, páginas, totais congelados, SHA-256, criação e expiração. São permitidas duas exportações por operador a cada dez minutos; a reserva do limite ocorre antes das leituras pesadas, inclusive se a geração falhar.

GET `/api/admin/ai/export?id=UUID&page=N` exige novamente permissões e o mesmo operador. Serve partes de até 500 linhas, máximo 20 páginas/10.000 eventos. Snapshot pronto e chunks são gravados na mesma transação. Nenhuma página consulta novamente os eventos originais. Expiração de acesso: 30 minutos. Dados acima da capacidade geram erro, nunca truncamento silencioso.

O navegador recebe todas as partes, valida SHA-256 e então cria um único arquivo UTF-8 com BOM, cabeçalho único e linhas CRLF. Falha em uma parte ou no checksum impede download parcial. Cada célula é entre aspas, aspas internas duplicadas e fórmulas iniciadas por `=`, `+`, `-`, `@`, inclusive com espaços/controles antes, são neutralizadas por apóstrofo.

Campos incluem IDs pseudônimos, plano histórico, funcionalidade/origem, caso/partida/especialidade, modelo retornado ou solicitado, status, tentativa, tempos, tokens/subconjuntos, custo USD, BRL estimado, versão/taxa/qualidade do câmbio e ambiente/projeto. Sem câmbio, BRL fica N/D. Não contém UID original do jogador, nome, e-mail, perguntas, respostas, hipóteses, gabaritos, raw usage ou chaves.

A identidade real do **operador administrativo** fica somente na auditoria administrativa já protegida por `audit.read`, para responsabilização; o histórico de alertas usa pseudônimo. Exportações e configurações podem ser localizadas em **Admin → Auditoria → Inteligência artificial**.

## Alertas e limites

GET `/api/admin/ai/alerts?environment=...` exige `ai.usage.read`. POST exige `ai.settings.manage` (superadmin), origem autorizada e payload validado até 8 KB. Ações: `settings` (revisão esperada), `evaluate`, `acknowledge`. Admin pode ler; support/player/anônimo não acessam. Revisão otimista e auditoria impedem sobrescrever silenciosamente uma configuração mais recente.

Condições padrão:

| Condição | Regra |
| --- | --- |
| Orçamento 50/75/90% | Custo global do mês / referência mensal; referência opcional da configuração, senão teto mensal e fallback total. Não representa percentual oficial da conta OpenAI. |
| Esgotamento | Saldo utilizável ≤ 0 ou saldo/média diária ≤ 3 dias. Média segue os dias completos do mês com histórico suficiente, como na etapa 5. |
| Saldo desconhecido | Alerta crítico independente, sem inferir crédito inicial. |
| Consumo anormal | Hoje > 2× média dos sete dias completos anteriores e ≥5 chamadas hoje; desabilita quando qualquer dia não tem medição suficiente. Conservador: exige eventos enviados nos sete dias; ausência de evento não comprova coleta completa. |
| IA / receita | Acima de 20% da receita líquida de taxas do mesmo mês, usando câmbio fixado na configuração do alerta. Sem receita positiva e dados incompletos têm condições separadas. |
| Telemetria | Uso desconhecido acima da tolerância (padrão zero), tarifa ausente, evento enviado sem conciliação após 72 horas ou erro de coleta. |
| Limite funcional recorrente | ≥3 tentativas bloqueadas hoje. Registro deduplicado por identidade validada da requisição; não é evento faturável. |

Configurações alteram alertas, **não** os tetos orçamentários efetivamente aplicados no backend. Tetos total/dia/mês/usuário, saldo de segurança, exigência de créditos e concorrência continuam definidos pelas variáveis da etapa 2/4. Limites funcionais Free 3/3 e Pro 10/10 continuam nos serviços do jogo/planos; fuso dos plantões alinhado a America/Fortaleza.

Um documento por condição mantém estado ativo/visto/resolvido e número de ocorrências. Disparos são imutáveis em coleção separada. Atualização ou avaliação concorrente não repete o disparo. Patamares orçamentários ficam travados durante o ciclo e rearmam com novo mês ou inclusão de crédito/recarga imutável. O ciclo deriva dos IDs de todos os lançamentos de crédito, evitando confundir duas recargas que resultem no mesmo saldo líquido. Outras condições rearmam após resolver e reaparecer. Remover um patamar da configuração resolve seu estado anterior na avaliação seguinte. Reconhecer um alerta não desativa o bloqueio financeiro.

A avaliação usa dados globais canônicos do projeto, nunca filtros de jogador/especialidade da tela. Configuração de câmbio é independente do filtro visual. Não utiliza chamadas OpenAI/Asaas. Falha de coleta registra sinal crítico quando possível; indisponibilidade total do banco também pode impedir o registro, sendo retornado erro sanitizado. Configuração alterada durante uma avaliação é rejeitada por revisão, sem disparar falsa falha de coleta.

## Agendamento, retenção e infraestrutura

- Novo cron: `/api/internal/ai/alerts`, diariamente **06:15 UTC / 03:15 Fortaleza**, além da recuperação existente às 06:00 UTC. Usa `CRON_SECRET` existente, mínimo 32 caracteres, comparação constante. A UI também oferece avaliação manual ao superadmin.
- Alertas são **diários e manuais**, não tempo real; o bloqueio financeiro e as reservas continuam imediatos nos serviços da aplicação.
- Não há e-mail, mensagens externas ou recargas automáticas.
- Mesmo cron remove até 100 documentos expirados de cada coleção temporária (`aiUsageExports`, `aiUsageExportChunks`, `aiExportRateLimits`, `aiPlanLimitEvents`), máximo 400 por execução. Indica `mayHaveMore` se houver possível backlog. Reexecutar a limpeza com supervisão ou ampliar processamento ao crescer.
- Snapshots expiram para acesso em 30 minutos; exclusão física ocorre na próxima limpeza e depende do cron/deploy. Tentativas bloqueadas expiram em 30 dias. Ledger, eventos faturáveis, histórico de configurações/disparos e auditoria não são apagados pela rotina.
- Novos índices compostos em `firestore.indexes.json`: `aiAlertSettingsHistory(namespace ASC, revision DESC)` e `aiAlertEvents(namespace ASC, createdAt DESC)`. Exclusões de índice para conteúdo CSV e mapas do manifesto; `expiresAt` continua indexado.
- Sem backfill ou migração destrutiva. Aplicar os índices antes de liberar a UI no ambiente real; caso contrário, consultas de histórico podem falhar.
- **Nenhuma variável nova**. Continuam necessárias as variáveis documentadas nas etapas anteriores, especialmente `CRON_SECRET`, projeto/ambiente, configuração Firebase, tetos e chaves separadas. `.env.local` preservado.

## Matriz de aceite local T01–T10

Executar `npm run test:ai`, que inclui fundação, instrumentação, diagnóstico, financeiro, painel e `tests/ai-acceptance.test.mjs`.

| Teste | Evidência automatizada e resultado local |
| --- | --- |
| T01 | Sem eventos: saldo não inventado, ausência de divisão por zero, roscas sem fatias e lacunas de tokens. Aprovado. |
| T02 | Chat real com transporte simulado: duas mensagens/uma interação; diagnóstico local sem chamada; adapter real de diagnóstico com chamada adicional única. Aprovado. |
| T03 | Free 3 e Pro 10 plantões concorrentes; duas mensagens competindo pela última interação e próxima tentativa bloqueada; virada UTC−3. Aprovado. |
| T04 | 1.000 entrada, 200 cache, 100 saída incluindo 30 raciocínio: USD 0,000132; cache sem duplicação, cálculo inteiro e versão histórica. Aprovado. |
| T05 | Idempotência, duplicatas de webhook, recuperação, timeout/quedas e reservas desconhecidas nos testes das etapas 2–4; snapshot não muda após inserts/liquidações. Aprovado. |
| T06 | Filtros/períodos/fuso, totais de tokens e G02 = KPIs atribuídos; CSV 501 linhas em duas páginas, soma/checksum, proteção contra fórmulas, expiração, limite de geração e BRL versionado. Aprovado. |
| T07 | Suíte financeira: mensal/anual, reconhecimento caixa/competência, taxas, estornos, domínio e ausência de receita; nenhuma dupla contagem. Aprovado. |
| T08 | Patamares 50/75/90, concorrência sem spam, ciclos de recarga/mês, esgotamento, anomalia, receita, telemetria, reconhecimento, revisão otimista e cotas. Aprovado. |
| T09 | RBAC de export/alerts/cron, origem, DTO sem dados clínicos, acesso somente pelo dono do export, auditoria e retenção restrita; inspeção móvel/desktop dos componentes reais. Aprovado localmente. |
| T10 | Suíte financeira: paginação do provedor simulado, atraso/provisório, repetição, diferenças globais e tarifas preservadas; gráficos atribuídos não recebem rateio agregado. Aprovado. |

Resultado final: **194 testes passaram, zero falhas**, incluindo 27 testes específicos de aceite e 167 das etapas anteriores. Download do CSV confirmado pelo evento nativo do navegador, além da verificação de integridade.

Validações adicionais: `npx tsc --noEmit --incremental false`, `npm run lint` e `git diff --check`. Compilação otimizada com webpack em modo **compile**, sem prerenderização/finalização de release, usando destinos locais de emulador para evitar conexão com Firebase real. A primeira tentativa falhou no download/carregador de fontes da landing; a repetição compilou sem alteração das fontes. A geração final de release pertence à validação do ambiente conectado.

Inspeção visual em navegador: G02/G06, tabelas, G05/G07/G08, CSV com integridade SHA-256 verificada, reconhecimento de alerta e viewport móvel de 390 px (largura útil 375 px, documento 375 px, sem overflow global). Os screenshots abaixo têm aviso explícito de **dados fictícios de teste**. São evidências do harness, não do Firebase real.

![Gráficos complementares em homologação local](evidencias/etapa6-graficos.png)

![CSV com integridade e alerta reconhecido](evidencias/etapa6-alertas-csv.png)

![Layout móvel](evidencias/etapa6-mobile.png)

## Arquivos e operação

- Backend: `src/core/ai/{analytics-service,complementary-charts,export-service,alert-service,alert-evaluation,retention-service}.ts`.
- Rotas novas: `src/app/api/admin/ai/{export,alerts}/route.ts`, `src/app/api/internal/ai/alerts/route.ts`.
- Interface: `src/presentation/components/admin/ai-{usage-panel,usage-chart,additional-charts,alerts-panel}.tsx`.
- Registro de cotas: rotas de início de plantão/chat e `src/core/shifts/shift-service.ts`.
- Auditoria: serviço/listagem administrativa e página de auditoria; ações de IA localizáveis no histórico existente.
- Infra/testes: `firestore.indexes.json`, `vercel.json`, `package.json`, fixture Firestore e testes de aceite.

Para executar: instalar as dependências já declaradas, manter a configuração das etapas anteriores, aplicar índices no Firebase de homologação antes de usá-lo, iniciar o app com `npm run dev`, entrar como admin/superadmin e acessar `/admin/consumo-ia`. Somente superadmin configura/avalia/reconhece alertas; admin exporta e consulta. Configurar `CRON_SECRET` no ambiente publicado para o agendamento funcionar.

Rollback: retirar o cron de alertas e os controles/componentes/rotas novos; preservar registros de uso, financeiro, auditoria e configurações. Manter a recuperação e os bloqueios orçamentários anteriores. Não executar compras para revalidar esta etapa. Reabilitar alterações somente após passar novamente nos testes.

## Pendências para publicação

- Deploy dos índices e do cron, verificação de `CRON_SECRET` e monitoramento de execuções/limpeza.
- Homologação externa com Firebase de teste, login real dos três perfis e regras/índices efetivos.
- Validação do modelo/tarifa e formato de usage da conta OpenAI antes de liberar chamadas reais. Uso sem detalhes suficientes continuará N/D e com reserva retida, conforme etapas anteriores.
- Build final de release no ambiente conectado, validação de conciliação com Admin API e importações Asaas autorizadas de sandbox, sem cobrança real.
- Ajustar retenção e processamento paginado conforme volume; o limite de 10.000 documentos e as bordas de coleta parcial da etapa 5 continuam explícitos.

Essas pendências não foram marcadas como executadas: o aceite solicitado neste momento é local.
