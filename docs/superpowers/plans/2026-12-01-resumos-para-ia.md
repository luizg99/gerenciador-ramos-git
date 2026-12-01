# Resumos para IA — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tela escondida "Resumos para IA" que lê chaves DDVENDAS, busca cada issue no Jira, limpa, resume com a API da Anthropic e exporta um ZIP (JSON + MD + erros).

**Architecture:** Lógica pura em `src/models/resumos/*` (testável sem Electron). O lote (Jira → limpeza → LLM → cache → ZIP) roda no processo principal em `electron/services/resumos*.ts`; a tela só recebe progresso e resultados por IPC. A chave da Anthropic é guardada com `safeStorage` (molde de `jiraToken.ts`) e nunca chega à tela.

**Tech Stack:** TypeScript, Electron 41 (esbuild empacota tudo em `dist-electron/main.cjs`, só `electron` e `electron-updater` externos), React 19, zod, vitest. Novas dependências: `fflate` (ZIP) e `unpdf` (texto de PDF); se `unpdf` não rodar no Node do Electron, usar `pdfjs-dist` (build legacy).

**Spec:** `docs/superpowers/specs/2026-12-01-resumos-para-ia-design.md`

## Global Constraints

- Jira somente leitura, só por `jira.request` (`JiraBrowser.request(path, 'GET')`), caminhos sob `/rest/api/2/` (já permitidos por `isAllowedJiraPath`).
- Chave Anthropic: arquivo `anthropic-key.bin` em `userData`, criptografado com `safeStorage`; `ANTHROPIC_API_KEY` do ambiente tem prioridade. Nunca em log, nunca no renderer.
- Modelo padrão `claude-sonnet-5-5`, configurável.
- Concorrência 5, retry com backoff exponencial (máx. 3 tentativas), cache por `(key, updated, versão do prompt)` em `userData/resumos-cache.json`.
- Ignorar issues cujo summary comece com "Regressivo" (configurável, padrão ligado).
- Português do Brasil; nenhum texto completo de issue, token ou chave em log.
- Acesso: campo da chave só aparece em Configurações após **Ctrl+Shift+A**; tela só no menu se há chave **e** o usuário digitou **Ctrl+Shift+I e depois A** (até 1,5 s entre as duas); a liberação da tela e a visibilidade do campo da chave são **permanentes** (gravadas em `settings.json` como `resumosLiberado` e `chaveAnthropicVisivel`; uma vez ativadas nunca voltam a ser escondidas); Ctrl+Shift+I não abre o DevTools.
- Esquema do resumo exatamente: `key, rotina_principal, rotinas[], titulo_curto(≤90), problema, solucao_entregue, impacto_negocio?, tipo, confianca("alta"|"media"|"baixa"), campos_usados[]`, mais `observacoes?`.
- Commits em português, no estilo `feat:`/`fix:`/`chore:`, terminando com a linha `Co-Authored-By` indicada pelo ambiente. Não publicar versão (tag) sem o usuário pedir.

## Review Focus

- PDF com a mesma chave em várias linhas, quebrada em duas linhas (`DDVENDAS-\n123`) ou com a chave só dentro de `issueKey in (…)`: deve listar cada uma uma vez, na ordem.
- Issue sem componente, sem sprint, sem descrição ou sem comentários: não pode quebrar; resumo sai com `confianca: "baixa"`.
- Resposta do LLM com JSON inválido, texto fora do esquema ou `titulo_curto` acima de 90 caracteres: conta como falha de tentativa e vai para retry; depois vira erro da issue, não do lote.
- Chave da Anthropic ausente/recusada (401) no meio do lote: o lote para com mensagem clara, sem repetir 55 vezes nem vazar a chave.
- CNPJ, CPF, e-mail e telefone no texto: nunca aparecem no que vai ao LLM nem no `texto_limpo` exportado.

---

### Task 1: Extração de chaves

**Files:**
- Create: `src/models/resumos/chaves.ts`
- Test: `tests/resumosChaves.test.ts`

