/**
 * Projection « panorama peint » : comment un point du relief se place sur l'image.
 *
 * Un plan des pistes peint n'est pas une photo : le peintre regarde le premier plan
 * presque d'en haut (on y lit les pistes) puis relève peu à peu le regard, si bien que
 * les sommets du fond se dressent devant le lecteur. C'est une vue à plusieurs
 * perspectives : on la calcule comme si le sol était courbé.
 *
 * - `near` : angle du regard au premier plan (en degrés, 90 = vu d'en haut) ;
 * - `far` : angle du regard au fond (petit = vue rasante, les versants se redressent) ;
 * - `exaggeration` : le relief est rehaussé, et `peaks` rehausse encore plus les sommets ;
 * - `converge` : le fond se resserre un peu (impression de profondeur).
 *
 * Unités : mètres dans un repère local centré sur la zone (x vers l'est, y vers le nord).
 * Sur l'image, x va vers la droite et y vers le bas (en mètres « dessinés »).
 */
import {
  type Backdrop,
  DEFAULT_BACKDROP,
  DEFAULT_FOREST,
  DEFAULT_LINES,
  DEFAULT_TEXTS,
  type ForestLook,
  type LabelEdit,
  type LineLook,
  normalizeBackdrop,
  normalizeEdits,
  normalizeForest,
  normalizeLines,
  normalizeTexts,
  type TextFamily,
  type TextStyle,
} from './looks';
import { DEFAULT_LEGEND, DEFAULT_PAGE, type LegendLook, normalizeItems, normalizeLegend, normalizePage, type PageItem, type PageLook } from './pageItems';

export interface PanoramaSettings {
  /** Direction du regard (0 = vers le nord, 180 = vers le sud). */
  bearing: number;
  near: number;
  far: number;
  exaggeration: number;
  peaks: number;
  converge: number;
  /** D'où vient le soleil par rapport au regard : -90 = de gauche, 0 = dans le dos, 90 = de droite. */
  sun: number;
  /** Taille des sapins peints (1 = normale). */
  trees: number;
  /** Brume bleutée sur les lointains (0 à 1). */
  haze: number;
  /** Les montagnes autour de la zone, au fond et sur les côtés. */
  surroundings: boolean;
  /** Pistes dessinées par-dessus. */
  pistes: boolean;
  /** Remontées mécaniques (câble, pylônes, gares). */
  lifts: boolean;
  /** Noms des pistes et remontées, le long des tracés. */
  labels: boolean;
  /** Bâtiments en relief (comme la vue 3D de l'éditeur). */
  buildings: boolean;
  /** Pictogrammes des services (restaurants, parkings, secours…). */
  services: boolean;
  /** Routes. */
  roads: boolean;
  /** Titre écrit sur l'image (vide = pas de titre), placé en haut à gauche ou déplacé à la main. */
  title: string;
  /** Textes : taille, couleur, écriture de chaque famille (pistes, remontées, sommets…). */
  texts: Record<TextFamily, TextStyle>;
  /** Noms retouchés un par un (texte, taille, rotation, couleur, caché). */
  edits: Record<string, LabelEdit>;
  /** Forêt, tracés, ciel et montagnes du fond. */
  forest: ForestLook;
  lines: LineLook;
  backdrop: Backdrop;
  /** La feuille : papier, marge, bandeau ; la légende ; les logos et textes libres. */
  page: PageLook;
  legend: LegendLook;
  items: PageItem[];
  /** Largeur de l'image, en pixels. */
  width: number;
  /** Zone peinte : le domaine skiable (pistes et remontées), toute la station, ou la zone visible sur la carte au moment du choix. */
  area: 'pistes' | 'domain' | 'view';
  /** Zone visible enregistrée (ouest, sud, est, nord), si `area` = 'view'. */
  bbox?: [number, number, number, number];
  /** Zoom de la caméra (1 = toute la zone dans l'image). */
  zoom: number;
  /** Position de la caméra : décalage vers la droite et vers le bas (en largeur / hauteur de la zone). */
  panX: number;
  panY: number;
  /** Format de l'image, largeur / hauteur (0 = automatique, d'après le relief). */
  ratio: number;
  /** Couleurs : un style préréglé, ou « perso » si l'on a changé une couleur. */
  palette: PaletteId;
  colors: PanoramaColors;
  /** Neige sur les sapins (0 = sapins sombres, 1 = sapins givrés très pâles). */
  frost: number;
  /** Sommets du fond : noms et altitudes en haut de l'image, reliés par un trait. */
  peakLabels: boolean;
  /** Nombre de sommets nommés au plus (les plus hauts parmi ceux qu'on voit). */
  peakCount: number;
  /** Sommets que l'on ne veut pas nommer. */
  hiddenPeaks: string[];
  /** Noms des secteurs (« SECTEUR LAC »…). */
  sectorLabels: boolean;
  /** Cartouches bleus des villages et de la station, avec l'altitude. */
  placeLabels: boolean;
  /** Villages que l'on ne veut pas nommer. */
  hiddenPlaces: string[];
  /** Noms déplacés à la main : décalage (en largeurs d'image) par nom. */
  offsets: Record<string, [number, number]>;
}

