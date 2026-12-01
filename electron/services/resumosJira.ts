import type { Comentario } from '../../src/models/resumos/limpeza';
import type { Subtarefa } from '../../src/models/resumos/exportacao';

export type JiraGet = (path: string) => Promise<unknown>;
export type IssueBruta = {
  key: string; summary: string; issuetype: string; status: string; resolution: string | null; resolved: string | null; created: string; updated: string;
  componentes: string[]; labels: string[]; fixVersions: string[]; sprint: string | null; assignee: string | null;
  subtarefas: Subtarefa[]; links: { tipo: string; key: string }[]; descricao: string; comentarios: Comentario[]; anexos: string[];
  personalizados: Record<string, string>;
};

// Campos personalizados úteis; os IDs mudam de um Jira para outro, então são descobertos pelo nome.
const CAMPOS_DESEJADOS = ['Assunto Original', 'Descrição Original', 'Tipo do Defeito', 'Tipo de Requisito', 'Produto', 'Módulo', 'Sprint'];
const CAMPOS_PADRAO = ['summary', 'issuetype', 'status', 'resolution', 'resolutiondate', 'created', 'updated', 'components', 'labels', 'fixVersions', 'assignee', 'subtasks', 'issuelinks', 'description', 'comment', 'attachment'];

type Obj = Record<string, unknown>;
const obj = (valor: unknown): Obj => typeof valor === 'object' && valor !== null ? valor as Obj : {};
const lista = (valor: unknown): unknown[] => Array.isArray(valor) ? valor : [];
const texto = (valor: unknown): string => typeof valor === 'string' ? valor : '';
const nome = (valor: unknown): string => texto(obj(valor).name);

export async function descobrirCampos(get: JiraGet): Promise<Record<string, string>> {
  const encontrados: Record<string, string> = {};
  const porNome = new Map(CAMPOS_DESEJADOS.map(campo => [campo.toLowerCase(), campo]));
  for (const campo of lista(await get('/rest/api/2/field'))) {
    const canonico = porNome.get(texto(obj(campo).name).trim().toLowerCase());
    const id = texto(obj(campo).id);
    if (canonico && id && !(canonico in encontrados)) encontrados[canonico] = id;
  }
  return encontrados;
}

// Sprint chega como lista de textos "...Sprint@1a[id=1,state=ACTIVE,name=Sprint 10,...]" ou de objetos {name}; vale a última (a mais recente).
function nomeDaSprint(valor: unknown): string | null {
  const nomes = lista(valor).map(item => typeof item === 'string' ? /\bname=([^,\]]+)/.exec(item)?.[1]?.trim() ?? '' : nome(item)).filter(Boolean);
  return nomes.at(-1) ?? null;
}
function valorSimples(valor: unknown): string {
  if (typeof valor === 'string') return valor.trim();
  if (typeof valor === 'number') return String(valor);
  if (Array.isArray(valor)) return valor.map(valorSimples).filter(Boolean).join(', ');
  const o = obj(valor);
  return valorSimples(o.value ?? o.name ?? '');
}

export async function buscarIssue(get: JiraGet, key: string, campos: Record<string, string>): Promise<IssueBruta> {
  const ids = Object.values(campos);
  const bruta = obj(await get(`/rest/api/2/issue/${encodeURIComponent(key)}?fields=${[...CAMPOS_PADRAO, ...ids].join(',')}`));
  const f = obj(bruta.fields);
  const personalizados: Record<string, string> = {};
  for (const [rotulo, id] of Object.entries(campos)) {
    if (rotulo === 'Sprint') continue;
    const valor = valorSimples(f[id]);
    if (valor) personalizados[rotulo] = valor;
  }
  return {
    key: texto(bruta.key) || key,
    summary: texto(f.summary), issuetype: nome(f.issuetype), status: nome(f.status), resolution: nome(f.resolution) || null,
    resolved: texto(f.resolutiondate) || null, created: texto(f.created), updated: texto(f.updated),
    componentes: lista(f.components).map(nome).filter(Boolean), labels: lista(f.labels).map(texto).filter(Boolean), fixVersions: lista(f.fixVersions).map(nome).filter(Boolean),
    sprint: campos.Sprint ? nomeDaSprint(f[campos.Sprint]) : null,
    assignee: texto(obj(f.assignee).displayName) || null,
    subtarefas: lista(f.subtasks).map(item => { const s = obj(item), sf = obj(s.fields); return { key: texto(s.key), summary: texto(sf.summary), tipo: nome(sf.issuetype), status: nome(sf.status) }; }),
    links: lista(f.issuelinks).map(item => { const l = obj(item), alvo = obj(l.outwardIssue ?? l.inwardIssue); return { tipo: nome(l.type), key: texto(alvo.key) }; }).filter(l => l.key),
    descricao: texto(f.description),
    comentarios: lista(obj(f.comment).comments).map(item => { const c = obj(item), autor = obj(c.author); const data = texto(c.created); return { autor: texto(autor.displayName) || texto(autor.name), texto: texto(c.body), ...(data ? { data } : {}) }; }),
    anexos: lista(f.attachment).map(item => texto(obj(item).filename)).filter(Boolean),
    personalizados
  };
}
