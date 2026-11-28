# Etapa 5 — Painel de consumo de IA

## Acesso e segurança

- Página `/admin/consumo-ia`, menu **Consumo de IA**; admin e superadmin.
- GET `/api/admin/ai/usage` exige **ai.usage.read** e **finance.read**. Support/player/anônimo recebem 403. Respostas `private, no-store` e erros sanitizados.
- Consulta apenas Firestore, sem chamadas OpenAI/Asaas, alterações de saldo ou recargas reais.
- DTO explícito: identificadores pseudônimos SHA-256, IDs de casos/partidas, plano histórico e metadados numéricos. Nunca envia UID original, nome, e-mail, hipótese, conversa, prompts, resposta clínica, raw usage ou credenciais.
- Ambiente selecionável (production, preview, development, test), projeto configurado no servidor. Crédito, livro e conciliação isolados pelo namespace de ambiente/projeto. Ambiente Asaas é separado (production/sandbox); saldo operacional sandbox permanece N/D.

## Filtros e cobertura

Hoje, últimos sete dias, mês atual, ano e intervalo personalizado até 366 dias. Datas são dias de Fortaleza UTC−3; o fim selecionado é inclusivo na interface e convertido para `[from,to)` na API, limitado ao instante atual. Agrupamento diário, semanal (segunda-feira) ou mensal.

Plano, funcionalidade (chat, diagnóstico, local, exames), especialidade, modelo retornado (com fallback solicitado), status, jogador pseudônimo, caso e partida. Filtros ativos aparecem na tela; Aplicar e Limpar são explícitos. Trocas cancelam a requisição anterior; respostas atrasadas não substituem o estado mais recente. Durante atualização e erro os dados anteriores ficam ocultos.

Os filtros operacionais alteram KPIs locais, G01, G03, ranking, histórico e detalhes. **Saldo global, hoje/mês, projeção e G04 não recebem rateio por plano/jogador/especialidade.** G04 obedece período, ambiente, regime financeiro, ambiente Asaas e versão de câmbio. O escopo está escrito na interface.

Cobertura é somente o que já foi registrado. Não há backfill presumido. Exames ainda não possuem eventos de IA: seleção exibe ausência de instrumentação, não economia inventada. Eventos antigos Pro sem ciclo ficam em **Pro — ciclo não registrado**. Não se consulta o plano atual para reconstruir o passado.

Novas partidas gravam ambiente, projeto, plano e ciclo da assinatura verificado no servidor. Novos eventos aproveitam o ciclo dessa partida quando o plano continua Pro. Partidas legadas só entram se tiverem ambiente/projeto explícitos ou vínculo com evento do mesmo escopo; plano ausente fica desconhecido. Troca de plano/assinatura durante a partida não reescreve registros anteriores.

## KPIs e fórmulas

- Crédito: livro de créditos + diferenças globais conciliadas − consumo/reservas. Sempre **estimativa interna**, não saldo oficial da OpenAI. Mostra origem, última conciliação, reserva, orçamento de referência e percentual saldo/orçamento. Sem financiamento registrado/expiração pendente: N/D.
- Hoje/mês: mesma política da etapa 4; conciliação substitui a estimativa em dias UTC completos, provisórios usam o maior valor. Bordas parciais usam estimativa. Mostra quantidade de dias conciliados/provisórios/estimados e diferença não atribuída.
- Projeção mensal: gasto até agora + média dos dias completos do mês × dias restantes após hoje. Exige ao menos três dias completos com eventos em três dias distintos, sem custos desconhecidos. A média usa o custo global conciliado/estimado dos dias completos. Sem base suficiente, N/D.
- Esgotamento: saldo disponível após reservas / média diária dos dias completos do mês, atualizado a cada consulta. Média zero ou desconhecida: N/D.
- Chamadas enviadas confirmadas, sucessos, erros, chamadas lógicas distintas e tentativas com envio incerto separados. Classificações locais não contam como chamadas enviadas.
- Tokens: entrada + saída; cache leitura/escrita e raciocínio são subconjuntos, sem soma duplicada. Campo ausente em chamada potencialmente enviada = N/D. Não enviado = zero confirmado.
- Custo por partida concluída: soma de eventos filtrados no período das partidas iniciadas no período e concluídas antes do fim / quantidade dessas partidas concluídas. Partidas antigas e incompletas não entram nessa média; incompletas são exibidas separadamente. Não usa eventos posteriores ao fim do intervalo.
- Jogador ativo = jogador com partida iniciada no período e no escopo selecionado. Média por ativo = custo filtrado / ativos; denominador zero = N/D.
- Chamadas evitadas = classificações locais. Economia monetária permanece N/D sem comparação medida.
- Agregações monetárias com BigInt em pico-USD, incluindo conversão por câmbio versionado. Number apenas para formatação/posições dos gráficos. Campo desconhecido propaga N/D; subtotal conhecido é identificado.

