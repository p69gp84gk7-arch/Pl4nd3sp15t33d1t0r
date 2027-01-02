/**
 * L'ordinateur du nivoculteur : la supervision de l'installation. Vue d'ensemble (l'eau et l'air, de
 * la salle des machines aux canons), carte, canons par piste, machines, et alarmes.
 *
 * L'écran est construit une fois à l'ouverture d'un onglet, puis seuls ses chiffres changent.
 */
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { alarmOf, nameOf, TIMES, type Fault, type Shift } from './faults';
import { bestOpening, clockText, DAY, PLANT, progress, quality, SPEC, tempAt, wetBulb, type Gun, type Machine, type Net, type Opening, type Weather } from './snowmaking';
import { windFrom } from './sitePanel';
import type { World } from './world';

export interface PcHost {
  net(): Net;
  shift(): Shift;
  weather(): Weather;
  /** Le temps prévu après `min` minutes de poste. */
  ahead(min: number): Weather;
  /** Minutes depuis le début du poste. */
  minute(): number;
  world(): World;
  /** Le plan des pistes vu de dessus, et là où est le nivoculteur. */
  plan(): HTMLCanvasElement;
  me(): { x: number; y: number };
  /** Production (m³/h) et température humide au fil du poste. */
  trend(): { min: number; snow: number; wet: number }[];
  /** Changer un canon, une machine, un réglage. */
  gun(g: Gun, on: boolean): void;
  open(g: Gun, opening: Opening): void;
  machine(m: Machine, on: boolean): void;
  auto(on: boolean): void;
  pressure(bar: number): void;
  rearm(f: Fault): void;
  target(job: Fault | Gun): void;
  close(): void;
}

const DEG = 180 / Math.PI;
const num = (v: number, d = 0) => v.toFixed(d).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, d ? '' : ' ').replace(/^-/, '−');
const TABS: [string, IconName, string][] = [
  ['vue', 'layout', 'Vue d’ensemble'],
  ['carte', 'map', 'Carte'],
  ['canons', 'snowflake', 'Enneigeurs'],
  ['machines', 'cog', 'Machines'],
  ['alarmes', 'alert', 'Alarmes'],
];
type Tab = 'vue' | 'carte' | 'canons' | 'machines' | 'alarmes';

/** L'état d'un canon, en deux mots, et sa couleur. */
export function gunState(g: Gun): { text: string; cls: 'run' | 'wait' | 'fault' | 'off' } {
  if (g.fault) return { text: g.fault.down ? 'renversé' : 'en panne', cls: 'fault' };
  if (g.state === 'run' && g.hit < 0.5) return { text: 'à côté de la piste', cls: 'wait' };
  if (g.state === 'run' && quality(g.slush) !== 'good') return { text: quality(g.slush) === 'ice' ? 'fait de la glace' : 'neige humide', cls: 'wait' };
  if (g.state === 'run') return { text: g.kind === 'rubis' ? `souffle · ${g.crowns} couronne${g.crowns > 1 ? 's' : ''}` : 'souffle', cls: 'run' };
  if (g.state === 'start') return { text: 'démarre', cls: 'wait' };
  if (g.on) return { text: g.why || 'attend', cls: 'wait' };
  return { text: 'arrêté', cls: 'off' };
}
export const machineState = (m: Machine): { text: string; cls: 'run' | 'wait' | 'fault' | 'off' } =>
  m.fault ? { text: 'en panne', cls: 'fault' } : m.speed > 0.97 ? { text: 'en marche', cls: 'run' } : m.speed > 0.03 ? { text: m.on ? 'démarre' : 'ralentit', cls: 'wait' } : { text: m.on ? 'démarre' : 'à l’arrêt', cls: m.on ? 'wait' : 'off' };

const GUN_COLOR = { run: '#2f9dff', wait: '#ffb02e', fault: '#ff3b30', off: '#8a97a5' };

export class PlantPc {
  readonly root = el('div', { class: 'pc', hidden: '', role: 'dialog', 'aria-label': 'Ordinateur : neige de culture' });
  private tab: Tab = 'vue';
  private tabs = {} as Record<Tab, HTMLButtonElement>;
  private body = el('div', { class: 'pc-body' });
  private clockEl = el('b', {});
  private weatherEl = el('span', {});
  private bell = el('i', { class: 'pc-bell' }, '');
  /** Ce qui change tout seul dans l'onglet ouvert. */
  private live: (() => void)[] = [];
  private age = 1;
  private picked?: Gun;
  private open_ = new Set<string>();

