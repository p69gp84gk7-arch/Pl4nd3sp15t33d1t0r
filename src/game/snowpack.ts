/**
 * La neige à travailler avec la dameuse, en calcul pur : une fine couche posée par-dessus le relief,
 * qu'on coupe, qu'on pousse, qu'on étale et qu'on fraise. Rien ne se perd : ce que la lame enlève est
 * dans la lame, ce qu'elle dépose est par terre.
 *
 * La couche est un quadrillage de 50 cm, rangé par carrés de 32 m créés seulement là où l'on
 * travaille. Pour chaque nœud : la neige en trop (ou, en négatif, celle qui manque dans un creux) par
 * rapport à la piste bien plate, son état (brute, tassée par les chenilles ou
 * damée), et sa place dans le passage de la machine (en travers et en long) pour dessiner les
 * rainures dans le vrai sens de la marche.
 */
import { bank, local, moduleLength, moduleSnow, type ParkModule } from './park';
import { buildingAt, cellIndex, heightAt, outsideRing, PISTE, type World } from './world';

/** Écart entre deux nœuds (m), et nœuds par côté d'un carré. */
export const CELL = 0.5;
export const SIDE = 64;
const AREA = CELL * CELL;

/** États de la neige. */
export const RAW = 0;
export const TRACKED = 1;
export const GROOMED = 2;

/** Un creux ne descend jamais plus bas (m). */
const DEEPEST = -1;

/** Au-delà de cette pente (m par m), la neige meuble s'éboule. */
const REPOSE = 0.72;

export class Tile {
  readonly d = new Float32Array(SIDE * SIDE);
  readonly state = new Uint8Array(SIDE * SIDE);
  /** Le nœud a été touché : il faut le dessiner, même sans neige dessus. */
  readonly seen = new Uint8Array(SIDE * SIDE);
  readonly across = new Float32Array(SIDE * SIDE);
  readonly along = new Float32Array(SIDE * SIDE);
  /** Augmente à chaque changement : le dessin sait quand se refaire. */
  rev = 1;

  constructor(
    readonly ti: number,
    readonly tj: number,
  ) {}
}

const OFFSET = 1 << 15;
const keyOf = (ti: number, tj: number) => (ti + OFFSET) * 65536 + (tj + OFFSET);

/** Un rectangle orienté : centre, direction de `a` (radians, 0 = nord), étendue le long et en travers (m). */
export interface Patch {
  x: number;
  y: number;
  dir: number;
  a0: number;
  a1: number;
  half: number;
}

export class SnowPack {
  readonly tiles = new Map<number, Tile>();
  private last?: Tile;

  tile(ti: number, tj: number): Tile | undefined {
    if (this.last && this.last.ti === ti && this.last.tj === tj) return this.last;
    const t = this.tiles.get(keyOf(ti, tj));
    if (t) this.last = t;
    return t;
  }

  private make(ti: number, tj: number): Tile {
    const had = this.tile(ti, tj);
    if (had) return had;
    const t = new Tile(ti, tj);
    this.tiles.set(keyOf(ti, tj), t);
    return (this.last = t);
  }

  clear(): void {
    this.tiles.clear();
    this.last = undefined;
  }

  /** Neige en trop (ou qui manque) au nœud (i, j), en m. */
  get(i: number, j: number): number {
    const [ti, tj] = [Math.floor(i / SIDE), Math.floor(j / SIDE)];
    const t = this.tile(ti, tj);
    return t ? t.d[(j - tj * SIDE) * SIDE + i - ti * SIDE] : 0;
  }

  set(i: number, j: number, d: number): void {
    const [ti, tj] = [Math.floor(i / SIDE), Math.floor(j / SIDE)];
    const t = this.make(ti, tj);
    const k = (j - tj * SIDE) * SIDE + i - ti * SIDE;
    t.d[k] = Math.max(DEEPEST, d);
    t.seen[k] = 1;
    this.mark(i, j);
  }

