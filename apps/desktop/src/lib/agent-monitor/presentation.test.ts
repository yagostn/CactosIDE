import { describe, expect, it } from 'vitest';
import { clampPercent, displayState, displayText, freshness, shortWindow, STALE_AFTER_MS, summarize, usageTone } from './presentation';

const act = (state: Parameters<typeof displayState>[0]['activity']['state'], detail = '') => ({ state, label: '', detail });

describe('estado exibido do agente', () => {
  it('instalado não é em execução, e não instalado é um estado próprio', () => {
    expect(displayState({ installed: true, activity: act('available') }).key).toBe('available');
    expect(displayState({ installed: false, activity: act('available') }).key).toBe('not-installed');
    expect(displayState({ installed: true, activity: act('disconnected') }).key).toBe('not-installed');
  });
  it('mostra a origem só quando a execução está confirmada', () => {
    expect(displayText(displayState({ installed: true, activity: act('running', 'Cactos IDE') }))).toBe('Em execução — Cactos IDE');
    expect(displayText(displayState({ installed: true, activity: act('running', 'Terminal externo') }))).toBe('Em execução — Terminal externo');
    expect(displayText(displayState({ installed: true, activity: act('unknown', 'Monitoramento externo desativado') }))).toBe('Status desconhecido');
  });
  it('login não confirmado vira "Autenticação necessária" (amarelo), mas não esconde uma execução real', () => {
    expect(displayState({ installed: true, activity: act('available'), auth: 'not-confirmed' })).toMatchObject({ key: 'auth-required', tone: 'warn' });
    expect(displayState({ installed: true, activity: act('running', 'Cactos IDE'), auth: 'not-confirmed' }).key).toBe('running');
    // sem comando de status o login não é verificável: nunca vira "necessário" por inferência
    expect(displayState({ installed: true, activity: act('available'), auth: 'unsupported' }).key).toBe('available');
    expect(displayState({ installed: true, activity: act('available'), auth: 'authenticated' }).tone).toBe('idle');
  });
  it('erro é vermelho e aprovação pendente é amarela', () => {
    expect(displayState({ installed: true, activity: act('error') })).toMatchObject({ key: 'error', tone: 'danger' });
    expect(displayState({ installed: true, activity: act('waiting') })).toMatchObject({ key: 'waiting', tone: 'warn' });
  });
});

describe('consumo', () => {
  it('tons por faixa de USO e percentuais sempre limitados a 0–100', () => {
    expect([0, 69, 70, 89, 90, 100].map(usageTone)).toEqual(['low', 'low', 'high', 'high', 'limit', 'limit']);
    expect([-5, 12.4, 99.6, 250, Number.NaN].map(clampPercent)).toEqual([0, 12, 100, 100, 0]);
  });
  it('rótulos curtos de janela', () => {
    expect(['5h', 'sem', '7d', '1h'].map(shortWindow)).toEqual(['5h', 'Semanal', 'Semanal', '1h']);
  });
  it('marca como desatualizado o dado antigo, preservando o horário da leitura', () => {
    const now = Date.parse('2026-11-04T12:00:00.000Z');
    expect(freshness('2026-11-04T11:50:00.000Z', now)).toMatchObject({ stale: false });
    const old = freshness('2026-11-04T09:00:00.000Z', now);
    expect(old.stale).toBe(true);
    expect(old.at).toBe(Date.parse('2026-11-04T09:00:00.000Z'));
    expect(freshness('', now)).toEqual({ stale: false, at: null });
    expect(STALE_AFTER_MS).toBe(1_800_000);
  });
  it('resume detectados, em execução e com consumo (só os visíveis)', () => {
    expect(summarize([
      { installed: true, custom: false, state: 'running', hasUsage: true },
      { installed: true, custom: false, state: 'available', hasUsage: false },
      { installed: false, custom: false, state: 'disconnected', hasUsage: false },
      { installed: false, custom: true, state: 'disconnected', hasUsage: false },
    ])).toEqual({ detected: 3, running: 1, withUsage: 1 });
  });
});
