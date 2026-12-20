/**
 * Mémoire du relief : les grilles IGN sont gardées compressées, au décimètre près.
 */
import { describe, expect, it } from 'vitest';
import { packGrid, unpackGrid } from '../src/map/reliefCache';

describe('relief gardé dans l’appareil', () => {
  it('rend les altitudes au décimètre près, trous compris', () => {
    const g = new Float32Array([1790.04, 3404.26, 630, -12.3, 0, -99999, Number.NaN, 25.57]);
    const back = unpackGrid(packGrid(g), g.length)!;
    expect(back).toBeDefined();
    const expected = [1790, 3404.3, 630, -12.3, 0, -99999, -99999, 25.6];
    back.forEach((v, i) => expect(Math.abs(v - expected[i])).toBeLessThanOrEqual(0.051));
  });

  it('prend peu de place', () => {
    // Une tuile de relief de 256 × 256 (256 Ko brute) : une pente régulière.
    const g = new Float32Array(256 * 256).map((_, i) => 1500 + (i % 256) * 0.8 + Math.floor(i / 256) * 0.5);
    expect(packGrid(g).byteLength).toBeLessThan(256 * 256);
  });

  it('refuse une grille abîmée ou de mauvaise taille', () => {
    const p = packGrid(new Float32Array([1, 2, 3]));
    expect(unpackGrid(p, 4)).toBeUndefined();
    expect(unpackGrid(new Uint8Array([1, 2, 3]), 3)).toBeUndefined();
  });
});
