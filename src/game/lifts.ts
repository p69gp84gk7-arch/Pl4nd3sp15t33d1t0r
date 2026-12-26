/**
 * Les remontées du jeu, en calcul pur : le câble (du bas vers le haut), les sièges, cabines ou
 * perches qui tournent dessus, et le trajet du skieur qui la prend.
 *
 * Positions en mètres : x vers l'est, y vers le nord, z l'altitude.
 */
import { heightAt, inRing, worldBbox, type World } from './world';

export type CarrierType = 'chair' | 'cabin' | 'tbar' | 'carpet';

/**
 * L'appareil à dessiner : télécabine dix places, débrayable six places, fixe quatre places
 * récent ou ancien, fixe trois places, téléski à perche, fil neige, tapis.
 */
export type LiftModel = 'cabin10' | 'six' | 'quad' | 'quadOld' | 'triple' | 'platter' | 'rope' | 'carpet';

/** Comment fonctionne chaque type de remontée. */
export interface LiftSpec {
  type: CarrierType;
  model: LiftModel;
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
  /** Plus longue portée entre deux pylônes (m), quand le plan ne dit pas où ils sont. */
  span: number;
}

/**
 * Les réglages d'une remontée d'après son type, son nombre de places et son nom. Vitesses et
 * écarts sont ceux des appareils de Superbagnères (cabines tous les 88 m à 6 m/s pour la
 * Crémaillère Express, sièges six places tous les 51 m à 5,5 m/s pour le Céciré Express…).
 */
export function liftSpec(kind: string, seats = 0, name = ''): LiftSpec {
  if (/carpet/.test(kind)) return { type: 'carpet', model: 'carpet', speed: 1.2, spacing: 3, height: 0.4, station: 0.4, clearance: 0.4, span: 20 };
  if (/rope/.test(kind)) return { type: 'tbar', model: 'rope', speed: 1.5, spacing: 8, height: 1.1, station: 1.1, clearance: 1, span: 40 };
  if (/drag|t_bar|j_bar|platter/.test(kind)) return { type: 'tbar', model: 'platter', speed: 3.2, spacing: 11, height: 4, station: 4, clearance: 3.6, span: 80 };
  if (/gondola|mixed/.test(kind)) return { type: 'cabin', model: 'cabin10', speed: 6, spacing: 88, height: 14, station: 4.3, clearance: 8, span: 260 };
  if (/cable_car/.test(kind)) return { type: 'cabin', model: 'cabin10', speed: 8, spacing: 400, height: 18, station: 4.3, clearance: 10, span: 900 };
  if (seats >= 6 || (!seats && /express|c[ée]cir[ée]/i.test(name)))
    return { type: 'chair', model: 'six', speed: 5.5, spacing: 51, height: 12, station: 3.4, clearance: 6, span: 140 };
  const model = seats > 0 && seats <= 3 ? 'triple' : seats && !/arbesquens/i.test(name) ? 'quadOld' : 'quad';
  return { type: 'chair', model, speed: 2.4, spacing: 14, height: 10, station: 3, clearance: 6, span: 100 };
}

