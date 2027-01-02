/**
 * Marcher dans la neige en chaussures de ski, les skis sur le dos : l'allure selon la pente et la
 * neige, et la place de chaque pied à chaque instant du pas.
 *
 * Calcul pur : le personnage, ses traces de pas et sa vitesse suivent le même rythme.
 */
import type { SledGround } from './sled';

export interface Walker {
  x: number;
  y: number;
  z: number;
  /** Cap (radians, 0 = nord), et vitesse dans l'axe (m/s, négative à reculons). */
  heading: number;
  speed: number;
}

export const WALK = {
  /** Bon pas sur le plat, et à reculons (m/s). */
  fast: 2.8,
  back: 0.8,
  /** Pour se tourner (rad/s). */
  turn: 2.2,
  /** Même dans le plus raide, on avance un peu. */
  least: 0.75,
} as const;

/** Part d'un pas où le pied est posé. */
const DOWN = 0.6;
const ease = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/** L'allure (m/s) selon la vraie pente devant soi (positive : ça monte) et la neige. Un peu de descente aide, le raide ralentit. */
export function paceOn(climb: number, surface: 'piste' | 'snow' | 'forest'): number {
  const soft = { piste: 1, snow: 0.88, forest: 0.75 }[surface];
  return Math.max(WALK.least, WALK.fast * soft * Math.exp(-(climb > -0.08 ? 1.25 : 0.8) * Math.abs(climb + 0.08)));
}

/** Longueur d'une foulée complète (un pas de chaque pied, m) à cette vitesse, à l'échelle 1. */
export const strideOf = (speed: number): number => 0.72 + 0.42 * Math.min(2.5, Math.abs(speed));

/** Un pas de temps. Renvoie le chemin des pieds (m) : en tournant sur place, ils bougent aussi. */
export function walk(s: Walker, inp: { go: number; turn: number }, dt: number, g: SledGround): number {
  const [turn, go] = [Math.max(-1, Math.min(1, inp.turn)), Math.max(-1, Math.min(1, inp.go))];
  s.heading += turn * WALK.turn * (1 - 0.35 * Math.min(1, Math.abs(s.speed) / WALK.fast)) * dt;
  const [sn, cs] = [Math.sin(s.heading), Math.cos(s.heading)];
  const e = 1.2;
  const climb = (g.height(s.x + sn * e, s.y + cs * e) - g.height(s.x - sn * e, s.y - cs * e)) / (2 * e) / g.relief;
  const want = go > 0 ? go * paceOn(climb, g.surface(s.x, s.y)) : go * Math.min(WALK.back, paceOn(-climb, g.surface(s.x, s.y)));
  // On se lance en deux pas, on s'arrête en un.
  s.speed += (want - s.speed) * (1 - Math.exp(-dt * (Math.abs(want) > Math.abs(s.speed) ? 3.2 : 7)));
  if (!go && Math.abs(s.speed) < 0.04) s.speed = 0;
  const [x, y] = [s.x + sn * s.speed * dt, s.y + cs * s.speed * dt];
  if (g.inside(x, y)) [s.x, s.y] = [x, y];
  else s.speed = 0;
  s.z = g.height(s.x, s.y);
  return s.speed * dt + (Math.abs(s.speed) < 0.3 ? Math.abs(turn) * 0.35 * dt : 0);
}

/** La place d'un pied à cet instant, par rapport au corps (à l'échelle 1 : m, radians). */
export interface Foot {
  /** Recul (négatif : devant), et hauteur de la semelle au-dessus de la neige. */
  z: number;
  y: number;
  /** Pointe relevée (positif) ou talon décollé (négatif). */
  pitch: number;
  down: boolean;
}

/** `at` : avancée dans la foulée (0 à 1) ; `side` : pied gauche (0) ou droit (1) ; `long` : longueur de la foulée. */
export function walkLeg(at: number, side: number, long: number): Foot {
  const u = (((at + side * 0.5) % 1) + 1) % 1;
  const reach = long * DOWN;
  if (u < DOWN) {
    // Posé, il recule sous le corps aussi vite que le corps avance ; à la fin, le talon décolle.
    const t = u / DOWN;
    return { z: reach * (t - 0.5), y: 0, pitch: 0.16 * (1 - ease(t * 8)) - 0.42 * ease((t - 0.68) / 0.32), down: true };
  }
  // Puis il revient devant, genou plié, au-dessus de la neige.
  const t = (u - DOWN) / (1 - DOWN);
  return { z: reach * (0.5 - ease(t)), y: 0.17 * Math.sin(Math.PI * t) ** 1.3, pitch: -0.42 * (1 - ease(t * 1.8)) + 0.16 * ease((t - 0.5) * 2), down: false };
}

/** Le pied qui vient de se poser entre deux instants de la foulée (gauche 0, droit 1), ou rien. */
export function landed(from: number, to: number): 0 | 1 | undefined {
  for (const side of [0, 1] as const) if (Math.floor(to + side * 0.5) !== Math.floor(from + side * 0.5)) return side;
  return undefined;
}
