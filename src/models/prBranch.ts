// Verificação dos ramos antes de abrir o pull request: o ramo existe? tem commits que o destino ainda não tem?
export type BranchPresence = 'remote' | 'local' | 'none';
export interface PrBranchInfo { source: string; target: string; sourceState: BranchPresence; targetState: BranchPresence; ahead: number | null; description?: string }

export const PR_DESCRIPTION_LIMIT = 4000;

// Devolve o problema que impede o PR (error) ou, para um ramo só local, quantos commits ele tem para enviar (toPush).
export function prBranchProblem(info: PrBranchInfo | undefined): { error: string; toPush: number } | null {
  if (!info) return null;
  if (info.sourceState === 'none') return { error: `O ramo ${info.source} não existe (nem na sua máquina, nem no remoto). Confira o nome.`, toPush: 0 };
  if (info.targetState !== 'none' && info.ahead === 0) return { error: `O ramo ${info.source} não tem nenhum commit que não esteja em ${info.target}. Não há o que abrir no pull request.`, toPush: 0 };
  if (info.sourceState === 'local' && info.ahead && info.ahead > 0) return { error: '', toPush: info.ahead };
  return null;
}

// Junta o cálculo local (sem rede) com os commits que o Azure informou para cada par (null = o Azure não respondeu).
// Devolve null quando algum ramo publicado ficou sem resposta do Azure: aí é preciso buscar pelo git.
export function withAzureCommits(local: PrBranchInfo[], azure: ({ ahead: number; description: string } | null)[]): PrBranchInfo[] | null {
  if (local.some((item, index) => !azure[index] && item.sourceState !== 'local')) return null;
  return local.map((item, index) => {
    const found = azure[index];
    return found ? { ...item, sourceState: 'remote', targetState: 'remote', ahead: found.ahead, description: found.description || undefined } : item;
  });
}

// Depois de uma falha de rede ou credencial, deixa o Azure de lado por 2 minutos e vai direto pelo git (sem esperar o tempo limite a cada mudança na tela).
export function azureGate(now: () => number = Date.now, pauseMs = 120_000) {
  let until = 0;
  return { available: () => now() >= until, failed: () => { until = now() + pauseMs; } };
}
