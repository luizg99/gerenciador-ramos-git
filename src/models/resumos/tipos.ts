import type { ResumoIssue } from './exportacao';

// Tipos compartilhados entre o processo principal (lote) e a tela.
export const MODELO_PADRAO = 'claude-sonnet-5-5';
export type Progresso = { total: number; feitas: number; erros: number; atual: string[] };
export type ErroIssue = { key: string; mensagem: string };
// Uso real de tokens medido nas respostas da Anthropic (issues vindas do cache não geram uso).
export type UsoTokens = { chamadas: number; entrada: number; saida: number; cacheEscrita: number; cacheLeitura: number };
export type UsoLote = UsoTokens & { modelo: string; custoUsd: number | null };
export type ResultadoLote = { resumos: ResumoIssue[]; erros: ErroIssue[]; ignoradas: string[]; uso?: UsoLote };
// reprocessar refaz todas; reprocessarChaves refaz só as listadas (as outras vêm do cache).
export type OpcoesProcessar = { chaves: string[]; ignorarRegressivo: boolean; reprocessar: boolean; modelo: string; reprocessarChaves?: string[] };