**Interfaces:**
- Produces: `extrairChaves(texto: string): string[]` (únicas, ordem de aparição, maiúsculas, regex `DDVENDAS-\d+`, tolerante a quebra de linha entre `DDVENDAS-` e o número e a espaços); `parecePular(summary: string, ignorarRegressivo: boolean): boolean` (verdadeiro se `ignorarRegressivo` e o summary começa com "Regressivo", sem diferenciar maiúsculas, após espaços).

- [ ] **Step 1: Teste que falha** — casos: duplicadas removidas e ordem mantida; `issueKey in (DDVENDAS-1, DDVENDAS-2)` e a lista repetida no corpo não duplicam; `DDVENDAS-\n6452` + `7` não é inventado (só junta quando a quebra está logo após o hífen, ex. `DDVENDAS-\n64527` → `DDVENDAS-64527`); outro projeto (`ABC-12`) é ignorado; `parecePular('Regressivo - Sprint 10', true)` verdadeiro, com `false` falso.
- [ ] **Step 2: Rodar `npx vitest run tests/resumosChaves.test.ts`** — esperado: falha (módulo inexistente).
- [ ] **Step 3: Implementar** as duas funções em `src/models/resumos/chaves.ts` (normalizar `-\s*\n\s*` para `-` antes da regex).
- [ ] **Step 4: Rodar o teste** — esperado: passa.
- [ ] **Step 5: Commit** `feat: extração de chaves DDVENDAS para resumos`.

### Task 2: Limpeza de texto, redação e versões do CI

**Files:**
- Create: `src/models/resumos/limpeza.ts`
- Test: `tests/resumosLimpeza.test.ts`

**Interfaces:**
- Produces:
  - `type VersaoCi = { repositorio: string; versao: string; branch: string }`
  - `type Comentario = { autor: string; texto: string; data?: string }`
  - `limparComentarios(comentarios: Comentario[]): { relevantes: Comentario[]; versoesCi: VersaoCi[] }` — descarta autor "engenharia vd" (sem diferenciar maiúsculas) e textos que começam com "Esteira de Integração Contínua" (extraindo repositório/versão/branch deles antes), respostas "Prezado cliente, Estimamos que o prazo…", saudações e assinaturas.
  - `ultimaVersaoPorBranch(versoes: VersaoCi[]): Record<string, string>` (a maior versão por branch; comparar numericamente por segmentos `1.2.10 > 1.2.9`; versão não parseável perde para parseável).
  - `wikiParaTexto(markup: string): string` — remove `{color:…}`/`{color}`, `{*}`, `*negrito*`, `!imagem.png!` (vira nada; nomes de anexos vêm de outra lista), tabelas wiki `||h||`/`|c|` viram linhas com ` | `, `{code}`/`{noformat}` mantêm o conteúdo.
  - `redigirDadosPessoais(texto: string): string` — substitui CNPJ (com ou sem máscara), CPF, e-mail e telefone BR por `[CNPJ]`, `[CPF]`, `[e-mail]`, `[telefone]`.
- Nota: o formato real da esteira não está nos fixtures; usar um fixture sintético plausível (`Repositório: X / Versão: 1.2.3 / Branch: Y`) e fazer o parser **conservador**: o que não casar não entra em `versoesCi`.

- [ ] **Step 1: Testes que falham** — um por função, com amostras sintéticas: comentário da esteira vira entrada em `versoesCi` e some de `relevantes`; "Prezado cliente, Estimamos que o prazo de entrega…" some; comentário de dev permanece; `ultimaVersaoPorBranch` com `1.2.10` vs `1.2.9`; `wikiParaTexto('{color:red}erro{color} !print.png! ||a||b||')` sem chaves nem `!`; `redigirDadosPessoais` para `12.345.678/0001-90`, `123.456.789-09`, `a@b.com`, `(11) 91234-5678` e para os mesmos sem máscara; texto sem dados pessoais volta idêntico.
- [ ] **Step 2: Rodar** `npx vitest run tests/resumosLimpeza.test.ts` — falha.
- [ ] **Step 3: Implementar** as quatro funções em `src/models/resumos/limpeza.ts`.
- [ ] **Step 4: Rodar** — passa.
- [ ] **Step 5: Commit** `feat: limpeza, redação de dados pessoais e versões do CI para resumos`.

