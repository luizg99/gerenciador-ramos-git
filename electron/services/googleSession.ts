import type { Session } from 'electron';

// Por que o login do Gemini caía: o Google mantém a sessão viva renovando, de tempos em tempos, o cookie
// __Secure-1PSIDTS (um "carimbo de tempo" da sessão). No Chrome isso acontece sozinho; dentro do app ele nunca
// era renovado (no disco ficava com a data do login) e, quando envelhecia, o Google pedia login de novo, mesmo com
// os outros cookies guardados. Aqui o app faz a mesma renovação enquanto está aberto, com os cookies da própria sessão.
const ROTATE_URL = 'https://accounts.google.com/RotateCookies';
const FIRST_ROTATION_MS = 5_000;
const ROTATION_INTERVAL_MS = 9 * 60_000;

export type RotationResult = 'rotated' | 'logged-out' | 'failed';

export async function rotateGoogleCookies(session: Session): Promise<RotationResult> {
  try {
    const signedIn = await session.cookies.get({ name: '__Secure-1PSID' });
    if (!signedIn.some(cookie => (cookie.domain ?? '').replace(/^\./, '').endsWith('google.com'))) return 'logged-out';
    const response = await session.fetch(ROTATE_URL, {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: '[000,"-0000000000000000000"]'
    });
    return response.ok ? 'rotated' : 'failed';
  } catch { return 'failed'; }
}

// Renova logo depois de abrir e depois a cada 9 minutos. Devolve a função que para.
export function keepGoogleSessionFresh(session: Session, log: (result: RotationResult) => void = () => {}): () => void {
  let stopped = false;
  const run = () => { if (!stopped) void rotateGoogleCookies(session).then(result => { if (!stopped) log(result); }); };
  const first = setTimeout(run, FIRST_ROTATION_MS);
  const every = setInterval(run, ROTATION_INTERVAL_MS);
  return () => { stopped = true; clearTimeout(first); clearInterval(every); };
}
