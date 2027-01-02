/**
 * Le domaine du jeu, en calcul pur : une grille régulière (en mètres) qui donne en chaque point
 * l'altitude, ce qu'il y a au sol (piste damée, neige hors-piste, forêt) et la piste où l'on est.
 *
 * Les pistes viennent du plan : les zones (vraies bordures, par exemple importées d'un KMZ
 * Google Earth) en priorité, sinon une bande autour du tracé de la piste.
 */
import type { Position } from 'geojson';
import { bankRelief, toEdges, type Bank } from './bank';
import type { Blaster } from './blaster';
import { alongLine, axisOf, bendPiece, branchesOf, courseLine, footOn, lengthOf, pieces } from './course';
import { courseOf, editSpots, flatOf, liftKey, NO_EDITS, touching, widening, type CourseEdit, type Flat, type MapEdits } from './mapEdit';
import { ParkGround, type Park } from './park';
import type { Ground, Surface } from './physics';
import type { Shot } from './pida';
import { crossAt, ovalDistance, ovalRing, reshape, type Point, type Ring } from './rings';

export type Bbox = [number, number, number, number];

/** Une piste (ou un espace ludique) telle que le jeu la connaît. */
export interface GamePiste {
  name: string;
  /** Couleur de la piste (verte, bleue…) ou espace ludique (« fun:luge »…). */
  kind: string;
  /** Zones (polygones : contour puis trous), en longitude, latitude. */
  areas: Position[][][];
  /** Tracés (lignes), en longitude, latitude. */
  lines: Position[][];
}

export interface GameLift {
  name: string;
  kind: string;
  line: Position[];
  /** Places par siège ou par cabine, si on les connaît. */
  seats?: number;
}

/** Ce que l'application donne au jeu. */
export interface GameSource {
  /** Emprise jouable (longitudes, latitudes). */
  area: Bbox;
  pistes: GamePiste[];
  lifts: GameLift[];
  /** Forêts du plan (polygones). */
  forests: Position[][][];
  /** Canons à neige (perches « snow_lance » ou canons ventilateurs « snow_cannon »), hauteur en m si connue. */
  cannons?: { coord: Position; kind: string; height?: number; name?: string }[];
  /** Ancrages de treuil du plan : leur numéro (ou leur nom) et une remarque. */
  anchors?: { coord: Position; name: string; note?: string }[];
  /** Bâtiments de l'Éditeur : contour et hauteur (m) si connue. */
  buildings?: { ring: Position[]; height?: number; kind?: string; name?: string }[];
  /** Filets de protection (« net ») et barrières à neige (« snow_fence ») de l'Éditeur. */
  fences?: { line: Position[]; kind: string }[];
  /** Points du plan à signaler sur place : restaurants, secours, toilettes, locaux techniques… */
  signs?: { coord: Position; label: string; color: string; kind?: string }[];
  /** Sommets et cols qui ont un nom, avec leur altitude officielle (m) si connue. */
  peaks?: { coord: Position; name: string; ele?: number }[];
}

/**
 * Numéros des enneigeurs ventilateurs du domaine (type TR8) ; tous les autres canons sont des
 * perches.
 */
export const FAN_GUNS = new Set([2, 7, 32, 33, 50, 57, 92, 120, 121, 179, 221]);

/** Numéro d'un canon d'après son nom (« 57 », « BP179 »…), s'il en a un. */
export function cannonNumber(name: string | undefined): number | undefined {
  const m = /\d+/.exec(name ?? '');
  return m ? Number(m[0]) : undefined;
}

/** Hauteur par défaut : perche de 9 m, ventilateur sur mât de 4 m. */
const CANNON_HEIGHT = { snow_lance: 9, snow_cannon: 4 };

/** Hauteur d'un bâtiment sans hauteur connue (comme dans l'Éditeur). */
export const BUILDING_HEIGHT = 8;
/** Hauteur d'un bâtiment non renseignée : 8 m comme dans l'Éditeur, moins pour les petits chalets. */
const usualHeight = (ring: [number, number][]) => {
  let a = 0;
  ring.forEach(([x, y], i) => (a += x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y));
  return Math.min(BUILDING_HEIGHT, Math.max(3.6, 1.6 + Math.sqrt(Math.abs(a) / 2) * 0.42));
};

/** Le Grand Hôtel de Superbagnères (aujourd'hui un village club) : le grand bâtiment du plateau. */
export const GRAND_HOTEL = /grand h[oô]tel|village club/i;

const EARTH = 6378137;
const RAD = Math.PI / 180;

/**
 * Repère local en mètres autour d'un point : x vers l'est, y vers le nord.
 * On passe par la projection Web Mercator (celle des grilles IGN) ramenée à l'échelle réelle.
 */
export class Frame {
  /** Centre en mètres Web Mercator. */
  readonly cx: number;
  readonly cy: number;
  /** Échelle réelle de la projection à cette latitude. */
  readonly k: number;

  constructor(lng: number, lat: number) {
    this.cx = EARTH * lng * RAD;
    this.cy = EARTH * Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
    this.k = Math.cos(lat * RAD);
  }

  toLocal(lng: number, lat: number): [number, number] {
    const X = EARTH * lng * RAD;
    const Y = EARTH * Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2));
    return [(X - this.cx) * this.k, (Y - this.cy) * this.k];
  }

  toLngLat(x: number, y: number): [number, number] {
    const X = x / this.k + this.cx;
    const Y = y / this.k + this.cy;
    return [X / EARTH / RAD, (2 * Math.atan(Math.exp(Y / EARTH)) - Math.PI / 2) / RAD];
  }

  /** Emprise locale (mètres) → emprise Web Mercator (mètres), pour demander les altitudes. */
  toMercator(b: Bbox): Bbox {
    return [b[0] / this.k + this.cx, b[1] / this.k + this.cy, b[2] / this.k + this.cx, b[3] / this.k + this.cy];
  }
}

/** Codes du sol dans la grille. */
export const SNOW = 0;
export const PISTE = 1;
export const FOREST = 2;

/** Un canon à neige : `snow_lance` est une perche, le reste des ventilateurs. */
export interface Cannon {
  x: number;
  y: number;
  kind: string;
  height: number;
  num?: number;
  /** Ce qui le reconnaît d'une fois à l'autre : son nom, ou sa place. */
  key?: string;
  /** Sa place sur le plan (longitude, latitude), s'il en vient. */
  plan?: Position;
  /** Orientation et inclinaison données par la carte du jeu (radians). */
  aim?: number;
  lean?: number;
  /** Changé par le nivoculteur (voir guns.ts) : sa place d'avant, son orientation, ses tas. */
  home?: [number, number];
  moved?: boolean;
  dir?: number;
  tilt?: number;
  heaps?: { x: number; y: number; dir: number; volume: number }[];
  /** Renversé par une machine : de quel côté il est tombé (radians). Le nivoculteur le relève. */
  down?: number;
}

/** Un ancrage de treuil du plan, et ce qui le reconnaît d'une fois à l'autre. */
export interface PlanAnchor {
  x: number;
  y: number;
  num: string;
  note?: string;
  key?: string;
  plan?: Position;
}

export interface World {
  frame: Frame;
  cols: number;
  rows: number;
  /** Taille d'une case (m). */
  cell: number;
  /** Bord ouest et bord nord de la grille (m, repère local). */
  west: number;
  north: number;
  /** Altitudes (m), ligne 0 au nord. */
  h: Float32Array;
  /** Hauteur des arbres (m), si connue. */
  canopy?: Float32Array;
  /** Sol : SNOW, PISTE ou FOREST. */
  surf: Uint8Array;
  /** Piste de chaque case : son numéro + 1 dans `pistes` (0 = aucune). */
  piste: Uint16Array;
  pistes: { name: string; kind: string }[];
  lifts: { name: string; kind: string; pts: [number, number][]; seats?: number }[];
  /** Canons à neige (m, repère local). */
  cannons: Cannon[];
  /** Ancrages de treuil du plan et de la carte du jeu (m, repère local). Aucun et `guess` : le jeu les devine d'après le relief. */
  anchors: PlanAnchor[];
  guessAnchors: boolean;
  /** Canons avalancheurs de la carte du jeu (voir `blastersOf`). Aucun et `guess` : le jeu en propose un. */
  blasters: Blaster[];
  guessBlasters: boolean;
  /** Ce que le jeu a cherché sur ce relief, gardé jusqu'à ce que la carte change : les points de tir, et le canon proposé. */
  shots?: Omit<Shot, 'cm' | 'loaded'>[];
  likely?: Blaster[];
  /** Là où la neige est mise à plat : au bout de chaque remontée, et les plats de la carte du jeu. */
  flats: Flat[];
  /** Les dévers réglés sur la carte du jeu. */
  banks: Bank[];
  /** Les pistes que la carte du jeu a changées : leurs contours d'aujourd'hui (m). */
  redrawn: Map<GamePiste, Ring[]>;
  /** Bâtiments (contour en m, hauteur en m). */
  buildings: { ring: [number, number][]; height: number; kind?: string; name?: string }[];
  /** Filets de protection et barrières à neige (lignes en m, repère local). */
  fences: { kind: string; pts: [number, number][] }[];
  /** Panneaux des points du plan. */
  signs: { x: number; y: number; label: string; color: string; /** Sa catégorie dans l'Éditeur (« first_aid » : un poste de secours). */ kind?: string }[];
  /** Sommets et cols du domaine (m, repère local). */
  peaks: { x: number; y: number; name: string; ele?: number }[];
  /** Pentes accentuées : facteur appliqué aux altitudes, au-dessus de l'altitude `base`. */
  relief: number;
  base: number;
  /** Les bordures des pistes (contours des zones, en mètres) : `piste` = numéro + 1 dans `pistes`. */
  borders: { piste: number; ring: [number, number][]; open?: boolean }[];
  /** Les snowparks : leurs kicks et leurs box, posés sur le relief. */
  parks: Park[];
}

