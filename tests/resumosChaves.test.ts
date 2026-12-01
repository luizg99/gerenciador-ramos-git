import { describe, expect, it } from 'vitest';
import { extrairChaves, parecePular } from '../src/models/resumos/chaves';

describe('extrairChaves', () => {
  it('remove duplicadas e mantém a ordem de aparição', () => {
    expect(extrairChaves('DDVENDAS-3 e DDVENDAS-1, de novo DDVENDAS-3, ddvendas-2')).toEqual(['DDVENDAS-3', 'DDVENDAS-1', 'DDVENDAS-2']);
  });
  it('lê o cabeçalho "issueKey in (...)" sem duplicar com o corpo', () => {
    const texto = 'issueKey in (DDVENDAS-1, DDVENDAS-2)\nDDVENDAS-1 Primeira\nDDVENDAS-2 Segunda';
    expect(extrairChaves(texto)).toEqual(['DDVENDAS-1', 'DDVENDAS-2']);
  });
  it('junta a chave quebrada logo depois do hífen', () => {
    expect(extrairChaves('DDVENDAS-\n64527 texto')).toEqual(['DDVENDAS-64527']);
  });
  it('ignora outros projetos e texto sem chave', () => {
    expect(extrairChaves('ABC-12 e nada mais')).toEqual([]);
  });
});

describe('parecePular', () => {
  it('pula summary que começa com Regressivo quando configurado', () => {
    expect(parecePular('  regressivo - Sprint 10', true)).toBe(true);
    expect(parecePular('Regressivo - Sprint 10', false)).toBe(false);
    expect(parecePular('Ajuste do Regressivo', true)).toBe(false);
  });
});
