# Exames visuais: origem, segurança e aprovação

Esta funcionalidade é educacional. Uma imagem visualizada no IAgnóstico não deve ser usada para cuidado de uma pessoa real ou substituir a avaliação de um profissional habilitado.

## Regra de publicação

Uma imagem só chega à tela do jogador se possuir todos os campos abaixo:

- URL da imagem, fonte e licença em `https`;
- declaração de que o material foi anonimizado;
- fonte e licença identificadas;
- status de revisão médica `approved`;
- nome/CRM (ou identificação profissional equivalente) do revisor e data da revisão.

O servidor elimina do payload público qualquer item pendente, recusado, sem licença ou sem estes registros. O laudo continua separado e fechado por padrão; a imagem deve ser interpretada antes de sua abertura.

## Fontes candidatas

Cada arquivo ainda precisa ser analisado individualmente antes de ser cadastrado. Não é permitido pressupor que a licença de uma base valha para toda imagem.

| Modalidade | Fonte candidata compatível com produto pago | Checagem obrigatória antes do uso |
| --- | --- | --- |
| ECG | [PTB Diagnostic ECG Database / PhysioNet](https://physionet.org/content/ptbdb/1.0.0/) | Confirmar a licença ODC-By 1.0 e registrar atribuição do traçado selecionado. Não utilizar dados restritos ou credenciados. |
| TC, RM, US e radiografias de câncer colorretal | [CMB-CRC / TCIA](https://www.cancerimagingarchive.net/collection/cmb-crc/) | A coleção informa CC BY 4.0. Confirmar modalidade, série, corte e atribuição antes de importar. |
| Tomografia de câncer pulmonar não pequenas células | [RIDER Lung CT / TCIA](https://www.cancerimagingarchive.net/collection/rider-lung-ct/) | A coleção informa CC BY 4.0. Usar apenas quando o caso for clinicamente compatível. |
| RM e tomossíntese/mamografia de mama | [EA1141 / TCIA](https://www.cancerimagingarchive.net/collection/ea1141/) | A coleção informa CC BY 4.0. Confirmar que a série escolhida corresponde ao caso. |
| RM neuroanatômica | [OpenNeuro](https://docs.openneuro.org/user_guide.html) | Selecionar somente datasets e versões CC0, com neuroimagem desfaced/anonimizada; não usar uma RM normal para representar doença. |

Não existe uma fonte genérica aprovada para todos os casos. O TCIA possui coleções de acesso limitado e o PhysioNet também combina coleções abertas, restritas e credenciadas. A fila marca `source_required` quando não há, ainda, uma coleção comercialmente compatível e clinicamente aderente identificada.

## Fluxo editorial

1. Obter o arquivo do titular dos direitos ou de uma coleção de acesso aberto compatível.
2. Confirmar licença, atribuição e se a redistribuição no IAgnóstico é permitida.
3. Remover/confirmar ausência de identificadores DICOM, texto queimado, face reconstruível e outros dados pessoais.
4. Um médico revisor confere qualidade técnica, correspondência com o caso e se a imagem/laudo não entregam o diagnóstico de maneira indevida.
5. Cadastrar em **Administração → Casos → Exames visuais**, com a identificação profissional e data da revisão.
6. Testar a imagem na partida, incluindo zoom, tela cheia, fontes e laudo fechado. Se houver qualquer dúvida, manter `pending`/não publicar.

## Fila pendente de curadoria

O comando abaixo cria/atualiza documentos em `clinicalExamVisualReviews`. Eles não são enviados ao jogador e não alteram os casos publicados; são uma fila de trabalho por caso e exame para o revisor selecionar a série/corte adequado.

```bash
npm run seed:visual-review-queue
```

Os candidatos apontam para bases de pesquisa, não para imagens já aprovadas. A imagem só pode ser adicionada a `examVisuals` após completar o checklist da fila.

## Formato de cadastro

No formulário de caso, uma linha representa um exame visual:

```text
ecg | ecg | https://cdn.exemplo.org/ecg-001.png | Nome da fonte | https://fonte.exemplo.org/item | CC BY 4.0 | https://creativecommons.org/licenses/by/4.0/ | Dra. Exemplo / CRM-UF 00000 | 2026-12-14
```

Os IDs de exame aceitos vêm do catálogo central (`ecg`, `rx-torax`, `tc-torax`, `tc-cranio`, `rm-cranio`, `us-abdome`, etc.). O URL da imagem deve servir apenas conteúdo de imagem e ser mantido sob controle da fonte autorizada ou de um armazenamento aprovado pelo produto.
