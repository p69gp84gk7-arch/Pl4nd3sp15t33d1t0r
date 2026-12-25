/**
 * Enregistrement d'une sortie avec le GPS du téléphone.
 *
 * Les points sont gardés dans le navigateur au fur et à mesure (toutes les 15 secondes) :
 * si la page se recharge, la sortie en cours se retrouve en pause, prête à reprendre.
 * L'écran reste allumé pendant l'enregistrement (sinon le navigateur coupe le GPS).
 */
import { userKey } from '../auth/space';
import { dbDelete, dbGet, dbPrefix, dbPut } from '../db';
import type { TrackPoint, TrackSession } from './track';

export type RecState = 'idle' | 'recording' | 'paused';

const CURRENT_KEY = 'plan-des-pistes:traqueur:en-cours';
const AWAKE_KEY = 'plan-des-pistes:traqueur:ecran-allume';
export const TRACK_PREFIX = 'sortie-';
/** Une sortie commencée sur cet appareil n'est pas terminée (même après avoir rechargé la page). */
export const trackUnderWay = (): boolean => !!localStorage.getItem(userKey(CURRENT_KEY));
const SAVE_MS = 15_000;

/** Résumé d'une sortie terminée (pour la liste des sorties). */
export interface TrackSummary {
  distanceSki: number;
  downSki: number;
  runs: number;
  pistes: number;
  maxSpeed: number;
  duration: number;
}

export type StoredSession = TrackSession & { summary?: TrackSummary };

interface WakeLockLike {
  release(): Promise<void>;
}

/** Minutes sans aucun point GPS au retour sur la page (0 si c'est moins d'une minute). */
export const lostMinutes = (lastPoint: number, now: number): number => {
  const m = (now - lastPoint) / 60_000;
  return m < 1 ? 0 : Math.round(m);
};

export class Recorder {
  session: StoredSession | undefined;
  state: RecState = 'idle';
  /** Message sur l'état du GPS (précision, erreur…). */
  gps = '';
  gpsOk = false;
  /** À dire au retour d'une mise en veille (reste affiché jusqu'à la pause ou la fin). */
  notice = '';
  private watchId: number | undefined;
  private wake: WakeLockLike | undefined;
  private saveTimer: number | undefined;
  private listeners = new Set<() => void>();

  constructor(private geo: Geolocation | undefined = typeof navigator !== 'undefined' ? navigator.geolocation : undefined) {
    document.addEventListener('visibilitychange', () => {
      if (this.state !== 'recording') return;
      if (document.visibilityState === 'hidden') {
        // Page cachée ou téléphone verrouillé : on garde tout de suite ce qui est enregistré.
        void this.save();
        return;
      }
      void this.keepScreenOn();
      this.wakeUp();
    });
  }

