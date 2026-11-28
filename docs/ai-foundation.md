# Fundação da OpenAI — IAgnóstico

Implementação da primeira etapa da especificação de consumo de IA (28/11/2026).

## Escopo

- OpenAI Responses API, `gpt-6-luna` por padrão, processamento `default`, sem ferramentas, sem retries automáticos e `store: false`.
- Contrato tipado com texto, status, IDs do provedor, modelo solicitado/retornado, uso, latência e custo estimado em USD.
- Contagem exata de tokens de entrada via `/v1/responses/input_tokens` antes da geração. Esta consulta técnica é separada da geração; não conta como interação adicional do jogador. Se a contagem falhar, nenhuma geração é enviada. O timeout inclui ambas as requisições.
- Catálogo imutável de tarifas por versão/data/modelo/tier, com fonte e data de verificação.
- Limites de tokens por função e validação de tamanho; nunca truncar contexto, resposta incompleta ou JSON silenciosamente.
- Permissões administrativas e endpoint de inspeção `GET /api/admin/ai/config`, sem credenciais e sem cache.

A migração do provedor é explícita: a configuração antiga `AI_PROVIDER=gemini` é rejeitada. Não há fallback para outro fornecedor.

## Configuração no servidor

| Variável | Padrão | Intervalo |
| --- | --- | --- |
| `AI_PROVIDER` | `openai` | somente OpenAI |
| `AI_MODEL` | `gpt-6-luna` | identificador de modelo; disponibilidade precisa ser verificada na conta |
| `OPENAI_API_KEY` | sem padrão | obrigatória para chamadas |
| `AI_TIMEOUT_MS` | 20000 | 1000–60000; prazo total de contagem + geração |
| `AI_REASONING_EFFORT` | `none` | none, low ou medium |
| `AI_CHAT_MAX_INPUT_TOKENS` | 8192 | 128–32768 |
| `AI_CHAT_MAX_OUTPUT_TOKENS` | 256 | 32–2048 |
| `AI_DIAGNOSIS_MAX_INPUT_TOKENS` | 4096 | 128–32768 |
| `AI_DIAGNOSIS_MAX_OUTPUT_TOKENS` | 512 | 32–2048 |

O formulário e as rotas limitam pergunta e hipótese a 300 caracteres. Respostas do paciente têm até 350 caracteres. O contrato limita a saída de diagnóstico a 500 caracteres. A [etapa 3](ai-diagnosis.md) implementou a avaliação estruturada por IA para respostas ambíguas, após autorização do conteúdo enviado. XP, cronômetro e feedback continuam determinísticos. Cotas Gratuito/Pro continuam 3/10 interações por paciente.

As variáveis não devem usar prefixo `NEXT_PUBLIC_`. Nunca colocar chaves no repositório, relatórios ou frontend. Configurações inválidas falham de forma fechada, sem enviar requisições ao modelo.

## Contrato e uso

`generateText` recebe função (`chat`/`diagnosis`), versão do prompt, instruções e histórico. Retorna `AIGenerationResult`.

- `success`: resposta concluída e validada, com texto.
- `incomplete` / `refused`: não apresentar saída parcial como fala do paciente; preservar o uso reportado.
- `error` / `timeout`: se a geração foi enviada e o uso não voltou, manter consumo desconhecido e custo nulo.
- `not_sent`: geração não enviada (chave ausente, limite excedido ou contagem indisponível). Custo de geração zero; isso não afirma ausência de outros custos da plataforma.
- `usage.status=unknown`: ausência ou inconsistência dos totais. Não assumir consumo zero.
- Detalhes ausentes de cache: `cost.status=partial`, sem inventar um valor exato.
- Modelos, datas ou tiers sem tarifa exata: custo indisponível; não reutilizar a tarifa do modelo solicitado quando o retornado é diferente.

