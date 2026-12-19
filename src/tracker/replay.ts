/**
 * Revoir une sortie : un curseur parcourt la journée. Il se déplace en même temps sur
 * la trace de la carte, sur le graphique de l'altitude et sur celui de la vitesse ;
 * les chiffres de l'instant choisi s'affichent au-dessus. On peut aussi lancer la
 * relecture (accélérée), toucher un record ou un passage de la journée pour y aller,
 * ou toucher la trace sur la carte.
 */
import { LIFT_GROUPS, liftGroupOf, PISTE_DIFFICULTIES } from '../osm/categories';
import { button, el } from '../ui/dom';
import { glyphNode, icon } from '../ui/glyphs';
import { type DaySegment, formatDistance, formatDuration, haversine, indexAt, type Mode, type Timeline, type TrackStats } from './track';
import { LIFT_COLOR, SKI_COLOR, type TrackLayer } from './trackLayer';

const STOP_COLOR = '#9aa5b1';
const MODE_COLORS: Record<Mode, string> = { ski: SKI_COLOR, lift: LIFT_COLOR, stop: STOP_COLOR };
const INK = '#1d2733';
const MUTED = '#677585';
const GRID = '#e6ebf0';
const FOLLOW_KEY = 'plan-des-pistes:traqueur:relecture-suivre';
const SPEED_KEY = 'plan-des-pistes:traqueur:relecture-vitesse';

const nf = (n: number, d = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d });
const hhmm = (t: number) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const hhmmss = (t: number) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const pisteColor = (kind: string | undefined) => PISTE_DIFFICULTIES[kind as keyof typeof PISTE_DIFFICULTIES]?.color ?? '#8a8a8a';

/** Graduations « rondes » entre min et max (environ 3). */
function ticks(min: number, max: number): number[] {
  const span = Math.max(1e-6, max - min);
  const raw = span / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(v);
  return out;
}

interface ChartSpec {
  label: string;
  unit: string;
  value(i: number): number | undefined;
  /** Remplir sous la courbe (altitude). */
  area: boolean;
  /** Le bas de l'échelle part de zéro (vitesse). */
  zero: boolean;
}

export class Replay {
  readonly root: HTMLElement;
  private idx = 0;
  private playing = false;
  private raf = 0;
  private simT = 0;
  private lastFrame = 0;
  private readout = el('div', { class: 'rpl-readout' });
  private slider = el('input', { type: 'range', min: '0', step: '1', class: 'rpl-slider', 'aria-label': 'Heure de la journée' });
  private playBtn: HTMLButtonElement;
  private charts: { canvas: HTMLCanvasElement; spec: ChartSpec }[] = [];
  private segRows: HTMLElement[] = [];
  private selected = -1;
  private resize = new ResizeObserver(() => this.drawCharts());

