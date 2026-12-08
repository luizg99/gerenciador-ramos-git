import { describe, expect, it, vi } from 'vitest';
import { AppController } from '../src/controllers/appController';
import type { Api, Settings, SettingsPatch, Snapshot } from '../src/models/domain';
import { SequenciaSecreta } from '../src/models/resumos/acesso';

const ctrlShift = (key: string) => ({ control: true, shift: true, key });

describe('SequenciaSecreta (Ctrl+Shift+I e depois A)', () => {
  it('libera quando A vem logo depois de I, dentro da janela de 1,5 s', () => {
    let agora = 0;
    const s = new SequenciaSecreta(() => agora);
    expect(s.tecla(ctrlShift('I'))).toBe(false);
    agora = 1000;
    expect(s.tecla(ctrlShift('a'))).toBe(true);
  });
  it('não libera quando A demora mais que a janela', () => {
    let agora = 0;
    const s = new SequenciaSecreta(() => agora);
    s.tecla(ctrlShift('i'));
    agora = 2000;
    expect(s.tecla(ctrlShift('a'))).toBe(false);
  });
  it('A sozinho, ou sem Ctrl/Shift, nunca avança', () => {
    const s = new SequenciaSecreta(() => 0);
    expect(s.tecla(ctrlShift('a'))).toBe(false);
    s.tecla({ control: false, shift: true, key: 'i' });
    expect(s.tecla(ctrlShift('a'))).toBe(false);
    s.tecla({ control: true, shift: false, key: 'i' });
    expect(s.tecla(ctrlShift('a'))).toBe(false);
  });
  it('outra tecla no meio reinicia, e a sequência pode ser repetida depois', () => {
    const s = new SequenciaSecreta(() => 0);
    s.tecla(ctrlShift('i'));
    s.tecla(ctrlShift('x'));
    expect(s.tecla(ctrlShift('a'))).toBe(false);
    s.tecla(ctrlShift('i'));
    expect(s.tecla(ctrlShift('a'))).toBe(true);
    s.tecla(ctrlShift('i'));
    expect(s.tecla(ctrlShift('a'))).toBe(true);
  });
});

function controllerComApi(chave: 'none' | 'ok', settingsInicial: Partial<Settings> = {}, emAndamento = false) {
  const settings: Settings = { roots: [], ...settingsInicial };
  let status: 'none' | 'ok' = chave;
  const snapshot = (): Snapshot => ({ settings: { ...settings }, repositories: [], executions: [] });
  const updateSettings = vi.fn(async (patch: SettingsPatch) => { Object.assign(settings, patch); return snapshot(); });
  const api = {
    updateSettings, resumosChaveStatus: async () => status, resumosEmAndamento: async () => emAndamento,
    resumosSalvarChave: async () => { status = 'ok'; }, resumosLimparChave: async () => { status = 'none'; }
  } as unknown as Api;
  const c = new AppController(api);
  c.set({ snapshot: snapshot() });
  return { c, updateSettings };
}

describe('acesso restrito no AppController', () => {
  it('liberar sem chave configurada não grava nada e a tela continua escondida', async () => {
    const { c, updateSettings } = controllerComApi('none');
    await c.atualizarChaveAnthropic();
    await c.receberAtalho('liberar');
    expect(updateSettings).not.toHaveBeenCalled();
    expect(c.mostrarResumos).toBe(false);
  });
  it('com chave, liberar grava para sempre e mostra a tela', async () => {
    const { c, updateSettings } = controllerComApi('ok');
    await c.atualizarChaveAnthropic();
    expect(c.mostrarResumos).toBe(false);
    await c.receberAtalho('liberar');
    expect(updateSettings).toHaveBeenCalledWith({ resumosLiberado: true });
    expect(c.mostrarResumos).toBe(true);
  });
  it('a liberação gravada vale ao reabrir o app (só depende de haver chave)', async () => {
    const { c } = controllerComApi('ok', { resumosLiberado: true });
    expect(c.mostrarResumos).toBe(false);
    await c.atualizarChaveAnthropic();
    expect(c.mostrarResumos).toBe(true);
  });
  it('não oculta a tela enquanto um lote está sendo processado', async () => {
    const { c, updateSettings } = controllerComApi('ok', { resumosLiberado: true }, true);
    await c.atualizarChaveAnthropic();
    c.set({ tab: 'resumos' });
    await c.receberAtalho('liberar');
    expect(updateSettings).not.toHaveBeenCalled();
    expect(c.mostrarResumos).toBe(true);
    expect(c.getSnapshot().tab).toBe('resumos');
  });
  it('digitar o atalho da tela de novo oculta o menu e uma terceira vez mostra de novo', async () => {
    const { c, updateSettings } = controllerComApi('ok');
    await c.atualizarChaveAnthropic();
    await c.receberAtalho('liberar');
    expect(c.mostrarResumos).toBe(true);
    c.set({ tab: 'resumos' });
    await c.receberAtalho('liberar');
    expect(updateSettings).toHaveBeenLastCalledWith({ resumosLiberado: false });
    expect(c.mostrarResumos).toBe(false);
    expect(c.getSnapshot().tab).not.toBe('resumos');
    await c.receberAtalho('liberar');
    expect(updateSettings).toHaveBeenLastCalledWith({ resumosLiberado: true });
    expect(c.mostrarResumos).toBe(true);
  });
  it('o campo da chave só alterna em Configurações: Ctrl+Shift+A mostra e, digitado de novo, oculta', async () => {
    const { c, updateSettings } = controllerComApi('none');
    c.set({ tab: 'home' });
    await c.receberAtalho('revelarChave');
    expect(updateSettings).not.toHaveBeenCalled();
    expect(c.mostrarCampoChave).toBe(false);
    c.set({ tab: 'settings' });
    await c.receberAtalho('revelarChave');
    expect(updateSettings).toHaveBeenLastCalledWith({ chaveAnthropicVisivel: true });
    expect(c.mostrarCampoChave).toBe(true);
    await c.receberAtalho('revelarChave');
    expect(updateSettings).toHaveBeenLastCalledWith({ chaveAnthropicVisivel: false });
    expect(c.mostrarCampoChave).toBe(false);
  });
  it('o campo da chave revelado continua visível ao sair de Configurações', async () => {
    const { c } = controllerComApi('none');
    c.set({ tab: 'settings' });
    await c.receberAtalho('revelarChave');
    c.set({ tab: 'home' });
    expect(c.mostrarCampoChave).toBe(true);
  });
  it('remover a chave com a tela aberta volta para o início e configurar de novo traz a tela sem repetir o atalho', async () => {
    const { c } = controllerComApi('ok', { resumosLiberado: true });
    await c.atualizarChaveAnthropic();
    c.set({ tab: 'resumos' });
    await c.limparChaveAnthropic();
    expect(c.mostrarResumos).toBe(false);
    expect(c.getSnapshot().tab).not.toBe('resumos');
    await c.salvarChaveAnthropic('sk-ant-12345678901234567890');
    expect(c.mostrarResumos).toBe(true);
  });
});
