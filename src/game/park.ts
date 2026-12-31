/**
 * Les snowparks, en calcul pur : où ils sont, et la forme de leurs modules posés sur la neige.
 *
 * - un kick : une rampe qui se cabre jusqu'à une lèvre nette, une table, puis une réception en pente ;
 * - un box : une petite rampe de neige, puis un caisson lisse sur lequel on glisse, droit ou en travers.
 *
 * Les formes s'ajoutent au relief (la grille du terrain, à 4 ou 5 m, est trop grosse pour elles) :
 * la glisse, les ombres, les traces et le dessin partent tous des mêmes formules.
 *
 * Repère d'un module : `u` en mètres dans le sens de la descente depuis le bas de la rampe, `v` en
 * mètres vers la droite depuis son axe.
 */
import { G, SKI } from './physics';
import type { World } from './world';

/** Un kick (tremplin de neige). */
export interface Kick {
  type: 'kick';
  size: 'S' | 'M' | 'L';
  /** Bas de la rampe, au milieu (m), et direction de l'axe (radians, 0 = nord). */
  x: number;
  y: number;
  dir: number;
  /** Longueur et hauteur de la rampe, longueur de la table et de la réception (m). */
  ramp: number;
  lip: number;
  table: number;
  land: number;
  /** Demi-largeur de la partie plate (m). */
  half: number;
}

/** Un box (caisson de glisse). */
export interface Box {
  type: 'box';
  x: number;
  y: number;
  dir: number;
  /** Longueur de la rampe de neige et du caisson, demi-largeur (m). */
  ramp: number;
  len: number;
  half: number;
  /** Hauteur au-dessus de la neige, et bosse au milieu (« arc-en-ciel ») (m). */
  height: number;
  arch: number;
  /** Altitude du dessus aux deux bouts (m). */
  z0: number;
  z1: number;
  /** Son modèle (numéro dans BOXES). */
  style?: number;
}

export type ParkModule = Kick | Box;

export interface Park {
  name: string;
  modules: ParkModule[];
  /** L'axe du snowpark, du haut vers le bas (m). */
  path: [number, number][];
  /** Demi-largeur du couloir du snowpark (m). */
  half: number;
  /** Rectangle qui contient tout, avec une marge : ouest, sud, est, nord (voir setModules). */
  box: [number, number, number, number];
  /** Les pistes de sa zone dessinée (numéros), quand elle lui est réservée. */
  zone?: Set<number>;
}

/** La marche nette sous la lèvre d'un kick (m) : c'est là qu'on quitte la neige. */
const STEP = 0.24;
/** Hauteur de la fin de la table, en part de celle de la lèvre. */
const KNUCKLE = 0.76;
/** Pente de la réception, en plus de celle de la piste. */
const LANDING = 0.24;
/** On ne monte sur un box que si l'on arrive à peu près à sa hauteur (m). */
const REACH = 0.28;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smooth = (t: number) => ((t = clamp(t, 0, 1)), t * t * (3 - 2 * t));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Un point dans le repère d'un module. */
export function local(m: { x: number; y: number; dir: number }, x: number, y: number): [u: number, v: number] {
  const [dx, dy, s, c] = [x - m.x, y - m.y, Math.sin(m.dir), Math.cos(m.dir)];
  return [dx * s + dy * c, dx * c - dy * s];
}

/** Un point du repère d'un module, en mètres du jeu. */
export function placed(m: { x: number; y: number; dir: number }, u: number, v: number): [x: number, y: number] {
  const [s, c] = [Math.sin(m.dir), Math.cos(m.dir)];
  return [m.x + u * s + v * c, m.y + u * c - v * s];
}

/** Longueur totale d'un module (m). */
export const moduleLength = (m: ParkModule): number => (m.type === 'kick' ? m.ramp + m.table + m.land : m.ramp + m.len);

/** Est-on sur un module, ou à moins de `margin` m ? */
export function onModule(m: ParkModule, x: number, y: number, margin: number): boolean {
  const [u, v] = local(m, x, y);
  return u > -margin && u < moduleLength(m) + margin && Math.abs(v) < m.half + margin;
}

/** Largeur du talus de neige sur le côté, pour une hauteur donnée (m). */
export const bank = (h: number): number => 0.35 + h * 0.95;

