import { describe, expect, it } from 'vitest';
import { limparComentarios, redigirDadosPessoais, ultimaVersaoPorBranch, wikiParaTexto } from '../src/models/resumos/limpeza';

const esteira = (repo: string, versao: string, branch: string) => ({ autor: 'Fulano', texto: `Esteira de Integração Contínua\nRepositório: ${repo}\nVersão: ${versao}\nBranch: ${branch}` });

describe('limparComentarios', () => {
  it('tira a esteira dos relevantes e extrai repositório, versão e branch', () => {
    const r = limparComentarios([esteira('winthor-vendas', '1.2.3', 'main'), { autor: 'Dev', texto: 'Ajustei a validação do cliente.' }]);
    expect(r.versoesCi).toEqual([{ repositorio: 'winthor-vendas', versao: '1.2.3', branch: 'main' }]);
    expect(r.relevantes.map(c => c.texto)).toEqual(['Ajustei a validação do cliente.']);
  });
  it('descarta comentários do usuário "engenharia vd" sem diferenciar maiúsculas', () => {
    const r = limparComentarios([{ autor: 'Engenharia VD', texto: 'build ok' }, { autor: 'QA', texto: 'Validado.' }]);
    expect(r.relevantes.map(c => c.autor)).toEqual(['QA']);
  });
  it('descarta a resposta padrão do Zendesk e saudações', () => {
    const r = limparComentarios([
      { autor: 'Suporte', texto: 'Prezado cliente, Estimamos que o prazo de entrega será de 5 dias.' },
      { autor: 'Suporte', texto: 'Bom dia!' },
      { autor: 'PO', texto: 'Causa raiz: parâmetro 12 vazio.' }
    ]);
    expect(r.relevantes.map(c => c.texto)).toEqual(['Causa raiz: parâmetro 12 vazio.']);
  });
  it('comentário da esteira sem repositório/versão/branch completos some sem inventar versão', () => {
    const r = limparComentarios([{ autor: 'x', texto: 'Esteira de Integração Contínua\nBuild falhou' }]);
    expect(r.versoesCi).toEqual([]);
    expect(r.relevantes).toEqual([]);
  });
});

describe('ultimaVersaoPorBranch', () => {
  it('compara versões numericamente por segmento', () => {
    const v = (versao: string) => ({ repositorio: 'r', versao, branch: 'main' });
    expect(ultimaVersaoPorBranch([v('1.2.9'), v('1.2.10'), v('1.2.2')])).toEqual({ main: '1.2.10' });
  });
  it('separa por branch e prefere versão parseável', () => {
    expect(ultimaVersaoPorBranch([{ repositorio: 'r', versao: 'abc', branch: 'a' }, { repositorio: 'r', versao: '1.0', branch: 'a' }, { repositorio: 'r', versao: '2.0', branch: 'b' }])).toEqual({ a: '1.0', b: '2.0' });
  });
});

describe('wikiParaTexto', () => {
  it('remove color, negrito, imagens e converte tabelas', () => {
    const r = wikiParaTexto('{color:red}erro{color} *forte* !print.png!\n||Campo||Valor||\n|a|b|');
    expect(r).not.toMatch(/[{}!*]/);
    expect(r).toContain('erro');
    expect(r).toContain('forte');
    expect(r).toContain('Campo | Valor');
    expect(r).toContain('a | b');
  });
  it('mantém o conteúdo de code e noformat', () => {
    expect(wikiParaTexto('{code}select 1{code}')).toBe('select 1');
  });
});

describe('redigirDadosPessoais', () => {
  it('troca CNPJ, CPF, e-mail e telefone, com ou sem máscara', () => {
    const r = redigirDadosPessoais('CNPJ 12.345.678/0001-90 ou 12345678000190; CPF 123.456.789-09 ou 12345678909; a@b.com; (11) 91234-5678 e 1134567890');
    expect(r).not.toMatch(/\d{8}/);
    expect(r).not.toContain('@');
    for (const rotulo of ['[CNPJ]', '[CPF]', '[e-mail]', '[telefone]']) expect(r).toContain(rotulo);
  });
  it('não altera texto sem dados pessoais', () => {
    expect(redigirDadosPessoais('Rotina 316 corrigida na versão 29.1.0 com 12 parâmetros.')).toBe('Rotina 316 corrigida na versão 29.1.0 com 12 parâmetros.');
  });
});