/** Grille vide (altitudes à remplir) couvrant une emprise locale, avec des cases de `cell` mètres. */
export function emptyWorld(frame: Frame, bbox: Bbox, cell: number): World {
  const cols = Math.max(4, Math.round((bbox[2] - bbox[0]) / cell));
  const rows = Math.max(4, Math.round((bbox[3] - bbox[1]) / cell));
  const n = cols * rows;
  return {
    frame,
    cols,
    rows,
    cell,
    west: bbox[0],
    north: bbox[1] + rows * cell,
    h: new Float32Array(n),
    surf: new Uint8Array(n),
    piste: new Uint16Array(n),
    pistes: [],
    lifts: [],
    cannons: [],
    anchors: [],
    guessAnchors: true,
    blasters: [],
    guessBlasters: true,
    flats: [],
    banks: [],
    redrawn: new Map(),
    buildings: [],
    fences: [],
    signs: [],
    peaks: [],
    relief: 1,
    base: 0,
    borders: [],
    parks: [],
  };
}

/** Emprise locale exacte de la grille (ouest, sud, est, nord). */
export function worldBbox(w: World): Bbox {
  return [w.west, w.north - w.rows * w.cell, w.west + w.cols * w.cell, w.north];
}

/** Position (colonne, ligne) fractionnaire d'un point : le centre de la case (0, 0) vaut (0, 0). */
export function toCell(w: World, x: number, y: number): [number, number] {
  return [(x - w.west) / w.cell - 0.5, (w.north - y) / w.cell - 0.5];
}

/** Centre d'une case, en mètres. */
export function cellCenter(w: World, c: number, r: number): [number, number] {
  return [w.west + (c + 0.5) * w.cell, w.north - (r + 0.5) * w.cell];
}

/** Altitude interpolée (les bords de la grille prolongent la dernière valeur). */
export function heightAt(w: World, x: number, y: number): number {
  return bilinear(w.h, w.cols, w.rows, ...toCell(w, x, y));
}

export function bilinear(a: Float32Array, cols: number, rows: number, c: number, r: number): number {
  const cc = Math.max(0, Math.min(cols - 1.0001, c));
  const rr = Math.max(0, Math.min(rows - 1.0001, r));
  const c0 = Math.floor(cc);
  const r0 = Math.floor(rr);
  const fx = cc - c0;
  const fy = rr - r0;
  const i = r0 * cols + c0;
  const top = a[i] + (a[i + 1] - a[i]) * fx;
  const bottom = a[i + cols] + (a[i + cols + 1] - a[i + cols]) * fx;
  return top + (bottom - top) * fy;
}

/** Case la plus proche d'un point (−1 en dehors). */
export function cellIndex(w: World, x: number, y: number): number {
  const c = Math.floor((x - w.west) / w.cell);
  const r = Math.floor((w.north - y) / w.cell);
  if (c < 0 || r < 0 || c >= w.cols || r >= w.rows) return -1;
  return r * w.cols + c;
}

/** La piste sous un point (undefined hors piste). */
export function pisteAt(w: World, x: number, y: number): { name: string; kind: string } | undefined {
  const i = cellIndex(w, x, y);
  return i < 0 || !w.piste[i] ? undefined : w.pistes[w.piste[i] - 1];
}

/** Le terrain vu par la glisse. Une marge de quelques cases au bord n'est pas jouable. */
export function groundOf(w: World): Ground {
  const [W, S, E, N] = worldBbox(w);
  const m = w.cell * 3;
  const base = (x: number, y: number) => heightAt(w, x, y);
  const park = new ParkGround(w.parks, base);
  return {
    height: w.parks.length ? (x, y, z) => park.height(x, y, z) : base,
    ...(w.parks.length
      ? {
          probe: (x: number, y: number) => park.probe(x, y),
          lip: (x: number, y: number) => park.lip(x, y),
          slow: (x: number, y: number) => park.slow(x, y),
          rail: (x: number, y: number, z: number) => park.rail(x, y, z),
        }
      : {}),
    surface: (x, y): Surface => {
      const i = cellIndex(w, x, y);
      const s = i < 0 ? SNOW : w.surf[i];
      return s === PISTE ? 'piste' : s === FOREST ? 'forest' : 'snow';
    },
    inside: (x, y) => x > W + m && x < E - m && y > S + m && y < N - m,
  };
}

/**
 * Remplit les cases dont le centre est dans un polygone (contour puis trous, en mètres locaux).
 * `paint(i)` est appelé pour chaque case couverte.
 */
export function fillPolygon(w: World, rings: [number, number][][], paint: (i: number) => void): void {
  const pts = rings.map((ring) => ring.map(([x, y]) => toCell(w, x, y)));
  let rMin = Infinity;
  let rMax = -Infinity;
  for (const ring of pts)
    for (const [, r] of ring) {
      rMin = Math.min(rMin, r);
      rMax = Math.max(rMax, r);
    }
  const r0 = Math.max(0, Math.ceil(rMin));
  const r1 = Math.min(w.rows - 1, Math.floor(rMax));
  const xs: number[] = [];
  for (let r = r0; r <= r1; r++) {
    xs.length = 0;
    for (const ring of pts) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ca, ra] = ring[i];
        const [cb, rb] = ring[j];
        if (ra > r !== rb > r) xs.push(ca + ((r - ra) / (rb - ra)) * (cb - ca));
      }
    }
    xs.sort((a, b) => a - b);
    // Règle pair-impair : les trous (et les zones qui se recouvrent mal) restent vides.
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil(xs[k]));
      const c1 = Math.min(w.cols - 1, Math.floor(xs[k + 1]));
      for (let c = c0; c <= c1; c++) paint(r * w.cols + c);
    }
  }
}

/** Peint une bande de `half` mètres de chaque côté d'une ligne (mètres locaux). */
export function strokeLine(w: World, line: [number, number][], half: number, paint: (i: number) => void): void {
  const rad = half / w.cell;
  const reach = Math.ceil(rad);
  for (let s = 0; s + 1 < line.length; s++) {
    const [ca, ra] = toCell(w, ...line[s]);
    const [cb, rb] = toCell(w, ...line[s + 1]);
    const len = Math.hypot(cb - ca, rb - ra);
    const steps = Math.max(1, Math.ceil(len / 0.7));
    for (let t = 0; t <= steps; t++) {
      const c = ca + ((cb - ca) * t) / steps;
      const r = ra + ((rb - ra) * t) / steps;
      const cr = Math.round(c);
      const rr = Math.round(r);
      for (let dr = -reach; dr <= reach; dr++)
        for (let dc = -reach; dc <= reach; dc++) {
          const C = cr + dc;
          const R = rr + dr;
          if (C < 0 || R < 0 || C >= w.cols || R >= w.rows) continue;
          if ((C - c) ** 2 + (R - r) ** 2 > rad * rad) continue;
          paint(R * w.cols + C);
        }
    }
  }
}

/** Demi-largeur (m) d'une piste connue seulement par son tracé. */
export const LINE_PISTE_HALF = 14;
/** Au-dessus de cette hauteur d'arbres (m), c'est de la forêt. */
export const TREE_MIN = 3;
/** Plus haut que ça (m, réels), aucun arbre : ce que la mesure prend pour des arbres, ce sont des blocs de rocher. */
export const TREE_LINE = 2100;

/**
 * Remplit le sol de la grille d'après le plan : pistes (zones d'abord, puis bandes autour des
 * tracés là où il n'y a pas de zone), forêts du plan et arbres mesurés, remontées.
 */
/** Pistes qui ne sont pas damées (itinéraires hors-piste, randonnée). */
export const UNGROOMED = new Set(['horspiste', 'rando']);

/**
 * Le plan a-t-il les vraies bordures des pistes ? Une ou deux zones isolées (un espace débutant)
 * ne suffisent pas : les autres pistes ne sont connues que par leur tracé, il faut les garder.
 */
export function hasPisteZones(src: Pick<GameSource, 'pistes'>): boolean {
  const real = src.pistes.filter((p) => !p.kind.startsWith('fun:') && !UNGROOMED.has(p.kind));
  const zones = real.filter((p) => p.areas.length).length;
  return zones > 0 && zones * 3 >= real.length - zones;
}

/** Sorte de « piste » : la neige damée au pied et en haut des remontées. */
export const YARD_KIND = 'gare';
/** Rayon damé autour d'une gare, demi-largeur de l'accès à la piste, et distance de cette piste au plus (m). */
const YARD_RADIUS = 36;
const YARD_WAY = 11;
const YARD_REACH = 110;

