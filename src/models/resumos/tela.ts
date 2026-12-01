import type { ResumoIssue } from './exportacao';
import type { Progresso } from './tipos';

export const percentual = (progresso: Progresso) => progresso.total <= 0 ? 0 : Math.min(100, Math.round(progresso.feitas / progresso.total * 100));

export type EdicaoResumo = Partial<Pick<ResumoIssue, 'titulo_curto' | 'problema' | 'solucao_entregue' | 'impacto_negocio'>>;

// Edição manual feita na tela: só estes quatro campos mudam; o resto do resumo fica como está.
export function mesclarEdicao(resumo: ResumoIssue, edicao: EdicaoResumo): ResumoIssue {
  const { impacto_negocio: _impacto, ...semImpacto } = resumo;
  const titulo = (edicao.titulo_curto ?? resumo.titulo_curto).trim();
  if (!titulo) throw new Error('O título não pode ficar vazio.');
  if (titulo.length > 90) throw new Error('O título curto passa de 90 caracteres.');
  const impacto = (edicao.impacto_negocio ?? resumo.impacto_negocio ?? '').trim();
  return {
    ...semImpacto,
    titulo_curto: titulo,
    problema: (edicao.problema ?? resumo.problema).trim(),
    solucao_entregue: (edicao.solucao_entregue ?? resumo.solucao_entregue).trim(),
    ...(impacto ? { impacto_negocio: impacto } : {})
  };
}