/** Les couleurs que l'on peut choisir (les teintes intermédiaires en sont tirées). */
export interface PanoramaColors {
  snow: string;
  shade: string;
  forest: string;
  rock: string;
  sky: string;
}

export type PaletteId = 'gouache' | 'neige' | 'perso';

/** Styles préréglés. */
export const PALETTES: { id: Exclude<PaletteId, 'perso'>; label: string; colors: PanoramaColors; frost: number }[] = [
  {
    id: 'gouache',
    label: 'Gouache (ombres bleues, sapins sombres)',
    colors: { snow: '#fffbf2', shade: '#85a3e0', forest: '#294f3d', rock: '#a39180', sky: '#2f5fae' },
    frost: 0,
  },
  {
    id: 'neige',
    label: 'Neige claire (blanc lumineux, forêts givrées)',
    colors: { snow: '#ffffff', shade: '#a7c0ea', forest: '#4f7378', rock: '#b3aaa4', sky: '#6fa3e2' },
    frost: 0.55,
  },
];

export const DEFAULT_PANORAMA: PanoramaSettings = {
  bearing: 180,
  near: 62,
  far: 22,
  exaggeration: 1.6,
  peaks: 0.5,
  converge: 0.2,
  sun: -60,
  trees: 1,
  haze: 0.5,
  surroundings: true,
  pistes: true,
  lifts: true,
  labels: true,
  buildings: true,
  services: true,
  roads: true,
  title: '',
  texts: DEFAULT_TEXTS,
  edits: {},
  forest: DEFAULT_FOREST,
  lines: DEFAULT_LINES,
  backdrop: DEFAULT_BACKDROP,
  page: DEFAULT_PAGE,
  legend: DEFAULT_LEGEND,
  items: [],
  width: 2400,
  area: 'pistes',
  zoom: 1,
  panX: 0,
  panY: 0,
  ratio: 0,
  palette: 'gouache',
  colors: { ...PALETTES[0].colors },
  frost: 0,
  peakLabels: false,
  peakCount: 8,
  hiddenPeaks: [],
  sectorLabels: false,
  placeLabels: false,
  hiddenPlaces: [],
  offsets: {},
};

/**
 * Réglages de départ de l'onglet « Perspective » : comme les plans des pistes de la station,
 * on regarde vers le sud (Luchon en bas à gauche, les grands sommets au fond), sommets et noms affichés.
 */
export const PERSPECTIVE_PRESET: Partial<PanoramaSettings> = {
  bearing: 185,
  near: 64,
  far: 18,
  exaggeration: 1.6,
  peaks: 0.45,
  converge: 0.22,
  area: 'pistes',
  ratio: Math.SQRT2,
  palette: 'neige',
  colors: { ...PALETTES[1].colors },
  frost: PALETTES[1].frost,
  peakLabels: true,
  sectorLabels: true,
  placeLabels: true,
};

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 4;

/** Inclinaison moyenne de la caméra et écart entre le premier plan et le fond (multi-perspective). */
export function tiltOf(s: Pick<PanoramaSettings, 'near' | 'far'>): { tilt: number; spread: number } {
  return { tilt: (s.near + s.far) / 2, spread: s.near - s.far };
}

/** Angles du premier plan et du fond pour une inclinaison et un écart donnés (dans les limites permises). */
export function fromTilt(tilt: number, spread: number): { near: number; far: number } {
  const near = Math.min(88, Math.max(30, tilt + spread / 2));
  const far = Math.min(50, Math.max(6, Math.min(near, tilt - spread / 2)));
  return { near: Math.round(near * 10) / 10, far: Math.round(far * 10) / 10 };
}