### Task 3: Classificação de rotina

**Files:**
- Create: `src/models/resumos/rotina.ts`
- Test: `tests/resumosRotina.test.ts`

**Interfaces:**
- Produces: `classificarRotina(input: { componentes: string[]; titulo: string }): { rotina_principal: string; rotinas: string[]; observacoes?: string }`.
  - Componentes numéricos = os que são só dígitos (após `trim`); do título extrair `#Rotina 316`, `Rotina 316`, `R4116`, `[504]` (números de 2 a 5 dígitos).
  - Rotinas = união ordenada (componentes primeiro). Uma só → essa; mais de uma → `"multiplas"`; nenhuma → `"sem_rotina"`.
  - Se componentes e título divergem (ambos presentes e conjuntos diferentes): vale o do título e `observacoes` registra "Componente Jira (X) diverge do título (Y)". Ex.: componente `316`, título `[504] …` → `rotina_principal: "504"`, `rotinas: ["504"]` (o do título), com observação.

- [ ] **Step 1: Testes que falham**: componente só (`['316']`, título sem número → `"316"`); título só (`R4116`); `[504]`; vários números → `"multiplas"` com `rotinas` completo; nenhum → `"sem_rotina"`; divergência → título vence + `observacoes` contém os dois números; título "2020" (ano) isolado **não** é rotina (só casar com os padrões `Rotina N`, `RN`, `[N]`, `#N`).
- [ ] **Step 2: Rodar** — falha. **Step 3: Implementar.** **Step 4: Rodar** — passa.
- [ ] **Step 5: Commit** `feat: classificação de rotina dos resumos`.

### Task 4: Esquema do resumo, exportação JSON/MD e nome da sprint

**Files:**
- Create: `src/models/resumos/exportacao.ts`
- Test: `tests/resumosExportacao.test.ts`

**Interfaces:**
- Consumes: `VersaoCi` (Task 2).
- Produces:
  - `resumoSchema` (zod) e `type ResumoLlm` — exatamente os campos do esquema em Global Constraints (`titulo_curto` máx. 90).
  - `type ResumoIssue = ResumoLlm & { texto_limpo: string; versoes_ci: VersaoCi[]; ultima_versao_por_branch: Record<string, string>; status: string; resolved: string | null; assignee: string | null; sprint: string | null; fixVersions: string[]; subtarefas: { key: string; summary: string; tipo: string; status: string }[] }`
  - `nomeSprint(sprints: (string | null)[]): string` — a mais frequente; empate → a última da lista (mais recente); nenhuma → `"sem_sprint"`; sanitiza para nome de arquivo (`[^\w.-]` → `_`).
  - `montarJson(resumos: ResumoIssue[], meta: { data: string; sprint: string; erros: number; versaoPrompt: string }): { metadados: { data_exportacao: string; sprint: string; quantidade_issues: number; quantidade_erros: number; versao_prompt: string }; issues: ResumoIssue[] }` (issues na ordem recebida).
  - `montarMarkdown(resumos: ResumoIssue[]): string` — uma seção por issue, **agrupada por `rotina_principal`** (grupos na ordem da primeira aparição; dentro, ordem das chaves), resumo em destaque e `texto_limpo` dentro de `<details>`.
  - `montarErros(erros: { key: string; mensagem: string }[]): string` (uma linha `KEY: mensagem` por erro).

