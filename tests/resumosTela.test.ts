import { describe, expect, it } from 'vitest';
import type { ResumoIssue } from '../src/models/resumos/exportacao';
import { mesclarEdicao, percentual } from '../src/models/resumos/tela';

const resumo: ResumoIssue = {
  key: 'DDVENDAS-1', rotina_principal: '316', rotinas: ['316'], titulo_curto: 'Título', problema: 'p', solucao_entregue: 's', impacto_negocio: 'i', tipo: 'Manutenção', confianca: 'alta',
  campos_usados: [], texto_limpo: 't', versoes_ci: [], ultima_versao_por_branch: {}, status: 'Fechado', resolved: null, assignee: null, sprint: null, fixVersions: [], subtarefas: []
};

describe('mesclarEdicao', () => {
  it('troca só os campos editáveis e preserva o resto', () => {
    const r = mesclarEdicao(resumo, { titulo_curto: 'Novo título', problema: 'Novo problema' });
    expect(r).toMatchObject({ titulo_curto: 'Novo título', problema: 'Novo problema', solucao_entregue: 's', texto_limpo: 't', rotina_principal: '316' });
  });
  it('impacto de negócio vazio remove o campo', () => {
    expect('impacto_negocio' in mesclarEdicao(resumo, { impacto_negocio: '  ' })).toBe(false);
  });
  it('recusa título acima de 90 caracteres ou vazio', () => {
    expect(() => mesclarEdicao(resumo, { titulo_curto: 'a'.repeat(91) })).toThrow('90');
    expect(() => mesclarEdicao(resumo, { titulo_curto: '   ' })).toThrow('título');
  });
});

describe('percentual', () => {
  it('calcula o andamento sem dividir por zero e limita a 100', () => {
    expect(percentual({ total: 0, feitas: 0, erros: 0, atual: [] })).toBe(0);
    expect(percentual({ total: 10, feitas: 5, erros: 1, atual: [] })).toBe(50);
    expect(percentual({ total: 3, feitas: 5, erros: 0, atual: [] })).toBe(100);
  });
});
