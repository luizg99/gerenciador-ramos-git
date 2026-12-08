import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ChaveRecusadaError, FalhaTemporariaError, RecusaError, carregarPrompt, escolherChave, resumirIssue, type CriarMensagem } from '../electron/services/anthropicClient';

const entrada = { chave: 'DDVENDAS-64527', textoLimpo: 'Problema: erro ao salvar pedido. Ajuste: validação corrigida.', campos: { Produto: 'Vendas' }, rotina: { rotina_principal: '316', rotinas: ['316'] } };
const saida = { key: 'DDVENDAS-64527', rotina_principal: '999', rotinas: ['999'], titulo_curto: 'Erro ao salvar pedido', problema: 'Pedido não salvava.', solucao_entregue: 'Validação corrigida.', tipo: 'Manutenção', confianca: 'alta', campos_usados: ['descricao'] };
const resposta = (texto: string, stop_reason = 'end_turn') => ({ stop_reason, content: [{ type: 'text', text: texto }] });
const opcoes = (criar: CriarMensagem) => ({ apiKey: 'sk-ant-segredo-123', modelo: 'claude-sonnet-5-5', criarMensagem: criar });

describe('resumirIssue', () => {
  it('devolve o resumo validado e impõe a rotina calculada pelo código', async () => {
    const r = await resumirIssue(entrada, opcoes(async () => resposta(JSON.stringify(saida))));
    expect(r.titulo_curto).toBe('Erro ao salvar pedido');
    expect(r.rotina_principal).toBe('316');
    expect(r.rotinas).toEqual(['316']);
    expect(r.key).toBe('DDVENDAS-64527');
  });
  it('envia modelo, texto limpo e esquema estruturado, sem chave de API, sem tool_choice e sem desligar o thinking', async () => {
    let enviado: Record<string, unknown> = {};
    await resumirIssue(entrada, opcoes(async params => { enviado = params as unknown as Record<string, unknown>; return resposta(JSON.stringify(saida)); }));
    const corpo = JSON.stringify(enviado);
    expect(enviado.model).toBe('claude-sonnet-5-5');
    expect(enviado.max_tokens as number).toBeGreaterThanOrEqual(16000); // o thinking adaptativo gasta tokens do mesmo limite
    expect(corpo).toContain('erro ao salvar pedido');
    expect(corpo).not.toContain('sk-ant-segredo-123');
    expect(corpo).not.toContain('tool_choice');
    expect(corpo).not.toContain('"disabled"');
    expect((enviado.output_config as { format: { type: string } }).format.type).toBe('json_schema');
  });
  it('401 e 403 viram ChaveRecusadaError sem vazar a chave', async () => {
    for (const status of [401, 403]) {
      const erro = await resumirIssue(entrada, opcoes(async () => { throw Object.assign(new Error('x sk-ant-segredo-123'), { status }); })).catch(e => e);
      expect(erro).toBeInstanceOf(ChaveRecusadaError);
      expect(String(erro.message)).not.toContain('sk-ant-segredo-123');
    }
  });
  it('429, 5xx e falha de conexão viram FalhaTemporariaError', async () => {
    for (const falha of [Object.assign(new Error('limite'), { status: 429 }), Object.assign(new Error('x'), { status: 500 }), new Error('socket')]) {
      await expect(resumirIssue(entrada, opcoes(async () => { throw falha; }))).rejects.toBeInstanceOf(FalhaTemporariaError);
    }
  });
  it('JSON inválido ou fora do esquema viram FalhaTemporariaError', async () => {
    await expect(resumirIssue(entrada, opcoes(async () => resposta('não é json')))).rejects.toBeInstanceOf(FalhaTemporariaError);
    await expect(resumirIssue(entrada, opcoes(async () => resposta(JSON.stringify({ ...saida, titulo_curto: 'a'.repeat(91) }))))).rejects.toBeInstanceOf(FalhaTemporariaError);
  });
  it('recusa do modelo vira RecusaError, sem retry', async () => {
    await expect(resumirIssue(entrada, opcoes(async () => resposta('', 'refusal')))).rejects.toBeInstanceOf(RecusaError);
  });
});

describe('escolherChave', () => {
  it('a variável de ambiente vence a chave guardada; vazia é ignorada', () => {
    expect(escolherChave('env', 'guardada')).toBe('env');
    expect(escolherChave('  ', 'guardada')).toBe('guardada');
    expect(escolherChave(undefined, null)).toBeNull();
  });
});

describe('carregarPrompt', () => {
  it('usa o prompt empacotado e aceita um arquivo de override válido', async () => {
    const padrao = await carregarPrompt();
    expect(padrao.versao).toBe('v1');
    expect(padrao.sistema.length).toBeGreaterThan(20);
    const pasta = await mkdtemp(path.join(os.tmpdir(), 'prompt-'));
    const arquivo = path.join(pasta, 'prompt.json');
    await writeFile(arquivo, JSON.stringify({ versao: 'v2-meu', sistema: 'Sistema próprio.', instrucoes: 'Instruções próprias.' }));
    expect((await carregarPrompt(arquivo)).versao).toBe('v2-meu');
    await writeFile(arquivo, '{ quebrado');
    expect((await carregarPrompt(arquivo)).versao).toBe('v1');
  });
});

describe('uso de tokens', () => {
  it('informa o uso de cada chamada, inclusive quando a resposta é inválida (a tentativa também custa)', async () => {
    const usos: unknown[] = [];
    const comUso = (texto: string) => async () => ({ ...resposta(texto), usage: { input_tokens: 1200, output_tokens: 300 } });
    await resumirIssue(entrada, { ...opcoes(comUso(JSON.stringify(saida))), onUso: u => usos.push(u) });
    await resumirIssue(entrada, { ...opcoes(comUso('não é json')), onUso: u => usos.push(u) }).catch(() => {});
    expect(usos).toEqual([{ input_tokens: 1200, output_tokens: 300 }, { input_tokens: 1200, output_tokens: 300 }]);
  });
  it('funciona sem uso na resposta e sem callback', async () => {
    const r = await resumirIssue(entrada, { ...opcoes(async () => resposta(JSON.stringify(saida))), onUso: () => { throw new Error('não deveria chamar'); } });
    expect(r.key).toBe('DDVENDAS-64527');
  });
});
