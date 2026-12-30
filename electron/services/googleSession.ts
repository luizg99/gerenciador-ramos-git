import fs from 'node:fs';
import type { Cookie, Session } from 'electron';

// Por que o login do Gemini caía: o Google mantém a sessão viva trocando, a cada ~10 minutos, o cookie __Secure-1PSIDTS.
// Quem faz a troca é a própria página do Google (o iframe accounts.google.com/RotateCookiesPage chama /RotateCookies).
// No app, a página do Gemini só existia depois de entrar na aba: sem ela aberta, ninguém renovava e a sessão vencia.
// Medido em 30/12/2026: com a página aberta (mesmo oculta) a troca acontece sozinha a cada 10 min; a chamada direta a
// /RotateCookies feita pelo app é recusada (401 com a sessão vencida, 429 com ela viva). Por isso o app mantém a página
// aberta (GeminiBrowser.keepAlive) e aqui só registra o que acontece com o cookie, para uma próxima falha deixar rastro.
const WATCHED = /^__Secure-(1PSIDTS|1PSIDRTS|1PSID)$/;
const MAX_LOG_BYTES = 256 * 1024;

export function describeSessionCookieChange(cookie: Pick<Cookie, 'name' | 'domain' | 'expirationDate'>, cause: string, removed: boolean): string | null {
  if (!WATCHED.test(cookie.name) || (cookie.domain ?? '').replace(/^\./, '') !== 'google.com') return null;
  // Toda troca gera "removido (overwrite)" seguido de "gravado": só a gravação interessa.
  if (removed && cause === 'overwrite') return null;
  if (removed) return `${cookie.name} removido (${cause})`;
  const expires = cookie.expirationDate ? ` (expira ${new Date(cookie.expirationDate * 1000).toISOString().slice(0, 10)})` : ' (sem validade)';
  return `${cookie.name} renovado${expires}`;
}

export function appendSessionLog(file: string, line: string, now = new Date()) {
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_LOG_BYTES) fs.renameSync(file, `${file}.anterior`);
    fs.appendFileSync(file, `${now.toISOString()} ${line}\n`);
  } catch { /* sem log, o app segue */ }
}

// Registra renovações e remoções do cookie de sessão do Google. Devolve a função que para.
export function watchGoogleSession(session: Session, write: (line: string) => void): () => void {
  const listener = (_event: unknown, cookie: Cookie, cause: string, removed: boolean) => {
    const line = describeSessionCookieChange(cookie, cause, removed);
    if (line) write(line);
  };
  session.cookies.on('changed', listener);
  return () => { session.cookies.removeListener('changed', listener); };
}
