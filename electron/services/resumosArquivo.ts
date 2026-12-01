import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';

const LIMITE = 20 * 1024 * 1024;

// Texto de um PDF, CSV ou TXT escolhido pelo usuário; dele só se extraem as chaves DDVENDAS.
export async function lerArquivoParaTexto(caminho: string): Promise<string> {
  const extensao = path.extname(caminho).toLowerCase();
  if (!['.pdf', '.csv', '.txt'].includes(extensao)) throw new Error('Escolha um arquivo PDF, CSV ou TXT.');
  if ((await stat(caminho)).size > LIMITE) throw new Error('O arquivo passa de 20 MB. Use um arquivo menor.');
  const conteudo = await readFile(caminho);
  if (extensao !== '.pdf') return conteudo.toString('utf8');
  try {
    const pdf = await getDocumentProxy(new Uint8Array(conteudo));
    const { text } = await extractText(pdf, { mergePages: true });
    return text;
  } catch { throw new Error('Não foi possível ler o PDF. Exporte de novo ou cole o texto.'); }
}
