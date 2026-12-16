# Sistema de notificações

## Escopo entregue

O sistema é integrado ao IAgnóstico existente e utiliza Firebase Authentication, Firestore, Next.js e o painel administrativo atual. Não há serviço externo novo, envio de massa automático ou dados fictícios.

### Canal ativo

- **In-app**: ativo, persistido e exibido na central do jogador.
- **Contador em tempo real**: o sino assina somente `users/{uid}/notificationMeta/summary`, sem manter listener sobre o histórico inteiro. Como a sessão web pode ser restaurada apenas pelo cookie, há também uma atualização autenticada pelo servidor a cada 30 segundos e na abertura; assim o contador não fica zerado após recarregar a página.
- **Web Push**: entregue com Firebase Cloud Messaging, Service Worker e consentimento explícito no perfil. Para ativá-lo, configure a chave VAPID pública; e-mail permanece desativado.

## Rotas

- `/notificacoes`: central do jogador, com filtro, paginação incremental, marcação e exclusão.
- `/perfil/notificacoes`: preferências de canal, modo silencioso, sons, animações e frequência.
- `/admin/notificacoes`: envio manual de comunicados internos para todos os jogadores, plano gratuito ou plano Pro.
- `GET/PATCH /api/notifications`: leitura e ações do próprio jogador.
- `GET/PATCH /api/notifications/preferences`: leitura e alteração das próprias preferências.

## Firestore

Estruturas adicionadas:

- `users/{uid}/notifications/{notificationId}`: conteúdo in-app. O ID é derivado de uma chave de deduplicação com SHA-256.
- `users/{uid}/notificationMeta/summary`: somente `unreadCount`, usado pelo sino.
- `users/{uid}/notificationSettings/preferences`: preferências individuais.
- `notificationCampaigns/{campaignId}`: campanha administrativa e seus totais reais.
- `notificationAuditLogs/{logId}`: trilha de auditoria de campanhas.

Os índices requeridos foram incluídos em `firestore.indexes.json` para `readAt + createdAt` e `category + createdAt` na subcoleção `notifications`.

## Segurança

- Security Rules permitem apenas a leitura, pelo próprio usuário, das subcoleções de notificações, contador e preferências. Escritas diretas do cliente são negadas.
- Todas as mutações passam por rotas autenticadas no servidor, verificam origem e validam esquema Zod.
- Jogadores não podem criar comunicados nem alterar conteúdo recebido.
- O painel exige a nova permissão `notifications.manage` (somente `admin` e `superadmin`).
- Links aceitos são somente rotas internas iniciadas por `/`; URLs externas, `//` e quebras de linha são rejeitadas.
- Conteúdo é reduzido a texto simples e limitado a 120 caracteres para título e 600 para descrição.
- IDs de destino são validados e as operações em lote são limitadas a 100 notificações por requisição.
- Campanhas manuais têm limite de 500 destinatários por execução. Quando o limite é atingido, a campanha é marcada como parcial para exigir segmentação mais específica.
- Eventos de jogo, pagamento e cancelamento não falham caso a notificação tenha erro.

## Gatilhos ativos e confiáveis

- Criação de conta: boas-vindas, deduplicada por usuário.
- Conclusão de partida: notificação de caso clínico, deduplicada pelo ID da partida.
- Confirmação de pagamento Asaas: notificação de pagamento confirmado, deduplicada pelo ID do pagamento.
- Solicitação/agendamento de cancelamento: notificação de assinatura, deduplicada pela assinatura.
- Comunicação manual administrativa: somente in-app e com auditoria.
- Lembrete de sequência: rotina diária para jogadores com sequência real e 1, 3 ou 7 dias sem atividade de aprendizagem.

## Gatilhos preparados, porém não ativados

Conquistas, ranking, desafios, lembretes de inatividade, relatórios, créditos e níveis exigem eventos de negócio ou agendamento que ainda não existem de forma confiável no projeto. Eles não foram simulados nem disparados com dados inventados. O serviço central aceita as categorias e preferências correspondentes para integração futura.

## Retenção e limpeza

Nesta etapa não há tarefa agendada para exclusão física. A leitura omite notificações expiradas. Antes de configurar limpeza automática, defina uma rota interna protegida ou job agendado na infraestrutura já aprovada, respeitando 90 dias para mensagens comuns, 180 dias para gamificação e a política financeira/segurança aplicável.

## Homologação e implantação

1. Faça deploy das alterações de código, `firestore.rules` e `firestore.indexes.json` pelo fluxo Firebase/Vercel já utilizado.
2. Confirme no Firebase Console que os dois índices de `notifications` estão em estado **Enabled**.
3. Em homologação, crie um comunicado administrativo para a própria conta de teste.
4. Confirme o contador do sino, leitura, remoção, filtros e bloqueio de URLs externas.
5. Teste em 320px, 390px, 768px e desktop antes de publicar.
6. Não habilite push ou e-mail sem consentimento, configuração de provedor e teste de múltiplos dispositivos.
7. Mantenha `CRON_SECRET` preenchido na Vercel. O agendamento diário chama `/api/cron/streak-reminders` às 14h UTC e falha fechado sem esse segredo.

### Web Push / Firebase Cloud Messaging

1. No Firebase Console, abra **Project settings > Cloud Messaging > Web configuration** e gere uma chave VAPID.
2. Cadastre o valor público como `NEXT_PUBLIC_FIREBASE_VAPID_KEY` em `.env.local` e nos ambientes necessários da Vercel.
3. Faça novo deploy após salvar a variável.
4. Em `/perfil/notificacoes`, ative as categorias Push desejadas, clique em **Ativar notificações do navegador** e depois em **Salvar preferências**.
5. Teste com uma notificação gerada após a autorização, deixando o IAgnóstico em segundo plano. O clique deve abrir a rota interna indicada pela notificação.

Não use uma chave privada no frontend. A credencial já utilizada pelo Firebase Admin é responsável pelo envio no servidor.

## Custos e limitações

O canal entregue usa leituras e escritas Firestore: uma notificação nova faz uma escrita no documento e uma no resumo. O listener do sino observa um documento pequeno por sessão autenticada. Não foram habilitados FCM, Cloud Functions, Cron, fila ou e-mail, portanto não há custo adicional de provedores nesta etapa.
