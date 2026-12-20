/**
 * Les remontées du jeu, en calcul pur : le câble (du bas vers le haut), les sièges, cabines ou
 * perches qui tournent dessus, et le trajet du skieur qui la prend.
 *
 * Positions en mètres : x vers l'est, y vers le nord, z l'altitude.
 */
import { heightAt, worldBbox, type World } from './world';

export type CarrierType = 'chair' | 'cabin' | 'tbar' | 'carpet';

/** Comment fonctionne chaque type de remontée. */
export interface LiftSpec {
  type: CarrierType;
  /** Vitesse du câble (m/s). */
  speed: number;
  /** Écart entre deux sièges, cabines ou perches (m). */
  spacing: number;
  /** Hauteur du câble en haut des pylônes (m au-dessus de la neige). */
  height: number;
  /** Hauteur du câble dans les gares (là où l'on monte et descend). */
  station: number;
  /** Écart minimal entre le câble et la neige en ligne (m). */
  clearance: number;
  /** Plus longue portée entre deux pylônes (m). */
  span: number;
}

export function liftSpec(kind: string): LiftSpec {
  if (/carpet/.test(kind)) return { type: 'carpet', speed: 1.2, spacing: 3, height: 0.4, station: 0.4, clearance: 0.4, span: 20 };
  if (/drag|t_bar|j_bar|platter|rope/.test(kind)) return { type: 'tbar', speed: 3, spacing: 14, height: 4, station: 4, clearance: 3.6, span: 60 };
  if (/gondola|mixed/.test(kind)) return { type: 'cabin', speed: 5, spacing: 45, height: 13, station: 4.3, clearance: 8, span: 400 };
  if (/cable_car/.test(kind)) return { type: 'cabin', speed: 8, spacing: 400, height: 18, station: 4.3, clearance: 10, span: 900 };
  return { type: 'chair', speed: 4.5, spacing: 15, height: 11, station: 3, clearance: 6, span: 260 };
}

/** Une remontée prête à tourner : son câble montant, du bas vers le haut. */
export interface LiftLine extends LiftSpec {
  name: string;
  kind: string;
  /** Points du câble montant (tous les 20 m environ), z = hauteur du câble. */
  pts: [number, number, number][];
  /** Distance depuis le bas pour chaque point. */
  dist: number[];
  length: number;
  /** Écart entre le câble montant et le câble descendant (m, de part et d'autre de l'axe). */
  side: number;
  /** Les pylônes : numéros des points du câble où il y en a un (sans les gares). */
  pylons: number[];
}

const SAMPLE = 20;
/** Flèche du câble au milieu d'une portée (part de la portée). */
const SAG = 0.012;

/**
 * Le profil du câble : bas dans les gares, porté par des pylônes ailleurs. Les pylônes sont
 * posés au plus loin possible, tant que le câble (droit, avec sa flèche) reste assez haut
 * au-dessus de la neige. Renvoie les numéros des points porteurs (gares comprises) et les
 * hauteurs du câble.
 */
export function cableProfile(flat: [number, number][], ground: number[], spec: LiftSpec): { tops: number[]; z: number[] } {
  const n = flat.length;
  const along = [0];
  for (let i = 1; i < n; i++) along.push(along[i - 1] + Math.hypot(flat[i][0] - flat[i - 1][0], flat[i][1] - flat[i - 1][1]));
  const total = along[n - 1];
  const topZ = (i: number) => ground[i] + (i === 0 || i === n - 1 ? spec.station : spec.height);
  // Près des gares, le câble descend : on y demande moins de hauteur.
  const need = (k: number) => {
    const d = Math.min(along[k], total - along[k]);
    return Math.min(spec.clearance, spec.station - 0.3 + d * 0.12);
  };
  const cableZ = (a: number, b: number, k: number) => {
    const t = (along[k] - along[a]) / (along[b] - along[a] || 1);
    const span = along[b] - along[a];
    return topZ(a) + (topZ(b) - topZ(a)) * t - 4 * SAG * span * t * (1 - t);
  };
  const ok = (a: number, b: number) => {
    for (let k = a + 1; k < b; k++) if (cableZ(a, b, k) - ground[k] < need(k)) return false;
    return true;
  };
  const tops = [0];
  if (spec.type === 'carpet' || spec.type === 'tbar') {
    // Tapis et téléskis suivent la neige de près.
    const every = Math.max(1, Math.round(spec.span / SAMPLE));
    for (let i = every; i < n - 1; i += every) tops.push(i);
    tops.push(n - 1);
    const z = ground.map((g) => g + spec.height);
    return { tops, z };
  }
  let a = 0;
  while (a < n - 1) {
    let b = a + 1;
    for (let j = a + 2; j < n && along[j] - along[a] <= spec.span; j++) if (ok(a, j)) b = j;
    tops.push(b);
    a = b;
  }
  const z = new Array<number>(n);
  for (let t = 0; t + 1 < tops.length; t++) for (let k = tops[t]; k <= tops[t + 1]; k++) z[k] = cableZ(tops[t], tops[t + 1], k);
  return { tops, z };
}

