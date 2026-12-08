import { describe, expect, it } from 'vitest';
import { MODELOS, custoEstimado, somarUso, usoVazio, versaoDeCache } from '../src/models/resumos/modelos';
import { MODELO_PADRAO } from '../src/models/resumos/tipos';

describe('MODELOS', () => {
  it('oferece Haiku, Sonnet e Opus e inclui o modelo padrão', () => {
    expect(MODELOS.map(m => m.id)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
    expect(MODELOS.some(m => m.id === MODELO_PADRAO)).toBe(true);
  });
});

describe('custoEstimado', () => {
  it('calcula pelo preço por milhão de tokens de cada modelo', () => {
    const milhao = { ...usoVazio(), entrada: 1_000_000, saida: 1_000_000 };
    expect(custoEstimado('claude-sonnet-5-5', milhao)).toBeCloseTo(12, 6); // US$ 2 + US$ 10
    expect(custoEstimado('claude-haiku-5-5', milhao)).toBeCloseTo(0.6, 6); // US$ 0,10 + US$ 0,50
    expect(custoEstimado('claude-opus-5-5', milhao)).toBeCloseTo(24, 6); // US$ 4 + US$ 20
  });
  it('conta cache (escrita 1,25x e leitura 0,1x da entrada) e devolve null para modelo desconhecido', () => {
    const uso = { ...usoVazio(), cacheEscrita: 1_000_000, cacheLeitura: 1_000_000 };
    expect(custoEstimado('claude-sonnet-5-5', uso)).toBeCloseTo(2 * 1.25 + 2 * 0.1, 6);
    expect(custoEstimado('modelo-qualquer', uso)).toBeNull();
  });
});

describe('somarUso', () => {
  it('soma chamadas e tokens, tratando cache ausente como zero', () => {
    const a = somarUso(usoVazio(), { input_tokens: 100, output_tokens: 20 });
    const b = somarUso(a, { input_tokens: 50, output_tokens: 5, cache_creation_input_tokens: 10, cache_read_input_tokens: null });
    expect(b).toEqual({ chamadas: 2, entrada: 150, saida: 25, cacheEscrita: 10, cacheLeitura: 0 });
  });
});

describe('versaoDeCache', () => {
  it('muda quando o modelo muda, para trocar de modelo refazer os resumos em vez de reaproveitar os do outro', () => {
    expect(versaoDeCache('v1', 'claude-haiku-5-5')).not.toBe(versaoDeCache('v1', 'claude-sonnet-5-5'));
    expect(versaoDeCache('v1', 'claude-sonnet-5-5')).not.toBe(versaoDeCache('v2', 'claude-sonnet-5-5'));
    expect(versaoDeCache('v1', 'claude-sonnet-5-5')).toBe(versaoDeCache('v1', 'claude-sonnet-5-5'));
  });
});
