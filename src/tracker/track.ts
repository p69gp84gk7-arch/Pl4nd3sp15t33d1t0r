/**
 * Traqueur : calcul des statistiques d'une sortie à ski à partir des points GPS.
 *
 * - Les points trop imprécis ou impossibles (saut de plus de 160 km/h) sont écartés.
 * - Une remontée est reconnue quand on suit sa ligne en montant (au moins 40 % de sa
 *   longueur) ; le reste du temps en mouvement, on skie.
 * - Une descente est le ski entre deux remontées ; chaque passage sur une piste du plan
 *   (à moins de 35 m de son tracé) est compté.
 * - Le domaine skié est la part de la longueur des pistes passée à moins de 30 m.
 *
 * Tout est du calcul pur (testé sans navigateur).
 */
import type { Position } from 'geojson';

/** Un point GPS (temps en millisecondes, altitude et précision en mètres). */
export interface TrackPoint {
  t: number;
  lng: number;
  lat: number;
  alt?: number;
  acc?: number;
  /** Morceau de la sortie (on change de morceau après une pause : pas de trait entre les deux). */
  s?: number;
}

/** Une sortie enregistrée. */
export interface TrackSession {
  id: string;
  /** Début (millisecondes). */
  start: number;
  /** Fin ; absente tant que l'enregistrement est en cours. */
  end?: number;
  station?: string;
  points: TrackPoint[];
}

/** Une piste ou une remontée du plan, avec ses tracés. */
export interface TrackWay {
  key: string;
  name: string;
  /** Couleur de piste (verte, bleue…) ou type de remontée (chair_lift…). */
  kind: string;
  lines: Position[][];
}

export interface TrackPlan {
  pistes: TrackWay[];
  lifts: TrackWay[];
}

/** Ce que fait le skieur entre deux points. */
export type Mode = 'ski' | 'lift' | 'stop';

export interface PisteCount {
  key: string;
  name: string;
  kind: string;
  /** Nombre de descentes sur cette piste. */
  runs: number;
}

export interface LiftCount {
  key: string;
  name: string;
  kind: string;
  rides: number;
}

export interface TrackStats {
  /** Durée totale et temps en mouvement (millisecondes). */
  duration: number;
  moving: number;
  /** Distances en mètres. */
  distance: number;
  distanceSki: number;
  distanceLift: number;
  /** Dénivelés en mètres : monté (remontées comprises) et descendu. */
  up: number;
  down: number;
  /** Dénivelé descendu à ski. */
  downSki: number;
  /** Vitesses en km/h. */
  maxSpeed: number;
  avgSkiSpeed: number;
  /** Vitesse des dernières secondes (en direct). */
  speed: number;
  altMax?: number;
  altMin?: number;
  altNow?: number;
  /** Nombre de descentes et de passages en remontée. */
  runs: number;
  liftRides: number;
  pistes: PisteCount[];
  lifts: LiftCount[];
  /** Nombre de pistes différentes par couleur. */
  byKind: Record<string, number>;
  /** Part de la longueur des pistes du domaine parcourue, en %. */
  coverage: number;
  /** Mode de chaque pas (entre le point i-1 et le point i ; le premier vaut « stop »). */
  modes: Mode[];
  /** Les points gardés (après filtrage). */
  points: TrackPoint[];
  /** Altitude lissée de chaque point. */
  alts: (number | undefined)[];
  /** Piste la plus proche de chaque point skié (numéro dans le plan). */
  pisteAt: (number | undefined)[];
  /** Les descentes (points i0 à i1) et les pistes comptées pour chacune. */
  runSpans: { i0: number; i1: number; pistes: number[] }[];
  /** Les passages en remontée (points i0 à i1). */
  rideSpans: { way: number; i0: number; i1: number }[];
}

// ---------- Géométrie ----------

const R = 6_371_000;
const rad = (d: number) => (d * Math.PI) / 180;

