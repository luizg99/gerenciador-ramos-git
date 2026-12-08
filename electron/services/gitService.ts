import { access, copyFile, lstat, readFile, rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { BatchResult, Branch, Commit, CommitDetail, CommitReview, FileChange, PullRequestInfo, Status, SwitchMode, SwitchResult } from '../../src/models/domain';
import { azureRepoWebUrl, pullRequestCreateUrl } from './azure';
import { hash, ref } from '../../src/models/validation';
import { redact, runGit, runProcess } from './processRunner';
import { selectedBlocksPatch, type BlockSelection } from '../../src/models/partialStage';
export type Reporter = (repo: string, message: string) => void;
export class GitService {
  // Desligado pela configuração "Usa pman" do aplicativo; o serviço sozinho mantém o comportamento original.
  usePman = true;
  constructor(private report: Reporter = () => {}, private pmanOverride?: (repo: string) => Promise<void>) {}
  git = runGit;
  async head(repo: string) { return (await this.git(repo, ['rev-parse', '--verify', 'HEAD'])).trim(); }
  async operation(repo: string): Promise<string | null> {
    const directory = (await this.git(repo, ['rev-parse', '--absolute-git-dir'])).trim();
    const markers = ['CHERRY_PICK_HEAD', 'MERGE_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer', 'BISECT_START'];
    const existing = await Promise.all(markers.map(name => access(path.join(directory, name)).then(() => name).catch(() => null)));
    return existing.find(Boolean) ?? null;
  }
  async cancelOperation(repo: string) {
    const operation = await this.operation(repo);
    if (!operation) return;
    const command = operation === 'CHERRY_PICK_HEAD' || operation === 'sequencer' ? ['cherry-pick'] : operation === 'MERGE_HEAD' ? ['merge'] : operation === 'REVERT_HEAD' ? ['revert'] : operation.startsWith('rebase') ? ['rebase'] : null;
    if (!command) { await this.git(repo, ['bisect', 'reset']); return; }
    try { await this.git(repo, [...command, '--abort']); }
    catch (error) {
      // Stuck states (e.g. an empty cherry-pick) can make --abort fail; --quit drops the state and keeps HEAD/worktree as they are.
      if (command[0] !== 'cherry-pick' && command[0] !== 'revert') throw error;
      await this.git(repo, [...command, '--quit']);
    }
  }
  async changes(repo: string): Promise<FileChange[]> {
    const raw = await this.git(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
    const tokens = raw.split('\0'); const files: FileChange[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]; if (!token) continue;
      const file: FileChange = { index: token[0], worktree: token[1], path: token.slice(3) };
      if (/[RC]/.test(file.index + file.worktree)) file.originalPath = tokens[++i];
      files.push(file);
    }
    return files;
  }
  // Os comandos são independentes; rodar em paralelo reduz bastante o tempo no Windows.
  async status(repo: string): Promise<Status> {
    const [files, branch, upstream, counts, operation] = await Promise.all([
      this.changes(repo),
      this.git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).then(s => s.trim()).catch(() => '(HEAD destacado)'),
      this.git(repo, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']).then(s => s.trim()).catch(() => null),
      this.git(repo, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']).then(s => s.trim().split(/\s+/).map(Number)).catch(() => [0, 0]),
      this.operation(repo)
    ]);
    const [ahead, behind] = upstream ? counts : [0, 0];
    return { branch, files, upstream, ahead, behind, operation };
  }
  async ensureIdle(repo: string, clean = true) {
    const status = await this.status(repo);
    if (status.operation) throw new Error(`Existe uma operação Git em andamento (${status.operation}). Conclua ou cancele manualmente.`);
    if (clean && status.files.length) throw new Error('Há alterações locais. Faça commit ou guarde as alterações antes de continuar.');
    return status;
  }
  async branches(repo: string, fetch = false): Promise<Branch[]> {
    if (fetch) { this.report(repo, 'Atualizando ramos remotos…'); await this.git(repo, ['fetch', '--all', '--prune']); }
    const rows = await this.git(repo, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%09%(HEAD)%09%(upstream:short)%09%(symref)', 'refs/heads', 'refs/remotes']);
    return rows.trim().split('\n').filter(Boolean).flatMap(row => {
      const [fullRef, current, upstream, symref] = row.trimEnd().split('\t');
      if (symref) return [];
      const remote = fullRef.startsWith('refs/remotes/');
      return [{ ref: fullRef, name: fullRef.replace(/^refs\/(heads|remotes)\//, ''), remote, current: current === '*', upstream: upstream ?? '' }];
    });
  }
  async fetchCurrentBranch(repo: string): Promise<Branch[]> {
    const status = await this.status(repo);
    if (status.branch.startsWith('(')) throw new Error('Selecione um ramo local antes de buscar suas atualizações.');
    const remotes = (await this.git(repo, ['remote'])).trim().split('\n').filter(Boolean).sort((a, b) => b.length - a.length);
    const trackedRemote = remotes.find(remote => status.upstream?.startsWith(`${remote}/`));
    const remote = trackedRemote ?? (remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : null);
    if (!remote) throw new Error('Configure um remoto para este ramo antes de buscar atualizações.');
    const branch = trackedRemote ? status.upstream!.slice(remote.length + 1) : status.branch;
    this.report(repo, `Buscando ${branch} em ${remote}…`);
    await this.git(repo, ['fetch', '--no-tags', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`]);
    return this.branches(repo);
  }
  async resolveBranch(repo: string, value: string): Promise<{ name: string; remote?: string; remoteBranch?: string }> {
    ref.parse(value);
    const branch = (await this.branches(repo)).find(b => b.ref === value || b.name === value);
    if (!branch) throw new Error(`Ramo não encontrado: ${value}. Atualize os ramos remotos.`);
    if (!branch.remote) return { name: branch.name };
    const remotes = (await this.git(repo, ['remote'])).trim().split('\n').sort((a, b) => b.length - a.length);
    const remote = remotes.find(r => branch.name.startsWith(r + '/'));
    if (!remote) throw new Error('Remoto não encontrado.');
    return { name: branch.name.slice(remote.length + 1), remote, remoteBranch: branch.name.slice(remote.length + 1) };
  }
  async checkout(repo: string, value: string) {
    const target = await this.resolveBranch(repo, value);
    const exists = (await this.branches(repo)).some(b => !b.remote && b.name === target.name);
    if (exists && target.remote) {
      const upstream = (await this.git(repo, ['for-each-ref', '--format=%(upstream:short)', `refs/heads/${target.name}`])).trim();
      if (upstream !== `${target.remote}/${target.remoteBranch}`) throw new Error(`O ramo local ${target.name} não acompanha ${target.remote}/${target.remoteBranch}. Selecione o ramo local ou ajuste seu upstream.`);
    }
    if (!exists && target.remote) await this.git(repo, ['switch', '--track', '-c', target.name, `refs/remotes/${target.remote}/${target.remoteBranch}`]);
    else await this.git(repo, ['switch', '--', target.name]);
    return target.name;
  }
  // Avisa o aplicativo quando o pman termina (o usuário costuma estar com a janela minimizada).
  onPmanFinished?: (repo: string, error?: Error) => void;
  async runPman(repo: string) {
    try { await this.runPmanInner(repo); this.onPmanFinished?.(repo); }
    catch (error) { this.onPmanFinished?.(repo, error as Error); throw error; }
  }
  private async runPmanInner(repo: string) {
    if (!this.usePman) throw new Error('O pman está desativado em Configurações.');
    const cwd = path.join(repo, 'source');
    const source = await lstat(cwd).catch(() => null);
    if (!source?.isDirectory() || source.isSymbolicLink()) throw new Error('O ramo foi alterado, mas a pasta source não existe ou é um link. Corrija e tente a instalação novamente.');
    this.report(repo, 'Excluindo source/lib permanentemente…');
    await rm(path.join(cwd, 'lib'), { recursive: true, force: true });
    this.report(repo, 'Executando pman install -f em source…');
    if (this.pmanOverride) return this.pmanOverride(repo);
    // The shell receives only this constant command; no repository path or user text is interpolated.
    if (process.platform === 'win32') await runProcess('cmd.exe', ['/d', '/s', '/c', 'pman install -f'], cwd, s => this.report(repo, s), 15 * 60_000);
    else await runProcess('pman', ['install', '-f'], cwd, s => this.report(repo, s), 15 * 60_000);
  }
  async switchBranch(repo: string, value: string, mode: SwitchMode, install = true): Promise<SwitchResult> {
    const status = await this.ensureIdle(repo, mode === 'block');
    await this.resolveBranch(repo, value);
    let stash: string | undefined;
    if (mode === 'stash' && status.files.length) {
      await this.git(repo, ['stash', 'push', '--include-untracked', '-m', `Gerenciador de Ramos ${new Date().toISOString()}`]);
      stash = (await this.git(repo, ['rev-parse', 'refs/stash'])).trim();
      this.report(repo, `Alterações guardadas no stash ${stash}. O stash não será reaplicado automaticamente.`);
    }
    this.report(repo, 'Trocando ramo…');
    const branch = await this.checkout(repo, value);
    if (this.usePman && install) try { await this.runPman(repo); } catch (error) { throw new Error(`Ramo atual: ${branch}. Instalação falhou: ${(error as Error).message}${stash ? ` Stash preservado: ${stash}.` : ''}`); }
    return { branch, stash };
  }
  // Cria o ramo a partir da base e troca para ele pelo mesmo fluxo da troca (modo de alterações + pman).
  async createBranch(repo: string, name: string, base: string, mode: SwitchMode, publish: boolean, install = true): Promise<SwitchResult & { published: boolean }> {
    ref.parse(name); ref.parse(base);
    if (!(await this.git(repo, ['check-ref-format', '--branch', name]).then(() => true).catch(() => false))) throw new Error(`Nome de ramo inválido: ${name}.`);
    const branches = await this.branches(repo);
    if (branches.some(b => b.name === name || b.remote && b.name.slice(b.name.indexOf('/') + 1) === name)) throw new Error(`O ramo ${name} já existe. Selecione-o na lista para trocar.`);
    const start = branches.find(b => b.name === base || b.ref === base);
    if (!start) throw new Error(`Ramo de base não encontrado: ${base}.`);
    await this.ensureIdle(repo, mode === 'block');
    this.report(repo, `Criando ramo ${name} a partir de ${start.name}…`);
    await this.git(repo, ['branch', '--no-track', name, start.ref]);
    let result: SwitchResult;
    try { result = await this.switchBranch(repo, name, mode, install); }
    catch (error) {
      // Se nem chegou a trocar, o ramo recém-criado não tem nada próprio: remove para não deixar lixo.
      const current = await this.git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']).then(s => s.trim()).catch(() => '');
      if (current !== name) await this.git(repo, ['branch', '-D', name]).catch(() => {});
      throw error;
    }
    if (!publish) return { ...result, published: false };
    try { await this.push(repo); } catch (error) { throw new Error(`Ramo ${name} criado e selecionado, mas o envio para o remoto falhou: ${(error as Error).message}`); }
    return { ...result, published: true };
  }
  // Criação em lote: valida tudo antes, cria sem trocar (desfazendo se algo falhar), publica e, se pedido, troca para um deles.
  async createBranches(repo: string, items: { name: string; base: string }[], switchTo: number | null, mode: SwitchMode, publish: boolean, install = true): Promise<BatchResult> {
    if (!items.length || items.length > 4) throw new Error('Informe de 1 a 4 ramos.');
    if (switchTo !== null && !items[switchTo]) throw new Error('Ramo para trocar inválido.');
    const branches = await this.branches(repo);
    const exists = (name: string) => branches.some(b => b.name === name || b.remote && b.name.slice(b.name.indexOf('/') + 1) === name);
    const starts: string[] = [];
    for (const [index, { name, base }] of items.entries()) {
      ref.parse(name); ref.parse(base);
      if (!(await this.git(repo, ['check-ref-format', '--branch', name]).then(() => true).catch(() => false))) throw new Error(`Nome de ramo inválido: ${name}.`);
      if (exists(name)) throw new Error(`O ramo ${name} já existe.`);
      if (items.findIndex(i => i.name === name) !== index) throw new Error(`O nome ${name} foi informado mais de uma vez.`);
      const earlier = items.slice(0, index).some(i => i.name === base);
      const start = earlier ? `refs/heads/${base}` : branches.find(b => b.name === base || b.ref === base)?.ref;
      if (!start) throw new Error(`Ramo de base não encontrado para ${name}: ${base}.`);
      starts.push(start);
    }
    await this.ensureIdle(repo, switchTo !== null && mode === 'block');
    const created: string[] = [];
    try {
      for (const [index, { name, base }] of items.entries()) {
        this.report(repo, `Criando ramo ${name} a partir de ${base}…`);
        await this.git(repo, ['branch', '--no-track', name, starts[index]]); created.push(name);
      }
    } catch (error) {
      for (const name of created.reverse()) await this.git(repo, ['branch', '-D', name]).catch(() => {});
      throw new Error(`Nenhum ramo foi criado: ${(error as Error).message}`);
    }
    const published: string[] = [], failures: string[] = [];
    if (publish) {
      const remotes = (await this.git(repo, ['remote'])).trim().split('\n').filter(Boolean);
      const remote = remotes.includes('origin') ? 'origin' : remotes[0];
      if (!remote) failures.push('nenhum remoto configurado');
      else for (const name of created) {
        this.report(repo, `Enviando ${name} para ${remote}…`);
        try { await this.git(repo, ['push', '--set-upstream', '--', remote, `refs/heads/${name}:refs/heads/${name}`]); published.push(name); }
        catch (error) { failures.push(`${name}: ${(error as Error).message}`); }
      }
    }
    const result: BatchResult = { created, published, failures };
    if (switchTo === null) return result;
    try { return { ...result, ...await this.switchBranch(repo, items[switchTo].name, mode, install) }; }
    catch (error) { throw new Error(`Ramos criados: ${created.join(', ')}. A troca para ${items[switchTo].name} falhou: ${(error as Error).message}`); }
  }
  async pullRequestInfo(repo: string): Promise<PullRequestInfo> {
    const remotes = (await this.git(repo, ['remote'])).trim().split('\n').filter(Boolean);
    const remote = remotes.includes('origin') ? 'origin' : remotes[0];
    if (!remote) return { remote: null, remoteUrl: null, webUrl: null, defaultTarget: null };
    const remoteUrl = (await this.git(repo, ['config', '--get', `remote.${remote}.url`]).catch(() => '')).trim();
    const head = (await this.git(repo, ['symbolic-ref', '--quiet', '--short', `refs/remotes/${remote}/HEAD`]).catch(() => '')).trim();
    return { remote, remoteUrl: redact(remoteUrl), webUrl: azureRepoWebUrl(remoteUrl), defaultTarget: head.startsWith(remote + '/') ? head.slice(remote.length + 1) : null };
  }
  async pullRequestUrl(repo: string, source: string, target: string) { return (await this.pullRequestUrls(repo, [{ source, target }]))[0]; }
  async pullRequestCommitMessages(repo: string, remote: string, source: string, target: string) {
    ref.parse(source); ref.parse(target);
    const from = `refs/remotes/${remote}/${source}`, to = `refs/remotes/${remote}/${target}`;
    // Igual ao "Add commit messages" do Azure: só o título de cada commit, um por linha.
    const subjects = await this.git(repo, ['log', '--reverse', '--format=%s', `${to}..${from}`, '--']);
    return subjects.split('\n').map(subject => subject.trim()).filter(Boolean).map(subject => `- ${subject}`).join('\n');
  }
  // Atualiza do servidor, numa chamada só, os ramos usados nos PRs; apaga a cópia local dos que já não existem lá.
  // Devolve false quando não deu para falar com o remoto (rede, credencial, tempo esgotado).
  async fetchBranches(repo: string, remote: string, names: string[]): Promise<boolean> {
    try {
      const listed = await this.git(repo, ['ls-remote', '--heads', remote, ...names.map(name => `refs/heads/${name}`)], undefined, 30000);
      const onServer = new Set(listed.split('\n').map(line => line.split('\t')[1]?.trim() ?? '').filter(name => name.startsWith('refs/heads/')).map(name => name.slice('refs/heads/'.length)));
      for (const name of names) if (!onServer.has(name)) await this.git(repo, ['update-ref', '-d', `refs/remotes/${remote}/${name}`]).catch(() => undefined);
      const present = names.filter(name => onServer.has(name));
      if (present.length) await this.git(repo, ['fetch', '--no-tags', remote, ...present.map(name => `+refs/heads/${name}:refs/remotes/${remote}/${name}`)], undefined, 60000);
      return true;
    } catch { return false; }
  }
  // Para cada par: o ramo de origem existe (no remoto, só local ou em lugar nenhum) e quantos commits ele tem que o destino não tem.
  // fetch = false quando outra operação está em andamento: usa só o que há localmente, sem descrição (que poderia estar desatualizada).
  async prBranchInfo(repo: string, remote: string, pairs: { source: string; target: string }[], fetch = true) {
    const exists = (name: string) => this.git(repo, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`]).then(() => true).catch(() => false);
    const refOf = async (name: string) => {
      if (await exists(`refs/remotes/${remote}/${name}`)) return { state: 'remote' as const, ref: `refs/remotes/${remote}/${name}` };
      if (await exists(`refs/heads/${name}`)) return { state: 'local' as const, ref: `refs/heads/${name}` };
      return { state: 'none' as const, ref: '' };
    };
    // O destino pode ter recebido PRs concluídos no Azure desde o último fetch: sem dados frescos, não monta a descrição.
    const names = [...new Set(pairs.flatMap(({ source, target }) => { ref.parse(source); ref.parse(target); return [source, target]; }))];
    const fresh = fetch && await this.fetchBranches(repo, remote, names);
    return Promise.all(pairs.map(async ({ source, target }) => {
      ref.parse(source); ref.parse(target);
      const [from, to] = await Promise.all([refOf(source), refOf(target)]);
      let ahead: number | null = null;
      if (from.state !== 'none' && to.state !== 'none') ahead = Number((await this.git(repo, ['rev-list', '--count', `${to.ref}..${from.ref}`, '--']).catch(() => '')).trim()) || 0;
      // undefined = não foi possível ler o texto (a tela então deixa o servidor gerar na hora de criar).
      const description = fresh && from.state === 'remote' && to.state === 'remote' && ahead ? await this.pullRequestCommitMessages(repo, remote, source, target).catch(() => undefined) : undefined;
      return { source, target, sourceState: from.state, targetState: to.state, ahead, description };
    }));
  }
  // Valida todos os pares antes de devolver qualquer link: ou abre todos, ou nenhum.
  async pullRequestUrls(repo: string, pairs: { source: string; target: string }[]) {
    if (!pairs.length || pairs.length > 4) throw new Error('Informe de 1 a 4 pull requests.');
    const info = await this.pullRequestInfo(repo);
    if (!info.webUrl || !info.remote) throw new Error('O remoto deste repositório não é do Azure DevOps.');
    const short = (value: string) => value.startsWith(info.remote + '/') ? value.slice(info.remote!.length + 1) : value;
    const remoteBranches = new Set((await this.branches(repo)).filter(b => b.remote).map(b => b.name));
    const seen = new Set<string>();
    return pairs.map(({ source, target }) => {
      ref.parse(source); ref.parse(target);
      const [from, to] = [short(source), short(target)];
      if (from === to) throw new Error(`Origem e destino do pull request devem ser diferentes (${from}).`);
      if (seen.has(`${from}→${to}`)) throw new Error(`O pull request ${from} → ${to} foi informado mais de uma vez.`);
      seen.add(`${from}→${to}`);
      if (!remoteBranches.has(`${info.remote}/${from}`)) throw new Error(`O ramo ${from} ainda não está no remoto. Envie-o antes de abrir o pull request.`);
      if (!remoteBranches.has(`${info.remote}/${to}`)) throw new Error(`O ramo de destino ${to} não existe no remoto.`);
      return pullRequestCreateUrl(info.webUrl!, from, to);
    });
  }
  async log(repo: string, value: string, skip = 0): Promise<Commit[]> {
    ref.parse(value);
    const resolved = await this.git(repo, ['rev-parse', '--verify', `${value}^{commit}`]).then(s => s.trim()).catch(() => null);
    if (!resolved) return [];
    const raw = await this.git(repo, ['log', '--topo-order', '-100', `--skip=${skip}`, '--format=%H%x00%P%x00%an%x00%aI%x00%s', resolved, '--']);
    return raw.trimEnd().split('\n').filter(Boolean).map(line => {
      const [hash, parents, author, date, subject] = line.split('\0');
      return { hash, parents: parents ? parents.split(' ') : [], author, date, subject };
    });
  }
  async detail(repo: string, value: string): Promise<CommitDetail> {
    hash.parse(value);
    const [fileOutput, diff] = await Promise.all([
      this.git(repo, ['show', '--format=', '--name-only', '-z', value, '--']),
      this.git(repo, ['show', '--format=fuller', '--no-ext-diff', '--no-textconv', '--no-renames', value, '--'])
    ]);
    const files = fileOutput.split('\0').filter(Boolean);
    return { files, diff };
  }
  async commitFileDiff(repo: string, value: string, file: string): Promise<string> {
    hash.parse(value);
    if (!file || file.includes('\0')) throw new Error('Arquivo inválido.');
    return this.git(repo, ['show', '--format=fuller', '--no-ext-diff', '--no-textconv', '--no-renames', value, '--', `:(literal)${file}`]);
  }
  async workingDiff(repo: string, file: string, staged: boolean) {
    const status = await this.status(repo);
    const change = status.files.find(f => f.path === file);
    if (!change) throw new Error('Arquivo não está mais na lista de alterações.');
    if (change.index === '?') {
      const absolute = this.inside(repo, file);
      const info = await stat(absolute);
      if (info.size > 1_000_000) return 'Arquivo novo maior que 1 MB. Abra-o no editor para revisar.';
      const buffer = await readFile(absolute);
      if (buffer.includes(0)) return 'Arquivo binário novo.';
      // Monta um diff de arquivo novo para a tela mostrar como adição, com numeração.
      const lines = buffer.toString('utf8').split(/\r?\n/); if (lines[lines.length - 1] === '') lines.pop();
      return [`diff --git a/${file} b/${file}`, 'new file', '--- /dev/null', `+++ b/${file}`, `@@ -0,0 +1,${lines.length} @@`, ...lines.map(line => '+' + line)].join('\n');
    }
    return this.git(repo, ['diff', ...(staged ? ['--cached'] : []), '--no-ext-diff', '--no-textconv', '--', `:(literal)${file}`]);
  }
  async stage(repo: string, files: string[], unstage: boolean) {
    // Só o necessário: lista de arquivos e operação em andamento, em paralelo.
    const [changes, operation, hasHead] = await Promise.all([this.changes(repo), this.operation(repo), unstage ? this.head(repo).then(() => true).catch(() => false) : true]);
    if (operation) throw new Error(`Existe uma operação Git em andamento (${operation}). Conclua ou cancele manualmente.`);
    const allowed = new Set(changes.flatMap(f => [f.path, ...(f.originalPath ? [f.originalPath] : [])]));
    if (!files.length || files.some(f => !allowed.has(f))) throw new Error('Selecione arquivos presentes na lista de alterações.');
    const paths = [...new Set(files.flatMap(f => { const entry = changes.find(v => v.path === f); return [f, ...(entry?.originalPath ? [entry.originalPath] : [])]; }))];
    const literalPaths = paths.map(p => `:(literal)${p}`);
    await this.git(repo, unstage ? hasHead ? ['restore', '--staged', '--', ...literalPaths] : ['rm', '--cached', '--', ...literalPaths] : ['add', '--', ...literalPaths]);
  }
  async stageBlock(repo: string, file: string, staged: boolean, hunk: number, block: number, expectedDiff: string) {
    return this.editBlocks(repo, file, staged, [{ hunk, block }], staged ? 'unstage' : 'stage', expectedDiff);
  }
  async editBlocks(repo: string, file: string, staged: boolean, selections: BlockSelection[], action: 'stage' | 'unstage' | 'discard', expectedDiff: string) {
    if (await this.operation(repo)) throw new Error('Conclua ou cancele a operação Git antes de alterar trechos.');
    const change = (await this.changes(repo)).find(f => f.path === file);
    if (!change || change.originalPath || (staged ? change.index !== 'M' : change.worktree !== 'M')) throw new Error('A seleção por trecho está disponível para arquivos modificados.');
    if (staged && action === 'stage' || !staged && action === 'unstage') throw new Error('A ação não corresponde à aba do diff.');
    const current = await this.workingDiff(repo, file, staged);
    if (current !== expectedDiff) throw new Error('O arquivo mudou desde que o diff foi aberto. Atualize a comparação.');
    if (current.includes('\\ No newline at end of file') || current.includes('GIT binary patch')) throw new Error('Este diff exige preparar o arquivo inteiro.');
    const reverse = action !== 'stage';
    const patch = selectedBlocksPatch(current, selections, reverse);
    const flags = ['apply', '--recount', '--unidiff-zero', ...(reverse ? ['--reverse'] : [])];
    const targets = action === 'discard' ? staged ? [['--cached'], []] : [[]] : [['--cached']];
    for (const target of targets) await runGit(repo, [...flags, '--check', ...target, '-'], patch);
    for (const target of targets) await runGit(repo, [...flags, ...target, '-'], patch);
  }
  private inside(repo: string, file: string) {
    const absolute = path.resolve(repo, file);
    if (!absolute.startsWith(path.resolve(repo) + path.sep)) throw new Error('Arquivo fora do repositório.');
    return absolute;
  }
  // Arquivos novos preparados voltam a não versionados; os ainda não preparados são apagados.
  async discard(repo: string, files: string[]) {
    await this.ensureIdle(repo, false);
    const status = await this.status(repo);
    const entries = files.map(f => status.files.find(v => v.path === f));
    if (!files.length || entries.some(e => !e)) throw new Error('Selecione arquivos presentes na lista de alterações.');
    const changes = entries as FileChange[];
    const untracked = changes.filter(e => e.index === '?').map(e => this.inside(repo, e.path));
    const added = changes.filter(e => e.index === 'A');
    const tracked = changes.filter(e => e.index !== '?' && e.index !== 'A');
    const hasHead = await this.head(repo).then(() => true).catch(() => false);
    if (tracked.length) {
      const literalPaths = [...new Set(tracked.flatMap(e => [e.path, ...(e.originalPath ? [e.originalPath] : [])]))].map(p => `:(literal)${p}`);
      if (hasHead) await this.git(repo, ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...literalPaths]);
      else {
        // Sem commits ainda: tudo que está no índice é arquivo novo.
        await this.git(repo, ['rm', '--cached', '-q', '-f', '--', ...literalPaths]);
        untracked.push(...tracked.map(e => this.inside(repo, e.path)));
      }
    }
    if (added.length) {
      const literalPaths = added.map(e => `:(literal)${e.path}`);
      await this.git(repo, hasHead ? ['restore', '--staged', '--', ...literalPaths] : ['rm', '--cached', '--', ...literalPaths]);
    }
    await Promise.all(untracked.map(file => rm(file, { recursive: true, force: true })));
  }
  async prepareCommit(repo: string): Promise<CommitReview> {
    const status = await this.ensureIdle(repo, false);
    if (!status.files.some(f => f.index !== ' ' && f.index !== '?')) throw new Error('Selecione os arquivos para o commit.');
    const head = await this.head(repo).catch(() => null);
    const tree = (await this.git(repo, ['write-tree'])).trim();
    const diff = await this.git(repo, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-renames', '--']);
    const names = await this.git(repo, ['diff', '--cached', '--name-only', '-z', '--']);
    if ((await this.git(repo, ['write-tree'])).trim() !== tree || await this.head(repo).catch(() => null) !== head) throw new Error('O staging mudou durante a revisão. Abra a revisão final novamente.');
    return { tree, head, diff, files: names.split('\0').filter(Boolean) };
  }
  async commit(repo: string, message: string, review?: Pick<CommitReview, 'tree' | 'head'>) {
    if (!message.trim()) throw new Error('Informe uma mensagem para o commit.');
    const expected = review ?? await this.prepareCommit(repo);
    const current = await this.prepareCommit(repo);
    if (current.tree !== expected.tree || current.head !== expected.head) throw new Error('As alterações preparadas mudaram desde a revisão. Abra a revisão final novamente.');
    const indexPath = (await this.git(repo, ['rev-parse', '--git-path', 'index'])).trim();
    const originalIndex = path.resolve(repo, indexPath);
    const snapshotIndex = path.join(path.dirname(originalIndex), `index.ramos-${randomUUID()}`);
    await copyFile(originalIndex, snapshotIndex);
    try {
      const environment = { GIT_INDEX_FILE: snapshotIndex };
      const runSnapshot = (args: string[]) => runProcess('git', ['-c', 'core.quotepath=false', ...args], repo, undefined, 120000, undefined, environment);
      if ((await runSnapshot(['write-tree'])).trim() !== expected.tree || await this.head(repo).catch(() => null) !== expected.head) throw new Error('As alterações preparadas mudaram durante a confirmação. Abra a revisão final novamente.');
      // Hooks podem alterar o índice depois da confirmação. Este fluxo confirma exatamente a árvore revisada.
      await runSnapshot(['-c', `core.hooksPath=${snapshotIndex}.no-hooks`, 'commit', '-m', message]);
      if (await this.head(repo).then(head => this.git(repo, ['rev-parse', `${head}^{tree}`])).then(value => value.trim()) !== expected.tree) throw new Error('Um hook alterou o conteúdo do commit. Confira o último commit antes de continuar.');
    } finally { await unlink(snapshotIndex).catch(() => {}); }
  }
  async pushInfo(repo: string): Promise<{ remote: string; remoteBranch: string }> {
    const name = (await this.git(repo, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim();
    const remote = await this.git(repo, ['config', '--get', `branch.${name}.remote`]).then(s => s.trim()).catch(() => 'origin');
    const merge = await this.git(repo, ['config', '--get', `branch.${name}.merge`]).then(s => s.trim()).catch(() => `refs/heads/${name}`);
    const remotes = (await this.git(repo, ['remote'])).trim().split('\n');
    if (remote === '.' || !remotes.includes(remote) || !merge.startsWith('refs/heads/')) throw new Error('Configure um remoto e o upstream do ramo antes de enviar.');
    return { remote, remoteBranch: merge.slice('refs/heads/'.length) };
  }
  async prepareTarget(repo: string) {
    const info = await this.pushInfo(repo);
    const remoteRef = `refs/remotes/${info.remote}/${info.remoteBranch}`;
    const exists = await this.git(repo, ['rev-parse', '--verify', remoteRef]).then(() => true).catch(() => false);
    if (!exists) throw new Error('O destino precisa existir no remoto. Crie/envie o ramo antes de iniciar a sequência.');
    const [ahead, behind] = (await this.git(repo, ['rev-list', '--left-right', '--count', `HEAD...${remoteRef}`])).trim().split(/\s+/).map(Number);
    if (ahead) throw new Error('O destino tem commits locais ainda não enviados ou divergiu do remoto. Revise e envie esses commits antes do cherry-pick automático.');
    if (behind) await this.git(repo, ['merge', '--ff-only', remoteRef]);
    return info;
  }
  async push(repo: string, info?: { remote: string; remoteBranch: string }) {
    await this.ensureIdle(repo, false);
    const destination = info ?? await this.pushInfo(repo);
    this.report(repo, `Enviando para ${destination.remote}/${destination.remoteBranch}…`);
    await this.git(repo, ['push', '--set-upstream', '--', destination.remote, `HEAD:refs/heads/${destination.remoteBranch}`]);
  }
}
