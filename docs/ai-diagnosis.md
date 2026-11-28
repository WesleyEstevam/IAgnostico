# Diagnóstico — etapa 3

## Situação da entrega

Classificação local, congelamento da primeira submissão, contrato estruturado, adaptador OpenAI, orquestração fora das transações, reservas/recuperação para diagnóstico e testes estão implementados. Validação final: 100 testes passaram, TypeScript e lint sem erros ou avisos.

A integração de diagnóstico com a OpenAI está implementada. O responsável autorizou explicitamente o envio do diagnóstico esperado, aliases corretos/parciais e hipótese digitada. O adaptador usa somente esses campos, por allowlist, na Responses API (`https://api.openai.com/v1/responses`, incluindo a contagem prévia `/input_tokens`). Não inclui dados cadastrais do jogador, nomes de pacientes, resumo do caso, exames ou histórico do chat.

A autorização não substitui a proteção financeira: novas chamadas exigem `OPENAI_API_KEY`, `AI_BUDGET_ENABLED=true` e tetos suficientes da etapa 2. Nenhuma configuração de credenciais/orçamento foi alterada, chamada paga executada ou implantação realizada nesta entrega. A hipótese é texto livre e pode conter informação sensível introduzida pelo usuário; `store:false` não significa retenção zero no provedor. Resultados concluídos antes desta liberação não são reavaliados automaticamente.

## Correção local segura

- Normaliza Unicode, acentos, maiúsculas e separadores. Só correspondências **completas** com o diagnóstico canônico ou aliases corretos/parciais recebem classificação local.
- Não usa substring. “Pneumonia pneumocócica ou asma”, “suspeita de pneumonia pneumocócica”, “pneumonia pneumocócica descartada” e perguntas com `?` ficam indeterminadas localmente.
- Negação completa e inequívoca do gabarito, como “não é pneumonia pneumocócica”, é incorreta localmente. Não generaliza regras de negação para frases compostas.
- Aliases que conflitam entre correto/parcial ficam indeterminados e precisam de revisão do caso. Resposta vazia e término por tempo são locais, sem API.
- Abreviações e variações sem alias exato não recebem nota por heurística ou similaridade. A qualidade clínica dos aliases continua exigindo curadoria.

`classifyDiagnosisLocally` retorna `correct`, `partial`, `incorrect` ou `null` (não classificável com segurança). O export antigo `evaluateDiagnosis` mantém compatibilidade de importação, passando a aceitar esse retorno indeterminado.

## Fluxo durável

1. Autentica o proprietário e recupera lease de diagnóstico vencido, quando houver. Verificação do plano ocorre fora das transações.
2. Transação congela primeira hipótese, motivo, horário e tempo restante usando o relógio do servidor. Reenvio posterior não substitui esses dados.
3. Classificações locais geram evento durável `processingSource=local`, sem provedor/uso faturável. Caso a transmissão seja desativada no adaptador, ambiguidades geram `diagnosis_disabled` e avaliação `unavailable`, sem reservar dinheiro.
4. Para respostas ambíguas, a orquestração usa o adaptador OpenAI autorizado: reserva monetária conforme limites **de diagnóstico**, usa evento/ID determinístico por partida e executa avaliação fora do callback transacional. No máximo uma tentativa adicional por partida, sem consumir cota de mensagens do paciente. Falta de orçamento não dispara API.
5. Liquidação atômica da tentativa grava a avaliação durável, libera concorrência e trata custos conhecidos/desconhecidos conforme etapa 2. Diagnóstico não escreve mensagens de chat nem devolve sua cota. Recuperação de tentativa interrompida resulta em `unavailable` e mantém dinheiro reservado se o despacho for incerto; nunca reenvia. Um próximo pedido de finalização do jogador usa essa avaliação e conclui estatísticas, sem outra chamada.
6. Outra transação aplica resultado, XP e estatísticas uma única vez. Reenvios de partida concluída retornam o resultado salvo. Se a aplicação cair após salvar a avaliação, a próxima finalização retoma sem reavaliar.