/** Une piste sur le plan (m) : ses zones, ou ses tracés seuls ; et ses morceaux, chacun avec son bord puis ses trous. */
interface PlanRings {
  frame: Frame;
  polys: Ring[][];
  lines: Ring[];
  parts?: Ring[][];
}
const plans = new WeakMap<GamePiste, PlanRings>();
function planRings(w: Pick<World, 'frame'>, p: GamePiste): PlanRings {
  let plan = plans.get(p);
  if (plan?.frame !== w.frame) {
    const local = (ring: Position[]) => ring.map((q) => w.frame.toLocal(q[0], q[1]));
    plan = { frame: w.frame, polys: p.areas.map((poly) => poly.filter((ring) => ring.length > 2).map(local)), lines: p.areas.length ? [] : p.lines.filter((l) => l.length > 1).map(local) };
    plans.set(p, plan);
  }
  return plan;
}
const planParts = (plan: PlanRings): Ring[][] => (plan.parts ??= plan.lines.length ? pieces(reshape({ ...plan, half: LINE_PISTE_HALF }, () => 0, 0)) : plan.polys.filter((r) => r.length));

/** Un morceau de piste : ses contours du plan, ce qu'ils deviennent, et son tracé s'il a changé. */
export interface PistePart {
  plan: Ring[];
  now: Ring[][];
  course?: CourseEdit;
}

/** Changer un tracé est long : le résultat est gardé tant que la retouche et la piste sont les mêmes. */
const bent = new WeakMap<CourseEdit, { plan: Ring[]; now: Ring[][] }>();

/** Les morceaux d'une piste dont le tracé a changé ; rien si elle suit le plan. */
export function pisteParts(w: Pick<World, 'frame'>, p: GamePiste, edits: MapEdits, always = false): PistePart[] | undefined {
  const list = edits.courses.filter((e) => e.name === p.name && e.kind === p.kind);
  if (!list.length && !always) return undefined;
  const parts: PistePart[] = planParts(planRings(w, p)).map((plan) => ({ plan, now: [plan] }));
  for (const e of list) {
    const c = courseOf(w.frame, e);
    // Le morceau qui porte cet axe.
    const on = parts.map(({ plan }) => c.was.filter(([x, y]) => inRing(plan[0], x, y)).length);
    const n = on.indexOf(Math.max(...on));
    if (!(on[n] > c.was.length / 2) || parts[n].course) continue;
    const { plan } = parts[n];
    let made = bent.get(e);
    if (made?.plan !== plan) bent.set(e, (made = { plan, now: bendPiece(plan, c) }));
    parts[n] = { plan, now: made.now, course: e };
  }
  return always || parts.some((o) => o.course) ? parts : undefined;
}

/** Les contours d'une piste (en mètres), avec les retouches de tracé et de largeur de la carte du jeu. */
export function pisteRings(w: Pick<World, 'frame'>, p: GamePiste, edits: MapEdits): { polys: Ring[][]; lines: Ring[]; reshaped: boolean } {
  const parts = pisteParts(w, p, edits);
  const { polys, lines } = parts ? { polys: parts.flatMap((o) => o.now), lines: [] } : planRings(w, p);
  const list = touching(edits.widths, p, (at) => {
    const [x, y] = w.frame.toLocal(at[0], at[1]);
    return polys.some(([outer]) => outer && inRing(outer, x, y)) || lines.some((l) => l.some((q, i) => i > 0 && distanceTo(l[i - 1], q, x, y) < LINE_PISTE_HALF));
  });
  const { delta, most } = widening(w.frame, list);
  if (!most) return { polys, lines, reshaped: !!parts };
  return { polys: [reshape({ polys, lines, half: LINE_PISTE_HALF }, delta, most)], lines: [], reshaped: true };
}

/** Le contour dessiné d'une piste : ses zones, ou la bande autour de son tracé. */
export function pisteOutline(w: Pick<World, 'frame'>, p: GamePiste, edits: MapEdits): Ring[] {
  const { polys, lines } = pisteRings(w, p, edits);
  return lines.length ? reshape({ polys, lines, half: LINE_PISTE_HALF }, () => 0, 0) : polys.flat();
}

/** Distance d'un point à un segment (m). */
function distanceTo([ax, ay]: [number, number], [bx, by]: [number, number], x: number, y: number): number {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}

/** Un nom pour chaque chose du plan : le sien (ou sa place), et un numéro si deux le partagent. */
function namer(): (name: string | undefined, coord: Position) => string {
  const seen = new Map<string, number>();
  return (name, coord) => {
    const id = name?.trim() || coord.map((v) => v.toFixed(5)).join(',');
    const twin = (seen.get(id) ?? 0) + 1;
    seen.set(id, twin);
    return twin > 1 ? `${id}#${twin}` : id;
  };
}

/** `edits` : les retouches de la carte du jeu, posées par-dessus le plan. */
export function paintWorld(w: World, src: GameSource, edits: MapEdits = NO_EDITS): void {
  const { frame } = w;
  const local = (ring: Position[]) => ring.map((p) => frame.toLocal(p[0], p[1]));
  w.surf.fill(SNOW);
  w.piste.fill(0);
  w.pistes = src.pistes.map((p) => ({ name: p.name, kind: p.kind }));
  w.borders = [];
  w.parks = [];
  w.banks = banksOf(w, src.pistes, edits);
  w.redrawn = new Map();
  w.shots = w.likely = undefined;
  // Forêt : arbres mesurés par l'IGN, puis forêts dessinées sur le plan.
  if (w.canopy) for (let i = 0; i < w.canopy.length; i++) if (w.canopy[i] > TREE_MIN && trueAltitude(w, w.h[i]) < TREE_LINE) w.surf[i] = FOREST;
  for (const poly of src.forests) fillPolygon(w, poly.map(local), (i) => (w.surf[i] = FOREST));
  // Les zones de pistes (vraies bordures), puis les tracés seuls.
  src.pistes.forEach((p, n) => {
    // Un itinéraire hors-piste n'est pas damé.
    if (UNGROOMED.has(p.kind) || !p.areas.length) return;
    const { polys, reshaped } = pisteRings(w, p, edits);
    if (reshaped) w.redrawn.set(p, polys.flat());
    for (const poly of polys) for (const ring of poly) w.borders.push({ piste: n + 1, ring });
    for (const poly of polys)
      fillPolygon(w, poly, (i) => {
        w.surf[i] = PISTE;
        w.piste[i] = n + 1;
      });
  });
  // Une piste qui a ses bordures n'est que ses bordures. Les tracés seuls ne comptent que si le
  // plan n'a pas ces bordures (sinon ce sont des doublons des zones, qui brouilleraient tout).
  const zoned = new Uint8Array(w.piste.length);
  for (let i = 0; i < zoned.length; i++) zoned[i] = w.piste[i] ? 1 : 0;
  const anyZone = hasPisteZones(src);
  src.pistes.forEach((p, n) => {
    if (p.areas.length || anyZone || UNGROOMED.has(p.kind)) return;
    const { polys, lines, reshaped } = pisteRings(w, p, edits);
    if (reshaped) w.redrawn.set(p, polys.flat());
    const paint = (i: number) => {
      if (zoned[i]) return;
      w.surf[i] = PISTE;
      if (!w.piste[i]) w.piste[i] = n + 1;
    };
    for (const line of lines) for (const side of [-1, 1]) w.borders.push({ piste: n + 1, ring: offsetLine(line, LINE_PISTE_HALF * side), open: true });
    for (const line of lines) strokeLine(w, line, LINE_PISTE_HALF, paint);
    for (const poly of polys) {
      for (const ring of poly) w.borders.push({ piste: n + 1, ring });
      fillPolygon(w, poly, paint);
    }
  });
  joinPistes(w);
  w.lifts = src.lifts
    .filter((l) => l.line.length >= 2)
    .map((l) => ({ name: l.name, kind: l.kind, pts: local(l.line), ...(l.seats ? { seats: l.seats } : {}) }));
  const [W, S, E, N] = worldBbox(w);
  const inside = ([x, y]: [number, number]) => x >= W && x <= E && y >= S && y <= N;
  const gunKey = namer();
  const guns = (src.cannons ?? []).flatMap((c): Cannon[] => {
    const key = gunKey(c.name, c.coord);
    const [x, y] = frame.toLocal(c.coord[0], c.coord[1]);
    if (!inside([x, y])) return [];
    // Sur le domaine, le numéro du canon dit si c'est une perche ou un ventilateur.
    const num = cannonNumber(c.name);
    const kind = num !== undefined ? (FAN_GUNS.has(num) ? 'snow_cannon' : 'snow_lance') : c.kind === 'snow_lance' ? 'snow_lance' : 'snow_cannon';
    // La hauteur notée ne vaut que pour le type noté.
    const height = c.kind === kind && c.height && c.height > 0 ? c.height : CANNON_HEIGHT[kind];
    return [{ x, y, kind, height, key, plan: c.coord, ...(num !== undefined ? { num } : {}) }];
  });
  w.cannons = editSpots(frame, guns, edits.guns, ({ id, kind = 'snow_lance', name }, x, y) => {
    const num = cannonNumber(name);
    return { x, y, kind, height: CANNON_HEIGHT[kind], key: id, ...(num !== undefined ? { num } : {}) };
  }).filter((c) => inside([c.x, c.y]));
  const anchorKey = namer();
  const anchors = (src.anchors ?? []).flatMap((a): PlanAnchor[] => {
    const key = anchorKey(a.name, a.coord);
    const p = frame.toLocal(a.coord[0], a.coord[1]);
    return inside(p) ? [{ x: p[0], y: p[1], num: a.name.trim(), key, plan: a.coord, ...(a.note ? { note: a.note } : {}) }] : [];
  });
  // Les ancrages que le jeu avait devinés s'effacent devant les vrais.
  const spots = anchors.length ? edits.anchors.filter((a) => !a.guess) : edits.anchors;
  w.guessAnchors = !anchors.length && !spots.length;
  w.anchors = editSpots(frame, anchors, spots, ({ id, name = '' }, x, y) => ({ x, y, num: name.trim(), key: id })).filter((a) => inside([a.x, a.y]));
  w.guessBlasters = !edits.blasters.length;
  w.blasters = editSpots<Blaster>(frame, [], edits.blasters, ({ id, name = '' }, x, y) => ({ x, y, key: id, name: name.trim() })).filter((b) => inside([b.x, b.y]));
  w.fences = (src.fences ?? []).flatMap((f) => {
    const pts = local(f.line);
    return pts.length > 1 && pts.some(inside) ? [{ kind: f.kind, pts }] : [];
  });
  // Les toits de gare du plan font double emploi avec les gares du jeu (dessinées avec la remontée).
  const ends = w.lifts.flatMap((l) => [l.pts[0], l.pts[l.pts.length - 1]]);
  const isStation = (b: { kind?: string; name?: string }, ring: [number, number][]) =>
    (b.kind === 'roof' || /^g ?[12]\b|^gare\b|t[ée]l[ée]cabine/i.test(b.name ?? '')) &&
    ends.some(([ex, ey]) => ring.some(([x, y]) => Math.hypot(x - ex, y - ey) < 30));
  w.buildings = (src.buildings ?? []).flatMap((b) => {
    if (b.ring.length < 3) return [];
    const ring = local(b.ring);
    if (isStation(b, ring)) return [];
    if (!ring.some(([x, y]) => x >= W && x <= E && y >= S && y <= N)) return [];
    // Pas de sapins dans un bâtiment.
    fillPolygon(w, [ring], (i) => {
      if (w.surf[i] === FOREST) w.surf[i] = SNOW;
    });
    const height = b.height && b.height > 0 ? Math.min(60, b.height) : GRAND_HOTEL.test(b.name ?? '') ? 22 : usualHeight(ring);
    return [{ ring, height, ...(b.kind ? { kind: b.kind } : {}), ...(b.name ? { name: b.name } : {}) }];
  });
  clearStations(w);
  w.flats = flatsOf(w, edits);
  // Un canon noté dans un bâtiment est planté juste devant.
  for (const c of w.cannons) {
    const house = buildingAt(w, c.x, c.y);
    if (house) [c.x, c.y] = outsideRing(house.ring, c.x, c.y, 1.5);
  }
  groomYards(w);
  groomFlats(w, edits);
  w.peaks = (src.peaks ?? []).flatMap(({ coord, name, ele }) => {
    const [x, y] = w.frame.toLocal(coord[0], coord[1]);
    return cellIndex(w, x, y) < 0 ? [] : [{ x, y, name, ...(ele ? { ele } : {}) }];
  });
  w.signs = (src.signs ?? []).flatMap((s) => {
    const p = frame.toLocal(s.coord[0], s.coord[1]);
    if (!inside(p) || !nearPiste(w, p[0], p[1])) return [];
    // Un service situé dans un bâtiment : le panneau est planté devant.
    const house = buildingAt(w, p[0], p[1]);
    const [x, y] = house ? outsideRing(house.ring, p[0], p[1], 2.5) : p;
    return [{ x, y, label: s.label, color: s.color, ...(s.kind ? { kind: s.kind } : {}) }];
  });
}

