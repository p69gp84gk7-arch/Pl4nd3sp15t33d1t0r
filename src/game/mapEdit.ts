/**
 * La carte du jeu telle que les joueurs l'ont refaite, en calcul pur : plats, tracé, largeur et dévers
 * des pistes, canons, ancrages et canons avalancheurs. Rien ne change dans l'Éditeur : ce sont des retouches posées par-dessus le plan,
 * gardées en longitude et latitude, et appliquées à chaque préparation du domaine.
 */
import type { Position } from 'geojson';
import type { Course } from './course';
import { bulgeAt, type Bulge, type Oval } from './rings';

// ---------- Ce qui est gardé ----------

/** Une zone mise à plat. Angles en degrés (0 = nord), pente en %. */
export interface FlatEdit {
  at: Position;
  long: number;
  wide: number;
  dir: number;
  /** Pente gardée dans le sens de la descente (%). */
  slope: number;
  /** Plus haut ou plus bas que le terrain (m). */
  rise: number;
  /** Largeur du talus qui rejoint le terrain (m). */
  edge: number;
  /** La neige y est damée. */
  groomed: boolean;
  /** C'est le plat de cette gare (voir `liftKey`), et non un plat ajouté. */
  lift?: string;
}

/** La largeur d'une piste : partout (`all`, mètres de chaque côté), ou à un endroit. */
export type WidthEdit = { name: string; kind: string; at: Position } & ({ all: number } | { dir: number; half: number; left: number; right: number; reach: number });

/** Le tracé d'une piste : les points de son axe sur le plan, et où ils sont maintenant (voir `Course`). */
export interface CourseEdit {
  name: string;
  kind: string;
  was: Position[];
  now: Position[];
  before: number;
  cut: [number, number];
}

/**
 * Le dévers d'une piste, autour de cet endroit (`reach`, m) ou partout (`reach` absent) : elle
 * descend de `tilt` % vers le côté `dir` (degrés, 0 = nord), négatif de l'autre côté.
 */
export interface TiltEdit {
  name: string;
  kind: string;
  at: Position;
  dir: number;
  tilt: number;
  reach?: number;
}

/**
 * Un canon, un ancrage ou un canon avalancheur : déplacé (`from` et `at`), enlevé (`from` et `gone`) ou ajouté (`at` seul).
 * `id` : ce qui le reconnaît dans le plan, ou « jeu-1 » s'il est ajouté.
 */
export interface SpotEdit {
  id: string;
  at?: Position;
  from?: Position;
  gone?: true;
  kind?: 'snow_lance' | 'snow_cannon';
  name?: string;
  /** Vers où souffle le canon, et son inclinaison (degrés) ; sinon, le jeu le tourne vers la piste. */
  dir?: number;
  tilt?: number;
  /** Ancrage ou canon avalancheur proposé par le jeu, gardé (ou enlevé) ; un ancrage est oublié dès que le plan a les vrais. */
  guess?: true;
}

export interface MapEdits {
  flats: FlatEdit[];
  courses: CourseEdit[];
  widths: WidthEdit[];
  tilts: TiltEdit[];
  guns: SpotEdit[];
  anchors: SpotEdit[];
  /** Les canons avalancheurs (PIDA) : le plan n'en a pas, ils sont tous à la carte du jeu. */
  blasters: SpotEdit[];
}

export const NO_EDITS: MapEdits = { flats: [], courses: [], widths: [], tilts: [], guns: [], anchors: [], blasters: [] };

export const isWhole = (e: WidthEdit): e is Extract<WidthEdit, { all: number }> => 'all' in e;

/** Les bornes des réglages : ce que l'écran propose, et ce qu'on relit. */
export const LIMITS = {
  size: [10, 300],
  slope: [0, 15],
  rise: [-4, 4],
  edge: [3, 60],
  /** Largeur ajoutée ou retirée à toute la piste, de chaque côté (m). */
  all: [-15, 25],
  /** Écart d'un bord à un endroit (m). */
  side: [-60, 60],
  reach: [10, 300],
  /** Longueur de piste (m) penchée d'un coup de pinceau. */
  run: [10, 9000],
  /** Dévers (%). */
  tilt: [-25, 25],
} as const satisfies Record<string, readonly [number, number]>;

export const within = (v: number, [lo, hi]: readonly [number, number]): number => Math.max(lo, Math.min(hi, v));

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const place = (v: unknown): Position | undefined => (Array.isArray(v) && num(v[0]) && num(v[1]) && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 85 ? [v[0], v[1]] : undefined);
const text = (v: unknown): string => (typeof v === 'string' ? v.slice(0, 120) : '');
const many = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, 2000) : []);

