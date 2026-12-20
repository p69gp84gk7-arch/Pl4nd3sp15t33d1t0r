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
  /** Hauteur du câble au-dessus de la neige (m). */
  height: number;
}

export function liftSpec(kind: string): LiftSpec {
  if (/carpet/.test(kind)) return { type: 'carpet', speed: 1.2, spacing: 3, height: 0.4 };
  if (/drag|t_bar|j_bar|platter|rope/.test(kind)) return { type: 'tbar', speed: 3, spacing: 14, height: 4 };
  if (/gondola|mixed/.test(kind)) return { type: 'cabin', speed: 5, spacing: 45, height: 12 };
  if (/cable_car/.test(kind)) return { type: 'cabin', speed: 8, spacing: 400, height: 16 };
  return { type: 'chair', speed: 4.5, spacing: 15, height: 11 };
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
}

const SAMPLE = 20;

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
    const p3 = flat.map(([x, y]): [number, number, number] => [x, y, heightAt(w, x, y) + spec.height]);
    const dist = [0];
    for (let i = 1; i < p3.length; i++)
      dist.push(dist[i - 1] + Math.hypot(p3[i][0] - p3[i - 1][0], p3[i][1] - p3[i - 1][1], p3[i][2] - p3[i - 1][2]));
    const length = dist[dist.length - 1];
    if (length < 10) continue;
    out.push({ ...spec, name: l.name, kind: l.kind, pts: p3, dist, length, side: spec.type === 'cabin' ? 3 : spec.type === 'carpet' ? 0 : 1.6 });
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
