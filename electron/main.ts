import { app, BrowserWindow, Notification, clipboard, dialog, ipcMain, session, shell, nativeTheme } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { ApplicationController } from './controllers/applicationController';
import { GitService } from './services/gitService';
import { Storage } from './services/storage';
import { hash, planSchema, ref, text } from '../src/models/validation';
import { parseJiraIssue, reviewInputSchema } from '../src/models/reviewMessage';
import { AzureIndisponivel, AzurePullRequests, prPairsSchema } from './services/azurePullRequests';
import { redact } from './services/processRunner';
import type { Snapshot } from '../src/models/domain';
import { installTextContextMenu } from './textContextMenu';
import { GeminiBrowser } from './services/geminiBrowser';
import { GEM_URL } from '../src/models/gemini';
import { appendSessionLog, watchGoogleSession } from './services/googleSession';
import { impedimentPagePath, isAllowedJiraPath, isAllowedJiraXmlPath } from '../src/models/jira';
import { JiraBrowser } from './services/jiraBrowser';
import { clearJiraToken, getJiraToken, isJiraTokenRefused, jiraTokenPage, jiraTokenRequest, saveJiraToken } from './services/jiraToken';
import { cloneRepository, listAzureRepositories, listGitHubRepositories } from './services/cloneRepository';
import { writeFile } from 'node:fs/promises';
import { anthropicKeyStatus, clearAnthropicKey, getAnthropicKey, saveAnthropicKey } from './services/anthropicKey';
import { carregarPrompt, resumirIssue } from './services/anthropicClient';
import { gerarZip, processarLote } from './services/resumos';
import { ResumosCache } from './services/resumosCache';
import { lerArquivoParaTexto } from './services/resumosArquivo';
import { extrairChaves } from '../src/models/resumos/chaves';
import { SequenciaSecreta } from '../src/models/resumos/acesso';
import { nomeSprint } from '../src/models/resumos/exportacao';
import { custoEstimado, somarUso, usoVazio, versaoDeCache } from '../src/models/resumos/modelos';
import { mesclarEdicao } from '../src/models/resumos/tela';
import { MODELO_PADRAO, type ResultadoLote } from '../src/models/resumos/tipos';
import { azureGate, withAzureCommits } from '../src/models/prBranch';
import { openTortoise } from './services/tortoiseGit';
import { watchForUpdates } from './services/autoUpdate';
let gemini: GeminiBrowser;
let jira: JiraBrowser;
let window: BrowserWindow | null = null;
let controller: ApplicationController;
let ready: Promise<void>;
const developmentUrl = !app.isPackaged ? process.env.VITE_DEV_SERVER_URL : undefined;
const productionUrl = pathToFileURL(path.join(__dirname, '../dist/index.html')).href;
function applyTheme() {
  const theme = controller.settings.theme ?? 'dark';
  nativeTheme.themeSource = theme;
  window?.setBackgroundColor(theme === 'light' ? '#ffffff' : '#0a0a0b');
}
if (process.env.RAMOS_TEST_DATA && !app.isPackaged) app.setPath('userData', process.env.RAMOS_TEST_DATA);
function registerIpc() {
  const id = z.string().regex(/^[a-f0-9]{24}$/);
  function handle(channel: string, schema: z.ZodTuple<any, any>, action: (...args: any[]) => unknown) {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      try {
        if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== (developmentUrl ? developmentUrl + '/' : productionUrl)) throw new Error('Origem IPC não autorizada.');
        await ready;
        return { ok: true, value: await action(...schema.parse(args)) };
      } catch (error) { return { ok: false, error: redact(error instanceof z.ZodError ? error.issues.map(i => i.message).join('\n') : (error as Error).message) }; }
    });
  }
  handle('app:snapshot', z.tuple([]), () => controller.snapshot());
  const geminiText = z.string().trim().min(1).max(200000);
  const bound = z.number().finite().min(-100000).max(100000);
  handle('gemini:view', z.tuple([z.object({ x: bound, y: bound, width: bound.nonnegative(), height: bound.nonnegative() }).nullable()]), bounds => gemini.setBounds(bounds));
  handle('gemini:state', z.tuple([]), () => gemini.getState());
  handle('gemini:generate', z.tuple([geminiText]), text => gemini.generate(text));
  handle('gemini:reopen', z.tuple([]), () => gemini.reopen());
  handle('gemini:copy', z.tuple([geminiText, z.boolean()]), async (text, openBrowser) => {
    clipboard.writeText(text);
    if (openBrowser) await shell.openExternal(GEM_URL);
  });
  handle('app:copyText', z.tuple([z.string().trim().min(1).max(200000)]), text => clipboard.writeText(text));
  const jiraBound = z.number().finite().min(-100000).max(100000);
  handle('jira:view', z.tuple([z.object({ x: jiraBound, y: jiraBound, width: jiraBound.nonnegative(), height: jiraBound.nonnegative() }).nullable()]), bounds => jira.setBounds(bounds));
  handle('jira:state', z.tuple([]), () => jira.getState());
  handle('jira:open', z.tuple([]), () => jira.open());
  handle('jira:tokenStatus', z.tuple([]), async () => (await getJiraToken()) ? (isJiraTokenRefused() ? 'refused' : 'ok') : 'none');
  // Só guarda o token depois de provar que o Jira o aceita; devolve o nome do usuário dono do token.
  handle('jira:setToken', z.tuple([z.string().min(8).max(4096).regex(/^[\x21-\x7e]+$/, 'O token não pode ter espaços ou caracteres especiais.')]), async token => {
    const me = await jiraTokenRequest(token, '/rest/api/2/myself') as { displayName?: string; name?: string } | null;
    await saveJiraToken(token);
    return me?.displayName ?? me?.name ?? '';
  });
  handle('jira:impedimentPage', z.tuple([z.string().regex(/^[A-Za-z][A-Za-z0-9_]*-\d+$/)]), async key => {
    const token = await getJiraToken();
    if (!token) throw new Error('A janela de impedimento precisa do token do Jira (Configurações).');
    return jiraTokenPage(token, impedimentPagePath(key));
  });
  handle('jira:addImpediment', z.tuple([z.string().regex(/^[A-Za-z][A-Za-z0-9_]*-\d+$/), z.string().min(1).max(200), z.string().max(4000)]), (key, classification, comment) => jira.addImpediment(key, classification, comment));
  handle('jira:clearToken', z.tuple([]), () => clearJiraToken());
  handle('jira:requestText', z.tuple([z.string().min(1).max(512).refine(isAllowedJiraXmlPath)]), path => jira.requestText(path));
  handle('jira:request', z.tuple([
    z.string().min(1).max(4096).refine(isAllowedJiraPath),
    z.enum(['GET', 'POST', 'PUT', 'DELETE']), z.unknown().optional()
  ]), (url, method, body) => jira.request(url, method, body));
  // Resumos para IA: o lote inteiro roda aqui; a chave da Anthropic nunca vai para a tela.
  const chaveIssue = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*-\d+$/);
  let ultimoLote: ResultadoLote = { resumos: [], erros: [], ignoradas: [] };
  let resumosEmAndamento = false;
  handle('resumos:emAndamento', z.tuple([]), async () => resumosEmAndamento);
  let resumosCache: ResumosCache | undefined;
  const cacheDeResumos = () => resumosCache ??= new ResumosCache(path.join(app.getPath('userData'), 'resumos-cache.json'));
  const arquivoDoPrompt = () => path.join(app.getPath('userData'), 'prompt-resumo.json');
  handle('resumos:chaveStatus', z.tuple([]), () => anthropicKeyStatus());
  handle('resumos:salvarChave', z.tuple([z.string().min(20).max(4096).regex(/^[\x21-\x7e]+$/, 'A chave não pode ter espaços ou caracteres especiais.')]), key => saveAnthropicKey(key));
  handle('resumos:limparChave', z.tuple([]), () => clearAnthropicKey());
  handle('resumos:extrairTexto', z.tuple([z.string().max(2_000_000)]), texto => ({ chaves: extrairChaves(texto) }));
  handle('resumos:escolherArquivo', z.tuple([]), async () => {
    const escolhido = await dialog.showOpenDialog(window!, { title: 'Selecione o arquivo com as issues', properties: ['openFile'], filters: [{ name: 'PDF, CSV ou TXT', extensions: ['pdf', 'csv', 'txt'] }] });
    return { chaves: escolhido.canceled ? [] : extrairChaves(await lerArquivoParaTexto(escolhido.filePaths[0])) };
  });
  handle('resumos:processar', z.tuple([z.object({ chaves: z.array(chaveIssue).min(1).max(300), ignorarRegressivo: z.boolean(), reprocessar: z.boolean(), modelo: z.string().trim().min(1).max(100), reprocessarChaves: z.array(chaveIssue).max(300).optional() })]), async opcoes => {
    if (resumosEmAndamento) throw new Error('Já existe um processamento em andamento.');
    const apiKey = await getAnthropicKey();
    if (!apiKey) throw new Error('Configure a chave da Anthropic antes de processar.');
    resumosEmAndamento = true;
    try {
      const prompt = await carregarPrompt(arquivoDoPrompt());
      for (const chave of opcoes.reprocessarChaves ?? []) await cacheDeResumos().remover(chave);
      let uso = usoVazio();
      const lote = await processarLote(opcoes.chaves, {
        get: caminho => jira.request(caminho, 'GET'), resumir: entrada => resumirIssue(entrada, { apiKey, modelo: opcoes.modelo, prompt, onUso: u => { uso = somarUso(uso, u); } }),
        cache: cacheDeResumos(), modelo: opcoes.modelo, ignorarRegressivo: opcoes.ignorarRegressivo, reprocessar: opcoes.reprocessar, versaoPrompt: versaoDeCache(prompt.versao, opcoes.modelo), versaoLegada: opcoes.modelo === MODELO_PADRAO ? prompt.versao : undefined,
        onProgresso: progresso => { if (window && !window.isDestroyed()) window.webContents.send('resumos:progresso', progresso); }
      });
      ultimoLote = { ...lote, uso: { ...uso, modelo: opcoes.modelo, custoUsd: custoEstimado(opcoes.modelo, uso) } };
      return ultimoLote;
    } finally { resumosEmAndamento = false; }
  });
  handle('resumos:editar', z.tuple([z.object({ key: chaveIssue, titulo_curto: z.string().max(200), problema: z.string().max(4000), solucao_entregue: z.string().max(4000), impacto_negocio: z.string().max(4000) })]), async ({ key, ...edicao }) => {
    const atual = ultimoLote.resumos.find(resumo => resumo.key === key);
    if (!atual) throw new Error('Esta issue não está no último processamento.');
    const editado = mesclarEdicao(atual, edicao);
    ultimoLote = { ...ultimoLote, resumos: ultimoLote.resumos.map(resumo => resumo.key === key ? editado : resumo) };
    await cacheDeResumos().editar(key, editado);
    return editado;
  });
  handle('resumos:exportar', z.tuple([]), async () => {
    if (!ultimoLote.resumos.length) throw new Error('Não há resumos para exportar. Processe as issues primeiro.');
    const prompt = await carregarPrompt(arquivoDoPrompt());
    const salvar = await dialog.showSaveDialog(window!, { title: 'Exportar resumos para IA', defaultPath: `resumos_${nomeSprint(ultimoLote.resumos.map(r => r.sprint))}.zip`, filters: [{ name: 'ZIP', extensions: ['zip'] }] });
    if (salvar.canceled || !salvar.filePath) return null;
    await writeFile(salvar.filePath, gerarZip(ultimoLote, { data: new Date().toISOString().slice(0, 10), versaoPrompt: prompt.versao }));
    return salvar.filePath;
  });
  handle('app:updateSettings', z.tuple([z.object({ resumosLiberado: z.boolean().optional(), chaveAnthropicVisivel: z.boolean().optional(), usePman: z.boolean().optional(), useGemini: z.boolean().optional(), useJira: z.boolean().optional(), useAzure: z.boolean().optional(), theme: z.enum(['light', 'dark']).optional(), reviewHistoryPath: z.string().min(1).max(4096).optional(), ui: z.object({ azureOrganizationUrl: z.string().max(2048).optional(), dynamicBranches: z.boolean().optional(), installOnSwitch: z.boolean().optional(), rememberPrDestinations: z.boolean().optional(), prDestinations: z.array(z.string().max(500)).max(4).optional(), rememberBranchBases: z.boolean().optional(), branchBases: z.array(z.string().max(500)).max(4).optional(), jiraSquad: z.array(z.string().min(1).max(200)).max(200).optional(), jiraIgnored: z.array(z.string().min(1).max(200)).max(200).optional(), jiraPeriod: z.number().int().min(-1).max(3650).optional(), jiraFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), jiraTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).optional() })]), patch => controller.exclusive(async () => {
    const snapshot = await controller.updateSettings(patch);
    applyTheme();
    if (patch.useGemini) keepGeminiSignedIn();
    return snapshot;
  }));
  handle('app:chooseReviewHistoryFolder', z.tuple([]), () => controller.exclusive(async () => {
    const chosen = await dialog.showOpenDialog(window!, { title: 'Selecione a pasta do histórico de PR', properties: ['openDirectory'] });
    return chosen.canceled ? controller.snapshot() : controller.updateSettings({ reviewHistoryPath: chosen.filePaths[0] });
  }));
  handle('app:openTortoise', z.tuple([id, z.enum(['commit', 'log']), z.object({ ref: ref.optional(), rev: hash.optional() }).optional()]), (id, command, options) => openTortoise(command, controller.repository(id), options));
  handle('app:scan', z.tuple([]), () => controller.exclusive(() => controller.scan()));
  handle('app:chooseRoot', z.tuple([]), () => controller.exclusive(async () => {
    const chosen = await dialog.showOpenDialog(window!, { title: 'Selecione a pasta de projetos', properties: ['openDirectory'] });
    return chosen.canceled ? controller.snapshot() : controller.addRoot(chosen.filePaths[0]);
  }));
  handle('app:defaultCloneFolder', z.tuple([]), () => controller.settings.roots[0] ?? path.join(app.getPath('documents'), 'GitHub'));
  handle('app:chooseCloneFolder', z.tuple([z.string().max(4096).optional()]), async current => {
    const chosen = await dialog.showOpenDialog(window!, { title: 'Selecione a pasta onde o repositório será clonado', defaultPath: current, properties: ['openDirectory', 'createDirectory'] });
    return chosen.canceled ? null : chosen.filePaths[0];
  });
  handle('app:listAzureRepositories', z.tuple([z.string().max(2048), z.string().max(100)]), (organizationUrl, project) => {
    if (!controller.settings.useAzure) throw new Error('Ative Usa Azure nas configurações.');
    return listAzureRepositories(organizationUrl, project);
  });
  handle('app:listGitHubRepositories', z.tuple([z.enum(['github', 'enterprise']), z.string().max(2048)]), (source, enterpriseUrl) => listGitHubRepositories(source, enterpriseUrl));
  handle('app:cloneRepository', z.tuple([z.enum(['github', 'enterprise', 'url', 'azure']), z.string().min(1).max(4096), z.string().min(1).max(4096), z.string().min(1).max(255)]), (source, url, parent, name) => controller.exclusive(async () => {
    if (source === 'azure' && !controller.settings.useAzure) throw new Error('Ative Usa Azure nas configurações.');
    const cloned = await cloneRepository(source, url, parent, name);
    return controller.addRoot(cloned.parent);
  }));
  handle('app:removeRoot', z.tuple([text]), root => controller.exclusive(() => controller.removeRoot(root)));
  handle('app:select', z.tuple([id]), id => controller.exclusive(() => controller.select(id)));
  handle('git:status', z.tuple([id]), id => controller.git.status(controller.repository(id)));
  handle('git:branches', z.tuple([id, z.boolean()]), (id, fetch) => fetch ? controller.mutate(id, repo => controller.git.branches(repo, true)) : controller.git.branches(controller.repository(id)));
  handle('git:fetchCurrentBranch', z.tuple([id]), id => controller.mutate(id, repo => controller.git.fetchCurrentBranch(repo)));
  handle('git:switch', z.tuple([id, ref, z.enum(['block', 'carry', 'stash']), z.boolean()]), (id, branch, mode, install) => controller.mutate(id, repo => controller.git.switchBranch(repo, branch, mode, install)));
  handle('git:createBranch', z.tuple([id, ref, ref, z.enum(['block', 'carry', 'stash']), z.boolean(), z.boolean()]), (id, name, base, mode, publish, install) => controller.mutate(id, repo => controller.git.createBranch(repo, name, base, mode, publish, install)));
  handle('git:createBranches', z.tuple([id, z.array(z.object({ name: ref, base: ref })).min(1).max(4), z.number().int().min(0).max(3).nullable(), z.enum(['block', 'carry', 'stash']), z.boolean(), z.boolean()]), (id, items, switchTo, mode, publish, install) => controller.mutate(id, repo => controller.git.createBranches(repo, items, switchTo, mode, publish, install)));
  handle('git:pullRequestInfo', z.tuple([id]), id => controller.git.pullRequestInfo(controller.repository(id)));
  handle('reviews:history', z.tuple([]), () => controller.reviews.history());
  handle('reviews:updateIssue', z.tuple([z.string().uuid(), z.string().max(4096)]), (messageId, issue) => controller.exclusive(() => controller.reviews.updateIssue(messageId, issue)));
  handle('reviews:openLink', z.tuple([z.string().max(8192).url().refine(value => { try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password; } catch { return false; } })]), url => shell.openExternal(url));
  handle('git:createPullRequests', z.tuple([id, prPairsSchema, z.string().max(4096), z.array(z.string().max(4000).nullable()).max(4)]), (id, pairs, issue, descriptions) => controller.mutate(id, async repo => {
    parseJiraIssue(issue);
    await controller.git.branches(repo, true);
    await controller.git.pullRequestUrls(repo, pairs);
    const info = await controller.git.pullRequestInfo(repo);
    const result = await new AzurePullRequests().create(repo, info, pairs, (source, target) => controller.git.pullRequestCommitMessages(repo, info.remote!, source, target), descriptions);
    let message;
    if (result.prs.length) try { message = await controller.reviews.save(repo, { issue, prs: result.prs }); }
    catch { result.error = [result.error, 'Os PRs foram obtidos, mas não foi possível salvar o histórico. Os links continuam disponíveis nesta tela.'].filter(Boolean).join('\n'); }
    return { ...result, message };
  }));
  // Consulta de leitura que roda a cada mudança na tela de PR: não bloqueia as outras ações. Com uma operação em andamento, não busca no remoto.
  // Primeiro pergunta ao Azure (instantâneo, como o site); só se ele não responder busca os ramos pelo git (lento em repositório grande).
  const prAzureGate = azureGate();
  handle('git:prBranchInfo', z.tuple([id, prPairsSchema]), async (id, pairs) => {
    const repo = controller.repository(id);
    const info = await controller.git.pullRequestInfo(repo);
    const remote = info.remote ?? 'origin';
    if (!prAzureGate.available()) return controller.git.prBranchInfo(repo, remote, pairs, !controller.busy);
    const local = await controller.git.prBranchInfo(repo, remote, pairs, false);
    // Uma instância por consulta: a credencial é pedida uma vez só para todos os pares.
    // Pergunta também pelos ramos que parecem só locais: podem já estar publicados sem a cópia local saber.
    const azure = new AzurePullRequests();
    let offline = false;
    const found = await Promise.all(local.map(item => azure.commitTitles(repo, info, item.source, item.target).catch(error => { if (error instanceof AzureIndisponivel) offline = true; return null; })));
    if (offline) prAzureGate.failed();
    return withAzureCommits(local, found) ?? controller.git.prBranchInfo(repo, remote, pairs, !controller.busy);
  });
  handle('git:findPullRequests', z.tuple([id, prPairsSchema]), (id, pairs) => controller.exclusive(async () => {
    const repo = controller.repository(id);
    return new AzurePullRequests().find(repo, await controller.git.pullRequestInfo(repo), pairs);
  }));
  handle('git:pullRequestConflicts', z.tuple([id, prPairsSchema]), (id, pairs) => controller.exclusive(async () => {
    const repo = controller.repository(id);
    return new AzurePullRequests().conflicts(repo, await controller.git.pullRequestInfo(repo), pairs);
  }));
  handle('reviews:save', z.tuple([id, reviewInputSchema]), (id, input) => controller.exclusive(() => controller.reviews.save(controller.repository(id), input)));
  handle('reviews:copy', z.tuple([z.string().uuid()]), async messageId => { clipboard.write(await controller.reviews.copy(messageId)); });
  handle('git:pman', z.tuple([id]), id => controller.mutate(id, async repo => { await controller.git.ensureIdle(repo, false); await controller.git.runPman(repo); }));
  handle('git:log', z.tuple([id, ref, z.number().int().min(0).max(1000000)]), (id, branch, skip) => controller.git.log(controller.repository(id), branch, skip));
  handle('git:detail', z.tuple([id, hash]), (id, value) => controller.git.detail(controller.repository(id), value));
  handle('git:commitFileDiff', z.tuple([id, hash, text]), (id, value, file) => controller.git.commitFileDiff(controller.repository(id), value, file));
  handle('git:workingDiff', z.tuple([id, text, z.boolean()]), (id, file, staged) => controller.git.workingDiff(controller.repository(id), file, staged));
  handle('git:stage', z.tuple([id, z.array(text).min(1).max(10000), z.boolean()]), (id, files, unstage) => controller.exclusive(() => controller.git.stage(controller.repository(id), files, unstage)));
  handle('git:stageBlock', z.tuple([id, text, z.boolean(), z.number().int().min(0), z.number().int().min(0), z.string().max(2000000)]), (id, file, staged, hunk, block, diff) => controller.exclusive(() => controller.git.stageBlock(controller.repository(id), file, staged, hunk, block, diff)));
  handle('git:editBlocks', z.tuple([id, text, z.boolean(), z.array(z.object({ hunk: z.number().int().min(0), block: z.number().int().min(0) })).min(1).max(2000), z.enum(['stage', 'unstage', 'discard']), z.string().max(2000000)]), (id, file, staged, selections, action, diff) => controller.exclusive(() => controller.git.editBlocks(controller.repository(id), file, staged, selections, action, diff)));
  handle('git:cancelOperation', z.tuple([id]), id => controller.mutate(id, repo => controller.git.cancelOperation(repo)));
  handle('git:discard', z.tuple([id, z.array(text).min(1).max(10000)]), (id, files) => controller.mutate(id, repo => controller.git.discard(repo, files)));
  const commitReviewSchema = z.object({ tree: hash, head: hash.nullable() });
  handle('git:prepareCommit', z.tuple([id]), id => controller.mutate(id, repo => controller.git.prepareCommit(repo)));
  handle('git:commit', z.tuple([id, z.string().min(1).max(20000), commitReviewSchema]), (id, message, review) => controller.mutate(id, repo => controller.git.commit(repo, message, review)));
  handle('git:push', z.tuple([id]), id => controller.mutate(id, repo => controller.git.push(repo)));
  handle('git:cherryPick', z.tuple([id, planSchema]), (id, plan) => controller.mutate(id, repo => controller.cherry.start(repo, plan)));
  handle('git:cancelCherryPick', z.tuple([id, z.string().uuid()]), (id, executionId) => controller.mutate(id, repo => controller.cherry.cancel(repo, executionId)));
  handle('git:resume', z.tuple([id, z.string().uuid(), z.enum(['retry', 'manual'])]), (id, executionId, action) => controller.mutate(id, repo => controller.cherry.resume(repo, executionId, action)));
}
// Com "Usa Gemini", mantém a página do Gemini aberta (oculta) enquanto o app está aberto, para o Google renovar o login
// como numa aba do Chrome, e registra cada renovação em gemini-sessao.log. Nos testes automatizados não (sem depender da rede).
let geminiWatched = false;
function keepGeminiSignedIn() {
  if (process.env.RAMOS_TEST_DATA && !app.isPackaged) return;
  if (!geminiWatched) {
    geminiWatched = true;
    const file = path.join(app.getPath('userData'), 'gemini-sessao.log');
    watchGoogleSession(session.fromPartition('persist:team-gemini'), line => appendSessionLog(file, line));
  }
  gemini.keepAlive();
}
async function createWindow() {
  window = new BrowserWindow({ width: 1440, height: 940, minWidth: 1050, minHeight: 700, backgroundColor: '#0a0a0b', title: 'Gerenciador de Ramos', icon: path.join(__dirname, '../build/icon.ico'), autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
  window.on('focus', () => window?.flashFrame(false));
  installTextContextMenu(window);
  gemini = new GeminiBrowser(window, state => { if (window && !window.isDestroyed()) window.webContents.send('gemini:changed', state); });
  jira = new JiraBrowser(window, state => { if (window && !window.isDestroyed()) window.webContents.send('jira:changed', state); });
  // Atalhos discretos dos resumos para IA, capturados aqui (e não na tela) para valerem com qualquer foco.
  // Ctrl+Shift+I abriria o DevTools por padrão; o atalho é consumido (o DevTools continua acessível pelo menu do Electron).
  const sequenciaSecreta = new SequenciaSecreta();
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.alt || input.meta) return;
    const tecla = { control: input.control, shift: input.shift, key: input.key };
    const completou = sequenciaSecreta.tecla(tecla);
    if (!input.control || !input.shift) return;
    const letra = input.key.toLowerCase();
    if (letra === 'i') event.preventDefault();
    if (completou) window?.webContents.send('resumos:atalho', 'liberar');
    else if (letra === 'a') window?.webContents.send('resumos:atalho', 'revelarChave');
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  // Nos testes automatizados (pasta de dados de teste) não há quem clique em OK; o aviso só vale para quem usa o app.
  const testMode = !!process.env.RAMOS_TEST_DATA && !app.isPackaged;
  window.on('close', event => { if (controller.busy && !testMode) { event.preventDefault(); void dialog.showMessageBox(window!, { type: 'info', message: 'Aguarde a operação terminar antes de fechar.', detail: 'O progresso está sendo salvo. Fechar agora pode interromper um comando Git.' }); } });
  if (developmentUrl) await window.loadURL(developmentUrl); else await window.loadFile(path.join(__dirname, '../dist/index.html'));
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { window?.restore(); window?.focus(); });
  app.whenReady().then(async () => {
    const report = (repoPath: string, message: string) => { if (window && !window.isDestroyed()) window.webContents.send('operation:progress', { repoPath, message: redact(message), time: new Date().toISOString() }); };
    const changed = (snapshot: Snapshot) => { if (window && !window.isDestroyed()) window.webContents.send('app:changed', snapshot); };
    const git = new GitService(report);
    git.onPmanFinished = (repoPath, error) => {
      if (!window || window.isDestroyed()) return;
      const name = path.basename(repoPath);
      if (!window.isFocused()) window.flashFrame(true);
      if (Notification.isSupported()) {
        const notification = new Notification({ title: error ? 'Instalação falhou' : 'Instalação concluída', body: error ? `pman install em ${name}: ${redact(error.message).slice(0, 160)}` : `pman install -f terminou em ${name}.` });
        notification.on('click', () => { if (window && !window.isDestroyed()) { window.restore(); window.show(); window.focus(); } });
        notification.show();
      }
    };
    controller = new ApplicationController(git, new Storage(app.getPath('userData')), report, changed);
    // A janela abre já; as chamadas IPC aguardam só a leitura das configurações e da lista salva.
    ready = controller.initialize().then(() => applyTheme()); registerIpc(); await createWindow(); watchForUpdates(() => window, () => controller.busy); await ready;
    if (controller.settings.useGemini) keepGeminiSignedIn();
  }).catch(error => { dialog.showErrorBox('Falha ao iniciar', (error as Error).message); app.quit(); });
  // Ao fechar a última janela, grava os cookies de login (Gemini e Jira) em disco, para não pedir login de novo na próxima abertura.
  app.on('window-all-closed', () => {
    const flush = ['persist:team-gemini', 'persist:team-jira'].map(partition => session.fromPartition(partition).cookies.flushStore().catch(() => {}));
    let quit = false;
    const leave = () => { if (!quit) { quit = true; app.quit(); } };
    void Promise.all(flush).then(leave, leave);
    setTimeout(leave, 2000);
  });
}