/** Relit des retouches enregistrées ; ce qui est illisible est laissé de côté. */
export function parseMap(raw: unknown): MapEdits {
  const o = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const spots = (v: unknown, what: 'gun' | 'anchor' | 'blaster') =>
    many(v).flatMap((s): SpotEdit[] => {
      const [id, at, from] = [text(s.id), place(s.at), place(s.from)];
      if (!id || (!at && !(from && s.gone))) return [];
      const e: SpotEdit = { id };
      if (at) e.at = at;
      if (from) e.from = from;
      if (s.gone && (from || s.guess)) e.gone = true;
      if (what === 'gun' && (s.kind === 'snow_lance' || s.kind === 'snow_cannon')) e.kind = s.kind;
      if (text(s.name)) e.name = text(s.name);
      if (what !== 'anchor' && num(s.dir)) e.dir = s.dir;
      if (what === 'gun' && num(s.tilt)) e.tilt = within(s.tilt, [0, 45]);
      if (what !== 'gun' && s.guess) e.guess = true;
      return [e];
    });
  return {
    flats: many(o.flats).flatMap((f): FlatEdit[] => {
      const at = place(f.at);
      if (!at || !num(f.long) || !num(f.wide)) return [];
      const or = (v: unknown, other: number) => (num(v) ? v : other);
      return [
        {
          at,
          long: within(f.long, LIMITS.size),
          wide: within(f.wide, LIMITS.size),
          dir: or(f.dir, 0),
          slope: within(or(f.slope, 0), LIMITS.slope),
          rise: within(or(f.rise, 0), LIMITS.rise),
          edge: within(or(f.edge, 20), LIMITS.edge),
          groomed: f.groomed !== false,
          ...(text(f.lift) ? { lift: text(f.lift) } : {}),
        },
      ];
    }),
    widths: many(o.widths).flatMap((e): WidthEdit[] => {
      const at = place(e.at);
      if (!at) return [];
      const base = { name: text(e.name), kind: text(e.kind), at };
      if (num(e.all)) return [{ ...base, all: within(e.all, LIMITS.all) }];
      if (!num(e.dir) || !num(e.half) || !num(e.left) || !num(e.right) || !num(e.reach)) return [];
      return [{ ...base, dir: e.dir, half: within(e.half, [0, 400]), left: within(e.left, LIMITS.side), right: within(e.right, LIMITS.side), reach: within(e.reach, LIMITS.reach) }];
    }),
    courses: many(o.courses).flatMap((e): CourseEdit[] => {
      const line = (v: unknown) => (Array.isArray(v) ? v.slice(0, 60) : []).flatMap((p) => { const at = place(p); return at ? [at] : []; });
      const [was, now, before] = [line(e.was), line(e.now), num(e.before) ? Math.round(e.before) : 0];
      if (was.length < 2 || before < 0 || before + was.length > now.length) return [];
      const cut = (k: 0 | 1) => (Array.isArray(e.cut) && num(e.cut[k]) ? Math.max(0, e.cut[k]) : 0);
      return [{ name: text(e.name), kind: text(e.kind), was, now, before, cut: [cut(0), cut(1)] }];
    }),
    tilts: many(o.tilts).flatMap((e): TiltEdit[] => {
      const at = place(e.at);
      if (!at || !num(e.dir) || !num(e.tilt)) return [];
      return [{ name: text(e.name), kind: text(e.kind), at, dir: e.dir, tilt: within(e.tilt, LIMITS.tilt), ...(num(e.reach) ? { reach: within(e.reach, LIMITS.run) } : {}) }];
    }),
    guns: spots(o.guns, 'gun'),
    anchors: spots(o.anchors, 'anchor'),
    blasters: spots(o.blasters, 'blaster').filter((e) => e.at),
  };
}

/** Ce qu'il faut enregistrer : rien pour ce qui n'a pas changé. */
export const keptMap = (e: MapEdits): Record<string, unknown> => Object.fromEntries(Object.entries(e).filter(([, list]) => (list as unknown[]).length));

export const isEdited = (e: MapEdits): boolean => Object.values(e).some((list) => (list as unknown[]).length > 0);

