/**
 * Comment une machine à chenilles est posée sur la neige, en calcul pur.
 *
 * Elle ne suit pas la hauteur moyenne du sol : elle est rigide, et repose sur les points les plus
 * hauts sous ses chenilles et son ventre. C'est ce qui la fait monter sur un tas au lieu de passer
 * au travers, puis basculer en avant quand son milieu dépasse le sommet.
 */

/** Ce qui peut toucher la neige : sa place (m, en avant et à droite) et sa hauteur au-dessus du dessous des chenilles. */
type Foot = readonly [along: number, right: number, up: number];

/** Les deux chenilles, à plat sur la neige (le premier, le septième et le huitième points font le départ du calcul). */
const TRACKS: Foot[] = [-1.9, 1.9, -0.7, 0.7].flatMap((b) => [2.1, 1.4, 0.7, 0, -0.7, -1.4, -2.1].map((a): Foot => [a, b, 0]));
/** Le ventre, et les deux bouts relevés des chenilles, qui grimpent sur ce qui est devant ou derrière. */
const REST: Foot[] = [
  ...[-1.6, 0, 1.6].map((a): Foot => [a, 0, 0.34]),
  ...[-1.9, -0.7, 0.7, 1.9].flatMap((b): Foot[] => [
    [2.6, b, 0.4],
    [-2.55, b, 0.4],
  ]),
];
const FEET: Foot[] = [...TRACKS, ...REST];
const N = TRACKS.length;
/** Somme des carrés des places : de quoi trouver la pente moyenne sans tout recalculer. */
const SAA = TRACKS.reduce((t, [a]) => t + a * a, 0);
const SBB = TRACKS.reduce((t, [, b]) => t + b * b, 0);

/** Une petite bosse sous une chenille se tasse : elle ne soulève pas la machine (m). */
const SOFT = 0.08;
/** La neige tassée où une chenille s'enfonce au plus (m). */
export const SINK = 0.1;

/** Un plan : altitude au milieu de la machine, pente en avant et vers la droite (m par m, hautes = positives). */
export interface Plane {
  z: number;
  along: number;
  right: number;
}

/** Les hauteurs de neige sous les points d'appui, gardées d'un calcul à l'autre (pas de mémoire neuve). */
const heights = new Float64Array(FEET.length);
const bumps = new Float64Array(FEET.length);

/** Le plan le plus bas qui reste au-dessus de tous ces points : là où le poids pose la machine. */
function restOn(h: Float64Array): Plane {
  // Trois points d'appui qui entourent le milieu ; on remplace celui qu'un point plus haut rend inutile.
  const tri = [0, 7, 6 + 3 * 7];
  let [z, along, right] = [0, 0, 0];
  for (let n = 0; n < 30; n++) {
    const [[a0, b0], [a1, b1], [a2, b2]] = [FEET[tri[0]], FEET[tri[1]], FEET[tri[2]]];
    const [h0, h1, h2] = [h[tri[0]], h[tri[1]], h[tri[2]]];
    const det = (a1 - a0) * (b2 - b0) - (a2 - a0) * (b1 - b0);
    along = ((h1 - h0) * (b2 - b0) - (h2 - h0) * (b1 - b0)) / det;
    right = ((a1 - a0) * (h2 - h0) - (a2 - a0) * (h1 - h0)) / det;
    z = h0 - along * a0 - right * b0;
    let [best, most] = [-1, 1e-5];
    for (let i = 0; i < FEET.length; i++) {
      const over = h[i] - z - along * FEET[i][0] - right * FEET[i][1];
      if (over > most) [best, most] = [i, over];
    }
    if (best < 0) break;
    // Le poids de chaque appui au milieu de la machine, et au nouveau point.
    const share = (a: number, b: number): [number, number, number] => {
      const u = ((a - a0) * (b2 - b0) - (a2 - a0) * (b - b0)) / det;
      const v = ((a1 - a0) * (b - b0) - (a - a0) * (b1 - b0)) / det;
      return [1 - u - v, u, v];
    };
    const [mid, far] = [share(0, 0), share(FEET[best][0], FEET[best][1])];
    let [out, least] = [-1, Infinity];
    for (let k = 0; k < 3; k++) {
      if (far[k] < 1e-9) continue;
      const r = Math.max(0, mid[k]) / far[k];
      if (r < least) [out, least] = [k, r];
    }
    if (out < 0) break;
    tri[out] = best;
  }
  return { z, along, right };
}

/** La place d'un point de la machine dans le repère du jeu. */
const at = (s: { x: number; y: number }, sn: number, c: number, [a, b]: Foot): [number, number] => [s.x + a * sn + b * c, s.y + a * c - b * sn];

/**
 * Pose la machine : `height` donne l'altitude de la neige. Renvoie le plan où elle se pose, et de quoi
 * savoir de combien elle s'enfonce une fois inclinée autrement (voir `deepest`).
 */
export function stance(s: { x: number; y: number; heading: number }, height: (x: number, y: number) => number): Plane {
  const [sn, c] = [Math.sin(s.heading), Math.cos(s.heading)];
  let [z, sa, sb] = [0, 0, 0];
  for (let i = 0; i < FEET.length; i++) {
    const h = (heights[i] = height(...at(s, sn, c, FEET[i])) - FEET[i][2]);
    if (i >= N) continue;
    z += h;
    sa += FEET[i][0] * h;
    sb += FEET[i][1] * h;
  }
  const [mid, along, right] = [z / N, sa / SAA, sb / SBB];
  // Autour de la pente moyenne, les petites bosses s'écrasent ; les grosses portent la machine.
  for (let i = 0; i < FEET.length; i++) {
    const plain = mid + along * FEET[i][0] + right * FEET[i][1];
    const e = heights[i] - plain;
    bumps[i] = plain + (e > SOFT ? e - SOFT : Math.min(0, e));
  }
  return restOn(bumps);
}

/** De combien la neige dépasse le plan de la machine, au pire (m) : à demander juste après `stance`. */
export function deepest(p: Plane): number {
  let most = -Infinity;
  for (let i = 0; i < FEET.length; i++) most = Math.max(most, heights[i] - p.z - p.along * FEET[i][0] - p.right * FEET[i][1]);
  return most;
}

/** La pente moyenne du relief seul, sous les chenilles. */
export function slopeUnder(s: { x: number; y: number; heading: number }, height: (x: number, y: number) => number): { along: number; right: number } {
  const [sn, c] = [Math.sin(s.heading), Math.cos(s.heading)];
  const h = (a: number, b: number) => height(...at(s, sn, c, [a, b, 0]));
  const [fl, fr, bl, br] = [h(2.1, -1.3), h(2.1, 1.3), h(-2.1, -1.3), h(-2.1, 1.3)];
  return { along: (fl + fr - bl - br) / 8.4, right: (fr + br - fl - bl) / 5.2 };
}