/** Prépare les remontées du domaine (orientées du bas vers le haut). Celles qui sortent de la grille sont écartées. */
export function liftLines(w: World): LiftLine[] {
  const [W, S, E, N] = worldBbox(w);
  const inside = ([x, y]: [number, number]) => x > W && x < E && y > S && y < N;
  const out: LiftLine[] = [];
  for (const l of w.lifts) {
    if (l.pts.length < 2 || !l.pts.every(inside)) continue;
    const spec = liftSpec(l.kind);
    let pts = l.pts;
    if (heightAt(w, ...pts[0]) > heightAt(w, ...pts[pts.length - 1])) pts = [...pts].reverse();
    const flat: [number, number][] = [];
    for (let s = 0; s + 1 < pts.length; s++) {
      const [a, b] = [pts[s], pts[s + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / SAMPLE));
      for (let t = 0; t < n; t++) flat.push([a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n]);
    }
    flat.push(pts[pts.length - 1]);
    const ground = flat.map(([x, y]) => heightAt(w, x, y));
    const { tops, z } = cableProfile(flat, ground, spec);
    const p3 = flat.map(([x, y], i): [number, number, number] => [x, y, z[i]]);
    const dist = [0];
    for (let i = 1; i < p3.length; i++)
      dist.push(dist[i - 1] + Math.hypot(p3[i][0] - p3[i - 1][0], p3[i][1] - p3[i - 1][1], p3[i][2] - p3[i - 1][2]));
    const length = dist[dist.length - 1];
    if (length < 10) continue;
    out.push({
      ...spec,
      name: l.name,
      kind: l.kind,
      pts: p3,
      dist,
      length,
      side: spec.type === 'cabin' ? 3 : spec.type === 'carpet' ? 0 : spec.type === 'tbar' ? 1.4 : 2.2,
      pylons: tops.slice(1, -1),
    });
  }
  return out;
}

/** Un point du câble : position et direction de la marche (vecteur unitaire). */
export interface CablePoint {
  x: number;
  y: number;
  z: number;
  /** Direction horizontale en radians (0 = nord, π/2 = est). */
  heading: number;
  /** Pente du câble (montée par mètre parcouru à l'horizontale). */
  slope: number;
}

/**
 * Point à la distance `s` du bas. `side` décale de côté (positif : à droite en montant).
 * `down` : sur le câble qui redescend (même point, direction inverse).
 */
export function cableAt(l: LiftLine, s: number, side = 0, down = false): CablePoint {
  const d = Math.max(0, Math.min(l.length, s));
  let i = 1;
  while (i < l.dist.length - 1 && l.dist[i] < d) i++;
  const a = l.pts[i - 1];
  const b = l.pts[i];
  const seg = l.dist[i] - l.dist[i - 1] || 1;
  const t = (d - l.dist[i - 1]) / seg;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const horiz = Math.hypot(dx, dy) || 1;
  // À droite de la marche en montant : (dy, −dx).
  const ox = (dy / horiz) * side;
  const oy = (-dx / horiz) * side;
  const heading = Math.atan2(dx, dy) + (down ? Math.PI : 0);
  const slope = ((b[2] - a[2]) / horiz) * (down ? -1 : 1);
  return { x: a[0] + dx * t + ox, y: a[1] + dy * t + oy, z: a[2] + (b[2] - a[2]) * t, heading, slope };
}

/** Un siège (cabine, perche) à un instant : où il est, et s'il monte. */
export interface Carrier extends CablePoint {
  up: boolean;
}

/**
 * Les sièges d'une remontée au temps `t` (secondes) : régulièrement espacés sur la boucle
 * (montée d'un côté, descente de l'autre), et tous avancent à la vitesse du câble.
 */
export function carriersAt(l: LiftLine, t: number): Carrier[] {
  const loop = 2 * l.length;
  const n = Math.max(2, Math.round(loop / l.spacing));
  const gap = loop / n;
  const out: Carrier[] = [];
  for (let k = 0; k < n; k++) {
    const p = (((k * gap + l.speed * t) % loop) + loop) % loop;
    if (p < l.length) out.push({ ...cableAt(l, p, l.side), up: true });
    else out.push({ ...cableAt(l, loop - p, -l.side, true), up: false });
  }
  return out;
}

/** Distance (m) au départ en bas de la remontée sous laquelle on peut la prendre. */
export const BOARD_DIST = 30;

/** La remontée qu'on peut prendre d'ici (la plus proche de son départ), ou −1. */
export function boardable(lines: LiftLine[], x: number, y: number): number {
  let best = -1;
  let bestD = BOARD_DIST;
  lines.forEach((l, i) => {
    if (l.type === 'carpet' && l.length < 15) return;
    const d = Math.hypot(l.pts[0][0] - x, l.pts[0][1] - y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Où l'on descend en haut : un peu au-delà de la gare d'arrivée, dans le prolongement du câble. */
export function arrival(l: LiftLine, beyond = 30): { x: number; y: number; heading: number } {
  const a = l.pts[l.pts.length - 2];
  const b = l.pts[l.pts.length - 1];
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const d = Math.hypot(dx, dy) || 1;
  return { x: b[0] + (dx / d) * beyond, y: b[1] + (dy / d) * beyond, heading: Math.atan2(dx, dy) };
}

/** Le trajet du skieur sur une remontée. */
export interface Ride {
  lift: number;
  /** Distance parcourue depuis le bas (m). */
  s: number;
}

/** Sur une remontée, le temps passe plus vite : un trajet de plusieurs minutes dure moins d'une minute. */
export const RIDE_FAST = 5;

/** Fait avancer le trajet ; renvoie true à l'arrivée en haut. */
export function advanceRide(r: Ride, l: LiftLine, dt: number, fast = RIDE_FAST): boolean {
  r.s = Math.min(l.length, r.s + l.speed * fast * dt);
  return r.s >= l.length;
}
