/**
 * Onglet « Traqueur » : enregistrer sa sortie à ski avec le GPS du téléphone et voir
 * ses statistiques (vitesse, dénivelé, descentes, pistes par couleur, domaine skié),
 * en direct et pour les sorties passées.
 */
import { LIFT_GROUPS, LIFT_TYPES, liftGroupOf, PISTE_DIFFICULTIES } from '../osm/categories';
import { button, el } from '../ui/dom';
import { glyphNode, icon, type IconName } from '../ui/glyphs';
import { SubTabs } from '../ui/subTabs';
import { listSessions, Recorder, type StoredSession, type TrackSummary } from './recorder';
import { removeTrack } from './trackSync';
import { Replay } from './replay';
import { formatDistance, formatDuration, timeline, toGpx, type TrackPlan, type TrackStats, trackStats } from './track';
import type { TrackLayer } from './trackLayer';

export interface TrackerDeps {
  layer: TrackLayer;
  /** Les pistes et remontées du domaine (pour reconnaître les descentes). */
  plan(): TrackPlan;
  stationId(): string;
  /** Une sortie a été terminée ou supprimée (pour l'envoyer au tableur). */
  sessionsChanged?(): void;
}

const FOLLOW_KEY = 'plan-des-pistes:traqueur:suivre';
const LIVE_MS = 2000;
/** En mode poche, les chiffres ne sont refaits que toutes les 20 secondes : le processeur se repose. */
const POCKET_MS = 20_000;
/** Après ce temps, le mode poche n'affiche plus rien : écran entièrement noir. */
const POCKET_DARK_MS = 6000;

const nf = (n: number, d = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d });
const dayLabel = (t: number) => new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
/** Début réel d'une sortie : son premier point GPS (ou l'appui sur « Démarrer »). */
const startOf = (s: StoredSession) => Math.min(s.start, s.points[0]?.t ?? s.start);
const hhmm = (t: number) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Couleurs de piste comptées, dans l'ordre (l'espace débutant compte comme une verte). */
const KINDS = ['verte', 'bleue', 'rouge', 'noire'] as const;

export const summaryOf = (st: TrackStats): TrackSummary => ({
  distanceSki: Math.round(st.distanceSki),
  downSki: Math.round(st.downSki),
  runs: st.runs,
  pistes: st.pistes.length,
  maxSpeed: Math.round(st.maxSpeed),
  duration: st.duration,
});

function tile(glyph: IconName, label: string, value: string, cls = ''): HTMLElement {
  return el('div', { class: `trk-tile ${cls}` }, el('span', { class: 'trk-tile-label' }, icon(glyph, 15), ` ${label}`), el('strong', {}, value));
}

