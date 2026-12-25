/**
 * Traqueur : statistiques d'une journée simulée (deux montées en télésiège, deux
 * descentes sur une piste bleue), nettoyage des points GPS, export GPX.
 */
import { describe, expect, it } from 'vitest';
import { lostMinutes } from '../src/tracker/recorder';
import { cleanPoints, formatDistance, formatDuration, haversine, indexAt, timeline, toGpx, type TrackPlan, type TrackPoint, trackStats, traceParts } from '../src/tracker/track';

const LNG = 0.57;
const LAT0 = 42.76;
const LAT1 = 42.77; // environ 1,1 km plus au nord
const EAST = 0.0012; // environ 100 m plus à l'est

const plan: TrackPlan = {
  lifts: [{ key: 'remontee:tsd', name: 'Télésiège', kind: 'chair_lift', lines: [[[LNG, LAT0], [LNG, LAT1]]] }],
  pistes: [
    { key: 'piste:bleue', name: 'La Bleue', kind: 'bleue', lines: [[[LNG + EAST, LAT1], [LNG + EAST, LAT0]]] },
    { key: 'piste:noire', name: 'La Noire', kind: 'noire', lines: [[[LNG + 3 * EAST, LAT1], [LNG + 3 * EAST, LAT0]]] },
  ],
};

/** Une journée : montée (5 m/s, +400 m), descente (12 m/s, -400 m), deux fois. */
function day(): TrackPoint[] {
  const pts: TrackPoint[] = [];
  let t = Date.UTC(2026, 0, 10, 9);
  const go = (lng0: number, lat0: number, lat1: number, alt0: number, alt1: number, speed: number) => {
    const len = haversine({ lng: lng0, lat: lat0 }, { lng: lng0, lat: lat1 });
    const n = Math.round(len / speed / 2); // un point toutes les 2 s
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      pts.push({ t, lng: lng0, lat: lat0 + u * (lat1 - lat0), alt: alt0 + u * (alt1 - alt0), acc: 5 });
      t += 2000;
    }
  };
  // Quelques pas (20 s) entre l'arrivée de la remontée et le haut de la piste, et retour.
  const walk = (lat: number, from: number, to: number, alt: number) => {
    for (let i = 1; i < 10; i++) {
      pts.push({ t, lng: from + (i / 10) * (to - from), lat, alt, acc: 5 });
      t += 2000;
    }
  };
  for (let k = 0; k < 2; k++) {
    go(LNG, LAT0, LAT1, 1400, 1800, 5);
    walk(LAT1, LNG, LNG + EAST, 1800);
    go(LNG + EAST, LAT1, LAT0, 1800, 1400, 12);
    walk(LAT0, LNG + EAST, LNG, 1400);
  }
  return pts;
}

describe('traqueur : statistiques d’une sortie', () => {
  const st = trackStats(day(), plan);

  it('reconnaît les remontées et les descentes', () => {
    expect(st.liftRides).toBe(2);
    expect(st.lifts).toEqual([{ key: 'remontee:tsd', name: 'Télésiège', kind: 'chair_lift', rides: 2 }]);
    expect(st.runs).toBe(2);
    expect(st.pistes).toEqual([{ key: 'piste:bleue', name: 'La Bleue', kind: 'bleue', runs: 2 }]);
    expect(st.byKind).toEqual({ bleue: 1 });
  });

  it('distances, dénivelés et vitesses', () => {
    expect(st.distanceSki).toBeGreaterThan(2000);
    expect(st.distanceSki).toBeLessThan(2600); // + le passage entre la remontée et la piste
    expect(st.distanceLift).toBeGreaterThan(2000);
    // Dénivelé descendu à ski : 2 × 400 m (le lissage rogne un peu les extrémités).
    expect(st.downSki).toBeGreaterThan(700);
    expect(st.downSki).toBeLessThan(820);
    expect(st.up).toBeGreaterThan(650);
    expect(st.maxSpeed).toBeGreaterThan(40);
    expect(st.maxSpeed).toBeLessThan(47);
    expect(st.avgSkiSpeed).toBeGreaterThan(34);
    expect(st.altMax).toBeGreaterThan(1750);
    expect(st.altMin).toBeLessThan(1450);
  });

  it('domaine skié : la moitié de la longueur des pistes', () => {
    expect(st.coverage).toBeGreaterThan(45);
    expect(st.coverage).toBeLessThan(55);
  });

  it('trace en morceaux ski / remontée', () => {
    expect(traceParts(st).map((p) => p.mode)).toEqual(['lift', 'ski', 'lift', 'ski']);
  });

  it('descendre le long d’un télésiège n’est pas une remontée', () => {
    const pts = day().filter((p) => p.lng === LNG + EAST).map((p) => ({ ...p, lng: LNG }));
    const s = trackStats(pts, plan);
    expect(s.liftRides).toBe(0);
    expect(s.runs).toBe(1); // les deux descentes se suivent sans remontée entre elles
  });
});

