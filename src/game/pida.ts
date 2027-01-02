/**
 * Le PIDA (déclenchement préventif des avalanches), en calcul pur : où sont les pentes qui menacent
 * les pistes, ce que le vent y a déposé dans la nuit, et la coulée, du haut de la pente à son arrêt.
 *
 * Les points de tir ne sont écrits nulle part : on les cherche sur le relief, sous les crêtes, là où
 * une coulée partirait et arriverait sur une piste ou tout près.
 */
import { wrap } from './physics';
import { cellCenter, cellIndex, FOREST, heightAt, PISTE, type World } from './world';

/** Pentes (sans unité) où une plaque peut partir : de 30° à 50° environ. */
const STEEP = { least: 0.58, most: 1.2 };
/** Sous cette pente moyenne depuis le départ, la coulée s'arrête (environ 24°). */
const REACH = 0.445;
/** Distance entre deux points de tir (m), et pas des tracés (m). */
const APART = 130;
const STEP = 4;
/** La crête d'où l'on tire est à moins de… (m). */
const CREST = 75;
/** On se met à l'abri à cette distance du tir (m). */
export const SHELTER = 30;

export interface Shot {
  /** Là où l'on tire, et la crête juste au-dessus, d'où l'on arrive. */
  x: number;
  y: number;
  crest: [number, number];
  /** Vers le bas (radians), et la vraie pente (degrés). */
  dir: number;
  deg: number;
  /** La piste menacée. */
  piste: string;
  /** Le chemin de la coulée, du tir jusqu'à son arrêt. */
  path: [number, number][];
  /** Neige déposée par le vent (cm), et si la plaque tient ou menace. */
  cm: number;
  loaded: boolean;
}

/** La nuit passée : la neige tombée (cm), le vent (m/s) et d'où il soufflait (radians). */
export interface Night {
  snow: number;
  wind: number;
  from: number;
}

const grad = (w: World, x: number, y: number, e = 7): [number, number] => [(heightAt(w, x + e, y) - heightAt(w, x - e, y)) / (2 * e) / w.relief, (heightAt(w, x, y + e) - heightAt(w, x, y - e)) / (2 * e) / w.relief];

/** La crête au-dessus d'un point : là où la pente se couche ou redescend. Rien si elle est trop loin. */
function crestAbove(w: World, x: number, y: number): [number, number] | undefined {
  let [px, py] = [x, y];
  for (let d = 0; d < CREST; d += 4) {
    const [gx, gy] = grad(w, px, py);
    const g = Math.hypot(gx, gy);
    if (g < 0.36) return d ? [px, py] : undefined;
    const [nx, ny] = [px + (gx / g) * 4, py + (gy / g) * 4];
    if (cellIndex(w, nx, ny) < 0) return undefined;
    if (heightAt(w, nx, ny) <= heightAt(w, px, py)) return d ? [px, py] : undefined;
    [px, py] = [nx, ny];
  }
  return undefined;
}

/** Le chemin d'une coulée : elle suit la pente, avec son élan, et s'arrête quand elle s'adoucit. */
export function runout(w: World, x: number, y: number): [number, number][] {
  const path: [number, number][] = [[x, y]];
  const top = heightAt(w, x, y);
  let [vx, vy] = [0, 0];
  let far = 0;
  for (let k = 0; k < 320; k++) {
    const [px, py] = path[path.length - 1];
    const [gx, gy] = grad(w, px, py, 9);
    const g = Math.hypot(gx, gy) || 1e-6;
    // Dans la pente, elle tourne vite ; sur le plat, elle continue tout droit.
    const keep = k ? 0.72 : 0;
    [vx, vy] = [vx * keep - (gx / g) * (1 - keep) * Math.min(1, g * 2.2), vy * keep - (gy / g) * (1 - keep) * Math.min(1, g * 2.2)];
    const v = Math.hypot(vx, vy) || 1e-6;
    const [nx, ny] = [px + (vx / v) * STEP, py + (vy / v) * STEP];
    if (cellIndex(w, nx, ny) < 0) break;
    far += STEP;
    const drop = (top - heightAt(w, nx, ny)) / w.relief;
    if (drop / far < REACH && far > 20) break;
    // Remonter en face l'arrête aussi.
    if (heightAt(w, nx, ny) > heightAt(w, px, py) + 1.5) break;
    path.push([nx, ny]);
  }
  return path;
}

