/**
 * Refaire un snowpark à la dameuse, en calcul pur : casser une bosse, en monter une nouvelle dans une
 * préforme, déplacer un box. Les changements sont gardés en longitude et latitude : ils se reposent
 * sur le relief à chaque préparation du domaine, à ski comme en dameuse.
 */
import { bank, BOXES, local, makeBox, makeKick, moduleLength, moduleSnow, paceAt, pathDistance, placed, setModules, SIZES, type Kick, type Park, type ParkModule } from './park';
import { footprint, type Patch } from './snowpack';
import { cellIndex, FOREST, type Frame, type World } from './world';

/** Un module tel qu'on le garde. */
export type ModuleSpec = { type: 'kick'; size: Kick['size']; at: [lng: number, lat: number]; dir: number } | { type: 'box'; style: number; at: [lng: number, lat: number]; dir: number };

/** Les snowparks modifiés : leur nom, et tous leurs modules. */
export type ParkEdits = Record<string, ModuleSpec[]>;

type Base = (x: number, y: number) => number;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Relit des changements enregistrés ; ce qui est illisible est laissé de côté. */
export function parseEdits(raw: unknown): ParkEdits {
  const out: ParkEdits = {};
  try {
    const o = (typeof raw === 'string' ? JSON.parse(raw) : raw ?? {}) as Record<string, unknown>;
    for (const [name, list] of Object.entries(o)) {
      if (!Array.isArray(list)) continue;
      out[name] = list.flatMap((m: Partial<ModuleSpec & { size: string; style: number }> | null): ModuleSpec[] => {
        const [lng, lat] = Array.isArray(m?.at) ? m.at : [];
        if (!m || !Number.isFinite(lng) || !Number.isFinite(lat) || !Number.isFinite(m.dir)) return [];
        const place = { at: [lng, lat] as [number, number], dir: m.dir as number };
        if (m.type === 'kick' && m.size && Object.hasOwn(SIZES, m.size)) return [{ type: 'kick', size: m.size as Kick['size'], ...place }];
        if (m.type === 'box' && Number.isInteger(m.style)) return [{ type: 'box', style: m.style as number, ...place }];
        return [];
      });
    }
  } catch {
    /* illisible : les snowparks d'origine */
  }
  return out;
}

/** Les modules d'un snowpark, tels qu'on les garde. */
export function specsOf(frame: Frame, park: Park): ModuleSpec[] {
  return park.modules.map((m): ModuleSpec => {
    const [lng, lat] = frame.toLngLat(m.x, m.y);
    const at: [number, number] = [Number(lng.toFixed(7)), Number(lat.toFixed(7))];
    const dir = Number(m.dir.toFixed(4));
    if (m.type === 'kick') return { type: 'kick', size: m.size, at, dir };
    return { type: 'box', style: m.style ?? Math.max(0, BOXES.findIndex((b) => b.len === m.len)), at, dir };
  });
}

/** Repose les modules gardés sur le relief ; ceux qui ne sont plus dans le snowpark (plan changé) sont oubliés. */
export function applyEdits(w: World, parks: Park[], edits: ParkEdits, base: Base): Park[] {
  return parks.map((p) => {
    const list = Object.hasOwn(edits, p.name) ? edits[p.name] : undefined;
    if (!list) return p;
    const modules = list.flatMap((s): ParkModule[] => {
      const [x, y] = w.frame.toLocal(s.at[0], s.at[1]);
      if (!inZone(w, p, x, y, 8)) return [];
      const at = { x, y, dir: s.dir };
      return [s.type === 'kick' ? makeKick(at, s.size, paceAt(p.path, base, x, y), base) : makeBox(at, s.style, base)];
    });
    const out = { ...p };
    setModules(out, modules);
    return out;
  });
}

/** Le snowpark où la machine peut travailler : dans son couloir, ou tout près. */
export const zoneAt = (w: World, x: number, y: number): Park | undefined => w.parks.find((p) => inZone(w, p, x, y, 7));

/** Un point est-il dans la zone d'un snowpark : la zone dessinée sur le plan, ou son couloir (et `more` mètres autour) ? */
function inZone(w: World, p: Park, x: number, y: number, more: number): boolean {
  const i = cellIndex(w, x, y);
  return (i >= 0 && !!p.zone?.has(w.piste[i])) || pathDistance(p.path, x, y) < p.half + more;
}

/** Direction de la descente au point de l'axe le plus proche (radians). */
export function axisAt(p: Park, x: number, y: number): number {
  let [k, near] = [0, Infinity];
  p.path.forEach(([a, b], i) => {
    const d = Math.hypot(a - x, b - y);
    if (d < near) [k, near] = [i, d];
  });
  const [a, b] = [p.path[Math.max(0, k - 2)], p.path[Math.min(p.path.length - 1, k + 3)]];
  return Math.atan2(b[0] - a[0], b[1] - a[1]);
}

/** Un module, vu de dessus : son milieu, sa demi-longueur et sa demi-largeur (m). */
function body(m: ParkModule): { x: number; y: number; dir: number; long: number; half: number } {
  const long = moduleLength(m) / 2;
  const [x, y] = placed(m, long, 0);
  return { x, y, dir: m.dir, long, half: m.type === 'kick' ? m.half + bank(m.lip) : m.half + 0.6 };
}

