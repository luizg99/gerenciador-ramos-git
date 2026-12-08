import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { ChaveRecusadaError, FalhaTemporariaError, type EntradaResumo } from '../electron/services/anthropicClient';
import { ResumosCache } from '../electron/services/resumosCache';
import { gerarZip, processarLote, type DepsLote, type Progresso } from '../electron/services/resumos';
import type { ResumoLlm } from '../src/models/resumos/exportacao';

const issueJira = (key: string, extra: Record<string, unknown> = {}) => ({
  key,
  fields: { summary: `#Rotina 316 - Erro ${key}`, issuetype: { name: 'Manutenção' }, status: { name: 'Fechado' }, created: '2026-11-01', updated: '2026-11-02', description: 'Ao salvar ocorre erro.', comment: { comments: [{ author: { displayName: 'Dev' }, body: 'Ajustei a validação.' }] }, ...extra }
});
const jiraCom = (falham: string[] = [], extras: Record<string, Record<string, unknown>> = {}) => async (caminho: string): Promise<unknown> => {
  if (caminho === '/rest/api/2/field') return [];
  const key = /issue\/([A-Z]+-\d+)/.exec(caminho)![1];
  if (falham.includes(key)) throw new Error('Jira respondeu HTTP 404');
  return issueJira(key, extras[key]);
};
const llm = (entrada: EntradaResumo): ResumoLlm => ({ key: entrada.chave, rotina_principal: entrada.rotina.rotina_principal, rotinas: entrada.rotina.rotinas, titulo_curto: `Resumo ${entrada.chave}`, problema: 'p', solucao_entregue: 's', tipo: 'Manutenção', confianca: 'alta', campos_usados: ['descricao'] });
const esperaSemDelay = (registro: number[] = []) => async (ms: number) => { registro.push(ms); };

async function deps(extra: Partial<DepsLote> = {}): Promise<DepsLote> {
  const pasta = await mkdtemp(path.join(os.tmpdir(), 'resumos-'));
  return { get: jiraCom(), resumir: async e => llm(e), cache: new ResumosCache(path.join(pasta, 'cache.json')), modelo: 'm', ignorarRegressivo: true, reprocessar: false, versaoPrompt: 'v1', onProgresso: () => {}, esperar: esperaSemDelay(), ...extra };
}
const chaves = (n: number) => Array.from({ length: n }, (_, i) => `DDVENDAS-${100 + i}`);