/** Place prise par une gare : demi-largeur, puis avant (vers la ligne) et arrière (m). */
export const STATION_ROOM = { half: 5, front: 24, back: 9 };
const STATION_SHIFT = 60;

/** Un rectangle posé en (x, y), tourné vers `(ux, uy)`, touche-t-il un bâtiment ? */
export function roomTaken(w: World, x: number, y: number, ux: number, uy: number, x0: number, x1: number, z0: number, z1: number): boolean {
  const near = w.buildings.filter((b) => b.ring.some(([a, c]) => Math.hypot(a - x, c - y) < 90));
  for (const b of near) {
    for (const [a, c] of b.ring) {
      const along = (a - x) * ux + (c - y) * uy;
      const across = (a - x) * uy - (c - y) * ux;
      if (along > z0 && along < z1 && across > x0 && across < x1) return true;
    }
    for (let l = z0; l <= z1; l += 2) for (let s = x0; s <= x1; s += 1.5) if (inRing(b.ring, x + ux * l + uy * s, y + uy * l - ux * s)) return true;
  }
  return false;
}

/**
 * Sur le plan, le bout d'une remontée tombe souvent sur un bâtiment : la gare serait dessinée
 * dedans et les sièges traverseraient les murs. On recule alors la gare le long de sa ligne,
 * juste devant le bâtiment.
 */
function clearStations(w: World): void {
  const { half, front, back } = STATION_ROOM;
  for (const l of w.lifts) {
    if (/carpet|rope/.test(l.kind)) continue;
    for (const end of [0, 1]) {
      const pts = end ? [...l.pts].reverse() : l.pts;
      if (cellIndex(w, pts[0][0], pts[0][1]) < 0) continue;
      const length = pts.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
      let walked = 0;
      search: for (let i = 0; i + 1 < pts.length; i++) {
        const [a, b] = [pts[i], pts[i + 1]];
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!d) continue;
        const [ux, uy] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
        for (let t = 0; t < d; t += 2) {
          if (walked + t > Math.min(STATION_SHIFT, length / 3)) break search;
          const [x, y] = [a[0] + ux * t, a[1] + uy * t];
          if (roomTaken(w, x, y, ux, uy, -half, half, -back, front)) continue;
          if (walked + t > 0) {
            const rest: [number, number][] = [[x, y], ...pts.slice(i + 1)];
            l.pts = end ? rest.reverse() : rest;
          }
          break search;
        }
        walked += d;
      }
    }
  }
}

/** Autour d'une gare : rayon plat, puis longueur du talus qui rejoint la pente (m). */
const YARD = { flat: 13, edge: 25 };

/** Les plats du domaine : ceux de la carte du jeu, puis un au bout de chaque remontée (réglé par le joueur ou non). */
function flatsOf(w: World, edits: MapEdits): Flat[] {
  const added = edits.flats.filter((f) => !f.lift).map((f) => flatOf(w.frame, f));
  const seen = new Map<string, number>();
  const ends = w.lifts.flatMap((l) =>
    ([0, 1] as const).flatMap((end): Flat[] => {
      const [x, y] = end ? l.pts[l.pts.length - 1] : l.pts[0];
      const id = liftKey(l, end);
      const twin = (seen.get(id) ?? 0) + 1;
      seen.set(id, twin);
      const lift = twin > 1 ? `${id}#${twin}` : id;
      if (cellIndex(w, x, y) < 0) return [];
      const own = edits.flats.find((f) => f.lift === lift);
      // La gare reste au milieu de son plat.
      if (own) return [{ ...flatOf(w.frame, own), x, y }];
      return [{ x, y, long: YARD.flat * 2, wide: YARD.flat * 2, dir: 0, slope: 0, rise: 0, edge: YARD.edge, lift }];
    }),
  );
  return [...added, ...ends].filter((f) => cellIndex(w, f.x, f.y) >= 0);
}

/** L'axe d'un morceau de piste ; gardé tant que ses contours sont les mêmes. */
const axes = new WeakMap<Ring[], Ring>();
export function axisAt(rings: Ring[]): Ring {
  let axis = axes.get(rings);
  if (!axis) axes.set(rings, (axis = axisOf(rings)));
  return axis;
}

/** Une ligne au milieu de la neige, qu'on suit en descendant : l'axe d'un morceau de piste, ou une de ses branches. */
export interface TiltLine {
  line: Ring;
  /** Le morceau de piste (voir `pisteParts`). */
  part: number;
  /** Le bout (0 ou 1) par où une branche rejoint la piste. */
  join?: 0 | 1;
}

/** Les branches d'un morceau de piste sont longues à trouver : on les garde tant que son tracé est le même. */
const limbs = new WeakMap<object, Ring[]>();

/**
 * Les lignes d'une piste, d'un bord à l'autre de la neige : à elles toutes, elles la couvrent en entier.
 * Son dévers se règle le long de ces lignes.
 */