/** « 2 plats, 1 largeur de piste et 3 canons retouchés », ou rien. */
export function toldMap(e: MapEdits): string {
  const count = (n: number, one: string, some: string) => (n ? [`${n} ${n > 1 ? some : one}`] : []);
  const list = [
    ...count(e.flats.length, 'plat', 'plats'),
    ...count(e.courses.length, 'tracé de piste', 'tracés de piste'),
    ...count(e.widths.length, 'largeur de piste', 'largeurs de piste'),
    ...count(e.tilts.length, 'dévers', 'dévers'),
    ...count(e.guns.length, 'canon', 'canons'),
    ...count(e.anchors.filter((a) => !a.guess || a.gone).length, 'ancrage', 'ancrages'),
    ...count(e.blasters.filter((a) => !a.guess || a.gone).length, 'canon avalancheur', 'canons avalancheurs'),
  ];
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} et ${list[list.length - 1]}` : (list[0] ?? '');
}

// ---------- Ce que cela change ----------

const RAD = Math.PI / 180;
interface ToLocal {
  toLocal(lng: number, lat: number): [number, number];
}

/** Un plat, en mètres et en radians. */
export interface Flat extends Oval {
  slope: number;
  rise: number;
  edge: number;
  /** Plat d'une gare ; sinon, un plat ajouté. */
  lift?: string;
}

/** Ce qui reconnaît le bout d'une remontée : son nom, et lequel des deux bouts. */
export const liftKey = (l: { name: string; kind: string }, end: 0 | 1): string => `${l.name.trim() || l.kind}:${end}`;

export function flatOf(frame: ToLocal, f: FlatEdit): Flat {
  const [x, y] = frame.toLocal(f.at[0], f.at[1]);
  return { x, y, long: f.long, wide: f.wide, dir: f.dir * RAD, slope: f.slope / 100, rise: f.rise, edge: f.edge, ...(f.lift ? { lift: f.lift } : {}) };
}

export const bulgeOf = (frame: ToLocal, e: Exclude<WidthEdit, { all: number }>): Bulge => {
  const [x, y] = frame.toLocal(e.at[0], e.at[1]);
  return { x, y, dir: e.dir * RAD, half: e.half, left: e.left, right: e.right, reach: e.reach };
};

export const courseOf = (frame: ToLocal, e: CourseEdit): Course => {
  const line = (list: Position[]) => list.map((p) => frame.toLocal(p[0], p[1]));
  return { was: line(e.was), now: line(e.now), before: e.before, cut: e.cut };
};

/** Les retouches de largeur ou de dévers qui touchent cette piste. Une piste sans nom est reconnue par l'endroit touché. */
export function touching<T extends { name: string; kind: string; at: Position }>(list: T[], p: { name: string; kind: string }, holds: (at: Position) => boolean): T[] {
  return list.filter((e) => e.kind === p.kind && e.name === p.name && (e.name !== '' || holds(e.at)));
}

/** De combien écarter le bord en chaque point, et au plus. */
export function widening(frame: ToLocal, list: WidthEdit[]): { delta(x: number, y: number): number; most: number } {
  const all = list.reduce((a, e) => a + (isWhole(e) ? e.all : 0), 0);
  const some = list.flatMap((e) => (isWhole(e) ? [] : [bulgeOf(frame, e)]));
  return {
    delta: (x, y) => some.reduce((a, b) => a + bulgeAt(b, x, y), all),
    most: Math.abs(all) + some.reduce((a, b) => a + Math.max(Math.abs(b.left), Math.abs(b.right)), 0),
  };
}

/** Déplacé dans l'Éditeur de plus que cela (m), un canon ou un ancrage oublie sa retouche. */
export const DRIFT = 4;

/** Une chose posée sur la carte, reconnue d'une fois à l'autre par sa clé. */
interface Placed {
  x: number;
  y: number;
  key?: string;
  /** Orientation et inclinaison données par la carte (radians). */
  aim?: number;
  lean?: number;
}

export const turnedOf = (e: SpotEdit): { aim?: number; lean?: number } => ({ ...(e.dir === undefined ? {} : { aim: e.dir * RAD }), ...(e.tilt === undefined ? {} : { lean: e.tilt * RAD }) });

/** Déplace, enlève et ajoute des canons ou des ancrages. `make` : en crée un. */
export function editSpots<T extends Placed>(frame: ToLocal, list: T[], edits: SpotEdit[], make: (e: SpotEdit, x: number, y: number) => T): T[] {
  const byKey = new Map(edits.filter((e) => e.from).map((e) => [e.id, e]));
  const out = list.flatMap((o): T[] => {
    const e = o.key === undefined ? undefined : byKey.get(o.key);
    if (!e) return [o];
    const [fx, fy] = frame.toLocal(e.from![0], e.from![1]);
    if (Math.hypot(fx - o.x, fy - o.y) > DRIFT) return [o];
    if (e.gone || !e.at) return [];
    const [x, y] = frame.toLocal(e.at[0], e.at[1]);
    return [{ ...o, x, y, ...turnedOf(e) }];
  });
  for (const e of edits) if (!e.from && e.at && !e.gone) out.push({ ...make(e, ...frame.toLocal(e.at[0], e.at[1])), ...turnedOf(e) });
  return out;
}

/** Le prochain « jeu-N » libre. */
export const newId = (list: SpotEdit[]): string => `jeu-${list.reduce((a, e) => Math.max(a, Number(/^jeu-(\d+)$/.exec(e.id)?.[1] ?? 0)), 0) + 1}`;
