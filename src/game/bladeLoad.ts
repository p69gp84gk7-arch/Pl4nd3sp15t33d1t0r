/**
 * La neige dans la lame, en calcul pur. Elle est rangée par bandes, de la gauche à la droite de la
 * lame : on la prend là où elle est, elle s'étale, elle glisse du côté où la lame est tournée, elle
 * s'échappe par les bouts, et elle remplit les creux juste devant elle.
 */
import type { Patch, SnowPack } from './snowpack';

/** Bandes de la lame, de gauche à droite. */
export const COLS = 9;
export const emptyBlade = (): number[] => new Array<number>(COLS).fill(0);
export const total = (snow: number[]): number => snow.reduce((t, v) => t + v, 0);

/**
 * Entre deux coups de lame, la neige s'étale dans la lame et glisse vers le côté qui recule.
 * `slide` : −1 (tout à gauche) à 1 (tout à droite), 0 quand la lame est droite.
 */
export function slideAlong(snow: number[], slide: number): void {
  const t = 0.34 * Math.min(1, Math.abs(slide));
  if (t > 0) {
    if (slide > 0) for (let i = COLS - 2; i >= 0; i--) move(snow, i, i + 1, snow[i] * t);
    else for (let i = 1; i < COLS; i++) move(snow, i, i - 1, snow[i] * t);
  }
  for (let n = 0; n < 2; n++) for (let i = 0; i < COLS - 1; i++) move(snow, i, i + 1, (snow[i] - snow[i + 1]) * 0.22);
}

function move(snow: number[], from: number, to: number, v: number): void {
  snow[from] -= v;
  snow[to] += v;
}

/** Enlève `v` m³ par un bout (`k` : −1 à gauche, 1 à droite), en commençant par lui. Renvoie ce qui est parti. */
export function drain(snow: number[], k: number, v: number): number {
  let left = Math.min(v, total(snow));
  const gone = left;
  for (let n = 0; n < COLS && left > 1e-9; n++) {
    const i = k < 0 ? n : COLS - 1 - n;
    const take = Math.min(left, n < COLS - 1 ? snow[i] * 0.7 : snow[i]);
    snow[i] -= take;
    left -= take;
  }
  // Il en reste à prendre : partout dans la même proportion.
  if (left > 1e-9) {
    const all = total(snow);
    for (let i = 0; i < COLS; i++) snow[i] -= (left * snow[i]) / all;
  }
  return gone;
}

/** Au-dessus de cette hauteur, la neige ne monte plus devant la lame : elle s'étale en avant (m). */
const TOP = 1.2;

/** La forme de la neige poussée, pour une section de `area` m² : hauteur contre la lame, et longueur devant (m). */
export function shapeOf(area: number): { high: number; long: number } {
  const high = Math.min(TOP, 1.05 * Math.sqrt(Math.max(0, area)));
  return { high, long: high > 1e-3 ? (2.25 * area) / high : 0 };
}

/**
 * Hauteur de la neige portée (m), à `a` m devant la lame et à la place `u` en travers (−1 à gauche, 1 à
 * droite), pour une lame de `half` m de demi-largeur. `scale` : mode simple, la neige y est tassée.
 */
export function carried(snow: number[], half: number, a: number, u: number, scale = 1): number {
  if (a < 0 || Math.abs(u) >= 1) return 0;
  const f = Math.max(0, Math.min(COLS - 1, ((u + 1) / 2) * COLS - 0.5));
  const i = Math.min(COLS - 2, Math.floor(f));
  const v = snow[i] * (1 - (f - i)) + snow[i + 1] * (f - i);
  const { high, long } = shapeOf((v * COLS) / (2 * half) / scale);
  if (long <= a) return 0;
  // Sur les côtés, la neige ne tient pas droite : elle s'éboule, sauf un peu dans le creux des oreilles.
  const edge = half * (1 - Math.abs(u));
  const bank = edge * 0.95 + 0.42 * Math.max(0, 1 - a / 1.3);
  const h = high * (1 - a / long) ** 1.25;
  return (h * bank) / Math.hypot(h * 0.75, bank);
}

/** Jusqu'où va la neige devant la lame, au plus loin (m). */
export const reachAhead = (snow: number[], half: number, scale = 1): number => shapeOf((Math.max(...snow) * COLS) / (2 * half) / scale).long;

/** Laisse `v` m³ par terre, devant la lame, dans la forme même où elle les portait. */
export function leave(snow: number[], v: number, p: Patch, pack: SnowPack): void {
  const all = total(snow);
  if (v <= 0 || all <= 0) return;
  const long = Math.max(1, reachAhead(snow, p.half));
  const q: Patch = { ...p, a0: 0, a1: long };
  pack.pour(q, Math.min(v, all), (a, b) => 0.02 + carried(snow, p.half, a, b / p.half));
  pack.settle({ ...q, a0: -1, a1: long + 1.5, half: p.half + 1.5 }, v > 2 ? 6 : 1);
  const k = Math.max(0, 1 - v / all);
  for (let i = 0; i < COLS; i++) snow[i] *= k;
}
