/**
 * Mise en page d'un écran de diffusion : quels éléments sont affichés (titre, heure,
 * compteurs, liste des pistes, pourcentages d'ouverture, légende), où, à quelle taille,
 * et avec quelles options.
 *
 * La mise en page voyage dans l'adresse de l'écran (paramètre « m », compressé) :
 * l'écran s'affiche pareil sur n'importe quel appareil qui ouvre le lien. Elle est
 * aussi gardée dans ce navigateur, sous le nom de l'écran.
 */
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import type { ListOrder } from './status';

export type BlockId = 'title' | 'clock' | 'counts' | 'percent' | 'list' | 'legend';

export const BLOCK_LABELS: Record<BlockId, string> = {
  title: 'Titre',
  clock: 'Heure et mise à jour',
  counts: 'Nombre de pistes par statut',
  percent: 'Pourcentage d’ouverture',
  list: 'Liste des pistes',
  legend: 'Légende',
};
export const BLOCK_ORDER: BlockId[] = ['title', 'clock', 'counts', 'percent', 'list', 'legend'];

/** Un élément de l'écran : position et taille en % de l'écran, taille du texte. */
export interface Block {
  show: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Taille du texte (1 = normale). */
  scale: number;
}

export interface ScreenLayout {
  version: 1;
  blocks: Record<BlockId, Block>;
  list: {
    order: ListOrder;
    /** Seulement les pistes visibles dans la vue (mise à jour par le bouton). */
    onlyVisible: boolean;
    /** Nombre de colonnes ; 0 = automatique (colonnes et taille du texte ajustées au cadre). */
    columns: number;
    /** Pistes et remontées qu'on a choisi de ne pas lister (leurs clés). */
    hidden: string[];
    notes: boolean;
    /** Familles listées. */
    pistes: boolean;
    remontees: boolean;
    loisirs: boolean;
  };
  percent: { pistes: boolean; remontees: boolean; sectors: boolean };
  legend: { statuses: boolean; difficulties: boolean; lifts: boolean };
}

export const SCALE_MIN = 0.5;
export const COLUMNS_MAX = 6;
export const SCALE_MAX = 3;

export function defaultLayout(withList = true): ScreenLayout {
  return {
    version: 1,
    blocks: {
      title: { show: true, x: 1, y: 1, w: 34, h: 9, scale: 1 },
      counts: { show: true, x: 37, y: 1, w: 30, h: 9, scale: 1 },
      clock: { show: true, x: 84, y: 1, w: 15, h: 9, scale: 1 },
      list: { show: withList, x: 76, y: 12, w: 23, h: 86, scale: 1 },
      percent: { show: true, x: 1, y: 12, w: 22, h: 24, scale: 1 },
      legend: { show: false, x: 5, y: 75, w: 30, h: 23, scale: 1 },
    },
    list: { order: 'secteur', onlyVisible: true, columns: 0, hidden: [], notes: true, pistes: true, remontees: true, loisirs: true },
    percent: { pistes: true, remontees: true, sectors: true },
    legend: { statuses: true, difficulties: true, lifts: true },
  };
}

const clamp = (v: unknown, def: number, min: number, max: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def);

/** Relit une mise en page (adresse, mémoire) en gardant les valeurs par défaut pour ce qui manque. */
export function normalizeLayout(raw: unknown, withList = true): ScreenLayout {
  const d = defaultLayout(withList);
  const r = (raw ?? {}) as Partial<ScreenLayout>;
  for (const id of BLOCK_ORDER) {
    const b = (r.blocks as Partial<Record<BlockId, Partial<Block>>> | undefined)?.[id];
    if (!b || typeof b !== 'object') continue;
    const def = d.blocks[id];
    const w = clamp(b.w, def.w, 5, 100);
    const h = clamp(b.h, def.h, 4, 100);
    d.blocks[id] = {
      show: bool(b.show, def.show),
      w,
      h,
      x: clamp(b.x, def.x, 0, 100 - w),
      y: clamp(b.y, def.y, 0, 100 - h),
      scale: clamp(b.scale, def.scale, SCALE_MIN, SCALE_MAX),
    };
  }
  const l = (r.list ?? {}) as Partial<ScreenLayout['list']>;
  d.list = {
    order: l.order === 'type' ? 'type' : 'secteur',
    onlyVisible: bool(l.onlyVisible, d.list.onlyVisible),
    columns: Math.round(clamp(l.columns, 0, 0, COLUMNS_MAX)),
    hidden: Array.isArray(l.hidden) ? l.hidden.filter((k) => typeof k === 'string' && k.length <= 200).slice(0, 500) : [],
    notes: bool(l.notes, true),
    pistes: bool(l.pistes, true),
    remontees: bool(l.remontees, true),
    loisirs: bool(l.loisirs, true),
  };
  const p = (r.percent ?? {}) as Partial<ScreenLayout['percent']>;
  d.percent = { pistes: bool(p.pistes, true), remontees: bool(p.remontees, true), sectors: bool(p.sectors, true) };
  const g = (r.legend ?? {}) as Partial<ScreenLayout['legend']>;
  d.legend = { statuses: bool(g.statuses, true), difficulties: bool(g.difficulties, true), lifts: bool(g.lifts, true) };
  return d;
}

const b64url = (bytes: Uint8Array): string => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s: string): Uint8Array => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/** Mise en page → texte court pour l'adresse de l'écran. */
export function encodeLayout(l: ScreenLayout): string {
  return b64url(deflateSync(strToU8(JSON.stringify(l)), { level: 9 }));
}

export function decodeLayout(s: string, withList = true): ScreenLayout | undefined {
  try {
    return normalizeLayout(JSON.parse(strFromU8(inflateSync(fromB64url(s)))), withList);
  } catch {
    return undefined;
  }
}

const storeKey = (station: string, name: string) => `plan-des-pistes:ecran:${station}:${name}`;

/** Mise en page gardée dans ce navigateur pour un écran (ou undefined). */
export function loadLayout(station: string, name: string): ScreenLayout | undefined {
  try {
    const raw = localStorage.getItem(storeKey(station, name));
    return raw ? normalizeLayout(JSON.parse(raw)) : undefined;
  } catch {
    return undefined;
  }
}

export function saveLayout(station: string, name: string, l: ScreenLayout | undefined): void {
  if (l) localStorage.setItem(storeKey(station, name), JSON.stringify(l));
  else localStorage.removeItem(storeKey(station, name));
}
