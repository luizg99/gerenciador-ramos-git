import { describe, expect, it, vi } from 'vitest';
import type { Session } from 'electron';
import { keepGoogleSessionFresh, rotateGoogleCookies } from '../electron/services/googleSession';

// Sessão falsa: cookies do Google (logado ou não) e o fetch da própria sessão (que manda e grava os cookies dela).
function fakeSession(loggedIn: boolean, status = 200) {
  const fetch = vi.fn(async () => new Response('', { status }));
  const get = vi.fn(async (filter: { name?: string }) => loggedIn && filter.name === '__Secure-1PSID' ? [{ name: '__Secure-1PSID', domain: '.google.com' }] : []);
  return { session: { fetch, cookies: { get } } as unknown as Session, fetch, get };
}

describe('sessão do Google no Gemini', () => {
  it('renova o carimbo de tempo da sessão pelo mesmo endereço que o Chrome usa, com os cookies da sessão', async () => {
    const { session, fetch } = fakeSession(true);
    expect(await rotateGoogleCookies(session)).toBe('rotated');
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://accounts.google.com/RotateCookies');
    expect(init).toMatchObject({ method: 'POST', credentials: 'include', body: '[000,"-0000000000000000000"]' });
  });
  it('sem login no Google não chama nada', async () => {
    const { session, fetch } = fakeSession(false);
    expect(await rotateGoogleCookies(session)).toBe('logged-out');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('resposta de erro ou falha de rede não derruba nada', async () => {
    expect(await rotateGoogleCookies(fakeSession(true, 401).session)).toBe('failed');
    const { session, fetch } = fakeSession(true);
    fetch.mockRejectedValueOnce(new TypeError('offline'));
    expect(await rotateGoogleCookies(session)).toBe('failed');
  });
  it('renova logo ao abrir e depois a cada 9 minutos, até parar', async () => {
    vi.useFakeTimers();
    try {
      const { session, fetch } = fakeSession(true);
      const stop = keepGoogleSessionFresh(session);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fetch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(9 * 60_000);
      expect(fetch).toHaveBeenCalledTimes(2);
      stop();
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});