export function tiltLines(w: World, p: GamePiste, edits: MapEdits, rings = pisteOutline(w, p, edits)): TiltLine[] {
  const down = (line: Ring) => heightAt(w, ...line[0]) >= heightAt(w, ...line[line.length - 1]);
  return pisteParts(w, p, edits, true)!.flatMap((o, part): TiltLine[] => {
    const axis = o.course ? courseLine(courseOf(w.frame, o.course)) : axisAt(o.plan);
    if (axis.length < 2) return [];
    const key = o.course ?? o.plan;
    let more = limbs.get(key);
    if (!more) limbs.set(key, (more = o.now.flatMap((r) => branchesOf(r, axis))));
    const main = toEdges(rings, axis);
    return [
      { line: down(main) ? main : [...main].reverse(), part },
      ...more.map((limb): TiltLine => {
        const line = toEdges(rings, limb, 1);
        return down(line) ? { line, part, join: 1 } : { line: [...line].reverse(), part, join: 0 };
      }),
    ];
  });
}

/** La ligne la plus proche d'un endroit, où il tombe dessus (m depuis son départ), et le côté droit à cet endroit. */
export function nearestLine(lines: TiltLine[], x: number, y: number): { n: number; s: number; d: number; right: number } | undefined {
  let best: { n: number; s: number; d: number } | undefined;
  lines.forEach(({ line }, n) => {
    const { s, d } = footOn(line, x, y);
    if (!best || d < best.d - 0.01) best = { n, s, d };
  });
  return best && { ...best, right: alongLine(lines[best.n].line, best.s).dir + Math.PI / 2 };
}

/** Les dévers de la carte du jeu pour ces pistes, prêts à être posés sur le relief. */
export function banksOf(w: World, pistes: GamePiste[], edits: MapEdits): Bank[] {
  // Deux pistes peuvent passer au même endroit (une piste, et ses morceaux) : le dernier réglage l'emporte.
  const last = new Map(pistes.map((p) => [p, edits.tilts.reduce((a, e, k) => (e.name === p.name && e.kind === p.kind ? k : a), -1)]));
  const tilted = pistes.filter((p) => last.get(p)! >= 0).sort((a, b) => last.get(a)! - last.get(b)!);
  return tilted.flatMap((p) => {
    const rings = pisteOutline(w, p, edits);
    const list = touching(edits.tilts, p, () => true)
      .map((e) => ({ e, at: w.frame.toLocal(e.at[0], e.at[1]) }))
      .filter(({ at }) => !!crossAt(rings, ...at));
    if (!list.length) return [];
    const lines = tiltLines(w, p, edits, rings);
    const seen = list.map(({ e, at }) => ({ e, at, on: nearestLine(lines, ...at), dir: (e.dir * Math.PI) / 180, slope: e.tilt / 100 }));
    const whole = seen.filter(({ e }) => e.reach === undefined);
    return [
      // D'abord toute la piste, d'un bout à l'autre et dans ses branches ; puis les endroits réglés à part.
      ...lines.flatMap(({ line, part, join }): Bank[] => {
        // Une vieille retouche ne valait que pour son morceau de piste.
        const b = whole.find(({ on }) => on && lines[on.n].part === part) ?? whole[whole.length - 1];
        if (!b) return [];
        const way = b.on && Math.cos(b.dir - b.on.right) < 0 ? -1 : 1;
        const { x, y, dir } = alongLine(line, lengthOf(line) / 2);
        return [{ rings, line, full: true, x, y, dir: dir + Math.PI / 2, slope: b.slope * way, ...(join === undefined ? {} : { join }) }];
      }),
      ...seen.flatMap(({ e, at: [x, y], on, dir, slope }): Bank[] => (e.reach === undefined ? [] : [{ rings, line: on ? lines[on.n].line : [], full: true, x, y, dir, slope, reach: e.reach }])),
    ];
  });
}

/** Les plats de la carte du jeu où la neige est damée : on y roule et on y glisse comme sur une piste. */
function groomFlats(w: World, edits: MapEdits): void {
  for (const e of edits.flats) {
    const f = e.groomed && w.flats.find((o) => (e.lift ? o.lift === e.lift : !o.lift && samePlace(o, flatOf(w.frame, e))));
    if (!f) continue;
    let id = w.pistes.findIndex((p) => p.kind === YARD_KIND) + 1;
    if (!id) id = w.pistes.push({ name: '', kind: YARD_KIND });
    const ring = ovalRing(f, 2);
    fillPolygon(w, [ring], (i) => {
      if (w.piste[i]) return;
      w.surf[i] = PISTE;
      w.piste[i] = id;
    });
    w.borders.push({ piste: id, ring });
  }
}
const samePlace = (a: Flat, b: Flat) => a.x === b.x && a.y === b.y;

/** La neige est damée autour des gares, et jusqu'à la piste voisine : on n'y arrive jamais dans la poudreuse. */
function groomYards(w: World): void {
  const ends = w.lifts.flatMap((l) => [l.pts[0], l.pts[l.pts.length - 1]]).filter(([x, y]) => cellIndex(w, x, y) >= 0);
  if (!ends.length) return;
  w.pistes.push({ name: '', kind: YARD_KIND });
  const id = w.pistes.length;
  const from = w.piste.slice();
  const paint = (i: number) => {
    if (w.piste[i]) return;
    w.surf[i] = PISTE;
    w.piste[i] = id;
  };
  for (const [x, y] of ends) {
    const ring = Array.from({ length: 24 }, (_, k): [number, number] => [x + Math.cos((k * Math.PI) / 12) * YARD_RADIUS, y + Math.sin((k * Math.PI) / 12) * YARD_RADIUS]);
    fillPolygon(w, [ring], paint);
    w.borders.push({ piste: id, ring });
    // L'accès à la piste la plus proche.
    let best: [number, number] | undefined;
    let bestD = YARD_REACH;
    for (let a = 0; a < 48; a++)
      for (let d = 0; d < bestD; d += w.cell) {
        const p: [number, number] = [x + Math.cos((a * Math.PI) / 24) * d, y + Math.sin((a * Math.PI) / 24) * d];
        const i = cellIndex(w, p[0], p[1]);
        if (i < 0 || buildingAt(w, p[0], p[1])) break;
        if (!from[i]) continue;
        best = p;
        bestD = d;
        break;
      }
    if (!best || bestD < YARD_RADIUS) continue;
    const way: [number, number][] = [[x, y], best];
    strokeLine(w, way, YARD_WAY, paint);
    for (const side of [-1, 1]) w.borders.push({ piste: id, ring: offsetLine(way, YARD_WAY * side), open: true });
  }
}

/** Largeur (m) des langues de neige entre deux pistes que le dameur passe aussi. */
const JOIN = 9;

/**
 * Les quelques mètres de neige oubliés entre deux zones de pistes voisines sont damés eux aussi :
 * sur le terrain, la dameuse ne laisse pas de bande de poudreuse au milieu.
 */
function joinPistes(w: World): void {
  const { cols, rows } = w;
  const from = w.piste.slice();
  const reach = Math.max(1, Math.round(JOIN / w.cell));
  const dirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  for (let r = reach; r < rows - reach; r++)
    for (let c = reach; c < cols - reach; c++) {
      const i = r * cols + c;
      if (from[i] || w.surf[i] !== SNOW) continue;
      for (const [dc, dr] of dirs) {
        let a = 0;
        let b = 0;
        let gap = 0;
        for (let k = 1; k <= reach && !a; k++) if ((a = from[(r + dr * k) * cols + c + dc * k])) gap += k;
        for (let k = 1; k <= reach && a && !b; k++) if ((b = from[(r - dr * k) * cols + c - dc * k])) gap += k;
        if (!a || !b || gap > reach + 1) continue;
        w.surf[i] = PISTE;
        w.piste[i] = a;
        break;
      }
    }
}

/** Distance (m) au bord des pistes gardée dans la carte des bords, au plus. */
export const EDGE_MAX = 60;

/**
 * Pour chaque case, la distance au bord de la piste (m) : positive sur la piste, négative dehors.
 * Entre deux cases, elle s'interpole en ligne droite : le bord dessiné suit exactement la vraie
 * bordure du plan, et les passages du dameur la longent.
 */
