import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { lerArquivoParaTexto } from '../electron/services/resumosArquivo';
import { extrairChaves } from '../src/models/resumos/chaves';

// PDF mínimo com uma página de texto; o leitor reconstrói a tabela de referências sozinho.
function pdfComTexto(linhas: string[]): Buffer {
  const fluxo = `BT /F1 12 Tf 50 750 Td 14 TL ${linhas.map(l => `(${l}) Tj T*`).join(' ')} ET`;
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${fluxo.length} >>\nstream\n${fluxo}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let corpo = '%PDF-1.4\n';
  const posicoes: number[] = [];
  objetos.forEach((objeto, i) => { posicoes.push(corpo.length); corpo += `${i + 1} 0 obj\n${objeto}\nendobj\n`; });
  const xref = corpo.length;
  corpo += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posicoes.map(p => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(corpo, 'latin1');
}
const arquivoTemp = async (nome: string, conteudo: string | Buffer) => {
  const pasta = await mkdtemp(path.join(os.tmpdir(), 'resumos-arq-'));
  const caminho = path.join(pasta, nome);
  await writeFile(caminho, conteudo);
  return caminho;
};

describe('lerArquivoParaTexto', () => {
  it('lê TXT e CSV como UTF-8', async () => {
    expect(await lerArquivoParaTexto(await arquivoTemp('a.txt', 'DDVENDAS-1 ação'))).toBe('DDVENDAS-1 ação');
    expect(await lerArquivoParaTexto(await arquivoTemp('a.csv', 'key;resumo\nDDVENDAS-2;x'))).toContain('DDVENDAS-2');
  });
  it('extrai o texto de um PDF e as chaves saem na ordem', async () => {
    const texto = await lerArquivoParaTexto(await arquivoTemp('lista.pdf', pdfComTexto(['issueKey in (DDVENDAS-123, DDVENDAS-456)', 'DDVENDAS-456 Outra'])));
    expect(extrairChaves(texto)).toEqual(['DDVENDAS-123', 'DDVENDAS-456']);
  });
  it('recusa extensões fora de PDF/CSV/TXT com mensagem em português', async () => {
    await expect(lerArquivoParaTexto(await arquivoTemp('a.docx', 'x'))).rejects.toThrow('PDF, CSV ou TXT');
  });
  it('recusa arquivo acima de 20 MB sem lê-lo', async () => {
    const grande = await arquivoTemp('grande.txt', Buffer.alloc(20 * 1024 * 1024 + 1, 97));
    await expect(lerArquivoParaTexto(grande)).rejects.toThrow('20 MB');
  });
});