- [ ] **Step 1: Testes que falham**: `resumoSchema` recusa `confianca: "x"` e `titulo_curto` de 91 caracteres; `nomeSprint(['Sprint 10','Sprint 11','Sprint 11'])` → `Sprint_11`; empate devolve a última; `[]` → `sem_sprint`; `montarJson` mantém ordem e preenche metadados; `montarMarkdown` agrupa por rotina e contém `<details>`.
- [ ] **Step 2: Rodar** — falha. **Step 3: Implementar.** **Step 4: Rodar** — passa.
- [ ] **Step 5: Commit** `feat: esquema do resumo e exportação JSON/Markdown`.

### Task 5: Chave da Anthropic e cliente da API

**Files:**
- Create: `electron/services/anthropicKey.ts`, `electron/services/anthropicClient.ts`, `config/prompt-resumo.v1.json`
- Test: `tests/anthropicClient.test.ts`

**Interfaces:**
- Consumes: `resumoSchema`/`ResumoLlm` (Task 4).
- Produces:
  - `anthropicKey.ts`: `getAnthropicKey(): Promise<string | null>` (env `ANTHROPIC_API_KEY` primeiro, depois arquivo), `saveAnthropicKey(key: string): Promise<void>`, `clearAnthropicKey(): Promise<void>`, `anthropicKeyStatus(): Promise<'none' | 'ok'>` — mesmo molde de `jiraToken.ts` (cache, `safeStorage`, `anthropic-key.bin`).
  - `config/prompt-resumo.v1.json`: `{ "versao": "v1", "sistema": string, "instrucoes": string }` com as regras do pedido (PT-BR, linguagem de Sprint Review, não inventar, confiança baixa + "Sem detalhes no Jira", remover dados de clientes, `titulo_curto` ≤ 90 sem prefixo de rotina). Importado como módulo JSON (esbuild empacota). Se existir `userData/prompt-resumo.json` válido (mesmo formato), ele tem prioridade.
  - `anthropicClient.ts`: `carregarPrompt(): Promise<{ versao: string; sistema: string; instrucoes: string }>`; `resumirIssue(entrada: { chave: string; textoLimpo: string; campos: Record<string, string>; rotina: { rotina_principal: string; rotinas: string[]; observacoes?: string } }, opcoes: { apiKey: string; modelo: string; fetchFn?: typeof fetch }): Promise<ResumoLlm>` — POST `https://api.anthropic.com/v1/messages` com `x-api-key`, `anthropic-version: 2023-06-01`, uma *tool* `registrar_resumo` cujo `input_schema` espelha o esquema, `tool_choice` forçado; valida a saída com `resumoSchema`; força `rotina_principal`/`rotinas`/`observacoes` vindos de `entrada.rotina` (o LLM não decide rotina). Erros: 401/403 → `ChaveRecusadaError`; 429/5xx/timeout (45 s) e saída inválida → `FalhaTemporariaError` (marcado para retry). A mensagem de erro nunca contém a chave.
- **Antes de escrever o corpo, ler a documentação atual da Messages API (tool use) com a skill `claude-api`** e conferir nome de modelo e cabeçalhos.

- [ ] **Step 1: Testes que falham** (com `fetchFn` simulado): resposta válida em `tool_use` vira `ResumoLlm`; rotina vem de `entrada.rotina` mesmo que a resposta traga outra; 401 → `ChaveRecusadaError`; 500 → `FalhaTemporariaError`; JSON fora do esquema → `FalhaTemporariaError`; o corpo enviado **não** contém a chave de API nem texto com CNPJ (a entrada já vem redigida; o teste confere que `textoLimpo` é repassado tal como veio) e usa o modelo informado.
- [ ] **Step 2: Rodar** — falha. **Step 3: Implementar** os três arquivos. **Step 4: Rodar** — passa.
- [ ] **Step 5: Commit** `feat: chave da Anthropic criptografada e cliente da API de resumos`.

### Task 6: Coleta no Jira

**Files:**
- Create: `electron/services/resumosJira.ts`
- Test: `tests/resumosJira.test.ts`