  constructor(
    private st: TrackStats,
    private tl: Timeline,
    private layer: TrackLayer,
  ) {
    const pts = tl.points;
    this.slider.max = String(Math.max(0, pts.length - 1));
    this.slider.addEventListener('input', () => {
      this.stop();
      this.setIndex(Number(this.slider.value));
    });
    this.playBtn = button('Lire', 'Lancer ou arrêter la relecture de la journée', () => (this.playing ? this.stop() : this.play()), 'primary rpl-play', 'play');
    const speed = el('select', { class: 'rpl-speed', title: 'Vitesse de la relecture' });
    for (const [v, label] of [
      ['60', '×60 (1 min = 1 s)'],
      ['300', '×300 (5 min = 1 s)'],
      ['1200', '×1200 (20 min = 1 s)'],
    ])
      speed.append(el('option', { value: v }, label));
    speed.value = localStorage.getItem(SPEED_KEY) ?? '300';
    speed.addEventListener('change', () => localStorage.setItem(SPEED_KEY, speed.value));
    this.speedSel = speed;
    const follow = el('input', { type: 'checkbox' });
    follow.checked = localStorage.getItem(FOLLOW_KEY) !== 'non';
    follow.addEventListener('change', () => localStorage.setItem(FOLLOW_KEY, follow.checked ? 'oui' : 'non'));
    this.followBox = follow;

    const legend = el(
      'div',
      { class: 'rpl-legend' },
      ...(['ski', 'lift', 'stop'] as Mode[]).map((m) =>
        el('span', {}, el('i', { style: `background:${MODE_COLORS[m]}` }), m === 'ski' ? 'À ski' : m === 'lift' ? 'En remontée' : 'À l’arrêt'),
      ),
    );
    const chartBox = el('div', { class: 'rpl-charts' }, legend);
    const alt: ChartSpec = { label: 'Altitude', unit: 'm', value: (i) => pts[i].alt, area: true, zero: false };
    const spd: ChartSpec = { label: 'Vitesse', unit: 'km/h', value: (i) => pts[i].speed, area: false, zero: true };
    for (const spec of pts.some((p) => p.alt !== undefined) ? [alt, spd] : [spd]) {
      const canvas = el('canvas', { class: 'rpl-chart', role: 'img', 'aria-label': `${spec.label} au cours de la journée` });
      this.charts.push({ canvas, spec });
      chartBox.append(el('div', { class: 'rpl-chart-title' }, `${spec.label} (${spec.unit})`), canvas);
      this.scrub(canvas);
      this.resize.observe(canvas);
    }

    this.root = el(
      'section',
      { class: 'rpl' },
      el('h4', {}, 'Revoir la journée'),
      this.readout,
      el('div', { class: 'rpl-controls' }, this.playBtn, this.slider),
      el('div', { class: 'rpl-options' }, speed, el('label', { class: 'ops-check' }, follow, ' Suivre sur la carte')),
      chartBox,
      this.recordsView(),
      this.segmentsView(),
    );
    layer.onTraceClick = (at) => this.goNear(at);
    this.setIndex(0, false);
  }

  private speedSel: HTMLSelectElement;
  private followBox: HTMLInputElement;

  /** À appeler quand on quitte la relecture. */
  destroy(): void {
    this.stop();
    this.resize.disconnect();
    this.layer.onTraceClick = undefined;
    this.layer.setCursor(undefined);
    this.layer.select(undefined);
  }

  // ---------- Curseur ----------

  private setIndex(i: number, keepInView = this.followBox.checked): void {
    const pts = this.tl.points;
    if (!pts.length) return;
    this.idx = Math.max(0, Math.min(pts.length - 1, i));
    const p = pts[this.idx];
    this.slider.value = String(this.idx);
    this.layer.setCursor([p.lng, p.lat], keepInView);
    this.renderReadout();
    this.drawCharts();
    for (const [k, row] of this.segRows.entries()) row.classList.toggle('now', k === p.segment);
  }

  private renderReadout(): void {
    const p = this.tl.points[this.idx];
    const seg = p.segment >= 0 ? this.tl.segments[p.segment] : undefined;
    // Le passage en cours décide de l'étiquette (au départ d'une descente, on est encore en haut de la remontée).
    const onLift = seg ? seg.type === 'lift' : p.mode === 'lift';
    const where = p.where
      ? el(
          'span',
          { class: 'rpl-where' },
          onLift ? glyphNode(LIFT_GROUPS[liftGroupOf(p.whereKind ?? '')].icon, 15) : el('i', { class: 'trk-dot', style: `background:${pisteColor(p.whereKind)}` }),
          onLift ? `Remontée ${p.where}` : p.where,
        )
      : el('span', { class: 'rpl-where muted' }, onLift ? 'En remontée' : !seg && p.mode === 'stop' ? 'À l’arrêt' : 'Hors piste connue');
    this.readout.replaceChildren(
      el('div', { class: 'rpl-time' }, el('strong', {}, hhmmss(p.t)), seg ? el('small', {}, seg.type === 'run' ? `Descente ${seg.n}` : `Remontée n° ${seg.n}`) : ''),
      where,
      el(
        'div',
        { class: 'rpl-values' },
        this.value('Vitesse', `${nf(p.speed)} km/h`),
        this.value('Altitude', p.alt !== undefined ? `${nf(p.alt)} m` : '—'),
        this.value('Distance', formatDistance(p.dist)),
        this.value('Dénivelé skié', `${nf(p.downSki)} m`),
      ),
    );
  }

