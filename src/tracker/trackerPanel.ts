/**
 * Onglet « Traqueur » : enregistrer sa sortie à ski avec le GPS du téléphone et voir
 * ses statistiques (vitesse, dénivelé, descentes, pistes par couleur, domaine skié),
 * en direct et pour les sorties passées.
 */
import { isAdmin } from '../auth/space';
import { button, el } from '../ui/dom';
import { SubTabs } from '../ui/subTabs';
import { listSessions, Recorder, type StoredSession } from './recorder';
import { removeTrack } from './trackSync';
import { Replay } from './replay';
import { StatsPanel } from './statsPanel';
import { formatDistance, formatDuration, timeline, toGpx, type TrackPlan, type TrackStats, trackStats } from './track';
import type { TrackLayer } from './trackLayer';
import { dayViews, statsView, summaryOf } from './trackViews';

export interface TrackerDeps {
  layer: TrackLayer;
  /** Les pistes et remontées du domaine (pour reconnaître les descentes). */
  plan(): TrackPlan;
  stationId(): string;
  /** Une sortie a été terminée ou supprimée (pour l'envoyer au tableur). */
  sessionsChanged?(): void;
}

const FOLLOW_KEY = 'plan-des-pistes:traqueur:suivre';
const PART_KEY = 'plan-des-pistes:traqueur:detail';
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
  private stats: StatsPanel;
  /** La sortie a été ouverte depuis les statistiques : « Retour » y ramène. */
  private fromStats = false;
  /** Partie affichée d'une sortie passée. */
  private part = localStorage.getItem(PART_KEY) ?? 'chiffres';

  constructor(
    readonly root: HTMLElement,
    private deps: TrackerDeps,
  ) {
    this.tabs.add({ id: 'direct', label: 'En direct', title: 'Enregistrer une sortie avec le GPS du téléphone', icon: 'locate' }, this.liveSection());
    this.stats = new StatsPanel({ sessions: listSessions, plan: () => this.deps.plan(), open: (id) => void this.openFromStats(id) });
    this.tabs.add({ id: 'stats', label: 'Statistiques', title: 'Vos chiffres par saison, mois ou semaine, vos records et vos pistes', icon: 'chart' }, this.stats.root);
    this.tabs.add({ id: 'sorties', label: 'Mes sorties', title: 'Les sorties enregistrées et leurs statistiques', icon: 'history' }, this.sessionsSection());
    this.tabs.onChange((id) => {
      if (id !== 'sorties') {
        this.closeReplay();
        this.fromStats = false;
      }
      if (id === 'sorties') void this.renderSessions();
      if (id === 'stats') void this.stats.refresh();
      // Sur un téléphone, les statistiques prennent tout l'écran (la carte n'y sert à rien).
      document.body.classList.toggle('trk-stats-open', id === 'stats');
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
      if (this.tabs.current === 'stats') void this.stats.refresh();
      document.body.classList.toggle('trk-stats-open', this.tabs.current === 'stats');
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

  /** Démarre une sortie depuis l'accueil (sans effet si une sortie est déjà en cours). */
  startNow(): void {
    this.tabs.show('direct');
    if (this.recorder.state === 'idle') this.start();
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
    if (this.tabs.current === 'stats') void this.stats.refresh();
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
      s.points.length ? statsView(st) : el('p', { class: 'status' }, recording ? 'En attente des premiers points GPS…' : 'Aucun point enregistré.'),
    );
    if (!this.active || this.tabs.current !== 'direct') return;
    const last = s.points[s.points.length - 1];
    const me: [number, number] | undefined = last && recording ? [last.lng, last.lat] : undefined;
    this.deps.layer.show(st, me);
    if (me && this.follow) this.deps.layer.follow(me);
  }

  // ---------- Mes sorties ----------

  private async openFromStats(id: string): Promise<void> {
    const s = (await listSessions()).find((x) => x.id === id);
    if (!s) return;
    this.fromStats = true;
    this.viewing = s;
    this.tabs.show('sorties');
  }

  private sessionsSection(): HTMLElement {
    return el(
      'section',
      {},
      el('h2', { class: 'trk-list-only' }, 'Mes sorties'),
      el('p', { class: 'hint trk-list-only' }, isAdmin()
          ? 'Chaque sortie terminée est gardée aussi dans le tableur (onglet « Sorties ») : on la retrouve sur les autres appareils.'
          : 'Chaque sortie terminée est aussi enregistrée en ligne, pour la retrouver sur vos autres appareils. La personne qui gère l’application peut la voir ; les autres utilisateurs, non.'),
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
    this.list.className = '';
    this.list.replaceChildren();
    if (!all.length) {
      this.list.append(el('p', { class: 'status' }, 'Aucune sortie enregistrée pour l’instant. Onglet « En direct » → « Démarrer ».'));
      return;
    }
    let month = '';
    for (const s of all) {
      const m = new Date(startOf(s)).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
      if (m !== month) this.list.append(el('h3', { class: 'trk-month' }, (month = m)));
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

  /** Passe à la sortie voisine (1 : plus ancienne, −1 : plus récente). */
  private async step(s: StoredSession, by: 1 | -1): Promise<void> {
    const all = await listSessions();
    const next = all[all.findIndex((x) => x.id === s.id) + by];
    if (!next || this.viewing?.id !== s.id) return;
    this.viewing = next;
    this.renderDetail(next);
  }

  private closeReplay(): void {
    this.replay?.destroy();
    this.replay = undefined;
  }

  private renderDetail(s: StoredSession): void {
    this.closeReplay();
    const plan = this.deps.plan();
    const st = trackStats(s.points, plan);
    const fromStats = this.fromStats;
    const back = button(fromStats ? 'Statistiques' : 'Toutes les sorties', fromStats ? 'Revenir aux statistiques' : 'Revenir à la liste des sorties', () => {
      this.closeReplay();
      this.viewing = undefined;
      this.deps.layer.show(undefined);
      if (fromStats) this.tabs.show('stats');
      else void this.renderSessions();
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
      if (fromStats) this.tabs.show('stats');
      else void this.renderSessions();
    }, 'mini danger', 'trash');
    // La sortie d'avant et celle d'après, sans repasser par la liste.
    const older = button('', 'Sortie précédente', () => void this.step(s, 1), 'st-nav', 'chevron-left');
    const newer = button('', 'Sortie suivante', () => void this.step(s, -1), 'st-nav', 'chevron-right');
    older.disabled = newer.disabled = true;
    void listSessions().then((all) => {
      const i = all.findIndex((x) => x.id === s.id);
      older.disabled = i < 0 || i >= all.length - 1;
      newer.disabled = i <= 0;
    });
    const views = dayViews(st);
    const panes: [string, string, HTMLElement][] = [['chiffres', 'Chiffres', views.summary]];
    if (st.points.length > 1) {
      this.replay = new Replay(st, timeline(st, plan), this.deps.layer);
      panes.push(['relecture', 'Relecture', this.replay.root]);
    }
    panes.push(['pistes', 'Pistes', views.places]);
    const seg = el('div', { class: 'st-seg', role: 'tablist', 'aria-label': 'Détail de la sortie' });
    const show = (id: string) => {
      this.part = panes.some(([p]) => p === id) ? id : 'chiffres';
      localStorage.setItem(PART_KEY, this.part);
      panes.forEach(([p, , node], i) => {
        node.hidden = p !== this.part;
        seg.children[i].classList.toggle('on', p === this.part);
        seg.children[i].setAttribute('aria-selected', String(p === this.part));
      });
    };
    for (const [id, label] of panes) {
      const b = button(label, label, () => show(id));
      b.setAttribute('role', 'tab');
      seg.append(b);
    }
    this.list.className = 'trk-detail';
    this.list.replaceChildren(
      el('div', { class: 'buttons' }, back, gpx, del),
      el('div', { class: 'st-period' }, older, el('div', {}, el('strong', { class: 'trk-day' }, dayLabel(startOf(s))), el('small', {}, `${hhmm(startOf(s))} – ${hhmm(s.end ?? s.start)}`)), newer),
      seg,
      ...panes.map(([, , node]) => node),
      el('p', { class: 'hint' }, 'Sur la carte, trace orange : à ski ; violette : en remontée.'),
    );
    show(this.part);
    if (this.active) {
      this.deps.layer.show(st);
      this.deps.layer.fit(st);
    }
  }

  /** Ce que montre la carte : la sortie en cours (En direct) ou la sortie choisie (Mes sorties). */
  private showOnMap(): void {
    if (!this.active) return;
    if (this.tabs.current === 'stats') this.deps.layer.show(undefined);
    else if (this.tabs.current === 'sorties') {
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
