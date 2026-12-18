import { describe, expect, it } from 'vitest';
import { buildPdf, pdfPixels, pdfText, safeDpi, tiles, PDF_MAX_PIXELS } from '../src/flatten/pdf';

const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('fabrication du PDF', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  const pdf = buildPdf(
    595.28,
    841.89,
    [
      { jpeg, width: 10, height: 10, x: 0, y: 0, w: 300, h: 400 },
      { jpeg, width: 10, height: 10, x: 300, y: 400, w: 295.28, h: 441.89 },
    ],
    { title: 'Superbagnères — été', date: new Date(Date.UTC(2026, 11, 18, 10, 0, 0)) },
  );
  const t = text(pdf);

  it('a une table des positions juste pour chaque objet', () => {
    const start = Number(/startxref\n(\d+)/.exec(t)![1]);
    expect(t.slice(start, start + 4)).toBe('xref');
    const entries = t.slice(start).split('\n').slice(3, 3 + 7);
    entries.forEach((line, i) => {
      const offset = Number(line.slice(0, 10));
      expect(t.slice(offset, offset + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
    });
    expect(t.endsWith('%%EOF\n')).toBe(true);
  });

  it('pose les images à leur place (origine du PDF en bas à gauche)', () => {
    expect(t).toContain('q 300 0 0 400 0 441.89 cm /Im0 Do Q');
    expect(t).toContain('q 295.28 0 0 441.89 300 0 cm /Im1 Do Q');
    expect(t).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(t).toContain('/Filter /DCTDecode /Length 9');
  });

  it('écrit les accents du titre', () => {
    expect(pdfText('é')).toBe('<FEFF00E9>');
    expect(t).toContain(`/Title ${pdfText('Superbagnères — été')}`);
    expect(t).toContain('/CreationDate (D:20261218100000Z)');
  });

  it('découpe la page en morceaux qui la couvrent exactement', () => {
    const parts = tiles(5000, 3000, 2048);
    expect(parts).toHaveLength(6);
    expect(parts.reduce((a, p) => a + p.w * p.h, 0)).toBe(5000 * 3000);
    expect(parts[5]).toEqual({ x: 4096, y: 2048, w: 904, h: 952 });
  });

  it('baisse la finesse des très grands panneaux', () => {
    expect(pdfPixels([297, 420], 150)).toEqual([1754, 2480]);
    expect(safeDpi([297, 420], 300)).toBe(300);
    const d = safeDpi([3000, 2000], 300);
    expect(d).toBeLessThan(300);
    const [w, h] = pdfPixels([3000, 2000], d);
    expect(w * h).toBeLessThanOrEqual(PDF_MAX_PIXELS);
  });
});
