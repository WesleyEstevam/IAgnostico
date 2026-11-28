# Financeiro — etapa 4

Implementação de backend da conciliação, créditos registrados, câmbio, despesas, taxas e receitas. Não cria compras de créditos, cobranças, transferências ou reembolsos reais. Nenhum valor inicial, recarga de US$ 5, despesa de domínio ou receita foi inserido em produção. Nenhuma consulta real aos provedores ou implantação foi executada nesta sessão.

## Operação e permissões

Endpoint `GET/POST /api/admin/ai/finance`, sessão Firebase e `Cache-Control: private, no-store`. Admin e superadmin podem ler (`finance.read`); apenas superadmin pode registrar/ajustar (`finance.manage`). Conciliação OpenAI e resolução individual exigem também `ai.reconciliation.manage`. POST exige origem permitida, validação estrita e payload de até 16 KB. Respostas de erro são sanitizadas; credenciais nunca são retornadas.

GET aceita `from` e `to` como instantes ISO com offset, intervalo `[from,to)` de até 31 dias, `basis=cash|accrual`, `providerEnvironment=production|sandbox` e `fxEntryId` opcional. Para dias de Fortaleza, enviar meia-noite com offset `-03:00`; a resposta normaliza os instantes em UTC e informa `America/Fortaleza`. Datas não podem estar no futuro. Totais são strings decimais, com 12 casas, ou `null` quando faltam dados; a interface deverá apresentar `null` como N/D. Subtotal conhecido é separado do total incompleto.

POST recebe `{ "action": "...", "payload": { ... } }`:

| Action | Payload |
| --- | --- |
| `record` | Lançamento conforme tabela abaixo |
| `reconcile` | `id` UUID, `from` e `to` em `YYYY-MM-DD`, dias UTC completos, máximo 31 dias |
| `resolve` | `id` UUID, `eventId` da tentativa, `amountUsd` decimal (inclusive zero) e `evidenceRef` obrigatório |
| `import_payment` | `id` UUID, `checkoutId` UUID e `paymentId` Asaas (`pay_...`) |

Os registros `record` exigem `id` UUID estável por operação, `occurredAt` ISO não futuro e `evidenceRef` identificando comprovante/invoice/ticket interno (não inserir dados pessoais ou segredos). Mesmo ID e conteúdo é replay; mesmo ID com outro conteúdo é conflito. Lançamentos e ajustes ficam no ledger, com autoria e auditoria; nunca editar valores antigos para ocultar correções.

| Kind | Campos adicionais |
| --- | --- |
| `topup` | `amountUsd`; opcionais `paidBrlCents`, `fxRateBrl`, `fxQuality=effective|estimated`, `iofCents`, `spreadCents`, `feesCents`, `expiresAt` |
| `credit_adjustment` | `amountUsd`, `direction=credit|debit`, `reasonCode=provider_credit|invoice_correction|opening_credit_total` |
| `credit_expiration` | `topupId`, `amountUsd` expirado **ainda não consumido**, confirmado no comprovante; pode ser zero |
| `expense` | `amountBrlCents`, `category=domain|hosting|other`, `serviceStart`, `serviceEnd` |
| `expense_reversal` | `originalId` da despesa; reversão integral, não repetível com outro ID |
| `fx_rate` | `usdBrl`, `quality=effective|estimated`; constitui versão imutável selecionada por `fxEntryId` |
| `payment_review` | `paymentFactId`, `feeCents` efetivo e `refundedCents` acumulado verificados; `refundAt` se houver estorno; opcionais `cashReceivedAt`, `serviceStart` e `serviceEnd` para recuperar fatos históricos comprovados |

