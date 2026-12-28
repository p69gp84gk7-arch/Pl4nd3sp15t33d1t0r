/**
 * Le registre gardé dans un fichier CSV, pour ne rien perdre sans réseau : les colonnes du
 * tableur, plus « Envoyé au tableur » (oui / non) et le repère de la piste. On peut reprendre ce
 * fichier sur cet appareil ou sur un autre : les lignes qui manquent sont ajoutées, puis envoyées.
 */
import { parseCsv, toCsv } from './csv';
import { ACTION_LABELS, isStatus, LOG_COLUMNS, type LogAction, type LogEntry, logRow, type OpsState, type OpsStatus, type OpsTarget, STATUSES, statusOf } from './status';

export const SENT_COLUMN = 'Envoyé au tableur';
const KEY_COLUMN = 'Repère';

export function logToBackup(entries: LogEntry[]): string {
  const rows = [...entries].sort((a, b) => a.t - b.t).map((e) => [...logRow(e), e.synced ? 'oui' : 'non', e.key]);
  return toCsv([[...LOG_COLUMNS, SENT_COLUMN, KEY_COLUMN], ...rows]);
}

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, "'")
    .trim()
    .toLowerCase();
const actionOf = new Map(Object.entries(ACTION_LABELS).map(([id, label]) => [plain(label), id as LogAction]));
const statusIds = new Map(Object.entries(STATUSES).map(([id, s]) => [plain(s.label), id as OpsStatus]));
/** L'identifiant d'une ligne commence par sa date exacte (voir `newLogId`). */
const ID = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)-[a-z0-9]*$/;

export interface BackupLog {
  entries: LogEntry[];
  /** Lignes illisibles (sans identifiant, action inconnue…), laissées de côté. */
  skipped: number;
}

/** Relit un registre en CSV. Lance une erreur si ce n'est pas un registre. */
export function readLogBackup(text: string): BackupLog {
  const [head = [], ...rows] = parseCsv(text);
  const at = new Map(head.map((h, i) => [plain(h), i]));
  const col = (name: string) => at.get(plain(name)) ?? -1;
  const need = ['Station', 'Piste', 'Action', 'Identifiant'];
  if (need.some((n) => col(n) < 0)) throw new Error('Ce fichier n’est pas un registre des pistes (colonnes « Station », « Piste », « Action » et « Identifiant »).');
  const entries: LogEntry[] = [];
  let skipped = 0;
  for (const r of rows) {
    const get = (name: string) => (col(name) < 0 ? '' : (r[col(name)] ?? '').trim());
    const id = get('Identifiant');
    const t = Date.parse(ID.exec(id)?.[1] ?? '');
    const action = actionOf.get(plain(get('Action')));
    let from: string | undefined = get('Avant');
    let to: string | undefined = get('Après');
    if (action === 'status') {
      from = statusIds.get(plain(from));
      to = statusIds.get(plain(to));
    }
    if (!Number.isFinite(t) || !action || !get('Station') || !get('Piste') || (action === 'status' && !to)) {
      skipped++;
      continue;
    }
    const name = get('Piste');
    entries.push({
      id,
      t,
      station: get('Station'),
      key: get(KEY_COLUMN),
      name,
      type: get('Type'),
      action,
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(get('Remarque') ? { note: get('Remarque') } : {}),
      ...(get('Opérateur') ? { who: get('Opérateur') } : {}),
      ...(plain(get(SENT_COLUMN)) === 'oui' ? { synced: true } : {}),
    });
  }
  return { entries, skipped };
}

/** La piste d'une ligne sans repère : celle qui porte ce nom. */
export function withKey(e: LogEntry, targets: OpsTarget[]): LogEntry {
  if (e.key) return e;
  const same = targets.filter((t) => plain(t.name) === plain(e.name));
  return { ...e, key: (same.find((t) => plain(t.kindLabel) === plain(e.type)) ?? same[0])?.key ?? e.name };
}

/**
 * L'état des pistes après des lignes de registre reprises d'un fichier : chaque statut plus récent
 * que celui de cet appareil est appliqué. Renvoie undefined si rien ne change.
 */
export function replayLog(state: OpsState, entries: LogEntry[]): OpsState | undefined {
  const targets = { ...state.targets };
  let updated = state.updated;
  let changed = false;
  for (const e of [...entries].sort((a, b) => a.t - b.t)) {
    if (e.action !== 'status' || !e.key || !isStatus(e.to)) continue;
    const cur = targets[e.key];
    if (cur && cur.since >= e.t) continue;
    changed ||= statusOf(state, e.key) !== e.to || cur?.since !== e.t;
    targets[e.key] = { ...cur, status: e.to, since: e.t };
    updated = Math.max(updated, e.t);
  }
  return changed ? { ...state, targets, updated } : undefined;
}