  /** L'état d'un nœud, et sa place dans le passage de la machine. */
  private stamp(i: number, j: number, state: number, across: number, along: number): void {
    const [ti, tj] = [Math.floor(i / SIDE), Math.floor(j / SIDE)];
    const t = this.make(ti, tj);
    const k = (j - tj * SIDE) * SIDE + i - ti * SIDE;
    t.state[k] = state;
    t.across[k] = across;
    t.along[k] = along;
    t.seen[k] = 1;
    this.mark(i, j);
  }

  /** Ce carré a changé, et ses voisins s'ils touchent ce nœud (ils dessinent leur bord avec). */
  private mark(i: number, j: number): void {
    const [ti, tj] = [Math.floor(i / SIDE), Math.floor(j / SIDE)];
    this.tile(ti, tj)!.rev++;
    const [a, b] = [i - ti * SIDE, j - tj * SIDE];
    if (a > 1 && a < SIDE - 1 && b > 1 && b < SIDE - 1) return;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        if ((di < 0 && a > 1) || (di > 0 && a < SIDE - 1) || (dj < 0 && b > 1) || (dj > 0 && b < SIDE - 1)) continue;
        const n = this.tiles.get(keyOf(ti + di, tj + dj));
        if (n) n.rev++;
      }
  }

  /** Neige en trop (positive) ou qui manque (négative) en un point (m). */
  depth(x: number, y: number): number {
    if (!this.tiles.size) return 0;
    const [fx, fy] = [x / CELL, y / CELL];
    const [i, j] = [Math.floor(fx), Math.floor(fy)];
    const [u, v] = [fx - i, fy - j];
    return (this.get(i, j) * (1 - u) + this.get(i + 1, j) * u) * (1 - v) + (this.get(i, j + 1) * (1 - u) + this.get(i + 1, j + 1) * u) * v;
  }

  stateAt(x: number, y: number): number {
    const [i, j] = [Math.round(x / CELL), Math.round(y / CELL)];
    const [ti, tj] = [Math.floor(i / SIDE), Math.floor(j / SIDE)];
    const t = this.tile(ti, tj);
    return t ? t.state[(j - tj * SIDE) * SIDE + i - ti * SIDE] : RAW;
  }

  /** Volume de neige en trop, moins les creux (m³). */
  volume(): number {
    let v = 0;
    for (const t of this.tiles.values()) for (const d of t.d) v += d;
    return v * AREA;
  }

  /** Parcourt les nœuds d'un rectangle orienté ; `a` et `b` : leur place le long et en travers (m). */
  each(p: Patch, visit: (i: number, j: number, a: number, b: number) => void): void {
    const [s, c] = [Math.sin(p.dir), Math.cos(p.dir)];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const a of [p.a0, p.a1])
      for (const b of [-p.half, p.half]) {
        const [x, y] = [p.x + a * s + b * c, p.y + a * c - b * s];
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
    for (let j = Math.ceil(y0 / CELL); j <= Math.floor(y1 / CELL); j++)
      for (let i = Math.ceil(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
        const [dx, dy] = [i * CELL - p.x, j * CELL - p.y];
        const a = dx * s + dy * c;
        const b = dx * c - dy * s;
        if (a >= p.a0 && a <= p.a1 && Math.abs(b) <= p.half) visit(i, j, a, b);
      }
  }

  /** Volume de neige apportée dans un rectangle (m³), sans compter les creux. */
  volumeIn(p: Patch): number {
    let v = 0;
    this.each(p, (i, j) => (v += Math.max(0, this.get(i, j))));
    return v * AREA;
  }

  /**
   * Le plus creux et le plus haut dans un rond (m), et ce qu'il y a en trop et ce qui manque (m³).
   * `shut` : là où aucune machine ne passe ; la neige n'y compte pas dans le plus haut.
   */
  survey(x: number, y: number, r: number, shut?: (x: number, y: number) => boolean): { low: number; high: number; over: number; under: number } {
    const out = { low: 0, high: 0, over: 0, under: 0 };
    this.each({ x, y, dir: 0, a0: -r, a1: r, half: r }, (i, j, a, b) => {
      if (a * a + b * b > r * r) return;
      const d = this.get(i, j);
      out.low = Math.min(out.low, d);
      if (d > out.high && !shut?.(i * CELL, j * CELL)) out.high = d;
      if (d > 0) out.over += d * AREA;
      else out.under -= d * AREA;
    });
    return out;
  }

  /**
   * Un coup de lame : la neige plus haute que `level` (m) est prise dans la lame, et les creux sont
   * comblés jusque-là tant qu'elle a de la neige juste devant eux. `snow` : ce qu'il y a dans la lame,
   * par bandes de gauche à droite (m³). `most` : l'épaisseur prise au plus en un coup (m) ; `kept` : la
   * part du volume qui reste une fois la neige tassée.
   */
  scrape(p: Patch, level: number, snow: number[], most = Infinity, kept = 1): void {
    const n = snow.length;
    this.each(p, (i, j, _a, b) => {
      const c = Math.min(n - 1, Math.floor(((b + p.half) / (2 * p.half)) * n));
      const d = this.get(i, j);
      if (d > level) {
        const off = Math.min(most, d - level);
        snow[c] += off * AREA * kept;
        this.set(i, j, d - off);
      } else if (snow[c] > 0 && d < level - 0.004) {
        const add = Math.min(level - d, snow[c] / AREA);
        snow[c] -= add * AREA;
        this.set(i, j, d + add);
      }
    });
  }

  /** Épaisseur moyenne de la neige plus haute que `level` dans un rectangle (m). */
  over(p: Patch, level: number): number {
    let [v, n] = [0, 0];
    this.each(p, (i, j) => {
      v += Math.max(0, this.get(i, j) - level);
      n++;
    });
    return n ? v / n : 0;
  }

  /** Pose `volume` m³ répartis dans un rectangle, plus haut au milieu. */
  drop(p: Patch, volume: number): void {
    const [mid, long] = [(p.a0 + p.a1) / 2, (p.a1 - p.a0) / 2];
    this.pour(p, volume, (a, b) => Math.max(0.05, 1 - ((a - mid) / (long || 1)) ** 2) * Math.max(0.05, 1 - (b / p.half) ** 2));
  }

  /** Pose `volume` m³ dans un rectangle, selon une forme (`a` en long, `b` en travers). La neige posée est brute. */
  pour(p: Patch, volume: number, shape: (a: number, b: number) => number): void {
    if (volume <= 0) return;
    const nodes: [number, number, number][] = [];
    let sum = 0;
    this.each(p, (i, j, a, b) => {
      const k = shape(a, b);
      if (k <= 0) return;
      nodes.push([i, j, k]);
      sum += k;
    });
    for (const [i, j, k] of nodes) {
      const add = ((volume / AREA) * k) / sum;
      this.set(i, j, this.get(i, j) + add);
      if (add > 0.01) this.rough(i, j);
    }
  }

  /**
   * La neige trop raide s'éboule : elle descend vers le nœud voisin plus bas, sans rien perdre.
   * `shut` : là où elle ne peut pas entrer (sous la machine).
   */
  settle(p: Patch, times = 1, shut?: (x: number, y: number) => boolean): void {
    const most = REPOSE * CELL;
    for (let n = 0; n < times; n++)
      this.each(p, (i, j) => {
        for (const [di, dj] of [
          [1, 0],
          [0, 1],
        ]) {
          const [a, b] = [this.get(i, j), this.get(i + di, j + dj)];
          const over = Math.abs(a - b) - most;
          if (over <= 0.002) continue;
          const move = over * 0.38 * Math.sign(a - b);
          if (shut && (move > 0 ? shut((i + di) * CELL, (j + dj) * CELL) : shut(i * CELL, j * CELL))) continue;
          this.set(i, j, a - move);
          this.set(i + di, j + dj, b + move);
          this.rough(i, j);
          this.rough(i + di, j + dj);
        }
      });
  }

  /** De la neige fraîchement remuée n'est plus damée. */
  private rough(i: number, j: number): void {
    const [ti, tj] = [Math.floor(i / SIDE), Math.floor(j / SIDE)];
    const t = this.tile(ti, tj);
    if (t) t.state[(j - tj * SIDE) * SIDE + i - ti * SIDE] = RAW;
  }

  /** Remet à l'état brut tout ce rectangle. */
  stir(p: Patch): void {
    this.each(p, (i, j) => this.stamp(i, j, RAW, 0, 0));
  }

  /** Échange de la neige entre voisins, `times` fois : les bosses se fondent dans les creux, sans rien perdre. */
  private smooth(p: Patch, share: number, times: number): void {
    for (let n = 0; n < times; n++)
      this.each(p, (i, j) => {
        for (const [di, dj] of [
          [1, 0],
          [0, 1],
        ]) {
          const [a, b] = [this.get(i, j), this.get(i + di, j + dj)];
          if (Math.abs(a - b) < 0.004) continue;
          const move = (a - b) * share;
          this.set(i, j, a - move);
          this.set(i + di, j + dj, b + move);
        }
      });
  }

  /** Les chenilles écrasent les bosses, tassent la neige et y laissent leurs barrettes ; `odo` : chemin parcouru (m). */
  press(p: Patch, odo: number): void {
    this.smooth(p, 0.16, 1);
    this.each(p, (i, j, a, b) => this.stamp(i, j, TRACKED, b, odo + a));
  }

  /**
   * Un passage de fraise : elle lisse la neige (sans en perdre), puis la couche en rainures.
   * Renvoie le plus bas et le plus haut de ce qui reste sous elle (m). `squeeze` : resserre un peu les
   * rainures, quand les flaps élargissent le passage et effacent son cordon.
   */
  till(p: Patch, odo: number, squeeze = 1): [low: number, high: number] {
    this.smooth(p, 0.22, 2);
    let [low, high] = [Infinity, -Infinity];
    this.each(p, (i, j, a, b) => {
      const d = this.get(i, j);
      [low, high] = [Math.min(low, d), Math.max(high, d)];
      this.stamp(i, j, GROOMED, b * squeeze, odo + a);
    });
    return high >= low ? [low, high] : [0, 0];
  }

  /** Une bosse du snowpark redevient de la neige meuble, à la même place et de la même forme. */
  crumble(m: ParkModule): number {
    const p = footprint(m);
    let v = 0;
    this.each(p, (i, j) => {
      const h = moduleSnow(m, ...local(m, i * CELL, j * CELL));
      if (h <= 0) return;
      this.set(i, j, this.get(i, j) + h);
      this.rough(i, j);
      v += h;
    });
    this.settle({ ...p, a0: p.a0 - 1, a1: p.a1 + 1, half: p.half + 1 }, 6);
    return v * AREA;
  }

  /** Prend `volume` m³ dans un rectangle, partout dans la même proportion. Renvoie ce qui a été pris. */
  take(p: Patch, volume: number): number {
    const have = this.volumeIn(p);
    if (have <= 0) return 0;
    const k = Math.max(0, 1 - volume / have);
    this.each(p, (i, j) => {
      const d = this.get(i, j);
      if (d > 0) this.set(i, j, d * k);
    });
    return Math.min(have, volume);
  }
}

