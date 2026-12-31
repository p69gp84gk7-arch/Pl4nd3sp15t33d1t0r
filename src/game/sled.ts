/**
 * La motoneige du nivoculteur, en calcul pur : une machine de 300 kg qui file sur la neige damée,
 * s'enfonce un peu dans la poudreuse, décolle sur les bosses et peine en côte. Elle peut tirer un
 * canon sur ses patins.
 */
import { G } from './physics';

export interface Sled {
  x: number;
  y: number;
  z: number;
  /** Cap (radians, 0 = nord), vitesse dans l'axe et glissade vers la droite (m/s). */
  heading: number;
  speed: number;
  side: number;
  /** Vitesse de lacet (rad/s), et guidon (−1 à 1). */
  spin: number;
  bars: number;
  /** Cabrage et dévers (radians), vitesse verticale, et en l'air. */
  pitch: number;
  roll: number;
  vz: number;
  air: boolean;
  /** Détente de la suspension : hauteur de la caisse au-dessus de sa position de repos (m). */
  hop: number;
  /** Chenille : chemin parcouru (m). */
  odo: number;
  /** Pente vue (vraie pente, sans le relief accentué), dans l'axe. */
  slope: number;
  /** Tire un canon. */
  tow: boolean;
  /** Cap de ce qu'elle tire. */
  behind: number;
  blocked: boolean;
}

export interface SledInput {
  /** Gaz (1) ou frein puis marche arrière (−1), guidon (−1 à gauche, 1 à droite). */
  go: number;
  turn: number;
}

export interface SledGround {
  height(x: number, y: number): number;
  surface(x: number, y: number): 'piste' | 'snow' | 'forest';
  inside(x: number, y: number): boolean;
  relief: number;
}

export const SLED = {
  fast: { piste: 92 / 3.6, snow: 70 / 3.6, forest: 30 / 3.6 },
  tow: 34 / 3.6,
  back: 11 / 3.6,
  /** Demi-longueur au sol, demi-voie des skis. */
  half: 1.05,
  gauge: 0.5,
  /** Distance du crochet au milieu, et longueur du timon jusqu'au canon tiré (m). */
  hitch: 1.6,
  pole: 2.9,
  /** Course de la suspension (m) : tant qu'elle suffit, les skis et la chenille restent sur la neige. */
  travel: 0.32,
} as const;

const GRIP = { piste: 1.05, snow: 0.95, forest: 0.7 };
const DRAG = { piste: 0.55, snow: 1.3, forest: 2.6 };
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Un point autour de la machine : `f` devant, `r` à droite (m). */
export const around = (s: { x: number; y: number; heading: number }, f: number, r = 0): [number, number] => [
  s.x + f * Math.sin(s.heading) + r * Math.cos(s.heading),
  s.y + f * Math.cos(s.heading) - r * Math.sin(s.heading),
];

/** Comment la machine repose sur la neige, sur ses quatre coins : hauteur, montée dans l'axe et vers la droite. */
function rest(s: { x: number; y: number; heading: number }, g: SledGround) {
  const at = (f: number, r: number) => g.height(...around(s, f, r));
  const { half: h, gauge: w } = SLED;
  const [fr, fl, br, bl] = [at(h, w), at(h, -w), at(-h, w), at(-h, -w)];
  return { z: Math.max((fr + fl + br + bl) / 4, g.height(s.x, s.y)), along: (fr + fl - br - bl) / (4 * h), right: (fr + br - fl - bl) / (4 * w) };
}

export function startSled(x: number, y: number, heading: number, g: SledGround): Sled {
  const p = rest({ x, y, heading }, g);
  return { x, y, z: p.z, heading, speed: 0, side: 0, spin: 0, bars: 0, pitch: Math.atan(p.along), roll: Math.atan(p.right), vz: 0, air: false, hop: 0, odo: 0, slope: p.along / g.relief, tow: false, behind: heading, blocked: false };
}

export function rideSled(s: Sled, inp: SledInput, dt: number, g: SledGround): void {
  for (let left = dt; left > 1e-6; left -= 1 / 90) step(s, inp, Math.min(left, 1 / 90), g);
}

