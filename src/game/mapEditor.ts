/**
 * L'éditeur de carte du jeu, en plein écran : on y met des zones à plat, on y règle la largeur des
 * pistes, on y place les canons et les ancrages de treuil. Ce sont des retouches posées par-dessus le plan de
 * l'Éditeur (voir mapEdit.ts) ; chacune s'enregistre aussitôt et s'annule.
 */
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { BigMap, toScreen, type BigMapOptions } from './bigMap';
import { anchorsOf } from './groomer';
import { applyGuns, type GunEdits } from './guns';
import { flatOf, isWhole, LIMITS, newId, NO_EDITS, toldMap, within, type Flat, type FlatEdit, type MapEdits, type SpotEdit, type WidthEdit } from './mapEdit';
import { groundImage, planLabels, title, type PlanImage } from './plan';
import { crossAt, edgesAt, fadeOf, ovalDistance, ovalRing, type Point, type Ring } from './rings';
import { pisteColor } from './scene';
import { spotAt } from './startMap';
import { cellIndex, heightAt, paintWorld, pisteOutline, UNGROOMED, type GamePiste, type GameSource } from './world';

export type MapTool = keyof MapEdits;

const TOOLS: Record<MapTool, { label: string; glyph: IconName; hint: [touch: string, mouse: string] }> = {
  flats: {
    label: 'Plats',
    glyph: 'layers',
    hint: ['Touchez l’endroit à mettre à plat, ou un plat pour le régler.', 'Cliquez à l’endroit à mettre à plat, ou sur un plat pour le régler.'],
  },
  widths: {
    label: 'Pistes',
    glyph: 'swap',
    hint: ['Touchez une piste à l’endroit où vous voulez changer sa largeur.', 'Cliquez sur une piste à l’endroit où vous voulez changer sa largeur.'],
  },
  guns: {
    label: 'Canons',
    glyph: 'snowflake',
    hint: ['Touchez un canon pour le déplacer, ou un endroit libre pour en ajouter un.', 'Cliquez sur un canon pour le déplacer, ou à un endroit libre pour en ajouter un.'],
  },
  anchors: {
    label: 'Ancrages',
    glyph: 'anchor',
    hint: ['Touchez un ancrage pour le déplacer, ou un endroit libre pour en ajouter un.', 'Cliquez sur un ancrage pour le déplacer, ou à un endroit libre pour en ajouter un.'],
  },
};

/** Couleurs : plats ajoutés, plats des gares, canons, ancrages, et ce qui est choisi. */
const INK = { flat: '#0f766e', yard: '#5b6b80', gun: '#0277bd', anchor: '#e06500', on: '#7c2fd6', gone: '#8a94a3' };

export interface MapEditorOptions extends BigMapOptions {
  source: GameSource;
  edits: MapEdits;
  /** Les canons tels que le nivoculteur les a laissés. */
  guns: GunEdits;
  tool?: MapTool;
  save(e: MapEdits): void;
  close(): void;
  /** Aller voir cet endroit dans le jeu. */
  visit(x: number, y: number): void;
}

/** Ce qui est choisi sur la carte. */
type Pick =
  /** Un endroit libre, où l'on propose d'ajouter quelque chose. */
  | { what: 'new'; at: Point }
  /** Un plat ajouté (sa place dans la liste), ou celui d'une gare. */
  | { what: 'flat'; n: number }
  | { what: 'lift'; key: string }
  | { what: 'width'; piste: GamePiste; at: [number, number]; x: number; y: number; dir: number; half: number; whole: boolean }
  | { what: 'spot'; key: string };

/** Un canon ou un ancrage tel qu'on le voit sur la carte. */
interface Spot {
  key: string;
  x: number;
  y: number;
  label: string;
  fan: boolean;
  /** Sa place sur le plan, s'il en vient. */
  plan?: readonly number[];
  state?: 'moved' | 'added' | 'gone' | 'guess';
  /** Déplacé par le nivoculteur, dans son mode. */
  byGame?: boolean;
}

