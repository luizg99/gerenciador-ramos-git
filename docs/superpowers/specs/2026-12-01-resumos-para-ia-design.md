# Exportar resumos para IA — desenho

Data: 2026-12-01 · Status: aguardando aprovação

## Intenção e porquê
O usuário carrega uma lista de issues DDVENDAS (PDF/CSV/TXT/texto colado). O app abre cada issue pelo Jira que já está integrado, limpa o ruído, gera um resumo real por issue com um LLM e exporta um ZIP estável e legível por máquina. Esse ZIP é entregue a **outra IA que monta slides de Sprint Review**; por isso o formato precisa ser previsível e o texto, curto e correto.

## Objetivos
- 55 chaves num PDF viram 55 itens na tela, sem duplicatas, sem "Regressivo" (configurável).
- Lote completo sem travar; erro isolado não derruba os demais.
- JSON exportado valida contra o formato combinado; nada de comentário de build/Zendesk em `texto_limpo`.
- Resumo editável na tela antes de exportar; cache por `(key, updated)`; botão Reprocessar.

## Não objetivos
- Não escreve nada no Jira (somente leitura).
- Não monta os slides.
- Não identifica nomes de clientes em texto livre com garantia (ver Riscos).

## Antiobjetivo
Resumo inventado. Sem informação suficiente: `confianca = "baixa"` e `solucao_entregue` diz "Sem detalhes no Jira".

## Restrições (herdadas do projeto)
- Acesso ao Jira só por `jira.request` (token ou sessão), caminhos só de leitura em `/rest/api/2/`.
- Segredos criptografados com `safeStorage`, no padrão de `jira-token.bin`; nunca em log nem na tela.
- Sem texto completo de issue, token ou chave em logs.
- IPC validado com zod, como o resto de `electron/main.ts`.

## Abordagens consideradas (escolhidas pelo usuário em 2026-12-01)
1. **Provedor de LLM**: (A) API da Anthropic com chave em Configurações ← escolhida; (B) Gemini do navegador, serial e frágil para JSON; (C) sem LLM no app. 
2. **Onde mora**: (a) nova tela "Resumos para IA" ← escolhida; (b) botão em Início/Relatório Jira.
3. **Onde roda o lote**: (a) processo principal do Electron ← escolhida (a chave nunca vai para a tela); (b) renderer.

## Desenho

### Acesso restrito (decisão do usuário, 2026-12-01)
A funcionalidade é escondida; não há interruptor visível em Configurações.
1. **Campo da chave da Anthropic**: some por padrão. Com o usuário na tela de Configurações, **Ctrl+Shift+A** revela o campo. Em outra tela o atalho não faz nada. **Depois de revelado, fica visível para sempre** (gravado nas configurações do app, `chaveAnthropicVisivel`).
2. **Tela "Resumos para IA"**: só aparece no menu quando as duas condições valem: **(a)** há chave configurada (guardada ou `ANTHROPIC_API_KEY`) e **(b)** o usuário digitou **uma vez** o atalho **Ctrl+Shift+I e depois A** (Ctrl e Shift segurados, `I` e em seguida `A`, em até ~1,5 s), em qualquer tela do app. **A liberação vale para sempre** (gravada nas configurações do app, `resumosLiberado`); não precisa digitar de novo a cada abertura.
3. Sem chave, o atalho (b) não faz nada, nem mostra aviso (não grava a liberação). Se a chave for removida depois, a tela some do menu; ao configurar uma chave de novo ela volta sozinha, sem repetir o atalho.
4. **Ctrl+Shift+I** abre o DevTools por padrão no Electron. O app intercepta no processo principal (`before-input-event`) e não deixa abrir o DevTools por esse atalho (ele continua acessível pelo menu do Electron). O mesmo mecanismo entrega o atalho ao renderer.
5. Isso é discrição, não segurança: quem tiver o app e souber o atalho vê a tela. A chave continua criptografada e fora da interface.

### Camadas
- `src/models/` (puro, testável, sem Electron): extração de chaves, limpeza de texto, extração de versões do CI, classificação de rotina, redação de dados pessoais, esquema do resumo (zod), montagem do JSON/Markdown.
- `electron/services/resumos.ts`: orquestra o lote (fila com 5 em paralelo, retry com backoff exponencial, progresso), cache, ZIP.
- `electron/services/anthropicClient.ts`: chamada à API (`/v1/messages`) com `fetch` do Electron; saída estruturada por tool-use com o esquema do resumo.
- `electron/services/anthropicKey.ts`: guarda a chave criptografada (`anthropic-key.bin`), no molde de `jiraToken.ts`; também aceita `ANTHROPIC_API_KEY` do ambiente.
- Tela `src/views/Resumos.tsx` + opção em Configurações (chave, modelo, "ignorar Regressivo").