/** Hauteur de la neige d'un kick sur son axe (m), au-dessus de la piste. */
export function kickProfile(k: Kick, u: number): number {
  if (u <= 0) return 0;
  // La rampe se cabre peu à peu : on y prend son élan vers le haut sans choc.
  if (u <= k.ramp) return k.lip * (u / k.ramp) ** 2;
  const top = k.lip - STEP;
  const end = k.lip * KNUCKLE;
  const t = (u - k.ramp) / k.table;
  if (t < 1) return top + (end - top) * t;
  return end * (1 - smooth((u - k.ramp - k.table) / k.land));
}

/** Hauteur de la neige ajoutée par un module (m), sans le caisson des box. */
export function moduleSnow(m: ParkModule, u: number, v: number): number {
  const w = Math.abs(v);
  if (m.type === 'kick') {
    const h = kickProfile(m, u);
    return h <= 0 || w <= m.half ? h : h * (1 - smooth((w - m.half) / bank(h)));
  }
  if (u <= 0 || u > m.ramp + 0.02) return 0;
  const t = u / m.ramp;
  const h = m.height * t * t * (2 - t) ** 1.2;
  return w <= m.half ? h : h * (1 - smooth((w - m.half) / bank(h)));
}

/** Altitude du dessus d'un box, `t` allant de 0 (entrée) à 1 (sortie). */
export const boxTop = (b: Box, t: number): number => b.z0 + (b.z1 - b.z0) * t + b.arch * 4 * t * (1 - t);

/** Le box sous un point, ou celui dont on aborde la rampe. */
export interface Rail {
  /** Direction de l'axe, dans le sens de la descente (radians). */
  dir: number;
  /** Écart à l'axe (m, positif à droite). */
  off: number;
  /** Position le long du box (m) : négative avant l'entrée. */
  at: number;
  len: number;
  /** On est dessus. */
  on: boolean;
  /** Altitude du dessus et pente dans le sens de la descente. */
  z: number;
  slope: number;
}

/** Change les modules d'un snowpark, et le rectangle qui les contient : la glisse ne regarde que là. */
export function setModules(p: Park, modules: ParkModule[]): void {
  p.modules = modules;
  const pts = [...p.path, ...modules.flatMap((m) => [placed(m, 0, 0), placed(m, moduleLength(m), 0)])];
  const [xs, ys] = [pts.map((q) => q[0]), pts.map((q) => q[1])];
  const m = p.half + 14;
  p.box = [Math.min(...xs) - m, Math.min(...ys) - m, Math.max(...xs) + m, Math.max(...ys) + m];
}

const inPark = (p: Park, x: number, y: number) => x > p.box[0] && x < p.box[2] && y > p.box[1] && y < p.box[3];

/** Tout ce que la glisse doit savoir des snowparks (`base` : l'altitude du relief). */
export class ParkGround {
  constructor(
    private parks: Park[],
    private base: (x: number, y: number) => number,
  ) {}

  /** Neige des modules (m), et dessus des box pour qui arrive à leur hauteur (`z`). */
  height(x: number, y: number, z = Infinity): number {
    const h = this.base(x, y);
    return this.over(x, y, h, z);
  }

  /** La même chose, au-dessus d'une altitude `h` déjà connue. */
  over(x: number, y: number, h: number, z = Infinity): number {
    let out = h;
    for (const p of this.parks) {
      if (!inPark(p, x, y)) continue;
      for (const m of p.modules) {
        const [u, v] = local(m, x, y);
        if (u < 0 || u > moduleLength(m) || Math.abs(v) > 7) continue;
        out = Math.max(out, h + moduleSnow(m, u, v));
        if (m.type === 'box' && u >= m.ramp && Math.abs(v) <= m.half) {
          const top = boxTop(m, (u - m.ramp) / m.len);
          if (z >= top - REACH) out = Math.max(out, top);
        }
      }
    }
    return out;
  }

  /** Distance (m) à laquelle mesurer la pente : tout près sur un module, plus large ailleurs. */
  probe(x: number, y: number): number {
    for (const p of this.parks) {
      if (!inPark(p, x, y)) continue;
      for (const m of p.modules) {
        const [u, v] = local(m, x, y);
        if (u > -1 && u < moduleLength(m) + 1 && Math.abs(v) < (m.type === 'kick' ? m.half + bank(m.lip) : m.half + 1)) return 0.3;
      }
    }
    return 2;
  }