/** Distance en mètres entre deux points. */
export function haversine(a: { lng: number; lat: number }, b: { lng: number; lat: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Un segment de tracé, en mètres locaux (x vers l'est, y vers le nord). */
interface Seg {
  way: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Distance depuis le début de la ligne au point a, et longueur totale de la ligne. */
  at: number;
  lineLen: number;
}

/** Projection locale (mètres) autour d'une latitude de référence. */
class Local {
  readonly kx: number;
  readonly ky = 111_320;
  constructor(lat0: number) {
    this.kx = 111_320 * Math.cos(rad(lat0));
  }
  x(lng: number): number {
    return lng * this.kx;
  }
  y(lat: number): number {
    return lat * this.ky;
  }
}

/** Index en grille des segments : trouve vite ceux qui passent près d'un point. */
class SegIndex {
  private cells = new Map<string, Seg[]>();
  constructor(
    private cell: number,
    segs: Seg[],
  ) {
    for (const s of segs) {
      const x0 = Math.floor(Math.min(s.ax, s.bx) / cell);
      const x1 = Math.floor(Math.max(s.ax, s.bx) / cell);
      const y0 = Math.floor(Math.min(s.ay, s.by) / cell);
      const y1 = Math.floor(Math.max(s.ay, s.by) / cell);
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const k = `${x},${y}`;
          const list = this.cells.get(k);
          if (list) list.push(s);
          else this.cells.set(k, [s]);
        }
    }
  }
  near(x: number, y: number): Seg[] {
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    const out = new Set<Seg>();
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const s of this.cells.get(`${cx + i},${cy + j}`) ?? []) out.add(s);
    return [...out];
  }
}

/** Distance d'un point à un segment, et distance parcourue le long de la ligne jusqu'au point projeté. */
function project(s: Seg, x: number, y: number): { d: number; along: number } {
  const dx = s.bx - s.ax;
  const dy = s.by - s.ay;
  const l2 = dx * dx + dy * dy;
  const u = l2 ? Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / l2)) : 0;
  return { d: Math.hypot(x - (s.ax + u * dx), y - (s.ay + u * dy)), along: s.at + u * Math.sqrt(l2) };
}

function segmentsOf(ways: TrackWay[], L: Local): Seg[] {
  const out: Seg[] = [];
  ways.forEach((w, way) => {
    for (const line of w.lines) {
      let len = 0;
      const start = out.length;
      for (let i = 0; i + 1 < line.length; i++) {
        const ax = L.x(line[i][0]);
        const ay = L.y(line[i][1]);
        const bx = L.x(line[i + 1][0]);
        const by = L.y(line[i + 1][1]);
        out.push({ way, ax, ay, bx, by, at: len, lineLen: 0 });
        len += Math.hypot(bx - ax, by - ay);
      }
      for (let i = start; i < out.length; i++) out[i].lineLen = len;
    }
  });
  return out;
}

/** La ligne la plus proche (à moins de `max` mètres) : son numéro et la part de la ligne parcourue. */
function nearest(index: SegIndex, x: number, y: number, max: number): { way: number; frac: number; d: number } | undefined {
  let best: { way: number; frac: number; d: number } | undefined;
  for (const s of index.near(x, y)) {
    const p = project(s, x, y);
    if (p.d <= max && (!best || p.d < best.d)) best = { way: s.way, frac: s.lineLen ? p.along / s.lineLen : 0, d: p.d };
  }
  return best;
}

// ---------- Nettoyage ----------

/** Précision minimale d'un point gardé (mètres). */
export const MAX_ACCURACY = 50;
/** Vitesse au-delà de laquelle un saut de position est une erreur du GPS (m/s, ~160 km/h). */
const MAX_JUMP = 45;

/** Écarte les points imprécis et les sauts impossibles. */
export function cleanPoints(points: TrackPoint[]): TrackPoint[] {
  const out: TrackPoint[] = [];
  for (const p of points) {
    if (!Number.isFinite(p.lng) || !Number.isFinite(p.lat)) continue;
    if (p.acc !== undefined && p.acc > MAX_ACCURACY) continue;
    const prev = out[out.length - 1];
    if (prev && (prev.s ?? 0) === (p.s ?? 0)) {
      const dt = (p.t - prev.t) / 1000;
      if (dt <= 0) continue;
      if (haversine(prev, p) / dt > MAX_JUMP) continue;
    }
    out.push(p);
  }
  return out;
}

