export type VersaoCi = { repositorio: string; versao: string; branch: string };
export type Comentario = { autor: string; texto: string; data?: string };

const ehEsteira = (texto: string) => /^\s*esteira de integra[cç][aã]o cont[ií]nua/i.test(texto);
const ehZendesk = (texto: string) => /^\s*prezado cliente/i.test(texto) || /estimamos que o prazo/i.test(texto);
const ehSaudacao = (texto: string) => /^\s*(bom dia|boa tarde|boa noite|ol[aá]|prezados?|att|atenciosamente|obrigad[oa])[\s!,.]*$/i.test(texto);

// Só aceita o comentário da esteira se tiver repositório, versão e branch; o que não casar fica fora (nada é inventado).
function versaoDaEsteira(texto: string): VersaoCi | undefined {
  const repositorio = /reposit[oó]rio\s*:\s*(\S+)/i.exec(texto)?.[1];
  const versao = /vers[aã]o\s*:\s*(\S+)/i.exec(texto)?.[1];
  const branch = /branch\s*:\s*(\S+)/i.exec(texto)?.[1];
  return repositorio && versao && branch ? { repositorio, versao, branch } : undefined;
}

export function limparComentarios(comentarios: Comentario[]): { relevantes: Comentario[]; versoesCi: VersaoCi[] } {
  const relevantes: Comentario[] = [];
  const versoesCi: VersaoCi[] = [];
  for (const comentario of comentarios) {
    if (ehEsteira(comentario.texto)) { const versao = versaoDaEsteira(comentario.texto); if (versao) versoesCi.push(versao); continue; }
    if (/^\s*engenharia vd\s*$/i.test(comentario.autor)) continue;
    if (ehZendesk(comentario.texto) || ehSaudacao(comentario.texto)) continue;
    relevantes.push(comentario);
  }
  return { relevantes, versoesCi };
}

const segmentos = (versao: string) => /^\d+(\.\d+)*$/.test(versao) ? versao.split('.').map(Number) : undefined;
function maior(a: string, b: string): string {
  const [sa, sb] = [segmentos(a), segmentos(b)];
  if (!sa) return sb ? b : a;
  if (!sb) return a;
  for (let i = 0; i < Math.max(sa.length, sb.length); i++) { const d = (sa[i] ?? 0) - (sb[i] ?? 0); if (d) return d > 0 ? a : b; }
  return a;
}
export function ultimaVersaoPorBranch(versoes: VersaoCi[]): Record<string, string> {
  const mapa: Record<string, string> = {};
  for (const { branch, versao } of versoes) mapa[branch] = branch in mapa ? maior(mapa[branch], versao) : versao;
  return mapa;
}

const celulas = (linha: string, separador: string) => linha.trim().replace(new RegExp(`^${separador}|${separador}$`, 'g'), '').split(separador).map(c => c.trim()).join(' | ');
export function wikiParaTexto(markup: string): string {
  return markup.split(/\r?\n/).map(linha => {
    if (/^\s*\|\|/.test(linha)) return celulas(linha, '\|\|');
    if (/^\s*\|/.test(linha)) return celulas(linha, '\|');
    return linha;
  }).join('\n')
    .replace(/\{(?:code|noformat)(?::[^}]*)?\}/g, '')
    .replace(/\{color(?::[^}]*)?\}/g, '')
    .replace(/\{\*\}/g, '')
    .replace(/!([^!\s|]+)(?:\|[^!]*)?!/g, '')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/[ \t]+\n/g, '\n').trim();
}

export function redigirDadosPessoais(texto: string): string {
  return texto
    .replace(/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g, '[CNPJ]')
    .replace(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, '[CPF]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[e-mail]')
    .replace(/\(\d{2}\)\s?9?\d{4}-?\d{4}(?!\d)|(?<!\d)\d{2}\s?9?\d{4}-\d{4}(?!\d)|(?<!\d)\d{10,11}(?!\d)/g, '[telefone]');
}