O chat rejeita novos envios após a submissão diagnóstica. A interface desabilita alteração da hipótese depois do envio e permite tentar salvar novamente após falha. A avaliação estruturada aceita apenas `{ "evaluation": "correct" | "partial" | "incorrect" | "uncertain" }`, sem campos extras. JSON inválido, recusa, resposta incompleta ou `uncertain` não gera nota arbitrária. O gateway conserva uso/custo da tentativa mesmo quando o conteúdo é rejeitado. O modelo nunca determina XP, cronômetro ou feedback: texto educativo vem do banco.

## Indisponibilidade e pontuação

O estado `unavailable` aparece como “Avaliação indisponível”, sem rotular a hipótese como incorreta. Não incrementa acertos/parciais. Acrescenta `stats.unavailableAnswers` e exclui esses casos do denominador da taxa de acerto, preservando as estatísticas anteriores.

As faixas existentes de XP permanecem: correto 100%, parcial 50%, tentativa não vazia e dentro do tempo 20%, tempo esgotado/vazio 0%. `unavailable` recebe somente os 20% de participação já usados para tentativas, sem inventar nota clínica. A partida e a atividade continuam contando para atendimentos/streak. Não há migração retroativa de resultados antigos. Casos concluídos como indisponíveis não são reavaliados automaticamente após liberação do adaptador.

## Arquivos e operação

- `src/core/cases/diagnosis-classifier.ts`: classificação local pura.
- `src/core/cases/diagnosis-service.ts`: primeira submissão durável e orquestração.
- `src/core/cases/diagnosis-ai-adapter.ts`: allowlist dos dados autorizados, prompt de classificação e despacho durável.
- `src/core/ai/diagnosis-response.ts`: JSON Schema estrito e parser.
- `src/core/ai/instrumentation.ts`: limites por feature e liquidação/recuperação de diagnóstico.
- `src/core/cases/case-service.ts`: finalização determinística e idempotente.
- `src/infrastructure/ai/text-generation.ts`: formato estruturado de diagnóstico e validação.
- `src/core/cases/patient-chat-service.ts`, rota de finalização e página do caso: fechamento do chat, respostas de pendência e estado indisponível.
- `GET /api/admin/ai/config`: informa classificação local, liberação da integração e configuração do orçamento.

Nenhuma nova variável, chave ou permissão é necessária para a parte local. Documentos novos usam as coleções já protegidas na etapa 2; não é necessário índice adicional. Dados antigos ganham os campos de submissão/avaliação ao finalizar; `unavailableAnswers` ausente vale zero. Eventos locais conservam UID pseudonimizado, caso, especialidade, ambiente/projeto e plano do momento, sem hipótese, gabarito ou feedback. Valores de uso `not_applicable` não devem ser confundidos com ausência de uso em chamadas externas; não calcular economia financeira hipotética.

Validação: `npm run test:ai`, `npx tsc --noEmit --incremental false` e `npm run lint`. Testes de avaliação externa usam respostas simuladas, incluindo o adaptador real com HTTP e Firestore substituídos somente no runtime isolado de testes. Verificam a allowlist de dados, despacho antes da geração, limites, liquidação e replay. Não utilizam credenciais reais, Firebase externo ou rede. Incluem negação, concorrentes, contrato, Free/Pro, concorrência, recuperação, reexecução de transação e ausência de conteúdo clínico na telemetria. Homologação clínica do classificador/modelo e implantação continuam pendentes.

Rollback: preservar eventos e resultados já gravados; reverter conjuntamente consumidor, serviço, contrato e interface. Não reintroduzir a correção antiga por substring. Leases existentes precisam ser recuperados antes de retirar suporte ao diagnóstico no ledger. Para pausar chamadas, desabilitar o orçamento global e manter a recuperação de pendências; homologação e deploy usam o fluxo da etapa 2.

Referência: [Structured Outputs — documentação oficial da OpenAI](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses).