/** Altitudes lissées (moyenne glissante sur 5 points), sans trou : on reprend la dernière connue. */
function smoothAlt(points: TrackPoint[]): (number | undefined)[] {
  const raw = points.map((p) => (typeof p.alt === 'number' && Number.isFinite(p.alt) ? p.alt : undefined));
  return raw.map((_, i) => {
    let sum = 0;
    let n = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(raw.length - 1, i + 2); j++) {
      const v = raw[j];
      if (v !== undefined) {
        sum += v;
        n++;
      }
    }
    return n ? sum / n : undefined;
  });
}

// ---------- Statistiques ----------

/** Seuil de dénivelé (m) : en dessous, une variation est du bruit du GPS. */
const ALT_STEP = 4;
/** Vitesse en dessous de laquelle on est à l'arrêt (m/s). */
const STOP_SPEED = 0.8;
/** Distance maximale à une remontée ou à une piste pour la suivre (m). */
const LIFT_NEAR = 30;
const PISTE_NEAR = 35;
const COVER_NEAR = 30;
/** Pas des échantillons le long des pistes, pour le domaine skié (m). */
const COVER_STEP = 25;

const emptyStats = (points: TrackPoint[]): TrackStats => ({
  duration: 0,
  moving: 0,
  distance: 0,
  distanceSki: 0,
  distanceLift: 0,
  up: 0,
  down: 0,
  downSki: 0,
  maxSpeed: 0,
  avgSkiSpeed: 0,
  speed: 0,
  runs: 0,
  liftRides: 0,
  pistes: [],
  lifts: [],
  byKind: {},
  coverage: 0,
  modes: points.map(() => 'stop'),
  points,
  alts: points.map((p) => p.alt),
  pisteAt: points.map(() => undefined),
  runSpans: [],
  rideSpans: [],
});

