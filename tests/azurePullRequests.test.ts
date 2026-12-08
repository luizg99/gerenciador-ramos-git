import { describe, expect, it, vi } from 'vitest';
import { AzureIndisponivel, AzurePullRequests } from '../electron/services/azurePullRequests';
const webUrl = 'https://totvstfs.visualstudio.com/Linha-Winthor/_git/VA41-PCSIS4139';
const info = { webUrl, remote: 'origin', remoteUrl: webUrl, defaultTarget: 'master' };
const pull = (target: string, id: number) => ({ pullRequestId: id, sourceRefName: 'refs/heads/hotfix/DDVENDAS-61611', targetRefName: `refs/heads/${target}`, status: 'active' });
describe('Consulta automática de PRs Azure', () => {
  it('cria três PRs por POST com descrição dos commits e reutiliza os existentes ao repetir', async () => {
    const saved = new Map<string, any>(); const bodies: any[] = [];
    const request = vi.fn<typeof fetch>(async (input, options) => {
      const url = new URL(String(input));
      if (options?.method === 'POST') {
        const body = JSON.parse(String(options.body)); bodies.push(body);
        const created = { ...body, pullRequestId: 870183 + saved.size, status: 'active' };
        saved.set(body.targetRefName, created); return Response.json(created, { status: 201 });
      }
      const existing = saved.get(url.searchParams.get('searchCriteria.targetRefName')!);
      return Response.json({ value: existing ? [existing] : [] });
    });
    const service = new AzurePullRequests(async () => 'token', request);
    const pairs = ['support/37', 'master', 'release'].map(target => ({ source: 'hotfix/DDVENDAS-61611', target }));
    const describe = vi.fn(async (_source: string, target: string) => `- Correção para ${target}\n  Corpo completo do commit`);
    const first = await service.create('repo', info, pairs, describe);
    expect(first.error).toBeUndefined(); expect(first.prs).toHaveLength(3);
    expect(first.prs.every(pr => pr.created && /\/pullrequest\/\d+$/.test(pr.url))).toBe(true);
    expect(bodies.map(body => body.description)).toEqual(pairs.map(pair => `- Correção para ${pair.target}\n  Corpo completo do commit`));
    expect(bodies.every(body => body.sourceRefName === 'refs/heads/hotfix/DDVENDAS-61611' && body.isDraft === false)).toBe(true);
    const again = await service.create('repo', info, pairs, describe);
    expect(again.prs.every(pr => !pr.created)).toBe(true); expect(bodies).toHaveLength(3);
    expect(describe).toHaveBeenCalledTimes(3);
  });
  it('usa o texto editado pelo usuário (inclusive vazio) no lugar das mensagens dos commits', async () => {
    const bodies: any[] = [];
    const request = vi.fn<typeof fetch>(async (_input, options) => {
      if (options?.method !== 'POST') return Response.json({ value: [] });
      const body = JSON.parse(String(options.body)); bodies.push(body);
      return Response.json({ ...body, pullRequestId: bodies.length });
    });
    const describe = vi.fn(async () => '- Commit gerado');
    const pairs = ['main', 'dev', 'release'].map(target => ({ source: 'feature', target }));
    await new AzurePullRequests(async () => 'token', request).create('repo', info, pairs, describe, ['Texto curto', '', null]);
    expect(bodies.map(body => body.description)).toEqual(['Texto curto', '', '- Commit gerado']);
    expect(describe).toHaveBeenCalledTimes(1);
  });
  it('recusa descrição acima de 4.000 caracteres antes de criar e textos de sobra', async () => {
    const request = vi.fn<typeof fetch>(async () => Response.json({ value: [] }));
    const service = new AzurePullRequests(async () => 'token', request);
    const pair = [{ source: 'feature', target: 'main' }];
    await expect(service.create('repo', info, pair, async () => 'x', ['y'.repeat(4001)])).rejects.toThrow('A descrição de feature → main passa do limite');
    await expect(service.create('repo', info, pair, async () => 'x'.repeat(4001))).rejects.toThrow('As mensagens dos commits');
    await expect(service.create('repo', info, pair, async () => 'x', ['a', 'b'])).rejects.toThrow('Textos de descrição demais');
    expect(request.mock.calls.every(([, options]) => options?.method !== 'POST')).toBe(true);
  });
  it('preserva resultados parciais e interrompe o lote após falha', async () => {
    let writes = 0;
    const request = vi.fn<typeof fetch>(async (_input, options) => {
      if (options?.method !== 'POST') return Response.json({ value: [] });
      writes++;
      if (writes === 2) return new Response('private error', { status: 403 });
      return Response.json({ ...JSON.parse(String(options.body)), pullRequestId: 1 });
    });
    const result = await new AzurePullRequests(async () => 'secret', request).create('repo', info, ['main', 'dev', 'release'].map(target => ({ source: 'feature', target })), async () => '- Commit');
    expect(result.prs).toHaveLength(1); expect(result.prs[0].target).toBe('main');
    expect(result.error).toContain('feature → dev'); expect(result.error).not.toContain('private'); expect(writes).toBe(2);
  });
  it('valida todas as descrições antes de criar qualquer PR', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ value: [] }));
    // Each response is consumed once.
    request.mockImplementation(async () => Response.json({ value: [] }));
    await expect(new AzurePullRequests(async () => 'token', request).create('repo', info, [{ source: 'feature', target: 'main' }, { source: 'feature', target: 'dev' }], async (_source, target) => target === 'dev' ? '' : '- Commit')).rejects.toThrow('Não há commits');
    expect(request.mock.calls.every(([, options]) => options?.method === 'GET')).toBe(true);
  });
  it('busca pelo par exato e usa o ID real na URL do PR, sem devolver credenciais', async () => {
    const authorize = vi.fn(async () => 'Bearer secret');
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ value: [pull('support/37', 870183)] })).mockResolvedValueOnce(Response.json({ value: [pull('master', 870188)] }));
    const result = await new AzurePullRequests(authorize, request).find('repo', info, [{ source: 'origin/hotfix/DDVENDAS-61611', target: 'origin/support/37' }, { source: 'hotfix/DDVENDAS-61611', target: 'master' }]);
    expect(result).toEqual([{ source: 'hotfix/DDVENDAS-61611', target: 'support/37', url: `${webUrl}/pullrequest/870183` }, { source: 'hotfix/DDVENDAS-61611', target: 'master', url: `${webUrl}/pullrequest/870188` }]);
    const [url, options] = request.mock.calls[0];
    expect(String(url).split('?')[0]).toBe('https://totvstfs.visualstudio.com/Linha-Winthor/_apis/git/repositories/VA41-PCSIS4139/pullrequests');
    expect(new URL(String(url)).searchParams.get('searchCriteria.sourceRefName')).toBe('refs/heads/hotfix/DDVENDAS-61611');
    expect(new URL(String(url)).searchParams.get('searchCriteria.targetRefName')).toBe('refs/heads/support/37');
    expect(options?.redirect).toBe('manual'); expect(options?.headers).toEqual({ Authorization: 'Bearer secret', Accept: 'application/json' });
    expect(authorize).toHaveBeenCalledTimes(1); expect(JSON.stringify(result)).not.toContain('secret');
  });
  it.each([
    { value: [], error: 'ainda não encontrado' },
    { value: [pull('master', 1), pull('master', 2)], error: 'mais de um PR ativo' },
    { value: [{ ...pull('master', 1), status: 'completed' }], error: 'ainda não encontrado' },
    { value: [pull('outro', 1)], error: 'ainda não encontrado' }
  ])('não escolhe PR ausente, ambíguo ou de outro destino ($error)', async ({ value, error }) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ value }));
    await expect(new AzurePullRequests(async () => 'token', request).find('repo', info, [{ source: 'hotfix/DDVENDAS-61611', target: 'master' }])).rejects.toThrow(error);
  });
  it.each([401, 403, 302, 500])('retorna falha HTTP %i sem expor o corpo ou credencial', async status => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('secret-body', { status }));
    const promise = new AzurePullRequests(async () => 'secret-token', request).find('repo', info, [{ source: 'hotfix/DDVENDAS-61611', target: 'master' }]);
    await expect(promise).rejects.not.toThrow('secret');
  });
  it('trata falha de rede e respostas não JSON', async () => {
    for (const request of [vi.fn<typeof fetch>().mockRejectedValue(new Error('secret request')), vi.fn<typeof fetch>().mockResolvedValue(new Response('<html>Login</html>'))]) {
      await expect(new AzurePullRequests(async () => 'secret-token', request).find('repo', info, [{ source: 'hotfix/DDVENDAS-61611', target: 'master' }])).rejects.not.toThrow('secret');
    }
  });
});

