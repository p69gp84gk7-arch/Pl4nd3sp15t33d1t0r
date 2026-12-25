/**
 * L'état d'ouverture des pistes d'une station et son registre.
 *
 * - Enregistré dans le navigateur (IndexedDB) : tout marche sans Internet.
 * - Partagé aussitôt avec les autres onglets / écrans du même appareil (BroadcastChannel).
 * - Envoyé, si on l'a configuré, dans un tableur Google Sheet (registre + état).
 */
import { findStation } from '../stations';
import { dbGet, dbPrefix, dbPut, dbPutMany } from '../db';
import { userKey } from '../auth/space';
import { canWrite, loadSheetConfig, logPayload, saveSheetConfig, type SheetConfig, sheetGet, sheetPost } from './sheet';
import {
  type Domain,
  type EditChange,
  editEntries,
  isTracked,
  emptyOps,
  kindInfo,
  type LogAction,
  type LogEntry,
  newLogId,
  normalizeOps,
  type OpsFeatureLike,
  type OpsState,
  type OpsStatus,
  type OpsTarget,
  opsTargets,
  EXTRA_MAX,
  statusLabel,
  statusOf,
  targetKey,
  trackedTargets,
  type SectorSeed,
} from './status';

const WHO_KEY = 'plan-des-pistes:operateur';
const CHANNEL = 'plan-des-pistes:ops';

