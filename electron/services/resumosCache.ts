import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ResumoIssue } from '../../src/models/resumos/exportacao';

type Entrada = { updated: string; versaoPrompt: string; resumo: ResumoIssue };

// Cache em disco por (key, updated, versão do prompt). Falha de leitura = cache vazio; as edições manuais ficam na mesma entrada.
export class ResumosCache {
  private dados?: Record<string, Entrada>;
  private fila: Promise<void> = Promise.resolve();
  constructor(private readonly arquivo: string) {}

  private async carregar(): Promise<Record<string, Entrada>> {
    if (this.dados) return this.dados;
    try { const lido = JSON.parse(await readFile(this.arquivo, 'utf8')); this.dados = lido && typeof lido === 'object' && !Array.isArray(lido) ? lido : {}; }
    catch { this.dados = {}; }
    return this.dados!;
  }
  // Gravações em série, com troca atômica do arquivo, para o lote paralelo não se atropelar.
  private gravar(): Promise<void> {
    this.fila = this.fila.then(async () => {
      const temporario = `${this.arquivo}.tmp`;
      await mkdir(path.dirname(this.arquivo), { recursive: true });
      await writeFile(temporario, JSON.stringify(this.dados ?? {}));
      await rename(temporario, this.arquivo);
    }).catch(() => {});
    return this.fila;
  }

  async get(key: string, updated: string, versaoPrompt: string): Promise<ResumoIssue | undefined> {
    const entrada = (await this.carregar())[key];
    return entrada && entrada.updated === updated && entrada.versaoPrompt === versaoPrompt ? entrada.resumo : undefined;
  }
  async set(key: string, updated: string, versaoPrompt: string, resumo: ResumoIssue): Promise<void> {
    (await this.carregar())[key] = { updated, versaoPrompt, resumo };
    await this.gravar();
  }
  async remover(key: string): Promise<void> {
    const dados = await this.carregar();
    if (key in dados) { delete dados[key]; await this.gravar(); }
  }
  async editar(key: string, resumo: ResumoIssue): Promise<void> {
    const dados = await this.carregar();
    const atual = dados[key];
    dados[key] = { updated: atual?.updated ?? '', versaoPrompt: atual?.versaoPrompt ?? '', resumo };
    await this.gravar();
  }
}