**Interfaces:**
- Consumes: `Comentario` (Task 2).
- Produces:
  - `type IssueBruta = { key: string; summary: string; issuetype: string; status: string; resolution: string | null; resolved: string | null; created: string; updated: string; componentes: string[]; labels: string[]; fixVersions: string[]; sprint: string | null; assignee: string | null; subtarefas: { key: string; summary: string; tipo: string; status: string }[]; links: { tipo: string; key: string }[]; descricao: string; comentarios: Comentario[]; anexos: string[]; personalizados: Record<string, string> }`
  - `type JiraGet = (path: string) => Promise<unknown>`
  - `descobrirCampos(get: JiraGet): Promise<Record<string, string>>` — GET `/rest/api/2/field`, devolve nome → id para "Assunto Original", "Descrição Original", "Tipo do Defeito", "Tipo de Requisito", "Produto", "Módulo", "Sprint" (sem diferenciar maiúsculas; ausente = fica de fora).
  - `buscarIssue(get: JiraGet, key: string, campos: Record<string, string>): Promise<IssueBruta>` — GET `/rest/api/2/issue/{key}?fields=<lista>` (comentários vêm em `fields.comment`; sprint do campo "Sprint", que no Jira Server vem como texto `…name=Sprint 10,…` ou lista; extrair o nome do mais recente); o que faltar vira vazio/`null`, nunca exceção.
- Erros: 404/403/timeout propagam como `Error` com mensagem curta (sem corpo da resposta).

- [ ] **Step 1: Testes que falham** com `JiraGet` simulado: `descobrirCampos` mapeia por nome; `buscarIssue` extrai componentes, sub-tarefas, comentários e nome da sprint de `com.atlassian.greenhopper…[name=Sprint 10,state=ACTIVE]`; issue sem descrição/componentes/comentários não quebra; campo personalizado ausente não aparece em `personalizados`.
- [ ] **Step 2: Rodar** — falha. **Step 3: Implementar.** **Step 4: Rodar** — passa.
- [ ] **Step 5: Commit** `feat: coleta de issues do Jira para resumos`.

### Task 7: Orquestrador do lote, cache e ZIP

**Files:**
- Modify: `package.json`, `package-lock.json` (adicionar `fflate`, `unpdf` via `npm install fflate unpdf`)
- Create: `electron/services/resumos.ts`, `electron/services/resumosCache.ts`
- Test: `tests/resumosLote.test.ts`

**Interfaces:**
- Consumes: Tasks 1–6.
- Produces:
  - `resumosCache.ts`: `class ResumosCache { constructor(arquivo: string); get(key: string, updated: string, versaoPrompt: string): Promise<ResumoIssue | undefined>; set(key: string, updated: string, versaoPrompt: string, resumo: ResumoIssue): Promise<void>; editar(key: string, resumo: ResumoIssue): Promise<void> }` (JSON em disco; falha de leitura = cache vazio).
  - `resumos.ts`:
    - `type Progresso = { total: number; feitas: number; erros: number; atual: string[] }`
    - `type ResultadoLote = { resumos: ResumoIssue[]; erros: { key: string; mensagem: string }[]; ignoradas: string[] }`
    - `processarLote(chaves: string[], deps: { get: JiraGet; resumir: typeof resumirIssue-compatível; cache: ResumosCache; apiKey: string; modelo: string; ignorarRegressivo: boolean; reprocessar: boolean; versaoPrompt: string; onProgresso: (p: Progresso) => void; esperar?: (ms: number) => Promise<void> }): Promise<ResultadoLote>` — 5 em paralelo; para cada chave: `buscarIssue` → ignora "Regressivo" → `limparComentarios` + `wikiParaTexto` + `redigirDadosPessoais` → `classificarRotina` → cache (se `!reprocessar` e hit) senão `resumir` com retry/backoff 1 s, 2 s, 4 s (só `FalhaTemporariaError`; `esperar` injetável nos testes). `ChaveRecusadaError` **aborta o lote** (as demais ficam como não processadas, com um único erro "Chave da Anthropic recusada"). Erro de uma issue vai para `erros` e o lote segue. Edições manuais (`editar`) sobrevivem a lote sem `reprocessar`.
    - `gerarZip(resultado: ResultadoLote, meta: { data: string; versaoPrompt: string }): Uint8Array` — `fflate.zipSync` com `resumos_<sprint>.json`, `resumos_<sprint>.md` e `erros.txt` (só se há erros).