  constructor(private host: PcHost) {
    const nav = el('nav', { class: 'pc-tabs', role: 'tablist' });
    for (const [id, glyph, label] of TABS) {
      const b = el('button', { type: 'button', role: 'tab' }, icon(glyph, 18), el('span', {}, label)) as HTMLButtonElement;
      if (id === 'alarmes') b.append(this.bell);
      b.addEventListener('click', () => this.show(id as Tab));
      this.tabs[id as Tab] = b;
      nav.append(b);
    }
    const close = el('button', { type: 'button', class: 'pc-close', title: 'Fermer (Échap)', 'aria-label': 'Fermer' }, icon('x', 22));
    close.addEventListener('click', () => this.host.close());
    this.root.append(el('div', { class: 'pc-window' }, el('header', {}, icon('snowflake', 20), el('strong', {}, 'Neige de culture'), this.clockEl, this.weatherEl, close), nav, this.body));
  }

  get open(): boolean {
    return !this.root.hidden;
  }

  show(tab: Tab = this.tab): void {
    this.tab = tab;
    this.root.hidden = false;
    for (const [id, b] of Object.entries(this.tabs)) b.setAttribute('aria-selected', String(id === tab));
    this.live = [];
    this.body.className = `pc-body pc-${tab}`;
    this.body.replaceChildren(...{ vue: () => this.overview(), carte: () => this.map(), canons: () => this.guns(), machines: () => this.machines(), alarmes: () => this.alarms() }[tab]());
    this.body.scrollTop = 0;
    this.refresh();
  }

  hide(): void {
    this.root.hidden = true;
    this.live = [];
  }

  /** Un canon choisi sur la carte, ou sur place. */
  pick(g: Gun): void {
    this.picked = g;
  }

  update(dt: number): void {
    if (!this.open) return;
    this.age += dt;
    if (this.age < 0.4) return;
    this.refresh();
  }

  private refresh(): void {
    this.age = 0;
    const w = this.host.weather();
    this.set(this.clockEl, clockText(this.host.minute()));
    this.set(this.weatherEl, `${num(w.temp, 1)} °C · ${num(w.rh)} % · vent ${num(w.wind * 3.6)} km/h ${windFrom(w.from)}`);
    const open = this.host.shift().open.length;
    this.set(this.bell, open ? String(open) : '');
    for (const f of this.live) f();
  }

  private set(e: HTMLElement | SVGElement, text: string): void {
    if (e.textContent !== text) e.textContent = text;
  }
  /** Un texte qui se met à jour. */
  private text(make: () => string, cls = '', tag: 'span' | 'b' | 'small' = 'span'): HTMLElement {
    const e = el(tag, cls ? { class: cls } : {});
    this.live.push(() => this.set(e, make()));
    return e;
  }
  /** Une pastille d'état : couleur et mot. */
  private state(make: () => { text: string; cls: string }): HTMLElement {
    const e = el('span', {});
    const word = el('span', {});
    e.append(el('i', {}), word);
    this.live.push(() => {
      const s = make();
      if (e.className !== `pc-state ${s.cls}`) e.className = `pc-state ${s.cls}`;
      this.set(word, s.text);
    });
    return e;
  }
  /** Un interrupteur. */
  private toggle(label: string, on: () => boolean, change: (v: boolean) => void): HTMLElement {
    const b = el('button', { type: 'button', role: 'switch', class: 'pc-switch', 'aria-label': label }, el('i', {}));
    this.live.push(() => b.setAttribute('aria-checked', String(on())));
    b.addEventListener('click', () => {
      change(!on());
      b.setAttribute('aria-checked', String(on()));
    });
    return b;
  }

  // ---------- Vue d'ensemble ----------