function step(s: Sled, inp: SledInput, dt: number, g: SledGround): void {
  const on = g.surface(s.x, s.y);
  const v = Math.abs(s.speed);
  const from = rest(s, g).z;
  s.bars += clamp(inp.turn - s.bars, -4.5 * dt, 4.5 * dt);
  if (!s.air) {
    const n = 1 / Math.hypot(1, s.slope);
    const grip = GRIP[on] * G * n;
    const top = inp.go < 0 ? SLED.back : s.tow ? Math.min(SLED.tow, SLED.fast[on]) : SLED.fast[on];
    const heavy = s.tow ? 0.55 : 1;
    // Le moteur : fort au départ, de moins en moins en approchant de la vitesse maximale.
    let push = 0;
    if (inp.go > 0) push = s.speed < -0.2 ? 6 : 7.2 * heavy * inp.go * Math.max(0, 1 - (Math.max(0, s.speed) / top) ** 2);
    else if (inp.go < 0) push = s.speed > 0.3 ? 8.5 * inp.go : 3 * inp.go * Math.max(0, 1 - Math.max(0, -s.speed) / top);
    push = clamp(push, -grip, grip);
    // Gaz coupés, le moteur retient ; en côte, il aide à ne pas reculer.
    // Gaz coupés à petite vitesse, le frein se serre tout seul : elle ne repart pas dans la pente.
    const park = inp.go === 0 && v < 3 ? 6 * (1 - v / 3) + 2 : 0;
    const slow = DRAG[on] + 0.0022 * v * v + (inp.go === 0 ? 1.1 + park : 0) + (s.tow ? 0.5 : 0);
    const down = -G * s.slope * n;
    const before = s.speed;
    s.speed += (push + down) * dt;
    const rub = slow * dt;
    s.speed -= clamp(s.speed, -rub, rub);
    // À l'arrêt, frein serré : la chenille tient jusqu'à une pente raide.
    if (inp.go <= 0 && before * s.speed <= 0 && Math.abs(down) < grip * 0.75) s.speed = inp.go < 0 ? s.speed : 0;
    // Tourner : rayon court à basse vitesse, bornée par ce que tiennent les skis à haute vitesse.
    const rate = Math.min(1.75, 0.55 + v * 0.28, (grip * 0.95) / Math.max(2, v));
    const want = s.bars * rate * (s.speed < -0.2 ? -1 : 1) * (v < 0.15 && !inp.go ? 0 : 1);
    s.spin += clamp(want - s.spin, -6 * dt, 6 * dt);
  } else s.spin += clamp(s.bars * 0.5 - s.spin, -0.8 * dt, 0.8 * dt);
  const turn = s.spin * dt;
  s.heading += turn;
  if (!s.air) {
    // En virage, l'élan continue tout droit : la machine dérape un peu, puis les skis reprennent.
    s.side -= s.speed * turn * 0.75;
    s.side *= Math.exp(-dt * (on === 'piste' ? 5.5 : 4));
  }
  const [nx, ny] = around(s, s.speed * dt, s.side * dt);
  s.blocked = false;
  const nose = Math.sign(s.speed) * (SLED.half + 0.3);
  if (!g.inside(nx, ny) || (!s.air && nose && g.height(...around({ ...s, x: nx, y: ny }, nose)) - s.z > 1.15 + Math.abs(s.pitch) * 1.4)) {
    s.speed *= -0.15;
    s.side = 0;
    s.blocked = true;
  } else {
    s.x = nx;
    s.y = ny;
    s.odo += s.speed * dt;
  }
  const p = rest(s, g);
  // La caisse suit la neige sur ses amortisseurs. Si le sol se dérobe plus vite qu'elle ne tombe, ils
  // se détendent ; ce n'est qu'au bout de leur course que la machine décolle.
  const rise = clamp((p.z - from) / dt, -40, 40);
  s.vz -= G * dt;
  s.hop = Math.max(0, s.hop + (s.vz - rise) * dt);
  // Tant qu'elle touche, elle colle au terrain : une arête ou une descente qui se raidit ne la lance
  // pas. En montant, elle garde son élan : une vraie bosse la fait sauter.
  if (!s.hop || (!s.air && s.vz < 0)) s.vz += (rise - s.vz) * (1 - Math.exp(-dt * (s.hop ? 20 : 8)));
  const air = s.hop > SLED.travel;
  // Retombée : plus elle est dure, plus on perd de vitesse.
  if (s.air && !air) s.speed *= 1 - Math.min(0.3, Math.max(0, rise - s.vz - 4) * 0.03);
  s.air = air;
  s.z = p.z + Math.max(0, s.hop - SLED.travel);
  const ease = 1 - Math.exp(-dt * (air ? 1.2 : 11));
  s.pitch += (Math.atan(air ? s.vz / Math.max(6, v) : p.along) - s.pitch) * ease;
  s.roll += ((air ? 0 : Math.atan(p.right)) - s.roll) * ease;
  s.slope = p.along / g.relief;
  if (s.tow) {
    // Le canon suit son crochet ; en marche arrière, il est poussé droit.
    const swing = Math.atan2(Math.sin(s.heading - s.behind), Math.cos(s.heading - s.behind));
    s.behind += s.speed >= 0 ? clamp((Math.sin(swing) * s.speed * dt) / SLED.pole, -0.05, 0.05) : clamp(swing, -0.6 * dt, 0.6 * dt);
    const fold = Math.atan2(Math.sin(s.heading - s.behind), Math.cos(s.heading - s.behind));
    if (Math.abs(fold) > 1.25) s.behind = s.heading - Math.sign(fold) * 1.25;
  } else s.behind = s.heading;
}

/** Où se trouve le canon tiré. */
export function towed(s: Sled): [number, number] {
  const [x, y] = around(s, -SLED.hitch);
  return [x - Math.sin(s.behind) * SLED.pole, y - Math.cos(s.behind) * SLED.pole];
}