- **Passos de dependência:** rodar `npm install fflate unpdf`; confirmar que `npx tsc --noEmit` continua limpo.

- [ ] **Step 1: Testes que falham** com Jira/LLM simulados: 7 chaves com 1 que lança → 6 resumos + 1 erro, lote termina; concorrência máxima observada ≤ 5; falha temporária 2× e depois sucesso → resultado ok (usa `esperar` simulado); 3 falhas → erro da issue; `ChaveRecusadaError` interrompe e não chama `resumir` para as seguintes; cache hit não chama `resumir`, `reprocessar: true` chama; "Regressivo" vai para `ignoradas`; o texto enviado a `resumir` não contém CNPJ/CPF/e-mail/telefone nem comentário da esteira; `gerarZip` contém os 2 arquivos (3 com erros) e o JSON descompactado valida no `montarJson`.
- [ ] **Step 2: Rodar** `npx vitest run tests/resumosLote.test.ts` — falha. **Step 3: Implementar.** **Step 4: Rodar** — passa.
- [ ] **Step 5: Commit** `feat: processamento em lote, cache e ZIP dos resumos`.

### Task 8: Entrada por arquivo (PDF/CSV/TXT) e IPC

**Files:**
- Create: `electron/services/resumosArquivo.ts`
- Modify: `electron/main.ts` (handlers), `electron/preload.ts`, `src/models/domain.ts` (interface `Api`), `src/models/jira.ts` só se faltar permissão de caminho (não deve)
- Test: `tests/resumosArquivo.test.ts`

**Interfaces:**
- Consumes: `extrairChaves` (Task 1), `processarLote`, `gerarZip`, `ResumosCache`, `getAnthropicKey` etc.
- Produces:
  - `lerArquivoParaTexto(caminho: string): Promise<string>` — `.pdf` via `unpdf` (`extractText`), `.csv`/`.txt` como UTF-8; extensão ou tamanho (> 20 MB) inválidos → `Error` com mensagem em português.
  - IPC (todos validados com zod, mesmo estilo de `handle(...)` em `electron/main.ts`): `resumos:escolherArquivo` → `{ chaves: string[] }` (abre `dialog.showOpenDialog`, lê, extrai); `resumos:extrairTexto(texto: string ≤ 2 MB)` → `{ chaves: string[] }`; `resumos:processar({ chaves: string[] (1–300, regex DDVENDAS-\d+), ignorarRegressivo: boolean, reprocessar: boolean, modelo: string })` → `ResultadoLote` e envia `resumos:progresso` ao renderer; `resumos:editar({ key, resumo })`; `resumos:exportar(resultado)` → abre `dialog.showSaveDialog` e grava o ZIP; `resumos:chaveStatus()` → `'none' | 'ok'`; `resumos:salvarChave(string)`, `resumos:limparChave()`.
  - O renderer **não** recebe a chave em nenhum retorno.
  - `Api` em `domain.ts` e `preload.ts` ganham os métodos equivalentes (`resumosEscolherArquivo`, `resumosExtrairTexto`, `resumosProcessar`, `resumosEditar`, `resumosExportar`, `resumosChaveStatus`, `resumosSalvarChave`, `resumosLimparChave`, e `onResumosProgresso(cb): () => void`).
- Usa `jira.request` já existente como `get`.