describe('Commits da origem que faltam no destino, pela API do Azure', () => {
  // Responde como o Azure: refs (filtro por prefixo, sem diferenciar maiúsculas, com o commit da ponta), lista de commits e commit completo.
  // commits = os da origem que faltam no destino (o primeiro é a ponta da origem). Em qual ordem de parâmetros o Azure
  // devolve essa lista não está claro na documentação: 'compare' = os do compareVersion que faltam no itemVersion; 'item' = o contrário.
  const azure = (commits: { commitId: string; comment: string; commentTruncated?: boolean }[], full: Record<string, string> = {}, branches = ['feature/x', 'dev'], mode: 'compare' | 'item' = 'compare') =>
    vi.fn<typeof fetch>(async input => {
      const url = new URL(String(input));
      const tips: Record<string, string> = { 'feature/x': commits[0]?.commitId ?? 'base', dev: 't1' };
      if (url.pathname.endsWith('/refs')) {
        const prefix = 'refs/' + url.searchParams.get('filter')!.toLowerCase();
        return Response.json({ value: branches.map(name => ({ name: `refs/heads/${name}`, objectId: tips[name] ?? 'zzz' })).filter(ref => ref.name.toLowerCase().startsWith(prefix)) });
      }
      const one = /\/commits\/([^/]+)$/.exec(url.pathname);
      if (one) return Response.json({ commitId: one[1], comment: full[one[1]] });
      const item = url.searchParams.get('searchCriteria.itemVersion.version'), compare = url.searchParams.get('searchCriteria.compareVersion.version');
      const newer = mode === 'compare' ? compare : item;
      const value = newer === 'feature/x' ? commits : [{ commitId: 't1', comment: 'Merged PR 1: commit do destino' }];
      return Response.json({ count: value.length, value });
    });
  for (const mode of ['compare', 'item'] as const) {
    it(`devolve os commits da origem (não os do destino), do mais antigo ao mais novo, seja qual for a ordem que o Azure usa (${mode})`, async () => {
      const request = azure([{ commitId: 'b', comment: 'Segundo commit\n\nCorpo longo' }, { commitId: 'a', comment: 'Primeiro commit' }], {}, undefined, mode);
      const result = await new AzurePullRequests(async () => 'Bearer token', request).commitTitles('repo', info, 'feature/x', 'dev');
      expect(result).toEqual({ ahead: 2, description: '- Primeiro commit\n- Segundo commit' });
      const url = request.mock.calls.map(call => new URL(String(call[0]))).find(item => item.pathname.endsWith('/commits'))!;
      expect(url.pathname).toContain('/_apis/git/repositories/VA41-PCSIS4139/commits');
      expect(url.searchParams.get('searchCriteria.itemVersion.versionType')).toBe('branch');
      expect(url.searchParams.get('searchCriteria.compareVersion.versionType')).toBe('branch');
    });
  }
  it('lista vazia ou sem a ponta da origem não é confiável: falha para o app conferir pelo git', async () => {
    await expect(new AzurePullRequests(async () => 'Bearer token', azure([])).commitTitles('repo', info, 'feature/x', 'dev')).rejects.toThrow();
  });
  it('título em mais de uma linha vira uma linha só, como o %s do git', async () => {
    const request = azure([{ commitId: 'a', comment: 'Corrige X\ne também Y\n\ncorpo' }]);
    expect((await new AzurePullRequests(async () => 'Bearer token', request).commitTitles('repo', info, 'feature/x', 'dev')).description).toBe('- Corrige X e também Y');
  });
  it('mensagem cortada pelo Azure antes do fim do título busca o commit completo', async () => {
    const longo = 'Título muito longo '.repeat(10).trim();
    const request = azure([{ commitId: 'a', comment: longo.slice(0, 100), commentTruncated: true }], { a: `${longo}\n\ncorpo` });
    expect((await new AzurePullRequests(async () => 'Bearer token', request).commitTitles('repo', info, 'feature/x', 'dev')).description).toBe(`- ${longo}`);
  });
  it('nome com maiúsculas diferentes do ramo real não conta como existente no servidor', async () => {
    const request = azure([{ commitId: 'a', comment: 'X' }]);
    await expect(new AzurePullRequests(async () => 'Bearer token', request).commitTitles('repo', info, 'Feature/X', 'dev')).rejects.toThrow();
  });
  it('pede a credencial uma vez só para vários pares', async () => {
    const authorization = vi.fn(async () => 'Bearer token');
    const service = new AzurePullRequests(authorization, azure([{ commitId: 'a', comment: 'X' }]));
    await Promise.all([service.commitTitles('repo', info, 'feature/x', 'dev'), service.commitTitles('repo', info, 'feature/x', 'dev')]);
    expect(authorization).toHaveBeenCalledTimes(1);
  });
  it('falha de rede ou de autenticação é marcada como Azure indisponível; ramo inexistente não', async () => {
    const offline = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));
    await expect(new AzurePullRequests(async () => 'Bearer token', offline).commitTitles('repo', info, 'feature/x', 'dev')).rejects.toBeInstanceOf(AzureIndisponivel);
    const denied = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 401 }));
    await expect(new AzurePullRequests(async () => 'Bearer token', denied).commitTitles('repo', info, 'feature/x', 'dev')).rejects.toBeInstanceOf(AzureIndisponivel);
    const missing = azure([], {}, ['dev']);
    const error = await new AzurePullRequests(async () => 'Bearer token', missing).commitTitles('repo', info, 'so-local', 'dev').catch(e => e);
    expect(error).toBeInstanceOf(Error); expect(error).not.toBeInstanceOf(AzureIndisponivel);
  });
});
