import { app, safeStorage } from 'electron';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { escolherChave } from './anthropicClient';

const file = () => path.join(app.getPath('userData'), 'anthropic-key.bin');
let cached: string | null | undefined;

// Guardada com criptografia do Windows (mesmo molde do token do Jira); só o processo principal lê. Nunca vai para a tela nem para logs.
async function lerGuardada(): Promise<string | null> {
  if (cached !== undefined) return cached;
  let raw: Buffer;
  try { raw = await readFile(file()); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') cached = null; return null; }
  if (!safeStorage.isEncryptionAvailable()) return null;
  try { cached = safeStorage.decryptString(raw); } catch { return null; }
  return cached;
}
export async function getAnthropicKey(): Promise<string | null> { return escolherChave(process.env.ANTHROPIC_API_KEY, await lerGuardada()); }
export async function anthropicKeyStatus(): Promise<'none' | 'ok'> { return (await getAnthropicKey()) ? 'ok' : 'none'; }
export async function saveAnthropicKey(key: string): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('O Windows não permitiu guardar a chave com segurança neste computador.');
  await mkdir(path.dirname(file()), { recursive: true });
  await writeFile(file(), safeStorage.encryptString(key));
  cached = key;
}
export async function clearAnthropicKey(): Promise<void> { await rm(file(), { force: true }); cached = null; }