  private overview(): HTMLElement[] {
    const net = () => this.host.net();
    const running = (zone?: number) => net().guns.filter((g) => g.state === 'run' && (!zone || g.zone === zone)).length;
    const tile = (glyph: IconName, label: string, value: () => string, sub: () => string) => el('div', { class: 'pc-tile' }, icon(glyph, 18), el('small', {}, label), this.text(value, '', 'b'), this.text(sub, 'pc-sub'));
    const wet = (alt: number) => wetBulb(tempAt(this.host.weather(), alt), this.host.weather().rh);
    const tiles = el(
      'div',
      { class: 'pc-tiles' },
      tile('thermometer', 'Température humide', () => `${num(wet(net().alt[0] + 200), 1)} °C`, () => `en haut ${num(wet(2100), 1)} °C · ${wet(1650) < -8 ? 'excellent' : wet(1650) < -5 ? 'très bon' : wet(1650) < -3 ? 'possible' : 'trop doux'}`),
      tile('snowflake', 'Canons en marche', () => `${running()} / ${net().guns.length}`, () => `${net().guns.filter((g) => g.on && g.state === 'wait').length} en attente`),
      tile('droplet', 'Eau', () => `${num(net().flow)} m³/h`, () => `${num(net().water)} m³ depuis 7 h`),
      tile('mountain-snow', 'Neige', () => `${num(net().guns.reduce((a, g) => a + g.rate, 0))} m³/h`, () => `${num(net().snow)} m³ · ${num(net().snow ? (net().useful / net().snow) * 100 : 100)} % sur les pistes`),
      tile('zap', 'Électricité', () => `${num(net().power)} kW`, () => `pression de consigne ${num(net().set)} bar`),
    );
    return [this.goals(), this.forecast(), tiles, this.scheme(), el('div', { class: 'pc-charts' }, this.chart('Neige produite', 'm³/h', (t) => t.snow, true), this.chart('Température humide à 1 650 m', '°C', (t) => t.wet, false))];
  }

  /** Les pistes à enneiger aujourd'hui : où elles en sont, et leurs canons. */
  private goals(): HTMLElement {
    const { goals } = this.host.shift();
    const net = () => this.host.net();
    return el(
      'div',
      { class: 'pc-goals' },
      ...goals.map((g) => {
        const list = () => net().guns.filter((q) => q.piste === g.piste);
        const bar = el('i', {});
        const done = () => progress(net(), g);
        this.live.push(() => {
          bar.style.width = `${(done() * 100).toFixed(1)}%`;
          bar.classList.toggle('done', done() >= 1);
        });
        const all = el('button', { type: 'button' }, this.text(() => (list().every((q) => q.on) ? 'Arrêter ses canons' : 'Allumer ses canons')));
        all.addEventListener('click', () => {
          const on = !list().every((q) => q.on);
          for (const q of list()) this.host.gun(q, on);
          this.refresh();
        });
        const off = () => list().filter((q) => q.state === 'run' && q.hit < 0.5).length;
        return el(
          'section',
          {},
          el('p', {}, el('b', {}, g.piste), this.text(() => (done() >= 1 ? 'enneigée' : `${Math.floor(done() * 100)} %`), 'pc-part')),
          el('div', { class: 'pc-bar' }, bar),
          this.text(() => `${num(net().fell[g.piste] ?? 0)} m³ sur ${num(g.target)} · ${list().filter((q) => q.state === 'run').length} / ${list().length} canons`, 'pc-sub'),
          this.text(() => (off() ? `${off()} à tourner : la neige tombe à côté` : ''), 'pc-bad'),
          all,
        );
      }),
    );
  }

