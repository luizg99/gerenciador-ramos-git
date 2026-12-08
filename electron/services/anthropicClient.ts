import Anthropic from '@anthropic-ai/sdk';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { resumoSchema, type ResumoLlm } from '../../src/models/resumos/exportacao';
import promptPadrao from '../../config/prompt-resumo.v1.json';

export class ChaveRecusadaError extends Error {}
export class FalhaTemporariaError extends Error {}
export class RecusaError extends Error {}

export type ParametrosMensagem = Anthropic.MessageCreateParamsNonStreaming;
export type UsoResposta = { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null };
export type RespostaMensagem = { stop_reason: string | null; content: { type: string; text?: string }[]; usage?: UsoResposta };
export type CriarMensagem = (params: ParametrosMensagem) => Promise<RespostaMensagem>;
export type EntradaResumo = { chave: string; textoLimpo: string; campos: Record<string, string>; rotina: { rotina_principal: string; rotinas: string[]; observacoes?: string } };
export type Prompt = { versao: string; sistema: string; instrucoes: string };

export { MODELO_PADRAO } from '../../src/models/resumos/tipos';

// A variável de ambiente vale mais que a chave guardada; valor em branco é ignorado.
export const escolherChave = (env: string | undefined, guardada: string | null) => env?.trim() || guardada || null;

const promptSchema = z.object({ versao: z.string().min(1), sistema: z.string().min(1), instrucoes: z.string().min(1) });
// Um arquivo de override (na pasta de dados do app) vale se for válido; senão fica o prompt empacotado.
export async function carregarPrompt(arquivoOverride?: string): Promise<Prompt> {
  if (arquivoOverride) {
    try { const lido = promptSchema.safeParse(JSON.parse(await readFile(arquivoOverride, 'utf8'))); if (lido.success) return lido.data; } catch { /* sem override válido */ }
  }
  return promptSchema.parse(promptPadrao);
}

// O resumo que o modelo preenche; a rotina vem do código (classificarRotina), não do modelo.
const saidaSchema = resumoSchema.omit({ rotina_principal: true, rotinas: true, observacoes: true });
const jsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['key', 'titulo_curto', 'problema', 'solucao_entregue', 'impacto_negocio', 'tipo', 'confianca', 'campos_usados'],
  properties: {
    key: { type: 'string' }, titulo_curto: { type: 'string' }, problema: { type: 'string' }, solucao_entregue: { type: 'string' },
    impacto_negocio: { type: 'string' }, tipo: { type: 'string' }, confianca: { type: 'string', enum: ['alta', 'media', 'baixa'] },
    campos_usados: { type: 'array', items: { type: 'string' } }
  }
} as const;

// Mensagens de erro nunca incluem a chave nem o corpo da resposta.
function traduzir(erro: unknown): Error {
  const bruto = typeof erro === 'object' && erro !== null && 'status' in erro ? Number((erro as { status: unknown }).status) : NaN;
  const status = Number.isFinite(bruto) ? bruto : undefined;
  if (status === 401 || status === 403) return new ChaveRecusadaError('A Anthropic recusou a chave de API. Confira a chave em Configurações.');
  if (status === undefined || status === 408 || status === 409 || status === 429 || status >= 500) return new FalhaTemporariaError('Falha temporária ao falar com a Anthropic.');
  return new Error(`A Anthropic recusou o pedido (HTTP ${status}).`);
}

export async function resumirIssue(entrada: EntradaResumo, opcoes: { apiKey: string; modelo: string; prompt?: Prompt; criarMensagem?: CriarMensagem; onUso?: (uso: UsoResposta) => void }): Promise<ResumoLlm> {
  const prompt = opcoes.prompt ?? await carregarPrompt();
  const criar: CriarMensagem = opcoes.criarMensagem ?? (params => new Anthropic({ apiKey: opcoes.apiKey, maxRetries: 0, timeout: 45000 }).messages.create(params));
  const campos = Object.entries(entrada.campos).map(([nome, valor]) => `- ${nome}: ${valor}`).join('\n') || '(nenhum)';
  const conteudo = `${prompt.instrucoes}\n\nIssue: ${entrada.chave}\nRotinas já definidas: ${entrada.rotina.rotinas.join(', ') || 'nenhuma'}\n\nCampos:\n${campos}\n\nTexto da issue:\n${entrada.textoLimpo}`;
  let resposta: RespostaMensagem;
  try {
    resposta = await criar({
      model: opcoes.modelo, max_tokens: 16000, system: prompt.sistema,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: jsonSchema } },
      messages: [{ role: 'user', content: conteudo }]
    } as ParametrosMensagem);
  } catch (erro) { throw traduzir(erro); }
  if (resposta.usage) opcoes.onUso?.(resposta.usage); // a tentativa custa mesmo quando a resposta é inválida
  if (resposta.stop_reason === 'refusal') throw new RecusaError('O modelo recusou resumir esta issue.');
  const texto = resposta.content.find(bloco => bloco.type === 'text')?.text ?? '';
  let json: unknown;
  try { json = JSON.parse(texto); } catch { throw new FalhaTemporariaError('A resposta da Anthropic não veio em JSON.'); }
  const lido = saidaSchema.safeParse(json);
  if (!lido.success) throw new FalhaTemporariaError('A resposta da Anthropic fugiu do formato esperado.');
  const { impacto_negocio, ...resto } = lido.data;
  return { ...resto, key: entrada.chave, rotina_principal: entrada.rotina.rotina_principal, rotinas: entrada.rotina.rotinas, ...(impacto_negocio ? { impacto_negocio } : {}), ...(entrada.rotina.observacoes ? { observacoes: entrada.rotina.observacoes } : {}) };
}
