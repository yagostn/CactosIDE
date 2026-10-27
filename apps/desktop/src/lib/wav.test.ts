import { describe, expect, it } from 'vitest';
import { bytesToBase64, downsample, encodeWav, mergeChunks, rms, TARGET_RATE } from './wav';

const ascii = (bytes: Uint8Array, start: number, length: number) => String.fromCharCode(...bytes.subarray(start, start + length));

describe('WAV 16 kHz para o motor local', () => {
  it('gera um cabeçalho RIFF/WAVE PCM 16-bit mono válido com o tamanho certo', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = encodeWav(samples, 16000);
    const view = new DataView(wav.buffer);
    expect(ascii(wav, 0, 4)).toBe('RIFF');
    expect(ascii(wav, 8, 4)).toBe('WAVE');
    expect(ascii(wav, 12, 4)).toBe('fmt ');
    expect(ascii(wav, 36, 4)).toBe('data');
    expect(view.getUint32(4, true)).toBe(36 + samples.length * 2);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint32(28, true)).toBe(32000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(samples.length * 2);
    expect(wav.length).toBe(44 + samples.length * 2);
    expect(view.getInt16(44 + 2 * 3, true)).toBe(0x7fff);
    expect(view.getInt16(44 + 2 * 4, true)).toBe(-0x8000);
    expect(view.getInt16(44 + 2 * 1, true)).toBe(Math.floor(0.5 * 0x7fff));
  });

  it('amostras fora de [-1, 1] são limitadas (sem estouro)', () => {
    const wav = encodeWav(new Float32Array([5, -5]));
    const view = new DataView(wav.buffer);
    expect(view.getInt16(44, true)).toBe(0x7fff);
    expect(view.getInt16(46, true)).toBe(-0x8000);
  });

  it('reduz 48 kHz e 44,1 kHz para 16 kHz mantendo a duração', () => {
    for (const rate of [48000, 44100, 32000]) {
      const seconds = 2;
      const input = new Float32Array(rate * seconds).map((_, index) => Math.sin((2 * Math.PI * 220 * index) / rate));
      const out = downsample(input, rate);
      expect(Math.abs(out.length - TARGET_RATE * seconds)).toBeLessThanOrEqual(1);
      expect(Math.max(...out)).toBeGreaterThan(0.9); // o tom continua lá (média de janelas não zera o sinal)
    }
  });

  it('mesma taxa devolve o mesmo vetor; taxa menor interpola; taxa inválida lança', () => {
    const same = new Float32Array([1, 2, 3]);
    expect(downsample(same, 16000)).toBe(same);
    expect(downsample(new Float32Array([0, 1]), 8000).length).toBe(4);
    expect(() => downsample(same, 0)).toThrow();
  });

  it('junta blocos na ordem e mede o nível (RMS) entre 0 e 1', () => {
    expect(Array.from(mergeChunks([new Float32Array([1, 2]), new Float32Array([3])]))).toEqual([1, 2, 3]);
    expect(rms(new Float32Array(0))).toBe(0);
    expect(rms(new Float32Array(100))).toBe(0);
    expect(rms(new Float32Array(100).fill(0.2))).toBeCloseTo(0.5, 5);
    expect(rms(new Float32Array(100).fill(1))).toBe(1);
  });

  it('base64 de arquivos grandes não estoura a pilha e volta idêntico', () => {
    const bytes = new Uint8Array(200_000).map((_, index) => index % 251);
    const back = Uint8Array.from(atob(bytesToBase64(bytes)), (char) => char.charCodeAt(0));
    expect(back.length).toBe(bytes.length);
    expect(back[199_999]).toBe(bytes[199_999]);
    expect(back[12345]).toBe(bytes[12345]);
  });
});