`amountUsd`/taxa cambial são strings decimais, nunca números de ponto flutuante para agregação. BRL de pagamentos/despesas entra em centavos inteiros. `paidBrlCents` é desembolso total da recarga, já incluindo IOF/spread/taxas: esses detalhes não são somados novamente. Informar câmbio efetivo apenas com comprovante. Sem câmbio versionado, o custo em BRL e os percentuais que dependem dele ficam N/D. `opening_credit_total` registra créditos históricos brutos desde o início do ledger, não um saldo atual: cadastrar apenas o saldo atual e subtrair consumo histórico novamente subestimaria o saldo.

## Conciliação OpenAI

Configurar no servidor `OPENAI_ADMIN_API_KEY`, com acesso administrativo a Usage/Costs, separada de `OPENAI_API_KEY`, e `OPENAI_PROJECT_ID` explícito. Não usar prefixo `NEXT_PUBLIC_`. A operação faz somente GET nos endpoints oficiais `organization/costs` e `organization/usage/completions`, por projeto, buckets UTC de um dia, paginação limitada e timeout compartilhado de 45 segundos. Não faz fallback para a chave de geração. A coleta completa precede transações; nenhum HTTP ocorre dentro de callbacks Firestore.

A implementação rejeita moeda/projeto inesperados, cobertura incompleta, buckets duplicados e paginação sem progresso; não presume custo zero quando faltam dados. Buckets explícitos sem resultados são zero informado pelo provedor. Cada dia tem um snapshot canônico; repetir o período substitui o snapshot e aplica somente a mudança da diferença. Execuções, falhas e antes/depois da diferença são auditados. Lock de 90 segundos impede disparos concorrentes. Após falha, aguardar o lock e usar novo ID para refazer a leitura; os dias já importados continuam idempotentes.

Para dias UTC inteiros cobertos, o custo do provedor **substitui** a estimativa local, sem somar ambos. `provider - local` fica como diferença não atribuída; nunca rateá-la entre jogadores, planos ou funções como se fosse uso observado individual. Dias encerrados há menos de 48 horas são provisórios: o relatório e o controle de créditos conservam o maior valor entre estimativa local e provedor, impedindo liberação por atraso de faturamento. A janela de 48 horas é prudencial, não garantia de ausência de revisão pelo provedor; reconciliar novamente períodos anteriores. Nas bordas parciais de um intervalo em Fortaleza, usar eventos locais estimados, não encaixar um dia UTC inteiro em um intervalo parcial.

Conciliação agregada não prova consumo de uma chamada específica e **não libera reservas de tentativas desconhecidas**, mesmo se o projeto reportar zero. `resolve` exige evidência individual e tentativa já finalizada. Libera a reserva e registra o custo evidenciado em transação, sem inventar tokens, repetir resposta, modificar XP ou devolver cota de chat novamente. Se o dia já foi conciliado, corrige a diferença na mesma transação para não descontar o consumo duas vezes. Custos da API não são uma consulta oficial ao saldo pré-pago.

Referência: [Costs — documentação oficial OpenAI](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs).

## Créditos e proteção

`AI_CREDIT_ENFORCED=true` por padrão. Além de cumprir os tetos da etapa 2, uma nova geração exige créditos registrados suficientes, menos gasto, diferença conciliada, reservas e margem de segurança. A verificação do saldo e a reserva acontecem na mesma transação do envio; duas chamadas não usam o mesmo crédito disponível.

Sem recarga/ajuste confirmado, o saldo é N/D (`not_registered`) e chamadas ficam bloqueadas. Registrar uma recarga significa lançar uma compra **já realizada**, com evidência; não compra créditos na OpenAI e não altera `AI_BUDGET_TOTAL_USD`. A recarga e o teto são condições independentes. O saldo mostrado permanece **estimado**, pois não há consulta oficial de saldo nem inferência de recarga inicial. Reservas pendentes aparecem separadamente do consumo efetivo.

