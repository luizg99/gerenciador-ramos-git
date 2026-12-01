// Chaves de issue do projeto DDVENDAS em qualquer texto (PDF do Jira, CSV, TXT, colagem, "issueKey in (...)").
export function extrairChaves(texto: string): string[] {
  // O PDF pode quebrar a chave logo depois do hífen: "DDVENDAS-\n64527".
  const normalizado = texto.replace(/(DDVENDAS-)[ \t]*\r?\n[ \t]*(?=\d)/gi, '$1');
  const vistas = new Set<string>();
  for (const achado of normalizado.matchAll(/\bDDVENDAS-\d+\b/gi)) vistas.add(achado[0].toUpperCase());
  return [...vistas];
}

// Issues de controle ("Regressivo ...") não são entregas.
export const parecePular = (summary: string, ignorarRegressivo: boolean) => ignorarRegressivo && /^\s*regressivo\b/i.test(summary);
