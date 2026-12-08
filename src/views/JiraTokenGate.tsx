import { useEffect, useState, type ReactNode } from 'react';

// Depois de abrir as Configurações, espera o campo do token aparecer (a tela troca de forma assíncrona) e põe o foco nele.
export function focusJiraTokenField() {
  let tries = 0;
  const attempt = () => {
    const field = document.getElementById('jira-token-input') as HTMLInputElement | null;
    if (field && field.offsetParent !== null) { field.scrollIntoView({ block: 'center' }); field.focus(); return; }
    if (++tries < 40) setTimeout(attempt, 50);
  };
  setTimeout(attempt, 50);
}

type TokenStatus = 'checking' | 'none' | 'ok' | 'refused';

// As telas do Jira só funcionam com o token de acesso pessoal: sem ele, mostra o aviso com o atalho para as Configurações.
// Confere de novo sempre que a tela volta a ficar ativa (o token pode ter acabado de ser salvo).
export function JiraTokenGate({ active = true, openSettings, children }: { active?: boolean; openSettings: () => void; children: ReactNode }) {
  const [status, setStatus] = useState<TokenStatus>('checking');
  useEffect(() => {
    if (!active) return;
    let current = true;
    void window.gitManager.jiraTokenStatus().then(value => { if (current) setStatus(value); }).catch(() => { if (current) setStatus('none'); });
    return () => { current = false; };
  }, [active]);
  if (status === 'ok') return <>{children}</>;
  if (status === 'checking') return null;
  return <section className="card jira-token-gate" aria-label="Token do Jira necessário">
    <span className="empty-symbol" aria-hidden="true">🔑</span>
    <h2>Configure o token do Jira</h2>
    <p>{status === 'refused'
      ? 'O Jira recusou o token salvo: ele pode ter vencido ou sido revogado. Gere um novo e cole nas Configurações.'
      : 'As telas do Jira usam o seu token de acesso pessoal. Configure uma vez nas Configurações e pronto.'}</p>
    <button className="primary" onClick={() => { openSettings(); focusJiraTokenField(); }}>Configurar token</button>
  </section>;
}
