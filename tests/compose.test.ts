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
