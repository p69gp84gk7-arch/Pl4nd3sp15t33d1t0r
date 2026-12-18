import { describe, expect, it } from 'vitest';
import { FLAT_GREY, greyToShade, ignWmtsUrl, LIDAR_CLASS_TILES } from '../src/map/lidar';

const px = (g: number) => new Uint8ClampedArray([g, g, g, 255]);

describe('greyToShade', () => {
  it('rend le terrain plat invisible', () => {
    const p = px(FLAT_GREY);
    greyToShade(p);
    expect(p[3]).toBe(0);
  });

  it('transforme les zones sombres en ombre noire', () => {
    const p = px(0);
    greyToShade(p, 1);
    expect([p[0], p[3]]).toEqual([20, 255]);
  });

  it('transforme les zones claires en reflet blanc', () => {
    const p = px(255);
    greyToShade(p, 1, 0.5);
    expect([p[0], p[3]]).toEqual([255, 128]);
  });

  it('laisse les pixels déjà transparents', () => {
    const p = new Uint8ClampedArray([10, 10, 10, 0]);
    greyToShade(p);
    expect([...p]).toEqual([10, 10, 10, 0]);
  });
});

describe('ignWmtsUrl', () => {
  it('construit une adresse de tuile Géoplateforme', () => {
    const url = ignWmtsUrl('MA_COUCHE', 'normal', 15, 16436, 11946);
    expect(url).toContain('LAYER=MA_COUCHE');
    expect(url).toContain('TILEMATRIX=15&TILEROW=11946&TILECOL=16436');
  });

  it('garde les repères {z}/{x}/{y} pour MapLibre', () => {
    expect(LIDAR_CLASS_TILES[0]).toContain('TILEMATRIX={z}&TILEROW={y}&TILECOL={x}');
  });
});
