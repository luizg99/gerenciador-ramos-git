import { describe, expect, it } from 'vitest';
import { montarErros, montarJson, montarMarkdown, nomeSprint, resumoSchema, type ResumoIssue } from '../src/models/resumos/exportacao';

const base = { rotina_principal: '316', rotinas: ['316'], titulo_curto: 'Erro ao salvar', problema: 'p', solucao_entregue: 's', tipo: 'Manutenção', confianca: 'alta' as const, campos_usados: ['descricao'] };
const issue = (key: string, rotina: string, extra: Partial<ResumoIssue> = {}): ResumoIssue => ({ ...base, key, rotina_principal: rotina, rotinas: [rotina], texto_limpo: `texto de ${key}`, versoes_ci: [], ultima_versao_por_branch: {}, status: 'Fechado', resolved: null, assignee: null, sprint: 'Sprint 10', fixVersions: [], subtarefas: [], ...extra });

describe('resumoSchema', () => {
  it('aceita o resumo mínimo e recusa confiança inválida e título com 91 caracteres', () => {
    expect(resumoSchema.safeParse({ key: 'DDVENDAS-1', ...base }).success).toBe(true);
    expect(resumoSchema.safeParse({ key: 'DDVENDAS-1', ...base, confianca: 'x' }).success).toBe(false);
    expect(resumoSchema.safeParse({ key: 'DDVENDAS-1', ...base, titulo_curto: 'a'.repeat(91) }).success).toBe(false);
    expect(resumoSchema.safeParse({ key: 'DDVENDAS-1', ...base, titulo_curto: 'a'.repeat(90) }).success).toBe(true);
  });
});

describe('nomeSprint', () => {
  it('usa a sprint mais frequente; empate fica com a última; nenhuma vira sem_sprint', () => {
    expect(nomeSprint(['Sprint 10', 'Sprint 11', 'Sprint 11'])).toBe('Sprint_11');
    expect(nomeSprint(['Sprint 10', 'Sprint 11'])).toBe('Sprint_11');
    expect(nomeSprint([null, null])).toBe('sem_sprint');
    expect(nomeSprint([])).toBe('sem_sprint');
  });
  it('sanitiza para nome de arquivo', () => { expect(nomeSprint(['Sprint 10/2026: A'])).toBe('Sprint_10_2026__A'); });
});

describe('montarJson', () => {
  it('põe metadados no topo e mantém a ordem das issues', () => {
    const r = montarJson([issue('DDVENDAS-2', '316'), issue('DDVENDAS-1', '504')], { data: '2026-12-01', sprint: 'Sprint_10', erros: 3, versaoPrompt: 'v1' });
    expect(Object.keys(r)[0]).toBe('metadados');
    expect(r.metadados).toEqual({ data_exportacao: '2026-12-01', sprint: 'Sprint_10', quantidade_issues: 2, quantidade_erros: 3, versao_prompt: 'v1' });
    expect(r.issues.map(i => i.key)).toEqual(['DDVENDAS-2', 'DDVENDAS-1']);
  });
});

describe('montarMarkdown', () => {
  it('agrupa por rotina na ordem da primeira aparição e recolhe o texto limpo', () => {
    const md = montarMarkdown([issue('DDVENDAS-1', '316'), issue('DDVENDAS-2', '504'), issue('DDVENDAS-3', '316')]);
    expect(md.indexOf('Rotina 316')).toBeLessThan(md.indexOf('Rotina 504'));
    expect(md.indexOf('DDVENDAS-1')).toBeLessThan(md.indexOf('DDVENDAS-3'));
    expect(md.indexOf('DDVENDAS-3')).toBeLessThan(md.indexOf('DDVENDAS-2'));
    expect(md).toContain('<details>');
    expect(md).toContain('texto de DDVENDAS-1');
  });
});

describe('montarErros', () => {
  it('uma linha por erro', () => { expect(montarErros([{ key: 'DDVENDAS-1', mensagem: 'não encontrada' }])).toBe('DDVENDAS-1: não encontrada\n'); });
});
