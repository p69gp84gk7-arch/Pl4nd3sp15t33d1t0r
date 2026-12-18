import { describe, expect, it } from 'vitest';
import { createPropertyExpression, latest } from '@maplibre/maplibre-gl-style-spec';
import { labelField, mapOutputs, normalizeLegend, scaleBy, sizeFactor } from '../src/map/legend';
import { CALQUES } from '../src/map/calques';

/** MapLibre accepte-t-il cette valeur pour cette propriété des symboles ? */
function accepted(prop: 'text-field' | 'text-size' | 'icon-size', value: unknown): boolean {
  const spec = (latest as unknown as Record<string, Record<string, unknown>>).layout_symbol[prop];
  const res = createPropertyExpression(value as never, spec as never);
  if (res.result === 'error') console.log(prop, JSON.stringify(value), res.value);
  return res.result === 'success';
}

describe('légende élément par élément', () => {
  it('garde le zoom au premier niveau', () => {
    const step = ['step', ['zoom'], '', 16, ['get', 'ref']];
    expect(mapOutputs(step, (v) => ['x', v])).toEqual(['step', ['zoom'], ['x', ''], 16, ['x', ['get', 'ref']]]);
    const interp = ['interpolate', ['linear'], ['zoom'], 12, 0.3, 17, 0.5];
    expect(mapOutputs(interp, (v) => (v as number) * 2)).toEqual(['interpolate', ['linear'], ['zoom'], 12, 0.6, 17, 1]);
    expect(mapOutputs(5, (v) => (v as number) + 1)).toBe(6);
  });

  it('calcule un facteur par type', () => {
    expect(sizeFactor('equipment', {}, 1.2)).toBe(1.2);
    expect(sizeFactor('equipment', { 'equipment/snow_cannon': 0.5, 'pois/wc': 2 }, 2)).toEqual([
      'match',
      ['get', 'kind'],
      'snow_cannon',
      1,
      2,
    ]);
  });

  it('multiplie les tailles', () => {
    const k = sizeFactor('equipment', { 'equipment/snow_cannon': 0.5 }, 1);
    expect(scaleBy(10, k)).toEqual(['match', ['get', 'kind'], 'snow_cannon', 5, 10]);
    expect(scaleBy(10, 1.5)).toBe(15);
    expect(scaleBy(['get', 'x'], 1)).toEqual(['get', 'x']);
  });

  it('masque les noms des types choisis', () => {
    expect(labelField(['get', 'name'], 'pois', [])).toEqual(['get', 'name']);
    expect(labelField(['get', 'name'], 'pois', ['equipment/snow_cannon'])).toEqual(['get', 'name']);
    expect(labelField(['get', 'ref'], 'equipment', ['equipment/snow_cannon'])).toEqual([
      'case',
      ['in', ['get', 'kind'], ['literal', ['snow_cannon']]],
      '',
      ['get', 'ref'],
    ]);
  });

  it('produit des expressions acceptées par MapLibre pour tous les calques', () => {
    for (const c of CALQUES) {
      const kinds = (c.items ?? []).map((i) => i.kind);
      if (kinds.length === 0) continue;
      const sizes = { [`${c.id}/${kinds[0]}`]: 1.8 };
      const noLabels = [`${c.id}/${kinds[0]}`];
      for (const l of c.layers) {
        if (l.type !== 'symbol') continue;
        const layout = (l.layout ?? {}) as Record<string, unknown>;
        if (layout['text-field'] !== undefined) {
          expect(accepted('text-field', labelField(layout['text-field'], c.id, noLabels)), l.id).toBe(true);
          expect(accepted('text-size', scaleBy(layout['text-size'] ?? 16, sizeFactor(c.id, sizes, 1.3))), l.id).toBe(true);
        }
        if (layout['icon-image'] !== undefined) {
          expect(accepted('icon-size', scaleBy(layout['icon-size'] ?? 1, sizeFactor(c.id, sizes, 0.8))), l.id).toBe(true);
        }
      }
    }
  });

  it('nettoie des réglages abîmés', () => {
    expect(normalizeLegend(undefined)).toEqual({ sizes: {}, noLabels: [], hidden: [] });
    expect(
      normalizeLegend({ sizes: { a: 9, b: 1, c: 'x' }, noLabels: ['x', 'x', 3], hidden: 'nope' }),
    ).toEqual({ sizes: { a: 3 }, noLabels: ['x'], hidden: [] });
  });
});