/** Les statistiques d'une sortie : tuiles, couleurs de piste, listes des pistes et remontées. */
export function statsView(st: TrackStats, live: boolean): HTMLElement {
  const byKind = { ...st.byKind };
  byKind.verte = (byKind.verte ?? 0) + (byKind.debutant ?? 0);
  const tiles = el(
    'div',
    { class: 'trk-tiles' },
    live ? tile('gauge', 'Vitesse', `${nf(st.speed)} km/h`, 'big') : '',
    tile('gauge', 'Vitesse max', `${nf(st.maxSpeed)} km/h`, live ? '' : 'big'),
    tile('trending-down', 'Dénivelé skié', `${nf(st.downSki)} m`, 'big'),
    tile('trending-up', 'Dénivelé monté', `${nf(st.up)} m`),
    tile('route', 'Distance à ski', formatDistance(st.distanceSki)),
    tile('mountain-snow', 'Descentes', nf(st.runs)),
    tile('cable-car', 'Remontées', nf(st.liftRides)),
    tile('map', 'Domaine skié', `${nf(st.coverage, 1)} %`),
    tile('timer', 'Durée', formatDuration(st.duration)),
    tile('timer', 'En mouvement', formatDuration(st.moving)),
    tile('gauge', 'Moyenne à ski', `${nf(st.avgSkiSpeed)} km/h`),
    tile('mountain', live ? 'Altitude' : 'Altitude max', st.altNow !== undefined || st.altMax !== undefined ? `${nf((live ? st.altNow : st.altMax) ?? 0)} m` : '—'),
  );
  const kinds = el(
    'div',
    { class: 'trk-kinds', title: 'Nombre de pistes différentes skiées, par couleur' },
    el('span', { class: 'trk-kinds-total' }, `${st.pistes.length} piste${st.pistes.length > 1 ? 's' : ''}`),
    ...KINDS.map((k) =>
      el('span', { class: 'trk-kind' }, el('i', { style: `background:${PISTE_DIFFICULTIES[k].color}` }), `${byKind[k] ?? 0} ${PISTE_DIFFICULTIES[k].label.toLowerCase()}${(byKind[k] ?? 0) > 1 ? 's' : ''}`),
    ),
  );
  const pistes = st.pistes.length
    ? el(
        'details',
        { class: 'trk-list', ...(live ? {} : { open: '' }) },
        el('summary', {}, 'Pistes skiées'),
        ...st.pistes.map((p) =>
          el(
            'div',
            { class: 'trk-row' },
            el('i', { class: 'trk-dot', style: `background:${PISTE_DIFFICULTIES[p.kind as keyof typeof PISTE_DIFFICULTIES]?.color ?? '#888'}` }),
            el('span', {}, p.name),
            el('small', {}, `${p.runs} descente${p.runs > 1 ? 's' : ''}`),
          ),
        ),
      )
    : '';
  const lifts = st.lifts.length
    ? el(
        'details',
        { class: 'trk-list' },
        el('summary', {}, 'Remontées prises'),
        ...st.lifts.map((l) =>
          el(
            'div',
            { class: 'trk-row' },
            glyphNode(LIFT_GROUPS[liftGroupOf(l.kind)].icon, 16),
            el('span', {}, l.name),
            el('small', {}, `${l.rides} fois · ${(LIFT_TYPES as Record<string, { label: string }>)[l.kind]?.label ?? ''}`),
          ),
        ),
      )
    : '';
  return el('div', { class: 'trk-stats' }, tiles, kinds, pistes, lifts);
}

export class TrackerPanel {
  readonly tabs = new SubTabs('Rubriques du traqueur', 'plan-des-pistes:rubrique-traqueur');
  readonly recorder = new Recorder();
  private active = false;
  private controls = el('div', { class: 'trk-controls' });
  private gps = el('p', { class: 'trk-gps' });
  private notice = el('p', { class: 'trk-notice', hidden: '' });
  private live = el('div', { class: 'trk-live' });
  private list = el('div', { class: 'trk-sessions' });
  private pocket = el('div', { class: 'trk-pocket', hidden: '' });
  private pocketText = el('div', { class: 'trk-pocket-text' });
  private awake = el('input', { type: 'checkbox' });
  private lastStats: TrackStats | undefined;
  private liveTimer: number | undefined;
  private lastLive = 0;
  /** Sortie passée affichée sur la carte. */
  private viewing: StoredSession | undefined;
  /** Relecture de la sortie affichée (curseur, graphiques). */
  private replay: Replay | undefined;

  constructor(
    readonly root: HTMLElement,
    private deps: TrackerDeps,
  ) {
    this.tabs.add({ id: 'direct', label: 'En direct', title: 'Enregistrer une sortie avec le GPS du téléphone', icon: 'locate' }, this.liveSection());
    this.tabs.add({ id: 'sorties', label: 'Mes sorties', title: 'Les sorties enregistrées et leurs statistiques', icon: 'history' }, this.sessionsSection());
    this.tabs.onChange((id) => {
      if (id === 'sorties') void this.renderSessions();
      else this.closeReplay();
      this.showOnMap();
    });
    root.append(this.tabs.root);
    this.buildPocket();
    this.recorder.onChange(() => this.onRecord());
    void this.recorder.restore();
    this.renderControls();
  }

  /** L'onglet Traqueur est affiché : la trace est sur la carte. */
  setActive(on: boolean): void {
    this.active = on;
    this.deps.layer.setVisible(on);
    if (!on) this.closeReplay();
    if (on) {
      this.computeLive();
      if (this.tabs.current === 'sorties') void this.renderSessions();
      this.showOnMap();
    }
  }

