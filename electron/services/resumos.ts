import { strToU8, zipSync } from 'fflate';
import { parecePular } from '../../src/models/resumos/chaves';
import { montarErros, montarJson, montarMarkdown, nomeSprint, type ResumoIssue, type ResumoLlm } from '../../src/models/resumos/exportacao';
import { limparComentarios, redigirDadosPessoais, ultimaVersaoPorBranch, wikiParaTexto } from '../../src/models/resumos/limpeza';
import { classificarRotina } from '../../src/models/resumos/rotina';
import { ChaveRecusadaError, FalhaTemporariaError, type EntradaResumo } from './anthropicClient';
import type { ResumosCache } from './resumosCache';
import { buscarIssue, descobrirCampos, type IssueBruta, type JiraGet } from './resumosJira';
import type { Progresso, ResultadoLote } from '../../src/models/resumos/tipos';

export type { Progresso, ResultadoLote } from '../../src/models/resumos/tipos';
export type DepsLote = {
  get: JiraGet; resumir: (entrada: EntradaResumo) => Promise<ResumoLlm>; cache: ResumosCache; modelo: string;
  ignorarRegressivo: boolean; reprocessar: boolean; versaoPrompt: string; onProgresso: (progresso: Progresso) => void;
  // Versão gravada antes de o cache separar por modelo: ainda vale como cache para o modelo padrão.
  versaoLegada?: string;
  esperar?: (ms: number) => Promise<void>; concorrencia?: number;
};

const TENTATIVAS = 3;
const esperaPadrao = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

// Tudo que vai ao modelo e ao texto_limpo exportado passa por limpeza e redação de dados pessoais.
function prepararTexto(issue: IssueBruta, relevantes: { autor: string; texto: string }[]): { textoLimpo: string; campos: Record<string, string> } {
  const limpar = (valor: string) => redigirDadosPessoais(wikiParaTexto(valor));
  const blocos = [`Resumo: ${limpar(issue.summary)}`, `Tipo: ${issue.issuetype} | Status: ${issue.status}`];
  if (issue.descricao.trim()) blocos.push(`Descrição:\n${limpar(issue.descricao)}`);
  if (issue.subtarefas.length) blocos.push(`Sub-tarefas:\n${issue.subtarefas.map(s => `- ${s.key} ${limpar(s.summary)} (${s.status})`).join('\n')}`);
  if (relevantes.length) blocos.push(`Comentários:\n${relevantes.map(c => `[${c.autor}] ${limpar(c.texto)}`).join('\n')}`);
  if (issue.anexos.length) blocos.push(`Anexos: ${issue.anexos.join(', ')}`);
  const campos = Object.fromEntries(Object.entries(issue.personalizados).map(([nome, valor]) => [nome, limpar(valor)]));
  return { textoLimpo: blocos.join('\n\n'), campos };
}

async function resumirComRetry(entrada: EntradaResumo, deps: DepsLote): Promise<ResumoLlm> {
  const esperar = deps.esperar ?? esperaPadrao;
  for (let tentativa = 1; ; tentativa++) {
    try { return await deps.resumir(entrada); }
    catch (erro) {
      if (!(erro instanceof FalhaTemporariaError) || tentativa >= TENTATIVAS) throw erro;
      await esperar(1000 * 2 ** (tentativa - 1));
    }
  }
}

export async function processarLote(chaves: string[], deps: DepsLote): Promise<ResultadoLote> {
  const resultados = new Map<number, ResumoIssue>();
  const erros: { key: string; mensagem: string; ordem: number }[] = [];
  const ignoradas: string[] = [];
  const emAndamento = new Set<string>();
  let feitas = 0, abortado = false;
  const avisar = () => deps.onProgresso({ total: chaves.length, feitas, erros: erros.length, atual: [...emAndamento] });
  let campos: Record<string, string> = {};
  try { campos = await descobrirCampos(deps.get); } catch { /* sem campos personalizados; segue com os padrão */ }

  const processar = async (indice: number) => {
    const key = chaves[indice];
    emAndamento.add(key); avisar();
    try {
      const issue = await buscarIssue(deps.get, key, campos);
      if (parecePular(issue.summary, deps.ignorarRegressivo)) { ignoradas.push(key); return; }
      const emCache = deps.reprocessar ? undefined : await deps.cache.get(key, issue.updated, deps.versaoPrompt) ?? (deps.versaoLegada ? await deps.cache.get(key, issue.updated, deps.versaoLegada) : undefined);
      if (emCache) { resultados.set(indice, emCache); return; }
      const { relevantes, versoesCi } = limparComentarios(issue.comentarios);
      const { textoLimpo, campos: camposLimpos } = prepararTexto(issue, relevantes);
      const rotina = classificarRotina({ componentes: issue.componentes, titulo: issue.summary });
      const llm = await resumirComRetry({ chave: key, textoLimpo, campos: camposLimpos, rotina }, deps);
      const resumo: ResumoIssue = {
        ...llm, texto_limpo: textoLimpo, versoes_ci: versoesCi, ultima_versao_por_branch: ultimaVersaoPorBranch(versoesCi),
        status: issue.status, resolved: issue.resolved, assignee: issue.assignee, sprint: issue.sprint, fixVersions: issue.fixVersions, subtarefas: issue.subtarefas
      };
      await deps.cache.set(key, issue.updated, deps.versaoPrompt, resumo);
      resultados.set(indice, resumo);
    } catch (erro) {
      if (erro instanceof ChaveRecusadaError) { if (!abortado) { abortado = true; erros.push({ key, mensagem: erro.message, ordem: indice }); } }
      else erros.push({ key, mensagem: erro instanceof Error ? erro.message : 'Erro desconhecido.', ordem: indice });
    } finally { emAndamento.delete(key); feitas++; avisar(); }
  };

  let proximo = 0;
  const trabalhador = async () => { while (!abortado && proximo < chaves.length) await processar(proximo++); };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(deps.concorrencia ?? 5, chaves.length)) }, trabalhador));

  return {
    resumos: [...resultados.entries()].sort(([a], [b]) => a - b).map(([, resumo]) => resumo),
    erros: erros.sort((a, b) => a.ordem - b.ordem).map(({ key, mensagem }) => ({ key, mensagem })),
    ignoradas
  };
}

export function gerarZip(resultado: ResultadoLote, meta: { data: string; versaoPrompt: string }): Uint8Array {
  const sprint = nomeSprint(resultado.resumos.map(r => r.sprint));
  const arquivos: Record<string, Uint8Array> = {
    [`resumos_${sprint}.json`]: strToU8(JSON.stringify(montarJson(resultado.resumos, { data: meta.data, sprint, erros: resultado.erros.length, versaoPrompt: meta.versaoPrompt }), null, 2)),
    [`resumos_${sprint}.md`]: strToU8(montarMarkdown(resultado.resumos))
  };
  if (resultado.erros.length) arquivos['erros.txt'] = strToU8(montarErros(resultado.erros));
  return zipSync(arquivos);
}