/** Le rectangle qu'occupe la neige d'un module, talus compris. */
export function footprint(m: ParkModule): Patch {
  const long = m.type === 'kick' ? moduleLength(m) : m.ramp;
  return { x: m.x, y: m.y, dir: m.dir, a0: 0, a1: long, half: m.half + bank(m.type === 'kick' ? m.lip : m.height) };
}

// ---------- Les tas sous les canons ----------

/** Un tas de neige de culture : sa place, sa forme (demi-longueurs et hauteur, m) et son volume. */
export interface Pile {
  x: number;
  y: number;
  /** Direction du souffle (radians). */
  dir: number;
  long: number;
  wide: number;
  high: number;
  /** Numéro du canon, ou −1 pour la réserve d'un snowpark. */
  cannon: number;
  volume: number;
  /** Piste où il se trouve : son numéro + 1 (0 : aucune). */
  piste: number;
  /** Déjà posé sur la neige à travailler ; et étalé. */
  laid?: boolean;
  flat?: boolean;
  /** Ce qu'il en reste sur place (m³), une fois entamé. */
  left?: number;
}

/** Forme d'un tas : un dôme allongé, un peu bosselé. `a` et `b` en m depuis son milieu. */
export function pileHeight(p: Pile, a: number, b: number): number {
  const q = (a / p.long) ** 2 + (b / p.wide) ** 2;
  if (q >= 1) return 0;
  const lumps = 1 + 0.07 * Math.sin(a * 1.3 + p.x) + 0.06 * Math.sin(b * 1.7 + p.y + a * 0.6);
  return p.high * (1 - q) ** 1.35 * lumps;
}