const logKey = (e: LogEntry) => `${e.station}/${e.id}`;
const time = (t: number) => (t ? new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');

export class OpsModel {
  station = '';
  state: OpsState = emptyOps();
  /** Toutes les pistes et espaces du domaine qu'on peut suivre. */
  targets: OpsTarget[] = [];
  /** Zone du domaine : ce qui est en dehors (autre station) n'est pas géré. */
  domain: Domain | undefined;
  /** Secteurs préréglés de la station. */
  seeds: SectorSeed[] = [];
  sheet: SheetConfig | undefined = loadSheetConfig();
  /** Où en est l'envoi vers le tableur (texte affiché). */
  syncStatus = '';
  private features: OpsFeatureLike[] = [];
  private listeners = new Set<() => void>();
  private logListeners = new Set<() => void>();
  private syncListeners = new Set<() => void>();
  private channel: BroadcastChannel | undefined;
  private saveTimer: number | undefined;
  private syncTimer: number | undefined;
  private syncing = false;
  private resync = false;

  constructor(readonly readOnly = false) {
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(CHANNEL);
      this.channel.onmessage = (m: MessageEvent<{ station: string; state: unknown; log?: boolean }>) => {
        if (m.data?.station !== this.station) return;
        this.receive(m.data.state);
        if (m.data.log) for (const fn of this.logListeners) fn();
      };
    }
    if (!readOnly) {
      // Nouvel essai régulier si le tableur était injoignable.
      window.setInterval(() => void this.syncNow(), 60_000);
      window.addEventListener('online', () => void this.syncNow());
    }
  }

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }
  onLog(fn: () => void): void {
    this.logListeners.add(fn);
  }
  onSync(fn: () => void): void {
    this.syncListeners.add(fn);
  }
  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get who(): string {
    return localStorage.getItem(userKey(WHO_KEY)) ?? '';
  }
  set who(v: string) {
    localStorage.setItem(userKey(WHO_KEY), v.trim());
  }

  async open(station: string): Promise<void> {
    this.station = station;
    this.domain = findStation(station)?.domain;
    this.seeds = findStation(station)?.sectors ?? [];
    this.state = normalizeOps(await dbGet('ops', station));
    this.targets = opsTargets(this.features, this.domain, this.seeds);
    this.emit();
    for (const fn of this.logListeners) fn();
  }

  /** Recalcule la liste des pistes d'après le plan (après chaque modification dans l'éditeur). */
  setFeatures(features: OpsFeatureLike[]): void {
    this.features = features;
    this.targets = opsTargets(features, this.domain, this.seeds);
    this.emit();
  }

  /** Les pistes suivies : celles de la liste de l'onglet Ouverture et des écrans. */
  get tracked(): OpsTarget[] {
    return trackedTargets(this.state, this.targets);
  }

  isTracked(key: string): boolean {
    const t = this.target(key);
    return !!t && isTracked(this.state, t);
  }

  /** Ajoute une piste au suivi de l'ouverture (sa bulle apparaît) ou l'en retire. */
  setIncluded(key: string, on: boolean): void {
    if (this.readOnly || this.isTracked(key) === on) return;
    const cur = this.state.targets[key] ?? { status: statusOf(this.state, key), since: 0 };
    const next = { ...cur, included: on };
    if (on) delete next.bubble;
    this.state.targets[key] = next;
    const now = Date.now();
    this.touch(now);
    void this.addLog([this.entry(key, on ? 'include' : 'exclude', now, {})]);
  }

  target(key: string): OpsTarget | undefined {
    return this.targets.find((t) => t.key === key);
  }

  /** Un état reçu d'ailleurs (autre onglet, tableur) : on garde le plus récent. */
  /**
   * Reprend l'état des pistes enregistré dans le tableur s'il est plus récent que celui de cet
   * appareil (ouverture faite depuis un autre ordinateur, une tablette…). Lecture publique.
   */
  async pullState(): Promise<boolean> {
    const cfg = this.sheet;
    if (!cfg || this.readOnly || !this.station) return false;
    try {
      const r = await sheetGet(cfg.url, { what: 'state', station: this.station });
      if (typeof r.state !== 'string' || !r.state) return false;
      const s = normalizeOps(JSON.parse(r.state));
      if (s.updated <= this.state.updated) return false;
      this.state = s;
      await dbPut('ops', this.station, this.state);
      this.channel?.postMessage({ station: this.station, state: this.state });
      this.emit();
      return true;
    } catch {
      return false;
    }
  }

  receive(raw: unknown): void {
    const s = normalizeOps(raw);
    if (s.updated < this.state.updated) return;
    this.state = s;
    this.emit();
  }

  // ---------- Modifications ----------

  setStatus(keys: string[], status: OpsStatus, note?: string): void {
    if (this.readOnly) return;
    const now = Date.now();
    const entries: LogEntry[] = [];
    for (const key of keys) {
      const before = statusOf(this.state, key);
      const cur = this.state.targets[key];
      if (before === status && cur) continue;
      this.state.targets[key] = { ...cur, status, since: now };
      entries.push(this.entry(key, 'status', now, { from: before, to: status, ...(note ? { note } : {}) }));
    }
    if (entries.length === 0) return;
    this.touch(now);
    void this.addLog(entries);
  }

  setNote(key: string, note: string): void {
    if (this.readOnly) return;
    const text = note.trim().slice(0, 500);
    const cur = this.state.targets[key] ?? { status: statusOf(this.state, key), since: 0 };
    if ((cur.note ?? '') === text) return;
    const now = Date.now();
    this.state.targets[key] = { ...cur, ...(text ? { note: text } : { note: undefined }) };
    if (!text) delete this.state.targets[key].note;
    this.touch(now);
    void this.addLog([this.entry(key, 'note', now, { from: cur.note ?? '', to: text })]);
  }

  /** Bulle affichée ou non, déplacée (`at`), ou remise à sa place (`at: null`). */
  setBubble(key: string, patch: { bubble?: boolean; at?: [number, number] | null }): void {
    if (this.readOnly) return;
    const cur = this.state.targets[key] ?? { status: statusOf(this.state, key), since: 0 };
    const next = { ...cur };
    if (patch.bubble !== undefined) next.bubble = patch.bubble;
    if (patch.at === null) delete next.at;
    else if (patch.at) next.at = patch.at;
    this.state.targets[key] = next;
    this.touch(Date.now());
  }

  /** Bulle `idx` déplacée (0 = la principale, 1… = les pastilles supplémentaires). */
  moveBubble(key: string, idx: number, at: [number, number]): void {
    if (idx === 0) return this.setBubble(key, { at });
    const cur = this.state.targets[key];
    if (this.readOnly || !cur?.extra?.[idx - 1]) return;
    const extra = [...cur.extra];
    extra[idx - 1] = at;
    this.state.targets[key] = { ...cur, extra };
    this.touch(Date.now());
  }

  /** Ajoute une pastille sur la piste (à l'endroit donné). Faux s'il y en a déjà trop. */
  addExtra(key: string, at: [number, number]): boolean {
    if (this.readOnly) return false;
    const cur = this.state.targets[key] ?? { status: statusOf(this.state, key), since: 0 };
    const extra = [...(cur.extra ?? [])];
    if (extra.length >= EXTRA_MAX) return false;
    extra.push(at);
    this.state.targets[key] = { ...cur, extra };
    this.touch(Date.now());
    return true;
  }

  /** Enlève la dernière pastille supplémentaire (ou toutes avec `all`). */
  removeExtra(key: string, all = false): void {
    const cur = this.state.targets[key];
    if (this.readOnly || !cur?.extra?.length) return;
    const extra = all ? [] : cur.extra.slice(0, -1);
    const next = { ...cur };
    if (extra.length) next.extra = extra;
    else delete next.extra;
    this.state.targets[key] = next;
    this.touch(Date.now());
  }

  /** Nombre de bulles de la piste (la principale et les supplémentaires). */
  bubbleCount(key: string): number {
    return 1 + (this.state.targets[key]?.extra?.length ?? 0);
  }

  /**
   * Une piste a changé de nom dans l'éditeur : son statut, sa remarque et sa bulle la suivent
   * (sauf si le nouveau nom est celui d'une piste déjà suivie : elle rejoint alors cette piste).
   */
  renameKey(oldKey: string, newKey: string): void {
    if (this.readOnly || oldKey === newKey) return;
    const cur = this.state.targets[oldKey];
    if (!cur) return;
    if (!this.state.targets[newKey]) this.state.targets[newKey] = cur;
    delete this.state.targets[oldKey];
    this.touch(Date.now());
  }

  setDisplay(patch: Partial<Pick<OpsState, 'size' | 'liftSize' | 'labels' | 'show'>>): void {
    if (this.readOnly) return;
    Object.assign(this.state, patch);
    this.touch(Date.now());
  }

  /** Inscrit au registre les modifications de pistes faites dans l'éditeur. */
  logEdits(changes: EditChange[]): void {
    if (this.readOnly || !this.station) return;
    const entries = editEntries(changes, {
      station: this.station,
      t: Date.now(),
      who: this.who || undefined,
      followed: (key) => this.isTracked(key),
    });
    // Un tronçon sans nom suivi reçoit un nom : son suivi, son statut et sa bulle le suivent.
    for (const { before, after } of changes) {
      if (!before || !after) continue;
      const kb = targetKey(before.properties);
      const ka = targetKey(after.properties);
      if (kb && ka && kb !== ka && kb.startsWith('id:') && this.state.targets[kb] && !this.state.targets[ka]) this.renameKey(kb, ka);
    }
    if (entries.length) void this.addLog(entries);
  }

  private entry(key: string, action: LogAction, t: number, extra: Partial<LogEntry>): LogEntry {
    const target = this.target(key);
    return {
      id: newLogId(t),
      t,
      station: this.station,
      key,
      name: target?.name ?? key,
      type: target ? kindInfo(target.layer, target.kind).label : '',
      action,
      ...(this.who ? { who: this.who } : {}),
      ...extra,
    };
  }

  private touch(now: number): void {
    this.state.updated = Math.max(now, this.state.updated + 1);
    this.emit();
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.persist(), 300);
  }

  private async persist(log = false): Promise<void> {
    await dbPut('ops', this.station, this.state);
    this.channel?.postMessage({ station: this.station, state: this.state, log });
    this.scheduleSync();
  }

  private async addLog(entries: LogEntry[]): Promise<void> {
    await dbPutMany(
      'ops-log',
      entries.map((e) => [logKey(e), e]),
    );
    for (const fn of this.logListeners) fn();
    window.clearTimeout(this.saveTimer);
    await this.persist(true);
  }

  /** Lignes du registre de la station (les plus anciennes d'abord). */
  entries(): Promise<LogEntry[]> {
    return dbPrefix<LogEntry>('ops-log', `${this.station}/`);
  }

  // ---------- Tableur Google Sheet ----------

  setSheet(cfg: SheetConfig | undefined): void {
    this.sheet = cfg;
    saveSheetConfig(cfg);
    this.setSyncStatus(cfg ? 'Tableur relié.' : '');
    if (cfg) void this.syncNow();
  }

  private setSyncStatus(msg: string): void {
    this.syncStatus = msg;
    for (const fn of this.syncListeners) fn();
  }

  private scheduleSync(): void {
    if (!canWrite(this.sheet) || this.readOnly) return;
    if (this.syncing) {
      this.resync = true;
      return;
    }
    window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(() => void this.syncNow(), 1500);
  }

  /** Envoie au tableur les lignes du registre pas encore envoyées, et l'état actuel. */
  async syncNow(): Promise<boolean> {
    const cfg = this.sheet;
    if (!cfg || this.readOnly || this.syncing || !this.station) return false;
    if (!canWrite(cfg)) {
      this.setSyncStatus('Tableur relié : tapez son mot de passe une fois sur cet appareil pour y envoyer le registre.');
      return false;
    }
    this.syncing = true;
    try {
      const pending = (await this.entries()).filter((e) => !e.synced);
      const table = this.tracked.map((t) => {
        const st = this.state.targets[t.key];
        return {
          name: t.name,
          type: t.kindLabel,
          sector: t.sector ?? '',
          status: statusLabel(statusOf(this.state, t.key), t.family),
          since: time(st?.since ?? 0),
          note: st?.note ?? '',
        };
      });
      await sheetPost(cfg, logPayload(this.station, pending, this.state, table));
      await dbPutMany(
        'ops-log',
        pending.map((e) => [logKey(e), { ...e, synced: true }]),
      );
      this.setSyncStatus(`Tableur à jour (${new Date().toLocaleTimeString('fr-FR')}).`);
      return true;
    } catch (err) {
      const n = (await this.entries()).filter((e) => !e.synced).length;
      this.setSyncStatus(
        `Envoi au tableur impossible pour l’instant (${err instanceof Error ? err.message : String(err)}). ${n} ligne${n > 1 ? 's' : ''} en attente, nouvel essai dans une minute.`,
      );
      return false;
    } finally {
      this.syncing = false;
      if (this.resync) {
        this.resync = false;
        this.scheduleSync();
      }
    }
  }
}