Créditos com validade vencida passam a `expiry_review_required`: bloquear novas chamadas e saldo utilizável N/D até comprovar quanto efetivamente expirou sem consumo. Não subtrair o valor integral de uma recarga já utilizada; não tentar inferir FIFO do fornecedor com dados incompletos. A revisão `credit_expiration`, com evidência e data após o vencimento, resolve a validade uma única vez e pode registrar zero quando todo o crédito já foi utilizado. Há limite de 200 validades por conta; revisar/arquivar antes de ampliar esse limite. Ajustes de créditos não representam novas entradas de caixa.

`AI_CREDIT_ENFORCED=false` existe somente como compatibilidade explícita para testes/ambientes sem controle de saldo; mantém os tetos, mas não deve ser utilizado para contornar saldo pendente em produção. Os testes antigos isolam essa opção; testes financeiros cobrem o comportamento padrão verdadeiro.

A conta é isolada por ambiente de aplicação + projeto OpenAI. Antes da ativação, configurar o projeto definitivo. Trocar o projeto/ambiente cria outro namespace: migrar evidências e preservar pendências, sem copiar/apagar contadores para liberar saldo artificialmente.

## Receitas e taxas Asaas

Integração reaproveita `processPaymentEvent`, o gateway e as credenciais existentes. Um documento canônico por cobrança/ambiente preserva bruto, taxa efetiva (`value - netValue` quando reportado), datas, período de serviço e estornos. Revisões de fatos são imutáveis; dados cadastrais/cartão e payload completo não são gravados nas coleções financeiras.

`PAYMENT_CONFIRMED` reconhece a cobrança e o serviço, mas não é recebimento de caixa. `PAYMENT_RECEIVED` registra disponibilidade em caixa. Repetições/confirmação seguida de recebimento não somam outra venda, não estendem o período duas vezes, não repõem plantões novamente e não resgatam o cupom novamente. O período usa calendário com fim de mês limitado; renovação antecipada começa após o período já pago, enquanto autorização Pix isolada não cria um período adicional pago.

Estornos concluídos são acumulados por identidade estável; estorno total considera apenas o saldo restante após parciais, sem deduzir tudo novamente. Pedido de reembolso/cancelamento não é pagamento de estorno. Chargeback, estorno parcial sem valor verificável, anulação de caixa, alteração inesperada do bruto e tratamento de taxas após reembolso geram revisão. Receita líquida fica N/D até comprovação; não presumir devolução ou retenção de taxas. `payment_review` registra os valores finais com evidência, inclusive datas históricas quando necessárias. Caso surjam fatos posteriores diferentes, a revisão é invalidada e deve ser refeita. Eventos atrasados de sucesso após estorno não reativam o Pro.

A caixa de entrada de webhook agora tem lease: somente `processed` é duplicata concluída; `processing` ativo retorna erro temporário para redelivery, lease vencido permite retomada e falha mantém estado `failed`, sem apagar a evidência. Não persiste payload clínico/cadastral. A recuperação depende do redelivery Asaas ou da importação financeira explícita, não de uma cópia integral do webhook em disco. Ao publicar, atualizar a configuração do webhook pelo fluxo existente para receber os novos eventos de chargeback/anulação; nenhuma sincronização externa foi executada nesta entrega.

Cobranças antigas não foram preenchidas com estimativas: `import_payment` busca a cobrança atual na API Asaas, confere seu vínculo e ambiente, grava fatos financeiros e auditoria. É leitura no fornecedor e não ativa/renova assinatura. Quando o estado atual não comprovar o histórico de caixa, completar via revisão com comprovante. Importar os pagamentos relevantes antes de usar relatórios históricos; a resposta informa `recorded_data_only` e `not_backfilled` até existir um processo de fechamento de cobertura. Sandbox aparece somente com filtro explícito, nunca em receitas de produção; margens/percentuais de contribuição são desabilitados em comparações com receita sandbox.