const measure = (p: Pile): number => {
  let v = 0;
  for (let a = -p.long; a <= p.long; a += CELL) for (let b = -p.wide; b <= p.wide; b += CELL) v += pileHeight(p, a, b);
  return v * AREA;
};

/** La forme d'un tas de `volume` m³ : un ventilateur l'étale plus loin qu'une perche. */
export function heapShape(fan: boolean, volume: number): { long: number; wide: number; high: number } {
  const [long, wide, high, full] = fan ? [8.5, 6.2, 2.3, 161] : [5.8, 4.3, 1.45, 48];
  const k = Math.cbrt(Math.max(0.02, volume) / full);
  return { long: long * k, wide: wide * k, high: high * k };
}

/** Pose un tas sur la neige à travailler. */
export function layPile(pack: SnowPack, p: Pile): void {
  if (p.laid) return;
  p.laid = true;
  pack.each({ x: p.x, y: p.y, dir: p.dir, a0: -p.long, a1: p.long, half: p.wide }, (i, j, a, b) => {
    const h = pileHeight(p, a, b);
    if (h > 0) pack.set(i, j, pack.get(i, j) + h);
  });
}

/** Ce qui reste d'un tas : sous cette épaisseur (m), il est étalé. */
export const SPREAD = 0.45;

/** La place laissée entre le milieu d'un tas et un bâtiment, ou le milieu d'une gare de remontée (m). */
const WALL = 7;
const STATION = 15;

