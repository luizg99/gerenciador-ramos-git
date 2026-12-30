import { describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Session } from 'electron';
import { appendSessionLog, describeSessionCookieChange, watchGoogleSession } from '../electron/services/googleSession';
import { tempDirectory } from './helpers';

const cookie = (name: string, domain = '.google.com', expirationDate?: number) => ({ name, domain, expirationDate });

describe('registro da sessão do Google no Gemini', () => {
  it('registra a renovação do carimbo de tempo da sessão, com a validade', () => {
    expect(describeSessionCookieChange(cookie('__Secure-1PSIDTS', '.google.com', Date.UTC(2027, 11, 30) / 1000), 'inserted', false))
      .toBe('__Secure-1PSIDTS renovado (expira 2027-12-30)');
  });
  it('ignora a remoção que acompanha toda troca (overwrite), mas registra as outras remoções', () => {
    expect(describeSessionCookieChange(cookie('__Secure-1PSIDTS'), 'overwrite', true)).toBeNull();
    expect(describeSessionCookieChange(cookie('__Secure-1PSIDTS'), 'expired', true)).toBe('__Secure-1PSIDTS removido (expired)');
    expect(describeSessionCookieChange(cookie('__Secure-1PSID'), 'explicit', true)).toBe('__Secure-1PSID removido (explicit)');
  });
  it('ignora outros cookies e outros domínios', () => {
    expect(describeSessionCookieChange(cookie('SIDCC'), 'inserted', false)).toBeNull();
    expect(describeSessionCookieChange(cookie('__Secure-1PSIDTS', '.youtube.com'), 'inserted', false)).toBeNull();
    expect(describeSessionCookieChange(cookie('__Secure-1PSIDTS', '.google.com.br'), 'inserted', false)).toBeNull();
  });
  it('acompanha as mudanças da sessão até parar', () => {
    const cookies = new EventEmitter();
    const lines: string[] = [];
    const stop = watchGoogleSession({ cookies } as unknown as Session, line => lines.push(line));
    cookies.emit('changed', {}, cookie('__Secure-1PSIDTS', '.google.com', Date.UTC(2027, 0, 1) / 1000), 'inserted', false);
    cookies.emit('changed', {}, cookie('NID'), 'inserted', false);
    stop();
    cookies.emit('changed', {}, cookie('__Secure-1PSIDTS'), 'expired', true);
    expect(lines).toEqual(['__Secure-1PSIDTS renovado (expira 2027-01-01)']);
  });
  it('grava o log com data e guarda o anterior quando passa do limite', async () => {
    const file = path.join(await tempDirectory('gemini-log-'), 'gemini-sessao.log');
    appendSessionLog(file, 'x'.repeat(300 * 1024), new Date('2026-12-30T10:00:00Z'));
    appendSessionLog(file, 'depois', new Date('2026-12-30T10:10:00Z'));
    expect(await readFile(file, 'utf8')).toBe('2026-12-30T10:10:00.000Z depois\n');
    expect((await readFile(`${file}.anterior`, 'utf8')).startsWith('2026-12-30T10:00:00.000Z x')).toBe(true);
  });
});
