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
  /** Pistes et remontées dessinées par-dessus, et leurs noms. */
  pistes: boolean;
  labels: boolean;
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
}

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
  labels: true,
  width: 2400,
  area: 'pistes',
  zoom: 1,
  panX: 0,
  panY: 0,
  ratio: 0,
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

export const PANORAMA_WIDTHS = [1600, 2400, 3600] as const;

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
    labels: bool(r.labels, d.labels),
    width: PANORAMA_WIDTHS.includes(r.width as (typeof PANORAMA_WIDTHS)[number]) ? (r.width as number) : d.width,
    area: r.area === 'view' && bbox ? 'view' : r.area === 'domain' ? 'domain' : 'pistes',
    ...(bbox ? { bbox } : {}),
    zoom: num(r.zoom, d.zoom, ZOOM_MIN, ZOOM_MAX),
    panX: num(r.panX, d.panX, -1, 1),
    panY: num(r.panY, d.panY, -1, 1),
    ratio: r.ratio === 0 ? 0 : num(r.ratio, d.ratio, 0.5, 3),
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

export function makeView(s: PanoramaSettings, h0: number, h1: number, fmin: number, fmax: number): View {
  const v: View = {
    beta: s.bearing * RAD,
    near: s.near * RAD,
    far: Math.min(s.far, s.near) * RAD,
    exaggeration: s.exaggeration,
    peaks: s.peaks,
    converge: s.converge,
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
 * Au-delà de la zone (`t` > 1), le rehaussement s'efface peu à peu : les lointains restent des lointains.
 */
export function displayHeight(v: View, h: number, t = 0): number {
  const fade = Math.min(1, Math.max(0, 2 - t));
  const ex = 1 + (v.exaggeration - 1) * fade;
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