/**
 * Les tas laissés par les canons pendant la nuit : un par canon proche d'une piste, là où il souffle
 * (vers le milieu de la piste, plutôt vers le bas), plus gros sous un ventilateur que sous une perche.
 * Un canon que le nivoculteur a tourné souffle là où il l'a mis, et laisse les tas qu'il a faits.
 * `usual` : seulement les tas ordinaires, sans ce que le nivoculteur a changé.
 */
export function pilesOf(w: World, usual = false): Pile[] {
  const out: Pile[] = [];
  const on = (x: number, y: number) => {
    const i = cellIndex(w, x, y);
    return i >= 0 && w.surf[i] === PISTE ? w.piste[i] : 0;
  };
  // Contre un mur ou une gare, la dameuse ne pourrait pas passer sur le tas.
  const walled = (x: number, y: number) => {
    if (buildingAt(w, x, y) || w.lifts.some(({ pts }) => [pts[0], pts[pts.length - 1]].some((p) => p && Math.hypot(p[0] - x, p[1] - y) < STATION))) return true;
    return w.buildings.some((b) => {
      if (Math.hypot(b.ring[0][0] - x, b.ring[0][1] - y) > 90) return false;
      const [px, py] = outsideRing(b.ring, x, y, 0);
      return Math.hypot(px - x, py - y) < WALL;
    });
  };
  w.cannons.forEach((c, n) => {
    const fan = c.kind !== 'snow_lance';
    if (!usual && c.heaps?.length) {
      for (const h of c.heaps) {
        const p: Pile = { ...h, ...heapShape(fan, h.volume), cannon: n, piste: on(h.x, h.y) };
        p.volume = measure(p);
        out.push(p);
      }
      return;
    }
    // Toujours les mêmes tailles pour le même canon, un peu différentes d'un canon à l'autre.
    const vary = 0.85 + ((n * 37) % 11) * 0.03;
    const [long, wide, high] = (fan ? [8.5, 6.2, 2.3] : [5.8, 4.3, 1.45]).map((v) => v * vary);
    const away = fan ? 8 : 5;
    const e = w.cell;
    const fall = Math.atan2(heightAt(w, c.x - e, c.y) - heightAt(w, c.x + e, c.y), heightAt(w, c.x, c.y - e) - heightAt(w, c.x, c.y + e));
    let best: { x: number; y: number; dir: number; score: number } | undefined;
    const turned = usual ? undefined : c.dir;
    for (let k = 0; k < (turned === undefined ? 16 : 1); k++) {
      const dir = turned ?? (k * Math.PI) / 8;
      const [x, y] = [c.x + Math.sin(dir) * away, c.y + Math.cos(dir) * away];
      if (!on(x, y) || walled(x, y)) continue;
      let score = 1.5 * Math.cos(dir - fall);
      for (const [a, b] of [[long * 0.7, 0], [-long * 0.7, 0], [0, wide * 0.8], [0, -wide * 0.8], [long * 1.3, 0]]) {
        const [s, co] = [Math.sin(dir), Math.cos(dir)];
        if (on(x + a * s + b * co, y + a * co - b * s)) score++;
      }
      if (w.cannons.some((o) => o !== c && Math.hypot(o.x - x, o.y - y) < wide)) score -= 2;
      if (out.some((o) => Math.hypot(o.x - x, o.y - y) < o.wide + wide)) score -= 1.5;
      if (!best || score > best.score) best = { x, y, dir, score };
    }
    if (!best) return;
    const p: Pile = { x: best.x, y: best.y, dir: best.dir, long, wide, high, cannon: n, volume: 0, piste: on(best.x, best.y) };
    p.volume = measure(p);
    out.push(p);
  });
  // Une réserve de neige en haut de chaque snowpark, sur le côté : de quoi monter de nouvelles bosses.
  for (const park of w.parks) {
    const k = Math.min(park.path.length - 2, 4);
    const [a, b] = [park.path[k], park.path[k + 1]];
    const dir = Math.atan2(b[0] - a[0], b[1] - a[1]);
    const spot = [8, -8, 6, -6, 0]
      .map((o): [number, number] => [a[0] + Math.cos(dir) * o, a[1] - Math.sin(dir) * o])
      .find(([x, y]) => on(x, y) && !park.modules.some((m) => {
        const [u, v] = local(m, x, y);
        return u > -9 && u < moduleLength(m) + 9 && Math.abs(v) < 9;
      }) && !w.cannons.some((c) => Math.hypot(c.x - x, c.y - y) < 4));
    const [x, y] = spot ?? a;
    const p: Pile = { x, y, dir, long: 9.5, wide: 6.5, high: 3, cannon: -1, volume: 0, piste: 0 };
    p.volume = measure(p);
    out.push(p);
  }
  return out;
}