### Fluxo
1. **Entrada**: arquivo (PDF/CSV/TXT) ou texto colado → `extrairChaves` com `DDVENDAS-\d+`, sem duplicar, ordem preservada; também lê `issueKey in (…)`. PDF lido no processo principal por biblioteca de PDF (decisão da implementação). A tela mostra a lista para confirmar/remover chave a chave.
2. **Coleta** (por issue): `/rest/api/2/issue/{key}?expand=renderedFields,names` com os campos pedidos + comentários; IDs dos campos personalizados descobertos uma vez por execução via `/rest/api/2/field` (por nome: "Assunto Original", "Descrição Original", "Tipo do Defeito", "Tipo de Requisito", "Produto", "Módulo"; ausente = ignora). Falha de uma issue (404, 403, timeout) vira entrada em `erros` e o lote continua.
3. **Limpeza** (função pura): descarta comentários de "engenharia vd" e "Esteira de Integração Contínua" depois de extrair repositório/versão/branch para `versoes_ci`; descarta resposta padrão Zendesk ("Prezado cliente, Estimamos que o prazo…"), saudações e assinaturas; anexos viram só lista de nomes; markup Jira ({color}, {*}, `!img!`, tabelas wiki) vira texto simples. Mantém problema, esperado, ajuste técnico, ambiente, causa raiz e comentários de dev/QA/PO.
4. **Redação**: antes de qualquer envio ao LLM e também no `texto_limpo` exportado, remover CNPJ, CPF, e-mail e telefone por regex.
5. **Resumo**: prompt versionado em arquivo (`config/prompt-resumo.v1.json`, empacotado; um arquivo com o mesmo nome na pasta de dados do app, se existir, tem prioridade). Saída validada com zod; resposta inválida conta como tentativa e entra no retry.
6. **Rotina**: componente numérico do Jira; senão número do título (`#Rotina 316`, `R4116`, `[504]`); várias → `rotina_principal = "multiplas"`; nenhuma → `"sem_rotina"`. Se componente e título divergirem, vale o título e o campo `observacoes` registra a divergência. Essa regra roda em código (testável) e o LLM só confirma `rotinas`/`titulo_curto`.
7. **Cache**: `userData/resumos-cache.json`, chave `(key, updated, versão do prompt)`; guarda o resumo, `texto_limpo` e edições do usuário. "Reprocessar" ignora o cache de uma issue ou do lote. Edição manual vence o reprocesso automático só se o usuário não pedir Reprocessar.
8. **Exportação**: ZIP com `resumos_<sprint>.json` (metadados no topo: data, sprint, quantidade de issues, de erros, versão do prompt), `resumos_<sprint>.md` (agrupado por `rotina_principal`, ordem das chaves, `texto_limpo` recolhido em `<details>`) e `erros.txt` se houver. Sprint do nome do arquivo: a mais frequente entre as issues; várias empatadas → a mais recente; nenhuma → `sem_sprint`.

### Esquema do resumo
Exatamente o do pedido (`key`, `rotina_principal`, `rotinas`, `titulo_curto` ≤ 90, `problema`, `solucao_entregue`, `impacto_negocio?`, `tipo`, `confianca`, `campos_usados`) mais `observacoes?`, `texto_limpo`, `versoes_ci`, `ultima_versao_por_branch`, `status`, `resolved`, `assignee`, `sprint`, `fixVersions`, `subtarefas`.

### Tela
Cabeçalho (modelo), área de entrada (arquivo/colar), lista de chaves com caixa de seleção, "Processar", barra de progresso (n/total, erros), tabela de resultados com edição inline do resumo e "Reprocessar" por linha, botão "Exportar resumos para IA".

### Testes
Unitários: extração de chaves (PDF texto, `issueKey in (…)`, duplicadas, "Regressivo"), limpeza (Zendesk, CI, wiki markup), versões do CI, classificação de rotina (componente, título, múltiplas, divergência), redação de dados pessoais, validação do esquema, montagem do JSON/MD. Lote: com cliente de LLM e Jira simulados — erro isolado, retry, cache. **Aceite com DDVENDAS-64952/64527/64625 exige a sessão do Jira e a chave da Anthropic do usuário**; não dá para rodar daqui. Entregarei um comando/botão para rodar essas três e mostrar o JSON, e os testes automatizados usam amostras sintéticas.

## Escolhas minhas (marque o que discordar)
- Modelo padrão `claude-sonnet-5-5`, configurável em Configurações.
- `ANTHROPIC_API_KEY` do ambiente tem prioridade sobre a guardada.
- `texto_limpo` do export também sai com dados pessoais redigidos.
- Prompt em `config/prompt-resumo.v1.json`, com override na pasta de dados do app.
- Cache e edições guardados localmente em `userData`, sem texto bruto de issue em log.
- Não há ZIP/PDF no projeto: adiciono uma biblioteca de cada, escolhidas na implementação pelo encaixe com o empacotamento do Electron.
- **Minhas escolhas sobre o acesso restrito (corrija se for diferente):** (1) a liberação da tela é permanente (decisão do usuário: "vale para sempre"); (2) o campo da chave, uma vez revelado, não some mais (decisão do usuário); (3) "Ctrl+Shift+I + A" é sequencial (I e depois A), não as duas teclas ao mesmo tempo; (4) o Ctrl+Shift+I deixa de abrir o DevTools; (5) não há atalho para desfazer a liberação: só apagando as configurações do app.

## Riscos
- Nomes de clientes em texto livre não são detectáveis com garantia por regex; o prompt manda omitir, mas o usuário deve revisar antes de enviar o ZIP para outra IA.
- PDF do Jira exportado pode ter texto quebrado em linhas; a regex deve ser tolerante a isso.
- O formato exato dos comentários da esteira de CI varia; a extração será conservadora (o que não casar fica fora de `versoes_ci`, sem inventar).
