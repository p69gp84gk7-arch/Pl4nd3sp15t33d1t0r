/**
 * Le dévers au pinceau, en calcul pur : des traits posés le long des lignes d'une piste (voir
 * `tiltLines`), qui se coupent et se rejoignent sans jamais se superposer, et l'aperçu du relief
 * qu'ils donnent, sur le coin de terrain autour de la piste.
 */
import { bankAt, bankRelief, type Bank } from './bank';
import { alongLine, lengthOf } from './course';
import { LIMITS, within, type TiltEdit } from './mapEdit';
import { edgesAt, type Point, type Ring } from './rings';
import { bilinear, nearestLine, type TiltLine, type World } from './world';

/** Un trait de pinceau : d'où à où sur sa ligne (m), et son dévers (%), vers la droite en descendant. */
export interface Stroke {
  line: number;
  from: number;
  to: number;
  tilt: number;
}

/** Un morceau de trait plus court que cela (m) disparaît. */
const SHORT = 12;

/** Ce qui reste des traits quand on efface ce morceau de ligne. */
export function wipe(list: Stroke[], line: number, from: number, to: number): Stroke[] {
  return list.flatMap((s) => {
    if (s.line !== line || s.to <= from || s.from >= to) return [s];
    return [
      { ...s, to: from },
      { ...s, from: to },
    ].filter((o) => o.to - o.from >= SHORT);
  });
}

/** Pose un trait par-dessus les autres : il prend leur place, et s'unit à ceux qui ont le même dévers. */
export function lay(list: Stroke[], s: Stroke): Stroke[] {
  const near = (o: Stroke) => o.line === s.line && o.tilt === s.tilt && o.to >= s.from - SHORT && o.from <= s.to + SHORT;
  const same = list.filter(near);
  const all = { ...s, from: Math.min(s.from, ...same.map((o) => o.from)), to: Math.max(s.to, ...same.map((o) => o.to)) };
  return [...wipe(list.filter((o) => !near(o)), s.line, s.from, s.to), all];
}

/** Le coup de pinceau autour de ce point d'une ligne, sans dépasser ses bouts. */
export function dab(line: Point[], s: number, size: number): [from: number, to: number] {
  const total = lengthOf(line);
  return [Math.max(0, s - size / 2), Math.min(total, s + size / 2)];
}

interface Frame {
  toLocal(lng: number, lat: number): [number, number];
  toLngLat(x: number, y: number): [number, number];
}
const RAD = Math.PI / 180;

/** Les traits de ces retouches, sur les lignes de la piste ; `rest` : celles qui n'y tombent pas. */
export function strokesOf(frame: Frame, lines: TiltLine[], edits: TiltEdit[]): { strokes: Stroke[]; rest: TiltEdit[] } {
  const rest: TiltEdit[] = [];
  let strokes: Stroke[] = [];
  for (const e of edits) {
    const on = e.reach === undefined ? undefined : nearestLine(lines, ...frame.toLocal(e.at[0], e.at[1]));
    if (!on || on.d > 60) {
      rest.push(e);
      continue;
    }
    const [from, to] = dab(lines[on.n].line, on.s, e.reach!);
    strokes = lay(strokes, { line: on.n, from, to, tilt: Math.cos(e.dir * RAD - on.right) < 0 ? -e.tilt : e.tilt });
  }
  return { strokes, rest };
}

/** Les mêmes traits, en retouches à garder. */
export function editsOf(frame: Frame, piste: { name: string; kind: string }, lines: TiltLine[], strokes: Stroke[]): TiltEdit[] {
  return strokes.map((s) => {
    const q = alongLine(lines[s.line].line, (s.from + s.to) / 2);
    const at = frame.toLngLat(q.x, q.y).map((v) => +v.toFixed(7)) as [number, number];
    return { name: piste.name, kind: piste.kind, at, dir: Math.round(q.dir / RAD) + 90, tilt: within(s.tilt, LIMITS.tilt), reach: Math.round(within(s.to - s.from, LIMITS.run)) };
  });
}

/** Le dévers (m par m) à un endroit d'une ligne, vers `dir`, et la demi-largeur de la piste. */
export interface Mark {
  x: number;
  y: number;
  dir: number;
  lean: number;
  half: number;
}