/** Les statistiques d'une sortie. `plan` : les pistes et remontées du domaine. */
export function trackStats(raw: TrackPoint[], plan: TrackPlan = { pistes: [], lifts: [] }, now?: number): TrackStats {
  const pts = cleanPoints(raw);
  const st = emptyStats(pts);
  if (pts.length < 2) {
    st.altNow = pts[0]?.alt;
    return st;
  }
  const L = new Local(pts[0].lat);
  const xs = pts.map((p) => L.x(p.lng));
  const ys = pts.map((p) => L.y(p.lat));
  const same = (i: number) => (pts[i].s ?? 0) === (pts[i - 1].s ?? 0);
  const step = pts.map((p, i) => (i && same(i) ? haversine(pts[i - 1], p) : 0));
  const dt = pts.map((p, i) => (i && same(i) ? (p.t - pts[i - 1].t) / 1000 : 0));

  // --- Remontées : suivre une ligne de remontée en montant ---
  const liftIndex = new SegIndex(60, segmentsOf(plan.lifts, L));
  const near = pts.map((_, i) => nearest(liftIndex, xs[i], ys[i], LIFT_NEAR));
  const modes: Mode[] = pts.map((_, i) => (i && same(i) && dt[i] > 0 && step[i] / dt[i] >= STOP_SPEED ? 'ski' : 'stop'));
  const rides: { way: number; i0: number; i1: number }[] = [];
  for (let i = 0; i < pts.length; ) {
    const n = near[i];
    if (!n) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < pts.length && near[j + 1]?.way === n.way && same(j + 1)) j++;
    const kind = plan.lifts[n.way].kind;
    // Télécabines et téléphériques se prennent aussi pour descendre.
    const both = kind === 'gondola' || kind === 'cable_car' || kind === 'mixed_lift';
    const progress = near[j]!.frac - n.frac;
    const time = (pts[j].t - pts[i].t) / 1000;
    if (time >= 30 && (progress >= 0.4 || (both && progress <= -0.4))) {
      for (let k = i + 1; k <= j; k++) modes[k] = 'lift';
      rides.push({ way: n.way, i0: i, i1: j });
    }
    i = j + 1;
  }
  st.modes = modes;

  // --- Distances, temps, vitesses ---
  for (let i = 1; i < pts.length; i++) {
    st.distance += step[i];
    if (modes[i] === 'ski') st.distanceSki += step[i];
    if (modes[i] === 'lift') st.distanceLift += step[i];
    if (modes[i] !== 'stop') st.moving += dt[i] * 1000;
  }
  st.duration = (now ?? pts[pts.length - 1].t) - pts[0].t;
  // Vitesse max : sur au moins 3 secondes (un point isolé ne suffit pas).
  let j = 0;
  for (let i = 1; i < pts.length; i++) {
    if (!same(i)) {
      j = i;
      continue;
    }
    while (j < i && (pts[i].t - pts[j + 1].t) / 1000 >= 3) j++;
    const span = (pts[i].t - pts[j].t) / 1000;
    if (span < 3 || modes[i] === 'lift') continue;
    let d = 0;
    let ok = true;
    for (let k = j + 1; k <= i; k++) {
      if (!same(k)) ok = false;
      d += step[k];
    }
    if (ok) st.maxSpeed = Math.max(st.maxSpeed, (d / span) * 3.6);
  }
  const skiTime = pts.reduce((s, _, i) => s + (modes[i] === 'ski' ? dt[i] : 0), 0);
  st.avgSkiSpeed = skiTime > 0 ? (st.distanceSki / skiTime) * 3.6 : 0;
  // Vitesse « en direct » : les 5 dernières secondes.
  const last = pts.length - 1;
  let k = last;
  while (k > 0 && same(k) && (pts[last].t - pts[k - 1].t) / 1000 <= 5) k--;
  const span = (pts[last].t - pts[k].t) / 1000;
  if (span > 0) {
    let d = 0;
    for (let q = k + 1; q <= last; q++) d += step[q];
    st.speed = (d / span) * 3.6;
  }

  // --- Altitude et dénivelés (avec un seuil contre le bruit du GPS) ---
  const alt = smoothAlt(pts);
  st.alts = alt;
  let ref: number | undefined;
  let refMode: Mode = 'stop';
  for (let i = 0; i < pts.length; i++) {
    const a = alt[i];
    if (a === undefined) continue;
    st.altMax = Math.max(st.altMax ?? a, a);
    st.altMin = Math.min(st.altMin ?? a, a);
    if (ref === undefined || (i && !same(i))) {
      ref = a;
      continue;
    }
    if (modes[i] !== 'stop') refMode = modes[i];
    if (a >= ref + ALT_STEP) {
      st.up += a - ref;
      ref = a;
    } else if (a <= ref - ALT_STEP) {
      st.down += ref - a;
      if (refMode === 'ski') st.downSki += ref - a;
      ref = a;
    }
  }
  st.altNow = alt[last];

  // --- Descentes : le ski entre deux remontées ---
  const pisteIndex = new SegIndex(60, segmentsOf(plan.pistes, L));
  const pisteLen = plan.pistes.map((w) => w.lines.reduce((s, l) => s + lineLength(l, L), 0));
  const runs: { on: Map<number, number>; i0: number; i1: number }[] = [];
  let cur: { dist: number; on: Map<number, number>; i0: number; i1: number } | undefined;
  const close = () => {
    if (cur && cur.dist >= 150) runs.push(cur);
    cur = undefined;
  };
  for (let i = 1; i < pts.length; i++) {
    if (modes[i] === 'lift' || !same(i)) {
      close();
      continue;
    }
    if (modes[i] !== 'ski') continue;
    cur ??= { dist: 0, on: new Map(), i0: i - 1, i1: i };
    cur.dist += step[i];
    cur.i1 = i;
    const p = nearest(pisteIndex, xs[i], ys[i], PISTE_NEAR);
    if (p) {
      cur.on.set(p.way, (cur.on.get(p.way) ?? 0) + step[i]);
      st.pisteAt[i] = p.way;
    }
  }
  close();
  st.runs = runs.length;
  const pisteRuns = new Map<number, number>();
  for (const r of runs) {
    const counted: number[] = [];
    for (const [way, d] of r.on) {
      // Un passage compte s'il fait au moins 150 m sur la piste (ou la moitié d'une piste courte).
      if (d >= Math.min(150, 0.5 * pisteLen[way])) {
        pisteRuns.set(way, (pisteRuns.get(way) ?? 0) + 1);
        counted.push(way);
      }
    }
    // Les pistes dans l'ordre où on les a skiées.
    const first = (w: number) => st.pisteAt.findIndex((x, k) => k >= r.i0 && x === w);
    counted.sort((a, b) => first(a) - first(b));
    st.runSpans.push({ i0: r.i0, i1: r.i1, pistes: counted });
  }
  st.pistes = [...pisteRuns.entries()]
    .map(([way, n]) => ({ key: plan.pistes[way].key, name: plan.pistes[way].name, kind: plan.pistes[way].kind, runs: n }))
    .sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name, 'fr'));
  for (const p of st.pistes) st.byKind[p.kind] = (st.byKind[p.kind] ?? 0) + 1;

  st.rideSpans = rides;
  const liftRides = new Map<number, number>();
  for (const r of rides) liftRides.set(r.way, (liftRides.get(r.way) ?? 0) + 1);
  st.liftRides = rides.length;
  st.lifts = [...liftRides.entries()]
    .map(([way, n]) => ({ key: plan.lifts[way].key, name: plan.lifts[way].name, kind: plan.lifts[way].kind, rides: n }))
    .sort((a, b) => b.rides - a.rides || a.name.localeCompare(b.name, 'fr'));

  // --- Domaine skié : échantillons le long des pistes passés à moins de 30 m ---
  st.coverage = coverage(plan.pistes, pts.filter((_, i) => modes[i] === 'ski'), L);
  return st;
}

