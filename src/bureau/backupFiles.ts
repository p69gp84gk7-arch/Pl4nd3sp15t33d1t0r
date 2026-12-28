/**
 * Les fichiers de sauvegarde de la version Windows : le registre (un CSV par mois), l'état des
 * pistes, les sorties et le plan, réécrits à chaque changement, avec ou sans réseau.
 *
 * Le registre en CSV sert aussi de secours : les lignes qui n'y sont que dans le fichier (mémoire de
 * l'appareil effacée, fichier venu d'un autre PC) sont reprises, puis envoyées au tableur.
 */
import { decodeCsv, toCsv } from '../ops/csv';
import { logToBackup } from '../ops/logBackup';
import type { LogEntry } from '../ops/status';
import type { SyncedSession } from '../tracker/trackSync';
import { trackRow } from '../tracker/trackSync';
import type { Bureau } from './bridge';

const two = (n: number) => String(n).padStart(2, '0');
export const monthOf = (t: number) => `${new Date(t).getFullYear()}-${two(new Date(t).getMonth() + 1)}`;
export const dayOf = (t: number) => `${monthOf(t)}-${two(new Date(t).getDate())}`;

const LOG_FILE = /^registre-(.+)-\d{4}-\d\d\.csv$/;

export type StateRow = { name: string; type: string; sector: string; status: string; since: string; note: string };

/** Les fichiers du registre : un par mois. */
export function logFiles(station: string, entries: LogEntry[]): Map<string, string> {
  const months = new Map<string, LogEntry[]>();
  for (const e of entries) {
    const m = monthOf(e.t);
    const list = months.get(m);
    if (list) list.push(e);
    else months.set(m, [e]);
  }
  return new Map([...months].map(([m, list]) => [`registre-${station}-${m}.csv`, logToBackup(list)]));
}

export const stateCsv = (rows: StateRow[]): string =>
  toCsv([['Nom', 'Type', 'Secteur', 'Statut', 'Depuis', 'Remarque'], ...rows.map((r) => [r.name, r.type, r.sector, r.status, r.since, r.note])]);

export function tracksCsv(sessions: SyncedSession[]): string {
  const rows = [...sessions]
    .sort((a, b) => a.start - b.start)
    .map((s) => {
      const r = trackRow(s);
      return [r.start, r.end, r.station, r.duration, r.km, r.down, r.runs, r.pistes, r.maxSpeed, s.synced ? 'oui' : 'non', r.id];
    });
  return toCsv([['Début', 'Fin', 'Station', 'Durée', 'Km skiés', 'Descente (m)', 'Descentes', 'Pistes', 'Vitesse max (km/h)', 'Envoyée au tableur', 'Identifiant'], ...rows]);
}

type Files = Pick<Bureau, 'save' | 'read' | 'list'>;

/** Les fichiers d'un utilisateur, rangés dans un dossier à son nom. */
export function inFolder(b: Files, folder: string): Files {
  if (!folder) return b;
  const dir = `${folder}/`;
  return {
    save: (name, content) => b.save(dir + name, content),
    read: (name) => b.read(dir + name),
    list: async () => (await b.list()).filter((n) => n.startsWith(dir)).map((n) => n.slice(dir.length)),
  };
}

export interface BackupSource {
  station(): string;
  entries(): Promise<LogEntry[]>;
  /** Reprend un registre (les lignes déjà connues sont ignorées). */
  importLog(csv: string): Promise<{ added: number }>;
  state(): StateRow[];
  tracks(): Promise<SyncedSession[]>;
  /** Le projet, comme dans « Enregistrer dans un fichier » (undefined : pas de plan à garder). */
  plan(): string | undefined;
}

export type Part = 'log' | 'state' | 'tracks' | 'plan';
/** Attente avant d'écrire, pour ne pas réécrire dix fois le même fichier pendant qu'on travaille. */
const WAIT: Record<Part, number> = { log: 400, state: 1500, tracks: 1500, plan: 5000 };
const RETRY = 20_000;

export class BackupFiles {
  /** Dernier enregistrement réussi. */
  savedAt: number | undefined;
  /** Fichiers ouverts dans Excel, à refaire dès qu'ils sont fermés. */
  busy = new Set<string>();
  error = '';
  private dirty = new Set<Part>();
  private due = Infinity;
  private timer: number | undefined;
  private written = new Map<string, string>();
  private work: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();

  constructor(
    private bureau: Files,
    private src: BackupSource,
  ) {}

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  touch(...parts: Part[]): void {
    for (const p of parts) {
      this.dirty.add(p);
      this.schedule(WAIT[p]);
    }
  }

  private schedule(wait: number): void {
    const due = Date.now() + wait;
    if (due >= this.due) return;
    this.due = due;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), wait) as unknown as number;
  }

  /** Écrit tout de suite ce qui a changé. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.due = Infinity;
    const parts = new Set(this.dirty);
    this.dirty.clear();
    this.work = this.work.then(() => this.write(parts)).catch((err: unknown) => {
      this.error = err instanceof Error ? err.message : String(err);
      for (const p of parts) this.dirty.add(p);
      this.schedule(RETRY);
    });
    return this.work.finally(() => {
      for (const fn of this.listeners) fn();
    });
  }

  /** À l'ouverture : reprend les lignes du registre que cet appareil n'a pas (ou plus). */
  async restore(): Promise<number> {
    let added = 0;
    for (const name of await this.bureau.list()) {
      if (LOG_FILE.exec(name)?.[1] === this.src.station()) added += await this.takeBack(name);
    }
    return added;
  }

  private async takeBack(name: string): Promise<number> {
    const bytes = await this.bureau.read(name);
    if (!bytes) return 0;
    const text = decodeCsv(bytes);
    if (text === this.written.get(name)) return 0;
    try {
      return (await this.src.importLog(text)).added;
    } catch {
      // Le fichier a été abîmé ou n'est pas un registre : il sera réécrit.
      return 0;
    }
  }

  private async write(parts: Set<Part>): Promise<void> {
    this.error = '';
    const station = this.src.station();
    if (!station) return;
    if (parts.has('log')) {
      // Le fichier a pu recevoir des lignes d'un autre PC (dossier partagé) : on les garde.
      for (const name of logFiles(station, await this.src.entries()).keys()) await this.takeBack(name);
      for (const [name, text] of logFiles(station, await this.src.entries())) await this.put(name, text, 'log');
    }
    if (parts.has('state')) {
      const rows = this.src.state();
      if (rows.length) await this.put(`etat-des-pistes-${station}.csv`, stateCsv(rows), 'state');
    }
    if (parts.has('tracks')) {
      const list = await this.src.tracks();
      if (list.length) await this.put('sorties.csv', tracksCsv(list), 'tracks');
    }
    if (parts.has('plan')) {
      const plan = this.src.plan();
      if (plan) {
        await this.put(`plan-${station}.json`, plan, 'plan');
        await this.put(`plans/plan-${station}-${dayOf(Date.now())}.json`, plan, 'plan');
      }
    }
  }

  private async put(name: string, text: string, part: Part): Promise<void> {
    if (this.written.get(name) === text) return;
    const r = await this.bureau.save(name, text);
    if (r.ok) {
      this.written.set(name, text);
      this.busy.delete(name);
      this.savedAt = Date.now();
      return;
    }
    if (r.busy) this.busy.add(name);
    else this.error = r.error ?? 'enregistrement impossible';
    this.dirty.add(part);
    this.schedule(RETRY);
  }
}