/** Le dévers tout le long des lignes d'une piste, tous les `gap` mètres. */
export function marksOf(ground: TiltGround, rings: Ring[], lines: TiltLine[], gap: number): Mark[] {
  return lines.flatMap(({ line, join }) => {
    // Là où une branche rejoint l'autre ligne, le dévers est celui de l'autre.
    const all = lengthOf(line);
    const skip = join === undefined ? 0 : Math.min(30, all / 2);
    const [from, total] = [join === 0 ? skip : 0, all - skip];
    const n = Math.max(1, Math.round(total / gap));
    return Array.from({ length: n }, (_, k) => {
      const q = alongLine(line, from + (total * (k + 0.5)) / n);
      const dir = q.dir + Math.PI / 2;
      const [l, r] = edgesAt(rings, q.x, q.y, dir);
      return { x: q.x, y: q.y, dir, half: Math.min(40, (l + r) / 2), lean: ground.lean(rings, q.x, q.y, dir) };
    });
  });
}

/** Le contour d'un morceau de ligne, d'un bord à l'autre de la neige. */
export function zoneRing(rings: Ring[], line: Point[], from: number, to: number): Ring {
  const n = Math.max(1, Math.ceil((to - from) / 8));
  const [left, right]: [Ring, Ring] = [[], []];
  for (let k = 0; k <= n; k++) {
    const q = alongLine(line, from + ((to - from) * k) / n);
    const side = q.dir + Math.PI / 2;
    const [l, r] = edgesAt(rings, q.x, q.y, side).map((v) => Math.min(v, 90));
    left.push([q.x - Math.sin(side) * l, q.y - Math.cos(side) * l]);
    right.push([q.x + Math.sin(side) * r, q.y + Math.cos(side) * r]);
  }
  return [...left, ...right.reverse()];
}

/** Les couleurs du dévers : vers la droite en descendant, vers la gauche, et rien. */
export const LEAN_INK = { right: '#9c4a00', left: '#12479c', none: '#3d4b60' };
export const leanInk = (pct: number): string => (!pct ? LEAN_INK.none : pct > 0 ? LEAN_INK.right : LEAN_INK.left);

/** Le coin de terrain autour d'une piste, avec les dévers qu'on lui donne, en vraies altitudes. */
export class TiltGround {
  readonly cols: number;
  readonly rows: number;
  readonly cell: number;
  readonly west: number;
  readonly north: number;
  h: Float32Array<ArrayBuffer>;
  /** La place de ce coin dans la grille du domaine : première colonne, première ligne. */
  readonly c0: number;
  readonly r0: number;
  private plain: Float32Array<ArrayBuffer>;

  /** `natural` : le relief du domaine sans aucun dévers réglé. */
  constructor(w: Pick<World, 'cols' | 'rows' | 'cell' | 'west' | 'north'>, natural: Float32Array, box: readonly [number, number, number, number]) {
    const col = (x: number) => Math.max(0, Math.min(w.cols - 1, Math.floor((x - w.west) / w.cell)));
    const row = (y: number) => Math.max(0, Math.min(w.rows - 1, Math.floor((w.north - y) / w.cell)));
    [this.c0, this.r0] = [col(box[0]), row(box[3])];
    this.cols = Math.max(2, col(box[2]) - this.c0 + 1);
    this.rows = Math.max(2, row(box[1]) - this.r0 + 1);
    this.cell = w.cell;
    this.west = w.west + this.c0 * w.cell;
    this.north = w.north - this.r0 * w.cell;
    this.h = new Float32Array(this.cols * this.rows);
    for (let r = 0; r < this.rows; r++) this.h.set(natural.subarray((r + this.r0) * w.cols + this.c0, (r + this.r0) * w.cols + this.c0 + this.cols), r * this.cols);
    this.plain = this.h.slice();
  }

  /** Repart du terrain et pose ces dévers. */
  lay(banks: Bank[]): void {
    this.h = this.plain.slice();
    for (const b of banks) bankRelief(this, this.height, b);
  }

  private at = (a: Float32Array, x: number, y: number) => bilinear(a, this.cols, this.rows, (x - this.west) / this.cell - 0.5, (this.north - y) / this.cell - 0.5);
  height = (x: number, y: number): number => this.at(this.h, x, y);
  was = (x: number, y: number): number => this.at(this.plain, x, y);
  inside(x: number, y: number): boolean {
    return x > this.west && y < this.north && x < this.west + this.cols * this.cell && y > this.north - this.rows * this.cell;
  }

  /** Le dévers (m par m) à cet endroit, vers `dir` ; `before` : sans rien régler. */
  lean(rings: Ring[], x: number, y: number, dir: number, before = false): number {
    return bankAt(before ? this.was : this.height, rings, x, y, dir);
  }
}
