/**
 * Synchronisation automatique du projet avec le tableur Google Sheet : le plan reste le même
 * sur l'ordinateur, la tablette et le téléphone, sans rien importer.
 *
 * Chaque appareil retient la dernière sauvegarde qu'il a envoyée ou reprise (sa « marque »).
 * - La plus récente sauvegarde du tableur est la sienne : il n'envoie que s'il a changé quelque chose.
 * - Elle vient d'un autre appareil : s'il n'a rien changé depuis, il la reprend ; s'il a aussi des
 *   modifications, la plus récente gagne, et l'autre version reste dans les sauvegardes du tableur.
 */
import { userKey } from '../auth/space';
import { backupTime, type SheetBackup } from './sheet';

export interface SyncMark {
  /** Identifiant de la dernière sauvegarde envoyée ou reprise par cet appareil. */
  id: string;
  /** Date d'enregistrement du projet de cet appareil à ce moment-là (ms). */
  at: number;
}

export type SyncAction =
  /** Rien à faire. */
  | 'none'
  /** Envoyer le projet de cet appareil. */
  | 'upload'
  /** Reprendre la sauvegarde du tableur. */
  | 'download'
  /** Mettre de côté le projet de cet appareil dans le tableur, puis reprendre la sauvegarde plus récente. */
  | 'upload-then-download';

/** Marge pour les horloges et les enregistrements faits juste après une synchronisation. */
const SLACK = 2000;

/** Sans accès à l'Éditeur, on ne fait que lire : reprendre le plan du tableur quand il a changé. */
export const readerDecision = (newest: SheetBackup | undefined, localSavedAt: number | undefined, mark: SyncMark | undefined): SyncAction =>
  newest && (localSavedAt === undefined || newest.id !== mark?.id) ? 'download' : 'none';

/** Le plan de cet appareil a-t-il changé depuis son dernier accord avec le tableur ? */
export const changedHere = (localSavedAt: number | undefined, mark: SyncMark | undefined): boolean =>
  localSavedAt !== undefined && (!mark || localSavedAt > mark.at + SLACK);

export function syncDecision(newest: SheetBackup | undefined, localSavedAt: number | undefined, mark: SyncMark | undefined): SyncAction {
  if (!newest) return localSavedAt ? 'upload' : 'none';
  const changed = changedHere(localSavedAt, mark);
  if (mark && newest.id === mark.id) return changed ? 'upload' : 'none';
  if (localSavedAt === undefined || !changed) return 'download';
  return backupTime(newest.id) > localSavedAt ? 'upload-then-download' : 'upload';
}

const KEY = (station: string) => userKey(`plan-des-pistes:synchro:${station}`);

export function readMark(station: string): SyncMark | undefined {
  try {
    const m = JSON.parse(localStorage.getItem(KEY(station)) ?? 'null') as SyncMark | null;
    return m && typeof m.id === 'string' && typeof m.at === 'number' ? m : undefined;
  } catch {
    return undefined;
  }
}

export function writeMark(station: string, mark: SyncMark): void {
  localStorage.setItem(KEY(station), JSON.stringify(mark));
}