// ---------- Les creux ----------

/** Un creux laissé par les skieurs, et le bourrelet de neige poussé juste en dessous. */
export interface Hollow {
  x: number;
  y: number;
  /** Direction de la descente (radians). */
  dir: number;
  long: number;
  wide: number;
  deep: number;
  volume: number;
  piste: number;
  laid?: boolean;
  filled?: boolean;
}

/** Forme d'un creux (négative) et de son bourrelet (positive), en m. */
export function hollowHeight(h: Hollow, a: number, b: number): number {
  const q = (a / h.long) ** 2 + (b / h.wide) ** 2;
  const pit = q < 1 ? -h.deep * (1 - q) ** 1.6 : 0;
  // Le bourrelet : en travers de la piste, sous le creux.
  const m = ((a - h.long * 1.15) / (h.long * 0.55)) ** 2 + (b / (h.wide * 0.95)) ** 2;
  return pit + (m < 1 ? h.deep * 0.62 * (1 - m) ** 1.6 : 0);
}

/** Creux de plus que cela (m) : il reste à combler. */
export const FILLED = -0.12;

/** Creuse le terrain à travailler, et dit à la carte où le relief dessiné doit laisser la place. */
export function layHollow(pack: SnowPack, map: GroomMap, h: Hollow): void {
  if (h.laid) return;
  h.laid = true;
  const zone: Patch = { x: h.x, y: h.y, dir: h.dir, a0: -h.long - 4, a1: h.long + 4, half: h.wide + 4 };
  // Tout le tour est dessiné aussi, même plat : la neige à travailler couvre bien le trou du relief.
  pack.each(zone, (i, j, a, b) => pack.set(i, j, pack.get(i, j) + hollowHeight(h, a, b)));
  map.open({ ...zone, a0: -h.long - 0.5, a1: h.long + 0.5, half: h.wide + 0.5 });
}