- [ ] **Step 1: Teste que falha** para `lerArquivoParaTexto`: `.txt` e `.csv` temporários devolvem o conteúdo; extensão `.docx` lança erro em português; PDF mínimo gerado no teste (texto "DDVENDAS-123") é lido por `unpdf` e `extrairChaves` acha a chave (se gerar PDF no teste for custoso, incluir um PDF minúsculo em `tests/fixtures/chaves.pdf`).
- [ ] **Step 2: Rodar** — falha. **Step 3: Implementar** o serviço e ligar IPC/preload/Api (tipos conferidos por `npx tsc --noEmit`). **Step 4: Rodar** teste + `npx tsc --noEmit` — passam.
- [ ] **Step 5: Commit** `feat: leitura de PDF/CSV/TXT e IPC dos resumos`.

### Task 9: Acesso restrito (atalhos e visibilidade)

**Files:**
- Modify: `electron/main.ts` (`before-input-event` e o `z.object` de `app:updateSettings`), `electron/preload.ts`, `src/models/domain.ts` (tipo `Settings`), `electron/controllers/applicationController.ts` (persistir `resumosLiberado` e `chaveAnthropicVisivel`), `src/controllers/appController.ts`, `src/views/App.tsx`
- Create: `src/models/resumos/acesso.ts`
- Test: `tests/resumosAcesso.test.ts`

**Interfaces:**
- Produces:
  - `acesso.ts`: `class SequenciaSecreta { constructor(agora?: () => number, janelaMs?: number /* 1500 */); tecla(input: { control: boolean; shift: boolean; key: string }): boolean }` — devolve `true` quando recebe `i` e depois `a` (com Ctrl+Shift em ambas), a segunda em até a janela; qualquer outra tecla com Ctrl+Shift reinicia; sem Ctrl+Shift nunca avança.
  - Main: no `window.webContents.on('before-input-event', …)`, para `keyDown` com Ctrl+Shift: `I` → `event.preventDefault()` (impede DevTools) e alimenta a sequência; `A` completando a sequência → `resumos:liberar` enviado ao renderer; `A` isolado com Ctrl+Shift → enviar `app:revelarChaveAnthropic`; `resumos:liberar` e `app:revelarChaveAnthropic` não dependem do foco do DOM.
  - Configurações persistidas (mesmo caminho de `useJira`: tipo `Settings` em `domain.ts`, `z.object` de `app:updateSettings` em `electron/main.ts` e `updateSettings` em `electron/controllers/applicationController.ts`): `resumosLiberado?: boolean` e `chaveAnthropicVisivel?: boolean`. `AppController`: `get mostrarResumos() { return (settings.resumosLiberado ?? false) && this.state.chaveAnthropicConfigurada }`; `get mostrarCampoChave() { return settings.chaveAnthropicVisivel ?? false }`; `Tab` ganha `'resumos'`; ao receber `app:revelarChaveAnthropic` só grava `chaveAnthropicVisivel: true` se `tab === 'settings'`; ao receber `resumos:liberar` só grava `resumosLiberado: true` se `chaveAnthropicConfigurada` (sem chave não grava nada); se `mostrarResumos` virar falso estando na aba `resumos` (chave removida), voltar para `home`.
  - `App.tsx`: item do menu `{ tab: 'resumos', icon: '▥', label: 'Resumos para IA' }` só quando `c.mostrarResumos`; em `Settings`, o campo da chave (senha, mesmo molde de `JiraTokenSetting`: salvar, remover, status) só quando `c.mostrarCampoChave`.
- Conferir que `Ctrl+Shift+A` com foco dentro de um `<input>` ainda é capturado (a captura é no processo principal, não depende do foco do DOM).

