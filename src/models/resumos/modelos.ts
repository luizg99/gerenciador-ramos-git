import type { UsoTokens } from './tipos';

// Preços em US$ por milhão de tokens (tabela da Anthropic de 2026-11-03; o Haiku 5.5 vale para prompts de até 100 mil tokens).
export type ModeloResumo = { id: string; nome: string; entradaUsd: number; saidaUsd: number };
export const MODELOS: ModeloResumo[] = [
  { id: 'claude-haiku-5-5', nome: 'Claude Haiku 5.5 — mais barato', entradaUsd: 0.1, saidaUsd: 0.5 },
  { id: 'claude-sonnet-5-5', nome: 'Claude Sonnet 5.5 — padrão', entradaUsd: 2, saidaUsd: 10 },
  { id: 'claude-opus-5-5', nome: 'Claude Opus 5.5 — mais capaz', entradaUsd: 4, saidaUsd: 20 }
];

export const usoVazio = (): UsoTokens => ({ chamadas: 0, entrada: 0, saida: 0, cacheEscrita: 0, cacheLeitura: 0 });

export const somarUso = (total: UsoTokens, resposta: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }): UsoTokens => ({
  chamadas: total.chamadas + 1,
  entrada: total.entrada + resposta.input_tokens,
  saida: total.saida + resposta.output_tokens,
  cacheEscrita: total.cacheEscrita + (resposta.cache_creation_input_tokens ?? 0),
  cacheLeitura: total.cacheLeitura + (resposta.cache_read_input_tokens ?? 0)
});

// Estimativa pela tabela acima; null quando o modelo não está nela (nome digitado à mão, por exemplo).
export function custoEstimado(modelo: string, uso: UsoTokens): number | null {
  const preco = MODELOS.find(m => m.id === modelo);
  if (!preco) return null;
  const entrada = uso.entrada + uso.cacheEscrita * 1.25 + uso.cacheLeitura * 0.1;
  return (entrada * preco.entradaUsd + uso.saida * preco.saidaUsd) / 1_000_000;
}

// O cache vale por prompt E por modelo: trocar de modelo refaz os resumos em vez de reaproveitar os do outro.
export const versaoDeCache = (versaoPrompt: string, modelo: string) => `${versaoPrompt}@${modelo}`;