  // ---------- En direct ----------

  private get follow(): boolean {
    return localStorage.getItem(FOLLOW_KEY) !== 'non';
  }

  private liveSection(): HTMLElement {
    const awake = this.awake;
    awake.checked = this.recorder.keepAwake;
    awake.addEventListener('change', () => (this.recorder.keepAwake = awake.checked));
    const follow = el('input', { type: 'checkbox' });
    follow.checked = this.follow;
    follow.addEventListener('change', () => localStorage.setItem(FOLLOW_KEY, follow.checked ? 'oui' : 'non'));
    return el(
      'section',
      {},
      el('h2', {}, 'Ma sortie'),
      this.controls,
      this.gps,
      this.notice,
      this.live,
      el('label', { class: 'ops-check' }, awake, ' Garder l’écran allumé pendant l’enregistrement'),
      el('label', { class: 'ops-check' }, follow, ' Suivre ma position sur la carte'),
      el('div', { class: 'buttons' }, button('Mode poche (économie de batterie)', 'Écran tout noir qui ignore les touchers, pour skier avec le téléphone dans la poche', () => this.showPocket(true), 'trk-pocket-btn', 'moon')),
      el(
        'p',
        { class: 'hint' },
        'Ne verrouillez pas le téléphone : iPhone et Android coupent le GPS des pages web dès que l’écran est verrouillé. À la place, touchez « Mode poche » et rangez-le : l’écran devient tout noir, ignore les touchers, et la carte et les calculs se mettent au repos. Les points sont gardés sur ce téléphone, même sans réseau.',
      ),
    );
  }

  private renderControls(): void {
    const r = this.recorder;
    const stop = button('Terminer', 'Terminer et enregistrer la sortie', () => void this.finish(), 'danger', 'stop');
    let row: Node[];
    if (r.state === 'idle')
      row = [button('Démarrer', 'Commencer à enregistrer la sortie (GPS du téléphone)', () => this.start(), 'primary trk-start', 'play')];
    else if (r.state === 'recording') row = [button('Pause', 'Mettre l’enregistrement en pause', () => r.pause(), '', 'pause'), stop];
    else
      row = [
        button('Reprendre', 'Reprendre l’enregistrement', () => r.resume(), 'primary', 'play'),
        stop,
        button('Abandonner', 'Effacer cette sortie sans la garder', () => {
          if (confirm('Effacer la sortie en cours sans la garder ?')) void r.discard();
        }, 'mini', 'trash'),
      ];
    const what =
      r.state === 'recording'
        ? el('p', { class: 'trk-state on' }, el('i', { class: 'trk-rec' }), `Enregistrement depuis ${hhmm(r.session!.start)}`)
        : r.state === 'paused'
          ? el('p', { class: 'trk-state' }, `En pause · sortie commencée à ${hhmm(r.session!.start)}`)
          : el('p', { class: 'trk-state' }, 'Touchez « Démarrer » au début de votre sortie.');
    this.controls.replaceChildren(what, el('div', { class: 'buttons' }, ...row));
    this.notice.textContent = r.notice;
    this.notice.hidden = !r.notice;
    this.gps.textContent = r.gps;
    this.gps.classList.toggle('bad', !!r.gps && !r.gpsOk);
  }

  private start(): void {
    this.viewing = undefined;
    this.recorder.start(this.deps.stationId());
  }

  private async finish(): Promise<void> {
    const r = this.recorder;
    if (!r.session) return;
    if (!confirm('Terminer la sortie ? Elle sera gardée dans « Mes sorties ».')) return;
    const st = trackStats(r.session.points, this.deps.plan());
    const s = await r.stop(summaryOf(st));
    this.lastStats = undefined;
    this.showPocket(false);
    if (s) {
      this.viewing = s;
      this.tabs.show('sorties');
      void this.renderSessions();
      this.deps.sessionsChanged?.();
    }
  }

  /** Les sorties ont changé ailleurs (reprises du tableur) : on remet la liste à jour. */
  refresh(): void {
    if (this.tabs.current === 'sorties' && !this.viewing) void this.renderSessions();
  }

