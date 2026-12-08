import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { tempDirectory } from '../helpers';

let app: ElectronApplication | undefined;
test.afterEach(async () => { await app?.close(); app = undefined; });

// LogTime na tarefa principal (que não é Apoio - Cliente) está errado: as horas ficam nas subtarefas de codificação.
async function openJira(mainWorklogs: boolean, mainEstimate = 0) {
  const data = await tempDirectory('jira-main-worklog-');
  await mkdir(data, { recursive: true });
  await writeFile(path.join(data, 'settings.json'), JSON.stringify({ roots: [], useJira: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => typeof value === 'string' && key !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
  app = await electron.launch({ args: [path.resolve('.')], env: { ...env, RAMOS_TEST_DATA: data } });
  await app.evaluate(async ({ session }, { mainWorklogs, mainEstimate }) => {
    const user = { displayName: 'Luiz Ramos', name: 'luiz.ramos', key: 'luiz.ramos' };
    const entry = (id: string, timeSpent: string, seconds: number, comment: string) => ({ id, timeSpent, timeSpentSeconds: seconds, started: '2026-10-20T12:00:00.000+0000', comment, author: user });
    (globalThis as any).fixture = {
      worklogs: { 'DDVENDAS-80001': mainWorklogs ? [entry('w1', '1h', 3600, 'Lançado no lugar errado'), entry('w2', '30m', 1800, 'Outro errado')] : [], 'DDVENDAS-80002': [entry('c1', '2h', 7200, 'Codificação')], 'DDVENDAS-80003': mainWorklogs ? [] : [entry('c2', '1h', 3600, 'Codificação B')] },
      posts: [] as { key: string; body: any }[], deletes: [] as string[], mainEstimate, mainPuts: [] as any[]
    };
    const project = { id: '1', key: 'DDVENDAS', name: 'Vendas' };
    const coding = (key: string, summary: string) => ({ id: key.slice(-5), key, fields: { timeoriginalestimate: 7200, summary, description: '', status: { name: 'EM ANDAMENTO' }, issuetype: { id: '11', name: 'Codificação (Sub-tarefa)', subtask: true }, project, assignee: user } });
    const subtasks = [coding('DDVENDAS-80002', 'Codificação A'), coding('DDVENDAS-80003', 'Codificação B')];
    await session.fromPartition('persist:team-jira').protocol.handle('https', async request => {
      const url = new URL(request.url);
      const fixture = (globalThis as any).fixture;
      if (!url.pathname.startsWith('/rest/api/2/')) return new Response('<!doctype html><html><body>Jira de teste</body></html>', { headers: { 'content-type': 'text/html' } });
      if (url.pathname.endsWith('/myself')) return Response.json(user);
      if (url.pathname === '/rest/api/2/field') return Response.json([]);
      const worklog = url.pathname.match(/\/issue\/([^/]+)\/worklog(?:\/([^/]+))?$/);
      if (worklog) {
        const [, key, id] = worklog;
        if (request.method === 'POST') { const body = await request.json(); fixture.posts.push({ key, body }); fixture.worklogs[key].push({ id: `new-${fixture.posts.length}`, ...body, timeSpentSeconds: 3600, author: user }); return Response.json({}, { status: 201 }); }
        if (request.method === 'DELETE') { fixture.deletes.push(`${key}:${id}`); fixture.worklogs[key] = fixture.worklogs[key].filter((item: any) => item.id !== id); return new Response(null, { status: 204 }); }
        return Response.json({ worklogs: fixture.worklogs[key] ?? [] });
      }
      if (url.pathname.endsWith('/editmeta')) return Response.json({ fields: {} });
      if (url.pathname.endsWith('/comment')) {
        const key = url.pathname.split('/')[5];
        fixture.comments ??= {};
        if (request.method === 'POST') { (fixture.comments[key] ??= []).push(await request.json()); return Response.json({ id: 'c' }, { status: 201 }); }
        return Response.json({ comments: fixture.comments[key] ?? [] });
      }
      if (url.pathname.endsWith('/transitions') && request.method === 'POST') {
        const key = url.pathname.split('/')[5];
        if (fixture.failClose === key) return new Response('{"errorMessages":["Transição recusada"]}', { status: 500, headers: { 'content-type': 'application/json' } });
        (fixture.closed ??= []).push(key); return new Response(null, { status: 204 });
      }
      if (url.pathname === '/rest/api/2/search') return Response.json({ issues: fixture.review ? [{ key: fixture.review }] : [] });
      if (url.pathname === '/rest/api/2/issue' && request.method === 'POST') { fixture.review = 'DDVENDAS-80009'; return Response.json({ key: 'DDVENDAS-80009' }, { status: 201 }); }
      if (request.method === 'PUT' && url.pathname === '/rest/api/2/issue/DDVENDAS-80001') { const body = await request.json(); fixture.mainPuts.push(body); if (body.fields?.timetracking) fixture.mainEstimate = 0; return new Response(null, { status: 204 }); }
      if (request.method === 'PUT') return new Response(null, { status: 204 });
      if (url.pathname.endsWith('/transitions')) return Response.json({ transitions: [{ id: 'close', name: 'Close', to: { name: 'Closed' } }] });
      if (url.pathname.endsWith('/createmeta')) return Response.json({ projects: [{ key: 'DDVENDAS', issuetypes: [{ id: '22', name: 'Code Review', subtask: true, fields: {} }] }] });
      if (url.pathname === '/rest/api/2/issue/DDVENDAS-80001') return Response.json({ id: '80001', key: 'DDVENDAS-80001', fields: { timeoriginalestimate: fixture.mainEstimate || null, summary: 'Principal', description: '', status: { name: 'EM DESENVOLVIMENTO' }, issuetype: { id: '1', name: 'Task' }, project, assignee: user, subtasks } });
      const sub = subtasks.find(item => url.pathname === `/rest/api/2/issue/${item.key}`);
      if (sub) return Response.json(sub);
      return Response.json({});
    });
  }, { mainWorklogs, mainEstimate });

  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'Jira', exact: true }).click();
  await page.getByLabel('Chave da tarefa principal').fill('DDVENDAS-80001');
  await page.getByRole('button', { name: 'Carregar tarefa', exact: true }).click();
  return page;
}

test('Jira: LogTime na tarefa principal aparece em destaque acima das subtarefas, com excluir e mover para outra tarefa', async () => {
  const page = await openJira(true);
  const warning = page.getByRole('region', { name: 'Avisos e ajustes' });
  await expect(warning).toContainText('LogTime lançado na tarefa principal');
  await expect(warning).toContainText('DDVENDAS-80001');
  await expect(warning).toContainText('Lançado no lugar errado');
  // Fica acima do título "Subtarefas de Codificação".
  const heading = page.getByRole('heading', { name: 'Subtarefas de Codificação' });
  expect(await warning.evaluate((node, other) => !!(node.compareDocumentPosition(other!) & Node.DOCUMENT_POSITION_FOLLOWING), await heading.elementHandle())).toBe(true);
  await expect(page.getByLabel('Pendências para revisar')).toContainText('Exclua ou mova os LogTimes lançados em DDVENDAS-80001');

  // Mover: lança na subtarefa escolhida com a mesma duração, data e comentário, e só então tira da principal.
  await warning.getByLabel('Mover LogTime w1 para').selectOption('DDVENDAS-80003');
  await warning.getByRole('button', { name: 'Mover LogTime w1' }).click();
  await expect(warning).not.toContainText('Lançado no lugar errado');
  const moved = await app!.evaluate(() => (globalThis as any).fixture);
  expect(moved.posts).toEqual([{ key: 'DDVENDAS-80003', body: expect.objectContaining({ timeSpent: '1h', comment: 'Lançado no lugar errado' }) }]);
  expect(new Date(moved.posts[0].body.started).getTime()).toBe(new Date('2026-10-20T12:00:00.000+0000').getTime());
  expect(moved.deletes).toEqual(['DDVENDAS-80001:w1']);

  // Excluir (pede confirmação, como os outros LogTimes).
  await page.evaluate(() => { window.confirm = () => true; });
  await warning.getByRole('button', { name: 'Excluir LogTime w2' }).click();
  await expect(warning).toContainText('Nenhum ajuste necessário');
  await expect(warning).not.toContainText('LogTime lançado');
  expect(await app!.evaluate(() => (globalThis as any).fixture.deletes)).toEqual(['DDVENDAS-80001:w1', 'DDVENDAS-80001:w2']);
  await expect(page.getByLabel('Pendências para revisar')).not.toContainText('Exclua ou mova os LogTimes');
});

test('Jira: revisar e encerrar abre uma janela neutra e, ao confirmar, mostra o passo a passo com cada etapa concluída', async () => {
  const page = await openJira(false);
  await page.getByLabel(/Notes do Gem Dev/).fill('Notes da entrega');
  await page.getByLabel(/Texto da IA sem Release Notes/).fill('Texto da IA');
  await page.getByLabel('PRs DDVENDAS-80002').fill('https://dev.azure.com/equipe/projeto/_git/repo/pullrequest/1');
  await page.getByLabel('PRs DDVENDAS-80003').fill('https://dev.azure.com/equipe/projeto/_git/repo/pullrequest/2');
  // O app não pede mais confirmação do navegador: se pedir, a resposta é "não" e o teste falha.
  await page.evaluate(() => { window.confirm = () => false; });
  await page.getByRole('button', { name: 'Revisar e encerrar fluxo' }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirmar encerramento Jira' });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(dialog).toContainText('Fechar principal');
  // Ao revisar, copia o texto dos PRs no formato do chat (<url|rótulo>), igual ao da aba de PR.
  await expect.poll(async () => app!.evaluate(({ clipboard }) => clipboard.readText())).toContain('PRs:\n\n<https://dev.azure.com/equipe/projeto/_git/repo/pullrequest/1|repo/pullrequest/1>');
  await dialog.getByRole('button', { name: 'Voltar para revisar' }).click();
  await expect(dialog).toBeHidden();

  // Falha no meio: as etapas feitas ficam com o check, a que falhou fica marcada e o erro aparece na janela.
  await app!.evaluate(() => { (globalThis as any).fixture.failClose = 'DDVENDAS-80003'; });
  await page.getByRole('button', { name: 'Revisar e encerrar fluxo' }).click();
  await dialog.getByRole('button', { name: 'Confirmar e executar' }).click();
  const steps = dialog.getByRole('list', { name: 'Etapas do encerramento' });
  await expect(steps.getByRole('listitem').filter({ hasText: 'Fechar DDVENDAS-80003' })).toHaveAttribute('data-state', 'error');
  await expect(steps.getByRole('listitem').filter({ hasText: 'Fechar DDVENDAS-80002' })).toHaveAttribute('data-state', 'done');
  await expect(steps.getByRole('listitem').filter({ hasText: 'Comentário em DDVENDAS-80001' })).toHaveAttribute('data-state', 'done');
  await expect(steps.getByRole('listitem').filter({ hasText: 'Criar a tarefa de Code Review' })).toHaveAttribute('data-state', 'pending');
  await expect(dialog.getByRole('alert')).toContainText('Transição recusada');
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  await expect(dialog).toBeHidden();

  // Tenta de novo: tudo concluído, com o check em cada etapa.
  await app!.evaluate(() => { (globalThis as any).fixture.failClose = ''; });
  await page.getByRole('button', { name: 'Revisar e encerrar fluxo' }).click();
  await dialog.getByRole('button', { name: 'Confirmar e executar' }).click();
  await expect(dialog.getByText(/Fluxo concluído/)).toBeVisible();
  const items = steps.getByRole('listitem');
  expect(await items.count()).toBeGreaterThan(5);
  for (const item of await items.all()) await expect(item).toHaveAttribute('data-state', 'done');
  await dialog.getByRole('button', { name: 'Fechar' }).click();
  await expect(dialog).toBeHidden();
});

test('Jira: estimativa na tarefa principal aparece em Avisos e ajustes com o botão de retirar pelo app', async () => {
  const page = await openJira(false, 3600);
  const warning = page.getByRole('region', { name: 'Avisos e ajustes' });
  await expect(warning).toContainText('DDVENDAS-80001 tem estimativa própria de 1h');
  await expect(page.getByLabel('Pendências para revisar')).toContainText('Remova a estimativa de DDVENDAS-80001');
  await warning.getByRole('button', { name: 'Retirar estimativa de DDVENDAS-80001' }).click();
  await expect(warning).toContainText('Nenhum ajuste necessário');
  expect(await app!.evaluate(() => (globalThis as any).fixture.mainPuts)).toEqual([{ fields: { timetracking: { originalEstimate: '0m' } } }]);
  await expect(page.getByLabel('Pendências para revisar')).not.toContainText('Remova a estimativa');
});

test('Jira com token: não há painel do Jira para ampliar, então o formulário nunca some', async () => {
  const data = await tempDirectory('jira-token-');
  await mkdir(data, { recursive: true });
  await writeFile(path.join(data, 'settings.json'), JSON.stringify({ roots: [], useJira: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => typeof value === 'string' && key !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
  app = await electron.launch({ args: [path.resolve('.')], env: { ...env, RAMOS_TEST_DATA: data } });
  await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('jira:tokenStatus'); ipcMain.handle('jira:tokenStatus', () => ({ ok: true, value: 'ok' })); });
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'Jira', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Encerrar tarefa' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Jira da equipe' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ampliar Jira' })).toHaveCount(0);
  await expect(page.getByLabel('Chave da tarefa principal')).toBeVisible();
});