  /** Retour sur la page : si le téléphone a coupé le GPS, on le dit et on relance l'écoute. */
  private wakeUp(): void {
    const last = this.session?.points[this.session.points.length - 1];
    const gap = last ? lostMinutes(last.t, Date.now()) : 0;
    if (!gap) return;
    if (this.watchId !== undefined) this.geo?.clearWatch(this.watchId);
    // Nouveau morceau : on n'invente pas de trait tout droit pendant l'absence.
    this.watch(this.segment());
    this.notice = `Le téléphone a coupé le GPS pendant ${gap} min (écran verrouillé ou autre application). L’enregistrement a repris.`;
    this.emit();
  }

  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }
  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  get keepAwake(): boolean {
    return localStorage.getItem(AWAKE_KEY) !== 'non';
  }
  set keepAwake(on: boolean) {
    localStorage.setItem(AWAKE_KEY, on ? 'oui' : 'non');
    if (on && this.state === 'recording') void this.keepScreenOn();
    if (!on) void this.releaseScreen();
  }

  /** Retrouve une sortie restée en cours (page rechargée) : elle revient en pause. */
  async restore(): Promise<void> {
    const id = localStorage.getItem(userKey(CURRENT_KEY));
    if (!id) return;
    const s = await dbGet<StoredSession>('tracks', id);
    if (!s || s.end) {
      localStorage.removeItem(userKey(CURRENT_KEY));
      return;
    }
    this.session = s;
    this.state = 'paused';
    this.emit();
  }

  /** Démarre une nouvelle sortie. */
  start(station?: string): void {
    if (this.state !== 'idle') return;
    const now = Date.now();
    this.session = { id: `${TRACK_PREFIX}${now}`, start: now, points: [], ...(station ? { station } : {}) };
    localStorage.setItem(userKey(CURRENT_KEY), this.session.id);
    this.listen();
  }

  pause(): void {
    if (this.state !== 'recording') return;
    this.unlisten();
    this.state = 'paused';
    void this.save();
    this.emit();
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.listen();
  }

  /** Termine la sortie et l'enregistre (avec son résumé). */
  async stop(summary?: TrackSummary): Promise<StoredSession | undefined> {
    if (this.state === 'idle' || !this.session) return undefined;
    this.unlisten();
    const s = this.session;
    s.end = s.points[s.points.length - 1]?.t ?? Date.now();
    if (summary) s.summary = summary;
    await this.save();
    localStorage.removeItem(userKey(CURRENT_KEY));
    this.session = undefined;
    this.state = 'idle';
    this.gps = '';
    this.emit();
    return s;
  }

  /** Abandonne la sortie en cours sans la garder. */
  async discard(): Promise<void> {
    if (!this.session) return;
    this.unlisten();
    await dbDelete('tracks', this.session.id);
    localStorage.removeItem(userKey(CURRENT_KEY));
    this.session = undefined;
    this.state = 'idle';
    this.gps = '';
    this.emit();
  }

  /** Ajoute un point (utilisé aussi par les essais automatiques). */
  addPoint(p: TrackPoint): void {
    if (!this.session || this.state !== 'recording') return;
    this.session.points.push(p);
    this.emit();
  }

  private segment(): number {
    const last = this.session?.points[this.session.points.length - 1];
    return last ? (last.s ?? 0) + 1 : 0;
  }

  private listen(): void {
    if (!this.geo) {
      this.gps = 'Cet appareil ne donne pas sa position (pas de GPS accessible au navigateur).';
      this.gpsOk = false;
      this.state = 'paused';
      this.emit();
      return;
    }
    // Après une pause, nouveau morceau : pas de trait entre la pause et la reprise.
    const seg = this.segment();
    this.state = 'recording';
    this.gps = 'Recherche du signal GPS…';
    this.gpsOk = false;
    this.watch(seg);
    window.clearInterval(this.saveTimer);
    this.saveTimer = window.setInterval(() => void this.save(), SAVE_MS);
    void this.keepScreenOn();
    this.emit();
  }

  private watch(seg: number): void {
    this.watchId = this.geo?.watchPosition(
      (pos) => {
        const c = pos.coords;
        this.gpsOk = c.accuracy <= 50;
        this.gps = this.gpsOk ? `GPS : précision ${Math.round(c.accuracy)} m` : `GPS imprécis (${Math.round(c.accuracy)} m) : à découvert, ça s'améliore`;
        this.addPoint({
          t: pos.timestamp || Date.now(),
          lng: c.longitude,
          lat: c.latitude,
          ...(c.altitude !== null && Number.isFinite(c.altitude) ? { alt: Math.round(c.altitude * 10) / 10 } : {}),
          acc: Math.round(c.accuracy),
          s: seg,
        });
      },
      (err) => {
        this.gpsOk = false;
        if (err.code === err.PERMISSION_DENIED) {
          this.gps =
            'Le téléphone refuse de donner la position à la page. Autorisez la localisation pour ce site (réglages du navigateur), puis touchez « Reprendre ».';
          this.pause();
        } else if (err.code === err.POSITION_UNAVAILABLE) this.gps = 'Position introuvable pour l’instant (GPS coupé ou pas de signal).';
        else this.gps = 'Le GPS met du temps à répondre…';
        this.emit();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
    );
  }

  private unlisten(): void {
    this.notice = '';
    if (this.watchId !== undefined) this.geo?.clearWatch(this.watchId);
    this.watchId = undefined;
    window.clearInterval(this.saveTimer);
    void this.releaseScreen();
  }

  private async keepScreenOn(): Promise<void> {
    if (!this.keepAwake || this.wake) return;
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<WakeLockLike> } }).wakeLock;
    try {
      this.wake = await wl?.request('screen');
      // Le navigateur relâche l'écran quand la page est cachée : on le redemandera au retour.
      (this.wake as unknown as EventTarget | undefined)?.addEventListener?.('release', () => (this.wake = undefined));
    } catch {
      this.wake = undefined;
    }
  }

  private async releaseScreen(): Promise<void> {
    const w = this.wake;
    this.wake = undefined;
    try {
      await w?.release();
    } catch {
      // déjà relâché
    }
  }

  private async save(): Promise<void> {
    if (this.session) await dbPut('tracks', this.session.id, this.session);
  }
}

/** Les sorties enregistrées, de la plus récente à la plus ancienne. */
export async function listSessions(): Promise<StoredSession[]> {
  const all = await dbPrefix<StoredSession>('tracks', TRACK_PREFIX);
  return all.filter((s) => s.end).sort((a, b) => b.start - a.start);
}

export const deleteSession = (id: string): Promise<void> => dbDelete('tracks', id);
