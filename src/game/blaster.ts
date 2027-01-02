/**
 * Le canon avalancheur, en calcul pur : un tube posé une fois pour toutes sur la montagne, qui lance sa
 * flèche de loin sur les plaques (PIDA). Ici : le vol de la flèche, comment pointer le tube pour
 * toucher un point, ce qu'on atteint d'un endroit, et où le poser quand la carte n'en a pas.
 *
 * C'est un jeu : la pression, la portée et la dérive sont inventées pour se jouer bien.
 */
import type { Shot } from './pida';
import { findShots } from './pida';
import { buildingAt, cellCenter, cellIndex, heightAt, PISTE, SNOW, type World } from './world';

export interface Blaster {
  x: number;
  y: number;
  /** Ce qui le reconnaît dans la carte du jeu. */
  key: string;
  name: string;
  /** Vers où il regarde au repos (radians). */
  aim?: number;
}

/** Comment le tube est pointé : azimut et hausse (radians), pression (bars). */
export interface Aim {
  dir: number;
  up: number;
  bar: number;
}
export interface Wind {
  /** En m/s, et d'où il vient (radians). */
  speed: number;
  from: number;
}
export const CALM: Wind = { speed: 0, from: 0 };

const RAD = Math.PI / 180;
export const BLASTER = {
  bar: [4, 24],
  up: [-12 * RAD, 55 * RAD],
  /** Hauteur du pivot au-dessus de la neige, et du pivot à la bouche du tube (m). */
  pivot: 1.5,
  tube: 2.5,
  /** La place qu'il prend (m), et d'où l'on s'en sert. */
  round: 0.75,
  reach: 6,
  /** Trop près, trop loin (m). */
  near: 110,
  far: 1500,
  /** À moins de cela du point, la plaque part (m). */
  hit: 18,
  /** Points de tir d'une tournée. */
  most: 5,
} as const;
const G = 9.81;
/** Ce que l'air freine, et la prise que le vent a sur les ailettes : il fait dériver la flèche. */
const AIR = 0.0004;
const SAIL = 1.3;
const speedOf = (bar: number): number => 31 * Math.sqrt(bar);
/** Le vent, vers où il pousse (m/s). */
const push = (wind: Wind): [number, number] => [-Math.sin(wind.from) * wind.speed * SAIL, -Math.cos(wind.from) * wind.speed * SAIL];

interface Body {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
}

/** La flèche à la bouche du tube. */
function shoot(w: World, g: { x: number; y: number }, a: Aim): Body {
  const [sn, cs, cu, su] = [Math.sin(a.dir), Math.cos(a.dir), Math.cos(a.up), Math.sin(a.up)];
  const v = speedOf(a.bar);
  const { tube, pivot } = BLASTER;
  return { x: g.x + sn * cu * tube, y: g.y + cs * cu * tube, z: heightAt(w, g.x, g.y) + pivot + su * tube, vx: sn * cu * v, vy: cs * cu * v, vz: su * v };
}

function move(b: Body, wx: number, wy: number, dt: number): void {
  const [rx, ry, rz] = [b.vx - wx, b.vy - wy, b.vz];
  const k = AIR * Math.hypot(rx, ry, rz) * dt;
  b.vx -= rx * k;
  b.vy -= ry * k;
  b.vz -= rz * k + G * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  b.z += b.vz * dt;
}

export interface Flight {
  /** La flèche, tous les `dt`, jusqu'à la neige. */
  path: [x: number, y: number, z: number][];
  dt: number;
  /** Durée du vol (s), et où elle tombe. */
  t: number;
  x: number;
  y: number;
  z: number;
  /** Partie hors de la carte. */
  lost: boolean;
}

