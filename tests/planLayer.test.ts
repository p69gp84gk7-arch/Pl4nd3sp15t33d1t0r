/**
 * Perspective « comme l'Éditeur » : ce qui est affiché, titre, noms le long des tracés,
 * et côté Composer : lignes de légende et titre déplaçable.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PANORAMA, normalizePanorama } from '../src/panorama/projection';
import { layoutAlong, overlaps, runs, type Pt } from '../src/panorama/planLayer';
import { DEFAULT_COMPOSE, normalizeCompose } from '../src/flatten/page';
import { drawPage, titleHit, titleLayout } from '../src/flatten/compose';

const measure = (t: string) => [...t].length * 10;

describe('Perspective : réglages', () => {
  it('affiche tout par défaut, sans titre', () => {
    const s = normalizePanorama({});
    expect(s.lifts && s.buildings && s.services && s.roads).toBe(true);
    expect(s.title).toBe('');
    expect(s.texts.title.size).toBe(1);
    expect(DEFAULT_PANORAMA.buildings).toBe(true);
  });

  it('reprend l’ancien choix « pistes » pour les remontées', () => {
    expect(normalizePanorama({ pistes: false }).lifts).toBe(false);
    expect(normalizePanorama({ pistes: false, lifts: true }).lifts).toBe(true);
  });

  it('borne le titre, et reprend sa taille d’un ancien projet', () => {
    const s = normalizePanorama({ title: 'x'.repeat(500), titleSize: 99, buildings: false });
    expect(s.title.length).toBe(120);
    expect(s.texts.title.size).toBe(4);
    expect(s.buildings).toBe(false);
    expect(normalizePanorama({ titleSize: 0 }).texts.title.size).toBe(0.3);
  });
});

describe('Perspective : noms le long des tracés', () => {
  const line = (pts: [number, number][]): Pt[] => pts.map(([x, y]) => ({ x, y, on: true }));

  it('découpe une ligne en morceaux visibles', () => {
    const pts: Pt[] = [
      { x: 0, y: 0, on: true },
      { x: 1, y: 0, on: true },
      { x: 2, y: 0, on: false },
      { x: 3, y: 0, on: true },
      { x: 4, y: 0, on: true },
      { x: 5, y: 0, on: true },
    ];
    expect(runs(pts).map((r) => r.length)).toEqual([2, 3]);
  });

  it('écrit le nom lettre par lettre le long du tracé', () => {
    const r = layoutAlong(measure, 'Céciré', line([[0, 0], [400, 0]]), 200, 12);
    expect(r).toBeDefined();
    expect(r!.chars.map((c) => c.ch).join('')).toBe('Céciré');
    // de gauche à droite, à plat
    const xs = r!.chars.map((c) => c.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    for (const c of r!.chars) expect(Math.abs(c.a)).toBeLessThan(0.01);
  });

  it('ne met jamais le texte à l’envers', () => {
    const r = layoutAlong(measure, 'Lac', line([[400, 100], [0, 100]]), 200, 12);
    expect(r).toBeDefined();
    const xs = r!.chars.map((c) => c.x);
    expect(xs[0]).toBeLessThan(xs[xs.length - 1]);
    for (const c of r!.chars) expect(Math.abs(c.a)).toBeLessThan(Math.PI / 2);
  });

  it('renonce si la ligne est trop courte', () => {
    expect(layoutAlong(measure, 'Un nom bien trop long', line([[0, 0], [50, 0]]), 25, 12)).toBeUndefined();
  });

  it('détecte les noms qui se chevauchent', () => {
    expect(overlaps([0, 0, 10, 10], [5, 5, 15, 15])).toBe(true);
    expect(overlaps([0, 0, 10, 10], [11, 0, 20, 10])).toBe(false);
  });
});

/** Un faux contexte 2D qui retient les textes écrits. */
function fakeCtx() {
  const texts: string[] = [];
  const noop = () => undefined;
  const ctx = new Proxy(
    {
      texts,
      measureText: (t: string) => ({ width: t.length * 10 }),
      fillText: (t: string) => texts.push(t),
      createLinearGradient: () => ({ addColorStop: noop }),
      createPattern: () => null,
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    } as Record<string | symbol, unknown>,
    {
      get: (t, k) => (k in t ? t[k] : noop),
      set: (t, k, v) => {
        t[k] = v;
        return true;
      },
    },
  );
  return ctx as unknown as CanvasRenderingContext2D & { texts: string[] };
}

describe('Composer : légende et titre', () => {
  it('garde les nouveaux réglages', () => {
    const s = normalizeCompose({ titleAt: [0.2, 0.5], titleSize: 2, legendHidden: ['Verte', 3] });
    expect(s.titleAt).toEqual([0.2, 0.5]);
    expect(s.titleSize).toBe(2);
    expect(s.legendHidden).toEqual(['Verte']);
    const d = normalizeCompose({});
    expect(d.titleAt).toBeUndefined();
    expect(d.legendHidden).toEqual([]);
  });

  it('place le titre en haut au milieu, ou là où on l’a glissé', () => {
    const s = { ...DEFAULT_COMPOSE, title: 'Plan des pistes' };
    expect(titleLayout(s, 1000, 700)).toMatchObject({ x: 500 });
    const moved = { ...s, titleAt: [0.25, 0.6] as [number, number] };
    expect(titleLayout(moved, 1000, 700)).toMatchObject({ x: 250, y: 600 });
    expect(titleLayout({ ...s, title: '  ' }, 1000, 700)).toBeUndefined();
  });

  it('trouve le titre sous le doigt', () => {
    const ctx = fakeCtx();
    const s = { ...DEFAULT_COMPOSE, title: 'Plan des pistes', titleAt: [0.5, 0.3] as [number, number] };
    expect(titleHit(ctx, s, 0.5, 0.31)).toBe(true);
    expect(titleHit(ctx, s, 0.5, 0.6)).toBe(false);
    expect(titleHit(ctx, { ...s, title: '' }, 0.5, 0.31)).toBe(false);
  });

  it('n’écrit pas les lignes de légende masquées', () => {
    const legend = [
      { label: 'Verte', color: '#2e9e4f' },
      { label: 'Bleue', color: '#1f6fd1' },
    ];
    const ctx = fakeCtx();
    const s = { ...DEFAULT_COMPOSE, legend: 'tr' as const, legendHidden: ['Verte'] };
    drawPage(ctx, s, { scale: 1000, imageOf: () => null, legend });
    expect(ctx.texts).toContain('Bleue');
    expect(ctx.texts).not.toContain('Verte');
  });
});
