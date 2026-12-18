import { describe, expect, it } from 'vitest';
import { buildOverpassQuery } from '../src/osm/query';
import { STATIONS } from '../src/stations';

describe('buildOverpassQuery', () => {
  it("met la zone dans l'ordre attendu par Overpass (sud, ouest, nord, est)", () => {
    const q = buildOverpassQuery([0.5, 42.7, 0.6, 42.8]);
    expect(q).toContain('nwr["piste:type"](42.70000,0.50000,42.80000,0.60000)');
    expect(q).toContain('[out:json]');
    expect(q.trim().endsWith('out skel qt;')).toBe(true);
  });
});

describe('stations', () => {
  it.each(STATIONS)('$name : le centre est dans la zone téléchargée', (s) => {
    const [w, so, e, n] = s.bbox;
    expect(s.center[0]).toBeGreaterThan(w);
    expect(s.center[0]).toBeLessThan(e);
    expect(s.center[1]).toBeGreaterThan(so);
    expect(s.center[1]).toBeLessThan(n);
  });
});
