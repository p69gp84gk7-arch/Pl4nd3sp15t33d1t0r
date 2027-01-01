/**
 * Projets : le plan d'une station avec toutes ses modifications.
 * Enregistré automatiquement dans le navigateur, et exportable en fichier.
 */
import { dbDelete, dbGet, dbPut } from '../db';
import type { EditableFeature } from './store';
import type { ViewSettings } from '../ui/viewSection';
import type { StyleSettings } from '../ui/styleSection';

export const PROJECT_FORMAT = 'plan-des-pistes-editor';
export const PROJECT_VERSION = 1;

export interface Project extends GameEdits {
  format: typeof PROJECT_FORMAT;
  version: number;
  stationId: string;
  savedAt: number;
  features: EditableFeature[];
  deletedOsm: string[];
  /** Vue 3D, ambiance, cadrages… (absent dans les projets de l'étape 2). */
  settings?: ViewSettings;
  /** Thème graphique, ombrage, fond de carte (absent avant l'étape 4). */
  style?: StyleSettings;
}

type FromGame = Record<string, unknown>;

/** Ce que le jeu change, et qui voyage avec le plan. */
export interface GameEdits {
  /** Snowparks refaits à la dameuse (relu par game/parkEdit.ts). */
  snowparks?: FromGame;
  /** Canons déplacés et orientés par le nivoculteur, et leurs tas (relu par game/guns.ts). */
  guns?: FromGame;
  /** Carte du jeu : plats, largeur des pistes, canons et ancrages (relu par game/mapEdit.ts). */
  gameMap?: FromGame;
}

export function makeProject(
  stationId: string,
  data: { features: EditableFeature[]; deletedOsm: string[] },
  settings?: ViewSettings,
  style?: StyleSettings,
  edits: GameEdits = {},
): Project {
  const game = Object.fromEntries(Object.entries(edits).filter(([, o]) => o && Object.keys(o).length > 0)) as GameEdits;
  return { format: PROJECT_FORMAT, version: PROJECT_VERSION, stationId, savedAt: Date.now(), ...data, settings, style, ...game };
}

/** Vérifie qu'un fichier ouvert est bien un projet, et le renvoie. */
export function parseProject(text: string): Project {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Ce fichier n'est pas un projet lisible (JSON invalide).");
  }
  const p = data as Partial<Project>;
  if (p?.format !== PROJECT_FORMAT) throw new Error("Ce fichier n'est pas un projet Plan des Pistes Editor.");
  if ((p.version ?? 0) > PROJECT_VERSION)
    throw new Error('Ce projet a été créé avec une version plus récente de l’application.');
  if (!Array.isArray(p.features) || typeof p.stationId !== 'string') throw new Error('Projet incomplet.');
  return { ...p, deletedOsm: p.deletedOsm ?? [] } as Project;
}

export const loadSavedProject = (stationId: string) => dbGet<Project>('projects', stationId);
export const saveProject = (p: Project) => dbPut('projects', p.stationId, p);
export const forgetProject = (stationId: string) => dbDelete('projects', stationId);
