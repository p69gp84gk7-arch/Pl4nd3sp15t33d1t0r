/**
 * La page du plan composé : format du papier, orientation, et les vues posées
 * dessus. Chaque vue est une photo de la carte (souvent en 3D, un secteur du
 * domaine vu sous son meilleur angle), que l'on place, tourne, agrandit,
 * recadre et déforme pour l'assembler avec les autres, comme sur un plan des
 * pistes peint où chaque versant est orienté différemment.
 *
 * Unités : la largeur de la page vaut 1 ; sa hauteur vaut `pageAspect()`.
 */
import { identityGrid, isValidGrid, presetGrid, type WarpGrid } from './warp';

export type PaperId = 'A4' | 'A3' | 'A2' | 'A1' | 'A0';
/** Dimensions des papiers en millimètres (portrait). */
export const PAPERS: Record<PaperId, [number, number]> = {
  A4: [210, 297],
  A3: [297, 420],
  A2: [420, 594],
  A1: [594, 841],
  A0: [841, 1189],
};

export const GRIDS: [number, number][] = [
  [3, 3],
  [4, 3],
  [5, 4],
  [7, 5],
];

/** Où regardait la caméra quand la vue a été photographiée. */
export interface PieceCamera {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
  view3d: boolean;
}

/** Une vue posée sur la page. */
export interface Piece {
  id: string;
  name: string;
  camera?: PieceCamera;
  /** Centre de la vue sur la page (x de 0 à 1, y de 0 à la hauteur de la page). */
  x: number;
  y: number;
  /** Largeur de la vue, en fraction de la largeur de la page. */
  width: number;
  /** Rotation en degrés. */
  rotation: number;
  /** Largeur du fondu des bords (0 = bords nets, 0.3 = très fondu). */
  feather: number;
  /** Ce qu'on coupe de la photo : haut, droite, bas, gauche (fractions). */
  crop: [number, number, number, number];
  /** Déformation façon plan peint. */
  perspective: number;
  curve: number;
  cols: number;
  rows: number;
  offsets: [number, number][];
  /** Proportion de la photo (hauteur / largeur), connue après la photo. */
  aspect: number;
}

/** Réglages de la composition, enregistrés avec le projet. */
export interface ComposeSettings {
  version: 2;
  paper: PaperId;
  landscape: boolean;
  title: string;
  background: string;
  /** Finesse des photos (1 = comme l'écran, 2 = deux fois plus fin…). */
  quality: number;
  /** Les vues, de la plus en arrière à la plus en avant. */
  pieces: Piece[];
}

export const DEFAULT_COMPOSE: ComposeSettings = {
  version: 2,
  paper: 'A3',
  landscape: true,
  title: '',
  background: '#ffffff',
  quality: 2,
  pieces: [],
};

const num = (v: unknown, def: number, min: number, max: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
  return Math.min(max, Math.max(min, n));
};

/** Hauteur de la page quand sa largeur vaut 1. */
export function pageAspect(s: Pick<ComposeSettings, 'paper' | 'landscape'>): number {
  const [w, h] = PAPERS[s.paper];
  return s.landscape ? w / h : h / w;
}

/** Dimensions de la page en millimètres, dans le bon sens. */
export function pageMillimetres(s: Pick<ComposeSettings, 'paper' | 'landscape'>): [number, number] {
  const [w, h] = PAPERS[s.paper];
  return s.landscape ? [h, w] : [w, h];
}

