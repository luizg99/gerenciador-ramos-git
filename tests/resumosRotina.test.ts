import { describe, expect, it } from 'vitest';
import { classificarRotina } from '../src/models/resumos/rotina';

describe('classificarRotina', () => {
  it('usa o componente numérico do Jira', () => {
    expect(classificarRotina({ componentes: ['316', 'Vendas'], titulo: 'Erro ao salvar pedido' })).toEqual({ rotina_principal: '316', rotinas: ['316'] });
  });
  it('lê a rotina do título: "#Rotina 316", "R4116" e "[504]"', () => {
    expect(classificarRotina({ componentes: [], titulo: '#Rotina 316 - Erro' }).rotina_principal).toBe('316');
    expect(classificarRotina({ componentes: [], titulo: 'R4116 não abre' }).rotina_principal).toBe('4116');
    expect(classificarRotina({ componentes: [], titulo: '[504] Ajuste de campo' }).rotina_principal).toBe('504');
  });
  it('várias rotinas viram "multiplas" com a lista completa', () => {
    expect(classificarRotina({ componentes: ['316', '504'], titulo: 'Ajuste' })).toEqual({ rotina_principal: 'multiplas', rotinas: ['316', '504'] });
  });
  it('sem rotina identificável vira "sem_rotina"', () => {
    expect(classificarRotina({ componentes: ['Vendas'], titulo: 'Melhoria geral em 2020' })).toEqual({ rotina_principal: 'sem_rotina', rotinas: [] });
  });
  it('quando componente e título divergem, vale o título e registra a divergência', () => {
    const r = classificarRotina({ componentes: ['316'], titulo: '[504] Ajuste' });
    expect(r.rotina_principal).toBe('504');
    expect(r.rotinas).toEqual(['504']);
    expect(r.observacoes).toContain('316');
    expect(r.observacoes).toContain('504');
  });
  it('componente e título iguais não geram observação', () => {
    expect(classificarRotina({ componentes: ['316'], titulo: '#Rotina 316 - Erro' }).observacoes).toBeUndefined();
  });
});