  private value(label: string, v: string): HTMLElement {
    return el('span', {}, el('small', {}, label), el('strong', {}, v));
  }

  /** Va au point de la trace le plus proche d'un endroit touché sur la carte
   * (si on est passé plusieurs fois au même endroit : le passage le plus proche de l'heure affichée). */
  private goNear(at: [number, number]): void {
    const q = { lng: at[0], lat: at[1] };
    const pts = this.tl.points;
    const d = pts.map((p) => haversine(p, q));
    const min = Math.min(...d);
    const now = pts[this.idx].t;
    let best = 0;
    for (let i = 0; i < pts.length; i++)
      if (d[i] <= min + 15 && (d[best] > min + 15 || Math.abs(pts[i].t - now) < Math.abs(pts[best].t - now))) best = i;
    this.stop();
    this.setIndex(best, false);
  }

  // ---------- Relecture ----------

  private play(): void {
    const pts = this.tl.points;
    if (pts.length < 2) return;
    if (this.idx >= pts.length - 1) this.idx = 0;
    this.playing = true;
    this.simT = pts[this.idx].t;
    this.lastFrame = performance.now();
    this.playBtn.replaceChildren(icon('pause'), el('span', {}, 'Pause'));
    const frame = (now: number) => {
      if (!this.playing) return;
      const factor = Number(this.speedSel.value) || 300;
      this.simT += (now - this.lastFrame) * factor;
      this.lastFrame = now;
      let i = indexAt(pts, this.simT);
      if (pts[i].t > this.simT && i > 0) i--;
      // Une longue pause (repas…) est sautée.
      const next = pts[i + 1];
      if (next && next.t - pts[i].t > 120_000 && this.simT > pts[i].t + 10_000) this.simT = next.t;
      if (i >= pts.length - 1) {
        this.setIndex(pts.length - 1);
        this.stop();
        return;
      }
      if (i !== this.idx) this.setIndex(i);
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  private stop(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.playBtn.replaceChildren(icon('play'), el('span', {}, 'Lire'));
  }

  // ---------- Graphiques ----------

  private xOf(t: number, w: number, left: number, right: number): number {
    const pts = this.tl.points;
    const t0 = pts[0].t;
    const t1 = pts[pts.length - 1].t;
    return left + ((t - t0) / Math.max(1, t1 - t0)) * (w - left - right);
  }

  /** Toucher ou glisser sur un graphique déplace le curseur à cette heure. */
  private scrub(canvas: HTMLCanvasElement): void {
    const go = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      const pts = this.tl.points;
      const t0 = pts[0].t;
      const t1 = pts[pts.length - 1].t;
      const u = Math.max(0, Math.min(1, (e.clientX - r.left - CH.left) / Math.max(1, r.width - CH.left - CH.right)));
      this.setIndex(indexAt(pts, t0 + u * (t1 - t0)), false);
    };
    canvas.addEventListener('pointerdown', (e) => {
      this.stop();
      canvas.setPointerCapture(e.pointerId);
      go(e);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (canvas.hasPointerCapture(e.pointerId)) go(e);
    });
  }

  private drawCharts(): void {
    for (const c of this.charts) this.drawChart(c.canvas, c.spec);
  }

  private drawChart(canvas: HTMLCanvasElement, spec: ChartSpec): void {
    const pts = this.tl.points;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h || pts.length < 2) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const vals = pts.map((_, i) => spec.value(i));
    const known = vals.filter((v): v is number => v !== undefined);
    if (!known.length) return;
    let min = spec.zero ? 0 : Math.min(...known);
    let max = Math.max(...known);
    if (max - min < 10) {
      max += 5;
      min = spec.zero ? 0 : min - 5;
    }
    const pad = (max - min) * 0.08;
    if (!spec.zero) min -= pad;
    max += pad;
    const { left, right, top, bottom } = CH;
    const x = (t: number) => this.xOf(t, w, left, right);
    const y = (v: number) => top + (1 - (v - min) / (max - min)) * (h - top - bottom);

    // Quadrillage discret et graduations.
    ctx.font = '10px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.lineWidth = 1;
    for (const v of ticks(min, max)) {
      const yy = Math.round(y(v)) + 0.5;
      ctx.strokeStyle = GRID;
      ctx.beginPath();
      ctx.moveTo(left, yy);
      ctx.lineTo(w - right, yy);
      ctx.stroke();
      ctx.fillStyle = MUTED;
      ctx.fillText(nf(v), left - 4, yy);
    }
    // Heures en bas.
    const t0 = pts[0].t;
    const t1 = pts[pts.length - 1].t;
    const span = t1 - t0;
    const stepMin = span > 4 * 3600_000 ? 60 : span > 90 * 60_000 ? 30 : span > 30 * 60_000 ? 10 : 5;
    const first = new Date(t0);
    first.setSeconds(0, 0);
    first.setMinutes(Math.ceil(first.getMinutes() / stepMin) * stepMin);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    for (let t = first.getTime(); t <= t1; t += stepMin * 60_000) {
      const xx = x(t);
      if (xx < left + 12 || xx > w - right - 12) continue;
      ctx.fillStyle = MUTED;
      ctx.fillText(hhmm(t), xx, h - 3);
    }

    // Aire sous la courbe (altitude), en gris clair.
    if (spec.area) {
      ctx.fillStyle = '#eef2f6';
      for (let i = 1; i < pts.length; i++) {
        const a = vals[i - 1];
        const b = vals[i];
        if (a === undefined || b === undefined || (this.st.points[i].s ?? 0) !== (this.st.points[i - 1].s ?? 0)) continue;
        ctx.beginPath();
        ctx.moveTo(x(pts[i - 1].t), h - bottom);
        ctx.lineTo(x(pts[i - 1].t), y(a));
        ctx.lineTo(x(pts[i].t), y(b));
        ctx.lineTo(x(pts[i].t), h - bottom);
        ctx.closePath();
        ctx.fill();
      }
    }
    // La courbe, colorée selon ce qu'on fait (ski, remontée, arrêt).
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    let cur: Mode | undefined;
    for (let i = 1; i < pts.length; i++) {
      const a = vals[i - 1];
      const b = vals[i];
      const broken = a === undefined || b === undefined || (this.st.points[i].s ?? 0) !== (this.st.points[i - 1].s ?? 0);
      const mode = pts[i].mode;
      if (broken || mode !== cur) {
        if (cur) ctx.stroke();
        cur = broken ? undefined : mode;
        if (broken) continue;
        ctx.strokeStyle = MODE_COLORS[mode];
        ctx.beginPath();
        ctx.moveTo(x(pts[i - 1].t), y(a!));
      }
      ctx.lineTo(x(pts[i].t), y(b!));
    }
    if (cur) ctx.stroke();

    // Curseur : trait vertical, point sur la courbe et valeur.
    const p = pts[this.idx];
    const cx = Math.round(x(p.t)) + 0.5;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, top);
    ctx.lineTo(cx, h - bottom);
    ctx.stroke();
    const v = vals[this.idx];
    if (v !== undefined) {
      ctx.beginPath();
      ctx.arc(cx, y(v), 4.5, 0, Math.PI * 2);
      ctx.fillStyle = MODE_COLORS[p.mode];
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      const text = `${nf(v)} ${spec.unit}`;
      ctx.font = 'bold 11px system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText(text).width;
      const onLeft = cx + 8 + tw > w - right;
      ctx.textAlign = onLeft ? 'right' : 'left';
      const ty = Math.max(top + 6, Math.min(h - bottom - 6, y(v) - 10));
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillRect(onLeft ? cx - 8 - tw - 2 : cx + 6, ty - 7, tw + 4, 14);
      ctx.fillStyle = INK;
      ctx.fillText(text, onLeft ? cx - 8 : cx + 8, ty);
    }
  }

  // ---------- Chiffres clés et passages ----------

  private recordsView(): HTMLElement {
    const { records: r, points: pts, segments: segs } = this.tl;
    const items: HTMLElement[] = [];
    const add = (label: string, value: string, detail: string, go: () => void) =>
      items.push(
        (() => {
          const b = button('', `${label} : aller à ce moment`, go, 'rpl-record');
          b.append(el('small', {}, label), el('strong', {}, value), el('span', {}, detail));
          return b;
        })(),
      );
    if (r.maxSpeed !== undefined) {
      const p = pts[r.maxSpeed];
      add('Vitesse max', `${nf(this.st.maxSpeed)} km/h`, `${hhmm(p.t)}${p.where ? ` · ${p.where}` : ''}`, () => this.jump(r.maxSpeed!));
    }
    if (r.biggestRun !== undefined) {
      const s = segs[r.biggestRun];
      add('Plus grande descente', `${nf(s.down)} m`, `Descente ${s.n} · ${hhmm(s.t0)}`, () => this.selectSegment(r.biggestRun!));
    }
    if (r.longestRun !== undefined) {
      const s = segs[r.longestRun];
      add('Plus longue descente', formatDistance(s.dist), `Descente ${s.n} · ${hhmm(s.t0)}`, () => this.selectSegment(r.longestRun!));
    }
    if (r.altMax !== undefined) {
      const p = pts[r.altMax];
      add('Point le plus haut', `${nf(p.alt ?? 0)} m`, hhmm(p.t), () => this.jump(r.altMax!));
    }
    return items.length ? el('div', {}, el('h4', {}, 'Chiffres clés'), el('div', { class: 'rpl-records' }, ...items)) : el('div');
  }

  private segmentsView(): HTMLElement {
    const segs = this.tl.segments;
    if (!segs.length) return el('div');
    this.segRows = segs.map((s, k) => {
      const b = button('', 'Voir ce passage sur la carte et les graphiques', () => this.selectSegment(k), `rpl-seg ${s.type}`);
      const mark =
        s.type === 'lift'
          ? glyphNode(LIFT_GROUPS[liftGroupOf(s.kinds[0] ?? '')].icon, 16)
          : el('span', { class: 'rpl-seg-dots' }, ...(s.kinds.length ? s.kinds : ['']).map((k) => el('i', { class: 'trk-dot', style: `background:${pisteColor(k)}` })));
      const title = s.type === 'run' ? `Descente ${s.n}` : s.names[0] ? `Remontée ${s.names[0]}` : 'Remontée';
      const names = s.type === 'run' ? (s.names.length ? s.names.join(', ') : 'hors piste connue') : '';
      const figures =
        s.type === 'run'
          ? `${nf(s.down)} m · ${formatDistance(s.dist)} · max ${nf(s.maxSpeed)} km/h · ${formatDuration(s.t1 - s.t0)}`
          : `+${nf(s.up)} m · ${formatDuration(s.t1 - s.t0)}`;
      b.append(
        el('span', { class: 'rpl-seg-time' }, hhmm(s.t0)),
        mark,
        el('span', { class: 'rpl-seg-main' }, el('strong', {}, title), names ? el('span', {}, names) : '', el('small', {}, figures)),
      );
      return b;
    });
    return el('details', { class: 'trk-list', open: '' }, el('summary', {}, `Déroulé de la journée (${segs.filter((s) => s.type === 'run').length} descentes)`), ...this.segRows);
  }

  private jump(i: number): void {
    this.stop();
    this.selected = -1;
    this.layer.select(undefined);
    const p = this.tl.points[i];
    this.setIndex(i, false);
    this.layer.follow([p.lng, p.lat]);
  }

  private selectSegment(k: number): void {
    this.stop();
    const s: DaySegment = this.tl.segments[k];
    const part = this.tl.points.slice(s.i0, s.i1 + 1);
    this.selected = k;
    this.layer.select(part.map((p) => [p.lng, p.lat] as [number, number]));
    this.layer.fitPoints(part);
    this.setIndex(s.i0, false);
    for (const [j, row] of this.segRows.entries()) row.classList.toggle('on', j === this.selected);
  }
}

/** Marges des graphiques (place des graduations). */
const CH = { left: 38, right: 8, top: 8, bottom: 16 };