/**
 * Les creux des pistes, là où les skieurs tournent : semés régulièrement (toujours aux mêmes
 * endroits), loin des tas, des snowparks et des obstacles.
 */
export function hollowsOf(w: World, piles: Pile[]): Hollow[] {
  const out: Hollow[] = [];
  const every = 48;
  const [west, north] = [w.west, w.north];
  const [wide, high] = [w.cols * w.cell, w.rows * w.cell];
  const on = (x: number, y: number) => {
    const i = cellIndex(w, x, y);
    return i >= 0 && w.surf[i] === PISTE && w.pistes[w.piste[i] - 1]?.kind !== 'gare' ? w.piste[i] : 0;
  };
  const chance = (a: number, b: number, k: number) => {
    const v = Math.sin(a * 127.1 + b * 311.7 + k * 74.7) * 43758.5453;
    return v - Math.floor(v);
  };
  for (let r = 1; r * every < high; r++)
    for (let c = 1; c * every < wide; c++) {
      const x = west + (c + (chance(c, r, 1) - 0.5) * 0.7) * every;
      const y = north - (r + (chance(c, r, 2) - 0.5) * 0.7) * every;
      const piste = on(x, y);
      if (!piste) continue;
      const e = w.cell * 2;
      const [gx, gy] = [heightAt(w, x - e, y) - heightAt(w, x + e, y), heightAt(w, x, y - e) - heightAt(w, x, y + e)];
      const dir = Math.atan2(gx, gy);
      const size = 0.8 + chance(c, r, 3) * 0.5;
      const h: Hollow = { x, y, dir, long: 4.6 * size, wide: 3.6 * size, deep: 0.3 + chance(c, r, 4) * 0.35, volume: 0, piste };
      const [s, co] = [Math.sin(dir), Math.cos(dir)];
      if ([[h.long * 2, 0], [-h.long, 0], [0, h.wide], [0, -h.wide]].some(([a, b]) => !on(x + a * s + b * co, y + a * co - b * s))) continue;
      if (piles.some((p) => Math.hypot(p.x - x, p.y - y) < p.long + h.long * 1.7 + 3)) continue;
      if (w.parks.some((p) => p.path.some(([a, b]) => Math.hypot(a - x, b - y) < p.half + 12))) continue;
      if (w.cannons.some((o) => Math.hypot(o.x - x, o.y - y) < h.long + 4) || w.signs.some((o) => Math.hypot(o.x - x, o.y - y) < h.long + 3)) continue;
      for (let a = -h.long; a <= h.long; a += CELL) for (let b = -h.wide; b <= h.wide; b += CELL) h.volume -= Math.min(0, hollowHeight(h, a, b)) * AREA;
      out.push(h);
    }
  return out;
}