describe('traqueur : points GPS', () => {
  it('écarte les points imprécis et les sauts impossibles', () => {
    const t = 1_000_000;
    const pts: TrackPoint[] = [
      { t, lng: 0.57, lat: 42.76, acc: 5 },
      { t: t + 1000, lng: 0.57, lat: 42.7601, acc: 120 },
      { t: t + 2000, lng: 0.6, lat: 42.76, acc: 5 }, // 2,4 km en 2 s
      { t: t + 3000, lng: 0.57, lat: 42.7601, acc: 5 },
    ];
    expect(cleanPoints(pts).map((p) => p.t)).toEqual([t, t + 3000]);
  });

  it('une pause ne compte pas la distance entre les deux morceaux', () => {
    const t = 1_000_000;
    const pts: TrackPoint[] = [
      { t, lng: 0.57, lat: 42.76, s: 0 },
      { t: t + 10_000, lng: 0.57, lat: 42.7601, s: 0 },
      { t: t + 600_000, lng: 0.58, lat: 42.76, s: 1 },
      { t: t + 610_000, lng: 0.58, lat: 42.7601, s: 1 },
    ];
    const s = trackStats(pts);
    expect(s.distance).toBeGreaterThan(20);
    expect(s.distance).toBeLessThan(25);
  });

  it('export GPX et mise en forme', () => {
    const gpx = toGpx({ id: 'a', start: 0, points: [{ t: 0, lng: 0.57, lat: 42.76, alt: 1500 }] }, 'Sortie <test>');
    expect(gpx).toContain('<trkpt lat="42.7600000" lon="0.5700000"><ele>1500.0</ele><time>1970-01-01T00:00:00.000Z</time></trkpt>');
    expect(gpx).toContain('<name>Sortie &lt;test&gt;</name>');
    expect(formatDuration(125 * 60_000)).toBe('2 h 05');
    expect(formatDuration(12 * 60_000)).toBe('12 min');
    expect(formatDistance(850)).toBe('850 m');
    expect(formatDistance(12_400)).toMatch(/^12,4\skm$/);
  });
});

describe('traqueur : revoir la journée', () => {
  const st = trackStats(day(), plan);
  const tl = timeline(st, plan);

  it('les passages dans l’ordre, avec leurs pistes et leurs chiffres', () => {
    expect(tl.segments.map((s) => `${s.type}${s.n}:${s.names.join(',')}`)).toEqual([
      'lift1:Télésiège',
      'run1:La Bleue',
      'lift2:Télésiège',
      'run2:La Bleue',
    ]);
    const run = tl.segments[1];
    expect(run.down).toBeGreaterThan(330);
    expect(run.maxSpeed).toBeGreaterThan(40);
    expect(run.maxSpeed).toBeLessThan(47);
    expect(run.t1).toBeGreaterThan(run.t0);
  });

  it('chaque instant : distance et dénivelé cumulés, vitesse, où l’on est', () => {
    const pts = tl.points;
    expect(pts.length).toBe(st.points.length);
    expect(pts[pts.length - 1].dist).toBeCloseTo(st.distance, 0);
    expect(pts[pts.length - 1].downSki).toBeCloseTo(st.downSki, 0);
    const onLift = pts[tl.segments[0].i0 + 20];
    expect(onLift).toMatchObject({ mode: 'lift', where: 'Télésiège', whereKind: 'chair_lift' });
    expect(onLift.speed).toBeGreaterThan(16);
    expect(onLift.speed).toBeLessThan(20);
    const onRun = pts[tl.segments[1].i0 + 20];
    expect(onRun).toMatchObject({ mode: 'ski', where: 'La Bleue', whereKind: 'bleue', segment: 1 });
  });

  it('records et recherche par l’heure', () => {
    expect(tl.points[tl.records.maxSpeed!].mode).toBe('ski');
    expect(tl.segments[tl.records.biggestRun!].type).toBe('run');
    expect(tl.points[tl.records.altMax!].alt).toBeGreaterThan(1790);
    expect(indexAt(tl.points, tl.points[37].t + 500)).toBe(37);
    expect(indexAt(tl.points, 0)).toBe(0);
    expect(indexAt(tl.points, Number.MAX_SAFE_INTEGER)).toBe(tl.points.length - 1);
  });
});

describe('téléphone verrouillé pendant une sortie', () => {
  it('compte les minutes sans GPS au retour sur la page', () => {
    const t = Date.parse('2026-12-25T10:00:00Z');
    expect(lostMinutes(t, t + 20_000)).toBe(0);
    expect(lostMinutes(t, t + 12 * 60_000)).toBe(12);
  });
});
