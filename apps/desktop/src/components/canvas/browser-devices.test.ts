import { describe, expect, it } from 'vitest';
import { DEVICE_PRESETS, deviceSize, findDevice, fitScale } from './browser-devices';

describe('predefinições de tela', () => {
  it('inclui os aparelhos pedidos', () => {
    const ids = DEVICE_PRESETS.map((preset) => preset.id);
    for (const id of ['iphone-18-pro-max', 'pixel-9-pro', 'macbook-pro-14', 'fullhd-1920x1080', 'wuxga-1920x1200', 'hd-1366x720', 'ipad-pro-11']) expect(ids).toContain(id);
  });
  it('id desconhecido cai em "ajustar ao painel"', () => expect(findDevice('x').id).toBe('fit'));
  it('só celulares e tablets giram', () => {
    expect(deviceSize(findDevice('iphone-16'), true)).toEqual({ width: 852, height: 393 });
    expect(deviceSize(findDevice('fullhd-1920x1080'), true)).toEqual({ width: 1920, height: 1080 });
  });
  it('escala nunca passa de 1 e reduz para caber', () => {
    expect(fitScale(findDevice('iphone-16'), false, 2000, 2000)).toBe(1);
    expect(fitScale(findDevice('fullhd-1920x1080'), false, 960, 2000)).toBeLessThan(0.5);
  });
});