describe('processarLote', () => {
  it('um erro isolado não interrompe o lote e os resumos seguem a ordem das chaves', async () => {
    const d = await deps({ get: jiraCom(['DDVENDAS-103']) });
    const r = await processarLote(chaves(7), d);
    expect(r.resumos.map(x => x.key)).toEqual(chaves(7).filter(k => k !== 'DDVENDAS-103'));
    expect(r.erros).toEqual([{ key: 'DDVENDAS-103', mensagem: 'Jira respondeu HTTP 404' }]);
  });
  it('processa no máximo 5 issues ao mesmo tempo e informa o progresso', async () => {
    let ativos = 0, pico = 0;
    const progresso: Progresso[] = [];
    const d = await deps({ resumir: async e => { ativos++; pico = Math.max(pico, ativos); await new Promise(r => setTimeout(r, 5)); ativos--; return llm(e); }, onProgresso: p => progresso.push({ ...p }) });
    await processarLote(chaves(12), d);
    expect(pico).toBeLessThanOrEqual(5);
    expect(pico).toBeGreaterThan(1);
    expect(progresso.at(-1)).toMatchObject({ total: 12, feitas: 12, erros: 0 });
  });
  it('tenta de novo falhas temporárias com espera 1 s, 2 s e desiste na terceira', async () => {
    const esperas: number[] = [];
    let chamadas = 0;
    const d1 = await deps({ resumir: async e => { if (++chamadas < 3) throw new FalhaTemporariaError('x'); return llm(e); }, esperar: esperaSemDelay(esperas) });
    const ok = await processarLote(['DDVENDAS-1'], d1);
    expect(ok.resumos).toHaveLength(1);
    expect(esperas).toEqual([1000, 2000]);
    let tentativas = 0;
    const d2 = await deps({ resumir: async () => { tentativas++; throw new FalhaTemporariaError('Falha temporária ao falar com a Anthropic.'); } });
    const falha = await processarLote(['DDVENDAS-2'], d2);
    expect(tentativas).toBe(3);
    expect(falha.erros).toEqual([{ key: 'DDVENDAS-2', mensagem: 'Falha temporária ao falar com a Anthropic.' }]);
  });
  it('chave recusada interrompe o lote com um único erro e não chama o modelo para as demais', async () => {
    let chamadas = 0;
    const d = await deps({ concorrencia: 1, resumir: async () => { chamadas++; throw new ChaveRecusadaError('A Anthropic recusou a chave de API.'); } });
    const r = await processarLote(chaves(4), d);
    expect(chamadas).toBe(1);
    expect(r.erros).toHaveLength(1);
    expect(r.erros[0].mensagem).toContain('recusou a chave');
    expect(r.resumos).toEqual([]);
  });
  it('usa o cache por (key, updated, prompt) e Reprocessar força nova chamada', async () => {
    let chamadas = 0;
    const base = await deps({ resumir: async e => { chamadas++; return llm(e); } });
    await processarLote(['DDVENDAS-1'], base);
    await processarLote(['DDVENDAS-1'], base);
    expect(chamadas).toBe(1);
    await processarLote(['DDVENDAS-1'], { ...base, reprocessar: true });
    expect(chamadas).toBe(2);
    await processarLote(['DDVENDAS-1'], { ...base, versaoPrompt: 'v2' });
    expect(chamadas).toBe(3);
  });
  it('aproveita o resumo salvo antes da escolha de modelo (versão sem modelo) quando informada como legada', async () => {
    let chamadas = 0;
    const base = await deps({ resumir: async e => { chamadas++; return llm(e); } });
    await processarLote(['DDVENDAS-1'], base);
    await processarLote(['DDVENDAS-1'], { ...base, versaoPrompt: 'v1@claude-sonnet-5-5', versaoLegada: 'v1' });
    expect(chamadas).toBe(1);
    await processarLote(['DDVENDAS-1'], { ...base, versaoPrompt: 'v1@claude-opus-5-5' });
    expect(chamadas).toBe(2);
  });
  it('edição manual sobrevive a um novo lote sem Reprocessar', async () => {
    const d = await deps();
    const primeiro = await processarLote(['DDVENDAS-1'], d);
    await d.cache.editar('DDVENDAS-1', { ...primeiro.resumos[0], titulo_curto: 'Título editado' });
    const segundo = await processarLote(['DDVENDAS-1'], d);
    expect(segundo.resumos[0].titulo_curto).toBe('Título editado');
  });
  it('ignora issues "Regressivo" quando configurado', async () => {
    const d = await deps({ get: async c => c === '/rest/api/2/field' ? [] : { key: 'DDVENDAS-5', fields: { summary: 'Regressivo - Sprint 10', issuetype: { name: 'Teste' }, status: { name: 'Fechado' }, updated: 'u' } } });
    const r = await processarLote(['DDVENDAS-5'], d);
    expect(r.ignoradas).toEqual(['DDVENDAS-5']);
    expect(r.resumos).toEqual([]);
    const sem = await processarLote(['DDVENDAS-5'], { ...d, ignorarRegressivo: false });
    expect(sem.resumos).toHaveLength(1);
  });
  it('o texto enviado ao modelo não tem dados pessoais nem ruído da esteira/Zendesk e as versões do CI são extraídas', async () => {
    let enviado: EntradaResumo | undefined;
    const extras = { 'DDVENDAS-7': { description: 'Cliente 12.345.678/0001-90 contato a@b.com.', comment: { comments: [
      { author: { displayName: 'Dev' }, body: 'Corrigido o cálculo do imposto.' },
      { author: { displayName: 'Bot' }, body: 'Esteira de Integração Contínua\nRepositório: vendas\nVersão: 1.2.3\nBranch: main' },
      { author: { displayName: 'Suporte' }, body: 'Prezado cliente, Estimamos que o prazo de entrega será de 5 dias.' }
    ] } } };
    const d = await deps({ get: jiraCom([], extras), resumir: async e => { enviado = e; return llm(e); } });
    const r = await processarLote(['DDVENDAS-7'], d);
    for (const texto of [enviado!.textoLimpo, r.resumos[0].texto_limpo]) {
      expect(texto).toContain('Corrigido o cálculo do imposto.');
      expect(texto).not.toMatch(/12\.345\.678|a@b\.com|Esteira|Prezado cliente/);
    }
    expect(r.resumos[0].versoes_ci).toEqual([{ repositorio: 'vendas', versao: '1.2.3', branch: 'main' }]);
    expect(r.resumos[0].ultima_versao_por_branch).toEqual({ main: '1.2.3' });
  });
});

describe('gerarZip', () => {
  it('inclui JSON e Markdown, e erros.txt só quando há erros', async () => {
    const d = await deps();
    const ok = await processarLote(chaves(2), d);
    const sem = unzipSync(gerarZip(ok, { data: '2026-12-01', versaoPrompt: 'v1' }));
    expect(Object.keys(sem).sort()).toEqual(['resumos_sem_sprint.json', 'resumos_sem_sprint.md']);
    const json = JSON.parse(strFromU8(sem['resumos_sem_sprint.json']));
    expect(json.metadados).toMatchObject({ data_exportacao: '2026-12-01', quantidade_issues: 2, quantidade_erros: 0, versao_prompt: 'v1' });
    const com = unzipSync(gerarZip({ ...ok, erros: [{ key: 'DDVENDAS-9', mensagem: 'falhou' }] }, { data: '2026-12-01', versaoPrompt: 'v1' }));
    expect(Object.keys(com)).toContain('erros.txt');
    expect(strFromU8(com['erros.txt'])).toBe('DDVENDAS-9: falhou\n');
  });
});

describe('ResumosCache.remover', () => {
  it('descarta a entrada para a issue ser refeita no próximo lote', async () => {
    let chamadas = 0;
    const d = await deps({ resumir: async e => { chamadas++; return llm(e); } });
    await processarLote(['DDVENDAS-1'], d);
    await d.cache.remover('DDVENDAS-1');
    await processarLote(['DDVENDAS-1'], d);
    expect(chamadas).toBe(2);
  });
});
