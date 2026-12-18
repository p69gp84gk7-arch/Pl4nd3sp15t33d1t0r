import { describe, expect, it } from 'vitest';
import {
  newPiece,
  normalizeCompose,
  pageAspect,
  pageMillimetres,
  pagePixels,
  pageToPiece,
  pieceAt,
  pieceToPage,
} from '../src/flatten/page';

describe('page composée', () => {
  it('tourne la page en paysage', () => {
    expect(pageMillimetres({ paper: 'A3', landscape: false })).toEqual([297, 420]);
    expect(pageMillimetres({ paper: 'A3', landscape: true })).toEqual([420, 297]);
    expect(pageAspect({ paper: 'A4', landscape: true })).toBeCloseTo(210 / 297);
    expect(pageAspect({ paper: 'A4', landscape: false })).toBeCloseTo(297 / 210);
  });

  it('calcule la taille de l’image sans dépasser la limite', () => {
    const [w, h] = pagePixels({ paper: 'A4', landscape: true }, 150);
    expect([w, h]).toEqual([1753, 1240]);
    const [bw, bh] = pagePixels({ paper: 'A0', landscape: false }, 300, 16_000_000);
    expect(bw * bh).toBeLessThanOrEqual(16_000_000);
    expect(bh / bw).toBeCloseTo(1189 / 841, 2);
  });

  it('passe de la vue à la page et inversement, même tournée', () => {
    const p = { ...newPiece('Secteur', 0.6, 0.7, 0), x: 0.4, y: 0.3, width: 0.5, rotation: 30 };
    for (const [u, v] of [[0, 0], [1, 0], [0.3, 0.8], [0.5, 0.5]]) {
      const [x, y] = pieceToPage(p, u, v);
      const [u2, v2] = pageToPiece(p, x, y);
      expect(u2).toBeCloseTo(u);
      expect(v2).toBeCloseTo(v);
    }
    expect(pieceToPage(p, 0.5, 0.5)).toEqual([0.4, 0.3]);
  });

  it('trouve la vue la plus en avant sous le doigt, en tenant compte du recadrage', () => {
    const a = { ...newPiece('A', 0.5, 0.7, 0), x: 0.5, y: 0.35, width: 0.8 };
    const b = { ...newPiece('B', 0.5, 0.7, 1), x: 0.5, y: 0.35, width: 0.4 };
    expect(pieceAt([a, b], 0.5, 0.35)).toBe(1);
    expect(pieceAt([a, b], 0.2, 0.35)).toBe(0);
    expect(pieceAt([a, b], 0.99, 0.99)).toBe(-1);
    b.crop = [0, 0, 0, 0.6]; // on coupe la gauche de B
    expect(pieceAt([a, b], 0.4, 0.35)).toBe(0);
  });

  it('répare une composition abîmée', () => {
    const s = normalizeCompose({
      version: 2,
      paper: 'A2',
      landscape: false,
      background: 'rouge',
      pieces: [{ id: 'x', x: 'a', width: 99, crop: [0.9, -1], cols: 7, rows: 5, offsets: [[0, 0]] }],
    });
    expect([s.paper, s.landscape, s.background]).toEqual(['A2', false, '#ffffff']);
    const p = s.pieces[0];
    expect([p.id, p.x, p.width, p.crop, p.cols, p.rows, p.offsets]).toEqual(['x', 0.5, 3, [0.45, 0, 0, 0], 7, 5, []]);
  });
});

describe('formats et encarts', () => {
  it('gère les panneaux et le format sur mesure', async () => {
    const { pageMillimetres, newInset, normalizeCompose } = await import('../src/flatten/page');
    expect(pageMillimetres({ paper: 'P120', landscape: true })).toEqual([1200, 800]);
    expect(pageMillimetres({ paper: 'custom', landscape: false, custom: [3000, 1000] })).toEqual([1000, 3000]);
    const s = normalizeCompose({ version: 2, paper: 'custom', custom: [9000, 20], dpi: 123, legend: 'xx' });
    expect([s.custom, s.dpi, s.legend]).toEqual([[5000, 100], 150, 'none']);
    const inset = newInset('Front de neige', 0.6, 0.7, 2);
    expect(inset.frame).toEqual({ shape: 'round', color: '#0d3b66', width: 0.004, label: 'Front de neige' });
    expect(inset.x + inset.width / 2).toBeLessThanOrEqual(1);
    const kept = normalizeCompose({ version: 2, pieces: [{ ...inset, frame: { shape: 'star', color: 'x', width: 1, label: 3 } }] });
    expect(kept.pieces[0].frame).toEqual({ shape: 'round', color: '#0d3b66', width: 0.02, label: '' });
  });
});

describe('légende sur la page', () => {
  it('tient dans la page, même sur un panneau très allongé', async () => {
    const { legendBox } = await import('../src/flatten/compose');
    const a3 = legendBox(45, 1000, 707, 1);
    expect(a3.cols * a3.rows).toBeGreaterThanOrEqual(45);
    const panel = legendBox(45, 3000, 1000, 1);
    expect(panel.h).toBeLessThanOrEqual(900);
    expect(panel.w).toBeLessThanOrEqual(2700);
    expect(panel.cols * panel.rows).toBeGreaterThanOrEqual(45);
    const big = legendBox(45, 1000, 300, 3);
    expect(big.h).toBeLessThanOrEqual(270);
    expect(big.w).toBeLessThanOrEqual(900);
  });
});