let counter = 0;
export const newPieceId = () => `v${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Une nouvelle vue, posée au milieu de la page (un peu décalée si d'autres y sont déjà). */
export function newPiece(name: string, aspect: number, pageH: number, index: number, camera?: PieceCamera): Piece {
  const width = Math.min(0.9, (0.9 * pageH) / Math.max(aspect, 0.1));
  const shift = (index % 4) * 0.04;
  return {
    id: newPieceId(),
    name,
    camera,
    x: 0.5 + shift,
    y: pageH / 2 + shift,
    width,
    rotation: 0,
    feather: index === 0 ? 0 : 0.08,
    crop: [0, 0, 0, 0],
    perspective: 0.3,
    curve: 0,
    cols: 5,
    rows: 4,
    offsets: [],
    aspect,
  };
}

function normalizePiece(raw: Partial<Piece>, i: number): Piece {
  const grid = GRIDS.find(([c, r]) => c === raw.cols && r === raw.rows) ?? [5, 4];
  const cropIn = Array.isArray(raw.crop) ? raw.crop : [];
  const crop = [0, 1, 2, 3].map((k) => num(cropIn[k], 0, 0, 0.45)) as Piece['crop'];
  const offsets = Array.isArray(raw.offsets) && raw.offsets.length === grid[0] * grid[1] ? raw.offsets : [];
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : newPieceId(),
    name: typeof raw.name === 'string' && raw.name ? raw.name : `Vue ${i + 1}`,
    camera: raw.camera,
    x: num(raw.x, 0.5, -1, 2),
    y: num(raw.y, 0.5, -1, 3),
    width: num(raw.width, 0.9, 0.05, 3),
    rotation: num(raw.rotation, 0, -180, 180),
    feather: num(raw.feather, 0, 0, 0.3),
    crop,
    perspective: num(raw.perspective, 0, 0, 1),
    curve: num(raw.curve, 0, -1, 1),
    cols: grid[0],
    rows: grid[1],
    offsets: offsets.map((o) => [num(o?.[0], 0, -2, 2), num(o?.[1], 0, -2, 2)]),
    aspect: num(raw.aspect, 0.75, 0.1, 10),
  };
}

/**
 * Remet en forme des réglages lus dans un projet. Les mises à plat de l'étape 5
 * (une seule photo déformée) deviennent une composition d'une seule vue.
 */
export function normalizeCompose(raw: unknown): ComposeSettings {
  const r = (raw ?? {}) as Record<string, unknown>;
  const paper = (typeof r.paper === 'string' && r.paper in PAPERS ? r.paper : DEFAULT_COMPOSE.paper) as PaperId;
  const base: ComposeSettings = {
    version: 2,
    paper,
    landscape: typeof r.landscape === 'boolean' ? r.landscape : DEFAULT_COMPOSE.landscape,
    title: typeof r.title === 'string' ? r.title : '',
    background: typeof r.background === 'string' && /^#[0-9a-f]{6}$/i.test(r.background) ? r.background : '#ffffff',
    quality: num(r.quality, 2, 1, 4),
    pieces: [],
  };
  if (r.version === 2 && Array.isArray(r.pieces)) {
    base.pieces = r.pieces.map((p, i) => normalizePiece((p ?? {}) as Partial<Piece>, i));
  } else if (r.camera && typeof r.camera === 'object') {
    // Ancienne mise à plat : une vue qui remplit la page.
    const old = r as Partial<Piece> & { camera: PieceCamera };
    const piece = normalizePiece({ ...old, name: 'Vue 1', feather: 0, crop: [0, 0, 0, 0] }, 0);
    base.landscape = true;
    const h = pageAspect(base);
    piece.width = Math.min(1, h / piece.aspect);
    piece.x = 0.5;
    piece.y = h / 2;
    base.pieces = [piece];
  }
  return base;
}

/** La grille de déformation d'une vue : déformation automatique + déplacements faits à la main. */
export function pieceGrid(p: Pick<Piece, 'cols' | 'rows' | 'perspective' | 'curve' | 'offsets'>): WarpGrid {
  const g = presetGrid(p.cols, p.rows, p.perspective, p.curve);
  if (p.offsets.length === g.points.length) g.points = g.points.map(([x, y], i) => [x + p.offsets[i][0], y + p.offsets[i][1]]);
  return isValidGrid(g) ? g : identityGrid(p.cols, p.rows);
}

/** Hauteur de la vue sur la page (même unité que sa largeur). */
export const pieceHeight = (p: Pick<Piece, 'width' | 'aspect'>) => p.width * p.aspect;

/**
 * Passe d'un point de la vue (u, v entre 0 et 1, avant rotation) à la page.
 */
export function pieceToPage(p: Piece, u: number, v: number): [number, number] {
  const w = p.width;
  const h = pieceHeight(p);
  const lx = (u - 0.5) * w;
  const ly = (v - 0.5) * h;
  const a = (p.rotation * Math.PI) / 180;
  return [p.x + lx * Math.cos(a) - ly * Math.sin(a), p.y + lx * Math.sin(a) + ly * Math.cos(a)];
}

/** L'inverse : un point de la page, exprimé dans la vue (u, v). */
export function pageToPiece(p: Piece, x: number, y: number): [number, number] {
  const a = (-p.rotation * Math.PI) / 180;
  const dx = x - p.x;
  const dy = y - p.y;
  const lx = dx * Math.cos(a) - dy * Math.sin(a);
  const ly = dx * Math.sin(a) + dy * Math.cos(a);
  return [lx / p.width + 0.5, ly / pieceHeight(p) + 0.5];
}

/** La vue la plus en avant qui se trouve sous ce point de la page (ou -1). */
export function pieceAt(pieces: Piece[], x: number, y: number): number {
  for (let i = pieces.length - 1; i >= 0; i--) {
    const [u, v] = pageToPiece(pieces[i], x, y);
    const [top, right, bottom, left] = pieces[i].crop;
    if (u >= left && u <= 1 - right && v >= top && v <= 1 - bottom) return i;
  }
  return -1;
}

/**
 * Taille en pixels de l'image finale de la page, pour une finesse donnée
 * (points par pouce), sans dépasser ce que la tablette accepte.
 */
export function pagePixels(s: Pick<ComposeSettings, 'paper' | 'landscape'>, dpi: number, maxPixels = 16_000_000): [number, number] {
  const [wmm, hmm] = pageMillimetres(s);
  let w = (wmm / 25.4) * dpi;
  let h = (hmm / 25.4) * dpi;
  const k = Math.min(1, Math.sqrt(maxPixels / (w * h)));
  w = Math.floor(w * k);
  h = Math.floor(h * k);
  return [w, h];
}