function lineLength(line: Position[], L: Local): number {
  let d = 0;
  for (let i = 0; i + 1 < line.length; i++)
    d += Math.hypot(L.x(line[i + 1][0]) - L.x(line[i][0]), L.y(line[i + 1][1]) - L.y(line[i][1]));
  return d;
}

/** Part (en %) de la longueur des pistes passée à moins de 30 m d'un point skié. */
function coverage(pistes: TrackWay[], skied: TrackPoint[], L: Local): number {
  const cell = 50;
  const grid = new Set<string>();
  const pts = skied.map((p) => [L.x(p.lng), L.y(p.lat)] as const);
  const byCell = new Map<string, (readonly [number, number])[]>();
  for (const p of pts) {
    const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
    grid.add(k);
    const list = byCell.get(k);
    if (list) list.push(p);
    else byCell.set(k, [p]);
  }
  let total = 0;
  let done = 0;
  for (const w of pistes)
    for (const line of w.lines)
      for (let i = 0; i + 1 < line.length; i++) {
        const ax = L.x(line[i][0]);
        const ay = L.y(line[i][1]);
        const bx = L.x(line[i + 1][0]);
        const by = L.y(line[i + 1][1]);
        const len = Math.hypot(bx - ax, by - ay);
        const n = Math.max(1, Math.round(len / COVER_STEP));
        for (let q = 0; q < n; q++) {
          const u = (q + 0.5) / n;
          const x = ax + u * (bx - ax);
          const y = ay + u * (by - ay);
          total += len / n;
          const cx = Math.floor(x / cell);
          const cy = Math.floor(y / cell);
          let hit = false;
          for (let a = -1; a <= 1 && !hit; a++)
            for (let b = -1; b <= 1 && !hit; b++)
              for (const p of byCell.get(`${cx + a},${cy + b}`) ?? [])
                if (Math.hypot(p[0] - x, p[1] - y) <= COVER_NEAR) {
                  hit = true;
                  break;
                }
          if (hit) done += len / n;
        }
      }
  return total ? Math.round((1000 * done) / total) / 10 : 0;
}

// ---------- Déroulé de la journée (pour revoir la sortie) ----------

/** Un instant de la sortie. */
export interface TimelinePoint {
  t: number;
  lng: number;
  lat: number;
  /** Distance parcourue depuis le début (m). */
  dist: number;
  /** Dénivelé skié depuis le début (m). */
  downSki: number;
  alt?: number;
  /** Vitesse sur quelques secondes autour du point (km/h). */
  speed: number;
  mode: Mode;
  /** Piste ou remontée où l'on se trouve. */
  where?: string;
  whereKind?: string;
  /** Numéro du passage (descente ou remontée) dans `segments`, sinon -1. */
  segment: number;
}