- [ ] **Step 1: Testes que falham** de `SequenciaSecreta` (relógio injetado): `i` depois `a` em 1,0 s → `true`; em 2,0 s → `false`; `a` sem `i` → `false`; sem Ctrl ou sem Shift nunca avança; `i`,`x`,`a` reinicia → `false`; sequência repetida funciona de novo. E testes do controller (padrão de `tests/appController.test.ts`): liberar sem chave **não grava** `resumosLiberado`; com chave, liberar grava e `mostrarResumos` fica verdadeiro; reiniciar o controller com as configurações salvas mantém `mostrarResumos` e `mostrarCampoChave`; revelar o campo fora de Configurações não grava; depois de gravado, sair de Configurações **não** esconde o campo; remover a chave com a tela aberta volta para `home` e, ao configurar de novo, a tela reaparece sem repetir o atalho.
- [ ] **Step 2: Rodar** — falha. **Step 3: Implementar.** **Step 4: Rodar** testes + `npx tsc --noEmit` — passam.
- [ ] **Step 5: Commit** `feat: acesso restrito aos resumos para IA por atalhos`.

### Task 10: Tela "Resumos para IA"

**Files:**
- Create: `src/views/Resumos.tsx`
- Modify: `src/views/App.tsx` (renderizar a aba), `src/views/styles.css`, `src/controllers/appController.ts` (estado/ações da tela)
- Test: `tests/resumosTela.test.ts` (lógica pura da tela, sem DOM)

**Interfaces:**
- Consumes: `Api.resumos*` (Task 8), `ResumoIssue` (Task 4).
- Produces: componente `Resumos({ c, vm })` com: modelo (campo de texto, padrão `claude-sonnet-5-5`), caixa "Ignorar Regressivo" (padrão ligada), botão "Escolher arquivo (PDF/CSV/TXT)", área de colar texto, lista de chaves com caixa de seleção para confirmar/remover cada uma, "Processar" (desabilitado sem chaves), barra de progresso (`feitas/total`, erros), tabela de resultados com edição do resumo (campos `titulo_curto`, `problema`, `solucao_entregue`, `impacto_negocio`) e "Reprocessar" por linha e para todas, "Exportar resumos para IA" (desabilitado sem resultados), lista de erros por issue. Funções puras em `src/models/resumos/tela.ts` se precisar de lógica (ex.: `mesclarEdicao(resumo, patch)`, `percentual(p: Progresso): number`) — testadas.
- Texto da tela em português do Brasil; acessibilidade igual às demais telas (rótulos, `aria-live` no progresso).

- [ ] **Step 1: Teste que falha** das funções puras (`percentual({total:0,…})` = 0 sem dividir por zero; `mesclarEdicao` não permite `titulo_curto` > 90 nem `confianca` inválida).
- [ ] **Step 2: Rodar** — falha. **Step 3: Implementar** as funções e o componente. **Step 4: Rodar** teste + `npx tsc --noEmit` + `npx vite build` — passam.
- [ ] **Step 5: Commit** `feat: tela Resumos para IA`.

### Task 11: Aceite e documentação

**Files:**
- Create: `docs/resumos-para-ia.md`
- Modify: `docs/superpowers/specs/2026-12-01-resumos-para-ia-design.md` (status: implementado)

**Interfaces:** nenhuma nova.

- [ ] **Step 1: Escrever `docs/resumos-para-ia.md`:** como liberar (Ctrl+Shift+A em Configurações, Ctrl+Shift+I depois A), como configurar a chave (Configurações ou `ANTHROPIC_API_KEY`), modelo, onde editar o prompt (`config/prompt-resumo.v1.json` e override em `userData/prompt-resumo.json`), formato do ZIP, como rodar os testes (`npx vitest run tests/resumos*.test.ts tests/anthropicClient.test.ts`), limitação de nomes de clientes.
- [ ] **Step 2: Rodar toda a suíte** `npx vitest run` — esperado: tudo passa, exceto o teste de interface real `desktop.integration.test.ts`, que já falhava antes desta funcionalidade.
- [ ] **Step 3: Aceite com o usuário:** pedir que ele processe DDVENDAS-64952, 64527 e 64625 na tela (precisa da sessão do Jira e da chave dele), cole o JSON gerado e explicaremos por que cada resumo faz sentido. **Não afirmar aceite sem esse resultado.**
- [ ] **Step 4: Commit** `docs: resumos para IA` (sem publicar versão até o usuário pedir).
