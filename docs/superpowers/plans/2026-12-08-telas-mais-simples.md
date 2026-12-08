# Telas mais simples — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada tela mostra só o necessário: rótulos claros, no máximo uma linha de ajuda, um botão principal e nenhum enfeite com cara de IA.

**Architecture:** Mudanças de texto, marcação JSX e CSS dentro das views existentes (`src/views/*.tsx`, `styles.css`). Nenhuma regra de negócio, controller ou IPC muda. Cada tela ganha um teste e2e em `tests/e2e/simplerScreens.spec.ts` que fixa o texto novo e a ausência do antigo.

**Tech Stack:** React 19 + TypeScript, Electron 41, Playwright (`_electron`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-telas-mais-simples-design.md`

## Global Constraints
- Menu lateral, seletor de pasta/ramo no topo e ordem dos menus **não mudam** (inclusive o brilho do seletor do topo: Luiz disse que o menu de cima “não precisa mexer”; isso prevalece sobre a linha “remover glow” do spec).
- Nenhuma regra de negócio muda: só texto, ordem visual, classes e CSS.
- Sem `step-label` (rótulos pequenos acima dos títulos), sem selos decorativos, sem gradientes, sem emojis novos.
- Placeholder só como exemplo, começando com “Ex.:”.
- No máximo uma linha de ajuda (`.hint`) por campo/bloco.
- Um `.primary` por painel.
- Tema claro e escuro continuam funcionando.
- Toda troca de texto atualiza os testes que o localizam, no mesmo commit.
- Ao fim de cada tarefa: `npm run typecheck` e `npm test` passam; o e2e da tela passa após `npm run build`.
- Commits só com os arquivos da tarefa (o working tree tem mudanças alheias em Resumos/anthropicClient — não incluí-las).

## Review Focus
1. Tema claro: remover markup/classes não pode deixar texto sem contraste no tema claro — conferir print das telas alteradas no tema claro (Task 7).
2. Jira com token configurado (`viaToken`): a nota de token some e nada fica no lugar — o teste da Task 2 cobre o caso sem token; o caso com token é conferido no print.
3. Relatório: Enter no campo de usuários continua adicionando usuários e **não** gera relatório (o `<form>` passa a envolver só a linha de pessoas) — teste na Task 4.
4. Criar/Alterar ramo com arquivos sem commit: o aviso “Há arquivos sem commit…” continua aparecendo — teste na Task 5.
5. Informação necessária não pode sumir: “Não reaplica automaticamente” (stash) e “Uma falha interrompe os destinos seguintes” (cherry-pick) continuam visíveis — testes nas Tasks 5 e 6.

---

### Task 1: Spec e2e base

**Files:**
- Create: `tests/e2e/simplerScreens.spec.ts`

**Interfaces:**
- Produces: `launch(settings: object, opts?: { dirty?: boolean }): Promise<{ page: Page; f: Awaited<ReturnType<typeof fixture>> }>` dentro do spec, seguindo o padrão de `tests/e2e/app.spec.ts` (fixture, `RAMOS_TEST_DATA`, `settings.json` com `roots: [f.root]`, filtro de `ELECTRON_RUN_AS_NODE`); `afterEach` fecha o app.

- [ ] **Step 1:** Criar o arquivo com `launch` e um teste-sentinela `test('nenhuma tela usa rótulo acima do título', …)` que abre o projeto e, para cada menu visível (`Criar / Alterar ramo`, `Cherry-pick`, `Gemini`, `Jira`), espera `page.locator('.step-label')` com `toHaveCount(0)`. Settings: `{ roots, useAzure: true, useJira: true, useGemini: true }`.
- [ ] **Step 2:** `npm run build && npx playwright test tests/e2e/simplerScreens.spec.ts` → FAIL (4 `.step-label` existem).
- [ ] **Step 3:** Commit só do spec (`test: e2e das telas simplificadas (falhando)`). Ele passa ao fim da Task 6.

### Task 2: Jira

**Files:** Modify `src/views/Jira.tsx:465-496`, `src/views/styles.css` (regras `.jira-token-banner*`, `.jira-empty*`); Test `tests/e2e/simplerScreens.spec.ts`.

- [ ] **Step 1: Teste** `test('Jira: nota curta de token, sem rótulo acima do título e estado vazio de uma frase')`:
  - `getByText('Para sumir a tela do Jira')` → count 0
  - `getByRole('button', { name: 'Configurar token' })` visível
  - `getByRole('heading', { name: 'Encerrar tarefa' })` visível
  - `getByPlaceholder('Ex.: DDVENDAS-61611 ou link da tarefa')` visível
  - `getByText('Informe a tarefa principal e clique em Carregar tarefa.')` visível
  - `getByText('Comece pela tarefa principal')` → count 0
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3: Implementar.** Copy exata:
  - Faixa laranja → `<p className="jira-token-note" role="note">Com o token do Jira você não precisa fazer login no painel ao lado. <button type="button" className="quiet">Configurar token</button></p>` (mesmo `onClick`). CSS: texto `var(--muted)`, 13px, sem fundo/borda; apagar `.jira-token-banner*`.
  - Cabeçalho do card: sem `step-label`, `<h2>Encerrar tarefa</h2>`, sem o `<p>`. “Ampliar Jira” fica.
  - Placeholder: `Ex.: DDVENDAS-61611 ou link da tarefa`.
  - Remover o `<p className="hint">` de sessão (as duas variantes).
  - Estado vazio → `<p className="hint jira-empty">Informe a tarefa principal e clique em Carregar tarefa.</p>`; apagar CSS do ícone/h3/small.
  - “Limpar tarefa...” fica igual (já é `.quiet`; usado em `jira.spec.ts:203`).
- [ ] **Step 4:** `npm run typecheck && npm test && npm run build && npx playwright test tests/e2e/simplerScreens.spec.ts tests/e2e/jira.spec.ts` → o teste do Jira e `jira.spec.ts` PASS.
- [ ] **Step 5:** Commit `fix(ui): tela Jira mais simples`.

### Task 3: Gemini

**Files:** Modify `src/views/Gemini.tsx:84-106`, `styles.css` (`.gemini-help`, `.gemini-draft-hint`, `.gemini-field small`); Test `simplerScreens.spec.ts`, `tests/e2e/gemini.spec.ts`.

- [ ] **Step 1: Teste** `test('Gemini: um botão principal e campos sem selo')`:
  - `getByRole('button', { name: 'Enviar ao Gemini' })` visível e com classe `primary`
  - `getByRole('button', { name: 'Copiar e abrir no navegador' })` visível
  - `locator('.gemini-toolbar .primary')` count 1
  - `getByText('Preencher', { exact: true })` count 0
  - `getByText('O rascunho é mantido')` count 0
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3: Implementar.**
  - “Gerar Gem” → `Enviar ao Gemini`; “Abrir no navegador e copiar texto” → `Copiar e abrir no navegador`; “Copiar texto” fica.
  - `.gemini-help` vira uma linha: `Se o login da empresa bloquear o painel ao lado, use Copiar e abrir no navegador.`
  - Remover `step-label` do card; remover `<p className="hint gemini-draft-hint">`; remover `<small>Preencher/Preenchido</small>` (o estado `.filled` continua no `<label>`).
  - `tests/e2e/gemini.spec.ts`: trocar todo `name: 'Gerar Gem'` / `/Gerar Gem/` usado como nome de botão por `Enviar ao Gemini`; conferir cada ocorrência (linhas 36–185) para não alterar textos de aviso do app que não mudaram. Linha 89 (`Copiar texto`) não muda.
- [ ] **Step 4:** `npm run typecheck && npm test && npm run build && npx playwright test tests/e2e/simplerScreens.spec.ts tests/e2e/gemini.spec.ts` → Gemini PASS.
- [ ] **Step 5:** Commit `fix(ui): tela Gemini mais simples`.

### Task 4: Relatório jira

**Files:** Modify `src/views/JiraReport.tsx:214-226`, `styles.css` (`.report-add`, nova `.report-period`); Test `simplerScreens.spec.ts`.

- [ ] **Step 1: Teste** `test('Relatório: pessoas e período em linhas separadas')`:
  - `getByRole('heading', { name: /Pessoas da squad/ })` visível
  - `getByPlaceholder('Ex.: joao.silva, maria.souza')` visível
  - `locator('.report-add button')` count 2 (Adicionar, Adicionar eu)
  - `locator('.report-period').getByRole('button', { name: 'Gerar relatório' })` visível
  - preencher `Usuários do Jira` com `ana.teste` e `press('Enter')` → chip `ana.teste` visível e nenhum `role=alert` de erro de sessão (o Enter não dispara o relatório)
  - `getByText('Conta as tarefas “Codificação (Sub-tarefa)”')` count 0
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3: Implementar.**
  - `<h2>Pessoas da squad <small>…</small></h2>` e, à direita do título, o botão `.quiet` `Ignorar todos` / `Incluir todos` (mesma lógica do atual “Bloquear/Desbloquear todos”, sem emoji).
  - `<form className="report-add">`: input (placeholder `Ex.: joao.silva, maria.souza`) + `Adicionar` + `Adicionar eu`.
  - Fora do form, `<div className="report-period">`: `<label className="field"><span>Período</span><select …/></label>`, datas (quando personalizado) e `Gerar relatório` `.primary` alinhado à direita.
  - Hint único: `Conta as sub-tarefas de Codificação, Apoio - Cliente e Execução de TI resolvidas no período.` Quando `days === -1`, acrescentar a frase `Depois de gerar, escolha a sprint.`. Tirar a frase de login.
- [ ] **Step 4:** `npm run typecheck && npm test && npm run build && npx playwright test tests/e2e/simplerScreens.spec.ts` → Relatório PASS.
- [ ] **Step 5:** Commit `fix(ui): relatório jira em duas linhas`.

### Task 5: Criar / Alterar ramo

**Files:** Modify `src/views/App.tsx:208,240-241,243,261,269`; Test `simplerScreens.spec.ts`, `tests/e2e/app.spec.ts:52-63`, `branchSwitcher.spec.ts:29,35`, `clearFields.spec.ts:31,33`.

- [ ] **Step 1: Teste** `test('Criar / Alterar ramo: nomes do dia a dia e avisos mantidos')` com `launch(..., { dirty: true })`:
  - `getByLabel('Criar vários ramos de uma vez')` visível
  - `getByText('Se houver arquivos sem commit')` visível
  - `getByText('Padrão', { exact: true })` count 0
  - `getByText(/Trocar para ramo =/)` count 0
  - `getByText('Há arquivos sem commit. Faça o commit ou escolha outra opção acima.')` visível
  - `getByText(/Não reaplica automaticamente/)` visível
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3: Implementar.**
  - Interruptor: `Criar vários ramos de uma vez` (sem `<small>`).
  - `dynamic-hint`: `Para trocar de ramo ou criar só um, desmarque “Criar vários ramos de uma vez”. Linhas sem nome são ignoradas.`
  - Check de push no modo vários: `Enviar os ramos novos para o remoto (push) — necessário para o cherry-pick`.
  - `Se houver alterações locais` → `Se houver arquivos sem commit`; tirar `tag: 'Padrão'` de `modes` e o `<span>` correspondente.
  - Remover `<p className="branch-note">Trocar para ramo = …</p>`.
  - Nos três specs listados: `/Criação dinâmica de ramos/` → `/Criar vários ramos de uma vez/` (inclusive o texto entre aspas em `app.spec.ts:53`).
- [ ] **Step 4:** `npm run typecheck && npm test && npm run build && npx playwright test tests/e2e/simplerScreens.spec.ts tests/e2e/app.spec.ts tests/e2e/branchSwitcher.spec.ts tests/e2e/clearFields.spec.ts` → PASS nesses.
- [ ] **Step 5:** Commit `fix(ui): criar/alterar ramo com nomes mais claros`.

### Task 6: Cherry-pick

**Files:** Modify `src/views/App.tsx:521-522`, `styles.css` (apagar `.step-label` nas linhas 348 e 729); Test `simplerScreens.spec.ts`, `tests/desktop.integration.test.ts:48,73`, `tests/e2e/app.spec.ts:84`, `clearFields.spec.ts:48-49`.

- [ ] **Step 1: Teste** `test('Cherry-pick: títulos diretos e aviso de falha mantido')`:
  - `getByRole('heading', { name: 'Commits para levar' })` e `getByRole('heading', { name: 'Destinos' })` visíveis
  - `getByLabel('Destino 1', { exact: true })` e `getByLabel('Destino 2 (opcional)')` visíveis
  - `getByText(/Se um destino falhar, os seguintes não são feitos/)` visível
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3: Implementar.**
  - Remover os dois `step-label`; `<h2>Commits para levar</h2>` e `<h2>Destinos</h2>`.
  - Rótulo do destino: `` index ? `Destino ${index + 1} (opcional)` : 'Destino 1' ``.
  - Hint da origem: `Os commits são aplicados do mais antigo ao mais novo. Clique em um commit para abri-lo no TortoiseGit.`
  - Hint dos destinos: `Em cada destino: troca o ramo, aplica os commits e faz push. Se um destino falhar, os seguintes não são feitos.`
  - Apagar as regras `.step-label` do CSS (não sobra uso).
  - Testes: `'Destino 1 · obrigatório'` → `'Destino 1'` (com `exact: true` onde for `getByLabel`); `/Destino 1/` em `clearFields` continua válido.
- [ ] **Step 4:** `npm run typecheck && npm test && npm run build && npx playwright test tests/e2e/simplerScreens.spec.ts tests/e2e/app.spec.ts tests/e2e/clearFields.spec.ts` → **spec inteiro** PASS (inclui o sentinela da Task 1).
- [ ] **Step 5:** Commit `fix(ui): cherry-pick com títulos diretos`.

### Task 7: Demais telas, conferência visual e limpeza

**Files:** Modify `src/views/App.tsx` (Configurações: descrição do pman), `src/views/Resumos.tsx` (hint de importação); Delete `tests/e2e/_shots/`; Test `simplerScreens.spec.ts`.

- [ ] **Step 1: Teste** `test('Configurações e Resumos: descrições de uma linha')`: em Configurações, `getByText('Ao trocar de ramo, apaga source/lib e roda pman install -f em source.')` visível e `getByText(/O botão manual segue a mesma ordem/)` count 0.
- [ ] **Step 2:** Rodar → FAIL.
- [ ] **Step 3: Implementar.**
  - Pman: `Ao trocar de ramo, apaga <code>source/lib</code> e roda <code>pman install -f</code> em <code>source</code>.` (o teste usa o texto sem tags; usar `getByText` no `<p>` com `exact: false` se o `<code>` quebrar o match.)
  - Resumos: `Arquivo PDF, CSV ou TXT exportado do Jira, ou o texto colado. Só as chaves DDVENDAS são usadas.`
  - Histórico, Alterações e commit, Criar pull request e Início: nenhuma mudança obrigatória; aplicar as Global Constraints se algo as violar ao conferir os prints.
- [ ] **Step 4:** Tirar prints antes/depois (tema escuro e claro) de Jira, Gemini, Relatório, Criar/Alterar ramo, Cherry-pick e Configurações com o script de `tests/e2e/_shots/shots.spec.ts` (`SHOTS=<scratchpad> npx playwright test tests/e2e/_shots/shots.spec.ts`), mostrar a Luiz e corrigir contraste/espaçamento se preciso.
- [ ] **Step 5:** Apagar `tests/e2e/_shots/`. Rodar `npm run typecheck && npm test && npm run test:e2e` → tudo PASS (anotar qualquer falha preexistente sem relação com as telas).
- [ ] **Step 6:** Commit `fix(ui): descrições curtas em configurações e resumos` (incluir spec e plano em `docs/superpowers/`).