Referência: [Payment events — documentação oficial Asaas](https://docs.asaas.com/docs/payment-events).

## Caixa, competência e resultado

- Caixa: receita no recebimento efetivo; estornos nas datas efetivas; despesas pagas e desembolso BRL de recargas. Não subtrair novamente tokens consumidos de uma recarga já paga.
- Competência: valor e taxas da assinatura distribuídos pelo período de serviço; domínio e despesas pelos períodos cadastrados; consumo IA convertido pelo câmbio selecionado. Alocação por tempo de serviço, com diferenças de acumulados inteiros, conserva o valor integral sem perder centavos entre meses.
- Estornos reduzem o valor contratual reconhecido; em competência esta versão reapresenta proporcionalmente o líquido no período original. Revisões mantêm a trilha para explicar mudanças em relatórios históricos. Não implementa fechamento contábil imutável de competências.
- Receita líquida = bruto reconhecido − estornos aplicáveis − taxas verificadas. Resultado de contribuição = líquido − IA da base escolhida − despesas registradas; não denominar lucro líquido contábil, pois outros tributos/despesas podem estar ausentes.
- Consumo inclui Gratuito e Pro e diferenças não atribuídas. Sem receita líquida positiva, IA/receita fica N/D. Receita desconhecida não vira “receita zero”. Margem somente com bruto positivo e componentes conhecidos. Custo IA incompleto aparece como N/D, com subtotal conhecido separado.

## Coleções, migração e limites

Novas coleções: `financeLedger`, `aiCreditAccounts`, `aiFinanceReconciliations`, `aiFinanceRuns`, `financeLocks`, `financeResolutions`, `financeReversals`, `financePayments` e `financePaymentRevisions`; auditoria em `adminAuditLogs`. Regras atuais negam acesso direto do cliente. Consultas atuais usam índices simples existentes/automáticos; não requerem novo índice composto. Não há migração destrutiva ou alteração de preços comerciais.

Relatórios e conciliação suportam até 2.000 eventos por dia e 2.000 documentos por coleção financeira/ambiente consultada; se exceder, falham explicitamente em vez de truncar totais. Coleta de provedor limita 10 páginas por endpoint e até 31 dias por execução. O recorte atende o MVP de 10 usuários, mas precisa de paginação/rollups adicionais para crescer. Evitar polling frequente de relatórios extensos: leituras Firestore não são parte do orçamento de tokens. Falha de banco no meio da conciliação pode deixar dias já atualizados e outros antigos; o run fica falho e a próxima execução pode repetir todo o período com segurança. Painel visual, CSV, alertas e agendamento automático de conciliação ficam para as etapas seguintes.

Ativação: configurar as duas variáveis financeiras novas no servidor (`OPENAI_ADMIN_API_KEY`, `AI_CREDIT_ENFORCED`), verificar projeto/credenciais, registrar apenas créditos reais com evidência, importar cobranças históricas relevantes, cadastrar câmbio/despesas reais, conciliar e homologar antes do deploy produtivo. `.env.local` e segredos existentes não foram modificados. Nenhum extrato, chave ou valor real é necessário para os testes.

Rollback: pausar novas gerações pelo orçamento, manter recuperação de pendências, preservar todos os ledgers/snapshots/auditorias. Reverter conjuntamente guard de crédito, financeiro e consumidores de pagamentos, sem restaurar o processamento que duplica períodos/plantões por webhook. Não apagar crédito, gasto ou diferença para obter saldo. Não habilitar recarga automática.

Validação: `npm run test:ai`, `npx tsc --noEmit --incremental false`, `npm run lint` e `git diff --check`. Casos cobrem precisão, recarga idempotente, expiração, reserva concorrente, paginação, projeto/moeda, dados provisórios, resolução comprovada, caixa/competência, taxas ausentes, estorno parcial/total, renovação, importação histórica, falha e redelivery de webhook, RBAC e ausência de segredos. Todos os provedores são simulados; validar acesso e dados reais em homologação é uma atividade distinta de implantação.
