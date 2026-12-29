// Script que instala a atualização depois que o app fecha e sempre reabre o app no fim.
// Antes, o próprio instalador (NSIS do electron-builder) era aberto com o app ainda fechando: às vezes ele achava arquivos em uso,
// desistia em silêncio (modo /S não mostra erro) e ninguém reabria o app. Agora quem orquestra é este script:
// 1. espera o app e todos os processos da pasta de instalação terminarem (força o fechamento se passar do prazo);
// 2. roda o instalador silencioso e confere a versão instalada, com novas tentativas se falhar;
// 3. reabre o app pelo Explorer (como um clique no atalho), mesmo que a instalação tenha falhado: a versão antiga tenta de novo.
// Cada passo fica registrado no atualizacao.log.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface UpdateScriptOptions {
  installerPath: string;
  version: string;
  appExe: string;
  appPid: number;
  installDir: string;
  logFile: string;
  /** Programa que abre o app no fim; recebe o caminho do executável entre aspas. */
  launcher?: string;
  attempts?: number;
  retryDelayMs?: number;
}

const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;

export function buildUpdateScript(options: UpdateScriptOptions): string {
  const { installerPath, version, appExe, appPid, installDir, logFile, launcher, attempts = 3, retryDelayMs = 3000 } = options;
  return `$ErrorActionPreference = 'Continue'
$installer = ${literal(installerPath)}
$version = ${literal(version)}
$app = ${literal(appExe)}
$dir = ${literal(installDir.replace(/[\\/]+$/, '') + '\\')}
$log = ${literal(logFile)}
$launcher = ${launcher ? literal(launcher) : `Join-Path $env:WINDIR 'explorer.exe'`}
function Write-UpdateLog([string]$message) { try { Add-Content -LiteralPath $log -Value ((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ') + ' INSTALADOR ' + $message) -Encoding UTF8 } catch { } }
function Get-AppProcesses { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase) }) }
function Get-InstalledVersion { try { (((Get-Item -LiteralPath $app).VersionInfo.ProductVersion) -split '\\.')[0..2] -join '.' } catch { '' } }

Write-UpdateLog "aguardando o aplicativo fechar para instalar a versão $version"
try { Wait-Process -Id ${appPid} -Timeout 20 -ErrorAction Stop } catch { }
$deadline = (Get-Date).AddSeconds(10)
while ((Get-AppProcesses).Count -gt 0 -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }
$left = Get-AppProcesses
if ($left.Count -gt 0) {
  Write-UpdateLog "forçando o fechamento de $($left.Count) processo(s) ainda abertos"
  $left | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
}

$installed = $false
for ($attempt = 1; $attempt -le ${attempts} -and -not $installed; $attempt++) {
  $started = Get-Date
  try {
    $process = Start-Process -FilePath $installer -ArgumentList '--updated', '/S' -Wait -PassThru -ErrorAction Stop
    $code = $process.ExitCode
  } catch { $code = "erro: $($_.Exception.Message)" }
  $current = Get-InstalledVersion
  $installed = ($code -eq 0) -and ($current -eq $version)
  Write-UpdateLog ("tentativa $attempt terminou em {0:N1} s com código $code; versão instalada: $current" -f ((Get-Date) - $started).TotalSeconds)
  if (-not $installed -and $attempt -lt ${attempts}) {
    Start-Sleep -Milliseconds ${retryDelayMs}
    Get-AppProcesses | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
  }
}
if (-not $installed) { Write-UpdateLog "não foi possível instalar a versão $version; reabrindo a versão atual" }

if (Test-Path -LiteralPath $app) {
  Write-UpdateLog 'reabrindo o aplicativo'
  Start-Process -FilePath $launcher -ArgumentList ('"' + $app + '"')
} else { Write-UpdateLog "executável não encontrado: $app" }
`;
}

// Grava o script e o inicia fora do app, para continuar rodando depois que o app fechar.
// Atenção: com spawn(..., { detached: true }) o processo nasce sem console, e o PowerShell 5.1 sai na hora sem rodar nada
// (código 0, sem erro). Por isso quem inicia é o cmd, com "start", que dá ao PowerShell um console próprio (oculto pelo -WindowStyle).
export function launchUpdateScript(scriptFile: string, script: string, extraArgs: string[] = []) {
  // Com BOM: o PowerShell 5 lê o arquivo como UTF-8 (sem ele, acentos no caminho do usuário quebrariam).
  fs.writeFileSync(scriptFile, '\uFEFF' + script, 'utf8');
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const quote = (value: string) => `"${value}"`;
  const command = ['start', '""', '/min', quote(powershell), '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', quote(scriptFile), ...extraArgs.map(quote)].join(' ');
  const child = spawn(process.env.ComSpec ?? path.join(systemRoot, 'System32', 'cmd.exe'), ['/d', '/s', '/c', quote(command)], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
  child.unref();
  return child;
}
