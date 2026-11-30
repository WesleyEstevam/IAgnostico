# Instrumentação e proteção — etapa 2

Implementado em 28/11/2026, sobre a [fundação](ai-foundation.md). Mudanças apenas no projeto; nenhuma chamada paga, recarga, implantação ou alteração de preço comercial foi executada.

## Fluxo e garantias

1. O navegador gera `requestId` UUID por pergunta. Em falhas de transporte reutiliza o mesmo identificador. `sessionStorage` conserva somente identificador e SHA-256 da pergunta para reconhecer reenvio após F5; não armazena seu texto. O identificador é descartado ao concluir ou ao receber confirmação de envio encerrado. Não há reenvio automático.
2. O servidor autentica o jogador, valida a partida e resolve o plano ativo (Gratuito: 3, Pro: 10 mensagens por paciente). Um envio pendente bloqueia outros na mesma partida. O mesmo ID com outra pergunta é rejeitado. ID concluído retorna a resposta já salva, inclusive após encerramento do caso; a cota retornada considera o estado atual.
3. Uma transação Firestore reserva simultaneamente a cota, o pior custo permitido, os limites de concorrência e o evento durável. Falha ou orçamento insuficiente não chama o provedor nem consome cota. Callbacks reexecutados pelo Firestore não enviam chamadas externas.
4. Com evento persistido, faz a contagem exata de entrada. Antes da geração, outra transação muda `reserved` para `dispatching`. Se essa gravação falhar ou a reserva expirar, não envia a geração.
5. A geração usa `X-Client-Request-Id=attemptId`, apenas para correlação com o provedor. A idempotência é do IAgnóstico, não uma garantia de deduplicação da OpenAI. Não há retry automático da API. O gateway exige o callback de despacho.
6. Uma transação finaliza evento, contadores, histórico e resposta para replay. Custo estimado conhecido substitui a reserva; libera a diferença. Consumo/custo desconhecido mantém a reserva e recebe `reconciliation_required`. Uma resposta válida pode ser entregue mesmo com custo ainda desconhecido. Falha de IA devolve a cota do jogador, mantendo a reserva monetária se houver possibilidade de consumo.

`productFinalized`, `activeReleased`, `quotaReleased`, `reservationState` e a fase do evento impedem dupla entrega, dupla devolução de cota, dupla baixa de concorrência e dupla contabilização. Resultado conhecido que chega após recuperação pode liquidar o valor retido, sem repetir uma resposta nem alterar a cota já finalizada.

## Coleções e privacidade

| Caminho | Conteúdo |
| --- | --- |
| `aiUsageEvents/{logicalRequestHash}` | `eventId`, `logicalRequestId`, `attemptId` distintos; jogador pseudonimizado, partida/caso/especialidade, plano no momento, projeto/ambiente, função, modelo/tier solicitado/retornado, versão de prompt/tarifa, IDs OpenAI, datas UTC, latência, status/erro sanitizado, uso/cache/raciocínio, custo estimado e estado da reserva/conciliação |
| `aiBudgets/{namespace-scope-period}` | Inteiros em pico-USD serializados em strings: gasto estimado, reservado, concorrência; janela de requisições no escopo cumulativo do usuário |
| `gameSessions/{gameId}/aiChatRequests/{logicalRequestHash}` | Estado do envio, fingerprint vinculada ao ID, resposta concluída para replay. Dados operacionais do jogo; não compõem telemetria financeira |
| `gameSessions/{gameId}` | `aiChatPending`, cota e histórico existente; mensagens identificadas pelo envio |

A telemetria não grava perguntas, prompts, respostas, diagnóstico, nome, e-mail, chave de API ou mensagens de erro do provedor. SHA-256 do UID é um pseudônimo, não anonimização. IDs de caso e partida continuam identificadores internos protegidos. Respostas ficam no histórico e no registro operacional de replay, sujeitos às mesmas restrições e à política de retenção do jogo. O `sessionStorage` também contém um digest pseudonimizado, não anonimização.

As regras atuais negam leitura/escrita direta de todas essas coleções pelo cliente; acesso somente pelo backend Admin SDK. Não foi criada uma rota pública de telemetria. Não aplicar TTL aos eventos/requests sem preservar tombstones de idempotência e totais financeiros: apagar esses dados pode permitir reenvios ou impedir auditoria. A definição de prazos e a exclusão em cascata de dados operacionais devem acompanhar a política de retenção do produto; esta etapa não executa expurgos.

A chamada lógica tem uma única tentativa nesta versão. Uma nova pergunta/envio confirmado pelo usuário usa outro ID e é uma nova chamada lógica. Retentativas faturáveis deliberadas com várias tentativas por chamada lógica ficam desativadas.

## Orçamento e ativação

As variáveis novas estão em `.env.example`; definir no `.env.local` e na Vercel, sem prefixo `NEXT_PUBLIC_`:

| Variável | Padrão / significado |
| --- | --- |
| `AI_BUDGET_ENABLED` | `false`: bloqueia novas gerações; `true` exige tetos suficientes |
| `AI_BUDGET_TOTAL_USD` | `0`: teto cumulativo interno desde a ativação deste ledger |
| `AI_BUDGET_DAILY_USD` | `0` desativa o teto global diário; valor positivo define o teto |
| `AI_BUDGET_MONTHLY_USD` | `0` desativa o teto global mensal; valor positivo define o teto |
| `AI_BUDGET_USER_DAILY_USD` | `0` desativa o teto por jogador/dia; valor positivo define o teto |
| `AI_BUDGET_SAFETY_USD` | `0` não reserva margem do teto total |
| `AI_MAX_CONCURRENT_REQUESTS` | `10`: concorrência global; inteiro 1–1000 |
| `AI_MAX_CONCURRENT_USER_REQUESTS` | `1`: concorrência por jogador; inteiro 1–1000 |
| `AI_MAX_USER_REQUESTS_PER_MINUTE` | `10`: janela de 60 segundos por jogador; inteiro 1–1000 |
| `OPENAI_PROJECT_ID` | Opcional; quando informado é enviado nas chamadas de contagem/geração e separa os ledgers |
| `CRON_SECRET` | Segredo aleatório de pelo menos 32 caracteres, necessário para o cron |