/** Le vol de la flèche, jusqu'à ce qu'elle touche la neige. */
export function fly(w: World, g: { x: number; y: number }, a: Aim, wind: Wind = CALM, dt = 1 / 30): Flight {
  const b = shoot(w, g, a);
  const [wx, wy] = push(wind);
  const path: Flight['path'] = [[b.x, b.y, b.z]];
  const out = (x: number, y: number, z: number, t: number, lost: boolean): Flight => ({ path, dt, t, x, y, z, lost });
  for (let t = dt; t < 30; t += dt) {
    const was = { x: b.x, y: b.y, z: b.z };
    move(b, wx, wy, dt);
    if (cellIndex(w, b.x, b.y) < 0) return out(was.x, was.y, was.z, t, true);
    const floor = heightAt(w, b.x, b.y);
    if (b.z > floor) {
      path.push([b.x, b.y, b.z]);
      continue;
    }
    // Entre les deux derniers instants : là où elle passe sous la neige.
    const over = was.z - heightAt(w, was.x, was.y);
    const k = Math.max(0, Math.min(1, over / (over + floor - b.z || 1)));
    const [x, y] = [was.x + (b.x - was.x) * k, was.y + (b.y - was.y) * k];
    const z = heightAt(w, x, y);
    path.push([x, y, z]);
    return out(x, y, z, t, false);
  }
  return out(b.x, b.y, b.z, 30, true);
}

/** Comment pointer le tube pour toucher ce point avec ce vent ; rien si la montagne est devant, ou si c'est trop loin. */
export function aimAt(w: World, g: { x: number; y: number }, to: { x: number; y: number }, wind: Wind = CALM): (Aim & { t: number }) | undefined {
  const [dx, dy] = [to.x - g.x, to.y - g.y];
  const far = Math.hypot(dx, dy);
  if (far < BLASTER.near || far > BLASTER.far) return undefined;
  const rise = heightAt(w, to.x, to.y) - heightAt(w, g.x, g.y) - BLASTER.pivot;
  const straight = Math.atan2(dx, dy);
  const [wx, wy] = push(wind);
  const dt = 1 / 15;
  const like = 2 + far / 210;
  let best: (Aim & { t: number }) | undefined;
  for (let bar: number = BLASTER.bar[0]; bar <= BLASTER.bar[1]; bar++) {
    const v2 = speedOf(bar) ** 2;
    const deep = v2 * v2 - G * (G * far * far + 2 * rise * v2);
    if (deep < 0) continue;
    let tan = (v2 - Math.sqrt(deep)) / (G * far);
    let dir = straight;
    let t = 0;
    for (let k = 0; k < 5; k++) {
      // Où passe-t-elle quand elle est à cette distance ? On corrige de ce qui manque.
      const b = shoot(w, g, { dir, up: Math.atan(tan), bar });
      const along = () => ((b.x - g.x) * dx + (b.y - g.y) * dy) / far;
      for (t = 0; along() < far && t < 20; t += dt) move(b, wx, wy, dt);
      const over = along() - far;
      const v = Math.hypot(b.vx, b.vy) || 1;
      const high = b.z - (b.vz / v) * over - (heightAt(w, g.x, g.y) + BLASTER.pivot + rise);
      const side = ((b.x - g.x) * dy - (b.y - g.y) * dx) / far;
      tan -= high / far;
      dir -= side / far;
    }
    const a: Aim = { dir, up: Math.atan(tan), bar };
    if (t >= 20 || a.up < BLASTER.up[0] || a.up > BLASTER.up[1]) continue;
    if (best && Math.abs(t - like) >= Math.abs(best.t - like)) continue;
    const end = fly(w, g, a, wind, dt);
    if (!end.lost && Math.hypot(end.x - to.x, end.y - to.y) < BLASTER.hit * 0.45) best = { ...a, t };
  }
  return best;
}

/** Voit-on ce point depuis le canon ? */
export function sees(w: World, g: { x: number; y: number }, to: { x: number; y: number }, step = 12): boolean {
  const far = Math.hypot(to.x - g.x, to.y - g.y);
  const [a, b] = [heightAt(w, g.x, g.y) + 2.4, heightAt(w, to.x, to.y) + 2];
  for (let d = step; d < far - step; d += step) {
    const k = d / far;
    if (heightAt(w, g.x + (to.x - g.x) * k, g.y + (to.y - g.y) * k) > a + (b - a) * k) return false;
  }
  return true;
}

