import { describe, expect, it } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildUpdateScript, launchUpdateScript } from '../electron/services/updateInstaller';
import { tempDirectory } from './helpers';

const exec = promisify(execFile);
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
// O "app" é o próprio node.exe: um executável real, com versão de produto, que o script só lê (quem "abre" é o lançador falso).
const appExe = process.execPath;
const appVersion = process.versions.node;

// Instalador falso: anota os argumentos e falha nas primeiras N chamadas (código 2, como o NSIS quando desiste).
async function scenario(failures: number) {
  const root = await tempDirectory('update-');
  const installer = path.join(root, 'setup.cmd');
  // Cada falha pendente é um arquivo-marcador: a chamada apaga um e sai com 2.
  for (let i = 1; i <= failures; i++) await writeFile(path.join(root, `fail-${i}`), '');
  await writeFile(installer, `@echo off\r\necho %*>>"${root}\\calls.txt"\r\nfor %%f in ("${root}\\fail-*") do (del "%%f" & exit /b 2)\r\nexit /b 0\r\n`);
  const launcher = path.join(root, 'launcher.cmd');
  await writeFile(launcher, `@echo off\r\necho %~1>"${root}\\launched.txt"\r\n`);
  const logFile = path.join(root, 'atualizacao.log');
  return { root, installer, launcher, logFile };
}
async function run(script: string, root: string) {
  const file = path.join(root, 'atualizar.ps1');
  await writeFile(file, '\uFEFF' + script, 'utf8');
  await exec(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { windowsHide: true, timeout: 60_000 });
}
const lines = async (file: string) => (await readFile(file, 'utf8')).trim().split(/\r?\n/);
// O app é reaberto sem esperar (no app real quem abre é o Explorer): o lançador falso escreve o arquivo um instante depois.
async function launched(root: string) {
  const file = path.join(root, 'launched.txt');
  for (let i = 0; i < 50 && !existsSync(file); i++) await new Promise(resolve => setTimeout(resolve, 100));
  return lines(file);
}

describe('script de instalação da atualização', () => {
  it('espera o app fechar, instala em silêncio e reabre o app', async () => {
    const { root, installer, launcher, logFile } = await scenario(0);
    // Um processo que demora a fechar faz o papel do app.
    const app = spawn(powershell, ['-NoProfile', '-Command', 'Start-Sleep -Seconds 2'], { windowsHide: true });
    const started = Date.now();
    await run(buildUpdateScript({ installerPath: installer, version: appVersion, appExe, appPid: app.pid!, installDir: path.join(root, 'app'), logFile, launcher }), root);
    expect(app.exitCode ?? app.signalCode).not.toBeNull();
    expect(Date.now() - started).toBeGreaterThan(1500);
    expect(await lines(path.join(root, 'calls.txt'))).toEqual(['--updated /S']);
    expect(await launched(root)).toEqual([appExe]);
    const log = await readFile(logFile, 'utf8');
    expect(log).toContain(`tentativa 1 terminou`);
    expect(log).toContain('com código 0');
    expect(log).toContain('reabrindo o aplicativo');
    expect(log).not.toContain('não foi possível');
  });

  it('se o instalador falhar, tenta de novo e conclui', async () => {
    const { root, installer, launcher, logFile } = await scenario(1);
    await run(buildUpdateScript({ installerPath: installer, version: appVersion, appExe, appPid: 999_999, installDir: path.join(root, 'app'), logFile, launcher, retryDelayMs: 100 }), root);
    expect(await lines(path.join(root, 'calls.txt'))).toHaveLength(2);
    const log = await readFile(logFile, 'utf8');
    expect(log).toContain('tentativa 1 terminou');
    expect(log).toContain('com código 2');
    expect(log).toContain('tentativa 2 terminou');
    expect(log).not.toContain('não foi possível');
    expect(await launched(root)).toEqual([appExe]);
  });

  it('mesmo sem conseguir instalar, reabre o app (a versão atual) e registra a falha', async () => {
    const { root, installer, launcher, logFile } = await scenario(99);
    await run(buildUpdateScript({ installerPath: installer, version: appVersion, appExe, appPid: 999_999, installDir: path.join(root, 'app'), logFile, launcher, attempts: 3, retryDelayMs: 100 }), root);
    expect(await lines(path.join(root, 'calls.txt'))).toHaveLength(3);
    expect(await readFile(logFile, 'utf8')).toContain(`não foi possível instalar a versão ${appVersion}`);
    expect(await launched(root)).toEqual([appExe]);
  });

  it('código 0 com a versão antiga ainda instalada não conta como sucesso', async () => {
    const { root, installer, launcher, logFile } = await scenario(0);
    await run(buildUpdateScript({ installerPath: installer, version: '9.9.9', appExe, appPid: 999_999, installDir: path.join(root, 'app'), logFile, launcher, attempts: 2, retryDelayMs: 100 }), root);
    expect(await lines(path.join(root, 'calls.txt'))).toHaveLength(2);
    expect(await readFile(logFile, 'utf8')).toContain('não foi possível instalar a versão 9.9.9');
  });

  it('caminhos com aspas simples e espaços não quebram o script', () => {
    const script = buildUpdateScript({ installerPath: "C:\\a b\\it's\\setup.exe", version: '1.2.3', appExe: 'C:\\x\\app.exe', appPid: 1, installDir: 'C:\\x\\', logFile: 'C:\\l.log' });
    expect(script).toContain("$installer = 'C:\\a b\\it''s\\setup.exe'");
    expect(script).toContain("$dir = 'C:\\x\\'");
  });

  it('o script iniciado pelo app roda de verdade, fora do app (PowerShell sem console saía sem rodar nada)', async () => {
    const root = await tempDirectory('update-launch-');
    const out = path.join(root, 'saída ação.txt');
    const script = `param([string]$Out)\nAdd-Content -LiteralPath $Out -Value 'rodou ação' -Encoding UTF8\n`;
    launchUpdateScript(path.join(root, 'atualizar.ps1'), script, ['-Out', out]);
    for (let i = 0; i < 100 && !existsSync(out); i++) await new Promise(resolve => setTimeout(resolve, 100));
    expect((await readFile(out, 'utf8')).replace(/^\uFEFF/, '').trim()).toBe('rodou ação');
  });
});