/** Une remontée prête à tourner : son câble montant, du bas vers le haut. */
export interface LiftLine extends LiftSpec {
  name: string;
  kind: string;
  /** La ligne continue plus bas, hors du domaine : pas de gare en bas, on ne peut pas la prendre. */
  cut?: boolean;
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

const SAMPLE = 10;
/** Écart minimal entre une gare et le premier pylône, ou entre deux pylônes (m). */
const MIN_SPAN = 18;
/** Pylônes du plan : écart minimal (m) ; plus près, ce sont les poteaux d'une même gare. */
const MIN_MARK = 7;
/** Dans un creux, un pylône monte de quelques mètres pour que le câble ne casse pas (m, au plus). */
const TALLER = 9;
/** Flèche du câble au milieu d'une portée (part de la portée). */
const SAG = 0.012;

/**
 * Le profil du câble : bas dans les gares, porté par des pylônes ailleurs. `marks` : les points
 * où le plan montre un pylône ; ils y sont tous. Entre eux (ou sans eux), des pylônes sont
 * ajoutés tant que la portée est trop longue ou que le câble (droit, avec sa flèche) passe trop
 * près de la neige. Renvoie les numéros des points porteurs (gares comprises) et les hauteurs du
 * câble. `roofs` : hauteur des bâtiments sous la ligne, à survoler ; on n'y plante pas de pylône.
 */
export function cableProfile(flat: [number, number][], ground: number[], spec: LiftSpec, roofs: number[] = [], marks: number[] = []): { tops: number[]; z: number[] } {
  const n = flat.length;
  const along = [0];
  for (let i = 1; i < n; i++) along.push(along[i - 1] + Math.hypot(flat[i][0] - flat[i - 1][0], flat[i][1] - flat[i - 1][1]));
  const total = along[n - 1];
  // À côté d'un bâtiment à survoler, il faut un pylône plus haut que son toit.
  const roofNear = (i: number) => roofs.reduce((top, r, k) => (r && Math.abs(along[k] - along[i]) < 45 ? Math.max(top, r + 5) : top), 0);
  // Les pylônes proches des gares sont plus bas : le câble y descend en pente douce, sans cassure.
  const extra = new Map<number, number>();
  const topZ = (i: number) => (extra.get(i) ?? 0) + ground[i] + (i === 0 || i === n - 1 ? spec.station : Math.max(roofNear(i), Math.min(spec.height, spec.station + 1.2 + Math.min(along[i], total - along[i]) * 0.14)));
  // Près des gares, le câble descend : on y demande moins de hauteur.
  const need = (k: number) => {
    const d = Math.min(along[k], total - along[k]);
    const roof = roofs[k] ?? 0;
    return Math.max(Math.min(spec.clearance, spec.station - 0.3 + d * 0.09), roof ? roof + 3.5 : 0);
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
  // Les pylônes du plan, sauf ceux collés à une gare ou à un autre, et ceux qui tomberaient dans un bâtiment.
  const known: number[] = [];
  for (const m of marks)
    if (m > 0 && m < n - 1 && !roofs[m] && along[m] >= MIN_MARK && total - along[m] >= MIN_MARK && (!known.length || along[m] - along[known[known.length - 1]] >= MIN_MARK)) known.push(m);
  const tops = [0];
  if (spec.type === 'carpet' || spec.type === 'tbar') {
    // Tapis et téléskis suivent la neige de près.
    if (known.length) tops.push(...known);
    else for (let i = Math.max(1, Math.round(spec.span / SAMPLE)); i < n - 1; i += Math.max(1, Math.round(spec.span / SAMPLE))) tops.push(i);
    tops.push(n - 1);
    const z = ground.map((g) => g + spec.height);
    return { tops, z };
  }
  // Le plan donne les vraies portées : on ne les coupe que si le câble touche presque la neige.
  const longest = known.length ? Infinity : spec.span;
  let a = 0;
  while (a < n - 1) {
    const next = known.find((m) => m > a) ?? n - 1;
    if (along[next] - along[a] <= longest && ok(a, next)) {
      tops.push(next);
      a = next;
      continue;
    }
    // Au plus près : à une bonne distance du pylône d'avant et du suivant, hors des bâtiments.
    const free = (j: number) => along[next] - along[j] >= MIN_SPAN && !roofs[j];
    let b = a + 1;
    while (b < next && (along[b] - along[a] < MIN_SPAN || !free(b))) b++;
    for (let j = b + 1; j < next && along[j] - along[a] <= spec.span; j++) if (free(j) && ok(a, j)) b = j;
    tops.push(b);
    a = b;
  }
  // Dans un creux, le câble plongerait vers le pylône puis remonterait : ce pylône est plus haut.
  for (let pass = 0; pass < 6; pass++)
    for (let t = 1; t + 1 < tops.length; t++) {
      const [p, i, q] = [tops[t - 1], tops[t], tops[t + 1]];
      const straight = topZ(p) + ((topZ(q) - topZ(p)) * (along[i] - along[p])) / (along[q] - along[p] || 1);
      const lack = straight - 0.4 - topZ(i);
      if (lack > 0.05) extra.set(i, Math.min(TALLER, (extra.get(i) ?? 0) + lack));
    }
  const z = new Array<number>(n);
  for (let t = 0; t + 1 < tops.length; t++) for (let k = tops[t]; k <= tops[t + 1]; k++) z[k] = cableZ(tops[t], tops[t + 1], k);
  return { tops, z };
}

/** Hauteur du bâtiment sous chaque point de la ligne (0 : aucun), à `half` mètres de part et d'autre. */
function roofsUnder(w: World, flat: [number, number][], half: number): number[] {
  return flat.map(([x, y], i) => {
    const a = flat[Math.max(0, i - 1)];
    const b = flat[Math.min(flat.length - 1, i + 1)];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const [ux, uy] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
    let top = 0;
    for (const h of w.buildings) {
      if (h.height <= top || !h.ring.some(([p, q]) => Math.hypot(p - x, q - y) < 90)) continue;
      const over = [-5, 0, 5].some((l) => [-half, 0, half].some((s) => inRing(h.ring, x + ux * l + uy * s, y + uy * l - ux * s)));
      if (over) top = h.height;
    }
    return top;
  });
}

/**
 * Prépare les remontées du domaine (orientées du bas vers le haut). Si une remontée
 * vient de plus loin que la grille (la télécabine qui monte de Luchon), on garde sa partie haute. */
export function liftLines(w: World): LiftLine[] {
  const [W, S, E, N] = worldBbox(w);
  const inside = ([x, y]: [number, number]) => x > W && x < E && y > S && y < N;
  const out: LiftLine[] = [];
  for (const l of w.lifts) {
    if (l.pts.length < 2) continue;
    const spec = liftSpec(l.kind, l.seats, l.name);
    let pts = l.pts;
    const cut = !pts.every(inside);
    if (cut) {
      // Seul le bout qui est sur le domaine compte : c'est le haut de la ligne.
      const [a, b] = [inside(pts[0]), inside(pts[pts.length - 1])];
      if (a === b) continue;
      if (a) pts = [...pts].reverse();
    } else if (heightAt(w, ...pts[0]) > heightAt(w, ...pts[pts.length - 1])) pts = [...pts].reverse();
    let flat: [number, number][] = [];
    // Les sommets du tracé sont les pylônes relevés sur le plan (deux points seulement : on ne sait pas).
    let marks: number[] = [];
    for (let s = 0; s + 1 < pts.length; s++) {
      const [a, b] = [pts[s], pts[s + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / SAMPLE));
      if (s) marks.push(flat.length);
      for (let t = 0; t < n; t++) flat.push([a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n]);
    }
    flat.push(pts[pts.length - 1]);
    if (cut) {
      let from = flat.length;
      while (from > 0 && inside(flat[from - 1])) from--;
      flat = flat.slice(from);
      marks = marks.map((m) => m - from).filter((m) => m > 0);
    }
    if (flat.length < 2) continue;
    const ground = flat.map(([x, y]) => heightAt(w, x, y));
    const side = { cabin10: 3, six: 3, quad: 2.4, quadOld: 2.4, triple: 2.1, platter: 1.4, rope: 1, carpet: 0 }[spec.model];
    const { tops, z } = cableProfile(flat, ground, spec, spec.type === 'carpet' || spec.type === 'tbar' ? [] : roofsUnder(w, flat, side + 2), marks);
    const p3 = flat.map(([x, y], i): [number, number, number] => [x, y, z[i]]);
    const dist = [0];
    for (let i = 1; i < p3.length; i++)
      dist.push(dist[i - 1] + Math.hypot(p3[i][0] - p3[i - 1][0], p3[i][1] - p3[i - 1][1], p3[i][2] - p3[i - 1][2]));
    const length = dist[dist.length - 1];
    if (length < 10) continue;
    out.push({
      ...spec,
      ...(cut ? { cut } : {}),
      name: l.name,
      kind: l.kind,
      pts: p3,
      dist,
      length,
      side,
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
    if (l.cut || (l.type === 'carpet' && l.length < 15)) return;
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

/** Un trajet dure au plus ce temps (s) : sur une remontée, le temps passe plus vite. */
export const RIDE_TIME = 45;

/** Combien de fois le temps passe plus vite sur cette remontée (au moins 4 fois). */
export const rideFast = (l: LiftLine): number => Math.max(4, l.length / l.speed / RIDE_TIME);

/** Fait avancer le trajet ; renvoie true à l'arrivée en haut. */
export function advanceRide(r: Ride, l: LiftLine, dt: number, fast = rideFast(l)): boolean {
  r.s = Math.min(l.length, r.s + l.speed * fast * dt);
  return r.s >= l.length;
}
