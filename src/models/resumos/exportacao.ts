import { z } from 'zod';
import type { VersaoCi } from './limpeza';

export const resumoSchema = z.object({
  key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*-\d+$/),
  rotina_principal: z.string().min(1),
  rotinas: z.array(z.string()),
  titulo_curto: z.string().min(1).max(90),
  problema: z.string(),
  solucao_entregue: z.string(),
  impacto_negocio: z.string().optional(),
  tipo: z.string(),
  confianca: z.enum(['alta', 'media', 'baixa']),
  campos_usados: z.array(z.string()),
  observacoes: z.string().optional()
});
export type ResumoLlm = z.infer<typeof resumoSchema>;

export type Subtarefa = { key: string; summary: string; tipo: string; status: string };
export type ResumoIssue = ResumoLlm & {
  texto_limpo: string; versoes_ci: VersaoCi[]; ultima_versao_por_branch: Record<string, string>;
  status: string; resolved: string | null; assignee: string | null; sprint: string | null; fixVersions: string[]; subtarefas: Subtarefa[];
};

// A sprint mais frequente; em empate vale a última da lista (a mais recente); sem sprint: "sem_sprint".
export function nomeSprint(sprints: (string | null)[]): string {
  const contagem = new Map<string, number>();
  for (const sprint of sprints) if (sprint) contagem.set(sprint, (contagem.get(sprint) ?? 0) + 1);
  let escolhida = '', maximo = 0;
  for (const [sprint, quantidade] of contagem) if (quantidade >= maximo) { escolhida = sprint; maximo = quantidade; }
  return escolhida ? escolhida.replace(/[^\w.-]/g, '_') : 'sem_sprint';
}

export function montarJson(resumos: ResumoIssue[], meta: { data: string; sprint: string; erros: number; versaoPrompt: string }) {
  return {
    metadados: { data_exportacao: meta.data, sprint: meta.sprint, quantidade_issues: resumos.length, quantidade_erros: meta.erros, versao_prompt: meta.versaoPrompt },
    issues: resumos
  };
}

const tituloDoGrupo = (rotina: string) => rotina === 'multiplas' ? 'Várias rotinas' : rotina === 'sem_rotina' ? 'Sem rotina identificada' : `Rotina ${rotina}`;
export function montarMarkdown(resumos: ResumoIssue[]): string {
  const grupos = new Map<string, ResumoIssue[]>();
  for (const resumo of resumos) grupos.set(resumo.rotina_principal, [...grupos.get(resumo.rotina_principal) ?? [], resumo]);
  const linhas: string[] = ['# Resumos das issues', ''];
  for (const [rotina, itens] of grupos) {
    linhas.push(`## ${tituloDoGrupo(rotina)}`, '');
    for (const r of itens) {
      linhas.push(`### ${r.key} — ${r.titulo_curto}`, '', `**Problema:** ${r.problema}`, '', `**Solução entregue:** ${r.solucao_entregue}`, '');
      if (r.impacto_negocio) linhas.push(`**Impacto no negócio:** ${r.impacto_negocio}`, '');
      linhas.push(`Tipo: ${r.tipo} · Status: ${r.status} · Confiança: ${r.confianca}`, '');
      if (r.observacoes) linhas.push(`Observações: ${r.observacoes}`, '');
      linhas.push('<details>', '<summary>Texto limpo</summary>', '', r.texto_limpo, '', '</details>', '');
    }
  }
  return linhas.join('\n');
}

export const montarErros = (erros: { key: string; mensagem: string }[]) => erros.map(e => `${e.key}: ${e.mensagem}\n`).join('');