export function pisteEdges(w: World): Float32Array {
  const { cols, rows, cell } = w;
  const n = cols * rows;
  const seg: number[] = [];
  const near = new Int32Array(n).fill(-1);
  const best = new Float32Array(n).fill(Infinity);
  const dist = (s: number, i: number) => {
    const [px, py] = [(i % cols) + 0.5, Math.floor(i / cols) + 0.5];
    const [ax, ay, bx, by] = [seg[s], seg[s + 1], seg[s + 2], seg[s + 3]];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px - ax - dx * t, py - ay - dy * t);
  };
  const tryAt = (s: number, i: number) => {
    const d = dist(s, i);
    if (d >= best[i]) return;
    best[i] = d;
    near[i] = s;
  };
  // Les bords eux-mêmes, en cases, puis de proche en proche (deux balayages).
  for (const b of borderPieces(w))
    for (let k = 1; k < b.pts.length; k++) {
      const s = seg.length;
      const [ax, ay] = b.pts[k - 1];
      const [bx, by] = b.pts[k];
      seg.push((ax - w.west) / cell, (w.north - ay) / cell, (bx - w.west) / cell, (w.north - by) / cell);
      const c0 = Math.max(0, Math.floor(Math.min(seg[s], seg[s + 2])) - 1);
      const c1 = Math.min(cols - 1, Math.floor(Math.max(seg[s], seg[s + 2])) + 1);
      const r0 = Math.max(0, Math.floor(Math.min(seg[s + 1], seg[s + 3])) - 1);
      const r1 = Math.min(rows - 1, Math.floor(Math.max(seg[s + 1], seg[s + 3])) + 1);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) tryAt(s, r * cols + c);
    }
  const look = (i: number, c: number, r: number) => {
    if (c < 0 || r < 0 || c >= cols || r >= rows) return;
    const s = near[r * cols + c];
    if (s >= 0 && s !== near[i]) tryAt(s, i);
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      look(i, c - 1, r);
      look(i, c - 1, r - 1);
      look(i, c, r - 1);
      look(i, c + 1, r - 1);
    }
    for (let c = cols - 1; c >= 0; c--) look(r * cols + c, c + 1, r);
  }
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const i = r * cols + c;
      look(i, c + 1, r);
      look(i, c + 1, r + 1);
      look(i, c, r + 1);
      look(i, c - 1, r + 1);
    }
    for (let c = 0; c < cols; c++) look(r * cols + c, c - 1, r);
  }
  for (let i = 0; i < n; i++) best[i] = Math.min(EDGE_MAX, best[i] * cell) * (w.piste[i] ? 1 : -1);
  return best;
}

/** Y a-t-il une piste à moins de `reach` mètres ? */
function nearPiste(w: World, x: number, y: number, reach = 120): boolean {
  for (let dy = -reach; dy <= reach; dy += 12)
    for (let dx = -reach; dx <= reach; dx += 12) {
      const i = cellIndex(w, x + dx, y + dy);
      if (i >= 0 && w.piste[i]) return true;
    }
  return false;
}

/** Largeurs (m) : jusqu'à la première, un chemin est mis à plat en travers ; à la seconde, la piste garde son dévers. */
const PATH_WIDTH = [16, 40];
const smooth01 = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/**
 * Un chemin (traversée, piste étroite) est une plate-forme taillée dans le versant : plate d'un
 * bord à l'autre, elle ne penche que dans le sens de la marche. La grille du jeu, plus large que
 * les détails du LiDAR, mélange cette plate-forme avec le talus et la fait paraître en dévers.
 * On remet donc chaque tranche en travers d'un chemin à l'altitude de son milieu. Une piste
 * large garde son vrai dévers.
 */
export function levelPaths(w: World): void {
  const { cols, rows, cell, h, piste } = w;
  const from = h.slice();
  /** Part de mise à plat de chaque case (0 à 1). */
  const level = new Float32Array(h.length);
  const reach = Math.max(2, Math.round(27 / cell));
  const far = Math.ceil(PATH_WIDTH[1] / cell) + 1;
  const yard = w.pistes.findIndex((p) => p.kind === YARD_KIND) + 1;
  for (let r = reach; r < rows - reach; r++)
    for (let c = reach; c < cols - reach; c++) {
      const i = r * cols + c;
      const id = piste[i];
      if (!id || id === yard) continue;
      // Le sens du chemin : là où sa neige s'étire le plus, autour de ce point.
      let [n, sx, sy, sxx, syy, sxy] = [0, 0, 0, 0, 0, 0];
      for (let dr = -reach; dr <= reach; dr++)
        for (let dc = -reach; dc <= reach; dc++) {
          if (dr * dr + dc * dc > reach * reach || piste[i + dr * cols + dc] !== id) continue;
          n++;
          sx += dc;
          sy += dr;
          sxx += dc * dc;
          syy += dr * dr;
          sxy += dc * dr;
        }
      const a = 0.5 * Math.atan2(2 * (sxy / n - (sx * sy) / (n * n)), sxx / n - (sx / n) ** 2 - (syy / n - (sy / n) ** 2));
      const [ux, uy] = [-Math.sin(a), Math.cos(a)];
      // La tranche en travers, jusqu'aux deux bords.
      const ends = [0, 0];
      for (const k of [0, 1]) {
        const s = k ? 1 : -1;
        for (let d = 0.5; d < far; d += 0.5) {
          const C = Math.round(c + ux * d * s);
          const R = Math.round(r + uy * d * s);
          if (C < 1 || R < 1 || C >= cols - 1 || R >= rows - 1 || !piste[R * cols + C]) break;
          ends[k] = d;
        }
      }
      const wide = (ends[0] + ends[1] + 1) * cell;
      if (wide >= PATH_WIDTH[1]) continue;
      const mid = (ends[1] - ends[0]) / 2;
      const half = wide / cell / 2;
      let sum = 0;
      let weight = 0;
      for (let d = -ends[0]; d <= ends[1]; d += 0.5) {
        const k = 1.05 - Math.min(1, Math.abs(d - mid) / half);
        sum += k * bilinear(from, cols, rows, c + ux * d, r + uy * d);
        weight += k;
      }
      const flat = 1 - smooth01((wide - PATH_WIDTH[0]) / (PATH_WIDTH[1] - PATH_WIDTH[0]));
      // Bande plus large autour d'un tracé : au moins le milieu est plat.
      const core = (1 - smooth01((Math.abs(mid) * cell - 4) / 6)) * (1 - smooth01((wide - 30) / 10));
      level[i] = Math.max(flat, core);
      h[i] = from[i] + (sum / weight - from[i]) * level[i];
    }
  // La plate-forme va jusqu'à son bord (la case juste dehors), puis le talus la rejoint.
  for (const part of [0.9, 0.35]) {
    const z = h.slice();
    const was = level.slice();
    for (let r = 1; r < rows - 1; r++)
      for (let c = 1; c < cols - 1; c++) {
        const i = r * cols + c;
        if (piste[i] || was[i]) continue;
        let sum = 0;
        let most = 0;
        let n = 0;
        for (let dr = -1; dr <= 1; dr++)
          for (let dc = -1; dc <= 1; dc++) {
            const j = i + dr * cols + dc;
            if (!was[j]) continue;
            sum += z[j];
            most = Math.max(most, was[j]);
            n++;
          }
        if (!n) continue;
        level[i] = most;
        // Contre une falaise, le talus n'est entaillé que de quelques mètres.
        h[i] += Math.max(-5, Math.min(5, (sum / n - h[i]) * most * part));
      }
  }
}

/** Sur cette distance (m), la neige damée efface les bosses et les creux du terrain d'été. */
const SNOW_SMOOTH = 15;
/**
 * Épaisseur de neige d'une piste, en plus de la neige naturelle d'à côté (m) : au milieu, au moins
 * (sur une bosse), au plus (dans un creux). La neige de culture et les dameuses en mettent assez
 * pour combler les fossés, les chemins et les terrassements de l'été ; les vraies ruptures de
 * pente, plus grandes, restent.
 */
export const SNOW_COVER = { mean: 0.7, least: -0.2, most: 3.5 };

/**
 * La couche de neige des pistes : elle épouse la forme générale du versant, pas ses petits
 * mouvements de terrain. Un peu plus haute que la neige d'à côté, elle finit en talus doux.
 */
export function snowCover(w: World): void {
  const { cols, rows, h, piste, cell } = w;
  const cells: number[] = [];
  for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) if (piste[r * cols + c]) cells.push(r * cols + c);
  if (!cells.length) return;
  const pairs = [1, cols, cols + 1, cols - 1];
  // Chaque point va vers le milieu de ses voisins opposés, deux par deux et sur la piste seulement :
  // une pente régulière ne bouge pas, même au bord, et le talus d'à côté ne penche pas la piste.
  const relax = (z: Float32Array, passes: number) => {
    for (let n = 0; n < passes; n++) {
      const from = z.slice();
      for (const i of cells) {
        let sum = 0;
        let k = 0;
        for (const d of pairs) {
          if (!piste[i - d] || !piste[i + d]) continue;
          sum += (from[i - d] + from[i + d]) / 2;
          k++;
        }
        if (k) z[i] = from[i] + (sum / k - from[i]) * 0.6;
      }
    }
    return z;
  };
  // Chaque passage élargit le lissage : 0,45 case² de plus.
  const even = relax(h.slice(), Math.min(60, Math.max(3, Math.round((SNOW_SMOOTH / cell) ** 2 / 0.45))));
  const { mean, least, most } = SNOW_COVER;
  const depth = new Float32Array(h.length);
  const top = h.slice();
  for (const i of cells) top[i] = h[i] + Math.max(least, Math.min(most, even[i] - h[i] + mean));
  relax(top, 3);
  for (const i of cells) depth[i] = top[i] - h[i];
  // Le bord : la neige poussée par la lame redescend en deux cases vers la neige naturelle.
  const done = Uint8Array.from(piste, (id) => (id ? 1 : 0));
  for (const part of [0.55, 0.4]) {
    const ring: [number, number][] = [];
    for (let r = 1; r < rows - 1; r++)
      for (let c = 1; c < cols - 1; c++) {
        const i = r * cols + c;
        if (done[i]) continue;
        let sum = 0;
        let k = 0;
        for (const d of pairs)
          for (const j of [i - d, i + d])
            if (done[j]) {
              sum += depth[j];
              k++;
            }
        if (k) ring.push([i, (sum / k) * part]);
      }
    for (const [i, t] of ring) {
      depth[i] = t;
      done[i] = 1;
    }
  }
  for (let i = 0; i < h.length; i++) h[i] += depth[i];
}

