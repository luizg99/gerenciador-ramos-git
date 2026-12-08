# Resumos para IA

Tela escondida que lê chaves de issues DDVENDAS, busca cada uma no Jira, limpa o texto, gera um resumo com a API da Anthropic e exporta um ZIP para outra IA montar a Sprint Review.

## Como liberar
1. **Chave da Anthropic:** em **Configurações**, digite **Ctrl+Shift+A**. O campo "Chave da Anthropic" aparece e fica visível até você digitar **Ctrl+Shift+A de novo** em Configurações, que o oculta (a chave salva continua guardada). Cole a chave e clique em *Salvar chave* (ela fica criptografada pelo Windows, só neste computador). A variável de ambiente `ANTHROPIC_API_KEY`, se existir, tem prioridade.
2. **Tela:** com a chave configurada, em qualquer tela do app digite **Ctrl+Shift+I e depois A** (segurando Ctrl e Shift, `I` e em seguida `A`, em até 1,5 s). O menu **Resumos para IA** aparece e a liberação fica gravada. Digitar **Ctrl+Shift+I, A de novo** oculta o menu (e outra vez mostra). Sem chave, o atalho não liga a tela. Se a chave for removida, a tela some do menu; ao configurar outra, ela volta.
3. O atalho só é captado na janela principal: com o foco dentro das abas **Jira** ou **Gemini**, troque de aba antes de digitar. O Ctrl+Shift+I deixou de abrir o DevTools (ele continua no menu do Electron).

## Como usar
1. Escolha um PDF/CSV/TXT exportado do Jira ou cole o texto (aceita a linha `issueKey in (DDVENDAS-1, …)`). As chaves aparecem sem duplicatas, na ordem; desmarque as que não quer.
2. Escolha o modelo na lista (Haiku 5.5, Sonnet 5.5 — padrão —, Opus 5.5; a escolha fica lembrada) e se issues "Regressivo" devem ser ignoradas (padrão sim). Cada modelo tem seus próprios resumos no cache: trocar de modelo refaz as issues em vez de reaproveitar as do outro.
3. **Processar**: 5 issues em paralelo, com retry e barra de progresso. Um erro isolado não interrompe o lote. Se a Anthropic recusar a chave, o lote para com um único erro.
4. Edite os resumos que quiser (título curto, problema, solução, impacto) e use **Reprocessar** numa issue ou em todas.
5. Depois de cada lote a tela mostra o **uso medido** (chamadas, tokens de entrada e saída) e o **custo estimado** pela tabela de preços do modelo. Issues vindas do cache não custam.
6. **Exportar resumos para IA** gera o ZIP: `resumos_<sprint>.json`, `resumos_<sprint>.md` e `erros.txt` (só se houver erros).

## Formato
O JSON tem `metadados` (data, sprint, quantidade de issues e de erros, versão do prompt) e `issues`. Cada issue traz `key`, `rotina_principal`, `rotinas`, `titulo_curto` (≤ 90), `problema`, `solucao_entregue`, `impacto_negocio?`, `tipo`, `confianca`, `campos_usados`, `observacoes?`, `texto_limpo`, `versoes_ci`, `ultima_versao_por_branch`, `status`, `resolved`, `assignee`, `sprint`, `fixVersions` e `subtarefas`. A rotina é decidida pelo código (componente numérico do Jira; senão número no título; várias = `multiplas`; nenhuma = `sem_rotina`; divergência vale o título e fica em `observacoes`).

## Prompt
Fica em `config/prompt-resumo.v1.json` (empacotado no app). Para ajustar sem recompilar, crie `prompt-resumo.json` na pasta de dados do app (`%APPDATA%/<nome do app>/`) com o mesmo formato (`versao`, `sistema`, `instrucoes`); um arquivo válido tem prioridade e a `versao` entra na chave do cache (mudar a versão refaz os resumos).

## Cache
`resumos-cache.json` na pasta de dados do app, por (issue, `updated`, versão do prompt). Edições manuais ficam guardadas e valem até você pedir Reprocessar.

## Privacidade
Antes de qualquer envio ao modelo e no `texto_limpo` exportado, CNPJ, CPF, e-mail e telefone são trocados por `[CNPJ]`, `[CPF]`, `[e-mail]` e `[telefone]`. **Nomes de clientes em texto livre não são detectados**: o prompt manda omitir, mas revise antes de passar o ZIP adiante. Comentários da esteira de CI e respostas padrão do Zendesk são descartados (a esteira só alimenta `versoes_ci`). A chave e o texto das issues não vão para logs.

## Testes
`npx vitest run tests/resumosChaves.test.ts tests/resumosLimpeza.test.ts tests/resumosRotina.test.ts tests/resumosExportacao.test.ts tests/anthropicClient.test.ts tests/resumosJira.test.ts tests/resumosLote.test.ts tests/resumosArquivo.test.ts tests/resumosTela.test.ts tests/resumosAcesso.test.ts`

## Aceite com issues reais
O teste com DDVENDAS-64952, 64527 e 64625 exige a sua sessão do Jira (ou token) e a sua chave da Anthropic. Processe as três na tela, exporte o ZIP e confira o JSON: o resumo deve bater com o que está na issue e `texto_limpo` não pode ter comentário de build nem texto padrão do Zendesk.