  private onRecord(): void {
    this.renderControls();
    // Les statistiques sont recalculées au plus toutes les 2 secondes.
    const wait = (this.pocket.hidden ? LIVE_MS : POCKET_MS) - (Date.now() - this.lastLive);
    window.clearTimeout(this.liveTimer);
    if (wait <= 0) this.computeLive();
    else this.liveTimer = window.setTimeout(() => this.computeLive(), wait);
  }

  private computeLive(): void {
    this.lastLive = Date.now();
    const s = this.recorder.session;
    if (!s) {
      this.lastStats = undefined;
      this.live.replaceChildren();
      if (this.active && this.tabs.current === 'direct') this.deps.layer.show(undefined);
      return;
    }
    const recording = this.recorder.state === 'recording';
    const st = trackStats(s.points, this.deps.plan(), recording ? Date.now() : undefined);
    this.lastStats = st;
    if (!this.pocket.hidden) {
      // Mode poche : ni carte, ni panneau à redessiner.
      this.updatePocket(st);
      return;
    }
    this.live.replaceChildren(
      s.points.length ? statsView(st, true) : el('p', { class: 'status' }, recording ? 'En attente des premiers points GPS…' : 'Aucun point enregistré.'),
    );
    if (!this.active || this.tabs.current !== 'direct') return;
    const last = s.points[s.points.length - 1];
    const me: [number, number] | undefined = last && recording ? [last.lng, last.lat] : undefined;
    this.deps.layer.show(st, me);
    if (me && this.follow) this.deps.layer.follow(me);
  }

  // ---------- Mes sorties ----------

  private sessionsSection(): HTMLElement {
    return el(
      'section',
      {},
      el('h2', {}, 'Mes sorties'),
      el('p', { class: 'hint' }, 'Chaque sortie terminée est gardée aussi dans le tableur (onglet « Sorties ») : on la retrouve sur les autres appareils.'),
      this.list,
    );
  }

  private async renderSessions(): Promise<void> {
    if (this.viewing) {
      this.renderDetail(this.viewing);
      return;
    }
    const all = await listSessions();
    if (this.viewing) return;
    this.list.replaceChildren();
    if (!all.length) {
      this.list.append(el('p', { class: 'status' }, 'Aucune sortie enregistrée pour l’instant. Onglet « En direct » → « Démarrer ».'));
      return;
    }
    for (const s of all) {
      const sum = s.summary;
      const line = sum
        ? `${formatDistance(sum.distanceSki)} à ski · ${nf(sum.downSki)} m de dénivelé · ${sum.runs} descente${sum.runs > 1 ? 's' : ''} · ${sum.pistes} piste${sum.pistes > 1 ? 's' : ''} · max ${sum.maxSpeed} km/h`
        : `${s.points.length} points`;
      const open = button('', 'Voir cette sortie sur la carte et ses statistiques', () => {
        this.viewing = s;
        this.renderDetail(s);
      }, 'trk-session-open');
      open.append(
        el('strong', {}, dayLabel(startOf(s))),
        el('small', {}, `${hhmm(startOf(s))} – ${hhmm(s.end ?? s.start)}${sum ? ` · ${formatDuration(sum.duration)}` : ''}`),
        el('span', {}, line),
      );
      this.list.append(el('div', { class: 'trk-session' }, open));
    }
  }

  private closeReplay(): void {
    this.replay?.destroy();
    this.replay = undefined;
  }