  /** Sur la rampe d'un kick, tout près de la lèvre ? */
  lip(x: number, y: number): boolean {
    for (const p of this.parks)
      if (inPark(p, x, y))
        for (const m of p.modules) {
          if (m.type !== 'kick') continue;
          const [u, v] = local(m, x, y);
          if (u > m.ramp * 0.45 && u < m.ramp + 0.8 && Math.abs(v) < m.half + bank(m.lip)) return true;
        }
    return false;
  }

  /**
   * La neige travaillée du snowpark freine un peu plus aux grandes vitesses (par mètre) : lancé tout
   * droit, on arrive sur chaque kick à une allure régulière, pour laquelle il est dessiné.
   */
  slow(x: number, y: number): number {
    for (const p of this.parks) {
      if (!inPark(p, x, y)) continue;
      const d = pathDistance(p.path, x, y);
      if (d < p.half + 4) return SLOW * clamp((p.half + 4 - d) / 4, 0, 1);
    }
    return 0;
  }

  rail(x: number, y: number, z: number): Rail | undefined {
    for (const p of this.parks) {
      if (!inPark(p, x, y)) continue;
      for (const m of p.modules) {
        if (m.type !== 'box') continue;
        const [u, off] = local(m, x, y);
        const at = u - m.ramp;
        const w = Math.abs(off);
        if (at < -9 || at > m.len || w > 2.2) continue;
        const t = clamp(at / m.len, 0, 1);
        const top = boxTop(m, t);
        const on = at >= 0 && w <= m.half && z >= top - REACH;
        if (!on && at >= 0) continue;
        return { dir: m.dir, off, at, len: m.len, on, z: top, slope: (m.z1 - m.z0 + m.arch * 4 * (1 - 2 * t)) / m.len };
      }
    }
    return undefined;
  }

  /** Le snowpark où l'on se trouve. */
  at(x: number, y: number): Park | undefined {
    return this.parks.find((p) => inPark(p, x, y) && pathDistance(p.path, x, y) < p.half + 3);
  }

  /** Le caisson que l'on heurte par le côté, en arrivant plus bas que son dessus (contour en m). */
  wall(x: number, y: number, z: number, body = 0.25): [number, number][] | undefined {
    for (const p of this.parks) {
      if (!inPark(p, x, y)) continue;
      for (const m of p.modules) {
        if (m.type !== 'box') continue;
        const [u, v] = local(m, x, y);
        const at = u - m.ramp;
        if (at < 0 || at > m.len + body || Math.abs(v) > m.half + body || z >= boxTop(m, clamp(at / m.len, 0, 1)) - REACH) continue;
        const [a, b, w] = [m.ramp - 0.01, m.ramp + m.len + body, m.half + body];
        return [placed(m, a, -w), placed(m, b, -w), placed(m, b, w), placed(m, a, w)];
      }
    }
    return undefined;
  }
}

/** Freinage en plus dans un snowpark (par mètre). */
export const SLOW = 0.0085;

/** Distance (m) d'un point à une ligne. */
export function pathDistance(path: [number, number][], x: number, y: number): number {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1];
    const [dx, dy] = [path[i][0] - ax, path[i][1] - ay];
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

// ---------- Où mettre les snowparks ----------

/** Un emplacement : ses zones (numéros + 1 des pistes du plan). */
export interface ParkSite {
  name: string;
  ids: Set<number>;
  /** Une zone prévue pour les figures : le snowpark peut un peu en déborder sur la neige autour. */
  open: boolean;
}

const SNOWPARK = /snow ?park|free ?style ?park/i;
const CECIRE = /c[ée]cir[ée]/i;
const TECHOUS = /t[ée]chous/i;
const MARMOTTES = /marmotte/i;

/** Milieu des cases d'un ensemble de pistes (m), et leur nombre. */
function middle(w: World, ids: Set<number>): { x: number; y: number; n: number } {
  let [x, y, n] = [0, 0, 0];
  for (let i = 0; i < w.piste.length; i++)
    if (w.piste[i] && ids.has(w.piste[i])) {
      x += i % w.cols;
      y += Math.floor(i / w.cols);
      n++;
    }
  return { x: w.west + (x / (n || 1) + 0.5) * w.cell, y: w.north - (y / (n || 1) + 0.5) * w.cell, n };
}