Valores monetários são decimais positivos/zero em USD, até 12 casas. Dia/mês usam `America/Fortaleza`; eventos têm instantes UTC. Contadores diários/mensais são novos documentos por período. O escopo cumulativo por jogador herda o teto total e conserva concorrência/janela de requisições através da meia-noite; os escopos total, dia, mês e usuário são contadores sobrepostos, não somar seus valores entre si. O contador total não reinicia ao alterar um teto: gasto + reservas acumulados continuam consumindo o limite. Aumentar o teto não significa registrar recarga. Alterar projeto/ambiente cria namespace distinto; não usar isso para contornar reservas existentes. `AI_BUDGET_TOTAL_USD` não é saldo consultado na OpenAI; nenhum saldo de US$ 5 foi presumido.

Reserva conservadora: maior tarifa entre entrada comum, cache lido e cache escrito × máximo de entrada, mais tarifa de saída × máximo de saída. Com limites/tarifa atuais: `0.001152000000 USD` por tentativa de chat. Tarifas ausentes/ambíguas ou contexto fora da cobertura bloqueiam a chamada. Estimativas usam a tarifa efetiva do modelo/tier retornado; valores desconhecidos nunca viram zero. Consumo que ultrapassar a reserva é contabilizado integralmente e marcado `overReservation`; os próximos envios consideram todo o gasto. Uma mudança inesperada de modelo/tier no provedor não permite prometer teto absoluto sobre faturamento externo.

A ausência de detalhes necessários de cache/tarifa mantém o custo parcial/desconhecido e segura a reserva, conforme o contrato da fundação. Homologar o formato real de usage na conta antes da liberação. A [etapa 4](ai-finance.md) implementou conciliação administrativa com Usage/Costs e resolução individual auditável com evidência; nenhum fluxo zera custos incertos sem comprovação.

## Recuperação

- Lease de 120 segundos, superior ao timeout máximo de geração. Uma nova pergunta do dono da partida tenta recuperar sua pendência vencida antes de reservar outra.
- `POST /api/admin/ai/recover`: exige origem permitida e permissão `ai.reconciliation.manage` (superadmin). Não aceita filtros/valores financeiros fornecidos pelo navegador.
- `GET /api/internal/ai/recover`: exige `Authorization: Bearer <CRON_SECRET>`, comparação em tempo constante, sem autenticação por cookie. `vercel.json` agenda diariamente às 06:00 UTC (03:00 em Fortaleza), após deploy e configuração do segredo. Para execução mais frequente, configurar um agendador compatível com o plano de hospedagem.
- Cada execução processa até 50 documentos vencidos, ordenados por `recoveryAt`; retorna `scanned`, `recovered` e `morePossible`. Repetir se houver mais. A remoção de `recoveryAt` evita starvation por eventos já encaminhados à conciliação. Erros de banco preservam a pendência para próxima execução.
- `reserved` vencido: confirma ausência de despacho, libera reserva/cota/concorrência e encerra o envio.
- `dispatching` vencido: despacho pode ter ocorrido; devolve cota/concorrência, mantém dinheiro reservado e marca conciliação necessária. **Nunca chama novamente a OpenAI.**
- Um intervalo de falha entre marcar despacho e enviar a rede fica conservadoramente incerto. Sem transação distribuída com o provedor, não é possível provar que foi enviado. `store:false` não permite presumir recuperação de saída completa nem equivale a retenção zero do provedor.

Referência de correlação: [documentação oficial da OpenAI](https://developers.openai.com/api/reference/overview/#supplying-your-own-request-id-with-x-client-request-id).

## Migração, verificação e rollback

Coleções são criadas sob demanda; não há backfill nem reprocessamento de chamadas antigas. `firestore.indexes.json` declara índice ascendente de `recoveryAt` e exclui da indexação o mapa de uso e texto de replay. Não é necessário índice composto para a consulta atual. Publicar índices com o fluxo Firebase do projeto antes da ativação. As regras existentes permanecem restritas.

Executar `npm run test:ai`, `npx tsc --noEmit --incremental false` e `npm run lint`. Testes usam Firestore transacional em memória, incluindo reexecução de callback, e respostas simuladas da OpenAI. Cobrem concorrência, tetos, quotas Free/Pro, replay/conflito, falha de commit, interrupções antes/depois do despacho, resultado tardio, liquidação repetida, permissões e ausência de conteúdo clínico na telemetria. Não substituem homologação no emulador/Firestore real ou verificação do modelo/usage/saldo na conta.

Para pausar: definir `AI_BUDGET_ENABLED=false` e publicar configuração; manter recuperação habilitada. Para rollback: primeiro pausar novas chamadas e recuperar pendências; reverter conjuntamente gateway, serviço, rota e cliente para uma versão compatível, preservando todos os eventos/contadores. Não apagar coleções para liberar orçamento. Não reativar uma versão anterior sem proteção de gastos durante o rollback.

A [etapa 4](ai-finance.md) acrescentou ajustes financeiros e conciliação administrativa. Painel visual, alertas, exportação e consulta oficial de saldo continuam fora desta etapa. Não há página nova que exija evidência visual.
