import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
// Mensagens do app e o README só podem citar botões que existem na tela.
const removidos = ['Gerar Gem', 'Abrir no navegador e copiar texto'];
it.each(['electron/services/geminiBrowser.ts', 'README.md'])('%s não cita botões renomeados', arquivo => {
  const texto = readFileSync(arquivo, 'utf8');
  for (const nome of removidos) expect(texto).not.toContain(nome);
});