/**
 * Les emplacements des snowparks : d'abord les zones « Snowpark » dessinées dans l'Éditeur ; puis,
 * sauf s'il y en a déjà une tout près, l'espace ludique prévu du côté du Céciré et la piste des
 * Téchous.
 */
export function parkSites(w: World): ParkSite[] {
  const out: (ParkSite & { x: number; y: number })[] = [];
  const add = (name: string, list: number[], open: boolean, apart = 0) => {
    const ids = new Set(list);
    const c = middle(w, ids);
    if (c.n * w.cell * w.cell < 600 || out.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < apart)) return;
    out.push({ name, ids, open, x: c.x, y: c.y });
  };
  const where = (ok: (p: World['pistes'][number]) => boolean) => w.pistes.flatMap((p, i) => (ok(p) ? [i + 1] : []));
  const drawn = where((p) => p.kind === 'fun:snowpark' || SNOWPARK.test(p.name));
  const byName = new Map<string, number[]>();
  for (const id of drawn) {
    const name = w.pistes[id - 1].name || 'Snowpark';
    byName.set(name, [...(byName.get(name) ?? []), id]);
  }
  for (const [name, ids] of byName) add(SNOWPARK.test(name) ? name.charAt(0).toUpperCase() + name.slice(1) : `Snowpark ${name}`, ids, true);

  // Céciré : l'espace ludique le plus proche de la remontée ; sans lui, le haut des Marmottes.
  const lift = w.lifts.find((l) => CECIRE.test(l.name));
  if (lift) {
    const far = (id: number) => {
      const c = middle(w, new Set([id]));
      return c.n ? Math.min(...lift.pts.map(([x, y]) => Math.hypot(x - c.x, y - c.y))) : Infinity;
    };
    const nearest = (list: number[]) => list.map((id) => [far(id), id]).sort((a, b) => a[0] - b[0]).filter(([d]) => d < 1200)[0]?.[1];
    const zone = nearest(where((p) => p.kind === 'fun:ludique'));
    const id = zone ?? nearest(where((p) => MARMOTTES.test(p.name)));
    if (id) add('Snowpark Céciré', [id], !!zone, 700);
  }
  // Téchous : le haut du secteur, là où la piste est large et régulière.
  const high = where((p) => TECHOUS.test(p.name) && !p.kind.startsWith('fun:') && /haut/i.test(p.name));
  add('Snowpark Téchous', high.length ? high : where((p) => TECHOUS.test(p.name) && !p.kind.startsWith('fun:')), false, 700);
  return out.map(({ name, ids, open }) => ({ name, ids, open }));
}

/** Un snowpark à construire : son axe et, en chaque point, la place libre à gauche et à droite (m). */
export interface ParkLine {
  name: string;
  path: [number, number][];
  free: [left: number, right: number][];
  zone?: Set<number>;
}

/** Pas entre deux points de l'axe (m), longueur la plus grande, et largeur libre au moins (de chaque côté). */
const STEP_PATH = 3;
const LONGEST = 250;
const ROOM = 7;

/**
 * Les cases où un module peut être posé, autour d'un emplacement (1 : libre). Sur les pistes, sauf
 * le front de neige, la luge et les espaces des petits ; et, autour d'une zone prévue exprès pour
 * les figures (`open`), sur la neige sans arbre à moins de 60 m d'elle.
 */