  /** Le froid et le vent des prochaines heures : de quoi choisir quels canons ouvrir, et jusqu'à quand. */
  private forecast(): HTMLElement {
    const low = this.host.net().alt[0] + 150;
    const wet = (w: Weather, alt: number) => wetBulb(tempAt(w, alt), w.rh);
    const cell = (min: () => number, cls = '') => {
      const at = () => this.host.ahead(min());
      const best = (alt: number) => bestOpening(wet(at(), alt));
      const arrow = el('span', { class: 'pc-wind' }, icon('arrow-big-up', 15));
      // La flèche montre où va le vent.
      this.live.push(() => (arrow.style.transform = `rotate(${(at().from * DEG + 180).toFixed(0)}deg)`));
      return el(
        'td',
        cls ? { class: cls } : {},
        el('b', {}, this.text(() => `${num(wet(at(), low), 1)}°`)),
        this.text(() => (best(low) ? `ouverture ${best(low)}` : 'trop doux'), 'pc-sub'),
        el('b', {}, this.text(() => `${num(wet(at(), 2050), 1)}°`)),
        this.text(() => (best(2050) ? `ouverture ${best(2050)}` : 'trop doux'), 'pc-sub'),
        el('span', { class: 'pc-gust' }, arrow, this.text(() => num(at().wind * 3.6))),
      );
    };
    const now = () => this.host.minute();
    const next = (k: number) => () => Math.min(DAY.minutes, Math.ceil((now() + 1) / 60) * 60 + (k - 1) * 60);
    const times = [now, ...[1, 2, 3, 4].map(next)];
    return el(
      'div',
      { class: 'pc-forecast' },
      el(
        'table',
        {},
        el('tr', {}, el('th', {}, 'Température humide'), ...times.map((t, k) => el('th', {}, k ? this.text(() => `${Math.floor((DAY.from + t()) / 60)} h`) : 'Maintenant'))),
        el('tr', {}, el('th', {}, el('span', {}, `En bas (${num(low)} m)`), el('span', {}, 'En haut (2 050 m)'), el('span', {}, 'Vent (km/h)')), ...times.map((t, k) => cell(t, k ? '' : 'now'))),
      ),
      el('p', { class: 'pc-sub' }, 'L’ouverture est le nombre de couronnes que ce froid supporte. Plus ouvert, l’eau ne gèle plus : la neige est humide, puis c’est de la glace.'),
    );
  }

  /** Choisir l'ouverture d'un canon, ou de toute une piste ; l'automate n'existe qu'en Débutant. */
  private opening(label: string, list: () => Gun[]): HTMLElement {
    const box = el('span', { class: 'pc-open-set', role: 'group', 'aria-label': label });
    const all: [Opening, string, string][] = [[0, 'Auto', 'L’automate suit le froid'], [1, '1', 'Petite ouverture'], [2, '2', 'Ouverture moyenne'], [3, '3', 'Grande ouverture']];
    for (const [o, text, tip] of all) {
      const b = el('button', { type: 'button', title: tip }, text);
      b.addEventListener('click', (e) => {
        e.preventDefault();
        for (const g of list()) this.host.open(g, o);
        this.refresh();
      });
      this.live.push(() => {
        b.hidden = !o && this.host.shift().level === 'pro';
        b.setAttribute('aria-pressed', String(list().every((g) => g.open === o)));
      });
      box.append(b);
    }
    return box;
  }

  /** Le schéma de l'installation : le lac, les deux salles, l'air et les canons. */
  private scheme(): HTMLElement {
    const net = () => this.host.net();
    const block = (cls: string, glyph: IconName, title: string, ...lines: HTMLElement[]) => el('div', { class: `pc-block ${cls}` }, el('p', {}, icon(glyph, 16), title), ...lines);
    const flow = (cls: string, label: () => string, on: () => boolean) => {
      const e = el('div', { class: `pc-flow ${cls}` }, this.text(label), el('i', {}));
      this.live.push(() => e.classList.toggle('on', on()));
      return e;
    };
    const lights = (list: () => Machine[]) => {
      const row = el('div', { class: 'pc-lights' });
      const dots = list().map((m) => {
        const d = el('span', { title: nameOf({ machine: m }) }, m.id);
        this.live.push(() => (d.className = machineState(m).cls));
        return d;
      });
      row.append(...dots);
      return row;
    };
    const run = (zone: number) => net().guns.filter((g) => g.zone === zone && g.state === 'run').length;
    const all = (zone: number) => net().guns.filter((g) => g.zone === zone).length;
    const water = (zone: number) => net().guns.reduce((a, g) => a + (g.zone === zone ? g.flow : 0), 0);
    return el(
      'div',
      { class: 'pc-scheme' },
      block('lake', 'droplet', 'Le lac', this.text(() => `${num(net().water)} m³ pris`, 'pc-sub')),
      flow('water', () => `${num(net().flow)} m³/h`, () => net().flow > 1),
      block('sdm', 'cog', `Salle 1 · ${num(net().alt[0])} m`, lights(() => net().pumps), lights(() => net().comps), this.text(() => `eau ${num(net().out)} bar · air ${num(net().air, 1)} bar`, 'pc-sub')),
      flow('water', () => `${num(net().out)} bar`, () => water(1) > 1),
      block('field', 'snowflake', 'Canons du bas', this.text(() => `${run(1)} / ${all(1)} en marche`, '', 'b'), this.text(() => `${num(water(1))} m³/h`, 'pc-sub')),
      flow('water up', () => 'monte à la salle 2', () => water(2) > 1),
      block('sdm', 'cog', `Salle 2 · ${num(net().alt[1])} m`, lights(() => net().boosts), this.text(() => `eau ${num(net().out2)} bar`, 'pc-sub')),
      flow('water', () => `${num(net().out2)} bar`, () => water(2) > 1),
      block('field', 'snowflake', 'Canons du haut', this.text(() => `${run(2)} / ${all(2)} en marche`, '', 'b'), this.text(() => `${num(water(2))} m³/h`, 'pc-sub')),
    );
  }

