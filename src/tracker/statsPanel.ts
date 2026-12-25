/**
 * Rubrique « Statistiques » du traqueur : on choisit une période (saison, mois, semaine), on
 * passe à la précédente ou à la suivante, et l'on descend dans le détail en touchant une barre
 * du graphique, un record, une piste ou une sortie.
 */
import { LIFT_GROUPS, liftGroupOf, PISTE_DIFFICULTIES } from '../osm/categories';
import { button, el } from '../ui/dom';
import { glyphNode, icon, type IconName } from '../ui/glyphs';
import type { StoredSession } from './recorder';
import { bests, bucketsOf, liftTotals, type Metric, METRICS, type Outing, outingOf, type Period, periodOf, pisteTotals, shiftPeriod, skiDays, type Span, SPANS, valueOf } from './seasons';
import { formatDistance, formatDuration, type TrackPlan, trackStats } from './track';
import { summaryOf } from './trackViews';

export interface StatsDeps {
  sessions(): Promise<StoredSession[]>;
  plan(): TrackPlan;
  /** Ouvrir une sortie (carte, relecture, détail). */
  open(id: string): void;
}

const VIEW_KEY = 'plan-des-pistes:traqueur:statistiques';
const nf = (n: number) => Math.round(n).toLocaleString('fr-FR');
const plural = (n: number, one: string, many = `${one}s`) => `${nf(n)} ${n > 1 ? many : one}`;
const shortDay = (t: number) => new Date(t).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });

const SHOW: Record<Metric, (v: number) => string> = {
  downSki: (v) => `${nf(v)} m`,
  distanceSki: formatDistance,
  runs: (v) => plural(v, 'descente'),
  maxSpeed: (v) => `${nf(v)} km/h`,
  duration: formatDuration,
};
const GLYPHS: Record<Metric, IconName> = { downSki: 'trending-down', distanceSki: 'route', runs: 'mountain-snow', maxSpeed: 'gauge', duration: 'timer' };
const RECORDS: Record<Metric, string> = { downSki: 'Plus gros dénivelé', distanceSki: 'Plus longue distance', runs: 'Plus de descentes', maxSpeed: 'Vitesse la plus haute', duration: 'Plus longue sortie' };
/** Combien de pistes et de sorties montrer avant « Tout voir ». */
const SHORT_LIST = 6;

export class StatsPanel {
  readonly root = el('section', { class: 'st' });
  private period: Period = periodOf('season', Date.now());
  private metric: Metric = 'downSki';
  private picked: number | undefined;
  private openPiste: string | undefined;
  private more = { pistes: false, outings: false };
  private outings: Outing[] = [];
  /** Sorties déjà relues (pistes, remontées), pour ne pas tout refaire à chaque ouverture. */
  private read = new Map<string, Outing>();
  private readFor: TrackPlan | undefined;
  private run = 0;
  private placed = false;