type Target = Omit<Shot, 'cm' | 'loaded'>;

/** Les points de tir du domaine, cherchés une fois. */
export const shotsOf = (w: World): Target[] => (w.shots ??= findShots(w, 14));

/** Ce qu'on peut toucher de là : les points qu'on voit et que la flèche atteint, de gauche à droite. */
export function inReach(w: World, g: { x: number; y: number }, shots: Target[] = shotsOf(w), most: number = BLASTER.most): Target[] {
  const near = (s: Target) => Math.hypot(s.x - g.x, s.y - g.y);
  const list = shots.filter((s) => near(s) >= BLASTER.near && near(s) <= BLASTER.far && sees(w, g, s) && aimAt(w, g, s));
  if (!list.length) return [];
  // Autour du milieu de ce qu'il couvre, pour que l'ordre ne saute pas d'un bout à l'autre.
  const top = [...list].sort((a, b) => heightAt(w, b.x, b.y) - heightAt(w, a.x, a.y)).slice(0, most);
  const mid = Math.atan2(top.reduce((a, s) => a + (s.x - g.x) / near(s), 0), top.reduce((a, s) => a + (s.y - g.y) / near(s), 0));
  const off = (s: Target) => {
    const d = Math.atan2(s.x - g.x, s.y - g.y) - mid;
    return Math.atan2(Math.sin(d), Math.cos(d));
  };
  return top.sort((a, b) => off(a) - off(b));
}

const reached = new WeakMap<Blaster, Target[]>();
/** Ce qu'atteint un canon de la carte, cherché une fois. */
export function reachOf(w: World, b: Blaster): Target[] {
  let list = reached.get(b);
  if (!list) reached.set(b, (list = inReach(w, b)));
  return list;
}

/** Ce qui empêche de poser un canon ici ('' : rien). */
export function whyNoBlaster(w: World, x: number, y: number): string {
  const i = cellIndex(w, x, y);
  if (i < 0) return 'Hors de la carte.';
  if (buildingAt(w, x, y)) return 'Pas dans un bâtiment.';
  if (w.surf[i] === PISTE) return 'Sur une piste : les skieurs le toucheraient.';
  if (w.surf[i] !== SNOW) return 'Dans la forêt : les sapins gênent le tir.';
  if (steepAt(w, x, y) > 0.5) return 'Trop raide pour le poser.';
  return '';
}

const steepAt = (w: World, x: number, y: number, e = 6): number => Math.hypot(heightAt(w, x + e, y) - heightAt(w, x - e, y), heightAt(w, x, y + e) - heightAt(w, x, y - e)) / (2 * e) / w.relief;