/**
 * Le travail de la dameuse sur le relief : une couche de neige efface les petits mouvements du
 * terrain sur les pistes, et la neige est aplanie au pied et en haut des remontées, pour que les
 * gares soient posées à plat, et sur les plats de la carte du jeu. Les dévers réglés passent avant.
 */
export function groomRelief(w: World): void {
  levelPaths(w);
  const lean = () => w.banks.forEach((b) => bankRelief(w, (x, y) => heightAt(w, x, y), b));
  lean();
  // Les plats ajoutés d'abord : une gare posée dessus est à leur hauteur.
  const planes: Plane[] = [];
  const added = w.flats.filter((f) => !f.lift);
  const ends = w.flats.filter((f) => f.lift);
  for (const f of added) planes.push(level(w, planeOf(w, f), f.edge));
  for (const p of ends.map((f) => planeOf(w, f))) planes.push(level(w, p, p.f.edge));
  // La neige arrondit le bord de ces terrasses ; le plat lui-même le reste.
  const before = planes.map(({ f }) => heightAt(w, f.x, f.y));
  snowCover(w);
  // Elle rabote aussi les dévers : la machine les reprend.
  lean();
  const after = planes.map(({ f }, i) => heightAt(w, f.x, f.y) - before[i]);
  planes.forEach((p, i) => level(w, { ...p, z: p.z + after[i] }, Math.min(p.f.edge, 9)));
}

/** Un plat et son plan : l'altitude de son milieu, et la pente gardée vers l'est et vers le nord (m par m). */
interface Plane {
  f: Flat;
  z: number;
  gx: number;
  gy: number;
}

/** Chaque case à moins de `more` mètres de ce plat, et sa distance au bord (négative dedans). */
function eachAround(w: World, f: Flat, more: number, run: (i: number, x: number, y: number, d: number) => void): void {
  const far = Math.max(f.long, f.wide) / 2 + more;
  const [c0, r0] = toCell(w, f.x, f.y);
  const n = Math.ceil(far / w.cell);
  for (let r = Math.max(0, Math.round(r0) - n); r <= Math.min(w.rows - 1, Math.round(r0) + n); r++)
    for (let c = Math.max(0, Math.round(c0) - n); c <= Math.min(w.cols - 1, Math.round(c0) + n); c++) {
      const [x, y] = cellCenter(w, c, r);
      const d = ovalDistance(f, x, y);
      if (d < more) run(r * w.cols + c, x, y, d);
    }
}

/** Une gare garde son altitude ; un plat ajouté prend celle du milieu de son terrain : on remblaie autant qu'on creuse. */
function planeOf(w: World, f: Flat): Plane {
  let [n, sz, sxz, syz, sxx, syy, sxy] = [0, 0, 0, 0, 0, 0, 0];
  eachAround(w, f, 0, (i, x, y) => {
    const [dx, dy] = [x - f.x, y - f.y];
    n++;
    sz += w.h[i];
    sxz += dx * w.h[i];
    syz += dy * w.h[i];
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  });
  const z = (f.lift || !n ? heightAt(w, f.x, f.y) : sz / n) + f.rise;
  const det = sxx * syy - sxy * sxy;
  const [tx, ty] = det > 1 ? [(sxz * syy - syz * sxy) / det, (syz * sxx - sxz * sxy) / det] : [0, 0];
  const steep = Math.hypot(tx, ty);
  const k = f.slope && steep > 1e-4 ? f.slope / steep : 0;
  return { f, z, gx: tx * k, gy: ty * k };
}

/** Met la neige sur ce plan ; autour, un talus de `edge` mètres rejoint le terrain. */
function level(w: World, p: Plane, edge: number): Plane {
  const { f, z, gx, gy } = p;
  eachAround(w, f, edge, (i, x, y, d) => (w.h[i] += (z + gx * (x - f.x) + gy * (y - f.y) - w.h[i]) * smooth01((edge - d) / edge)));
  return p;
}

/** Accentue (ou rend réelles, avec 1) les pentes du domaine : les altitudes sont étirées vers le haut. */
export function setRelief(w: World, relief: number): void {
  if (w.relief === 1) {
    let low = Infinity;
    for (const z of w.h) if (z < low) low = z;
    w.base = Number.isFinite(low) ? low : 0;
  }
  const k = relief / w.relief;
  for (let i = 0; i < w.h.length; i++) w.h[i] = w.base + (w.h[i] - w.base) * k;
  w.relief = relief;
}

/** La vraie altitude (m) d'un point du jeu, sans l'accentuation des pentes. */
export const trueAltitude = (w: World, z: number): number => w.base + (z - w.base) / w.relief;

/** Points d'un contour (fermé, ou ouvert : une ligne) tous les `step` mètres environ. */
export function densify(ring: [number, number][], step: number, open = false): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < ring.length - (open ? 1 : 0); i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let t = 0; t < n; t++) out.push([a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n]);
  }
  if (open && ring.length) out.push(ring[ring.length - 1]);
  return out;
}

/**
 * Les morceaux de bordure à dessiner : seulement le bord du domaine skiable (d'un côté une
 * piste, de l'autre la neige ou la forêt). Là où deux pistes se touchent ou se chevauchent, la
 * bordure de l'une passerait au milieu de l'autre : elle est cachée, pour ne pas se perdre
 * dans des lignes qui se croisent.
 */
/** Distances regardées de part et d'autre d'une bordure (en multiples de la sonde, ~3 à 10 m). */
const GAP_STEPS = [1, 2, 3.4];

export function borderPieces(w: World, step = 3): { piste: number; pts: [number, number][] }[] {
  const out: { piste: number; pts: [number, number][] }[] = [];
  const probe = Math.max(3, w.cell * 0.8);
  const onPiste = (x: number, y: number) => {
    const i = cellIndex(w, x, y);
    return i >= 0 && w.piste[i] !== 0;
  };
  for (const b of w.borders) {
    const open = !!b.open;
    const pts = densify(b.ring, step, open);
    const n = pts.length;
    if (n < 2) continue;
    const show = pts.map((p, i) => {
      const prev = open ? pts[Math.max(0, i - 1)] : pts[(i - 1 + n) % n];
      const next = open ? pts[Math.min(n - 1, i + 1)] : pts[(i + 1) % n];
      const dx = next[0] - prev[0];
      const dy = next[1] - prev[1];
      const d = Math.hypot(dx, dy) || 1;
      const nx = (dy / d) * probe;
      const ny = (-dx / d) * probe;
      // Une piste juste à côté (quelques mètres de neige entre deux zones) compte comme la même :
      // on ne plante pas de jalons au milieu de ce qui se skie comme une seule piste.
      const side = (s: number) => GAP_STEPS.some((k) => onPiste(p[0] + nx * k * s, p[1] + ny * k * s));
      return !(side(1) && side(-1));
    });
    if (show.every(Boolean)) {
      out.push({ piste: b.piste, pts: open ? pts : [...pts, pts[0]] });
      continue;
    }
    // Des morceaux : on part d'un point caché, pour que les morceaux d'un contour fermé ne soient pas coupés au point 0.
    const start = open ? 0 : show.indexOf(false);
    let run: [number, number][] = [];
    const flush = () => {
      if (run.length > 1) out.push({ piste: b.piste, pts: run });
      run = [];
    };
    for (let k = 0; k < (open ? n : n + 1); k++) {
      const i = (start + k) % n;
      if (show[i]) run.push(pts[i]);
      else flush();
    }
    flush();
  }
  return out;
}