/** La piste qu'une coulée atteint, ou frôle à moins de `near` mètres de son arrêt. */
function threatened(w: World, path: [number, number][], near = 45): number {
  const at = (x: number, y: number) => {
    const i = cellIndex(w, x, y);
    return i >= 0 && w.surf[i] === PISTE ? w.piste[i] : 0;
  };
  for (const [x, y] of path) if (at(x, y)) return at(x, y);
  const [x, y] = path[path.length - 1];
  for (let r = 8; r <= near; r += 8) for (let k = 0; k < 16; k++) if (at(x + Math.sin((k * Math.PI) / 8) * r, y + Math.cos((k * Math.PI) / 8) * r)) return at(x + Math.sin((k * Math.PI) / 8) * r, y + Math.cos((k * Math.PI) / 8) * r);
  return 0;
}

/** Les points de tir du domaine : sous les crêtes, au-dessus des pistes, les plus hauts d'abord. */
export function findShots(w: World, most = 8): Omit<Shot, 'cm' | 'loaded'>[] {
  const stride = Math.max(1, Math.round(13 / w.cell));
  const spots: { x: number; y: number; g: [number, number]; tan: number; z: number }[] = [];
  let [low, high] = [Infinity, -Infinity];
  for (let r = 4; r < w.rows - 4; r += stride)
    for (let c = 4; c < w.cols - 4; c += stride) {
      const i = r * w.cols + c;
      if (w.surf[i] === FOREST || w.surf[i] === PISTE) continue;
      const [x, y] = cellCenter(w, c, r);
      const g = grad(w, x, y);
      const tan = Math.hypot(...g);
      if (tan < STEEP.least || tan > STEEP.most) continue;
      const z = heightAt(w, x, y);
      [low, high] = [Math.min(low, z), Math.max(high, z)];
      spots.push({ x, y, g, tan, z });
    }
  const score = (s: (typeof spots)[number]) => ((s.z - low) / (high - low || 1)) * 3 - Math.abs(s.tan - 0.8) * 1.2;
  spots.sort((a, b) => score(b) - score(a));
  const shots: Omit<Shot, 'cm' | 'loaded'>[] = [];
  // Seules les plus hautes sont suivies jusqu'en bas : c'est la partie lente.
  for (const s of spots.slice(0, 6000)) {
    if (shots.length >= most) break;
    if (shots.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < APART)) continue;
    const crest = crestAbove(w, s.x, s.y);
    if (!crest) continue;
    const path = runout(w, s.x, s.y);
    if (path.length * STEP < 50) continue;
    const p = threatened(w, path);
    if (!p) continue;
    shots.push({ x: s.x, y: s.y, crest, dir: Math.atan2(-s.g[0], -s.g[1]), deg: Math.round((Math.atan(s.tan) * 180) / Math.PI), piste: w.pistes[p - 1].name || 'Sans nom', path });
  }
  return tour(w, shots);
}

type Spot = Pick<Shot, 'x' | 'y' | 'crest'>;
const apart = (a: Spot, b: Spot): number => Math.hypot(a.crest[0] - b.crest[0], a.crest[1] - b.crest[1]);

/** L'ordre de la tournée : toujours au point le plus proche, en évitant de remonter ; on part de celui qui la rend la plus courte. */
function tour<T extends Spot>(w: World, shots: T[]): T[] {
  const up = new Map(shots.map((s) => [s, heightAt(w, ...s.crest)]));
  const cost = (a: T, b: T) => apart(a, b) + Math.max(0, up.get(b)! - up.get(a)!) * 4;
  const from = (first: T) => {
    const left = shots.filter((s) => s !== first);
    const out = [first];
    let sum = 0;
    while (left.length) {
      const me = out[out.length - 1];
      left.sort((a, b) => cost(me, a) - cost(me, b));
      sum += cost(me, left[0]);
      out.push(...left.splice(0, 1));
    }
    return { out, sum };
  };
  return shots.map(from).sort((a, b) => a.sum - b.sum)[0]?.out ?? [];
}

/** D'un point au suivant, à pied (m) : plus loin, c'est la crête d'une autre équipe. */
const AFOOT = 240;

/**
 * La tournée d'un pisteur à pied : les points d'une même crête, à portée de marche l'un de l'autre.
 * C'est la plus haute, si elle a de quoi faire ; sinon celle qui a le plus de points.
 */
export function oneCrest<T extends Spot>(w: World, shots: T[], most = 5): T[] {
  const left = [...shots].sort((a, b) => heightAt(w, ...b.crest) - heightAt(w, ...a.crest));
  const crests: T[][] = [];
  while (left.length) {
    const on = left.splice(0, 1);
    for (const s of on) for (let i = left.length - 1; i >= 0; i--) if (apart(s, left[i]) < AFOOT) on.push(...left.splice(i, 1));
    crests.push(on);
  }
  const best = crests.find((c) => c.length > 2) ?? crests.sort((a, b) => b.length - a.length)[0] ?? [];
  return tour(w, best).slice(0, most);
}

