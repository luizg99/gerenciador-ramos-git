import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { fixture, fakeJiraToken } from '../helpers';

let app: ElectronApplication | undefined;
test.afterEach(async () => { await app?.close(); app = undefined; });

const allMenus = { useAzure: true, useJira: true, useGemini: true };
const gitOnly = { useAzure: true };

async function launch(settings: object = allMenus, opts: { dirty?: boolean; open?: boolean } = {}) {
  const f = await fixture(); const data = path.join(f.root, 'simple-data'); await mkdir(data);
  await writeFile(path.join(data, 'settings.json'), JSON.stringify({ roots: [f.root], ...settings }));
  if (opts.dirty) await writeFile(path.join(f.repo, 'README.md'), 'Projeto alterado\n');
  const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => typeof value === 'string' && key !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
  app = await electron.launch({ args: [path.resolve('.')], env: { ...env, RAMOS_TEST_DATA: data } });
  await fakeJiraToken(app);
  const page = await app.firstWindow();
  if (opts.open !== false) await page.getByRole('button', { name: /work.*Abrir projeto/ }).click();
  return { page, f };
}

const menu = (page: Awaited<ReturnType<typeof launch>>['page'], name: string) => page.getByRole('button', { name, exact: true }).first().click();

test('nenhuma tela usa rótulo acima do título', async () => {
  const { page } = await launch(allMenus, { open: false });
  for (const name of ['Gemini', 'Jira']) {
    await menu(page, name);
    await expect(page.locator('h1')).toBeVisible();
    await expect(page.locator('.step-label')).toHaveCount(0);
  }
  await app!.close();
  const git = await launch(gitOnly);
  for (const name of ['Criar / Alterar ramo', 'Cherry-pick']) {
    await menu(git.page, name);
    await expect(git.page.locator('h1')).toBeVisible();
    await expect(git.page.locator('.step-label')).toHaveCount(0);
  }
});

test('Jira com token: sem nota de token nem painel de login, sem rótulo acima do título e estado vazio de uma frase', async () => {
  const { page } = await launch(allMenus, { open: false });
  await menu(page, 'Jira');
  await expect(page.getByRole('button', { name: 'Configurar token', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Jira da equipe' })).toHaveCount(0);
  await expect(page.getByText('Para sumir a tela do Jira')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Encerrar tarefa' })).toBeVisible();
  await expect(page.getByPlaceholder('Ex.: DDVENDAS-61611 ou link da tarefa')).toBeVisible();
  await expect(page.getByText('Informe a tarefa principal e clique em Carregar tarefa.')).toBeVisible();
  await expect(page.getByText('Comece pela tarefa principal')).toHaveCount(0);
});

test('Gemini: um botão principal e campos sem selo', async () => {
  const { page } = await launch(allMenus, { open: false });
  await menu(page, 'Gemini');
  await expect(page.getByRole('button', { name: 'Enviar ao Gemini' })).toHaveClass(/primary/);
  await expect(page.getByRole('button', { name: 'Copiar e abrir no navegador' })).toBeVisible();
  await expect(page.locator('.gemini-toolbar .primary')).toHaveCount(1);
  await expect(page.getByText('Preencher', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/O rascunho é mantido/)).toHaveCount(0);
});

test('Relatório: pessoas e período em linhas separadas', async () => {
  const { page } = await launch(allMenus, { open: false });
  await menu(page, 'Relatório jira');
  await expect(page.getByRole('heading', { name: /Pessoas da squad/ })).toBeVisible();
  await expect(page.locator('.report-add button')).toHaveCount(2);
  await expect(page.locator('.report-period').getByRole('button', { name: 'Gerar relatório' })).toBeVisible();
  await expect(page.getByText(/Conta as tarefas “Codificação \(Sub-tarefa\)”/)).toHaveCount(0);
  await expect(page.getByText(/resolvidas no período, pelo responsável atual\./)).toBeVisible();
  const input = page.getByPlaceholder('Ex.: joao.silva, maria.souza');
  await input.fill('ana.teste'); await input.press('Enter');
  await expect(page.locator('.report-chips .pill', { hasText: 'ana.teste' })).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Criar / Alterar ramo: nomes do dia a dia e avisos mantidos', async () => {
  const { page } = await launch(gitOnly, { dirty: true });
  await menu(page, 'Criar / Alterar ramo');
  await expect(page.getByLabel('Criar vários ramos de uma vez')).toBeVisible();
  await expect(page.getByText('Se houver arquivos sem commit')).toBeVisible();
  await expect(page.getByText('Padrão', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/Trocar para ramo =/)).toHaveCount(0);
  await expect(page.getByText('Há arquivos sem commit. Faça o commit ou escolha outra opção acima.')).toBeVisible();
  await expect(page.getByText(/Não reaplica automaticamente/)).toBeVisible();
});

test('Cherry-pick: títulos diretos e aviso de falha mantido', async () => {
  const { page } = await launch(gitOnly);
  await menu(page, 'Cherry-pick');
  await expect(page.getByRole('heading', { name: 'Commits para levar' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Destinos', exact: true })).toBeVisible();
  await expect(page.getByLabel('Destino 1', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Destino 2 (opcional)')).toBeVisible();
  await expect(page.getByText(/Se um destino falhar, os seguintes não são feitos/)).toBeVisible();
});

test('Configurações: descrição do pman em uma frase', async () => {
  const { page } = await launch(gitOnly);
  await page.getByRole('button', { name: /Configurações/ }).first().click();
  await expect(page.getByText(/Ao trocar de ramo, apaga permanentemente/)).toBeVisible();
  await expect(page.getByText(/O botão manual segue a mesma ordem/)).toHaveCount(0);
});

test('Cherry-pick: revisar abre uma janela; Cancelar fecha e Aprovar executa e foca a sequência em andamento', async () => {
  const { page } = await launch(gitOnly);
  await menu(page, 'Cherry-pick');
  await page.getByLabel('Selecionar Segunda alteração').check();
  await page.getByLabel('Destino 1', { exact: true }).fill('dev');
  await page.getByRole('button', { name: 'Revisar sequência' }).click();
  const dialog = page.getByRole('dialog', { name: 'Revisar sequência' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Segunda alteração');
  await expect(page.getByText('Pronto para aplicar e enviar')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Revisar sequência' }).click();
  await dialog.getByRole('button', { name: 'Aprovar sequência' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('section.execution')).toBeFocused({ timeout: 15000 });
});

test('Cherry-pick: se a sequência não consegue começar, a janela de revisão continua aberta com o erro', async () => {
  const { page } = await launch(gitOnly, { dirty: true });
  await menu(page, 'Cherry-pick');
  await page.getByLabel('Selecionar Segunda alteração').check();
  await page.getByLabel('Destino 1', { exact: true }).fill('dev');
  await page.getByRole('button', { name: 'Revisar sequência' }).click();
  const dialog = page.getByRole('dialog', { name: 'Revisar sequência' });
  await dialog.getByRole('button', { name: 'Aprovar sequência' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible({ timeout: 15000 });
  await expect(dialog).toBeVisible();
});
