export type RotinaClassificada = { rotina_principal: string; rotinas: string[]; observacoes?: string };

const unicas = (valores: string[]) => [...new Set(valores)];
// Só os padrões "Rotina 316", "R4116", "[504]" e "#316": um número solto no título (ex.: um ano) não é rotina.
function rotinasDoTitulo(titulo: string): string[] {
  const achados: { posicao: number; numero: string }[] = [];
  for (const padrao of [/\brotina\s*#?\s*(\d{2,5})\b/gi, /(?<![A-Za-z0-9])R(\d{2,5})\b/g, /\[(\d{2,5})\]/g, /#(\d{2,5})\b/g])
    for (const m of titulo.matchAll(padrao)) achados.push({ posicao: m.index ?? 0, numero: m[1] });
  return unicas(achados.sort((a, b) => a.posicao - b.posicao).map(a => a.numero));
}

export function classificarRotina(input: { componentes: string[]; titulo: string }): RotinaClassificada {
  const doJira = unicas(input.componentes.map(c => c.trim()).filter(c => /^\d+$/.test(c)));
  const doTitulo = rotinasDoTitulo(input.titulo);
  const diverge = doJira.length > 0 && doTitulo.length > 0 && (doJira.length !== doTitulo.length || doJira.some(r => !doTitulo.includes(r)));
  const rotinas = diverge ? doTitulo : unicas([...doJira, ...doTitulo]);
  const rotina_principal = rotinas.length === 0 ? 'sem_rotina' : rotinas.length === 1 ? rotinas[0] : 'multiplas';
  const resultado: RotinaClassificada = { rotina_principal, rotinas };
  if (diverge) resultado.observacoes = `Componente do Jira (${doJira.join(', ')}) diverge da rotina do título (${doTitulo.join(', ')}); valeu o título.`;
  return resultado;
}