/** La nuit, au hasard : de la neige et du vent, sinon il n'y aurait rien à faire. */
export function night(rnd: () => number): Night {
  return { snow: Math.round(18 + rnd() * 42), wind: 6 + rnd() * 12, from: rnd() * 2 * Math.PI };
}

/** Une pente est « sous le vent » (1) quand il passe la crête et y dépose sa neige ; face au vent (−1), il la décape. */
export const lee = (dir: number, n: Pick<Night, 'from'>): number => Math.cos(wrap(dir - (n.from + Math.PI)));

/** Ce que la nuit a déposé sur chaque point, et lesquels menacent. */
export function load(shots: Omit<Shot, 'cm' | 'loaded'>[], n: Night): Shot[] {
  const list = shots.map((s) => {
    const cm = Math.round(n.snow * (1 + lee(s.dir, n) * Math.min(0.85, n.wind / 18)));
    return { ...s, cm, loaded: cm > 30 && s.deg >= 30 };
  });
  // Il y a toujours quelque chose à faire, et, s'il y a assez de points, au moins un qui tient.
  const by = [...list].sort((a, b) => b.cm - a.cm);
  if (by.length && !by[0].loaded) by[0].loaded = true;
  if (by.length > 3 && by[by.length - 1].loaded) by[by.length - 1].loaded = false;
  return list;
}

/** Est-on à l'abri : assez loin du tir, et ni dessous ni sur le chemin de la coulée ? */
export function sheltered(w: World, s: Shot, x: number, y: number): '' | 'close' | 'below' {
  const [sn, cs] = [Math.sin(s.dir), Math.cos(s.dir)];
  const [dx, dy] = [x - s.x, y - s.y];
  if (heightAt(w, x, y) < heightAt(w, s.x, s.y) - 1) {
    if (s.path.some(([px, py]) => Math.hypot(px - x, py - y) < 26)) return 'below';
    // Droit dans la pente, sous le tir : la coulée arrive dessus.
    const along = dx * sn + dy * cs;
    if (along > 6 && along < 120 && Math.abs(dx * cs - dy * sn) < 32) return 'below';
  }
  return Math.hypot(dx, dy) < SHELTER ? 'close' : '';
}

// ---------- La coulée ----------

/** Une boule ou une plaque de neige : sa place dans la coulée. */
interface Lump {
  /** Départ le long du chemin (m), écart de côté (m), retard (s), allure (0 à 1), où elle s'arrête (m). */
  from: number;
  side: number;
  late: number;
  pace: number;
  end: number;
  size: number;
  turn: number;
}

export class Slide {
  /** Distance parcourue par le front (m), et sa vitesse (m/s). */
  front = 0;
  speed = 0;
  t = 0;
  readonly lumps: Lump[] = [];
  /** Longueur le long du chemin, point par point. */
  private along: number[] = [0];
  /** La distance du front à chaque dixième de seconde, pour les retardataires. */
  private log: number[] = [0];
  readonly half: number;