// ---------- Ce qui est damé ----------

/**
 * La carte de ce qui est damé, deux fois plus fine que le relief : elle colore les pistes de loin et
 * dit quelle part de chaque piste est faite.
 */
export class GroomMap {
  readonly cols: number;
  readonly rows: number;
  /** Par case : damée (0 ou 255), et « creux » (255 : le relief n'est pas dessiné ici, voir layHollow). */
  readonly data: Uint8Array;
  /** Cases de chaque piste (numéro + 1), et cases damées. */
  readonly total: Uint32Array;
  readonly done: Uint32Array;
  /** Lignes changées depuis le dernier dessin : ligne → [première, dernière case]. */
  readonly dirty = new Map<number, [number, number]>();

  constructor(private w: World) {
    this.cols = w.cols * 2;
    this.rows = w.rows * 2;
    this.data = new Uint8Array(this.cols * this.rows * 2);
    this.total = new Uint32Array(w.pistes.length + 1);
    this.done = new Uint32Array(w.pistes.length + 1);
    for (let i = 0; i < w.piste.length; i++) if (w.piste[i] && w.surf[i] === PISTE) this.total[w.piste[i]] += 4;
  }

  /** Marque un rectangle comme damé (ou non). */
  paint(p: Patch, on: boolean): void {
    const v = on ? 255 : 0;
    this.cells(p, (k, row, col) => {
      if (this.data[k * 2] === v) return false;
      this.data[k * 2] = v;
      const cell = (row >> 1) * this.w.cols + (col >> 1);
      if (this.w.surf[cell] === PISTE) this.done[this.w.piste[cell]] += on ? 1 : -1;
      return true;
    });
  }

  /** Ici, le relief laisse la place à la neige à travailler : elle descend plus bas que lui. */
  open(p: Patch): void {
    this.cells(p, (k) => (this.data[k * 2 + 1] ? false : !!(this.data[k * 2 + 1] = 255)));
  }

  private cells(p: Patch, change: (k: number, row: number, col: number) => boolean): void {
    const size = this.w.cell / 2;
    const [s, c] = [Math.sin(p.dir), Math.cos(p.dir)];
    // Des points assez serrés pour ne manquer aucune case.
    const [na, nb] = [Math.max(1, Math.ceil((p.a1 - p.a0) / size / 0.7)), Math.max(1, Math.ceil((2 * p.half) / size / 0.7))];
    for (let i = 0; i <= na; i++)
      for (let j = 0; j <= nb; j++) {
        const [a, b] = [p.a0 + ((p.a1 - p.a0) * i) / na, -p.half + (2 * p.half * j) / nb];
        const col = Math.floor((p.x + a * s + b * c - this.w.west) / size);
        const row = Math.floor((this.w.north - (p.y + a * c - b * s)) / size);
        if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) continue;
        if (!change(row * this.cols + col, row, col)) continue;
        const had = this.dirty.get(row);
        if (had) [had[0], had[1]] = [Math.min(had[0], col), Math.max(had[1], col)];
        else this.dirty.set(row, [col, col]);
      }
  }

  /** Part damée d'une piste (0 à 1). */
  part(piste: number): number {
    return this.total[piste] ? this.done[piste] / this.total[piste] : 0;
  }

  /** Surface damée, toutes pistes confondues (m²). */
  area(): number {
    let n = 0;
    for (const d of this.done) n += d;
    return n * (this.w.cell / 2) ** 2;
  }
}
