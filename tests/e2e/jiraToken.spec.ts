import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { tempDirectory } from '../helpers';

let app: ElectronApplication | undefined;
test.afterEach(async () => { await app?.close(); app = undefined; });

// Sem token o Jira não funciona mais pelo login no painel: cada tela do Jira pede o token e leva ao campo nas Configurações.
for (const screen of ['Jira', 'Relatório jira', 'Início']) {
  test(`${screen} sem token: mostra o aviso e "Configurar token" abre as Configurações com o foco no campo`, async () => {
    const data = await tempDirectory('jira-token-gate-');
    await mkdir(data, { recursive: true });
    await writeFile(path.join(data, 'settings.json'), JSON.stringify({ roots: [], useJira: true }));
    const env = Object.fromEntries(Object.entries(process.env).filter(([key, value]) => typeof value === 'string' && key !== 'ELECTRON_RUN_AS_NODE')) as Record<string, string>;
    app = await electron.launch({ args: [path.resolve('.')], env: { ...env, RAMOS_TEST_DATA: data } });
    const page = await app.firstWindow();
    await page.getByRole('button', { name: screen, exact: true }).click();
    const gate = page.getByRole('region', { name: 'Token do Jira necessário' });
    await expect(gate).toContainText('Configure o token do Jira');
    await expect(page.getByRole('heading', { name: 'Jira da equipe' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Encerrar tarefa' })).toHaveCount(0);
    await gate.getByRole('button', { name: 'Configurar token' }).click();
    await expect(page.getByRole('heading', { name: 'Configurações', level: 1 })).toBeVisible();
    await expect(page.getByLabel('Token de acesso pessoal do Jira')).toBeFocused();
  });
}