  constructor(
    private w: World,
    readonly path: [number, number][],
    /** Son ampleur : la neige déposée (cm). */
    cm: number,
    count = 260,
    rnd: () => number = Math.random,
  ) {
    for (let i = 1; i < path.length; i++) this.along.push(this.along[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
    this.half = 7 + Math.min(16, cm * 0.22);
    for (let i = 0; i < count; i++) {
      const u = rnd() * 2 - 1;
      const back = rnd();
      this.lumps.push({
        from: -back * 6 + rnd() * 10,
        side: u * this.half * 0.72,
        late: Math.abs(u) * 0.9 + back * 1.6,
        pace: 1 - 0.34 * Math.abs(u) ** 2 - rnd() * 0.16,
        end: this.length * (1 - 0.3 * back ** 2 - 0.18 * u * u) - rnd() * 6,
        size: 0.16 + rnd() ** 2.8 * 0.85,
        turn: rnd() * 6.28,
      });
    }
  }

  get length(): number {
    return this.along[this.along.length - 1];
  }

  /** Tout est arrêté. */
  get still(): boolean {
    return this.front >= this.length && this.t > this.log.length / 10 + 3;
  }

  /** Le point du chemin à `s` mètres du départ, et sa direction. */
  at(s: number): { x: number; y: number; dir: number } {
    const { path, along } = this;
    let i = 1;
    while (i < along.length - 1 && along[i] < s) i++;
    const [a, b] = [path[i - 1], path[i] ?? path[i - 1]];
    const k = (s - along[i - 1]) / (along[i] - along[i - 1] || 1);
    return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, dir: Math.atan2(b[0] - a[0], b[1] - a[1]) };
  }

  update(dt: number): void {
    this.t += dt;
    if (this.front < this.length) {
      const here = this.at(this.front);
      const e = 8;
      const fall = (heightAt(this.w, here.x - Math.sin(here.dir) * e, here.y - Math.cos(here.dir) * e) - heightAt(this.w, here.x + Math.sin(here.dir) * e, here.y + Math.cos(here.dir) * e)) / (2 * e) / this.w.relief;
      const n = 1 / Math.hypot(1, fall);
      // La pente la pousse, le frottement la retient, l'air la freine ; elle ne s'arrête qu'au bout.
      const rest = this.length - this.front;
      // Sur la pente douce du bas, son élan la porte encore.
      const carry = Math.min(this.speed, 5 + rest * 0.16);
      this.speed = Math.max(3.5, carry, this.speed + (9.81 * n * (fall - 0.3) - this.speed * this.speed * 0.0055) * dt);
      this.speed = Math.min(this.speed, 3 + rest * 0.55);
      this.front = Math.min(this.length, this.front + this.speed * dt);
      while (this.log.length <= this.t * 10) this.log.push(this.front);
    }
  }

  /** Où est cette boule, et à quelle vitesse elle roule (0 : arrêtée). */
  lump(l: Lump): { x: number; y: number; s: number; moving: number } {
    const t = Math.max(0, this.t - l.late);
    const i = Math.min(this.log.length - 1, t * 10);
    const a = this.log[Math.floor(i)];
    const gone = (a + ((this.log[Math.ceil(i)] ?? a) - a) * (i % 1)) * l.pace;
    const s = Math.max(-4, Math.min(l.end, l.from + gone));
    const p = this.at(Math.max(0, s));
    const back = Math.min(0, s);
    // Elle s'élargit en descendant, puis s'étale à l'arrêt.
    const wide = l.side * (0.8 + Math.min(1.1, (s / this.length) * 1.1));
    const over = this.front >= this.length && t * 10 >= this.log.length - 1;
    const moving = gone > 0 && s < l.end && !over ? 1 : 0;
    return { x: p.x + Math.cos(p.dir) * wide + Math.sin(p.dir) * back, y: p.y - Math.sin(p.dir) * wide + Math.cos(p.dir) * back, s, moving };
  }
}

// ---------- La tournée ----------

export type ShotState = 'todo' | 'seen' | 'placed' | 'fired' | 'left';

export interface Round {
  shots: Shot[];
  state: ShotState[];
  night: Night;
  t: number;
  /** Charges qui restent. */
  charges: number;
  /** Le temps d'une bonne tournée, à pied (s). */
  par: number;
  /** Au canon avalancheur : les flèches tombées à côté. */
  lost: number;
  gun: boolean;
}

/** Au canon avalancheur, on ne marche pas d'un point à l'autre, mais il faut viser : une flèche de plus. */
export const startRound = (shots: Shot[], n: Night, gun = false): Round => ({
  shots,
  state: shots.map(() => 'todo'),
  night: n,
  t: 0,
  charges: shots.filter((s) => s.loaded).length + (gun ? 2 : 1),
  par: shots.reduce((t, s, i) => t + (gun ? 65 : 55 + (i ? apart(s, shots[i - 1]) / 1.6 : 0)), 0),
  lost: 0,
  gun,
});
export const finished = (r: Round): boolean => r.state.every((s) => s === 'fired' || s === 'left');

export interface RoundNote {
  /** Plaques déclenchées, plaques oubliées, charges tirées pour rien. */
  good: number;
  missed: number;
  wasted: number;
  /** Flèches tombées à côté ; rien si l'on posait les charges à pied. */
  lost?: number;
  all: number;
  t: number;
  stars: 0 | 1 | 2 | 3;
}

export function judgeRound(r: Round): RoundNote {
  const count = (f: (s: Shot, k: ShotState) => boolean) => r.shots.filter((s, i) => f(s, r.state[i])).length;
  const good = count((s, k) => s.loaded === (k === 'fired'));
  const missed = count((s, k) => s.loaded && k !== 'fired');
  const wasted = count((s, k) => !s.loaded && k === 'fired');
  const slow = r.t > r.par ? 1 : 0;
  // Une plaque oubliée au-dessus d'une piste, c'est le plus grave.
  const astray = r.lost > 1 ? 1 : 0;
  const stars = Math.max(0, 3 - missed * 2 - wasted - slow - astray) as RoundNote['stars'];
  return { good, missed, wasted, ...(r.gun ? { lost: r.lost } : {}), all: r.shots.length, t: r.t, stars };
}