function freeCells(w: World, site: ParkSite, [c0, r0, c1, r1]: number[]): Uint8Array {
  const free = new Uint8Array(w.cols * w.rows);
  const near = new Uint8Array(w.cols * w.rows);
  const n = Math.round(60 / w.cell);
  if (site.open)
    for (let r = Math.max(0, r0); r <= Math.min(w.rows - 1, r1); r++)
      for (let c = Math.max(0, c0); c <= Math.min(w.cols - 1, c1); c++) {
        if (!site.ids.has(w.piste[r * w.cols + c])) continue;
        for (let y = Math.max(0, r - n); y <= Math.min(w.rows - 1, r + n); y++) near.fill(1, y * w.cols + Math.max(0, c - n), y * w.cols + Math.min(w.cols, c + n + 1));
      }
  const pad = Math.ceil(LONGEST / w.cell);
  for (let r = Math.max(1, r0 - pad); r < Math.min(w.rows - 1, r1 + pad); r++)
    for (let c = Math.max(1, c0 - pad); c < Math.min(w.cols - 1, c1 + pad); c++) {
      const i = r * w.cols + c;
      const kind = w.pistes[w.piste[i] - 1]?.kind;
      free[i] = kind === undefined ? Number(near[i] && w.surf[i] === 0) : Number(kind !== 'gare' && !/^fun:(luge|kids|beginner)$/.test(kind));
    }
  for (const [x, y, d] of hazards(w)) {
    const [c, r, k] = [(x - w.west) / w.cell - 0.5, (w.north - y) / w.cell - 0.5, d / w.cell];
    for (let j = Math.max(0, Math.ceil(r - k)); j <= Math.min(w.rows - 1, r + k); j++)
      for (let i = Math.max(0, Math.ceil(c - k)); i <= Math.min(w.cols - 1, c + k); i++) if (Math.hypot(i - c, j - r) <= k) free[j * w.cols + i] = 0;
  }
  return free;
}

/** Ce qu'un snowpark évite : canons, panneaux, remontées et filets (x, y, distance à garder). */
function hazards(w: World): [number, number, number][] {
  const out: [number, number, number][] = [
    ...w.cannons.map((c): [number, number, number] => [c.x, c.y, 3]),
    ...w.signs.map((s): [number, number, number] => [s.x, s.y, 3]),
  ];
  const line = (pts: [number, number][], keep: number) => {
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4));
      for (let k = 0; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, keep]);
    }
  };
  for (const l of w.lifts) line(l.pts, 7);
  for (const f of w.fences) line(f.pts, 4);
  for (const b of w.buildings) line([...b.ring, b.ring[0]], 8);
  return out;
}

/** La plus belle ligne de pente d'un emplacement : longue, large, régulière et assez droite. */
function bestPath(w: World, site: ParkSite, base: (x: number, y: number) => number): Omit<ParkLine, 'name'> | undefined {
  const cells: number[] = [];
  let [c0, r0, c1, r1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < w.piste.length; i++)
    if (w.piste[i] && site.ids.has(w.piste[i])) {
      const [c, r] = [i % w.cols, Math.floor(i / w.cols)];
      [c0, r0, c1, r1] = [Math.min(c0, c), Math.min(r0, r), Math.max(c1, c), Math.max(r1, r)];
      if ((c + r) % 2 === 0) cells.push(i);
    }
  if (!cells.length) return undefined;
  const cellsFree = freeCells(w, site, [c0, r0, c1, r1]);
  const room = (x: number, y: number, angle: number, most: number) => {
    const [dx, dy] = [Math.sin(angle), Math.cos(angle)];
    for (let d = 0; d <= most; d += 2) if (!cellsFree[Math.floor((w.north - y - dy * d) / w.cell) * w.cols + Math.floor((x + dx * d - w.west) / w.cell)]) return d;
    return most;
  };
  const inSite = (x: number, y: number) => site.ids.has(w.piste[Math.floor((w.north - y) / w.cell) * w.cols + Math.floor((x - w.west) / w.cell)]);
  const fall = (x: number, y: number): [number, number] => {
    const d = 13;
    const gx = (base(x + d, y) - base(x - d, y)) / (2 * d);
    const gy = (base(x, y + d) - base(x, y - d)) / (2 * d);
    return [Math.atan2(-gx, -gy), Math.hypot(gx, gy)];
  };
  // Seulement un départ sur trois si la zone est grande : le calcul reste court.
  const every = Math.max(1, Math.floor(cells.length / 160));
  let best: (Omit<ParkLine, 'name'> & { score: number }) | undefined;
  for (let k = 0; k < cells.length; k += every) {
    let x = w.west + ((cells[k] % w.cols) + 0.5) * w.cell;
    let y = w.north - (Math.floor(cells[k] / w.cols) + 0.5) * w.cell;
    let [dir] = fall(x, y);
    const path: [number, number][] = [];
    const free: ParkLine['free'] = [];
    let inside = 0;
    let bends = 0;
    for (let s = 0; s < LONGEST; s += STEP_PATH) {
      const [a, g] = fall(x, y);
      if (g < 0.035 || g > 0.47) break;
      const left = room(x, y, dir - Math.PI / 2, 24);
      const right = room(x, y, dir + Math.PI / 2, 24);
      if (Math.min(left, right) < ROOM || room(x, y, dir, 8) < 8) break;
      path.push([x, y]);
      free.push([left, right]);
      if (inSite(x, y)) inside += STEP_PATH;
      // On suit la pente, un peu ramené vers le milieu de la piste, sans tourner court ; et on
      // regarde devant, pour contourner à temps un canon ou un coin de piste.
      const want = wrap(a - dir) + clamp((right - left) * 0.012, -0.16, 0.16);
      let turn = 0;
      let good = -Infinity;
      for (const t of [-0.06, -0.03, 0, 0.03, 0.06]) {
        const clear = Math.min(room(x, y, dir + t * 5, 36), room(x + Math.cos(dir) * 6, y - Math.sin(dir) * 6, dir + t * 5, 36), room(x - Math.cos(dir) * 6, y + Math.sin(dir) * 6, dir + t * 5, 36));
        const worth = clear * 0.02 - Math.abs(want - t * 5);
        if (worth > good) [good, turn] = [worth, t];
      }
      bends += Math.abs(turn);
      dir += turn;
      x += Math.sin(dir) * STEP_PATH;
      y += Math.cos(dir) * STEP_PATH;
    }
    const long = path.length * STEP_PATH;
    if (long < 55 || inside < 30) continue;
    const rooms = free.map((f) => Math.min(...f)).sort((p, q) => p - q);
    const score = inside * 1.3 + (long - inside) * 0.8 + rooms[Math.floor(rooms.length * 0.25)] * 5 - bends * 45;
    if (!best || score > best.score) best = { path, free, score };
  }
  return best;
}

