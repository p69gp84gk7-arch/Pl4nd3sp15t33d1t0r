/**
 * Les canons à neige du jeu, en calcul pur : où chacun souffle, les tas qu'il fait, et ce que le
 * nivoculteur en a changé (déplacés, orientés), gardé pour les autres modes.
 */
import type { Position } from 'geojson';
import type { Round } from './collide';
import { heapShape, pileHeight, pilesOf, type Pile, type SnowPack } from './snowpack';
import { buildingAt, cellIndex, FOREST, heightAt, PISTE, type Cannon, type World } from './world';
import { local as inModule, moduleLength } from './park';

export const isFan = (c: Pick<Cannon, 'kind'>): boolean => c.kind !== 'snow_lance';

const RAD = Math.PI / 180;
/** Inclinaison (radians) : la plus faible, la plus forte, et l'ordinaire. La perche penche depuis la verticale. */
export const TILT = {
  rubis: { min: 15 * RAD, max: 30 * RAD, usual: 18 * RAD },
  tr8: { min: 0, max: 45 * RAD, usual: 20 * RAD },
};
export const tiltOf = (c: Cannon): number => c.tilt ?? TILT[isFan(c) ? 'tr8' : 'rubis'].usual;

/**
 * Ce qu'on heurte d'un canon, autour de son pied : debout, lui seul, haut comme lui ; renversé, ce
 * qui dépasse encore de la neige, qu'on peut sauter à ski. `n` : son numéro dans le domaine.
 */
export function gunRounds(c: Cannon, n: number): Round[] {
  const fan = isFan(c);
  if (c.down === undefined) return [[c.x, c.y, fan ? 0.7 : 0.6, fan ? (c.moved ? 2.6 : 4.6) : 4, n]];
  if (!fan) return [[c.x, c.y, 0.5, 1.6, n]];
  const at = (d: number, r: number): Round => [c.x + Math.sin(c.down!) * d, c.y + Math.cos(c.down!) * d, r, 1.3, n];
  return c.moved ? [at(0.9, 0.9), at(2.6, 0.75)] : [at(0.2, 0.55), at(2, 0.45), at(3.9, 0.8)];
}

/** À quelle distance retombe la neige (m) : plus loin quand le ventilateur est relevé, ou la perche penchée. */
export function throwOf(c: Cannon): number {
  const t = tiltOf(c);
  return isFan(c) ? 9 + 15 * Math.sin(2 * t) : 3 + c.height * Math.sin(t) * 1.15;
}

/** Vers où souffle chaque canon (radians) : réglé, sinon vers le milieu de la piste, sinon vers le bas. */
export function headings(w: World): number[] {
  const toward = new Map<number, number>();
  for (const p of pilesOf(w, true)) if (p.cannon >= 0) toward.set(p.cannon, p.dir);
  const e = w.cell;
  return w.cannons.map((c, n) => {
    const fall = Math.atan2(heightAt(w, c.x - e, c.y) - heightAt(w, c.x + e, c.y), heightAt(w, c.x, c.y - e) - heightAt(w, c.x, c.y + e));
    return c.dir ?? toward.get(n) ?? fall + (Math.abs((c.x * 13.7 + c.y * 7.3) % 1) - 0.5) * 0.8;
  });
}

/** Le vent : sa force (m/s), et d'où il vient (radians). */
export interface Wind {
  wind: number;
  from: number;
}

/** De combien le vent déplace la neige d'un canon (m) : plus elle part haut, plus il l'emporte. */
export function driftOf(c: Cannon, wind: number): number {
  return wind * (isFan(c) ? 1.2 + 2.6 * Math.sin(tiltOf(c)) : 1 + 0.17 * Math.min(12, c.height) * Math.cos(tiltOf(c)));
}

/** Où tombe la neige d'un canon tourné vers `dir`, et la piste qui la reçoit (0 : aucune). */
export function landing(w: World, c: Cannon, dir: number, air?: Wind): { x: number; y: number; piste: number } {
  const d = throwOf(c);
  const blown = air ? driftOf(c, air.wind) : 0;
  const [x, y] = [c.x + Math.sin(dir) * d - Math.sin(air?.from ?? 0) * blown, c.y + Math.cos(dir) * d - Math.cos(air?.from ?? 0) * blown];
  return { x, y, piste: pisteOn(w, x, y) };
}