export const PANORAMA_WIDTHS = [1600, 2400, 3600, 4800] as const;

const num = (v: unknown, def: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;

/** Réglages lus depuis un projet enregistré (valeurs absentes ou fausses remplacées). */
export function normalizePanorama(raw: unknown): PanoramaSettings {
  const r = (raw ?? {}) as Partial<PanoramaSettings>;
  const d = DEFAULT_PANORAMA;
  const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
  const bb = r.bbox;
  const bbox =
    Array.isArray(bb) && bb.length === 4 && bb.every((v) => typeof v === 'number' && Number.isFinite(v)) && bb[0] < bb[2] && bb[1] < bb[3]
      ? ([bb[0], bb[1], bb[2], bb[3]] as [number, number, number, number])
      : undefined;
  const bearing = num(r.bearing, d.bearing, -360, 720);
  return {
    bearing: ((bearing % 360) + 360) % 360,
    near: num(r.near, d.near, 30, 88),
    far: num(r.far, d.far, 6, 50),
    exaggeration: num(r.exaggeration, d.exaggeration, 1, 3),
    peaks: num(r.peaks, d.peaks, 0, 1),
    converge: num(r.converge, d.converge, 0, 0.5),
    sun: num(r.sun, d.sun, -170, 170),
    trees: num(r.trees, d.trees, 0.3, 2.5),
    haze: num(r.haze, d.haze, 0, 1),
    surroundings: bool(r.surroundings, d.surroundings),
    pistes: bool(r.pistes, d.pistes),
    // Avant, une seule case réglait pistes et remontées.
    lifts: bool(r.lifts, bool(r.pistes, d.lifts)),
    labels: bool(r.labels, d.labels),
    buildings: bool(r.buildings, d.buildings),
    services: bool(r.services, d.services),
    roads: bool(r.roads, d.roads),
    title: typeof r.title === 'string' ? r.title.slice(0, 120) : d.title,
    texts: normalizeTexts(r.texts, (r as { titleSize?: unknown }).titleSize),
    edits: normalizeEdits(r.edits),
    forest: normalizeForest(r.forest),
    lines: normalizeLines(r.lines),
    backdrop: normalizeBackdrop(r.backdrop),
    page: normalizePage(r.page),
    legend: normalizeLegend(r.legend),
    items: normalizeItems(r.items),
    width: PANORAMA_WIDTHS.includes(r.width as (typeof PANORAMA_WIDTHS)[number]) ? (r.width as number) : d.width,
    area: r.area === 'view' && bbox ? 'view' : r.area === 'domain' ? 'domain' : 'pistes',
    ...(bbox ? { bbox } : {}),
    zoom: num(r.zoom, d.zoom, ZOOM_MIN, ZOOM_MAX),
    panX: num(r.panX, d.panX, -1, 1),
    panY: num(r.panY, d.panY, -1, 1),
    ratio: r.ratio === 0 ? 0 : num(r.ratio, d.ratio, 0.5, 3),
    palette: r.palette === 'neige' || r.palette === 'perso' ? r.palette : 'gouache',
    colors: normalizeColors(r.colors, PALETTES.find((p) => p.id === r.palette)?.colors ?? d.colors),
    frost: num(r.frost, d.frost, 0, 1),
    peakLabels: bool(r.peakLabels, d.peakLabels),
    peakCount: Math.round(num(r.peakCount, d.peakCount, 1, 20)),
    hiddenPeaks: strings(r.hiddenPeaks),
    sectorLabels: bool(r.sectorLabels, d.sectorLabels),
    placeLabels: bool(r.placeLabels, d.placeLabels),
    hiddenPlaces: strings(r.hiddenPlaces),
    offsets: normalizeOffsets(r.offsets),
  };
}

const HEX = /^#[0-9a-f]{6}$/i;
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 200) : []);

function normalizeColors(v: unknown, def: PanoramaColors): PanoramaColors {
  const c = (v ?? {}) as Partial<Record<keyof PanoramaColors, unknown>>;
  const out = { ...def };
  for (const k of Object.keys(def) as (keyof PanoramaColors)[]) {
    const x = c[k];
    if (typeof x === 'string' && HEX.test(x)) out[k] = x.toLowerCase();
  }
  return out;
}