/** Les tailles de kick : rampe, lèvre et demi-largeur (m). */
export const SIZES: Record<Kick['size'], { ramp: number; lip: number; half: number }> = {
  S: { ramp: 5, lip: 0.85, half: 2.1 },
  M: { ramp: 7, lip: 1.5, half: 2.6 },
  L: { ramp: 9, lip: 2.2, half: 3.1 },
};
export const BOXES: Pick<Box, 'len' | 'height' | 'arch' | 'ramp'>[] = [
  { len: 8, height: 0.38, arch: 0, ramp: 2.6 },
  { len: 9, height: 0.32, arch: 0.42, ramp: 2.4 },
  { len: 11, height: 0.45, arch: 0, ramp: 3 },
];

/** Où l'on retombe (m après la lèvre) en partant à `v` m/s d'un kick, sur une piste de pente `slope`. */
export function flight(k: Pick<Kick, 'ramp' | 'lip'>, v: number, slope: number): number {
  const up = (2 * k.lip) / k.ramp - slope;
  // Monter sur la lèvre prend un peu de vitesse.
  const out = Math.sqrt(Math.max(4, v * v - 2 * G * Math.max(0, k.lip - slope * k.ramp)));
  const vx = out / Math.hypot(1, up);
  const drop = k.lip * (1 - KNUCKLE);
  // Hauteur au-dessus de la piste : lip + (up + slope)·vx·t − G·t²/2 = lip − drop.
  const b = (up + slope) * vx;
  return (vx * (b + Math.sqrt(b * b + 2 * G * drop))) / G;
}

/** Où poser un module : le bas de sa rampe, et sa direction. */
export interface Place {
  x: number;
  y: number;
  dir: number;
}

type Base = (x: number, y: number) => number;

/** Vitesse d'un skieur qui descend l'axe tout droit depuis le départ, sans pousser, en chaque point (m/s). */
function paces(path: [number, number][], base: Base): number[] {
  const speeds: number[] = [2];
  for (let i = 1; i < path.length; i++) {
    const long = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]) || 1;
    const fall = (base(...path[i - 1]) - base(...path[i])) / long;
    const k = 1 / Math.hypot(1, fall);
    const v = speeds[i - 1];
    speeds.push(Math.sqrt(Math.max(4, v * v + (2 * (G * k * (fall - SKI.mu.piste) - (SKI.drag.piste + SLOW) * v * v) * long) / k)));
  }
  return speeds;
}

