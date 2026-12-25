/**
 * Les sorties du Traqueur gardées aussi dans le tableur Google Sheet (onglet « Sorties ») :
 * une sortie terminée part dès qu'on appuie sur « Terminer », et on la retrouve sur les
 * autres appareils. Une sortie supprimée l'est aussi dans le tableur (et ailleurs ensuite).
 */
import { userKey } from '../auth/space';
import { dbGet, dbPut } from '../db';
import type { SheetTrackRow } from '../ops/sheet';
import { deleteSession, listSessions, type StoredSession } from './recorder';
import { formatDuration } from './track';

const GONE_KEY = 'plan-des-pistes:traqueur:supprimees';

/** Sortie de cet appareil, avec la marque « déjà dans le tableur ». */
export type SyncedSession = StoredSession & { synced?: boolean };

export interface TrackSyncPlan {
  /** Sorties de cet appareil à envoyer. */
  upload: string[];
  /** Sorties du tableur à reprendre sur cet appareil. */
  download: string[];
  /** Sorties supprimées sur un autre appareil : on les enlève ici. */
  removeLocal: string[];
  /** Sorties supprimées ici : on les enlève du tableur. */
  removeRemote: string[];
  /** Déjà dans le tableur, pas encore marquées comme telles. */
  markSynced: string[];
}

/** Ce qu'il faut faire pour que cet appareil et le tableur aient les mêmes sorties. */
export function trackSyncPlan(local: { id: string; synced?: boolean }[], remote: string[], gone: string[]): TrackSyncPlan {
  const there = new Set(remote);
  const here = new Set(local.map((s) => s.id));
  const removed = new Set(gone);
  const plan: TrackSyncPlan = { upload: [], download: [], removeLocal: [], removeRemote: [], markSynced: [] };
  for (const s of local) {
    if (there.has(s.id)) {
      if (!s.synced) plan.markSynced.push(s.id);
    } else if (s.synced) plan.removeLocal.push(s.id);
    else plan.upload.push(s.id);
  }
  for (const id of remote) {
    if (removed.has(id)) plan.removeRemote.push(id);
    else if (!here.has(id)) plan.download.push(id);
  }
  return plan;
}

const two = (n: number) => String(n).padStart(2, '0');
const stamp = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
};

/** La ligne lisible de l'onglet « Sorties ». */
export function trackRow(s: StoredSession): SheetTrackRow {
  const start = Math.min(s.start, s.points[0]?.t ?? s.start);
  const sum = s.summary;
  return {
    id: s.id,
    start: stamp(start),
    end: stamp(s.end ?? start),
    station: s.station ?? '',
    duration: sum ? formatDuration(sum.duration) : '',
    km: sum ? (sum.distanceSki / 1000).toFixed(1).replace('.', ',') : '',
    down: sum ? String(sum.downSki) : '',
    runs: sum ? String(sum.runs) : '',
    pistes: sum ? String(sum.pistes) : '',
    maxSpeed: sum ? String(sum.maxSpeed) : '',
    points: String(s.points.length),
  };
}

// ---------- Sorties supprimées ici, pas encore dans le tableur ----------

export function goneTracks(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(userKey(GONE_KEY)) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function setGone(ids: string[]): void {
  if (ids.length) localStorage.setItem(userKey(GONE_KEY), JSON.stringify([...new Set(ids)].slice(-500)));
  else localStorage.removeItem(userKey(GONE_KEY));
}

/** Supprime une sortie sur cet appareil ; elle le sera dans le tableur à la prochaine liaison. */
export async function removeTrack(id: string): Promise<void> {
  const s = await dbGet<SyncedSession>('tracks', id);
  await deleteSession(id);
  if (s?.synced) setGone([...goneTracks(), id]);
}

// ---------- Mise d'accord avec le tableur ----------

export interface TrackSheet {
  list(): Promise<string[]>;
  put(row: SheetTrackRow, session: StoredSession): Promise<void>;
  get(id: string): Promise<unknown>;
  remove(id: string): Promise<void>;
}

/** Une sortie lue dans le tableur est-elle bien une sortie ? */
function isSession(v: unknown): v is StoredSession {
  const s = v as Partial<StoredSession> | null;
  return !!s && typeof s.id === 'string' && typeof s.start === 'number' && Array.isArray(s.points);
}

/**
 * Envoie les sorties nouvelles, reprend celles des autres appareils, applique les suppressions.
 * Renvoie le nombre de sorties reprises ou enlevées sur cet appareil (pour rafraîchir la liste).
 */
export async function syncTracks(sheet: TrackSheet): Promise<{ sent: number; changedHere: number }> {
  const local = (await listSessions()) as SyncedSession[];
  const gone = goneTracks();
  const plan = trackSyncPlan(local, await sheet.list(), gone);
  let sent = 0;
  let changedHere = 0;
  const byId = new Map(local.map((s) => [s.id, s]));
  for (const id of plan.removeRemote) await sheet.remove(id);
  // Les suppressions notées avant cette mise d'accord sont faites (ou la sortie n'était plus dans le tableur).
  setGone(goneTracks().filter((id) => !gone.includes(id)));
  for (const id of plan.upload) {
    const s = byId.get(id)!;
    const { synced: _, ...plain } = s;
    await sheet.put(trackRow(plain), plain);
    await dbPut('tracks', id, { ...plain, synced: true });
    sent++;
  }
  for (const id of plan.markSynced) await dbPut('tracks', id, { ...byId.get(id)!, synced: true });
  for (const id of plan.removeLocal) {
    await deleteSession(id);
    changedHere++;
  }
  for (const id of plan.download) {
    const s = await sheet.get(id);
    if (!isSession(s) || s.id !== id) continue;
    await dbPut('tracks', id, { ...s, synced: true });
    changedHere++;
  }
  return { sent, changedHere };
}