/** Deux modules se touchent-ils, avec `room` mètres entre eux ? */
export function overlap(a: ParkModule, b: ParkModule, room: number): boolean {
  const [p, q] = [body(a), body(b)];
  const [dx, dy] = [q.x - p.x, q.y - p.y];
  // Deux rectangles se touchent si aucune de leurs quatre directions ne les sépare.
  for (const axis of [p.dir, p.dir + Math.PI / 2, q.dir, q.dir + Math.PI / 2]) {
    const [s, c] = [Math.sin(axis), Math.cos(axis)];
    const reach = (r: typeof p) => Math.abs(Math.cos(axis - r.dir)) * r.long + Math.abs(Math.sin(axis - r.dir)) * r.half;
    if (Math.abs(dx * s + dy * c) > reach(p) + reach(q) + room) return false;
  }
  return true;
}

/** Ce qu'on tient devant la lame : un kick à monter, ou un box à poser. */
export type Plan = { type: 'kick'; size: Kick['size'] } | { type: 'box'; style: number };

/**
 * Le module placé devant la machine : dans le sens de la descente, tourné comme la machine si elle
 * est à peu près dans l'axe (de 35° au plus).
 */
export function inFront(plan: Plan, m: { x: number; y: number; heading: number }, park: Park, base: Base): ParkModule {
  const axis = axisAt(park, m.x, m.y);
  let off = wrap(m.heading - axis);
  if (Math.abs(off) > Math.PI / 2) off = wrap(off + Math.PI);
  const dir = axis + (Math.abs(off) < 0.62 ? off : 0);
  const make = (x: number, y: number) =>
    plan.type === 'kick' ? makeKick({ x, y, dir }, plan.size, paceAt(park.path, base, x, y), base) : makeBox({ x, y, dir }, plan.style, base);
  const first = make(m.x, m.y);
  const b = body(first);
  const turn = wrap(m.heading - dir);
  const away = 6.2 + Math.abs(Math.cos(turn)) * b.long + Math.abs(Math.sin(turn)) * b.half;
  const [cx, cy] = [m.x + Math.sin(m.heading) * away, m.y + Math.cos(m.heading) * away];
  return make(cx - Math.sin(dir) * b.long, cy - Math.cos(dir) * b.long);
}

/** Pourquoi ce module ne peut pas être posé là (vide : il peut). */
export function whyNot(w: World, park: Park, m: ParkModule, others: ParkModule[] = park.modules): string {
  const long = moduleLength(m);
  const half = m.type === 'kick' ? m.half + bank(m.lip) : m.half + 0.3;
  for (const u of [0, long / 2, long])
    for (const v of [-half, 0, half]) {
      const [x, y] = placed(m, u, v);
      const i = cellIndex(w, x, y);
      if (!inZone(w, park, x, y, 5)) return 'hors de la zone du snowpark';
      if (i < 0 || w.surf[i] === FOREST) return 'des arbres gênent';
    }
  // De la place devant (l'élan) et derrière (la réception), un peu moins sur les côtés.
  if (others.some((o) => overlap(m, o, 0.8))) return 'trop près d’un autre module';
  for (const c of w.cannons) {
    const [u, v] = local(m, c.x, c.y);
    if (u > -1.5 && u < long + 1.5 && Math.abs(v) < half + 0.8) return 'un canon gêne';
  }
  return '';
}

/** Le module le plus proche de la lame (`kind` : seulement les kicks, ou les box), à `reach` mètres au plus. */
export function nearestModule<T extends ParkModule['type']>(park: Park, x: number, y: number, kind: T, reach: number): Extract<ParkModule, { type: T }> | undefined {
  let best: ParkModule | undefined;
  let near = reach;
  for (const m of park.modules) {
    if (m.type !== kind) continue;
    const b = body(m);
    const [u, v] = local(b, x, y);
    const d = Math.hypot(Math.max(0, Math.abs(u) - b.long), Math.max(0, Math.abs(v) - b.half));
    if (d < near) [best, near] = [m, d];
  }
  return best as Extract<ParkModule, { type: T }> | undefined;
}

/** Volume de neige d'un module (m³). */
export function moduleVolume(m: ParkModule): number {
  const p = footprint(m);
  const step = 0.25;
  let v = 0;
  for (let u = step / 2; u < p.a1; u += step) for (let s = -p.half + step / 2; s < p.half; s += step) v += moduleSnow(m, u, s);
  return v * step * step;
}

/** Part de la bosse à apporter : le reste est la neige déjà au sol, que la préforme rassemble. */
const BRING: Record<Kick['size'], number> = { S: 1, M: 0.6, L: 0.6 };

/** Une bosse en construction : sa forme, et la neige qu'elle demande (m³). */
export interface Preform {
  park: string;
  module: Kick;
  need: number;
  /** Là où l'on compte la neige apportée. */
  zone: Patch;
}

export function preform(park: Park, k: Kick): Preform {
  const p = footprint(k);
  return { park: park.name, module: k, need: Math.round(moduleVolume(k) * BRING[k.size]), zone: { ...p, a0: -1, a1: p.a1 + 1, half: p.half + 1 } };
}

/** La machine touche-t-elle encore l'emplacement ? (Elle doit reculer pour que la bosse se forme.) */
export function onZone(z: Patch, s: { x: number; y: number; heading: number }): boolean {
  for (const a of [-4.4, -2.2, 0, 2.2, 4.6])
    for (const b of [-2.3, 0, 2.3]) {
      const x = s.x + a * Math.sin(s.heading) + b * Math.cos(s.heading);
      const y = s.y + a * Math.cos(s.heading) - b * Math.sin(s.heading);
      const [u, v] = local(z, x, y);
      if (u > z.a0 && u < z.a1 && Math.abs(v) < z.half) return true;
    }
  return false;
}