/** Sans canon sur la carte, le jeu en propose un : sur un replat, à l'écart des pistes et des remontées, là où il couvre le plus de plaques. */
export function likelyBlasters(w: World): Blaster[] {
  const shots = shotsOf(w);
  if (!shots.length) return [];
  const around = 900;
  const [xs, ys] = [shots.map((s) => s.x), shots.map((s) => s.y)];
  const [W, E, S, N] = [Math.min(...xs) - around, Math.max(...xs) + around, Math.min(...ys) - around, Math.max(...ys) + around];
  const stride = Math.max(1, Math.round(36 / w.cell));
  const onPiste = (x: number, y: number) => {
    const i = cellIndex(w, x, y);
    return i < 0 || w.surf[i] === PISTE;
  };
  const ring = (x: number, y: number, r: number) => [0, 1, 2, 3, 4, 5, 6, 7].some((k) => onPiste(x + Math.sin((k * Math.PI) / 4) * r, y + Math.cos((k * Math.PI) / 4) * r));
  const list: { x: number; y: number; score: number }[] = [];
  for (let r = stride; r < w.rows - stride; r += stride)
    for (let c = stride; c < w.cols - stride; c += stride) {
      if (w.surf[r * w.cols + c] !== SNOW) continue;
      const [x, y] = cellCenter(w, c, r);
      if (x < W || x > E || y < S || y > N) continue;
      const steep = steepAt(w, x, y);
      if (steep > 0.3 || ring(x, y, 14) || buildingAt(w, x, y)) continue;
      let seen = 0;
      for (const s of shots) {
        const d = Math.hypot(s.x - x, s.y - y);
        // De 300 à 900 m, on voit bien et la flèche vole assez longtemps.
        if (d > 200 && d < 1100 && sees(w, { x, y }, s, 24)) seen += d > 300 && d < 900 ? 1 : 0.6;
      }
      if (seen) list.push({ x, y, score: Math.min(seen, BLASTER.most) - steep * 1.5 });
    }
  list.sort((a, b) => b.score - a.score);
  let best: { x: number; y: number; n: number; score: number; to: Target[] } | undefined;
  let tried = 0;
  for (const p of list) {
    if (tried >= 14 || (best && best.n >= BLASTER.most)) break;
    if (w.lifts.some((l) => nearLine(l.pts, p.x, p.y) < 20) || w.cannons.some((c) => Math.hypot(c.x - p.x, c.y - p.y) < 8)) continue;
    // Ni sous une coulée, ni juste à côté.
    if (shots.some((s) => s.path.some(([x, y]) => Math.hypot(x - p.x, y - p.y) < 45))) continue;
    tried++;
    const to = inReach(w, p, shots);
    if (to.length && (!best || to.length > best.n)) best = { ...p, n: to.length, to };
  }
  if (!best) return [];
  const mid = best.to[Math.floor(best.to.length / 2)];
  return [{ x: best.x, y: best.y, key: 'jeu-1', name: '', aim: Math.atan2(mid.x - best.x, mid.y - best.y) }];
}

function nearLine(line: readonly (readonly number[])[], x: number, y: number): number {
  let least = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [[ax, ay], [bx, by]] = [line[i - 1], line[i]];
    const [dx, dy] = [bx - ax, by - ay];
    const k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    least = Math.min(least, Math.hypot(ax + dx * k - x, ay + dy * k - y));
  }
  return least;
}

/** Les canons avalancheurs de la carte ; sans aucun, celui que propose le jeu. */
export const blastersOf = (w: World): Blaster[] => (w.guessBlasters ? (w.likely ??= likelyBlasters(w)) : w.blasters);

/** « Avalancheur 2 ». */
export const blasterName = (b: Pick<Blaster, 'name'>): string => (!b.name ? 'Avalancheur' : /^\d+$/.test(b.name) ? `Avalancheur ${b.name}` : b.name);

/** De combien on a manqué le point (m) : plus loin que lui, et à sa droite, vus du canon. */
export function missBy(g: { x: number; y: number }, to: { x: number; y: number }, at: { x: number; y: number }): { far: number; right: number; off: number } {
  const [dx, dy] = [to.x - g.x, to.y - g.y];
  const d = Math.hypot(dx, dy) || 1;
  const [ex, ey] = [at.x - to.x, at.y - to.y];
  return { far: (ex * dx + ey * dy) / d, right: (ex * dy - ey * dx) / d, off: Math.hypot(ex, ey) };
}

/** « trop court de 40 m, et 15 m trop à gauche ». */
export function sayMiss(m: { far: number; right: number }): string {
  const ten = (v: number) => Math.max(5, Math.round(Math.abs(v) / 5) * 5);
  const out: string[] = [];
  if (Math.abs(m.far) > 7) out.push(`trop ${m.far > 0 ? 'long' : 'court'} de ${ten(m.far)} m`);
  if (Math.abs(m.right) > 7) out.push(`${ten(m.right)} m trop à ${m.right > 0 ? 'droite' : 'gauche'}`);
  return out.join(', et ') || 'juste à côté';
}
