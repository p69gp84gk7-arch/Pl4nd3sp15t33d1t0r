/** Naviguer dans les statistiques du traqueur : périodes, additions, records. */
import { describe, expect, it } from 'vitest';
import { bests, bucketsOf, type Outing, periodOf, pisteTotals, shiftPeriod, skiDays, valueOf } from '../src/tracker/seasons';

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m - 1, d, h).getTime();
const out = (start: number, downSki: number, maxSpeed: number, pistes: [string, number][] = []): Outing => ({
  id: `s-${start}`,
  start,
  sum: { downSki, maxSpeed, distanceSki: downSki * 5, runs: 3, pistes: pistes.length, duration: 3_600_000 },
  pistes: pistes.map(([name, runs]) => ({ key: name, name, kind: 'bleue', runs })),
});
const list = [out(at(2027, 1, 14), 3000, 70, [['Lac', 2], ['Tunnel', 1]]), out(at(2027, 1, 14, 15), 500, 40), out(at(2026, 12, 20), 2000, 82, [['Lac', 3]]), out(at(2026, 2, 3), 9000, 50)];

describe('statistiques du traqueur', () => {
  it('une saison va de septembre à août', () => {
    const s = periodOf('season', at(2027, 1, 14));
    expect(s.label).toBe('Saison 2026-2027');
    expect(periodOf('season', at(2026, 12, 20))).toEqual(s);
    expect(shiftPeriod(s, -1).label).toBe('Saison 2025-2026');
    expect(shiftPeriod(shiftPeriod(s, -1), 1)).toEqual(s);
  });

  it('mois et semaines se suivent sans trou, même au changement d’heure et d’année', () => {
    let m = periodOf('month', at(2026, 12, 31, 23));
    expect(m.label).toBe('Décembre 2026');
    m = shiftPeriod(m, 1);
    expect(m.label).toBe('Janvier 2027');
    let w = periodOf('week', at(2027, 3, 24));
    for (let k = 0; k < 6; k++) {
      expect(new Date(w.start).getDay()).toBe(1);
      const next = shiftPeriod(w, 1);
      expect(next.start).toBe(w.end);
      expect(bucketsOf(w, [])).toHaveLength(7);
      w = next;
    }
  });

  it('le graphique d’une saison montre l’hiver, et plus si l’on a skié avant ou après', () => {
    const s = periodOf('season', at(2027, 1, 14));
    const b = bucketsOf(s, list);
    expect(b.map((x) => x.short)).toEqual(['déc', 'janv', 'févr', 'mars', 'avr']);
    expect(b.map((x) => x.outings.length)).toEqual([1, 2, 0, 0, 0]);
    expect(bucketsOf(s, [out(at(2026, 11, 28), 1, 1)])[0].short).toBe('nov');
    expect(bucketsOf(periodOf('month', at(2027, 2, 1)), [])).toHaveLength(28);
  });

  it('additionne, et garde le meilleur pour la vitesse', () => {
    const season = list.slice(0, 3);
    expect(valueOf(season, 'downSki')).toBe(5500);
    expect(valueOf(season, 'maxSpeed')).toBe(82);
    expect(valueOf([], 'maxSpeed')).toBe(0);
    expect(skiDays(season)).toBe(2);
    expect(bests(season).find((r) => r.metric === 'maxSpeed')!.outing.id).toBe(list[2].id);
  });

  it('les pistes : total des descentes et sorties, de la plus récente à la plus ancienne', () => {
    const [first, second] = pisteTotals(list);
    expect(first).toMatchObject({ name: 'Lac', runs: 5 });
    expect(first.outings.map((o) => o.runs)).toEqual([2, 3]);
    expect(second).toMatchObject({ name: 'Tunnel', runs: 1 });
  });
});