/** La part de la neige d'un canon qui tombe sur une piste (0 à 1), et laquelle en reçoit le plus. */
export function snowfall(w: World, c: Cannon, dir: number, air?: Wind): { x: number; y: number; hit: number; piste: number } {
  const at = landing(w, c, dir, air);
  const wide = isFan(c) ? 5 : 3;
  const on = new Map<number, number>();
  for (let k = 0; k < 9; k++) {
    const a = (k * Math.PI) / 4;
    const r = k === 8 ? 0 : wide;
    const p = pisteOn(w, at.x + Math.sin(a) * r, at.y + Math.cos(a) * r);
    if (p) on.set(p, (on.get(p) ?? 0) + (k === 8 ? 2 : 1));
  }
  const most = [...on].sort((a, b) => b[1] - a[1])[0];
  return { ...at, hit: most ? [...on.values()].reduce((a, b) => a + b, 0) / 10 : 0, piste: most?.[0] ?? 0 };
}

/** Comment tourner ce canon pour que sa neige tombe le mieux sur une piste, par ce vent (radians). */
export function bestAim(w: World, c: Cannon, dir: number, air: Wind): number {
  let [best, most] = [dir, -1];
  for (let k = 0; k < 48; k++) {
    const a = dir + ((k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI) / 24;
    const at = landing(w, c, a, air);
    // Au plus loin des bords : la neige qui tombe tout autour compte aussi.
    let score = 0;
    for (const r of [0, 4, 8]) for (let j = 0; j < 8; j++) if (pisteOn(w, at.x + Math.sin((j * Math.PI) / 4) * r, at.y + Math.cos((j * Math.PI) / 4) * r)) score++;
    if (score > most) [best, most] = [a, score];
  }
  return best;
}

export function pisteOn(w: World, x: number, y: number): number {
  const i = cellIndex(w, x, y);
  return i >= 0 && w.surf[i] === PISTE ? w.piste[i] : 0;
}

/** La piste d'un canon : celle qu'il enneige, ou la plus proche. */
export function pisteOf(w: World, c: Cannon, dir: number): string {
  const name = (n: number) => (n ? w.pistes[n - 1].name || 'Sans nom' : '');
  const at = landing(w, c, dir).piste;
  if (at) return name(at);
  for (let d = 0; d <= 40; d += 4)
    for (let k = 0; k < 12; k++) {
      const n = pisteOn(w, c.x + Math.sin((k * Math.PI) / 6) * d, c.y + Math.cos((k * Math.PI) / 6) * d);
      if (n) return name(n);
    }
  return 'Hors piste';
}

/** Le bord d'une piste est-il à moins de `reach` mètres ? */
function nearPiste(w: World, x: number, y: number, reach: number): boolean {
  for (let d = 0; d <= reach; d += w.cell * 0.8) for (let k = 0; k < 16; k++) if (pisteOn(w, x + Math.sin((k * Math.PI) / 8) * d, y + Math.cos((k * Math.PI) / 8) * d)) return true;
  return false;
}

/**
 * Le regard d'un canon : la chambre enterrée où arrivent l'eau et l'air, avec ses vannes. Il est à côté
 * du canon, de niveau avec lui, du côté opposé à la piste ; il le suit quand on le déplace.
 */
export function pitOf(w: World, c: Cannon): { x: number; y: number; dir: number; off: number } {
  const e = 3;
  const [gx, gy] = [heightAt(w, c.x + e, c.y) - heightAt(w, c.x - e, c.y), heightAt(w, c.x, c.y + e) - heightAt(w, c.x, c.y - e)];
  const level = Math.atan2(-gy, gx);
  const off = isFan(c) && c.moved ? 2.75 : 1.65;
  const on = (d: number) => [2, 5, 9].filter((r) => pisteOn(w, c.x + Math.sin(d) * r, c.y + Math.cos(d) * r)).length;
  const dir = on(level + Math.PI) < on(level) ? level + Math.PI : level;
  return { x: c.x + Math.sin(dir) * off, y: c.y + Math.cos(dir) * off, dir, off };
}

/** Pourquoi le canon `n` ne peut pas être posé ici (rien : il le peut). */
export function whyNotHere(w: World, n: number, x: number, y: number): string {
  const i = cellIndex(w, x, y);
  if (i < 0) return 'hors du domaine';
  if (w.surf[i] === FOREST) return 'dans la forêt';
  if (buildingAt(w, x, y)) return 'dans un bâtiment';
  if (!nearPiste(w, x, y, 25)) return 'trop loin d’une piste';
  if (w.cannons.some((o, k) => k !== n && Math.hypot(o.x - x, o.y - y) < 6)) return 'trop près d’un autre canon';
  for (const p of w.parks)
    for (const m of p.modules) {
      const [u, v] = inModule(m, x, y);
      if (u > -7 && u < moduleLength(m) + 5 && Math.abs(v) < 6) return 'sur un module du snowpark';
    }
  const e = 4;
  if (Math.hypot(heightAt(w, x + e, y) - heightAt(w, x - e, y), heightAt(w, x, y + e) - heightAt(w, x, y - e)) / (2 * e) / w.relief > 0.6) return 'trop raide';
  return '';
}

// ---------- Ce qui a changé ----------

/** Un tas fait par un canon : sa place, le sens du souffle (radians) et son volume (m³). */
export interface Heap {
  x: number;
  y: number;
  dir: number;
  volume: number;
}

/** Ce qui est enregistré pour un canon : place, orientation et inclinaison (degrés), et ses tas. */
export interface GunEdit {
  at?: Position;
  /** Sa place d'origine : si l'Éditeur la change, elle l'emporte. */
  from?: Position;
  dir?: number;
  tilt?: number;
  /** L'orientation de la carte du jeu quand le nivoculteur l'a réglé : si la carte change, elle l'emporte. */
  aim?: number;
  lean?: number;
  /** Renversé, tombé de ce côté (degrés). */
  down?: number;
  heaps?: [lng: number, lat: number, dir: number, volume: number][];
}
export type GunEdits = Record<string, GunEdit>;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const place = (v: unknown): Position | undefined => (Array.isArray(v) && num(v[0]) && num(v[1]) && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90 ? [v[0], v[1]] : undefined);

/** Relit les canons enregistrés, en laissant de côté ce qui n'est pas valable. */
export function parseGuns(data: unknown): GunEdits {
  const out: GunEdits = {};
  if (!data || typeof data !== 'object' || Array.isArray(data)) return out;
  for (const [key, v] of Object.entries(data as Record<string, Partial<GunEdit> | null>)) {
    if (!v || typeof v !== 'object') continue;
    const e: GunEdit = {};
    const at = place(v.at);
    const from = place(v.from);
    if (at && from) Object.assign(e, { at, from });
    if (num(v.dir)) e.dir = v.dir;
    if (num(v.tilt)) e.tilt = Math.max(0, Math.min(45, v.tilt));
    for (const k of ['aim', 'lean'] as const) if (num(v[k])) e[k] = v[k];
    if (num(v.down)) e.down = v.down;
    if (Array.isArray(v.heaps)) e.heaps = v.heaps.filter((h) => place(h) && num(h[2]) && num(h[3]) && h[3] > 0).slice(-MOST_HEAPS).map((h) => [h[0], h[1], h[2], Math.min(HEAP_MAX, h[3])]);
    if (Object.keys(e).length) out[key] = e;
  }
  return out;
}

/** Volume le plus grand d'un tas (m³) : au-delà, la neige s'étale. Et tas gardés par canon. */
export const HEAP_MAX = 420;
export const heapMax = (fan: boolean): number => (fan ? HEAP_MAX : 130);
export const MOST_HEAPS = 4;
/** Déplacé dans l'Éditeur de plus que cela (m), un canon oublie sa place du jeu. */
const DRIFT = 4;

const deg = (r: number): number => Math.round((((r / RAD) % 360) + 360) % 360);
const asDeg = (r: number | undefined) => (r === undefined ? undefined : deg(r));

/** Applique au domaine les canons déplacés, orientés, et leurs tas. */
export function applyGuns(w: World, edits: GunEdits): void {
  for (const c of w.cannons) {
    c.home ??= [c.x, c.y];
    [c.x, c.y] = c.home;
    c.moved = c.down = c.heaps = undefined;
    [c.dir, c.tilt] = [c.aim, c.lean];
    const e = c.key === undefined ? undefined : edits[c.key];
    if (!e) continue;
    if (e.at && e.from) {
      const [fx, fy] = w.frame.toLocal(e.from[0], e.from[1]);
      const [x, y] = w.frame.toLocal(e.at[0], e.at[1]);
      if (Math.hypot(fx - c.home[0], fy - c.home[1]) < DRIFT && cellIndex(w, x, y) >= 0) [c.x, c.y, c.moved, c.dir] = [x, y, true, undefined];
      else continue;
    }
    if (e.dir !== undefined && e.aim === asDeg(c.aim)) c.dir = e.dir * RAD;
    if (e.tilt !== undefined && e.lean === asDeg(c.lean)) c.tilt = e.tilt * RAD;
    if (e.down !== undefined) c.down = e.down * RAD;
    if (e.heaps) c.heaps = e.heaps.map(([lng, lat, dir, volume]) => {
      const [x, y] = w.frame.toLocal(lng, lat);
      return { x, y, dir: dir * RAD, volume };
    });
  }
}

/** Ce qu'il faut enregistrer d'après le domaine. */
export function editsOf(w: World): GunEdits {
  const out: GunEdits = {};
  const at = (x: number, y: number): Position => w.frame.toLngLat(x, y).map((v) => +v.toFixed(7)) as Position;
  for (const c of w.cannons) {
    if (c.key === undefined) continue;
    const e: GunEdit = {};
    if (c.moved && c.home) Object.assign(e, { at: at(c.x, c.y), from: at(...c.home) });
    if (c.dir !== undefined && (c.moved || asDeg(c.dir) !== asDeg(c.aim))) Object.assign(e, { dir: deg(c.dir) }, c.aim === undefined ? {} : { aim: deg(c.aim) });
    if (c.tilt !== undefined && asDeg(c.tilt) !== asDeg(c.lean)) Object.assign(e, { tilt: deg(c.tilt) }, c.lean === undefined ? {} : { lean: deg(c.lean) });
    if (c.down !== undefined) e.down = deg(c.down);
    const heaps = c.heaps?.filter((h) => h.volume >= 1);
    if (heaps?.length) e.heaps = heaps.map((h) => [...at(h.x, h.y), deg(h.dir), Math.round(h.volume)] as [number, number, number, number]);
    if (Object.keys(e).length) out[c.key] = e;
  }
  return out;
}

/** Le tas où un canon tourné vers `dir` ajoute sa neige : celui d'avant s'il est tout proche, sinon un nouveau. */
export function heapFor(c: Cannon, x: number, y: number, dir: number): Heap {
  c.heaps ??= [];
  const near = c.heaps.find((h) => Math.hypot(h.x - x, h.y - y) < 3.5);
  if (near) return near;
  const h: Heap = { x, y, dir, volume: 0 };
  c.heaps.push(h);
  if (c.heaps.length > MOST_HEAPS) c.heaps.splice(c.heaps.reduce((a, o, i, all) => (o !== h && o.volume < all[a].volume ? i : a), 0), 1);
  return h;
}

/** Fait grossir un tas ; s'il est déjà posé sur la neige à travailler, il y grossit aussi. */
export function growPile(pack: SnowPack, p: Pile, fan: boolean, volume: number): void {
  const old = { ...p };
  Object.assign(p, heapShape(fan, volume), { volume });
  if (!p.laid) return;
  pack.each({ x: p.x, y: p.y, dir: p.dir, a0: -p.long, a1: p.long, half: p.wide }, (i, j, a, b) => {
    const more = pileHeight(p, a, b) - pileHeight(old, a, b);
    if (more) pack.set(i, j, pack.get(i, j) + more);
  });
}

/** Le tas, à travailler : sa forme suit son volume. */
export const pileOfHeap = (h: Heap, fan: boolean, cannon: number, piste: number): Pile => ({ x: h.x, y: h.y, dir: h.dir, ...heapShape(fan, h.volume), cannon, volume: h.volume, piste });
