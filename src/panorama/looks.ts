/**
 * Réglages fins de la perspective : les textes (par famille et un par un), la forêt,
 * les tracés, le ciel et l'arrière-plan. Chaque groupe a ses valeurs de départ et sa
 * remise en forme (un ancien projet n'a pas ces réglages : il garde son aspect).
 */

/** Les familles de textes écrits sur l'image. */
export type TextFamily = 'title' | 'pistes' | 'lifts' | 'peaks' | 'sectors' | 'places';
export const TEXT_FAMILIES: [TextFamily, string][] = [
  ['pistes', 'Pistes'],
  ['lifts', 'Remontées'],
  ['sectors', 'Secteurs'],
  ['peaks', 'Sommets'],
  ['places', 'Villages'],
  ['title', 'Titre'],
];

/** Les écritures proposées : seulement des polices présentes sur tous les appareils. */
export const FONTS = {
  sans: { label: 'Droite', css: "'Helvetica Neue', Helvetica, Arial, sans-serif" },
  serif: { label: 'Classique (empattements)', css: "Georgia, 'Times New Roman', serif" },
  narrow: { label: 'Étroite', css: "'Arial Narrow', 'Roboto Condensed', 'Helvetica Neue Condensed', Impact, sans-serif-condensed, sans-serif" },
  round: { label: 'Ronde', css: "'Arial Rounded MT Bold', ui-rounded, 'Nunito', 'Trebuchet MS', sans-serif" },
} as const;
export type FontId = keyof typeof FONTS;

/** Comment un nom de piste ou de remontée est écrit. */
export const WAY_LOOKS = {
  along: 'Le long du tracé',
  flat: 'À plat, à côté du tracé',
  badge: 'Dans une étiquette de couleur',
} as const;
export type WayLook = keyof typeof WAY_LOOKS;

export interface TextStyle {
  /** Taille (1 = normale). */
  size: number;
  /** Couleur « #rrggbb », ou vide : celle de la famille (couleur de la piste, encre…). */
  color: string;
  font: FontId;
  /** Contour blanc autour des lettres (0 = aucun, 1 = normal). */
  halo: number;
  italic: boolean;
  /** Pistes et remontées : le long du tracé, à plat, ou en étiquette. */
  look: WayLook;
}

export const TEXT_MIN = 0.3;
export const TEXT_MAX = 4;

const style = (font: FontId, more: Partial<TextStyle> = {}): TextStyle => ({ size: 1, color: '', font, halo: 1, italic: false, look: 'along', ...more });
export const DEFAULT_TEXTS: Record<TextFamily, TextStyle> = {
  title: style('sans'),
  pistes: style('serif'),
  lifts: style('serif', { italic: true }),
  peaks: style('sans'),
  sectors: style('sans'),
  places: style('sans'),
};

/** Ce qu'on a changé sur un seul nom (touché sur l'aperçu). */
export interface LabelEdit {
  /** Autre texte que le nom du plan. */
  text?: string;
  /** Taille, en plus de celle de sa famille. */
  size?: number;
  /** Rotation en degrés. */
  turn?: number;
  color?: string;
  hidden?: boolean;
}

export const TREE_SHAPES = {
  sapin: 'Sapins',
  slim: 'Sapins élancés',
  round: 'Arbres ronds',
} as const;
export type TreeShape = keyof typeof TREE_SHAPES;

export interface ForestLook {
  /** Forêt peinte ou non. */
  on: boolean;
  shape: TreeShape;
  /** Nombre de sapins (1 = normal). */
  density: number;
  /** Écart entre petits et grands arbres (0 = tous pareils). */
  variety: number;
  /** Ombre des sapins sur la neige (0 à 1). */
  shadow: number;
  /** Sous-bois sombre entre les arbres (0 à 1). */
  floor: number;
  /** Bande sans arbres de chaque côté des pistes et remontées (m), pour mieux lire les tracés. */
  clear: number;
  /** Hauteur en dessous de laquelle un arbre n'est pas peint (m) : retire les buissons et lisières. */
  minHeight: number;
}
export const DEFAULT_FOREST: ForestLook = { on: true, shape: 'sapin', density: 1, variety: 0.5, shadow: 0.5, floor: 0.4, clear: 0, minHeight: 2 };

export interface LineLook {
  /** Épaisseurs (1 = normale). */
  piste: number;
  casing: number;
  lift: number;
  road: number;
  pylons: boolean;
  /** Taille des pictogrammes des services et des bâtiments (1 = normale). */
  icons: number;
  buildings: number;
}
export const DEFAULT_LINES: LineLook = { piste: 1, casing: 1, lift: 1, road: 1, pylons: true, icons: 1, buildings: 1 };