## Gráficos e detalhamento

- **G01**: linhas diárias/semanais/mensais; total local e séries por plano. Ausência de medição gera lacuna, sem fabricar zero. Diferenças globais do provedor não são atribuídas.
- **G03**: barras horizontais por plano, alternando total, por ativo ou por partida concluída da mesma coorte; denominadores em tabela.
- **G04**: colunas mensais agrupadas BRL com receita após estornos, IA, taxas/outras despesas, despesas totais e saldo operacional. Competência usa consumo de IA; caixa usa desembolso de recargas, evitando custo duplicado. Meses nas bordas são parciais. Reutiliza as regras financeiras da etapa 4.
- Todos têm legenda, tooltip com valores originais da série, tabela acessível alternativa e rolagem horizontal nas tabelas. O layout foi inspecionado em desktop e celular com dados fictícios num app temporário isolado, sem bypass de autenticação no produto.
- Ranking ordenável por custo exato, chamadas ou partidas, direção crescente/decrescente e páginas de 20. Custo desconhecido fica no final. ID clicável abre filtro do jogador, detalhes por partida, especialidade, caso, custo e alertas de pendências.
- Histórico paginado de 20: data Fortaleza, ID, plano no uso, funcionalidade, caso, modelo, status, latência, entrada, saída, cache, raciocínio, custo e tentativa. Histórico global das últimas 100 recargas/ajustes também disponível, somente leitura.

## Limites operacionais e validação

A consulta carrega um snapshot limitado de cada coleção a até **10.000 documentos** e rejeita excedentes, sem apresentar total truncado. É uma implementação para o MVP; quando crescer, migrar para agregações duráveis/paginação por cursor e revalidar custos de leitura. Consultas globais precisam do mês atual e janela anterior, mesmo se o período filtrado for curto. Detalhe de partidas mostra até 100 linhas com contagem total explícita; refinar por caso/partida para mais registros.

Não há listener contínuo: usar **Atualizar**. Leituras entre coleções não constituem um snapshot transacional único; metadados de atualização e pendências ficam visíveis. Tarifas/câmbio/lançamentos faltantes não são inventados. Sem câmbio selecionado, USD continua disponível e BRL pode ficar N/D.

Consultas usam índices simples existentes de createdAt/startedAt/environment/namespace; não foi necessário novo índice composto. Não foram feitas consultas reais a Firebase/OpenAI/Asaas nem deploy nesta etapa. Credenciais `.env.local` preservadas.

`npm run test:ai` inclui os testes do painel: RBAC, precisão, lacunas, limites, filtros, coortes, paginação, conciliação global, isolamento de ambientes e DTO sem dados clínicos. TypeScript, ESLint e diff check completam a validação.

Rollback: remover o item do menu e a página/rota de leitura; eventos e livro financeiro continuam operando. Não apagar os snapshots históricos gravados nas partidas/eventos.