  private renderDetail(s: StoredSession): void {
    this.closeReplay();
    const plan = this.deps.plan();
    const st = trackStats(s.points, plan);
    const back = button('Toutes les sorties', 'Revenir à la liste des sorties', () => {
      this.closeReplay();
      this.viewing = undefined;
      this.deps.layer.show(undefined);
      void this.renderSessions();
    }, 'mini', 'chevron-left');
    const gpx = button('Fichier GPX', 'Télécharger la trace (lisible par les applications de sport)', () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([toGpx(s, `Ski — ${dayLabel(s.start)}`)], { type: 'application/gpx+xml' }));
      a.download = `ski-${new Date(s.start).toISOString().slice(0, 10)}.gpx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, 'mini', 'download');
    const del = button('Supprimer', 'Supprimer cette sortie', async () => {
      if (!confirm('Supprimer définitivement cette sortie ?')) return;
      await removeTrack(s.id);
      this.deps.sessionsChanged?.();
      this.closeReplay();
      this.viewing = undefined;
      this.deps.layer.show(undefined);
      void this.renderSessions();
    }, 'mini danger', 'trash');
    this.list.replaceChildren(
      el('div', { class: 'buttons' }, back, gpx, del),
      el('h3', { class: 'trk-day' }, dayLabel(startOf(s))),
      el('p', { class: 'hint' }, `${hhmm(startOf(s))} – ${hhmm(s.end ?? s.start)} · trace orange : à ski, violette : en remontée`),
    );
    if (st.points.length > 1) {
      this.replay = new Replay(st, timeline(st, plan), this.deps.layer);
      this.list.append(this.replay.root);
    }
    this.list.append(el('h4', {}, 'Toutes les statistiques'), statsView(st, false));
    if (this.active) {
      this.deps.layer.show(st);
      this.deps.layer.fit(st);
    }
  }

  /** Ce que montre la carte : la sortie en cours (En direct) ou la sortie choisie (Mes sorties). */
  private showOnMap(): void {
    if (!this.active) return;
    if (this.tabs.current === 'sorties') {
      if (this.viewing) this.deps.layer.show(trackStats(this.viewing.points, this.deps.plan()));
      else this.deps.layer.show(undefined);
    } else this.computeLive();
  }

  // ---------- Mode poche ----------

  private buildPocket(): void {
    let timer: number | undefined;
    const bar = el('div', { class: 'trk-pocket-bar' });
    this.pocket.append(this.pocketText, el('p', {}, 'Toucher : revoir les chiffres · appui long : revenir'), bar);
    this.pocket.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.lightPocket();
      bar.classList.add('on');
      timer = window.setTimeout(() => this.showPocket(false), 1000);
    });
    const cancel = () => {
      window.clearTimeout(timer);
      bar.classList.remove('on');
    };
    this.pocket.addEventListener('pointerup', cancel);
    this.pocket.addEventListener('pointercancel', cancel);
    this.pocket.addEventListener('contextmenu', (e) => e.preventDefault());
    document.body.append(this.pocket);
  }

  private darkTimer: number | undefined;
  /** Montre les chiffres quelques secondes, puis plus rien : sur un écran OLED, le noir n'use rien. */
  private lightPocket(): void {
    this.pocket.classList.remove('dark');
    window.clearTimeout(this.darkTimer);
    this.darkTimer = window.setTimeout(() => this.pocket.classList.add('dark'), POCKET_DARK_MS);
  }

  private showPocket(on: boolean): void {
    if (on === !this.pocket.hidden) return;
    this.pocket.hidden = !on;
    document.body.classList.toggle('pocket-on', on);
    window.clearTimeout(this.darkTimer);
    if (on) {
      // Sans écran allumé, pas de GPS : le mode poche le garde allumé (mais noir).
      this.recorder.keepAwake = true;
      this.awake.checked = true;
      if (this.lastStats) this.updatePocket(this.lastStats);
      this.lightPocket();
      // Plein écran quand le téléphone l'accepte : la barre du haut s'éteint aussi.
      void this.pocket.requestFullscreen?.().catch(() => undefined);
    } else {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      this.computeLive();
    }
  }

  private updatePocket(st: TrackStats): void {
    if (this.pocket.hidden) return;
    const rec = this.recorder.state === 'recording';
    this.pocketText.replaceChildren(
      el('strong', {}, `${nf(st.speed)} km/h`),
      el('span', {}, `${nf(st.downSki)} m skiés · ${st.runs} descente${st.runs > 1 ? 's' : ''} · max ${nf(st.maxSpeed)} km/h`),
      el('span', { class: rec ? 'rec' : '' }, rec ? 'Enregistrement en cours' : 'En pause'),
    );
  }
}