export interface Backdrop {
  /** Nuages (0 = ciel pur). */
  clouds: number;
  /** Brume dans les vallées du fond (0 à 1). */
  mist: number;
  /** Forêts peintes sur les montagnes autour (0 à 1). */
  forest: number;
  /** Hauteur des montagnes du fond (1 = vraie hauteur). */
  height: number;
  /** Traits sombres sur les crêtes (0 à 1). */
  ridges: number;
}
export const DEFAULT_BACKDROP: Backdrop = { clouds: 0.5, mist: 0.45, forest: 0.8, height: 1.25, ridges: 0.8 };

export const HEX = /^#[0-9a-f]{6}$/i;
export const num = (v: unknown, def: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
export const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def);
export const oneOf = <T extends string>(v: unknown, list: Record<T, unknown>, def: T): T => (typeof v === 'string' && Object.hasOwn(list, v) ? (v as T) : def);
export const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function normalizeTexts(raw: unknown, oldTitleSize?: unknown): Record<TextFamily, TextStyle> {
  const r = record(raw);
  const out = {} as Record<TextFamily, TextStyle>;
  for (const [f] of TEXT_FAMILIES) {
    const d = DEFAULT_TEXTS[f];
    const t = record(r[f]);
    out[f] = {
      // Avant, seule la taille du titre se réglait.
      size: num(t.size, f === 'title' ? num(oldTitleSize, 1, TEXT_MIN, TEXT_MAX) : d.size, TEXT_MIN, TEXT_MAX),
      color: typeof t.color === 'string' && HEX.test(t.color) ? t.color.toLowerCase() : d.color,
      font: oneOf(t.font, FONTS, d.font),
      halo: num(t.halo, d.halo, 0, 2.5),
      italic: bool(t.italic, d.italic),
      look: oneOf(t.look, WAY_LOOKS, d.look),
    };
  }
  return out;
}

export function normalizeEdits(raw: unknown): Record<string, LabelEdit> {
  const out: Record<string, LabelEdit> = {};
  for (const [id, v] of Object.entries(record(raw)).slice(0, 400)) {
    const e = record(v);
    const edit: LabelEdit = {};
    if (typeof e.text === 'string' && e.text.trim()) edit.text = e.text.slice(0, 120);
    if (typeof e.size === 'number') edit.size = num(e.size, 1, TEXT_MIN, TEXT_MAX);
    if (typeof e.turn === 'number') edit.turn = num(e.turn, 0, -180, 180);
    if (typeof e.color === 'string' && HEX.test(e.color)) edit.color = e.color.toLowerCase();
    if (e.hidden === true) edit.hidden = true;
    if (Object.keys(edit).length) out[id] = edit;
  }
  return out;
}

export function normalizeForest(raw: unknown): ForestLook {
  const r = record(raw);
  const d = DEFAULT_FOREST;
  return {
    on: bool(r.on, d.on),
    shape: oneOf(r.shape, TREE_SHAPES, d.shape),
    density: num(r.density, d.density, 0.1, 2.5),
    variety: num(r.variety, d.variety, 0, 1),
    shadow: num(r.shadow, d.shadow, 0, 1),
    floor: num(r.floor, d.floor, 0, 1),
    clear: num(r.clear, d.clear, 0, 80),
    minHeight: num(r.minHeight, d.minHeight, 1, 20),
  };
}

export function normalizeLines(raw: unknown): LineLook {
  const r = record(raw);
  const d = DEFAULT_LINES;
  return {
    piste: num(r.piste, d.piste, 0.3, 4),
    casing: num(r.casing, d.casing, 0, 3),
    lift: num(r.lift, d.lift, 0.3, 4),
    road: num(r.road, d.road, 0.3, 4),
    pylons: bool(r.pylons, d.pylons),
    icons: num(r.icons, d.icons, 0.4, 3),
    buildings: num(r.buildings, d.buildings, 0.5, 4),
  };
}

export function normalizeBackdrop(raw: unknown): Backdrop {
  const r = record(raw);
  const d = DEFAULT_BACKDROP;
  return {
    clouds: num(r.clouds, d.clouds, 0, 1),
    mist: num(r.mist, d.mist, 0, 1),
    forest: num(r.forest, d.forest, 0, 1),
    height: num(r.height, d.height, 0.6, 2.5),
    ridges: num(r.ridges, d.ridges, 0, 1.5),
  };
}

/** Police complète d'un texte : graisse, italique, taille en pixels. */
export const fontOf = (t: Pick<TextStyle, 'font' | 'italic'>, px: number, weight = 700): string => `${t.italic ? 'italic ' : ''}${weight} ${px}px ${FONTS[t.font].css}`;