  constructor(private deps: StatsDeps) {
    try {
      const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}') as { span?: Span; metric?: Metric };
      if (v.span && v.span in SPANS) this.period = periodOf(v.span, Date.now());
      if (v.metric && v.metric in METRICS) this.metric = v.metric;
    } catch {
      /* réglage illisible : celui de départ */
    }
  }

  private remember(): void {
    localStorage.setItem(VIEW_KEY, JSON.stringify({ span: this.period.span, metric: this.metric }));
  }

  /** (Re)lit les sorties et affiche la période. */
  async refresh(): Promise<void> {
    const run = ++this.run;
    const sessions = await this.deps.sessions();
    if (run !== this.run) return;
    const plan = this.deps.plan();
    // Le plan a changé (pistes renommées, ajoutées…) : les pistes skiées sont à revoir.
    if (this.readFor && (this.readFor.pistes.length !== plan.pistes.length || this.readFor.lifts.length !== plan.lifts.length)) this.read.clear();
    this.readFor = plan;
    const empty = { distanceSki: 0, downSki: 0, runs: 0, pistes: 0, maxSpeed: 0, duration: 0 };
    this.outings = sessions.map((s) => this.read.get(s.id) ?? { id: s.id, start: Math.min(s.start, s.points[0]?.t ?? s.start), sum: s.summary ?? empty });
    // La première fois : la période de la dernière sortie, plutôt qu'une page vide.
    if (!this.placed && this.outings.length) {
      this.placed = true;
      if (!this.inPeriod().length) this.period = periodOf(this.period.span, this.outings[0].start);
    }
    this.render();
    // Les traces sont relues une à une, sans bloquer l'écran.
    let shown = performance.now();
    for (const s of sessions) {
      if (this.read.has(s.id)) continue;
      await new Promise((r) => setTimeout(r, 0));
      if (run !== this.run) return;
      const st = trackStats(s.points, plan);
      const o = outingOf(s.id, Math.min(s.start, s.points[0]?.t ?? s.start), s.summary ?? summaryOf(st), st);
      this.read.set(s.id, o);
      this.outings = this.outings.map((x) => (x.id === o.id ? o : x));
      if (performance.now() - shown > 700) {
        shown = performance.now();
        this.render();
      }
    }
    this.render();
  }

  private inPeriod = () => this.outings.filter((o) => o.start >= this.period.start && o.start < this.period.end);

  private go(p: Period): void {
    this.period = p;
    this.picked = undefined;
    this.openPiste = undefined;
    this.more = { pistes: false, outings: false };
    this.remember();
    this.render();
  }

  private render(): void {
    if (!this.outings.length) {
      this.root.replaceChildren(el('h2', {}, 'Statistiques'), el('p', { class: 'status' }, 'Aucune sortie pour l’instant. Rubrique « En direct », puis « Démarrer » : vos chiffres apparaîtront ici.'));
      return;
    }
    const list = this.inPeriod();
    this.root.replaceChildren(
      this.header(),
      ...(list.length
        ? [this.totals(list), this.chart(list), this.records(list), this.pistes(list), this.lifts(list), this.list(list)]
        : [el('p', { class: 'status' }, 'Pas de sortie sur cette période.'), this.nearest()]),
    );
  }

  /** Saison / Mois / Semaine, puis ‹ période ›. */
  private header(): HTMLElement {
    const seg = el('div', { class: 'st-seg', role: 'group', 'aria-label': 'Période' });
    for (const span of Object.keys(SPANS) as Span[]) {
      const b = button(SPANS[span], `Voir par ${SPANS[span].toLowerCase()}`, () => {
        // On reste au même endroit : le mois de la dernière sortie visible, sa semaine…
        const list = this.inPeriod();
        this.go(periodOf(span, list.length ? list[0].start : Math.min(Date.now(), this.period.end - 1)));
      }, this.period.span === span ? 'on' : '');
      b.setAttribute('aria-pressed', String(this.period.span === span));
      seg.append(b);
    }
    const first = Math.min(...this.outings.map((o) => o.start));
    const last = Math.max(Date.now(), ...this.outings.map((o) => o.start));
    const prev = button('', 'Période précédente', () => this.go(shiftPeriod(this.period, -1)), 'st-nav', 'chevron-left');
    const next = button('', 'Période suivante', () => this.go(shiftPeriod(this.period, 1)), 'st-nav', 'chevron-right');
    prev.disabled = this.period.start <= first;
    next.disabled = this.period.end > last;
    const title = el('strong', { 'aria-live': 'polite' }, this.period.label);
    const season = this.period.span === 'season' ? '' : button(periodOf('season', this.period.start).label, 'Revenir à toute la saison', () => this.go(periodOf('season', this.period.start)), 'st-up');
    return el('div', { class: 'st-head' }, seg, el('div', { class: 'st-period' }, prev, el('div', {}, title, season), next));
  }

  /** Période vide : aller à la sortie la plus proche. */
  private nearest(): HTMLElement {
    const o = this.outings.reduce((a, b) => (Math.abs(b.start - this.period.start) < Math.abs(a.start - this.period.start) ? b : a));
    return button(`Aller au ${shortDay(o.start)}`, 'Aller à la sortie la plus proche', () => this.go(periodOf(this.period.span, o.start)), '', 'history');
  }

  private totals(list: Outing[]): HTMLElement {
    const big = (label: string, value: string) => el('div', { class: 'st-total' }, el('small', {}, label), el('strong', {}, value));
    return el(
      'div',
      { class: 'st-totals' },
      big(skiDays(list) > 1 ? 'Jours de ski' : 'Jour de ski', nf(skiDays(list))),
      big('Dénivelé skié', SHOW.downSki(valueOf(list, 'downSki'))),
      big('Distance à ski', SHOW.distanceSki(valueOf(list, 'distanceSki'))),
      big('Descentes', nf(valueOf(list, 'runs'))),
      big('Vitesse max', SHOW.maxSpeed(valueOf(list, 'maxSpeed'))),
      big('Temps', SHOW.duration(valueOf(list, 'duration'))),
    );
  }

  private chart(list: Outing[]): HTMLElement {
    const chips = el('div', { class: 'st-chips', role: 'group', 'aria-label': 'Chiffre du graphique' });
    for (const m of Object.keys(METRICS) as Metric[]) {
      const b = button(METRICS[m].label, `Graphique : ${METRICS[m].label.toLowerCase()}`, () => {
        this.metric = m;
        this.remember();
        this.render();
      }, m === this.metric ? 'on' : '');
      b.setAttribute('aria-pressed', String(m === this.metric));
      chips.append(b);
      // Le choix en cours reste visible quand la rangée dépasse de l'écran.
      if (m === this.metric) requestAnimationFrame(() => (chips.scrollLeft = b.offsetLeft - chips.offsetLeft - 40));
    }
    const buckets = bucketsOf(this.period, list);
    const values = buckets.map((b) => valueOf(b.outings, this.metric));
    const top = Math.max(...values, 1e-9);
    // Sans choix, on lit la barre la plus haute.
    const at = this.picked !== undefined && buckets[this.picked]?.outings.length ? this.picked : values.indexOf(Math.max(...values));
    const bars = el('div', { class: `st-bars ${buckets.length > 12 ? 'many' : ''}` });
    buckets.forEach((b, i) => {
      const col = el('button', { type: 'button', class: i === at ? 'st-bar on' : 'st-bar', title: `${b.label} : ${SHOW[this.metric](values[i])}`, 'aria-label': `${b.label} : ${SHOW[this.metric](values[i])}` });
      col.append(el('span', { class: 'st-fill' }, el('i', { style: `height:${values[i] ? Math.max(2, (values[i] / top) * 100) : 0}%` })), el('small', {}, buckets.length > 12 && i % 5 !== 0 && i !== at ? '' : b.short));
      if (!b.outings.length) col.disabled = true;
      else
        col.addEventListener('click', () => {
          // Un premier toucher lit la barre, un second entre dedans.
          if (this.picked === i) this.enter(b.outings, b.start);
          else {
            this.picked = i;
            this.render();
          }
        });
      bars.append(col);
    });
    const b = buckets[at];
    const inside = b.outings.length;
    const enter = button(this.period.span === 'season' ? 'Voir ce mois' : inside > 1 ? 'Voir la dernière sortie' : 'Voir la sortie', `Ouvrir : ${b.label}`, () => this.enter(b.outings, b.start), 'st-enter', 'chevron-right');
    return el(
      'div',
      { class: 'st-card' },
      chips,
      el('div', { class: 'st-read' }, el('div', {}, el('small', {}, b.label), el('strong', {}, SHOW[this.metric](values[at])), el('small', {}, plural(inside, 'sortie'))), enter),
      bars,
    );
  }

  /** Entre dans une barre : le mois d'une saison, ou la sortie d'un jour. */
  private enter(list: Outing[], start: number): void {
    if (this.period.span === 'season') this.go(periodOf('month', start));
    else this.deps.open(list[0].id);
  }

  private records(list: Outing[]): HTMLElement {
    return el(
      'div',
      { class: 'st-card' },
      el('h3', {}, 'Records'),
      ...bests(list).map((r) => {
        const b = button('', `Voir la sortie du ${shortDay(r.outing.start)}`, () => this.deps.open(r.outing.id), 'st-line');
        b.replaceChildren(icon(GLYPHS[r.metric], 16), el('span', {}, RECORDS[r.metric], el('small', {}, shortDay(r.outing.start))), el('strong', {}, SHOW[r.metric](r.value)), icon('chevron-right', 15));
        return b;
      }),
    );
  }

  private moreButton(what: 'pistes' | 'outings', n: number): HTMLElement | string {
    if (n <= SHORT_LIST) return '';
    return button(this.more[what] ? 'Réduire' : `Tout voir (${n})`, this.more[what] ? 'Montrer moins de lignes' : 'Montrer toute la liste', () => {
      this.more[what] = !this.more[what];
      this.render();
    }, 'st-more');
  }

  private pistes(list: Outing[]): HTMLElement | string {
    const all = pisteTotals(list);
    if (!all.length) return '';
    const total = this.deps.plan().pistes.length;
    const color = (kind: string) => PISTE_DIFFICULTIES[kind as keyof typeof PISTE_DIFFICULTIES]?.color ?? '#888';
    const top = all[0].runs;
    const rows = all.slice(0, this.more.pistes ? undefined : SHORT_LIST).flatMap((p) => {
      const on = this.openPiste === p.key;
      const b = button('', `${p.name} : quand l’ai-je skiée ?`, () => {
        this.openPiste = on ? undefined : p.key;
        this.render();
      }, on ? 'st-line open' : 'st-line');
      b.setAttribute('aria-expanded', String(on));
      b.replaceChildren(el('i', { class: 'trk-dot', style: `background:${color(p.kind)}` }), el('span', {}, p.name, el('em', { class: 'st-share' }, el('i', { style: `width:${(p.runs / top) * 100}%` }))), el('strong', {}, `× ${p.runs}`), icon(on ? 'chevron-down' : 'chevron-right', 15));
      if (!on) return [b];
      return [
        b,
        el(
          'div',
          { class: 'st-days' },
          ...p.outings.map((o) => button(`${shortDay(o.start)} · ${plural(o.runs, 'descente')}`, 'Voir cette sortie', () => this.deps.open(o.id))),
        ),
      ];
    });
    return el('div', { class: 'st-card' }, el('h3', {}, 'Pistes skiées', el('small', {}, total ? `${all.length} sur ${total} du domaine` : String(all.length))), ...rows, this.moreButton('pistes', all.length));
  }

  private lifts(list: Outing[]): HTMLElement | string {
    const all = liftTotals(list);
    if (!all.length) return '';
    return el(
      'details',
      { class: 'st-card trk-list' },
      el('summary', {}, `Remontées prises (${nf(all.reduce((a, l) => a + l.rides, 0))})`),
      ...all.map((l) => el('div', { class: 'trk-row' }, glyphNode(LIFT_GROUPS[liftGroupOf(l.kind)].icon, 16), el('span', {}, l.name), el('small', {}, `× ${l.rides}`))),
    );
  }

  private list(list: Outing[]): HTMLElement {
    return el(
      'div',
      { class: 'st-card' },
      el('h3', {}, 'Sorties', el('small', {}, String(list.length))),
      ...list.slice(0, this.more.outings ? undefined : SHORT_LIST).map((o) => {
        const b = button('', 'Voir cette sortie', () => this.deps.open(o.id), 'st-line');
        b.replaceChildren(icon('calendar', 16), el('span', {}, shortDay(o.start), el('small', {}, `${plural(o.sum.runs, 'descente')} · ${SHOW.distanceSki(o.sum.distanceSki)}`)), el('strong', {}, SHOW.downSki(o.sum.downSki)), icon('chevron-right', 15));
        return b;
      }),
      this.moreButton('outings', list.length),
    );
  }
}