/** Une ligne décalée de `d` mètres sur sa droite (gauche si `d` est négatif). */
export function offsetLine(line: [number, number][], d: number): [number, number][] {
  const n = line.length;
  return line.map((p, i) => {
    const a = line[Math.max(0, i - 1)];
    const b = line[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    return [p[0] + (dy / len) * d, p[1] - (dx / len) * d];
  });
}

/**
 * Où poser le skieur en haut d'une remontée (`top` : la gare, `before` : le point d'avant sur
 * le câble) : sur la piste la plus proche d'un point un peu au-delà de la gare, à moins de
 * 70 m ; sinon ce point lui-même.
 */
export function landingSpot(w: World, top: [number, number], before: [number, number]): [number, number] {
  const dx = top[0] - before[0];
  const dy = top[1] - before[1];
  const d = Math.hypot(dx, dy) || 1;
  const bx = top[0] + (dx / d) * 20;
  const by = top[1] + (dy / d) * 20;
  const [W, S, E, N] = worldBbox(w);
  const m = w.cell * 6;
  let best: [number, number] = [bx, by];
  let bestD = Infinity;
  const R = Math.ceil(70 / w.cell);
  const [c0, r0] = toCell(w, top[0], top[1]);
  for (let r = Math.round(r0) - R; r <= Math.round(r0) + R; r++)
    for (let c = Math.round(c0) - R; c <= Math.round(c0) + R; c++) {
      if (c < 0 || r < 0 || c >= w.cols || r >= w.rows || w.surf[r * w.cols + c] !== PISTE) continue;
      const [x, y] = cellCenter(w, c, r);
      if (x < W + m || x > E - m || y < S + m || y > N - m) continue;
      const fromTop = Math.hypot(x - top[0], y - top[1]);
      // Pas collé à la gare (ni sous le câble).
      if (fromTop < 15 || fromTop > 70) continue;
      const dd = Math.hypot(x - bx, y - by);
      if (dd < bestD) {
        bestD = dd;
        best = [x, y];
      }
    }
  return best;
}

/** Nom simplifié pour reconnaître deux fois la même chose (« Lac » et « lac »). */
const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Un endroit d'où partir. */
export interface Departure {
  label: string;
  /** « lift » : en haut d'une remontée ; « piste » : en haut d'une piste ; « park » : en haut d'un snowpark. */
  type: 'lift' | 'piste' | 'park';
  kind: string;
  x: number;
  y: number;
  alt: number;
  /** Direction de départ (radians, 0 = nord) ; sans elle, on part dans la pente. */
  heading?: number;
}

/**
 * Les départs possibles : le haut de chaque remontée (le bout le plus haut, un peu en avant pour
 * ne pas être sous le câble) et le haut de chaque piste nommée. Du plus haut au plus bas.
 */
/**
 * Les pistes du jeu : si le plan a des bordures de pistes (zones), seulement les pistes qui en
 * ont (les tracés seuls sont alors des doublons) ; sinon toutes.
 */
export function usedPistes(src: GameSource): GamePiste[] {
  return hasPisteZones(src) ? src.pistes.filter((p) => p.areas.length) : src.pistes;
}

/** Les points connus d'une piste (m) : ses bords tels que la carte du jeu les a refaits, ou ceux du plan. */
export function pisteDots(w: World, p: GamePiste): Point[] {
  const now = w.redrawn.get(p);
  if (now) return now.flat();
  return (p.areas.length ? p.areas.flatMap((a) => a[0] ?? []) : p.lines.flat()).map((q) => w.frame.toLocal(q[0], q[1]));
}

export function departures(w: World, src: GameSource): Departure[] {
  const out: Departure[] = [];
  const [W, S, E, N] = worldBbox(w);
  const m = w.cell * 6;
  const ok = (x: number, y: number) => x > W + m && x < E - m && y > S + m && y < N - m;
  for (const l of w.lifts) {
    const a = l.pts[0];
    const b = l.pts[l.pts.length - 1];
    const [top, before] = heightAt(w, ...a) > heightAt(w, ...b) ? [a, l.pts[1]] : [b, l.pts[l.pts.length - 2]];
    const [x, y] = landingSpot(w, top, before);
    if (!ok(x, y)) continue;
    // Deux tronçons d'une même remontée : un seul départ, le plus haut.
    const same = out.find((o) => o.type === 'lift' && l.name && norm(o.label) === norm(l.name));
    if (same) {
      const alt = trueAltitude(w, heightAt(w, x, y));
      if (alt > same.alt) Object.assign(same, { x, y, alt });
      continue;
    }
    out.push({ label: l.name || 'Remontée', type: 'lift', kind: l.kind, x, y, alt: trueAltitude(w, heightAt(w, x, y)) });
  }
  for (const p of w.parks) {
    const [[x, y], [bx, by]] = [p.path[0], p.path[Math.min(3, p.path.length - 1)]];
    out.push({ label: p.name, type: 'park', kind: 'fun:snowpark', x, y, alt: trueAltitude(w, heightAt(w, x, y)), heading: Math.atan2(bx - x, by - y) });
  }
  const seen = new Set<string>();
  for (const p of usedPistes(src)) {
    if (!p.name || seen.has(norm(p.name)) || p.kind.startsWith('fun:')) continue;
    let best: [number, number] | undefined;
    let alt = -Infinity;
    // Avec des bordures, le haut de la zone (le tracé peut la dépasser).
    for (const [x, y] of pisteDots(w, p)) {
      if (!ok(x, y)) continue;
      const z = heightAt(w, x, y);
      if (z > alt) {
        alt = z;
        best = [x, y];
      }
    }
    if (!best) continue;
    seen.add(norm(p.name));
    const [x, y] = intoSlope(w, best);
    out.push({ label: p.name, type: 'piste', kind: p.kind, x, y, alt: trueAltitude(w, heightAt(w, x, y)) });
  }
  return out.sort((a, b) => b.alt - a.alt);
}

/**
 * Emprise de jeu (mètres locaux) : celle des pistes et des remontées, avec une marge, limitée à
 * l'emprise de la station.
 */
/**
 * Le point le plus haut d'une piste est sur son bord, souvent sur un replat.
 * On descend un peu la pente, en restant sur la même piste, pour partir
 * là où l'on glisse déjà.
 */
export function intoSlope(w: World, from: [number, number]): [number, number] {
  let [x, y] = from;
  const start = cellIndex(w, x, y);
  let id = start < 0 ? 0 : w.piste[start];
  // Un coin de zone tombe souvent juste dehors : la case de piste la plus proche.
  for (let r = 1; !id && r <= 3; r++)
    for (let a = 0; a < 8 && !id; a++) {
      const px = from[0] + Math.cos((a * Math.PI) / 4) * r * w.cell;
      const py = from[1] + Math.sin((a * Math.PI) / 4) * r * w.cell;
      const i = cellIndex(w, px, py);
      if (i >= 0 && w.piste[i]) [id, x, y] = [w.piste[i], px, py];
    }
  let inside: [number, number] | undefined = id ? [x, y] : undefined;
  const d = w.cell;
  for (let k = 0; k < 40; k++) {
    const gx = heightAt(w, x + d, y) - heightAt(w, x - d, y);
    const gy = heightAt(w, x, y + d) - heightAt(w, x, y - d);
    const g = Math.hypot(gx, gy);
    if (g < 1e-6) break;
    const nx = x - (gx / g) * 2;
    const ny = y - (gy / g) * 2;
    const i = cellIndex(w, nx, ny);
    if (i < 0) break;
    // Le haut d'une zone est sur son bord : on entre d'abord dans la piste.
    if (!id && w.piste[i]) id = w.piste[i];
    if (id && w.piste[i] !== id) break;
    [x, y] = [nx, ny];
    if (id) inside = [x, y];
    if (!id && k > 6) break;
    if (k >= 8 && g / (2 * d) > 0.15) break;
  }
  return inside ?? from;
}

export function playBbox(frame: Frame, src: GameSource, margin = 600): Bbox {
  const [W, S] = frame.toLocal(src.area[0], src.area[1]);
  const [E, N] = frame.toLocal(src.area[2], src.area[3]);
  let b: Bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (p: Position) => {
    const [x, y] = frame.toLocal(p[0], p[1]);
    if (x < W || x > E || y < S || y > N) return;
    b = [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)];
  };
  for (const p of src.pistes) {
    p.lines.forEach((l) => l.forEach(add));
    p.areas.forEach((a) => a.forEach((r) => r.forEach(add)));
  }
  for (const l of src.lifts) l.line.forEach(add);
  if (!Number.isFinite(b[0])) return [W, S, E, N];
  return [Math.max(W, b[0] - margin), Math.max(S, b[1] - margin), Math.min(E, b[2] + margin), Math.min(N, b[3] + margin)];
}

/** Taille des cases : 4 m, ou plus grand pour ne pas dépasser `max` cases sur le grand côté. */
export function cellSize(b: Bbox, max = 1100, min = 4): number {
  return Math.max(min, Math.max(b[2] - b[0], b[3] - b[1]) / max);
}

/** Le point est-il dans ce contour (règle pair-impair) ? */
export function inRing(ring: [number, number][], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Le bâtiment où se trouve ce point, s'il y en a un. */
export function buildingAt(w: World, x: number, y: number): World['buildings'][number] | undefined {
  return w.buildings.find((b) => {
    const [x0, y0, x1, y1] = boxOf(b.ring);
    return x >= x0 && x <= x1 && y >= y0 && y <= y1 && inRing(b.ring, x, y);
  });
}

/** Le cadre de chaque bâtiment, gardé : on cherche très souvent si un point est dans l'un d'eux. */
const boxes = new WeakMap<[number, number][], Bbox>();
function boxOf(ring: [number, number][]): Bbox {
  let box = boxes.get(ring);
  if (!box) {
    box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of ring) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    boxes.set(ring, box);
  }
  return box;
}

/** Le point le plus proche juste à l'extérieur d'un contour (à `margin` m du mur). */
export function outsideRing(ring: [number, number][], x: number, y: number, margin = 0.5): [number, number] {
  let best: [number, number] = [x, y];
  let bestD = Infinity;
  let normal: [number, number] = [0, 0];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j];
    const [bx, by] = ring[i];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
    const px = ax + dx * t;
    const py = ay + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < bestD) {
      bestD = d;
      best = [px, py];
      const l = Math.sqrt(len2);
      normal = [dy / l, -dx / l];
    }
  }
  // La normale qui sort du bâtiment.
  const out = inRing(ring, best[0] + normal[0] * 0.01, best[1] + normal[1] * 0.01) ? [-normal[0], -normal[1]] : normal;
  return [best[0] + out[0] * margin, best[1] + out[1] * margin];
}