/** Un passage de la journée : une descente ou une remontée. */
export interface DaySegment {
  type: 'run' | 'lift';
  /** Numéro de la descente (1, 2…) ou de la remontée. */
  n: number;
  i0: number;
  i1: number;
  t0: number;
  t1: number;
  /** Pistes de la descente (dans l'ordre), ou nom de la remontée. */
  names: string[];
  kinds: string[];
  dist: number;
  down: number;
  up: number;
  maxSpeed: number;
}

export interface Timeline {
  points: TimelinePoint[];
  segments: DaySegment[];
  /** Records de la journée : numéro du point ou du passage. */
  records: { maxSpeed?: number; altMax?: number; biggestRun?: number; longestRun?: number };
}

/** Le déroulé de la sortie : chaque instant (distance, altitude, vitesse, où l'on est) et chaque passage. */
export function timeline(st: TrackStats, plan: TrackPlan = { pistes: [], lifts: [] }): Timeline {
  const pts = st.points;
  const out: TimelinePoint[] = [];
  const same = (i: number) => i > 0 && (pts[i].s ?? 0) === (pts[i - 1].s ?? 0);
  const step = (i: number) => (same(i) ? haversine(pts[i - 1], pts[i]) : 0);
  // Les passages, dans l'ordre de la journée.
  const segs: DaySegment[] = [];
  const spans = [
    ...st.runSpans.map((r) => ({ type: 'run' as const, i0: r.i0, i1: r.i1, ways: r.pistes })),
    ...st.rideSpans.map((r) => ({ type: 'lift' as const, i0: r.i0, i1: r.i1, ways: [r.way] })),
  ].sort((a, b) => a.i0 - b.i0);
  let nRun = 0;
  let nLift = 0;
  const segAt = new Array<number>(pts.length).fill(-1);
  for (const sp of spans) {
    const ways = sp.type === 'run' ? plan.pistes : plan.lifts;
    const idx = segs.length;
    for (let i = sp.i0; i <= sp.i1; i++) segAt[i] = idx;
    segs.push({
      type: sp.type,
      n: sp.type === 'run' ? ++nRun : ++nLift,
      i0: sp.i0,
      i1: sp.i1,
      t0: pts[sp.i0].t,
      t1: pts[sp.i1].t,
      names: sp.ways.map((w) => ways[w]?.name ?? '').filter(Boolean),
      kinds: sp.ways.map((w) => ways[w]?.kind ?? ''),
      dist: 0,
      down: 0,
      up: 0,
      maxSpeed: 0,
    });
  }
  let dist = 0;
  let downSki = 0;
  for (let i = 0; i < pts.length; i++) {
    const d = step(i);
    dist += d;
    // Vitesse : sur ±2 secondes autour du point (au moins un pas de chaque côté).
    let a = i;
    let b = i;
    while (a > 0 && same(a) && pts[i].t - pts[a - 1].t <= 2000) a--;
    while (b + 1 < pts.length && same(b + 1) && pts[b + 1].t - pts[i].t <= 2000) b++;
    if (a === b && i > 0 && same(i)) a = i - 1;
    let dd = 0;
    for (let k = a + 1; k <= b; k++) dd += step(k);
    const span = (pts[b].t - pts[a].t) / 1000;
    const speed = span > 0 ? (dd / span) * 3.6 : 0;
    const alt = st.alts[i];
    const prev = st.alts[i - 1];
    if (st.modes[i] === 'ski' && alt !== undefined && prev !== undefined && alt < prev) downSki += prev - alt;
    const seg = segAt[i];
    let where: string | undefined;
    let whereKind: string | undefined;
    if (seg >= 0 && segs[seg].type === 'lift') {
      where = segs[seg].names[0];
      whereKind = segs[seg].kinds[0];
    } else if (st.pisteAt[i] !== undefined) {
      where = plan.pistes[st.pisteAt[i]!]?.name;
      whereKind = plan.pistes[st.pisteAt[i]!]?.kind;
    }
    out.push({ t: pts[i].t, lng: pts[i].lng, lat: pts[i].lat, dist, downSki, alt, speed, mode: st.modes[i], where, whereKind, segment: seg });
    if (seg >= 0) {
      const sg = segs[seg];
      if (i > sg.i0) {
        sg.dist += d;
        if (alt !== undefined && prev !== undefined) {
          if (alt < prev) sg.down += prev - alt;
          else sg.up += alt - prev;
        }
      }
      if (sg.type === 'run') sg.maxSpeed = Math.max(sg.maxSpeed, speed);
    }
  }
  // Au départ d'une descente (encore en haut de la remontée), on reprend la piste prise juste après.
  for (let i = out.length - 2; i >= 0; i--) {
    const p = out[i];
    const q = out[i + 1];
    if (!p.where && p.segment >= 0 && q.segment === p.segment && segs[p.segment].type === 'run' && q.where && q.t - p.t <= 20_000) {
      p.where = q.where;
      p.whereKind = q.whereKind;
    }
  }
  // Le dénivelé cumulé point par point suit le lissage ; on le recale sur le total officiel.
  const k = downSki > 0 ? st.downSki / downSki : 0;
  for (const p of out) p.downSki *= k;
  const best = (score: (i: number) => number, n: number): number | undefined => {
    let bi: number | undefined;
    for (let i = 0; i < n; i++) if (Number.isFinite(score(i)) && (bi === undefined || score(i) > score(bi))) bi = i;
    return bi;
  };
  const runs = segs.map((s, i) => (s.type === 'run' ? i : -1)).filter((i) => i >= 0);
  const records: Timeline['records'] = {
    maxSpeed: best((i) => (out[i].mode === 'lift' ? -1 : out[i].speed), out.length),
    altMax: best((i) => out[i].alt ?? Number.NEGATIVE_INFINITY, out.length),
  };
  if (runs.length) {
    records.biggestRun = runs[best((i) => segs[runs[i]].down, runs.length)!];
    records.longestRun = runs[best((i) => segs[runs[i]].dist, runs.length)!];
  }
  return { points: out, segments: segs, records };
}