  /** Une petite courbe depuis le début du poste ; on y lit la valeur sous le doigt. */
  private chart(title: string, unit: string, of: (t: { snow: number; wet: number }) => number, zero: boolean): HTMLElement {
    const NS = 'http://www.w3.org/2000/svg';
    const make = (tag: string, attrs: Record<string, string>) => {
      const e = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      return e;
    };
    const [W, H, L, B] = [420, 118, 40, 18];
    const svg = make('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${title} (${unit})` });
    const grid = make('g', { class: 'pc-grid' });
    const line = make('path', { class: 'pc-line', fill: 'none' });
    const cross = make('line', { class: 'pc-cross', y1: '8', y2: String(H - B) });
    const dot = make('circle', { class: 'pc-dot', r: '4' });
    svg.append(grid, line, cross, dot);
    const tip = el('span', { class: 'pc-tip' });
    const x = (min: number) => L + (Math.min(1, min / DAY.minutes) * (W - L - 10));
    let at: number | undefined;
    const draw = () => {
      const list = this.host.trend();
      const values = list.map(of);
      let [lo, hi] = [Math.min(...values), Math.max(...values)];
      if (!values.length) [lo, hi] = [0, 1];
      if (zero) lo = 0;
      const step = [0.5, 1, 2, 5, 10, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => (hi - lo) / s <= 3) ?? 10000;
      [lo, hi] = [Math.floor(lo / step) * step, Math.max(Math.ceil(hi / step) * step, Math.floor(lo / step) * step + step)];
      const y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (H - B - 8);
      const marks: SVGElement[] = [];
      for (let v = lo; v <= hi + 1e-6; v += step) {
        const t = make('text', { x: String(L - 6), y: String(y(v) + 3.5), 'text-anchor': 'end' });
        t.textContent = num(v, step < 1 ? 1 : 0);
        marks.push(make('line', { x1: String(L), x2: String(W - 10), y1: String(y(v)), y2: String(y(v)) }), t);
      }
      for (let m = 0; m <= DAY.minutes; m += 120) {
        const t = make('text', { x: String(x(m)), y: String(H - 4), 'text-anchor': 'middle' });
        t.textContent = `${(DAY.from + m) / 60} h`;
        marks.push(t);
      }
      grid.replaceChildren(...marks);
      line.setAttribute('d', list.map((t, i) => `${i ? 'L' : 'M'}${x(t.min).toFixed(1)} ${y(of(t)).toFixed(1)}`).join(''));
      const k = at === undefined ? list.length - 1 : list.reduce((best, t, i) => (Math.abs(x(t.min) - at!) < Math.abs(x(list[best].min) - at!) ? i : best), 0);
      const q = list[k];
      if (!q) return;
      dot.setAttribute('cx', String(x(q.min)));
      dot.setAttribute('cy', String(y(of(q))));
      cross.setAttribute('x1', String(x(q.min)));
      cross.setAttribute('x2', String(x(q.min)));
      cross.style.opacity = at === undefined ? '0' : '1';
      this.set(tip, `${clockText(q.min)} · ${num(of(q), unit === '°C' ? 1 : 0)} ${unit}`);
    };
    svg.addEventListener('pointermove', (e) => {
      const r = svg.getBoundingClientRect();
      at = (((e as PointerEvent).clientX - r.left) / r.width) * W;
      draw();
    });
    svg.addEventListener('pointerleave', () => {
      at = undefined;
      draw();
    });
    this.live.push(draw);
    return el('figure', {}, el('figcaption', {}, el('span', {}, title), tip), svg as unknown as HTMLElement);
  }

  // ---------- La carte ----------

  private map(): HTMLElement[] {
    const w = this.host.world();
    const base = this.host.plan();
    // Seulement la partie du domaine où il y a des canons.
    const scale = base.width / (w.cols * w.cell);
    const side = (list: number[], low: number, size: number): [number, number] => {
      const a = Math.max(0, (Math.min(...list) - low) * scale - 160 * scale);
      return [a, Math.min(size, (Math.max(...list) - low) * scale + 160 * scale) - a];
    };
    const [left, wide] = side(w.cannons.map((c) => c.x), w.west, base.width);
    const [top, high] = side(w.cannons.map((c) => -c.y), -w.north, base.height);
    const zoom = Math.max(1, Math.min(3, 1500 / wide));
    const canvas = el('canvas', { width: String(Math.round(wide * zoom)), height: String(Math.round(high * zoom)), 'aria-label': 'Carte des canons' }) as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    const to = (x: number, y: number): [number, number] => [((x - w.west) * scale - left) * zoom, ((w.north - y) * scale - top) * zoom];
    const card = el('div', { class: 'pc-card' });
    const draw = () => {
      if (!ctx) return;
      ctx.drawImage(this.host.plan(), left, top, wide, high, 0, 0, canvas.width, canvas.height);
      const r = canvas.width / 150;
      const dot = (x: number, y: number, size: number, color: string, ring: string) => {
        ctx.beginPath();
        ctx.arc(x, y, size, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = r * 0.35;
        ctx.strokeStyle = ring;
        ctx.stroke();
      };
      const guns = [...this.host.net().guns].sort((a, b) => +!!a.fault - +!!b.fault);
      for (const g of guns) {
        const c = w.cannons[g.n];
        const [x, y] = to(c.x, c.y);
        dot(x, y, g.fault ? r * 1.5 : g.kind === 'tr8' ? r * 1.15 : r * 0.85, GUN_COLOR[gunState(g).cls], g === this.picked ? '#111' : '#fff');
      }
      const me = this.host.me();
      const [mx, my] = to(me.x, me.y);
      dot(mx, my, r * 0.9, '#111', '#ffd400');
    };
    this.live.push(draw);
    const pick = (g: Gun | undefined) => {
      this.picked = g;
      const keep = this.live;
      this.live = [];
      card.replaceChildren(...(g ? this.gunCard(g) : [el('p', { class: 'pc-sub' }, 'Touchez un canon pour voir ce qu’il fait, l’allumer ou l’arrêter.'), this.legend()]));
      cardLive = this.live;
      this.live = keep;
      for (const f of cardLive) f();
      draw();
    };
    let cardLive: (() => void)[] = [];
    this.live.push(() => cardLive.forEach((f) => f()));
    canvas.addEventListener('click', (e) => {
      const r = canvas.getBoundingClientRect();
      const [px, py] = [((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * canvas.height];
      let best: Gun | undefined;
      let near = (26 / r.width) * canvas.width;
      for (const g of this.host.net().guns) {
        const c = w.cannons[g.n];
        const [x, y] = to(c.x, c.y);
        const d = Math.hypot(x - px, y - py);
        if (d < near) [best, near] = [g, d];
      }
      pick(best);
    });
    pick(this.picked);
    return [el('div', { class: 'pc-map' }, canvas), card];
  }

  private legend(): HTMLElement {
    const item = (cls: string, label: string) => el('span', { class: `pc-state ${cls}` }, el('i', {}), el('span', {}, label));
    return el('p', { class: 'pc-legend' }, item('run', 'souffle'), item('wait', 'attend'), item('fault', 'en panne'), item('off', 'arrêté'), item('me', 'vous'));
  }

  private gunCard(g: Gun): HTMLElement[] {
    const row = (label: string, value: () => string) => el('p', {}, el('span', {}, label), this.text(value, '', 'b'));
    return [
      el('h3', {}, g.name, this.toggle(`Allumer ${g.name}`, () => g.on, (on) => this.host.gun(g, on))),
      el('p', { class: 'pc-sub' }, `${SPEC[g.kind].what} · ${g.piste} · ${num(g.alt)} m`),
      this.state(() => gunState(g)),
      row('Température humide', () => `${num(g.wet, 1)} °C`),
      row('Pression', () => `${num(g.press)} bar`),
      row('Eau', () => `${num(g.flow, 1)} m³/h`),
      row('Neige faite', () => `${num(g.snow)} m³`),
      row('Sur la piste', () => `${num(g.hit * 100)} %`),
      el('p', {}, el('span', {}, 'Ouverture'), this.opening(`Ouverture de ${g.name}`, () => [g])),
      this.goTo(g),
    ];
  }

  /** La flèche du jeu mènera à ce canon, pour le tourner. */
  private goTo(g: Gun): HTMLElement {
    const b = el('button', { type: 'button', class: 'pc-go' }, icon('locate', 15), 'Y aller');
    b.addEventListener('click', () => this.host.target(g.fault ?? g));
    return b;
  }

  // ---------- Les canons, par piste ----------

  private guns(): HTMLElement[] {
    const net = this.host.net();
    const asked = this.host.shift().goals.map((g) => g.piste);
    const rank = (p: string) => (asked.includes(p) ? asked.indexOf(p) : asked.length);
    const pistes = [...new Set(net.guns.map((g) => g.piste))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'fr'));
    return pistes.map((name) => {
      const list = net.guns.filter((g) => g.piste === name).sort((a, b) => b.alt - a.alt);
      const all = (on: boolean, label: string) => {
        const b = el('button', { type: 'button' }, label);
        b.addEventListener('click', (e) => {
          e.preventDefault();
          for (const g of list) this.host.gun(g, on);
          this.refresh();
        });
        return b;
      };
      const box = el('details', {}, el('summary', {}, icon('chevron-right', 16), el('b', {}, name), asked.includes(name) ? el('span', { class: 'pc-asked' }, 'à enneiger') : '', this.text(() => `${list.filter((g) => g.state === 'run').length} / ${list.length} en marche`, 'pc-sub'), this.text(() => (list.some((g) => g.fault) ? `${list.filter((g) => g.fault).length} en panne` : ''), 'pc-bad'), this.opening(`Ouverture, ${name}`, () => list), all(true, 'Allumer'), all(false, 'Arrêter')));
      // Les lignes ne sont écrites qu'à l'ouverture : il peut y avoir des centaines de canons.
      const fill = () => {
        if (box.childElementCount > 1) return;
        box.append(
          el(
            'ul',
            {},
            ...list.map((g) =>
              el('li', {}, el('b', {}, g.name), this.state(() => gunState(g)), this.text(() => `${num(g.wet, 1)} °C${g.on ? ` · ${num(g.hit * 100)} % sur la piste` : ''}`, 'pc-sub'), this.opening(`Ouverture de ${g.name}`, () => [g]), this.goTo(g), this.toggle(`Allumer ${g.name}`, () => g.on, (on) => this.host.gun(g, on))),
            ),
          ),
        );
        for (const f of this.live) f();
      };
      box.addEventListener('toggle', () => {
        if (!box.open) return void this.open_.delete(name);
        this.open_.add(name);
        fill();
      });
      if (this.open_.has(name)) {
        box.open = true;
        fill();
      }
      return box;
    });
  }

  // ---------- Les machines ----------

  private machines(): HTMLElement[] {
    const net = this.host.net();
    const card = (m: Machine) => {
      const use = () => (m.kind === 'pump' ? `${num((net.flow * m.speed) / Math.max(1, net.pumps.reduce((a, o) => a + o.speed, 0)))} m³/h` : m.kind === 'boost' ? `+${num(PLANT.lift)} bar` : `${num(net.air, 1)} bar`);
      return el('div', { class: 'pc-machine' }, el('b', {}, m.id), this.state(() => machineState(m)), this.text(() => (m.speed > 0.5 ? use() : m.fault ? m.fault.cause.alarm : ''), 'pc-sub'), this.toggle(nameOf({ machine: m }), () => m.on, (on) => this.host.machine(m, on)));
    };
    const slider = el('input', { type: 'range', min: String(PLANT.set[0]), max: String(PLANT.set[1]), step: '1', value: String(net.set), 'aria-label': 'Pression de consigne' }) as HTMLInputElement;
    slider.addEventListener('input', () => {
      this.host.pressure(+slider.value);
      this.refresh();
    });
    const group = (title: string, sub: () => string, list: Machine[]) => el('section', {}, el('h3', {}, title, this.text(sub, 'pc-sub')), el('div', { class: 'pc-machines-row' }, ...list.map(card)));
    return [
      el('div', { class: 'pc-setting' }, el('span', {}, el('b', {}, 'Automate'), el('small', {}, 'Il allume et arrête lui-même pompes et compresseurs selon la demande.')), this.toggle('Automate', () => net.auto, (on) => this.host.auto(on))),
      el('div', { class: 'pc-setting' }, el('span', {}, el('b', {}, 'Pression de consigne'), el('small', {}, 'Plus haute, elle sert les canons du haut ; il faut 16 bar au pied d’une perche.')), slider, this.text(() => `${num(net.set)} bar`, '', 'b')),
      group('Salle 1 · pompes', () => `demande ${num(net.want)} m³/h, ${num(net.cap)} possibles · ${num(net.out)} bar`, net.pumps),
      group('Salle 1 · compresseurs', () => `demande ${num(net.airUse)} Nm³/h, ${num(net.airCap)} possibles · ${num(net.air, 1)} bar`, net.comps),
      group('Salle 2 · pompes', () => `demande ${num(net.want2)} m³/h, ${num(net.cap2)} possibles · ${num(net.out2)} bar`, net.boosts),
    ];
  }

  // ---------- Les alarmes ----------

  private alarms(): HTMLElement[] {
    const list = el('ul', { class: 'pc-alarms' });
    const none = el('p', { class: 'pc-none' }, icon('circle-check', 26), 'Aucune alarme : tout tourne.');
    let key = '';
    let waits: (() => void)[] = [];
    this.live.push(() => {
      const shift = this.host.shift();
      const now = shift.open.map((f) => f.id).join();
      none.hidden = !!shift.open.length;
      if (now !== key || !waits.length) {
        key = now;
        waits = [];
        list.replaceChildren(
          ...[...shift.open].reverse().map((f) => {
            const m = f.machine;
            const go = el('button', { type: 'button', class: 'primary' }, icon('locate', 16), el('span', {}, 'J’y vais'));
            go.addEventListener('click', () => this.host.target(f));
            const re = el('button', { type: 'button' }, icon('rotate-cw', 16), el('span', {}, 'Réarmer à distance')) as HTMLButtonElement;
            re.addEventListener('click', () => {
              this.host.rearm(f);
              this.refresh();
            });
            const since = el('small', {});
            waits.push(() => {
              const s = Math.max(0, Math.round(shift.clock - f.since));
              this.set(since, `depuis ${s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`}`);
              const wait = Math.ceil(f.wait - shift.clock);
              re.disabled = wait > 0;
              this.set(re.lastElementChild as HTMLElement, wait > 0 ? `Sans effet (${wait} s)` : 'Réarmer à distance');
            });
            const pro = shift.level === 'pro';
            return el('li', {}, icon('alert', 22), el('div', {}, el('b', {}, nameOf(f)), el('span', {}, pro || f.down ? alarmOf(f, pro ? 'pro' : 'debutant') : `${f.cause.name} : ${f.cause.fix.toLowerCase()}`), el('small', {}, f.gun ? `${f.gun.piste} · ${num(f.gun.alt)} m · ` : `Salle des machines ${m!.kind === 'boost' ? 2 : 1} · `, since)), el('div', { class: 'pc-acts' }, go, pro ? re : ''));
          }),
        );
      }
      for (const f of waits) f();
    });
    const help = this.host.shift().level === 'pro' ? `Un réarmement à distance remet en route un défaut électrique ou de communication. S’il ne fait rien, il faut attendre ${TIMES.rearm} s avant de réessayer : sur place, on voit ce qui ne va pas.` : 'Choisissez une alarme : une flèche vous guide jusqu’au canon.';
    return [none, list, el('p', { class: 'pc-sub' }, help)];
  }
}
