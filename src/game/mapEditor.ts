/**
 * L'éditeur de carte du jeu, en plein écran : on y met des zones à plat, on y règle le tracé, la longueur,
 * la largeur et le dévers des pistes, on y place et on y tourne les canons, et on y place les ancrages
 * de treuil et les canons avalancheurs. Ce sont des retouches posées par-dessus le plan de
 * l'Éditeur (voir mapEdit.ts) ; chacune s'enregistre aussitôt et s'annule.
 */
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { BigMap, toScreen, type BigMapOptions } from './bigMap';
import { anchorsOf } from './groomer';
import { BLASTER, blasterName, blastersOf, inReach, shotsOf, whyNoBlaster } from './blaster';
import { alongLine, bendRings, courseLine, endAt, ENDS, endOf, footOn, fullLength, knotsOf, lengthOf, moveAlong, withEnd, type Course } from './course';
import { applyGuns, bestAim, headings, isFan, snowfall, throwOf, TILT, tiltOf, type GunEdits } from './guns';
import { arrow, cross, grip, INK, line, path } from './mapDraw';
import { courseOf, flatOf, isWhole, LIMITS, newId, NO_EDITS, toldMap, within, type CourseEdit, type Flat, type FlatEdit, type MapEdits, type SpotEdit, type TiltEdit, type WidthEdit } from './mapEdit';
import { groundImage, planLabels, title, type PlanImage } from './plan';
import { crossAt, edgesAt, fadeOf, ovalDistance, ovalRing, type Point, type Ring } from './rings';
import { pisteColor } from './scene';
import { spotAt } from './startMap';
import { compass } from './sitePanel';
import { dab, editsOf, lay, leanInk, marksOf, strokesOf, TiltGround, wipe, zoneRing, type Mark, type Stroke } from './tilts';
import { TiltView } from './tiltView';
import { axisAt, banksOf, cellIndex, heightAt, inRing, nearestLine, paintWorld, pisteOutline, pisteParts, tiltLines, UNGROOMED, type Cannon, type GamePiste, type GameSource, type TiltLine } from './world';

export type MapTool = 'flats' | 'widths' | 'guns' | 'anchors' | 'blasters';
/** Les retouches que chaque outil fait. */
const OWN: Record<MapTool, (keyof MapEdits)[]> = { flats: ['flats'], widths: ['courses', 'widths', 'tilts'], guns: ['guns'], anchors: ['anchors'], blasters: ['blasters'] };
/** Ce qu'on règle sur une piste. */
type Job = 'course' | 'length' | 'width' | 'tilt';
const JOBS: Record<Job, string> = { course: 'Tracé', length: 'Longueur', width: 'Largeur', tilt: 'Dévers' };
/** Où l'on règle le dévers. */
type Reach = 'whole' | 'here' | 'brush';
const REACHES: Record<Reach, string> = { whole: 'Toute la piste', here: 'Un endroit', brush: 'Pinceau' };
/** La longueur de piste que couvre le pinceau (m). */
const BRUSH = [10, 200] as const;

const TOOLS: Record<MapTool, { label: string; glyph: IconName; hint: [touch: string, mouse: string] }> = {
  flats: {
    label: 'Plats',
    glyph: 'layers',
    hint: ['Touchez l’endroit à mettre à plat, ou un plat pour le régler.', 'Cliquez à l’endroit à mettre à plat, ou sur un plat pour le régler.'],
  },
  widths: {
    label: 'Pistes',
    glyph: 'swap',
    hint: ['Touchez une piste pour changer son tracé, sa longueur, sa largeur ou son dévers.', 'Cliquez sur une piste pour changer son tracé, sa longueur, sa largeur ou son dévers.'],
  },
  guns: {
    label: 'Canons',
    glyph: 'snowflake',
    hint: ['Touchez un canon pour le tourner ou le déplacer, ou un endroit libre pour en ajouter un.', 'Cliquez sur un canon pour le tourner ou le déplacer, ou à un endroit libre pour en ajouter un.'],
  },
  anchors: {
    label: 'Ancrages',
    glyph: 'anchor',
    hint: ['Touchez un ancrage pour le déplacer, ou un endroit libre pour en ajouter un.', 'Cliquez sur un ancrage pour le déplacer, ou à un endroit libre pour en ajouter un.'],
  },
  blasters: {
    label: 'Avalancheur',
    glyph: 'crosshair',
    hint: [
      'Touchez le canon avalancheur pour le déplacer, ou l’endroit où le mettre. En rouge : les pentes que le PIDA surveille.',
      'Cliquez sur le canon avalancheur pour le déplacer, ou à l’endroit où le mettre. En rouge : les pentes que le PIDA surveille.',
    ],
  },
};

export interface MapEditorOptions extends BigMapOptions {
  source: GameSource;
  edits: MapEdits;
  /** Les canons tels que le nivoculteur les a laissés. */
  guns: GunEdits;
  tool?: MapTool;
  /** Le relief du domaine sans aucun dévers réglé, en vraies altitudes. */
  natural(): Float32Array;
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
  | OnPiste
  | { what: 'spot'; key: string };

/** Un endroit d'une piste : la coupe en travers qui y passe, et le morceau de piste (`part`) où il est. */
interface OnPiste {
  what: 'width';
  piste: GamePiste;
  at: [number, number];
  x: number;
  y: number;
  dir: number;
  half: number;
  whole: boolean;
  part: number;
  /** Les points de son axe sur le plan : ce qui reconnaît son tracé. */
  was: [number, number][];
}

/** Le terrain autour de la piste choisie, ses lignes, et les retouches dont il tient compte. */
interface Soil {
  piste: GamePiste;
  rings: Ring[];
  lines: TiltLine[];
  ground: TiltGround;
  /** Celles d'à côté : leur dévers se voit aussi. */
  near: GamePiste[];
  from: { courses: CourseEdit[]; widths: WidthEdit[]; tilts: TiltEdit[] };
  marks?: { gap: number; list: Mark[] };
}

/** Un canon, un ancrage ou un avalancheur tel qu'on le voit sur la carte. */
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
  /** Le canon lui-même, vers où il souffle (radians), et si sa neige tombe à côté des pistes. */
  gun?: Cannon;
  dir?: number;
  off?: boolean;
}