O chat consome apenas o texto validado. A etapa 2 persiste eventos antes da chamada e liquida os metadados inclusive nas falhas; ver [Instrumentação e proteção](ai-instrumentation.md). O gateway exige um callback de despacho durável. Não serializar erros/objetos inteiros para clientes ou logs.

## Tarifas e precisão

Versão inicial: `openai-gpt-6-luna-standard-short-2026-11-28-v1`, válida a partir de 28/11/2026 UTC, sem retroagir a eventos anteriores. USD por milhão: entrada 0,10; leitura de cache 0,01; escrita de cache 0,125; saída 0,50. Nenhuma retenção/TTL explícito de cache é solicitada. A tarifa de contexto longo não é aplicável aos limites configurados; se aparecer uso acima do contexto coberto, o custo fica indisponível.

Fonte: https://developers.openai.com/api/docs/models/gpt-6-luna

Entrada total inclui cache lido e escrito. Subtrair essas categorias da entrada comum. Tokens de raciocínio já integram a saída e não são somados novamente. O parser conserva os campos numéricos conhecidos do usage, sem conteúdo clínico.

Cálculo com inteiros em pico-USD (12 casas decimais), convertido em string para JSON/Firestore; não arredondar para centavos durante agregação. Uma versão utilizada por eventos deve ser preservada. Acrescentar nova versão, encerrando a vigência anterior; sobreposição de versões é ambígua e não produz uma tarifa. Custos são estimados até conciliação.

Caso T04: 1.000 entrada (200 cacheados), 100 saída (30 raciocínio incluídos) = **0.000132000000 USD**.

## Permissões

| Permissão | Superadmin | Admin | Suporte / jogador |
| --- | --- | --- | --- |
| `ai.usage.read` | sim | sim | não |
| `ai.usage.export` | sim | sim | não |
| `ai.settings.manage` | sim | não | não |
| `ai.pricing.manage` | sim | não | não |
| `ai.reconciliation.manage` | sim | não | não |

O endpoint de configuração exige `ai.usage.read`. As permissões de exportação/gestão são contratos para as próximas rotas; não há exportação, alteração administrativa de preços ou conciliação implementadas ainda. A rota informa esse estado explicitamente.

## Verificação

Executar `npm run test:ai`, `npm run typecheck` e `npm run lint`.

Os testes usam respostas simuladas e não leem `.env.local`, não acessam Firebase e não fazem chamadas pagas. Cobrem tarifas, precisão, cache, histórico, limites, erros, timeout, respostas incompletas, dados desconhecidos, RBAC e integração do chat.

Acesso ao modelo, saldo, latência real e deploy precisam de homologação com uma chamada controlada e autorizada. Testes simulados não comprovam esses pontos. Nenhuma recarga foi criada por esta implementação.

## Próxima etapa e limites desta entrega

A etapa 2 acrescentou eventos duráveis, reservas monetárias, bloqueio por orçamento, idempotência e recuperação. A [etapa 4](ai-finance.md) acrescentou conciliação Usage/Costs, créditos estimados auditáveis, câmbio e apuração financeira. Saldo oficial em tempo real, alertas e gráficos não foram implementados.

Chamadas anteriores à instrumentação não são reconstruídas retroativamente. O histórico de conversas segue a política do jogo; a telemetria da etapa 2 não contém seus textos. `store:false` não equivale a retenção zero pelo provedor.

## Migração, publicação e rollback

Não há migração do Firestore nem mudanças de preço/plano. Configurar as variáveis do servidor na Vercel e realizar um novo deploy. O `.env.local` foi ajustado somente para selecionar OpenAI/GPT-6 Luna; credenciais e demais valores foram preservados.

Rollback: reverter em conjunto gateway, contrato, consumidor do chat, validações, permissões e rota administrativa para a versão anterior; restaurar as variáveis correspondentes no ambiente. Não reverter somente o gateway, pois o formato de resposta mudou. A adição de permissões não altera documentos de usuário, pois elas são resolvidas no servidor.
