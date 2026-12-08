import { describe, expect, it } from 'vitest';
import { GitService } from '../electron/services/gitService';
import { azureGate, prBranchProblem, withAzureCommits, type PrBranchInfo } from '../src/models/prBranch';
import path from 'node:path';
import { change, fixture, git } from './helpers';

const info = (patch: Partial<PrBranchInfo>): PrBranchInfo => ({ source: 'feature', target: 'dev', sourceState: 'remote', targetState: 'remote', ahead: 2, ...patch });

describe('verificação dos ramos do pull request', () => {
  it('ramo que não existe em lugar nenhum', () => {
    expect(prBranchProblem(info({ sourceState: 'none', ahead: null }))?.error).toContain('não existe');
  });
  it('ramo sem nenhum commit novo em relação ao destino', () => {
    expect(prBranchProblem(info({ ahead: 0 }))?.error).toContain('não tem nenhum commit');
    expect(prBranchProblem(info({ sourceState: 'local', ahead: 0 }))?.error).toContain('não tem nenhum commit');
  });
  it('ramo só local com commits: sem erro, informa quantos faltam enviar', () => {
    expect(prBranchProblem(info({ sourceState: 'local', ahead: 3 }))).toEqual({ error: '', toPush: 3 });
  });
  it('ramo publicado com commits ou sem informação: sem problema', () => {
    expect(prBranchProblem(info({}))).toBeNull();
    expect(prBranchProblem(undefined)).toBeNull();
  });

  it('git: distingue ramo publicado, só local, vazio e inexistente', async () => {
    const { repo, source } = await fixture();
    const service = new GitService();
    // vazio: criado do dev e publicado, sem commit próprio
    await git(repo, 'switch', '-c', 'vazio', 'origin/dev'); await git(repo, 'push', '-u', 'origin', 'vazio');
    // só local, com 1 commit
    await git(repo, 'switch', '-c', 'so-local', 'origin/dev'); await change(repo, 'local.txt', 'x\n', 'Commit local');
    const result = await service.prBranchInfo(repo, 'origin', [
      { source, target: 'dev' }, { source: 'vazio', target: 'dev' }, { source: 'so-local', target: 'dev' }, { source: 'nao-existe', target: 'dev' }
    ]);
    const by = Object.fromEntries(result.map(item => [item.source, item]));
    expect(by[source]).toMatchObject({ sourceState: 'remote', targetState: 'remote', ahead: 2 });
    expect(by.vazio).toMatchObject({ sourceState: 'remote', ahead: 0 });
    expect(by['so-local']).toMatchObject({ sourceState: 'local', ahead: 1 });
    expect(by['nao-existe']).toMatchObject({ sourceState: 'none', ahead: null });
  });
  it('git: busca o remoto antes de contar e descrever, ignorando commits que o destino já recebeu no servidor', async () => {
    const { root, repo, remote, source } = await fixture();
    // Outro colega leva a primeira alteração para o dev direto no servidor (como um PR concluído no Azure).
    const other = path.join(root, 'outro'); await git(root, 'clone', remote, other);
    await git(other, 'config', 'user.name', 'Outro'); await git(other, 'config', 'user.email', 'outro@example.invalid');
    await git(other, 'switch', 'dev'); await git(other, 'merge', '--no-ff', '-m', 'Merged PR 1: Primeira', `origin/${source}~1`); await git(other, 'push', 'origin', 'dev');
    const [item] = await new GitService().prBranchInfo(repo, 'origin', [{ source, target: 'dev' }]);
    expect(item.ahead).toBe(1);
    expect(item.description).toBe('- Segunda alteração');
  });
  it('git: descrição igual ao "Add commit messages" do Azure: só o título de cada commit, um por linha', async () => {
    const { repo, source } = await fixture();
    await git(repo, 'switch', source); await change(repo, 'body.txt', 'x\n', 'Terceira alteração\n\nCorpo longo que o Azure não mostra.');
    await git(repo, 'push', 'origin', source);
    const [item] = await new GitService().prBranchInfo(repo, 'origin', [{ source, target: 'dev' }]);
    expect(item.description).toBe('- Primeira alteração\n- Segunda alteração\n- Terceira alteração');
  });
  it('git: ramo apagado no servidor deixa de aparecer como publicado', async () => {
    const { repo } = await fixture();
    await git(repo, 'push', 'origin', '--delete', 'release'); await git(repo, 'update-ref', 'refs/remotes/origin/release', 'refs/remotes/origin/dev');
    await git(repo, 'branch', '-D', 'release');
    const [item] = await new GitService().prBranchInfo(repo, 'origin', [{ source: 'release', target: 'dev' }]);
    expect(item.sourceState).toBe('none');
  });
  it('git: sem acesso ao remoto, conta pelo que há localmente e não monta descrição desatualizada', async () => {
    const { root, repo, source } = await fixture();
    await git(repo, 'remote', 'set-url', 'origin', path.join(root, 'nao-existe.git'));
    const [item] = await new GitService().prBranchInfo(repo, 'origin', [{ source, target: 'dev' }]);
    expect(item).toMatchObject({ sourceState: 'remote', ahead: 2 });
    expect(item.description).toBeUndefined();
  });
});

describe('junta a resposta do Azure com o que há localmente', () => {
  const local = (patch: Partial<PrBranchInfo>): PrBranchInfo => ({ source: 'feature', target: 'dev', sourceState: 'remote', targetState: 'remote', ahead: 5, ...patch });
  it('com o Azure respondendo, usa a contagem e o texto dele (os ramos existem no servidor)', () => {
    expect(withAzureCommits([local({ sourceState: 'none', ahead: null })], [{ ahead: 2, description: '- A\n- B' }])).toEqual([
      { source: 'feature', target: 'dev', sourceState: 'remote', targetState: 'remote', ahead: 2, description: '- A\n- B' }
    ]);
  });
  it('sem commits no Azure, ahead 0 e sem descrição', () => {
    expect(withAzureCommits([local({})], [{ ahead: 0, description: '' }])?.[0]).toMatchObject({ ahead: 0, description: undefined });
  });
  it('ramo que parecia só local mas o Azure conhece: vale o Azure (já está publicado)', () => {
    expect(withAzureCommits([local({ sourceState: 'local', ahead: 3 })], [{ ahead: 1, description: '- A' }])?.[0]).toMatchObject({ sourceState: 'remote', ahead: 1, description: '- A' });
  });
  it('ramo só local: o Azure não o conhece e vale o cálculo local', () => {
    expect(withAzureCommits([local({ sourceState: 'local', ahead: 1 })], [null])).toEqual([local({ sourceState: 'local', ahead: 1 })]);
  });
  it('Azure falhou para um ramo publicado: precisa do caminho pelo git', () => {
    expect(withAzureCommits([local({}), local({ target: 'main' })], [{ ahead: 1, description: '- A' }, null])).toBeNull();
  });
});

describe('pausa nas consultas ao Azure depois de uma falha de rede', () => {
  it('fica 2 minutos sem tentar o Azure e depois tenta de novo', () => {
    let now = 0; const gate = azureGate(() => now);
    expect(gate.available()).toBe(true);
    gate.failed(); expect(gate.available()).toBe(false);
    now = 119_000; expect(gate.available()).toBe(false);
    now = 121_000; expect(gate.available()).toBe(true);
  });
});