/** La même vitesse, au point de l'axe le plus proche. */
export function paceAt(path: [number, number][], base: Base, x: number, y: number): number {
  let [best, near] = [0, Infinity];
  path.forEach((p, i) => {
    const d = Math.hypot(p[0] - x, p[1] - y);
    if (d < near) [best, near] = [i, d];
  });
  return paces(path, base)[best] ?? 2;
}

/** Un kick posé sur le relief : sa table et sa réception s'adaptent à la pente et à l'élan (`pace`, m/s). */
export function makeKick(p: Place, size: Kick['size'], pace: number, base: Base): Kick {
  const c = SIZES[size];
  const [x, y] = placed(p, c.ramp, 0);
  const [fx, fy] = placed(p, c.ramp + 24, 0);
  const slope = clamp((base(x, y) - base(fx, fy)) / 24, 0.05, 0.6);
  // À l'allure normale (les modules d'avant ont pris un peu d'élan), on dépasse la table et on se
  // reçoit dans la pente ; avec un saut bien armé, plus bas dans la réception.
  const table = clamp(flight(c, pace * 0.9, slope) * 0.68, 2.5, 14);
  return { type: 'kick', size, x: p.x, y: p.y, dir: p.dir, ...c, table, land: Math.max(4, (1.5 * c.lip * KNUCKLE) / LANDING) };
}

/** Un box posé sur le relief, d'aplomb entre ses deux bouts. */
export function makeBox(p: Place, style: number, base: Base): Box {
  const n = ((style % BOXES.length) + BOXES.length) % BOXES.length;
  const c = BOXES[n];
  const z = (t: number) => base(...placed(p, c.ramp + c.len * t, 0));
  let [z0, z1] = [z(0) + c.height, z(1) + c.height];
  // Une bosse de neige ne doit pas dépasser du caisson.
  let over = 0;
  for (let t = 0; t <= 1; t += 0.1) over = Math.max(over, z(t) + c.height * 0.6 - (z0 + (z1 - z0) * t));
  z0 += over * 0.5;
  z1 += over;
  return { type: 'box', x: p.x, y: p.y, dir: p.dir, ...c, half: 0.6, z0, z1, style: n };
}

/** Demi-largeur du couloir d'un snowpark (m), et décalage le plus grand d'une ligne de modules. */
const CORRIDOR = 13;
const SIDE = 7;

/**
 * Pose les modules le long de l'axe : les kicks plutôt à gauche, les box plutôt à droite, côte à
 * côte si la piste est assez large, sinon les uns après les autres. Chacun garde de la place autour
 * de lui et ne gêne ni l'élan ni la réception des autres.
 */