function normalizeOffsets(v: unknown): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, o] of Object.entries(v as Record<string, unknown>).slice(0, 300)) {
    if (!Array.isArray(o) || o.length !== 2) continue;
    const [x, y] = o;
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    out[k] = [Math.min(1, Math.max(-1, x)), Math.min(2, Math.max(-2, y))];
  }
  return out;
}

type Rgb = [number, number, number];

/** Couleur « #rrggbb » → rouge, vert, bleu entre 0 et 1. */
export function rgbOf(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function hexOf(c: Rgb): string {
  return '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
}

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const WHITE: Rgb = [1, 1, 1];

/** Toutes les teintes du peintre, tirées des cinq couleurs choisies et du givre. */
export interface Palette {
  lit: Rgb;
  mid: Rgb;
  shade: Rgb;
  deep: Rgb;
  rockLit: Rgb;
  rockShade: Rgb;
  haze: Rgb;
  treeLit: Rgb;
  treeShade: Rgb;
  treeShadow: Rgb;
  /** Ciel : en haut, au milieu, à l'horizon. */
  sky: [Rgb, Rgb, Rgb];
  ridge: Rgb;
}

export function paletteOf(colors: PanoramaColors, frost = 0): Palette {
  const lit = rgbOf(colors.snow);
  const shade = rgbOf(colors.shade);
  const deep: Rgb = [shade[0] * 0.69, shade[1] * 0.75, shade[2] * 0.9];
  const forest = rgbOf(colors.forest);
  const rock = rgbOf(colors.rock);
  const sky = rgbOf(colors.sky);
  const f = Math.min(1, Math.max(0, frost));
  return {
    lit,
    mid: mixRgb(mixRgb(lit, shade, 0.32), [0.85, 0.89, 0.97], 0.3),
    shade,
    deep,
    rockLit: rock,
    rockShade: mixRgb([rock[0] * 0.3, rock[1] * 0.3, rock[2] * 0.3], deep, 0.45),
    haze: mixRgb(sky, WHITE, 0.72),
    // Sapins givrés : la neige sur les branches les éclaircit vers le blanc et le bleu des ombres.
    treeLit: mixRgb(forest, lit, f * 0.55),
    treeShade: mixRgb([forest[0] * 0.32, forest[1] * 0.45, forest[2] * 0.65], shade, f * 0.5),
    treeShadow: [deep[0] * 0.95, deep[1] * 0.92, deep[2] * 0.92],
    sky: [sky, mixRgb(sky, WHITE, 0.4), mixRgb(sky, WHITE, 0.85)],
    ridge: [deep[0] * 0.45, deep[1] * 0.47, deep[2] * 0.52],
  };
}

/** Tout ce qu'il faut pour projeter : les réglages et l'étendue de la zone. */
export interface View {
  /** Direction du regard en radians. */
  beta: number;
  near: number;
  far: number;
  exaggeration: number;
  peaks: number;
  converge: number;
  /** Rehaussement des montagnes au-delà de la zone. */
  backHeight: number;
  /** Altitudes basse et haute de la zone (pour rehausser les sommets). */
  h0: number;
  h1: number;
  /** Étendue de la zone dans la direction du regard (mètres, du plus proche au plus loin). */
  fmin: number;
  fmax: number;
  /** Hauteur du sol courbé, calculée d'avance de T0 à T1 (pas de TSTEP). */
  ground: Float64Array;
}

const RAD = Math.PI / 180;
const T0 = -1;
const T1 = 6;
const TSTEP = 0.002;

export function makeView(s: Pick<PanoramaSettings, 'bearing' | 'near' | 'far' | 'exaggeration' | 'peaks' | 'converge' | 'backdrop'>, h0: number, h1: number, fmin: number, fmax: number): View {
  const v: View = {
    beta: s.bearing * RAD,
    near: s.near * RAD,
    far: Math.min(s.far, s.near) * RAD,
    exaggeration: s.exaggeration,
    peaks: s.peaks,
    converge: s.converge,
    backHeight: s.backdrop.height,
    h0,
    h1: Math.max(h1, h0 + 1),
    fmin,
    fmax: Math.max(fmax, fmin + 1),
    ground: new Float64Array(0),
  };
  // Le sol monte sur l'image de sin(angle du regard) par mètre parcouru vers le fond,
  // en rapetissant avec la distance : on additionne pas à pas (le zéro est au bord proche).
  const n = Math.round((T1 - T0) / TSTEP) + 1;
  const g = new Float64Array(n);
  const L = v.fmax - v.fmin;
  const rate = (t: number) => Math.sin(angleAt(v, t)) * widthAt(v, t) * L;
  for (let i = 1; i < n; i++) {
    const a = T0 + (i - 1) * TSTEP;
    g[i] = g[i - 1] + ((rate(a) + 4 * rate(a + TSTEP / 2) + rate(a + TSTEP)) / 6) * TSTEP;
  }
  const zero = g[Math.round(-T0 / TSTEP)];
  for (let i = 0; i < n; i++) g[i] -= zero;
  v.ground = g;
  return v;
}

/** Position d'un point le long du regard (`f`, vers le fond) et de côté (`l`, vers la droite). */
export function viewAxes(beta: number, x: number, y: number): { f: number; l: number } {
  const sb = Math.sin(beta);
  const cb = Math.cos(beta);
  return { f: x * sb + y * cb, l: x * cb - y * sb };
}

/** Profondeur `t` d'un point (0 = bord proche de la zone, 1 = bord lointain). */
export function depthOf(v: View, x: number, y: number): number {
  return (viewAxes(v.beta, x, y).f - v.fmin) / (v.fmax - v.fmin);
}

/**
 * Altitude dessinée : relief rehaussé, les sommets un peu plus que les fonds de vallée.
 * Au-delà de la zone (`t` > 1), le rehaussement passe peu à peu à celui des montagnes du fond.
 */
export function displayHeight(v: View, h: number, t = 0): number {
  const fade = Math.min(1, Math.max(0, 2 - t));
  const ex = v.backHeight + (v.exaggeration - v.backHeight) * fade;
  const u = Math.max(0, (h - v.h0) / (v.h1 - v.h0));
  return v.h0 + (h - v.h0) * ex * (1 + v.peaks * fade * 0.8 * Math.min(u, 1.5));
}

/** Angle du regard à la profondeur `t` (0 = bord proche de la zone, 1 = bord lointain). */
export function angleAt(v: View, t: number): number {
  if (t <= 0) return v.near;
  if (t >= 1) return v.far;
  return v.near + (v.far - v.near) * t;
}

/** Hauteur du sol « courbé » sur l'image (en mètres dessinés), à la profondeur `t`. */
export function groundAt(v: View, t: number): number {
  const g = v.ground;
  const f = (t - T0) / TSTEP;
  if (f <= 0) return g[0] + (g[1] - g[0]) * f;
  if (f >= g.length - 1) return g[g.length - 1] + (g[g.length - 1] - g[g.length - 2]) * (f - g.length + 1);
  const i = Math.floor(f);
  return g[i] + (g[i + 1] - g[i]) * (f - i);
}

/** Échelle à la profondeur `t` : ce qui est loin est plus petit (le fond se resserre). */
export function widthAt(v: View, t: number): number {
  return 1 / (1 + 1.25 * v.converge * Math.max(-0.6, t));
}

export interface Projected {
  /** Sur l'image : vers la droite et vers le bas (mètres dessinés). */
  x: number;
  y: number;
  /** Profondeur (0 = bord proche de la zone, 1 = bord lointain) : ce qui est devant cache ce qui est derrière. */
  t: number;
}

/** Place un point (repère local en mètres, altitude déjà rehaussée par `displayHeight`). */
export function projectDisplay(v: View, x: number, y: number, hd: number): Projected {
  const { f, l } = viewAxes(v.beta, x, y);
  const t = (f - v.fmin) / (v.fmax - v.fmin);
  const w = widthAt(v, t);
  return {
    x: l * w,
    y: -(groundAt(v, t) + (hd - v.h0) * Math.cos(angleAt(v, t)) * w),
    t,
  };
}

/** Place un point (repère local en mètres, altitude réelle). */
export function project(v: View, x: number, y: number, h: number): Projected {
  return projectDisplay(v, x, y, displayHeight(v, h, depthOf(v, x, y)));
}

/** Les 8 directions proposées, en degrés. */
export const DIRECTIONS: [string, number][] = [
  ['vers le nord', 0],
  ['vers le nord-est', 45],
  ['vers l’est', 90],
  ['vers le sud-est', 135],
  ['vers le sud', 180],
  ['vers le sud-ouest', 225],
  ['vers l’ouest', 270],
  ['vers le nord-ouest', 315],
];
