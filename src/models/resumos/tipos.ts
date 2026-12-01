import type { ResumoIssue } from './exportacao';

// Tipos compartilhados entre o processo principal (lote) e a tela.
export type Progresso = { total: number; feitas: number; erros: number; atual: string[] };
export type ErroIssue = { key: string; mensagem: string };
export type ResultadoLote = { resumos: ResumoIssue[]; erros: ErroIssue[]; ignoradas: string[] };
export type OpcoesProcessar = { chaves: string[]; ignorarRegressivo: boolean; reprocessar: boolean; modelo: string };