export function layPark({ name, path, free, zone }: ParkLine, base: (x: number, y: number) => number): Park | undefined {
  const total = (path.length - 1) * STEP_PATH;
  const at = (s: number): { x: number; y: number; dir: number } => {
    const i = clamp(Math.floor(s / STEP_PATH), 0, path.length - 2);
    const t = s / STEP_PATH - i;
    const [a, b] = [path[i], path[i + 1]];
    // La direction moyenne sur quelques mètres.
    const [p, q] = [path[Math.max(0, i - 2)], path[Math.min(path.length - 1, i + 4)]];
    return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, dir: Math.atan2(q[0] - p[0], q[1] - p[1]) };
  };
  const speeds = paces(path, base);
  const modules: ParkModule[] = [];
  const shift = (s: number, o: number) => {
    const p = at(s);
    const [x, y] = placed(p, 0, o);
    return { x, y, dir: p.dir };
  };
  const kick = (s: number, size: Kick['size'], o: number) => makeKick(shift(s, o), size, speeds[Math.min(speeds.length - 1, Math.round(s / STEP_PATH))], base);
  const box = (s: number, n: number, o: number) => makeBox(shift(s, o), n, base);
  // Place libre, au plus étroit, entre deux points de l'axe.
  const roomAt = (from: number, to: number): [number, number] => {
    let [l, r] = [Infinity, Infinity];
    for (let i = Math.max(0, Math.floor(from / STEP_PATH)); i <= Math.min(path.length - 1, Math.ceil(to / STEP_PATH)); i++) [l, r] = [Math.min(l, free[i][0]), Math.min(r, free[i][1])];
    return [l, r];
  };
  const taken: { from: number; to: number; o: number; half: number }[] = [];
  const width = (m: ParkModule) => (m.type === 'kick' ? m.half + bank(m.lip) : m.half + 0.8);
  /** Décalage possible pour ce module en `s` (undefined : pas la place). */
  const fit = (make: (o: number) => ParkModule, s: number, side: -1 | 1): ParkModule | undefined => {
    const probe = make(0);
    const [from, to, half] = [s, s + moduleLength(probe), width(probe)];
    if (to + 8 > total) return undefined;
    const [l, r] = roomAt(from - 4, to + 8);
    if (Math.min(l, r) < half + 0.6 && l + r < 2 * half + 2) return undefined;
    const most = clamp((side < 0 ? l : r) - half - 1, 0, SIDE);
    for (const o of [most, most * 0.6, 0].map((k) => k * side)) {
      if (l < half + 0.6 - o || r < half + 0.6 + o) continue;
      if (taken.some((t) => from < t.to && to > t.from && Math.abs(o - t.o) < half + t.half + 0.8)) continue;
      // L'élan avant, la réception après.
      taken.push({ from: from - (probe.type === 'kick' ? 9 : 5), to: to + (probe.type === 'kick' ? 9 : 5), o, half });
      return make(o);
    }
    return undefined;
  };
  const sizes: Kick['size'][] = ['S', 'M', 'L', 'L'];
  for (let s = 32, n = 0; s < total && n < sizes.length; ) {
    const m = fit((o) => kick(s, sizes[n], o), s, -1);
    if (m) {
      modules.push(m);
      n++;
    }
    s += m ? moduleLength(m) + 27 : STEP_PATH;
  }
  for (let s = 18, n = 0; s < total && n < 5; ) {
    const m = fit((o) => box(s, n, o), s, 1);
    if (m) {
      modules.push(m);
      n++;
    }
    s += m ? moduleLength(m) + 24 : STEP_PATH;
  }
  if (!modules.length) return undefined;
  const park: Park = { name, modules, path, half: CORRIDOR, box: [0, 0, 0, 0], ...(zone ? { zone } : {}) };
  setModules(park, modules);
  return park;
}


/**
 * Trouve l'axe de chaque snowpark, et dame la neige de son couloir là où il déborde de sa zone. À
 * appeler une fois le sol peint, avant de lisser le relief ; les modules se posent ensuite (buildParks).
 */
export function traceParks(w: World, base: (x: number, y: number) => number): ParkLine[] {
  return parkSites(w).flatMap((site) => {
    const line = bestPath(w, site, base);
    if (!line) return [];
    if (site.open) groomCorridor(w, line.path, CORRIDOR, Math.min(...site.ids));
    return [{ name: site.name, path: line.path, free: line.free, ...(site.open ? { zone: site.ids } : {}) }];
  });
}

/** Les snowparks, modules posés sur le relief définitif. */
export const buildParks = (lines: ParkLine[], base: (x: number, y: number) => number): Park[] =>
  lines.flatMap((l) => layPark(l, base) ?? []);

/** Dame la neige vierge du couloir : elle appartient alors à la piste `id`, avec son bord. */
function groomCorridor(w: World, path: [number, number][], half: number, id: number): void {
  let done = 0;
  const n = Math.ceil(half / w.cell) + 1;
  for (const [x, y] of path) {
    const [c0, r0] = [Math.floor((x - w.west) / w.cell), Math.floor((w.north - y) / w.cell)];
    for (let r = Math.max(0, r0 - n); r <= Math.min(w.rows - 1, r0 + n); r++)
      for (let c = Math.max(0, c0 - n); c <= Math.min(w.cols - 1, c0 + n); c++) {
        const i = r * w.cols + c;
        if (w.piste[i] || w.surf[i] === 2) continue;
        if (Math.hypot(w.west + (c + 0.5) * w.cell - x, w.north - (r + 0.5) * w.cell - y) > half) continue;
        w.piste[i] = id;
        w.surf[i] = 1;
        done++;
      }
  }
  if (!done) return;
  // Le bord du couloir : ce qui longe la neige vierge sera dessiné, le reste est caché.
  const side = (k: number) =>
    path.map(([x, y], i): [number, number] => {
      const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [x + ((b[1] - a[1]) / l) * k, y - ((b[0] - a[0]) / l) * k];
    });
  w.borders.push({ piste: id, ring: [...side(-half), ...side(half).reverse()] });
}