/** Le point de la sortie le plus proche d'un instant (recherche par dichotomie). */
export function indexAt(points: { t: number }[], t: number): number {
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(points[lo - 1].t - t) < Math.abs(points[lo].t - t)) return lo - 1;
  return lo;
}

// ---------- Morceaux de trace (pour la carte) ----------

/** La trace découpée en morceaux de même mode (ski, remontée), pour la dessiner en couleurs. */
export function traceParts(st: TrackStats): { mode: Mode; coords: Position[] }[] {
  const out: { mode: Mode; coords: Position[] }[] = [];
  const pts = st.points;
  for (let i = 1; i < pts.length; i++) {
    if ((pts[i].s ?? 0) !== (pts[i - 1].s ?? 0)) continue;
    const mode: Mode = st.modes[i] === 'lift' ? 'lift' : 'ski';
    const last = out[out.length - 1];
    const a: Position = [pts[i - 1].lng, pts[i - 1].lat];
    const b: Position = [pts[i].lng, pts[i].lat];
    if (last && last.mode === mode && sameAt(last.coords[last.coords.length - 1], a)) last.coords.push(b);
    else out.push({ mode, coords: [a, b] });
  }
  return out;
}

const sameAt = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1];

// ---------- Export GPX ----------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** La sortie au format GPX (lisible par la plupart des applications de sport). */
export function toGpx(session: TrackSession, name = 'Sortie à ski'): string {
  const segs = new Map<number, TrackPoint[]>();
  for (const p of session.points) {
    const k = p.s ?? 0;
    const list = segs.get(k);
    if (list) list.push(p);
    else segs.set(k, [p]);
  }
  const trkseg = [...segs.values()]
    .map(
      (list) =>
        `    <trkseg>\n${list
          .map(
            (p) =>
              `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lng.toFixed(7)}">${p.alt !== undefined ? `<ele>${p.alt.toFixed(1)}</ele>` : ''}<time>${new Date(p.t).toISOString()}</time></trkpt>`,
          )
          .join('\n')}\n    </trkseg>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Plan des Pistes Editor" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${esc(name)}</name>
${trkseg}
  </trk>
</gpx>
`;
}

// ---------- Mise en forme ----------

/** Durée en « 2 h 05 » ou « 12 min ». */
export function formatDuration(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

/** Distance en « 850 m » ou « 12,4 km ». */
export function formatDistance(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
}