const MOST_UNDO = 100;
/** Les poignées sont posées un peu en dehors de ce qu'elles règlent (px). */
const GRIP = 20;
const round7 = (v: number) => +v.toFixed(7);
const metres = (v: number) => `${Math.round(v)}\u00a0m`;
const signed = (v: number, unit: string) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${String(Math.abs(v)).replace('.', ',')}\u00a0${unit}`;

export class MapEditor extends BigMap {
  private tool: MapTool;
  private edits: MapEdits;
  /** Le changement en cours (doigt posé, curseur tenu), pas encore gardé. */
  private trial?: MapEdits;
  private past: MapEdits[] = [];
  private next: MapEdits[] = [];
  private pick?: Pick;
  private seen?: Pick;
  private plain: PlanImage;
  private tinted?: PlanImage;
  private spots: Spot[] = [];
  /** Le contour de la piste choisie, avec le changement en cours. */
  private outline: Ring[] = [];
  /** La poignée tenue, et ce qu'elle réglait au départ. */
  private held?: { part: 'middle' | 'end' | 'side' | 'left' | 'right'; extra: number; base: number };
  private tabs = el('div', { class: 'map-tabs', role: 'tablist' });
  private fact = el('span');
  private undoBtn: HTMLButtonElement;
  private redoBtn: HTMLButtonElement;
  /** Le dernier pas aux flèches : plusieurs à la suite ne font qu'une annulation. */
  private stepped = 0;
  private late = 0;
  /** Les retouches que montre l'image du sol. */
  private painted?: MapEdits;

  constructor(private o: MapEditorOptions) {
    const done = el('button', { type: 'button', class: 'game-bigmap-close primary' }, icon('check'), 'Terminé');
    done.addEventListener('click', () => o.close());
    super(o, 'Éditeur de carte du jeu', [done], () => o.close());
    this.most = 8;
    this.edits = o.edits;
    this.tool = o.tool ?? 'flats';
    this.plain = o.ground;
    this.undoBtn = this.toolButton('undo', 'Annuler', () => this.undo());
    this.redoBtn = this.toolButton('redo', 'Rétablir', () => this.redo());
    this.root.classList.add('map-editor');
    this.root.append(this.tabs, el('div', { class: 'game-bigmap-tools left' }, this.undoBtn, this.redoBtn));
    this.rebuild();
    this.choose(this.tool);
  }

  // ---------- Ce qui change ----------

  private get now(): MapEdits {
    return this.trial ?? this.edits;
  }

  /** Montre un changement sans le garder : le doigt tient encore la poignée ou le curseur. */
  private test(e: MapEdits): void {
    this.trial = e;
    this.trace();
    // Les curseurs suivent la poignée qu'on tire.
    if (this.held) return this.tell();
    this.fact.textContent = this.told();
    this.redraw();
  }

  /** Garde un changement ; `join` : il continue le précédent, et s'annule avec lui. */
  private keep(e: MapEdits, join = false): void {
    this.trial = undefined;
    if (JSON.stringify(e) !== JSON.stringify(this.edits)) {
      if (!join) this.past = [...this.past, this.edits].slice(-MOST_UNDO);
      this.next = [];
      this.edits = e;
      this.o.save(e);
      this.rebuild();
    }
    this.tell();
  }

  private undo(): void {
    const e = this.past.pop();
    if (e) this.back(e, this.next);
  }
  private redo(): void {
    const e = this.next.pop();
    if (e) this.back(e, this.past);
  }
  private back(e: MapEdits, other: MapEdits[]): void {
    other.push(this.edits);
    this.trial = undefined;
    this.edits = e;
    this.o.save(e);
    this.rebuild();
    // Ce qui était choisi n'existe peut-être plus.
    const p = this.pick;
    if ((p?.what === 'flat' && !this.flatOn()) || (p?.what === 'spot' && !this.spots.some((s) => s.key === p.key))) this.pick = undefined;
    this.tell();
  }

  /** Repeint le plan avec les retouches ; le relief, lui, attend le retour au jeu. */
  private rebuild(): void {
    const { world: from, source, guns, lifts } = this.o;
    const w = { ...from, surf: new Uint8Array(from.surf.length), piste: new Uint16Array(from.piste.length) };
    paintWorld(w, source, this.edits);
    w.parks = from.parks;
    applyGuns(w, guns);
    this.world = w;
    this.spots = this.findSpots();
    this.trace();
    // Canons et ancrages se dessinent par-dessus : le sol ne change pas.
    const { flats, widths } = this.edits;
    if (this.painted?.flats === flats && this.painted.widths === widths) return;
    this.painted = this.edits;
    this.labels = planLabels(w, lifts);
    // L'image du sol est plus longue à peindre : après le geste.
    window.clearTimeout(this.late);
    const paint = () => {
      this.plain = groundImage(w);
      this.tinted = undefined;
      this.ground = this.tool === 'flats' ? this.tint() : this.plain;
      this.redraw();
    };
    if (this.size[0]) this.late = window.setTimeout(paint, 30);
    else paint();
  }

  private choose(tool: MapTool): void {
    this.tool = tool;
    this.pick = undefined;
    this.trial = undefined;
    this.ground = tool === 'flats' ? this.tint() : this.plain;
    this.spots = this.findSpots();
    this.tabs.replaceChildren(
      ...(Object.keys(TOOLS) as MapTool[]).map((id) => {
        const b = el('button', { type: 'button', role: 'tab', class: id === tool ? 'on' : '', 'aria-selected': String(id === tool) }, icon(TOOLS[id].glyph, 18), el('span', {}, TOOLS[id].label));
        b.addEventListener('click', () => this.choose(id));
        return b;
      }),
    );
    this.tell();
  }

  /** Le sol, avec en vert ce qui est déjà presque plat (moins de 5 %). */
  private tint(): PlanImage {
    if (this.tinted) return this.tinted;
    const { world: w, plain } = this;
    const { width: W, height: H } = plain.canvas;
    const canvas = el('canvas', { width: String(W), height: String(H) }) as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    if (!ctx) return plain;
    const img = ctx.createImageData(W, H);
    const d = Math.max(1, Math.round(6 / w.cell));
    const e = 2 * d * w.cell * w.relief;
    for (let py = 0; py < H; py++)
      for (let px = 0; px < W; px++) {
        const c = Math.max(d, Math.min(w.cols - 1 - d, Math.floor(px / plain.scale)));
        const r = Math.max(d, Math.min(w.rows - 1 - d, Math.floor(py / plain.scale)));
        const i = r * w.cols + c;
        const slope = Math.hypot(w.h[i + d] - w.h[i - d], w.h[i + d * w.cols] - w.h[i - d * w.cols]) / e;
        if (slope > 0.06) continue;
        img.data.set([24, 150, 84, slope < 0.05 ? 120 : 60], (py * W + px) * 4);
      }
    const green = el('canvas', { width: String(W), height: String(H) }) as HTMLCanvasElement;
    green.getContext('2d')?.putImageData(img, 0, 0);
    ctx.drawImage(plain.canvas, 0, 0);
    ctx.drawImage(green, 0, 0);
    return (this.tinted = { ...plain, canvas });
  }

  // ---------- Les plats ----------

  /** Les plats de la carte : ceux des gares, puis ceux qu'on a ajoutés. */
  private flats(): { f: Flat; pick: Extract<Pick, { what: 'flat' | 'lift' }>; own?: FlatEdit }[] {
    const { frame } = this.world;
    const edits = this.now.flats;
    const yards = this.world.flats.filter((f) => f.lift).map((f) => {
      const own = edits.find((e) => e.lift === f.lift);
      return { f: own ? { ...flatOf(frame, own), x: f.x, y: f.y } : f, pick: { what: 'lift' as const, key: f.lift! }, own };
    });
    return [...yards, ...edits.flatMap((own, n) => (own.lift ? [] : [{ f: flatOf(frame, own), pick: { what: 'flat' as const, n }, own }]))];
  }

  private flatOn(p = this.pick): ReturnType<MapEditor['flats']>[number] | undefined {
    if (p?.what === 'flat') return this.flats().find((o) => o.pick.what === 'flat' && o.pick.n === p.n);
    if (p?.what === 'lift') return this.flats().find((o) => o.pick.what === 'lift' && o.pick.key === p.key);
    return undefined;
  }

  /** Les retouches, avec ce changement sur le plat choisi. */
  private withFlat(change: Partial<FlatEdit>): MapEdits {
    const p = this.pick;
    const { flats } = this.edits;
    if (p?.what === 'flat') return { ...this.edits, flats: flats.map((f, n) => (n === p.n ? { ...f, ...change } : f)) };
    if (p?.what !== 'lift') return this.edits;
    if (flats.some((f) => f.lift === p.key)) return { ...this.edits, flats: flats.map((f) => (f.lift === p.key ? { ...f, ...change } : f)) };
    const f = this.world.flats.find((o) => o.lift === p.key);
    if (!f) return this.edits;
    return { ...this.edits, flats: [...flats, { at: this.place(f.x, f.y), long: f.long, wide: f.wide, dir: 0, slope: 0, rise: 0, edge: f.edge, groomed: true, lift: p.key, ...change }] };
  }

  /** « Gare du haut : Record ». */
  private yardName(key: string): string {
    const [, name, end] = /^(.*):([01])(?:#\d+)?$/.exec(key) ?? [];
    const lift = this.world.lifts.find((l) => (l.name.trim() || l.kind) === name);
    if (!lift) return 'Gare';
    const [a, b] = [lift.pts[0], lift.pts[lift.pts.length - 1]].map(([x, y]) => heightAt(this.world, x, y));
    const top = end === '1' ? b > a : a > b;
    return `Gare du ${top ? 'haut' : 'bas'}${lift.name ? ` : ${lift.name}` : ''}`;
  }

  // ---------- La largeur des pistes ----------

  /** Le contour de la piste choisie, avec le changement en cours. */
  private trace(): void {
    this.outline = this.pick?.what === 'width' ? pisteOutline(this.world, this.pick.piste, this.now) : [];
  }

  private same(e: WidthEdit, p: Extract<Pick, { what: 'width' }>): boolean {
    if (e.name !== p.piste.name || e.kind !== p.piste.kind) return false;
    if (isWhole(e)) return p.whole;
    return !p.whole && e.at[0] === p.at[0] && e.at[1] === p.at[1];
  }

  private widthOn(list = this.now.widths): WidthEdit | undefined {
    const p = this.pick;
    return p?.what === 'width' ? list.find((e) => this.same(e, p)) : undefined;
  }

  /** Les retouches, avec cette largeur pour la piste choisie (rien : sa largeur d'origine). */
  private withWidth(change: { all: number } | { left?: number; right?: number; reach?: number }): MapEdits {
    const p = this.pick;
    if (p?.what !== 'width') return this.edits;
    const had = this.widthOn(this.edits.widths);
    const base = { name: p.piste.name, kind: p.piste.kind, at: p.at };
    const e: WidthEdit =
      'all' in change ? { ...base, all: within(change.all, LIMITS.all) } : { ...base, dir: (p.dir * 180) / Math.PI, half: p.half, left: 0, right: 0, reach: 60, ...(had && !isWhole(had) ? had : {}), ...change };
    const none = isWhole(e) ? !e.all : !e.left && !e.right && !had;
    const rest = this.edits.widths.filter((o) => !this.same(o, p));
    return { ...this.edits, widths: none ? rest : [...rest, e] };
  }

  private pickPiste(x: number, y: number): void {
    const w = this.world;
    const near = 14 / this.view.k;
    // Une retouche déjà faite ici : on la reprend.
    for (const e of this.edits.widths) {
      if (isWhole(e)) continue;
      const [ex, ey] = w.frame.toLocal(e.at[0], e.at[1]);
      const piste = this.o.source.pistes.find((p) => p.name === e.name && p.kind === e.kind);
      if (!piste || Math.hypot(ex - x, ey - y) > Math.max(near, e.reach / 2)) continue;
      this.pick = { what: 'width', piste, at: [e.at[0], e.at[1]], x: ex, y: ey, dir: (e.dir * Math.PI) / 180, half: e.half, whole: false };
      return;
    }
    const top = this.o.source.pistes[(w.piste[cellIndex(w, x, y)] || 0) - 1];
    // Près d'un bord, le doigt tombe souvent juste à côté.
    const list = [...(top ? [top] : []), ...this.o.source.pistes].filter((p) => !UNGROOMED.has(p.kind));
    for (const piste of list) {
      if (piste !== top && !piste.areas.length) continue;
      const c = crossAt(pisteOutline(w, piste, this.edits), x, y);
      if (!c) continue;
      const at = this.place(c.x, c.y);
      const [cx, cy] = w.frame.toLocal(...at);
      this.pick = { what: 'width', piste, at, x: cx, y: cy, dir: c.dir, half: c.half, whole: false };
      return;
    }
    this.pick = undefined;
  }

  // ---------- Les canons et les ancrages ----------

  private get list(): 'guns' | 'anchors' {
    return this.tool === 'anchors' ? 'anchors' : 'guns';
  }

  private findSpots(): Spot[] {
    const w = this.world;
    const edits = this.edits[this.list];
    const state = (key: string): Spot['state'] => {
      const e = edits.find((o) => o.id === key);
      return !e ? undefined : e.from ? 'moved' : e.guess ? 'guess' : 'added';
    };
    const out: Spot[] =
      this.tool === 'guns'
        ? w.cannons.map((c) => ({ key: c.key!, x: c.x, y: c.y, label: c.num === undefined ? '' : String(c.num), fan: c.kind !== 'snow_lance', plan: c.plan, state: state(c.key!), byGame: !!c.moved }))
        : this.tool === 'anchors'
          ? w.guessAnchors
            ? anchorsOf(w).map((a, n) => ({ key: `jeu-${n + 1}`, x: a.x, y: a.y, label: '', fan: false, state: 'guess' }))
            : w.anchors.map((a) => ({ key: a.key!, x: a.x, y: a.y, label: a.num, fan: false, plan: a.plan, state: state(a.key!) }))
          : [];
    // Ce qu'on a enlevé reste marqué : on peut le remettre.
    if (this.tool === 'guns' || this.tool === 'anchors')
      for (const e of edits) {
        const at = e.gone && (e.from ?? e.at);
        if (!at || (e.from && !this.onPlan(e))) continue;
        const [x, y] = w.frame.toLocal(at[0], at[1]);
        out.push({ key: e.id, x, y, label: e.from ? e.id : '', fan: false, plan: e.from, state: 'gone' });
      }
    return out;
  }

  /** L'Éditeur a-t-il encore ce qu'on a enlevé ? */
  private onPlan(e: SpotEdit): boolean {
    const list = (this.tool === 'guns' ? this.o.source.cannons : this.o.source.anchors) ?? [];
    return list.some((c) => Math.abs(c.coord[0] - e.from![0]) + Math.abs(c.coord[1] - e.from![1]) < 1e-4);
  }

  private spotOn(): Spot | undefined {
    const p = this.pick;
    return p?.what === 'spot' ? this.spots.find((s) => s.key === p.key) : undefined;
  }

  /** La liste à changer : les ancrages devinés par le jeu y entrent au premier changement. */
  private ownList(): SpotEdit[] {
    const list = this.edits[this.list];
    if (this.tool !== 'anchors' || !this.world.guessAnchors) return list;
    return this.spots.filter((s) => s.state === 'guess').map((s) => ({ id: s.key, at: this.place(s.x, s.y), guess: true }));
  }

  /** Les retouches, avec ce canon ou cet ancrage changé. */
  private withSpot(s: Spot, change: Partial<SpotEdit>): MapEdits {
    const list = this.ownList();
    const had = list.find((e) => e.id === s.key);
    const e: SpotEdit = { ...(had ?? { id: s.key, from: [...(s.plan ?? this.place(s.x, s.y))], at: this.place(s.x, s.y) }), ...change };
    if (change.at) delete e.guess;
    return { ...this.edits, [this.list]: had ? list.map((o) => (o === had ? e : o)) : [...list, e] };
  }

  private removeSpot(s: Spot): MapEdits {
    if (s.plan || s.state === 'guess') return this.withSpot(s, { gone: true });
    return { ...this.edits, [this.list]: this.edits[this.list].filter((e) => e.id !== s.key) };
  }

  /** Remet à la place du plan. */
  private restoreSpot(s: Spot): MapEdits {
    const list = this.edits[this.list];
    return { ...this.edits, [this.list]: s.plan ? list.filter((e) => e.id !== s.key) : list.map((e) => (e.id === s.key ? { id: e.id, at: e.at, guess: true } : e)) };
  }

  private addSpot(x: number, y: number, kind?: SpotEdit['kind']): void {
    const list = this.ownList();
    const id = newId(list);
    const taken = this.spots.map((s) => Number(/\d+/.exec(s.label)?.[0] ?? 0));
    const name = this.tool === 'guns' || taken.some(Boolean) ? String(Math.max(0, ...taken) + 1) : undefined;
    this.pick = { what: 'spot', key: id };
    this.keep({ ...this.edits, [this.list]: [...list, { id, at: this.place(x, y), ...(kind ? { kind } : {}), ...(name ? { name } : {}) }] });
  }

  // ---------- Gestes ----------

  private place(x: number, y: number): [number, number] {
    const [lng, lat] = this.world.frame.toLngLat(x, y);
    return [round7(lng), round7(lat)];
  }

  /** Les poignées de ce qui est choisi, à l'écran. */
  private grips(): { part: NonNullable<MapEditor['held']>['part']; at: Point; way: number }[] {
    const to = (x: number, y: number, dir: number, d: number): Point => {
      const [px, py] = toScreen(this.view, ...this.size, x + Math.sin(dir) * d, y + Math.cos(dir) * d);
      return [px + Math.sin(dir) * GRIP, py - Math.cos(dir) * GRIP];
    };
    const flat = this.flatOn();
    if (flat) {
      const { x, y, long, wide, dir } = flat.f;
      const side = dir + Math.PI / 2;
      return [
        { part: 'end', at: to(x, y, dir, long / 2), way: dir },
        { part: 'side', at: to(x, y, side, wide / 2), way: side },
      ];
    }
    const p = this.pick;
    if (p?.what !== 'width' || !this.outline.length) return [];
    const [back, front] = edgesAt(this.outline, p.x, p.y, p.dir);
    return [
      { part: 'left', at: to(p.x, p.y, p.dir + Math.PI, back), way: p.dir + Math.PI },
      { part: 'right', at: to(p.x, p.y, p.dir, front), way: p.dir },
    ];
  }

  protected hold(p: Point, mouse: boolean): Point | undefined {
    const reach = mouse ? 15 : 26;
    const extra = GRIP / this.view.k;
    const grip = this.grips()
      .map((g) => ({ ...g, d: Math.hypot(g.at[0] - p[0], g.at[1] - p[1]) }))
      .sort((a, b) => a.d - b.d)[0];
    if (grip && grip.d < reach) {
      const k = this.pick;
      let base = 0;
      if (k?.what === 'width') {
        // Où serait ce bord sans la retouche : on règle l'écart avec lui.
        const e = this.widthOn(this.edits.widths);
        const [back, front] = edgesAt(this.outline, k.x, k.y, k.dir);
        const by = !e ? 0 : isWhole(e) ? e.all : grip.part === 'left' ? e.left : e.right;
        base = (grip.part === 'left' ? back : front) - by;
      }
      this.held = { part: grip.part, extra, base };
      return grip.at;
    }
    const flat = this.flatOn();
    if (flat?.pick.what === 'flat') {
      const [x, y] = this.groundAt(p);
      if (ovalDistance(flat.f, x, y) > 0) return undefined;
      this.held = { part: 'middle', extra, base: 0 };
      return toScreen(this.view, ...this.size, flat.f.x, flat.f.y);
    }
    const s = this.spotOn();
    if (!s || s.state === 'gone') return undefined;
    const at = toScreen(this.view, ...this.size, s.x, s.y);
    if (Math.hypot(at[0] - p[0], at[1] - p[1]) > reach) return undefined;
    this.held = { part: 'middle', extra, base: 0 };
    return at;
  }

  protected pull(x: number, y: number): void {
    const { held: h, pick: p } = this;
    if (!h || !p) return;
    const flat = this.flatOn();
    if (flat) {
      const { f } = flat;
      const d = Math.hypot(x - f.x, y - f.y);
      if (h.part === 'middle') this.test(this.withFlat({ at: this.place(x, y) }));
      else if (h.part === 'end') this.test(this.withFlat({ long: Math.round(within(2 * (d - h.extra), LIMITS.size)), dir: Math.round((((Math.atan2(x - f.x, y - f.y) * 180) / Math.PI + 360) % 360)) }));
      else this.test(this.withFlat({ wide: Math.round(within(2 * (Math.abs((x - f.x) * Math.cos(f.dir) - (y - f.y) * Math.sin(f.dir)) - h.extra), LIMITS.size)) }));
    } else if (p.what === 'width') {
      const d = ((x - p.x) * Math.sin(p.dir) + (y - p.y) * Math.cos(p.dir)) * (h.part === 'left' ? -1 : 1) - h.extra;
      const by = Math.round(d - h.base);
      if (p.whole) this.test(this.withWidth({ all: by }));
      else this.test(this.withWidth({ [h.part]: this.side(by, h.base) }));
    } else if (p.what === 'spot') {
      const s = this.spotOn();
      if (s) this.test(this.withSpot(s, { at: this.place(x, y) }));
    }
  }

  /** L'écart d'un bord : il ne passe jamais de l'autre côté du milieu. */
  private side(by: number, base: number): number {
    return within(by, [Math.max(LIMITS.side[0], Math.min(0, Math.ceil(2 - base))), LIMITS.side[1]]);
  }

  protected drop(): void {
    this.held = undefined;
    if (this.trial) this.keep(this.trial);
  }

  protected tap(x: number, y: number, mouse: boolean): void {
    const reach = (mouse ? 14 : 24) / this.view.k;
    if (this.tool === 'flats') {
      const on = this.flats()
        .filter(({ f }) => ovalDistance(f, x, y) < Math.min(reach, 10 / this.view.k))
        .sort((a, b) => a.f.long * a.f.wide - b.f.long * b.f.wide)[0];
      this.pick = on?.pick ?? { what: 'new', at: [x, y] };
    } else if (this.tool === 'widths') this.pickPiste(x, y);
    else {
      const near = this.spots
        .map((s) => ({ s, d: Math.hypot(s.x - x, s.y - y) + (s.state === 'gone' ? reach / 3 : 0) }))
        .sort((a, b) => a.d - b.d)[0];
      this.pick = near && near.d < reach ? { what: 'spot', key: near.s.key } : { what: 'new', at: [x, y] };
    }
    this.trace();
    this.tell();
  }

  protected focus(): Point | undefined {
    const p = this.pick;
    if (!p) return undefined;
    if (p.what === 'new') return p.at;
    if (p.what === 'width') return [p.x, p.y];
    const o = p.what === 'spot' ? this.spotOn() : this.flatOn()?.f;
    return o && [o.x, o.y];
  }

  /** Clavier : Suppr enlève, les flèches déplacent d'un mètre (cinq avec Maj), Ctrl+Z annule, Échap lâche puis ferme. */
  override key(e: KeyboardEvent): boolean {
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z' && !e.shiftKey) this.undo();
      else if (k === 'y' || k === 'z') this.redo();
      else return false;
      return true;
    }
    if (e.key === 'Escape' && this.pick) {
      this.pick = undefined;
      this.trial = undefined;
      this.trace();
      this.tell();
      return true;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const b = this.panel.querySelector<HTMLButtonElement>('button[data-do="remove"]');
      b?.click();
      return !!b;
    }
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, Point>)[e.key];
    const s = this.spotOn();
    const flat = this.pick?.what === 'flat' ? this.flatOn() : undefined;
    const o = flat?.f ?? (s?.state === 'gone' ? undefined : s);
    if (!way || !o) return super.key(e);
    const by = e.shiftKey ? 5 : 1;
    const at = this.place(...this.inside([o.x + way[0] * by, o.y + way[1] * by]));
    const join = e.timeStamp - this.stepped < 1500;
    this.stepped = e.timeStamp;
    this.keep(s ? this.withSpot(s, { at }) : this.withFlat({ at }), join);
    return true;
  }

  // ---------- Le panneau ----------

  private told(): string {
    const p = this.pick;
    const w = this.world;
    const flat = this.flatOn();
    if (flat) {
      const { f } = flat;
      const s = spotAt(w, f.x, f.y);
      return `${metres(f.long)} × ${metres(f.wide)} · ${Math.round(s.alt)}\u00a0m d’altitude`;
    }
    if (p?.what === 'width') {
      const c = this.outline.length ? edgesAt(this.outline, p.x, p.y, p.dir) : undefined;
      const open = c && crossAt(this.outline, p.x, p.y);
      const had = pisteOutline(w, p.piste, NO_EDITS);
      const before = crossAt(had, p.x, p.y) ? edgesAt(had, p.x, p.y, p.dir) : undefined;
      const was = before && Math.round(before[0] + before[1]);
      const is = open ? Math.round(c[0] + c[1]) : 0;
      return `Largeur ici : ${was === undefined || was === is ? `${is}\u00a0m` : `${was}\u00a0m → ${is}\u00a0m`}`;
    }
    const s = this.spotOn();
    if (!s) return '';
    if (s.state === 'gone') return 'Enlevé de la carte du jeu';
    const e = this.trial?.[this.list].find((o) => o.id === s.key)?.at;
    const [x, y] = e ? w.frame.toLocal(e[0], e[1]) : [s.x, s.y];
    const at = spotAt(w, x, y);
    return `${at.name}${at.what === 'forêt' ? ', dans la forêt' : ''} · ${Math.round(at.alt)}\u00a0m · pente\u00a0${Math.round(at.slope * 100)}\u00a0%`;
  }

  private button(glyph: IconName, label: string, run: () => void, cls = '', does = ''): HTMLElement {
    const b = el('button', { type: 'button', class: cls, ...(does ? { 'data-do': does } : {}) }, icon(glyph, 16), label);
    b.addEventListener('click', run);
    return b;
  }

  /** Un curseur : on voit le changement en le tenant, il est gardé en le lâchant. */
  private slide(label: string, value: number, [lo, hi]: readonly [number, number], step: number, say: (v: number) => string, change: (v: number) => MapEdits): HTMLElement {
    const out = el('output', {}, say(value));
    const input = el('input', { type: 'range', min: String(lo), max: String(hi), step: String(step), value: String(value), 'aria-label': label }) as HTMLInputElement;
    let keyed = false;
    input.addEventListener('keydown', () => (keyed = true));
    input.addEventListener('pointerdown', () => (keyed = false));
    input.addEventListener('input', () => {
      out.textContent = say(Number(input.value));
      this.test(change(Number(input.value)));
    });
    input.addEventListener('change', () => {
      this.keep(change(Number(input.value)));
      // Aux flèches du clavier, on garde le même curseur en main.
      if (keyed) this.panel.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)?.focus();
    });
    return el('label', { class: 'map-slide' }, el('span', {}, label, out), input);
  }

  private choice<T extends string>(list: Record<T, string>, on: T, run: (id: T) => void): HTMLElement {
    return el(
      'div',
      { class: 'map-choice' },
      ...(Object.keys(list) as T[]).map((id) => {
        const b = el('button', { type: 'button', class: id === on ? 'on' : '', 'aria-pressed': String(id === on) }, list[id]);
        b.addEventListener('click', () => run(id));
        return b;
      }),
    );
  }

  private tell(): void {
    this.undoBtn.disabled = !this.past.length;
    this.redoBtn.disabled = !this.next.length;
    this.fact.textContent = this.told();
    const body = this.body();
    this.panel.replaceChildren(...body);
    this.panel.classList.toggle('wide', !!this.pick && this.pick.what !== 'new');
    // Le panneau ne cache ni ce qu'on vient de choisir, ni ses poignées.
    const at = this.pick !== this.seen && this.focus();
    this.seen = this.pick;
    if (at) this.show(at, ...this.grips().map((g) => this.groundAt(g.at)));
    this.redraw();
  }

  private head(name: string, color: string, ...more: (HTMLElement | string)[]): HTMLElement {
    const shut = this.button('x', '', () => this.key(new KeyboardEvent('keydown', { key: 'Escape' })), 'map-shut');
    shut.setAttribute('aria-label', 'Fermer ce réglage');
    return el('div', { class: 'map-head' }, el('i', { class: 'game-dot', style: `background:${color}` }), el('div', { class: 'game-bigmap-spot' }, el('b', {}, name), this.fact), ...more, shut);
  }

  private body(): (HTMLElement | string)[] {
    const p = this.pick;
    const { tool, edits } = this;
    const t = this.o.touch;
    if (!p) {
      const n = (edits[tool] as unknown[]).length;
      const count = toldMap({ ...NO_EDITS, [tool]: edits[tool] });
      return [
        el('p', {}, tool === 'flats' ? el('span', { class: 'map-key' }, 'déjà plat') : '', TOOLS[tool].hint[t ? 0 : 1], tool === 'anchors' && this.world.guessAnchors ? ' Votre plan n’en a pas : ceux-ci sont proposés par le jeu.' : ''),
        n && count ? el('div', { class: 'map-row' }, el('span', {}, `Retouché : ${count}.`), this.button('rotate-ccw', 'Tout remettre d’origine', () => this.keep({ ...this.edits, [tool]: [] }))) : '',
      ];
    }
    if (p.what === 'new') return this.newBody(p.at);
    const at = this.focus();
    const see = at ? this.button('eye', 'Aller voir', () => this.o.visit(...at)) : '';
    if (p.what === 'width') return this.widthBody(p, see);
    if (p.what === 'spot') return this.spotBody(see);
    return this.flatBody(see);
  }

  private newBody(at: Point): (HTMLElement | string)[] {
    const s = spotAt(this.world, ...at);
    this.fact.textContent = `${title(s.what)} · ${Math.round(s.alt)}\u00a0m · pente\u00a0${Math.round(s.slope * 100)}\u00a0%`;
    const acts =
      this.tool === 'flats'
        ? [
            this.button('plus', 'Faire un plat ici', () => {
              this.pick = { what: 'flat', n: this.edits.flats.length };
              this.keep({ ...this.edits, flats: [...this.edits.flats, { at: this.place(...at), long: 50, wide: 50, dir: 90, slope: 0, rise: 0, edge: 20, groomed: true }] });
            }, 'primary'),
          ]
        : this.tool === 'guns'
          ? [this.button('plus', 'Une perche', () => this.addSpot(...at, 'snow_lance'), 'primary'), this.button('plus', 'Un ventilateur', () => this.addSpot(...at, 'snow_cannon'), 'primary')]
          : [this.button('plus', 'Un ancrage ici', () => this.addSpot(...at), 'primary')];
    return [this.head(s.name, s.color), el('div', { class: 'map-acts' }, ...acts)];
  }

  private flatBody(see: HTMLElement | string): (HTMLElement | string)[] {
    const on = this.flatOn();
    if (!on) return [];
    const { own, pick } = on;
    const f: FlatEdit = own ?? { at: [0, 0], long: on.f.long, wide: on.f.wide, dir: 0, slope: 0, rise: 0, edge: on.f.edge, groomed: true };
    const yard = pick.what === 'lift';
    const groomed = el('input', { type: 'checkbox', ...(f.groomed ? { checked: '' } : {}) }) as HTMLInputElement;
    groomed.addEventListener('change', () => this.keep(this.withFlat({ groomed: groomed.checked })));
    return [
      this.head(yard ? this.yardName(pick.key) : 'Plat ajouté', yard ? INK.yard : INK.flat),
      el(
        'div',
        { class: 'map-slides' },
        this.slide('Longueur', f.long, LIMITS.size, 2, metres, (long) => this.withFlat({ long })),
        this.slide('Largeur', f.wide, LIMITS.size, 2, metres, (wide) => this.withFlat({ wide })),
        this.slide('Sens', f.dir % 180, [0, 175], 5, (v) => `${v}°`, (dir) => this.withFlat({ dir })),
        this.slide('Pente', f.slope, LIMITS.slope, 1, (v) => (v ? `${v}\u00a0%` : 'aucune'), (slope) => this.withFlat({ slope })),
        this.slide('Hauteur', f.rise, LIMITS.rise, 0.5, (v) => (v ? signed(v, 'm') : 'du terrain'), (rise) => this.withFlat({ rise })),
        this.slide('Talus autour', f.edge, LIMITS.edge, 1, metres, (edge) => this.withFlat({ edge })),
      ),
      el(
        'div',
        { class: 'map-acts' },
        yard ? '' : el('label', { class: 'map-check' }, groomed, 'Neige damée'),
        see,
        yard
          ? own ? this.button('rotate-ccw', 'D’origine', () => this.keep({ ...this.edits, flats: this.edits.flats.filter((e) => e.lift !== pick.key) })) : ''
          : this.button('trash', 'Enlever', () => this.forgetFlat(pick.n), '', 'remove'),
      ),
    ];
  }

  private forgetFlat(n: number): void {
    this.pick = undefined;
    this.keep({ ...this.edits, flats: this.edits.flats.filter((_, k) => k !== n) });
  }

  private widthBody(p: Extract<Pick, { what: 'width' }>, see: HTMLElement | string): (HTMLElement | string)[] {
    const e = this.widthOn();
    const reset = e ? this.button('rotate-ccw', 'D’origine', () => this.keep({ ...this.edits, widths: this.edits.widths.filter((o) => !this.same(o, p)) })) : '';
    const more = (v: number) => (v ? signed(v, 'm') : 'd’origine');
    const local = e && !isWhole(e) ? e : undefined;
    // Chaque bord bouge de la moitié ; il reste au moins 4 m de piste.
    const least = -Math.min(-LIMITS.side[0], Math.max(0, Math.floor(p.half - 2))) * 2;
    return [
      this.head(title(p.piste.name || 'Piste sans nom'), pisteColor(p.piste.kind)),
      this.choice({ here: 'Cet endroit', whole: 'Toute la piste' }, p.whole ? 'whole' : 'here', (id) => {
        this.pick = { ...p, whole: id === 'whole' };
        this.trace();
        this.tell();
      }),
      el(
        'div',
        { class: 'map-slides' },
        ...(p.whole
          ? [this.slide('Plus large ou plus étroite', e && isWhole(e) ? e.all * 2 : 0, [LIMITS.all[0] * 2, LIMITS.all[1] * 2], 2, more, (v) => this.withWidth({ all: v / 2 }))]
          : [
              this.slide('Plus large ou plus étroite', local ? local.left + local.right : 0, [least, 80], 2, more, (v) => this.withWidth({ left: v / 2, right: v / 2 })),
              this.slide('Sur une longueur de', local?.reach ?? 60, LIMITS.reach, 10, metres, (reach) => (local ? this.withWidth({ reach }) : this.edits)),
            ]),
      ),
      el('div', { class: 'map-acts' }, el('small', {}, p.whole ? 'Ou tirez une des deux flèches.' : 'Ou tirez la flèche d’un seul bord.'), see, reset),
    ];
  }

  private spotBody(see: HTMLElement | string): (HTMLElement | string)[] {
    const s = this.spotOn();
    if (!s) return [];
    const guns = this.tool === 'guns';
    const thing = guns ? 'Canon' : 'Ancrage';
    const name = !s.label ? (guns ? 'Canon' : s.state === 'guess' ? 'Ancrage proposé' : 'Ancrage') : /^\d/.test(s.label) ? `${thing} n° ${s.label}` : guns ? `Canon ${s.label}` : s.label;
    const color = s.state === 'gone' ? INK.gone : guns ? INK.gun : INK.anchor;
    if (s.state === 'gone') return [this.head(name, color), el('div', { class: 'map-acts' }, this.button('undo', 'Le remettre', () => this.keep(this.restoreSpot(s)), 'primary'))];
    const added = s.state === 'added' ? this.edits[this.list].find((e) => e.id === s.key) : undefined;
    const edit: (HTMLElement | string)[] = [];
    if (added) {
      const input = el('input', { type: 'text', value: added.name ?? '', maxlength: '20', 'aria-label': guns ? 'Numéro du canon' : 'Numéro ou nom de l’ancrage', inputmode: guns ? 'numeric' : 'text' }) as HTMLInputElement;
      input.addEventListener('change', () => this.keep(this.withSpot(s, { name: input.value.trim() || undefined })));
      edit.push(el('label', { class: 'map-name' }, guns ? 'Numéro' : 'Numéro ou nom', input));
      if (guns) edit.push(this.choice({ snow_lance: 'Perche', snow_cannon: 'Ventilateur' }, added.kind ?? 'snow_lance', (kind) => this.keep(this.withSpot(s, { kind }))));
    }
    return [
      this.head(`${name}${guns && !added ? `, ${s.fan ? 'ventilateur' : 'perche'}` : ''}`, color),
      edit.length ? el('div', { class: 'map-row' }, ...edit) : '',
      el(
        'div',
        { class: 'map-acts' },
        el('small', {}, s.byGame ? 'Déplacé en mode Nivoculteur. Glissez-le pour changer.' : this.o.touch ? 'Glissez-le pour le déplacer.' : 'Glissez-le, ou flèches du clavier.'),
        see,
        s.state === 'moved' ? this.button('rotate-ccw', 'D’origine', () => this.keep(this.restoreSpot(s))) : '',
        this.button('trash', 'Enlever', () => {
          this.pick = undefined;
          this.keep(this.removeSpot(s));
        }, '', 'remove'),
      ),
    ];
  }

  // ---------- Dessin ----------

  protected paint(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point): void {
    ctx.save();
    ctx.lineJoin = 'round';
    if (this.tool === 'flats') this.paintFlats(ctx, to);
    else if (this.tool === 'widths') this.paintWidths(ctx, to);
    else this.paintSpots(ctx, to);
    if (this.pick?.what === 'new') cross(ctx, to(...this.pick.at));
    for (const g of this.grips()) grip(ctx, g.at, g.way);
    ctx.restore();
  }

  private paintFlats(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point): void {
    const on = this.flatOn();
    for (const o of this.flats()) {
      const mine = !!on && JSON.stringify(on.pick) === JSON.stringify(o.pick);
      const color = mine ? INK.on : o.pick.what === 'lift' ? INK.yard : INK.flat;
      path(ctx, [ovalRing(o.f)], to);
      ctx.fillStyle = color;
      ctx.globalAlpha = mine ? 0.32 : o.own ? 0.34 : 0.14;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = mine ? 2.6 : o.own ? 2.2 : 1.3;
      ctx.stroke();
      if (!mine && !o.own) continue;
      // Le talus, jusqu'où le terrain est repris.
      path(ctx, [ovalRing(o.f, o.f.edge)], to);
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  private paintWidths(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point): void {
    const { frame } = this.world;
    const p = this.pick;
    // Les endroits déjà retouchés : un trait en travers.
    for (const e of this.now.widths) {
      if (isWhole(e) || (p?.what === 'width' && this.same(e, p))) continue;
      const [x, y] = frame.toLocal(e.at[0], e.at[1]);
      const a = (e.dir * Math.PI) / 180;
      const [ux, uy] = [Math.sin(a), Math.cos(a)];
      line(ctx, to(x - ux * (e.half + e.left), y - uy * (e.half + e.left)), to(x + ux * (e.half + e.right), y + uy * (e.half + e.right)), INK.on, 2.4);
    }
    if (p?.what !== 'width') return;
    path(ctx, this.outline, to);
    ctx.fillStyle = INK.on;
    ctx.globalAlpha = 0.16;
    ctx.fill('evenodd');
    ctx.globalAlpha = 1;
    ctx.strokeStyle = INK.on;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    if (!this.outline.length) return;
    const [back, front] = edgesAt(this.outline, p.x, p.y, p.dir);
    const [ux, uy] = [Math.sin(p.dir), Math.cos(p.dir)];
    const edge = (along: number, d: number) => to(p.x + ux * d + uy * along, p.y + uy * d - ux * along);
    line(ctx, edge(0, -back), edge(0, front), INK.on, 2.4);
    const e = this.widthOn();
    if (p.whole || !e || isWhole(e)) return;
    // Jusqu'où va la retouche, avec le raccord.
    ctx.setLineDash([5, 5]);
    for (const s of [-1, 1]) line(ctx, edge(s * (e.reach / 2 + fadeOf(e.reach)), -back), edge(s * (e.reach / 2 + fadeOf(e.reach)), front), INK.on, 1.5);
    ctx.setLineDash([]);
  }

  private paintSpots(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point): void {
    const guns = this.tool === 'guns';
    const { k } = this.view;
    const [W, H] = this.size;
    const r0 = Math.max(3.5, Math.min(8, 3 + k * 4));
    const p = this.pick;
    const on = p?.what === 'spot' ? p.key : undefined;
    const moving = on && this.trial?.[this.list].find((e) => e.id === on)?.at;
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Celui qui est choisi passe par-dessus les autres.
    for (const s of [...this.spots].sort((a, b) => Number(a.key === on) - Number(b.key === on))) {
      const mine = s.key === on;
      const [x, y] = mine && moving ? to(...this.world.frame.toLocal(moving[0], moving[1])) : to(s.x, s.y);
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      const r = mine ? r0 + 4 : s.fan ? r0 + 1.5 : r0;
      const color = s.state === 'gone' ? INK.gone : guns ? INK.gun : INK.anchor;
      if (s.state === 'gone') {
        line(ctx, [x - r * 0.7, y - r * 0.7], [x + r * 0.7, y + r * 0.7], '#fff', 4);
        line(ctx, [x + r * 0.7, y - r * 0.7], [x - r * 0.7, y + r * 0.7], '#fff', 4);
        line(ctx, [x - r * 0.7, y - r * 0.7], [x + r * 0.7, y + r * 0.7], mine ? INK.on : color, 2);
        line(ctx, [x + r * 0.7, y - r * 0.7], [x - r * 0.7, y + r * 0.7], mine ? INK.on : color, 2);
        continue;
      }
      ctx.beginPath();
      if (guns) ctx.arc(x, y, r, 0, Math.PI * 2);
      else ctx.rect(x - r * 0.85, y - r * 0.85, r * 1.7, r * 1.7);
      ctx.fillStyle = guns && !s.fan ? '#fff' : color;
      ctx.strokeStyle = mine ? INK.on : guns && !s.fan ? color : '#fff';
      ctx.lineWidth = mine ? 4 : guns && !s.fan ? 2.4 : 1.6;
      ctx.fill();
      ctx.stroke();
      // Changé par le joueur : un cerclage violet.
      if (!mine && (s.state === 'moved' || s.state === 'added')) {
        ctx.beginPath();
        ctx.arc(x, y, r + 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = INK.on;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (!s.label || (k < 0.9 && !mine)) continue;
      const text = s.label.length > 14 ? `${s.label.slice(0, 13)}…` : s.label;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.lineWidth = 3.5;
      ctx.strokeText(text, x, y - r - 9);
      ctx.fillStyle = mine ? INK.on : '#12385a';
      ctx.fillText(text, x, y - r - 9);
    }
  }
}

function path(ctx: CanvasRenderingContext2D, rings: Ring[], to: (x: number, y: number) => Point): void {
  ctx.beginPath();
  for (const ring of rings) {
    ring.forEach(([x, y], i) => (i ? ctx.lineTo(...to(x, y)) : ctx.moveTo(...to(x, y))));
    ctx.closePath();
  }
}

function line(ctx: CanvasRenderingContext2D, a: Point, b: Point, color: string, width: number): void {
  ctx.beginPath();
  ctx.moveTo(...a);
  ctx.lineTo(...b);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

/** L'endroit touché, là où l'on propose d'ajouter quelque chose. */
function cross(ctx: CanvasRenderingContext2D, [x, y]: Point): void {
  for (const [color, width] of [['#fff', 6], [INK.on, 3]] as const) {
    line(ctx, [x - 10, y], [x + 10, y], color, width);
    line(ctx, [x, y - 10], [x, y + 10], color, width);
  }
}

/** Une poignée : un rond blanc et sa flèche, dans le sens où on la tire. */
function grip(ctx: CanvasRenderingContext2D, [x, y]: Point, way: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = INK.on;
  ctx.lineWidth = 2.6;
  ctx.fill();
  ctx.stroke();
  ctx.rotate(way);
  ctx.beginPath();
  ctx.moveTo(-4.5, 1.5);
  ctx.lineTo(0, -4.5);
  ctx.lineTo(4.5, 1.5);
  ctx.moveTo(0, -4);
  ctx.lineTo(0, 6);
  ctx.stroke();
  ctx.restore();
}