const MOST_UNDO = 100;
/** Part de la neige d'un canon qui doit tomber sur une piste pour qu'il soit bien tourné. */
const HIT = 0.3;
const bearing = (rad: number) => ((Math.round((rad * 180) / Math.PI) % 360) + 360) % 360;
/** Les poignées sont posées un peu en dehors de ce qu'elles règlent (px). */
const GRIP = 20;
/** Celle qui tourne un canon, plus loin de lui. */
const TURN = 30;
const round7 = (v: number) => +v.toFixed(7);
/** « 8 % vers la droite », en descendant. */
const leaning = (v: number) => (v ? `${Math.abs(v)}\u00a0% vers la ${v > 0 ? 'droite' : 'gauche'}` : 'à plat');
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
  private held?: { part: 'middle' | 'end' | 'side' | 'left' | 'right' | 'knot' | 'head' | 'tail' | 'turn'; extra: number; base: number; n?: number; dir?: number };
  /** Ce qu'on règle sur les pistes : le même d'une piste à l'autre. */
  private job: Job = 'course';
  /** Où l'on règle le dévers, et le pinceau. */
  private where: Reach = 'whole';
  private brush = { tilt: 0, size: 40, wipe: false };
  /** Le coup de pinceau en cours : les traits d'avant, et le morceau de ligne peint. */
  /** La piste choisie par son nom, là où plusieurs se superposent. */
  private named?: GamePiste;
  private stroke?: { base: Stroke[]; line: number; from: number; to: number };
  /** Où est la souris sur la piste, avec le pinceau. */
  private over?: Point;
  private soil?: Soil;
  private plainRelief?: Float32Array;
  /** La vue 3D de la piste, quand elle est ouverte. */
  private three?: TiltView;
  private turns: HTMLButtonElement[];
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
    this.turns = [
      this.toolButton('rotate-ccw', 'Tourner la vue à gauche', () => this.three?.turn(-65)),
      this.toolButton('rotate-cw', 'Tourner la vue à droite', () => this.three?.turn(65)),
    ];
    for (const b of this.turns) b.hidden = true;
    this.root.append(this.tabs, el('div', { class: 'game-bigmap-tools left' }, this.undoBtn, this.redoBtn, ...this.turns));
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
    this.three?.refresh();
  }

  /** Garde un changement ; `join` : il continue le précédent, et s'annule avec lui. */
  private keep(e: MapEdits, join = false): void {
    this.trial = undefined;
    if (e.courses !== this.edits.courses) e = this.follow(e);
    if (JSON.stringify(e) !== JSON.stringify(this.edits)) {
      if (!join) this.past = [...this.past, this.edits].slice(-MOST_UNDO);
      this.next = [];
      this.edits = e;
      this.o.save(e);
      this.rebuild();
    }
    this.settle();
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
    this.settle();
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
    const was = this.painted;
    if (was && ([...OWN.flats, ...OWN.widths] as const).every((k) => was[k] === this.edits[k])) return;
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
    this.shut3d();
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
    this.reveal();
  }

  override start(near?: Point): void {
    super.start(near);
    this.reveal();
  }

  /** Les pentes à surveiller sont loin du reste : on recule pour les voir, avec l'avalancheur. */
  private reveal(): void {
    if (this.tool === 'blasters') this.showAll([...this.spots, ...shotsOf(this.o.world)].map(({ x, y }) => [x, y]));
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

  // ---------- Les pistes ----------

  /** Le contour de la piste choisie, avec le changement en cours. */
  private trace(): void {
    const p = this.pick;
    const w = this.world;
    if (p?.what !== 'width') {
      this.outline = [];
      return;
    }
    const c = this.trial && this.trial.courses !== this.edits.courses && !this.widthsHere(p).length ? this.courseOn()?.c : undefined;
    // Pendant qu'on tire le tracé, ses bords sont dessinés tels quels : c'est plus rapide.
    this.outline = c ? pisteParts(w, p.piste, this.edits, true)!.flatMap((o, n) => (n === p.part ? bendRings(c, o.plan) : o.now.flat())) : pisteOutline(w, p.piste, this.now);
  }

  private widthsHere(p: OnPiste): WidthEdit[] {
    return this.now.widths.filter((e) => e.name === p.piste.name && e.kind === p.piste.kind);
  }

  private same(e: WidthEdit, p: OnPiste): boolean {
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

  /** Le morceau de piste où est ce point (le plus proche, s'il est juste à côté). */
  private partAt(piste: GamePiste, x: number, y: number): number {
    const parts = pisteParts(this.world, piste, this.edits, true)!;
    const n = parts.findIndex((o) => o.now.some(([r]) => inRing(r, x, y)));
    if (n >= 0) return n;
    const far = parts.map((o) => Math.min(...o.now.flat(2).map(([a, b]) => Math.hypot(a - x, b - y))));
    return far.indexOf(Math.min(...far));
  }

  /** Choisit cet endroit d'une piste, avec la coupe donnée. */
  private onPiste(piste: GamePiste, at: [number, number], dir: number, half: number, whole = false): OnPiste {
    const w = this.world;
    const [x, y] = w.frame.toLocal(...at);
    const part = this.partAt(piste, x, y);
    const o = pisteParts(w, piste, this.edits, true)![part];
    let was = o?.course?.was as OnPiste['was'] | undefined;
    if (!was) {
      // L'axe part du haut.
      const axis = o ? axisAt(o.plan) : [];
      const down = axis.length < 2 || heightAt(w, ...axis[0]) >= heightAt(w, ...axis[axis.length - 1]);
      was = axis.length < 2 ? [] : knotsOf(down ? axis : [...axis].reverse()).map((q) => this.place(...q));
    }
    return { what: 'width', piste, at, x, y, dir, half, whole, part, was };
  }

  private pickPiste(x: number, y: number): void {
    const w = this.world;
    const near = 14 / this.view.k;
    // Une retouche déjà faite ici : on la reprend.
    const made = this.job === 'width' ? this.edits.widths.filter((e) => !isWhole(e)) : [];
    for (const e of made) {
      const [ex, ey] = w.frame.toLocal(e.at[0], e.at[1]);
      const piste = this.o.source.pistes.find((p) => p.name === e.name && p.kind === e.kind);
      if (!piste || isWhole(e) || Math.hypot(ex - x, ey - y) > Math.max(near, e.reach / 2)) continue;
      this.pick = this.onPiste(piste, [e.at[0], e.at[1]], (e.dir * Math.PI) / 180, e.half);
      return;
    }
    const top = this.o.source.pistes[(w.piste[cellIndex(w, x, y)] || 0) - 1];
    // Près d'un bord, le doigt tombe souvent juste à côté.
    const list = [...(this.named ? [this.named] : []), ...(top ? [top] : []), ...this.o.source.pistes].filter((p) => !UNGROOMED.has(p.kind));
    for (const piste of list) {
      if (piste !== top && !piste.areas.length) continue;
      const c = crossAt(pisteOutline(w, piste, this.edits), x, y);
      if (!c) continue;
      if (piste !== this.named) this.named = undefined;
      this.pick = this.onPiste(piste, this.place(c.x, c.y), c.dir, c.half, this.job === 'tilt' && this.where === 'whole');
      if (this.job === 'tilt' && this.where === 'here') this.pickTilt();
      return;
    }
    this.pick = this.named = undefined;
  }

  /** Les pistes qui passent ici, de la plus grande à la plus petite : une piste entière et ses morceaux, par exemple. */
  private allAt(x: number, y: number): GamePiste[] {
    const size = (rings: Ring[]) => rings.reduce((sum, r) => sum + Math.abs(r.reduce((a, [px, py], k) => a + px * r[(k + 1) % r.length][1] - r[(k + 1) % r.length][0] * py, 0)), 0);
    return this.o.source.pistes
      .filter((p) => p.areas.length && !UNGROOMED.has(p.kind))
      .map((p) => ({ p, rings: pisteOutline(this.world, p, this.now) }))
      .filter(({ rings }) => rings.reduce((on, r) => on !== inRing(r, x, y), false))
      .sort((a, b) => size(b.rings) - size(a.rings))
      .map(({ p }) => p);
  }

  /** Un dévers est déjà réglé à l'endroit choisi : on le reprend. */
  private pickTilt(): void {
    const p = this.pick as OnPiste;
    this.trace();
    const { lines } = this.land()!;
    const here = nearestLine(lines, p.x, p.y);
    const near = this.edits.tilts
      .flatMap((e) => {
        if (e.reach === undefined || !this.ofPiste(e, p)) return [];
        const on = nearestLine(lines, ...this.world.frame.toLocal(e.at[0], e.at[1]));
        return on && here && on.n === here.n && Math.abs(on.s - here.s) <= e.reach / 2 ? [{ e, d: e.reach }] : [];
      })
      .sort((a, b) => a.d - b.d)[0]?.e;
    if (!near) return;
    const [x, y] = this.world.frame.toLocal(near.at[0], near.at[1]);
    const c = crossAt(this.outline, x, y);
    if (c) this.pick = this.onPiste(p.piste, [near.at[0], near.at[1]], c.dir, c.half);
  }

  /** Après un changement de tracé, l'endroit choisi reste sur la piste. */
  private settle(): void {
    const p = this.pick;
    if (p?.what !== 'width') return;
    this.trace();
    const c = crossAt(this.outline, p.x, p.y);
    if (c && Math.hypot(c.x - p.x, c.y - p.y) < c.half * 0.9) return;
    const on = this.courseOn();
    if (!on) {
      if (!c) this.pick = undefined;
      return;
    }
    const axis = courseLine(on.c);
    const q = alongLine(axis, footOn(axis, p.x, p.y).s);
    const there = crossAt(this.outline, q.x, q.y);
    this.pick = there && { ...p, ...this.onPiste(p.piste, this.place(there.x, there.y), there.dir, there.half, p.whole), was: p.was };
    this.seen = this.pick;
  }

  // ---------- Le tracé et la longueur ----------

  private ofPiste = (e: { name: string; kind: string }, p: OnPiste) => e.name === p.piste.name && e.kind === p.piste.kind;
  private own = (e: CourseEdit, p: OnPiste) => this.ofPiste(e, p) && e.was.length === p.was.length && e.was[0][0] === p.was[0][0] && e.was[0][1] === p.was[0][1];

  /** Le tracé de la piste choisie (m), et la retouche s'il y en a une. */
  private courseOn(edits = this.now): { c: Course; own?: CourseEdit } | undefined {
    const p = this.pick;
    if (p?.what !== 'width' || p.was.length < 2) return undefined;
    const own = edits.courses.find((e) => this.own(e, p));
    return { c: courseOf(this.world.frame, own ?? { name: '', kind: '', was: p.was, now: p.was, before: 0, cut: [0, 0] }), ...(own ? { own } : {}) };
  }

  /** Les retouches, avec ce tracé pour la piste choisie. */
  private withCourse(c: Course): MapEdits {
    const p = this.pick;
    if (p?.what !== 'width') return this.edits;
    const rest = this.edits.courses.filter((e) => !this.own(e, p));
    const still = c.now.length === c.was.length && !c.cut[0] && !c.cut[1] && c.now.every(([x, y], i) => Math.hypot(x - c.was[i][0], y - c.was[i][1]) < 0.5);
    if (still) return { ...this.edits, courses: rest };
    const e: CourseEdit = { name: p.piste.name, kind: p.piste.kind, was: p.was, now: c.now.map(([x, y]) => this.place(x, y)), before: c.before, cut: [Math.round(c.cut[0] * 10) / 10, Math.round(c.cut[1] * 10) / 10] };
    return { ...this.edits, courses: [...rest, e] };
  }

  /** Un tracé vient de changer : les largeurs et les dévers réglés sur cette piste la suivent, et ses canons aussi. */
  private follow(e: MapEdits): MapEdits {
    const p = this.pick;
    const [a, b] = [this.courseOn(this.edits)?.c, this.courseOn(e)?.c];
    if (p?.what !== 'width' || !a || !b) return e;
    const moved = <T extends { name: string; kind: string; at: number[]; dir?: number }>(o: T): T => {
      if (!this.ofPiste(o, p)) return o;
      const [x, y] = this.world.frame.toLocal(o.at[0], o.at[1]);
      if (this.partAt(p.piste, x, y) !== p.part) return o;
      const to = moveAlong(a, b, x, y);
      return { ...o, at: this.place(to.x, to.y), ...(o.dir === undefined ? {} : { dir: Math.round(o.dir + (to.turned * 180) / Math.PI) }) };
    };
    const { world: w } = this;
    const aims = headings(w);
    const { guns } = w.cannons.reduce<MapEdits>((all, c, n) => {
      const on = w.pistes[snowfall(w, c, aims[n]).piste - 1];
      if (!on || on.name !== p.piste.name || on.kind !== p.piste.kind || this.partAt(p.piste, c.x, c.y) !== p.part) return all;
      const to = moveAlong(a, b, c.x, c.y);
      if (to.lost || Math.hypot(to.x - c.x, to.y - c.y) < 0.5) return all;
      const had = all.guns.find((o) => o.id === c.key);
      // Revenu à sa place du plan : il n'est plus retouché.
      const home = c.plan && w.frame.toLocal(c.plan[0], c.plan[1]);
      if (had && home && had.dir === undefined && had.tilt === undefined && Math.hypot(to.x - home[0], to.y - home[1]) < 2) return { ...all, guns: all.guns.filter((o) => o !== had) };
      const turned = had?.dir === undefined ? {} : { dir: bearing((had.dir * Math.PI) / 180 + to.turned) };
      const at = { at: this.place(to.x, to.y), ...turned };
      return { ...all, guns: had ? all.guns.map((o) => (o === had ? { ...o, ...at } : o)) : [...all.guns, { id: c.key!, from: [...(c.plan ?? this.place(c.x, c.y))], ...at }] };
    }, e);
    const to = moveAlong(a, b, p.x, p.y);
    [p.x, p.y, p.dir] = [to.x, to.y, p.dir + to.turned];
    p.at = this.place(p.x, p.y);
    return { ...e, widths: e.widths.map(moved), tilts: e.tilts.map(moved), guns };
  }

  // ---------- Le dévers ----------

  /** Les dévers réglés sur la piste choisie ; `own` faux : ceux de toutes les autres. */
  private tiltsOf(p: OnPiste, own = true, list = this.now.tilts): TiltEdit[] {
    return list.filter((e) => this.ofPiste(e, p) === own);
  }

  /** Celui qu'on règle : toute la piste, ou cet endroit. */
  private tiltOn(list = this.now.tilts): TiltEdit | undefined {
    const p = this.pick;
    if (p?.what !== 'width') return undefined;
    return this.tiltsOf(p, true, list).find((e) => (p.whole ? e.reach === undefined : e.reach !== undefined && e.at[0] === p.at[0] && e.at[1] === p.at[1]));
  }

  /** Le terrain autour de la piste choisie, avec les dévers du moment. */
  private land(): Soil | undefined {
    const p = this.pick;
    if (p?.what !== 'width') return undefined;
    const w = this.world;
    const { courses, widths, tilts } = this.now;
    let s = this.soil;
    if (!s || s.piste !== p.piste || s.from.courses !== courses || s.from.widths !== widths) {
      const rings = pisteOutline(w, p.piste, this.now);
      const all = rings.flat();
      const edge = this.o.touch ? 150 : 240;
      const box = [0, 1].map((k) => [all.reduce((a, q) => Math.min(a, q[k]), Infinity) - edge, all.reduce((a, q) => Math.max(a, q[k]), -Infinity) + edge]);
      const natural = (this.plainRelief ??= this.o.natural());
      const near = this.o.source.pistes.filter((o) => o !== p.piste && [0, 1].every((k) => {
        const list = pisteOutline(w, o, this.now).flat();
        return list.some((q) => q[k] > box[k][0]) && list.some((q) => q[k] < box[k][1]);
      }));
      s = { piste: p.piste, rings, near, lines: tiltLines(w, p.piste, this.now, rings), ground: new TiltGround(w, natural, [box[0][0], box[1][0], box[0][1], box[1][1]]), from: { courses, widths, tilts: [] } };
    }
    if (s.from.tilts !== tilts) {
      s.ground.lay(banksOf(w, [p.piste, ...s.near], this.now));
      s.from = { courses, widths, tilts };
      s.marks = undefined;
    }
    return (this.soil = s);
  }

  /** Le dévers à l'endroit choisi : celui du terrain, et celui qu'on lui donne (%), vers la droite en descendant. */
  private tiltHere(p: OnPiste): { dir: number; was: number; now: number } {
    const s = this.land()!;
    const e = this.tiltOn();
    const dir = nearestLine(s.lines, p.x, p.y)?.right ?? p.dir;
    // Sans réglage à elle, elle a celui du terrain, ou d'une piste qui la recouvre.
    const was = Math.round(s.ground.lean(s.rings, p.x, p.y, dir, !!e) * 100);
    return { dir, was, now: e ? e.tilt * (Math.cos((e.dir * Math.PI) / 180 - dir) < 0 ? -1 : 1) : was };
  }

  private withTilt(change: { tilt?: number; reach?: number }): MapEdits {
    const p = this.pick;
    if (p?.what !== 'width') return this.edits;
    const had = this.tiltOn(this.edits.tilts);
    const { dir, now } = this.tiltHere(p);
    const e: TiltEdit = { name: p.piste.name, kind: p.piste.kind, at: had?.at ?? p.at, dir: Math.round((dir * 180) / Math.PI), tilt: within(change.tilt ?? now, LIMITS.tilt) };
    // Toute la piste, vraiment : ce qui était réglé endroit par endroit est remplacé.
    if (p.whole) return { ...this.edits, tilts: [...this.tiltsOf(p, false, this.edits.tilts), e] };
    return { ...this.edits, tilts: [...this.edits.tilts.filter((o) => o !== had), { ...e, reach: change.reach ?? had?.reach ?? 60 }] };
  }

  // ---------- Le pinceau ----------

  private get brushing(): boolean {
    return this.job === 'tilt' && this.where === 'brush' && this.pick?.what === 'width';
  }

  /** Le coup de pinceau autour de ce point ; rien s'il est à côté de la piste. */
  private dabAt(x: number, y: number): { line: number; from: number; to: number } | undefined {
    const s = this.brushing ? this.land() : undefined;
    const on = s && nearestLine(s.lines, x, y);
    if (!s || !on || (!crossAt(s.rings, x, y) && on.d > 12)) return undefined;
    const [from, to] = dab(s.lines[on.n].line, on.s, this.brush.size);
    return { line: on.n, from, to };
  }

  private startStroke(x: number, y: number): boolean {
    const d = this.dabAt(x, y);
    if (!d) return false;
    const p = this.pick as OnPiste;
    this.stroke = { base: strokesOf(this.world.frame, this.land()!.lines, this.tiltsOf(p, true, this.edits.tilts)).strokes, ...d };
    return true;
  }

  /** Le pinceau passe là : il couvre tout ce qu'il a traversé depuis qu'on l'a posé. */
  private moveStroke(x: number, y: number): void {
    const k = this.stroke;
    if (!k) return;
    this.over = [x, y];
    const d = this.dabAt(x, y);
    if (!d) return;
    if (d.line !== k.line) {
      // Il passe dans une branche, ou en revient : ce qui est peint reste.
      k.base = this.painting(k);
      Object.assign(k, d);
    } else [k.from, k.to] = [Math.min(k.from, d.from), Math.max(k.to, d.to)];
    this.test(this.withStrokes(this.painting(k)));
  }

  private painting({ base, line, from, to }: NonNullable<MapEditor['stroke']>): Stroke[] {
    return this.brush.wipe ? wipe(base, line, from, to) : lay(base, { line, from, to, tilt: this.brush.tilt });
  }

  private withStrokes(strokes: Stroke[]): MapEdits {
    const p = this.pick as OnPiste;
    const { lines } = this.land()!;
    const { rest } = strokesOf(this.world.frame, lines, this.tiltsOf(p, true, this.edits.tilts));
    return { ...this.edits, tilts: [...this.tiltsOf(p, false, this.edits.tilts), ...rest, ...editsOf(this.world.frame, p.piste, lines, strokes)] };
  }

  /** Le pinceau se lève ; `done` faux : ce n'était pas lui, mais un deuxième doigt. */
  private endStroke(done: boolean): void {
    const k = this.stroke;
    this.stroke = undefined;
    if (!k) return;
    const e = done ? this.withStrokes(this.painting(k)) : this.trial;
    if (e) this.keep(e);
  }

  /** Ce qu'on montre sur la neige : ce que couvre le pinceau, ou l'endroit choisi. */
  private zone(): { line: number; from: number; to: number } | undefined {
    const p = this.pick;
    if (this.job !== 'tilt' || p?.what !== 'width' || this.where === 'whole') return undefined;
    if (this.where === 'brush') return this.over && this.dabAt(...this.over);
    const on = nearestLine(this.land()!.lines, p.x, p.y);
    if (!on) return undefined;
    const [from, to] = dab(this.land()!.lines[on.n].line, on.s, this.tiltOn()?.reach ?? 60);
    return { line: on.n, from, to };
  }

  protected override hover(at?: Point): void {
    if (!this.brushing || (!at && !this.over)) return;
    this.over = at;
    this.fact.textContent = this.told();
    if (this.three) this.three.refresh(false);
    else this.redraw();
  }

  // ---------- La vue 3D ----------

  private open3d(at?: Point): void {
    const s = this.land();
    const p = this.pick;
    if (!s || p?.what !== 'width') return;
    this.three?.dispose();
    this.three = new TiltView({
      ...{ world: this.world, ground: s.ground, rings: s.rings, lines: s.lines, touch: this.o.touch, at: at ?? [p.x, p.y] },
      hold: (x, y) => this.startStroke(x, y),
      pull: (x, y) => this.moveStroke(x, y),
      drop: (done) => this.endStroke(done),
      tap: (x, y) => this.tap(x, y, !this.o.touch),
      hover: (q) => this.hover(q),
      zone: () => this.zone(),
      hidden: () => this.panelRoom(),
    });
    this.canvas.after(this.three.root);
    this.root.classList.add('in-3d');
    for (const b of this.turns) b.hidden = false;
    // Une piste qu'on règle en entier se montre en entier, si elle n'est pas trop longue.
    if (!at && this.where === 'whole') this.three.whole(600);
    this.three.start();
  }

  /** La place que prend le panneau dans la vue 3D : à droite, ou en bas (px). */
  private panelRoom(): Point {
    const [W, H] = this.size;
    const r = this.panel.getBoundingClientRect();
    const all = this.root.getBoundingClientRect();
    if (!r.width || this.panel.hidden) return [0, 0];
    return r.left - all.left > W / 2 ? [W - (r.left - all.left), 0] : [0, Math.min(H * 0.6, H - (r.top - all.top))];
  }

  private shut3d(): void {
    if (!this.three) return;
    const [x, y] = this.three.at;
    this.three.dispose();
    this.three = undefined;
    this.root.classList.remove('in-3d');
    for (const b of this.turns) b.hidden = true;
    this.glide({ ...this.view, x, y });
  }

  /** La vue 3D suit la piste choisie et son contour ; sans dévers à régler, elle se ferme. */
  private sync3d(): void {
    if (!this.three) return;
    const s = this.job === 'tilt' ? this.land() : undefined;
    if (!s) this.shut3d();
    else if (s.ground !== this.three.ground) this.open3d();
    else this.three.refresh();
  }

  protected override zoom(f: number): void {
    if (this.three) this.three.zoom(f);
    else super.zoom(f);
  }
  protected override seeAll(): void {
    if (this.three) this.three.whole();
    else super.seeAll();
  }

  /** L'éditeur se ferme. */
  dispose(): void {
    this.three?.dispose();
    this.three = undefined;
  }

  // ---------- Les canons et les ancrages ----------

  private get list(): 'guns' | 'anchors' | 'blasters' {
    return this.tool === 'anchors' || this.tool === 'blasters' ? this.tool : 'guns';
  }

  private findSpots(): Spot[] {
    const w = this.world;
    const edits = this.edits[this.list];
    const state = (key: string): Spot['state'] => {
      const e = edits.find((o) => o.id === key);
      return !e ? undefined : e.from ? 'moved' : e.guess ? 'guess' : 'added';
    };
    const aims = this.tool === 'guns' ? headings(w) : [];
    const out: Spot[] =
      this.tool === 'guns'
        ? w.cannons.map((c, n) => ({
            ...{ key: c.key!, x: c.x, y: c.y, label: c.num === undefined ? '' : String(c.num), fan: isFan(c), plan: c.plan, state: state(c.key!), byGame: !!c.moved },
            ...{ gun: c, dir: aims[n], off: snowfall(w, c, aims[n]).hit < HIT },
          }))
        : this.tool === 'anchors'
          ? w.guessAnchors
            ? anchorsOf(w).map((a, n) => ({ key: `jeu-${n + 1}`, x: a.x, y: a.y, label: '', fan: false, state: 'guess' }))
            : w.anchors.map((a) => ({ key: a.key!, x: a.x, y: a.y, label: a.num, fan: false, plan: a.plan, state: state(a.key!) }))
          : this.tool === 'blasters'
            ? blastersOf(w).map((b) => ({ key: b.key, x: b.x, y: b.y, label: b.name, fan: false, state: w.guessBlasters ? 'guess' : state(b.key) }))
            : [];
    // Ce qu'on a enlevé reste marqué : on peut le remettre.
    if (this.list === this.tool)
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
    if (this.tool === 'guns' || !(this.tool === 'anchors' ? this.world.guessAnchors : this.world.guessBlasters)) return list;
    return this.spots.filter((s) => s.state === 'guess').map((s) => ({ id: s.key, at: this.place(s.x, s.y), guess: true }));
  }

  /** Les retouches, avec ce canon ou cet ancrage changé. */
  private withSpot(s: Spot, change: Partial<SpotEdit>, base = this.edits): MapEdits {
    const list = base === this.edits ? this.ownList() : base[this.list];
    const had = list.find((e) => e.id === s.key);
    const e: SpotEdit = { ...(had ?? { id: s.key, from: [...(s.plan ?? this.place(s.x, s.y))], at: this.place(s.x, s.y) }), ...change };
    if (change.at) delete e.guess;
    return { ...base, [this.list]: had ? list.map((o) => (o === had ? e : o)) : [...list, e] };
  }

  private removeSpot(s: Spot): MapEdits {
    if (s.plan || s.state === 'guess') return this.withSpot(s, { gone: true, ...(s.plan ? {} : { guess: true }) });
    return { ...this.edits, [this.list]: this.edits[this.list].filter((e) => e.id !== s.key) };
  }

  /** Le canon choisi, tel qu'il sera avec le changement en cours : où il est, et où tombe sa neige. */
  private gunNow(s: Spot): { c: Cannon; dir: number; snow: ReturnType<typeof snowfall> } {
    const w = this.world;
    const c = { ...s.gun! };
    const e = this.trial?.guns.find((o) => o.id === s.key);
    if (e?.at) [c.x, c.y] = w.frame.toLocal(e.at[0], e.at[1]);
    if (e) [c.dir, c.tilt] = [e.dir, e.tilt].map((v) => (v === undefined ? undefined : (v * Math.PI) / 180));
    const dir = e ? headings({ ...w, cannons: [c] })[0] : s.dir!;
    return { c, dir, snow: snowfall(w, c, dir) };
  }

  /** Les retouches, avec ce canon tourné ou penché (degrés). */
  private withAim(s: Spot, change: { dir?: number; tilt?: number }, base = this.edits): MapEdits {
    return this.withSpot(s, { ...change, ...(s.byGame ? { at: this.place(s.x, s.y) } : {}) }, base);
  }

  /** Comment tourner ce canon pour que sa neige tombe sur la piste (degrés) ; rien s'il en est trop loin. */
  private aimAt(s: Spot): number | undefined {
    const dir = bestAim(this.world, s.gun!, s.dir!, { wind: 0, from: 0 });
    return snowfall(this.world, s.gun!, dir).hit < HIT ? undefined : bearing(dir);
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
    const name = this.tool === 'guns' || taken.some(Boolean) || (this.tool === 'blasters' && this.spots.some((s) => s.state !== 'gone')) ? String(Math.max(this.tool === 'blasters' ? this.spots.filter((s) => s.state !== 'gone').length : 0, ...taken) + 1) : undefined;
    this.pick = { what: 'spot', key: id };
    this.keep({ ...this.edits, [this.list]: [...list, { id, at: this.place(x, y), ...(kind ? { kind } : {}), ...(name ? { name } : {}) }] });
  }

  // ---------- Gestes ----------

  private place(x: number, y: number): [number, number] {
    const [lng, lat] = this.world.frame.toLngLat(x, y);
    return [round7(lng), round7(lat)];
  }

  /** Les poignées de ce qui est choisi, à l'écran. */
  private grips(): { part: NonNullable<MapEditor['held']>['part']; at: Point; way?: number; n?: number }[] {
    const to = (x: number, y: number, dir: number, d: number, more = GRIP): Point => {
      const [px, py] = toScreen(this.view, ...this.size, x + Math.sin(dir) * d, y + Math.cos(dir) * d);
      return [px + Math.sin(dir) * more, py - Math.cos(dir) * more];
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
    const s = this.tool === 'guns' ? this.spotOn() : undefined;
    if (s && s.state !== 'gone') {
      const { c, dir } = this.gunNow(s);
      return [{ part: 'turn', at: to(c.x, c.y, dir, throwOf(c), TURN), way: dir }];
    }
    const p = this.pick;
    if (p?.what !== 'width' || !this.outline.length || this.job === 'tilt') return [];
    if (this.job !== 'width') {
      const c = this.courseOn()?.c;
      if (!c) return [];
      const line = courseLine(c);
      if (this.job === 'course') return c.now.flatMap((q, n) => (footOn(line, ...q).d < 2 ? [{ part: 'knot' as const, at: to(...q, 0, 0, 0), n }] : []));
      return ([0, 1] as const).map((end) => {
        const e = this.endOf(line, end);
        return { part: end ? ('tail' as const) : ('head' as const), at: to(e.x, e.y, e.dir, e.over), way: e.dir };
      });
    }
    const [back, front] = edgesAt(this.outline, p.x, p.y, p.dir);
    return [
      { part: 'left', at: to(p.x, p.y, p.dir + Math.PI, back), way: p.dir + Math.PI },
      { part: 'right', at: to(p.x, p.y, p.dir, front), way: p.dir },
    ];
  }

  /** Un bout de la piste : où s'arrête son milieu, vers où il sort, et ce qui reste jusqu'au bord (m). */
  private endOf(line: Point[], end: 0 | 1): { x: number; y: number; dir: number; over: number } {
    const e = alongLine(line, end ? Infinity : 0);
    const dir = e.dir + (end ? 0 : Math.PI);
    const over = edgesAt(this.outline, e.x, e.y, dir)[1];
    return { x: e.x, y: e.y, dir, over: over < 200 ? over : 0 };
  }

  protected hold(p: Point, mouse: boolean): Point | undefined {
    if (this.brushing) return this.startStroke(...this.groundAt(p)) ? p : undefined;
    const reach = mouse ? 15 : 26;
    const extra = GRIP / this.view.k;
    const grip = this.grips()
      .map((g) => ({ ...g, d: Math.hypot(g.at[0] - p[0], g.at[1] - p[1]) }))
      .sort((a, b) => a.d - b.d)[0];
    const spot = this.spotOn();
    const body = spot && spot.state !== 'gone' ? toScreen(this.view, ...this.size, spot.x, spot.y) : undefined;
    const near = body ? Math.hypot(body[0] - p[0], body[1] - p[1]) : Infinity;
    if (grip && grip.d < reach && grip.d <= near) {
      const k = this.pick;
      let base = 0;
      if (grip.part === 'head' || grip.part === 'tail') {
        const e = this.endOf(courseLine(this.courseOn()!.c), grip.part === 'tail' ? 1 : 0);
        this.held = { part: grip.part, extra: extra + e.over, base, dir: e.dir };
        return grip.at;
      }
      if (k?.what === 'width' && this.job === 'width') {
        // Où serait ce bord sans la retouche : on règle l'écart avec lui.
        const e = this.widthOn(this.edits.widths);
        const [back, front] = edgesAt(this.outline, k.x, k.y, k.dir);
        const by = !e ? 0 : isWhole(e) ? e.all : grip.part === 'left' ? e.left : e.right;
        base = (grip.part === 'left' ? back : front) - by;
      }
      this.held = { part: grip.part, extra, base, n: grip.n };
      return grip.at;
    }
    const flat = this.flatOn();
    if (flat?.pick.what === 'flat') {
      const [x, y] = this.groundAt(p);
      if (ovalDistance(flat.f, x, y) > 0) return undefined;
      this.held = { part: 'middle', extra, base: 0 };
      return toScreen(this.view, ...this.size, flat.f.x, flat.f.y);
    }
    if (!body || near > reach) return undefined;
    this.held = { part: 'middle', extra, base: 0 };
    return body;
  }

  protected override press(): void {
    this.endStroke(true);
  }

  protected pull(x: number, y: number): void {
    if (this.stroke) return this.moveStroke(x, y);
    const { held: h, pick: p } = this;
    if (!h || !p) return;
    const flat = this.flatOn();
    if (flat) {
      const { f } = flat;
      const d = Math.hypot(x - f.x, y - f.y);
      if (h.part === 'middle') this.test(this.withFlat({ at: this.place(x, y) }));
      else if (h.part === 'end') this.test(this.withFlat({ long: Math.round(within(2 * (d - h.extra), LIMITS.size)), dir: Math.round((((Math.atan2(x - f.x, y - f.y) * 180) / Math.PI + 360) % 360)) }));
      else this.test(this.withFlat({ wide: Math.round(within(2 * (Math.abs((x - f.x) * Math.cos(f.dir) - (y - f.y) * Math.sin(f.dir)) - h.extra), LIMITS.size)) }));
    } else if (p.what === 'width' && h.part === 'knot') {
      const c = this.courseOn(this.edits)!.c;
      this.test(this.withCourse({ ...c, now: c.now.map((q, n): Point => (n === h.n ? [x, y] : q)) }));
    } else if (p.what === 'width' && h.dir !== undefined) {
      const c = this.courseOn(this.edits)!.c;
      this.test(this.withCourse(endAt(c, h.part === 'tail' ? 1 : 0, [x - Math.sin(h.dir) * h.extra, y - Math.cos(h.dir) * h.extra])));
    } else if (p.what === 'width') {
      const d = ((x - p.x) * Math.sin(p.dir) + (y - p.y) * Math.cos(p.dir)) * (h.part === 'left' ? -1 : 1) - h.extra;
      const by = Math.round(d - h.base);
      if (p.whole) this.test(this.withWidth({ all: by }));
      else this.test(this.withWidth({ [h.part]: this.side(by, h.base) }));
    } else if (p.what === 'spot') {
      const s = this.spotOn();
      if (!s) return;
      if (h.part !== 'turn') this.test(this.withSpot(s, { at: this.place(x, y) }));
      else if (Math.hypot(x - s.x, y - s.y) > 1) this.test(this.withAim(s, { dir: bearing(Math.atan2(x - s.x, y - s.y)) }));
    }
  }

  /** L'écart d'un bord : il ne passe jamais de l'autre côté du milieu. */
  private side(by: number, base: number): number {
    return within(by, [Math.max(LIMITS.side[0], Math.min(0, Math.ceil(2 - base))), LIMITS.side[1]]);
  }

  protected drop(): void {
    if (this.stroke) return this.endStroke(true);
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
    if (e.key === 'Escape' && this.three) {
      this.shut3d();
      this.tell();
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
    if (this.three && way) {
      if (e.shiftKey && way[0]) this.three.turn(way[0] * 25);
      else this.three.pan(way[1], way[0]);
      return true;
    }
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
    if (p?.what === 'width' && (this.job === 'course' || this.job === 'length')) {
      const [was, is] = [this.long(NO_EDITS), this.long()];
      return `Longueur : ${was === is ? metres(is) : `${metres(was)} → ${metres(is)}`}`;
    }
    if (p?.what === 'width' && this.job === 'tilt') {
      if (this.where === 'brush') {
        const { rings, ground, lines } = this.land()!;
        const on = this.over && crossAt(rings, ...this.over) ? nearestLine(lines, ...this.over) : undefined;
        return on ? `Sous le pinceau : ${leaning(Math.round(ground.lean(rings, ...this.over!, on.right) * 100))}` : 'Passez le pinceau sur la piste';
      }
      if (p.whole && this.tiltOn()) return `D’un bout à l’autre : ${leaning(this.tiltHere(p).now)}`;
      const { was, now } = this.tiltHere(p);
      return `Dévers ici : ${was === now ? leaning(was) : `${leaning(was)} → ${leaning(now)}`}`;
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
    if (this.tool === 'blasters') {
      const n = this.covers(x, y).length;
      return whyNoBlaster(w, x, y) || `${n ? `Il atteint ${n} pente${n > 1 ? 's' : ''} à surveiller` : 'D’ici, il n’atteint aucune pente à surveiller'} · ${Math.round(at.alt)}\u00a0m`;
    }
    if (s.gun) {
      const { piste, hit } = this.gunNow(s).snow;
      const name = piste ? w.pistes[piste - 1].name : '';
      return hit < HIT ? 'Sa neige tombe à côté des pistes' : `Sa neige tombe sur ${name ? title(name) : 'la piste'}`;
    }
    return `${at.name}${at.what === 'forêt' ? ', dans la forêt' : ''} · ${Math.round(at.alt)}\u00a0m · pente\u00a0${Math.round(at.slope * 100)}\u00a0%`;
  }

  /** Les pentes qu'un avalancheur posé là peut toucher. */
  private seen3?: { k: string; list: ReturnType<typeof inReach> };
  private covers(x: number, y: number): ReturnType<typeof inReach> {
    const k = `${x.toFixed(1)}:${y.toFixed(1)}`;
    if (this.seen3?.k !== k) this.seen3 = { k, list: inReach(this.world, { x, y }, shotsOf(this.o.world)) };
    return this.seen3.list;
  }

  /** La longueur de la piste choisie (m). */
  private long(edits = this.now): number {
    const p = this.pick;
    const c = this.courseOn(edits)?.c;
    if (p?.what !== 'width' || !c) return 0;
    const rings = edits === this.now ? this.outline : pisteParts(this.world, p.piste, edits, true)![p.part].now.flat();
    return Math.round(fullLength(rings, courseLine(c)));
  }

  private button(glyph: IconName, label: string, run: () => void, cls = '', does = ''): HTMLElement {
    const b = el('button', { type: 'button', class: cls, ...(does ? { 'data-do': does } : {}) }, icon(glyph, 16), label);
    b.addEventListener('click', run);
    return b;
  }

  private knob(label: string, value: number, [lo, hi]: readonly [number, number], step: number, say: (v: number) => string, live: (v: number) => void, done: (v: number, keyed: boolean) => void): HTMLElement {
    const out = el('output', {}, say(value));
    const input = el('input', { type: 'range', min: String(lo), max: String(hi), step: String(step), value: String(value), 'aria-label': label }) as HTMLInputElement;
    let keyed = false;
    input.addEventListener('keydown', () => (keyed = true));
    input.addEventListener('pointerdown', () => (keyed = false));
    input.addEventListener('input', () => {
      out.textContent = say(Number(input.value));
      live(Number(input.value));
    });
    input.addEventListener('change', () => done(Number(input.value), keyed));
    return el('label', { class: 'map-slide' }, el('span', {}, label, out), input);
  }

  /** Un curseur : on voit le changement en le tenant, il est gardé en le lâchant. */
  private slide(label: string, value: number, range: readonly [number, number], step: number, say: (v: number) => string, change: (v: number) => MapEdits): HTMLElement {
    return this.knob(label, value, range, step, say, (v) => this.test(change(v)), (v, keyed) => {
      this.keep(change(v));
      // Aux flèches du clavier, on garde le même curseur en main.
      if (keyed) this.panel.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)?.focus();
    });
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
    this.sync3d();
    if (this.three) return;
    if (at && this.pick?.what === 'width' && (this.job === 'length' || (this.job === 'tilt' && this.where !== 'here'))) this.showAll(this.outline.flat());
    else if (at) this.show(at, ...this.grips().flatMap((g) => (g.part === 'knot' ? [] : [this.groundAt(g.at)])));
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
      const own = OWN[tool];
      const count = toldMap({ ...NO_EDITS, ...Object.fromEntries(own.map((k) => [k, edits[k]])) });
      const lost = tool === 'guns' ? this.spots.filter((s) => s.off && s.state !== 'gone') : [];
      return [
        el('p', {}, tool === 'flats' ? el('span', { class: 'map-key' }, 'déjà plat') : '', TOOLS[tool].hint[t ? 0 : 1], tool === 'anchors' && this.world.guessAnchors ? ' Votre plan n’en a pas : ceux-ci sont proposés par le jeu.' : tool === 'blasters' && this.world.guessBlasters && this.spots.length ? ' Celui-ci est proposé par le jeu.' : ''),
        lost.length ? el('div', { class: 'map-row' }, el('span', {}, lost.length > 1 ? `${lost.length} canons soufflent à côté des pistes (en orange).` : 'Un canon souffle à côté des pistes (en orange).'), this.button('compass', 'Les tourner vers la piste', () => this.aimAll(lost))) : '',
        count ? el('div', { class: 'map-row' }, el('span', {}, `Retouché : ${count}.`), this.button('rotate-ccw', 'Tout remettre d’origine', () => this.keep({ ...this.edits, ...Object.fromEntries(own.map((k) => [k, []])) }))) : '',
      ];
    }
    if (p.what === 'new') return this.newBody(p.at);
    const at = this.focus();
    const see = at ? this.button('eye', 'Aller voir', () => this.o.visit(...at)) : '';
    if (p.what === 'width') return this.widthBody(p, see);
    if (p.what === 'spot') return this.spotBody(see);
    return this.flatBody(see);
  }

  /** Tourne ces canons vers leur piste ; ceux qui en sont trop loin restent comme ils sont. */
  private aimAll(list: Spot[]): void {
    let e = this.edits;
    for (const s of list) {
      const dir = this.aimAt(s);
      if (dir !== undefined) e = this.withAim(s, { dir }, e);
    }
    if (e !== this.edits) return this.keep(e);
    this.panel.append(el('p', {}, 'Ils sont trop loin d’une piste : déplacez-les.'));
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
          : this.tool === 'blasters'
            ? this.blasterActs(at)
            : [this.button('plus', 'Un ancrage ici', () => this.addSpot(...at), 'primary')];
    return [this.head(s.name, s.color), el('div', { class: 'map-acts' }, ...acts)];
  }

  /** À un endroit libre : y amener l'avalancheur, ou en ajouter un. */
  private blasterActs(at: Point): HTMLElement[] {
    const why = whyNoBlaster(this.world, ...at);
    const n = this.covers(...at).length;
    this.fact.textContent = why || (n ? `D’ici, on atteint ${n} pente${n > 1 ? 's' : ''} à surveiller` : 'D’ici, on n’atteint aucune pente à surveiller');
    const here = this.spots.filter((s) => s.state !== 'gone');
    const add = (cls: string) => this.button('plus', here.length ? 'En ajouter un ici' : 'Un avalancheur ici', () => this.addSpot(...at), cls);
    if (here.length !== 1) return [add('primary')];
    const move = this.button('move', 'Le mettre ici', () => {
      this.pick = { what: 'spot', key: here[0].key };
      this.keep(this.withSpot(here[0], { at: this.place(...at) }));
    }, 'primary');
    return [move, add('')];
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

  private widthBody(p: OnPiste, see: HTMLElement | string): (HTMLElement | string)[] {
    const again = () => {
      // Une retouche de cette sorte est peut-être déjà faite là.
      this.pickPiste(p.x, p.y);
      this.seen = undefined;
      this.trace();
      this.tell();
    };
    const jobs = this.choice(JOBS, this.job, (job) => {
      this.job = job;
      this.named = p.piste;
      again();
    });
    jobs.classList.add('four');
    // Plusieurs pistes l'une sur l'autre : laquelle régler ?
    const here = this.allAt(p.x, p.y);
    const names =
      here.length < 2 || !here.includes(p.piste)
        ? ''
        : this.choice(Object.fromEntries(here.map((o, k) => [`n${k}`, title(o.name || 'Piste sans nom')])), `n${here.indexOf(p.piste)}`, (id) => {
            this.named = here[Number(id.slice(1))];
            again();
          });
    if (names) names.classList.add('names');
    const body = this.job === 'width' ? this.wideBody(p, see) : this.job === 'tilt' ? this.tiltBody(p, see) : this.courseBody(see);
    return [this.head(title(p.piste.name || 'Piste sans nom'), pisteColor(p.piste.kind)), names, jobs, ...body];
  }

  private howFar(p: OnPiste): HTMLElement {
    return this.choice({ here: 'Cet endroit', whole: 'Toute la piste' }, p.whole ? 'whole' : 'here', (id) => {
      this.pick = { ...p, whole: id === 'whole' };
      this.trace();
      this.tell();
    });
  }

  private courseBody(see: HTMLElement | string): (HTMLElement | string)[] {
    const on = this.courseOn();
    if (!on) return [el('p', {}, 'Cette piste est trop petite pour changer son tracé.')];
    const { c, own } = on;
    const reset = own ? this.button('rotate-ccw', 'D’origine', () => this.keep({ ...this.edits, courses: this.edits.courses.filter((e) => e !== own) })) : '';
    if (this.job === 'course') return [el('div', { class: 'map-acts' }, el('small', {}, 'Tirez un point violet : la piste suit, avec ses canons, et garde sa largeur.'), see, reset)];
    const base = this.courseOn(this.edits)!.c;
    const room = -Math.floor(Math.max(0, lengthOf(courseLine({ ...c, now: c.was, before: 0, cut: [0, 0] })) - ENDS.least) / 10) * 10;
    const end = (label: string, n: 0 | 1) => this.slide(label, Math.round(endOf(c, n) / 10) * 10, [room, 300], 10, (v) => (v ? signed(v, 'm') : 'd’origine'), (v) => this.withCourse(withEnd(base, n, v)));
    return [el('div', { class: 'map-slides' }, end('En haut', 0), end('En bas', 1)), el('div', { class: 'map-acts' }, el('small', {}, 'Ou tirez la flèche d’un bout.'), see, reset)];
  }

  private tiltBody(p: OnPiste, see: HTMLElement | string): (HTMLElement | string)[] {
    const e = this.tiltOn();
    const t = this.o.touch;
    const mine = this.tiltsOf(p);
    const { brush, where } = this;
    const brushing = where === 'brush';
    const again = () => this.tell();
    const forget = (list: TiltEdit[], label = 'D’origine') => (list.length ? this.button('rotate-ccw', label, () => this.keep({ ...this.edits, tilts: this.edits.tilts.filter((o) => !list.includes(o)) })) : '');
    const view = this.button(this.three ? 'map' : 'rotate-3d', this.three ? 'Vue de dessus' : 'Vue 3D', () => {
      if (this.three) this.shut3d();
      else this.open3d();
      this.tell();
      // Le panneau a changé de taille.
      if (this.where === 'whole') this.three?.whole(600);
    }, this.three ? '' : 'primary');
    const pick = this.choice(REACHES, where, (id) => {
      this.where = id;
      this.over = undefined;
      this.named = p.piste;
      this.pickPiste(p.x, p.y);
      this.seen = this.pick;
      this.trace();
      this.tell();
    });
    pick.classList.add('three');
    const say = brushing
      ? brush.wipe
        ? `Glissez sur la piste : ce que le pinceau a posé s’en va.`
        : `Glissez ${t ? 'le doigt ' : ''}le long de la piste : elle penche où vous passez.`
      : 'Vu en descendant. Orange : elle penche vers la droite ; bleu : vers la gauche.';
    return [
      pick,
      el(
        'div',
        { class: 'map-slides' },
        brushing
          ? this.knob('Dévers à peindre', brush.tilt, LIMITS.tilt, 1, leaning, (v) => (brush.tilt = v), (v) => ([brush.tilt, brush.wipe] = [v, false]) && again())
          : this.slide('Dévers', within(this.tiltHere(p).now, LIMITS.tilt), LIMITS.tilt, 1, leaning, (tilt) => this.withTilt({ tilt })),
        brushing
          ? this.knob('Taille du pinceau', brush.size, BRUSH, 5, metres, (v) => (brush.size = v), (v) => (brush.size = v))
          : where === 'here'
            ? this.slide('Sur une longueur de', e?.reach ?? 60, [10, Math.max(300, e?.reach ?? 0)], 10, metres, (reach) => this.withTilt({ reach }))
            : '',
      ),
      el(
        'div',
        { class: 'map-acts' },
        el('small', {}, say, this.three ? (t ? ' Deux doigts : tourner, incliner, agrandir.' : ' Bouton droit : tourner la vue ; molette : approcher.') : brushing && t ? ' Deux doigts : déplacer le plan.' : ''),
        view,
        brushing ? this.button(brush.wipe ? 'brush' : 'eraser', brush.wipe ? 'Peindre' : 'Gomme', () => ((brush.wipe = !brush.wipe), again()), brush.wipe ? 'on' : '') : this.button('equal', 'À plat', () => this.keep(this.withTilt({ tilt: 0 }))),
        this.three ? '' : see,
        brushing ? forget(mine.filter((o) => o.reach !== undefined), 'Tout gommer') : forget(where === 'whole' ? mine : e ? [e] : []),
      ),
    ];
  }

  private wideBody(p: OnPiste, see: HTMLElement | string): (HTMLElement | string)[] {
    const e = this.widthOn();
    const reset = e ? this.button('rotate-ccw', 'D’origine', () => this.keep({ ...this.edits, widths: this.edits.widths.filter((o) => !this.same(o, p)) })) : '';
    const more = (v: number) => (v ? signed(v, 'm') : 'd’origine');
    const local = e && !isWhole(e) ? e : undefined;
    // Chaque bord bouge de la moitié ; il reste au moins 4 m de piste.
    const least = -Math.min(-LIMITS.side[0], Math.max(0, Math.floor(p.half - 2))) * 2;
    return [
      this.howFar(p),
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
    const far = this.tool === 'blasters';
    const thing = guns ? 'Canon' : 'Ancrage';
    const name = far ? blasterName({ name: s.label }) : !s.label ? (guns ? 'Canon' : s.state === 'guess' ? 'Ancrage proposé' : 'Ancrage') : /^\d/.test(s.label) ? `${thing} n° ${s.label}` : guns ? `Canon ${s.label}` : s.label;
    const color = s.state === 'gone' ? INK.gone : guns ? INK.gun : far ? INK.bad : INK.anchor;
    if (s.state === 'gone') return [this.head(name, color), el('div', { class: 'map-acts' }, this.button('undo', 'Le remettre', () => this.keep(this.restoreSpot(s)), 'primary'))];
    const added = s.state === 'added' ? this.edits[this.list].find((e) => e.id === s.key) : undefined;
    const edit: (HTMLElement | string)[] = [];
    if (added) {
      const input = el('input', { type: 'text', value: added.name ?? '', maxlength: '20', 'aria-label': guns ? 'Numéro du canon' : `Numéro ou nom de l’${far ? 'avalancheur' : 'ancrage'}`, inputmode: guns ? 'numeric' : 'text' }) as HTMLInputElement;
      input.addEventListener('change', () => this.keep(this.withSpot(s, { name: input.value.trim() || undefined })));
      edit.push(el('label', { class: 'map-name' }, guns ? 'Numéro' : 'Numéro ou nom', input));
      if (guns) edit.push(this.choice({ snow_lance: 'Perche', snow_cannon: 'Ventilateur' }, added.kind ?? 'snow_lance', (kind) => this.keep(this.withSpot(s, { kind }))));
    }
    const aim: HTMLElement[] = [];
    if (guns && s.gun) {
      const { c, dir, snow } = this.gunNow(s);
      const t = TILT[s.fan ? 'tr8' : 'rubis'];
      const deg = (v: number) => Math.round((v * 180) / Math.PI);
      aim.push(
        this.slide('Tourné vers', (Math.round(bearing(dir) / 5) * 5) % 360, [0, 355], 5, (v) => `${compass(v)} (${v}°)`, (v) => this.withAim(s, { dir: v })),
        this.slide('Inclinaison', deg(tiltOf(c)), [deg(t.min), deg(t.max)], 1, (v) => `${v}°`, (v) => this.withAim(s, { tilt: v, dir: bearing(this.gunNow(s).dir) })),
      );
      const best = snow.hit < 0.9 ? this.aimAt(s) : undefined;
      if (best !== undefined && best !== bearing(dir)) edit.push(this.button('compass', 'Tourner vers la piste', () => this.keep(this.withAim(s, { dir: best })), snow.hit < HIT ? 'primary' : ''));
    }
    return [
      this.head(`${name}${guns && !added ? `, ${s.fan ? 'ventilateur' : 'perche'}` : ''}`, color),
      aim.length ? el('div', { class: 'map-slides' }, ...aim) : '',
      edit.length ? el('div', { class: 'map-row' }, ...edit) : '',
      el(
        'div',
        { class: 'map-acts' },
        el('small', {}, s.byGame ? 'Déplacé en mode Nivoculteur. Glissez-le pour changer.' : guns ? 'Glissez-le pour le déplacer, tirez la flèche pour le tourner.' : this.o.touch ? 'Glissez-le pour le déplacer.' : 'Glissez-le, ou flèches du clavier.'),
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
    else {
      if (this.tool === 'blasters') this.paintShots(ctx, to);
      this.paintSpots(ctx, to);
    }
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
    for (const e of this.now.tilts) {
      if (p?.what === 'width' && this.job === 'tilt' && this.ofPiste(e, p)) continue;
      this.paintTilt(ctx, to, ...frame.toLocal(e.at[0], e.at[1]), (e.dir * Math.PI) / 180, e.tilt);
    }
    if (p?.what !== 'width') return;
    const on = this.courseOn();
    if (on?.own && this.job !== 'width' && this.job !== 'tilt') {
      // Le plan d'origine, en pointillé.
      path(ctx, pisteParts(this.world, p.piste, NO_EDITS, true)![p.part].plan, to);
      ctx.strokeStyle = INK.gone;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    path(ctx, this.outline, to);
    ctx.fillStyle = INK.on;
    ctx.globalAlpha = 0.16;
    ctx.fill('nonzero');
    ctx.globalAlpha = 1;
    ctx.strokeStyle = INK.on;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    if (!this.outline.length) return;
    if (this.job === 'course' || this.job === 'length') {
      if (!on) return;
      ctx.beginPath();
      courseLine(on.c).forEach((q, i) => (i ? ctx.lineTo(...to(...q)) : ctx.moveTo(...to(...q))));
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    if (this.job === 'tilt') return this.paintLean(ctx, to);
    const { dir } = p;
    const [back, front] = edgesAt(this.outline, p.x, p.y, dir);
    const [ux, uy] = [Math.sin(dir), Math.cos(dir)];
    const edge = (along: number, d: number) => to(p.x + ux * d + uy * along, p.y + uy * d - ux * along);
    line(ctx, edge(0, -back), edge(0, front), INK.on, 2.4);
    const e = this.widthOn();
    const reach = e && 'reach' in e ? e.reach : undefined;
    if (p.whole || reach === undefined) return;
    // Jusqu'où va la retouche, avec le raccord.
    ctx.setLineDash([5, 5]);
    for (const s of [-1, 1]) line(ctx, edge(s * (reach / 2 + fadeOf(reach)), -back), edge(s * (reach / 2 + fadeOf(reach)), front), INK.on, 1.5);
    ctx.setLineDash([]);
  }

  /** Le dévers de la piste choisie, d'un bout à l'autre, et ce que couvre le pinceau. */
  private paintLean(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point): void {
    const s = this.land()!;
    const z = this.zone();
    if (z) {
      path(ctx, [zoneRing(s.rings, s.lines[z.line].line, z.from, z.to)], to);
      ctx.fillStyle = INK.on;
      ctx.globalAlpha = 0.3;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.stroke();
    }
    const gap = 2 ** Math.round(Math.log2(Math.max(16, 78 / this.view.k)));
    if (s.marks?.gap !== gap) s.marks = { gap, list: marksOf(s.ground, s.rings, s.lines, gap) };
    for (const m of s.marks.list) this.paintTilt(ctx, to, m.x, m.y, m.dir, Math.round(m.lean * 100), true);
  }

  /** Une flèche vers le côté bas, avec la pente en travers ; `side` : à sa couleur (droite ou gauche). */
  private paintTilt(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point, x: number, y: number, dir: number, tilt: number, side = false): void {
    const [px, py] = to(x, y);
    const [W, H] = this.size;
    if (px < -40 || py < -40 || px > W + 40 || py > H + 40) return;
    const way = tilt < 0 ? dir + Math.PI : dir;
    const ink = side ? leanInk(tilt) : INK.on;
    const [ux, uy] = [Math.sin(way), -Math.cos(way)];
    const long = side ? 11 + Math.min(11, Math.abs(tilt) * 0.8) : 20;
    if (tilt) arrow(ctx, [px - ux * long, py - uy * long], [px + ux * (long + 4), py + uy * (long + 4)], ink, 3);
    const text = tilt ? `${Math.abs(tilt)}\u00a0%` : 'à plat';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const at: Point = [px - uy * 20, py + ux * 20];
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.lineWidth = 4;
    ctx.strokeText(text, ...at);
    ctx.fillStyle = ink;
    ctx.fillText(text, ...at);
  }

  /** Vers où souffle un canon, et où tombe sa neige : vert sur la piste, orange à côté. */
  private paintSnow(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point, s: Spot, mine: boolean, r0: number): void {
    const { c, dir, snow } = mine ? this.gunNow(s) : { c: s.gun!, dir: s.dir!, snow: undefined };
    const color = (snow ? snow.hit < HIT : s.off) ? INK.bad : INK.good;
    const d = throwOf(c);
    const from = to(c.x, c.y);
    const end = to(c.x + Math.sin(dir) * d, c.y + Math.cos(dir) * d);
    // De loin, une flèche d'une longueur minimale reste lisible.
    const far = Math.max(r0 + (mine ? 18 : 13), Math.hypot(end[0] - from[0], end[1] - from[1]));
    if (mine) {
      ctx.beginPath();
      ctx.arc(...end, Math.max(7, (isFan(c) ? 5 : 3) * this.view.k), 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.35;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    arrow(ctx, from, [from[0] + Math.sin(dir) * far, from[1] - Math.cos(dir) * far], color, mine ? 3 : 2);
  }

  /** Les pentes que le PIDA surveille, et celles que touche l'avalancheur choisi (ou l'endroit touché). */
  private paintShots(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point): void {
    const p = this.pick;
    const s = this.spotOn() ?? (p ? undefined : this.spots.find((o) => o.state !== 'gone'));
    const moving = s && this.trial?.blasters.find((e) => e.id === s.key)?.at;
    const at: Point | undefined = p?.what === 'new' ? p.at : s && s.state !== 'gone' ? (moving ? this.world.frame.toLocal(moving[0], moving[1]) : [s.x, s.y]) : undefined;
    // En le tirant, chercher ce qu'il atteint à chaque image serait trop lent : on le dit en le lâchant.
    const hit = at && !moving ? this.covers(...at) : [];
    for (const o of shotsOf(this.o.world)) {
      const ok = hit.some((h) => h.x === o.x && h.y === o.y);
      if (ok) line(ctx, to(...at!), to(o.x, o.y), INK.good, 2);
      // La coulée, du départ à l'arrêt.
      ctx.beginPath();
      o.path.forEach((q, i) => (i ? ctx.lineTo(...to(...q)) : ctx.moveTo(...to(...q))));
      ctx.strokeStyle = ok ? INK.good : '#d3200f';
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = Math.max(4, 14 * this.view.k);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(...to(o.x, o.y), 5.5, 0, Math.PI * 2);
      ctx.fillStyle = ok ? INK.good : '#d3200f';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    if (!at) return;
    // Trop près, trop loin.
    ctx.setLineDash([6, 6]);
    for (const r of [BLASTER.near, BLASTER.far]) {
      ctx.beginPath();
      ctx.arc(...to(...at), r * this.view.k, 0, Math.PI * 2);
      ctx.strokeStyle = INK.gone;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  private paintSpots(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point): void {
    const guns = this.tool === 'guns';
    const { k } = this.view;
    const [W, H] = this.size;
    const far = this.tool === 'blasters';
    const r0 = far ? 9 : Math.max(3.5, Math.min(8, 3 + k * 4));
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
      if (s.gun && s.state !== 'gone' && (mine || k > 0.45)) this.paintSnow(ctx, to, s, mine, r0);
      const color = s.state === 'gone' ? INK.gone : guns ? INK.gun : far ? '#e8641b' : INK.anchor;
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
      if (!s.label || (k < 0.9 && !mine && !far)) continue;
      const text = s.label.length > 14 ? `${s.label.slice(0, 13)}…` : s.label;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.lineWidth = 3.5;
      // Le numéro laisse la place à la flèche de la neige.
      const ty = s.gun && Math.cos(mine ? this.gunNow(s).dir : s.dir!) > 0.4 ? y + r + 10 : y - r - 9;
      ctx.strokeText(text, x, ty);
      ctx.fillStyle = mine ? INK.on : '#12385a';
      ctx.fillText(text, x, ty);
    }
  }
}
