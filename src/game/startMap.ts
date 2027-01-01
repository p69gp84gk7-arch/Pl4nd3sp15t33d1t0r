/**
 * La carte des départs, en plein écran : on touche un endroit du domaine pour y poser le point de
 * départ, on le fait glisser si besoin, et l'on part de là. Un doigt déplace la carte, deux doigts
 * (ou la molette) l'agrandissent.
 */
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { drawPlan, planLabels, title, type PlanImage, type PlanLabel } from './plan';
import { pisteColor, pisteLabel } from './scene';
import type { LiftLine } from './lifts';
import { buildingAt, cellIndex, FOREST, heightAt, outsideRing, pisteAt, trueAltitude, worldBbox, type Bbox, type World } from './world';

type Point = [x: number, y: number];

// ---------- Le cadrage ----------

/** Ce que l'on voit : le point du centre (m) et le nombre de pixels par mètre. */
export interface MapView {
  x: number;
  y: number;
  k: number;
}

export const toScreen = (v: MapView, W: number, H: number, x: number, y: number): Point => [W / 2 + (x - v.x) * v.k, H / 2 - (y - v.y) * v.k];
export const toGround = (v: MapView, W: number, H: number, px: number, py: number): Point => [v.x + (px - W / 2) / v.k, v.y - (py - H / 2) / v.k];

/** Grossissement le plus fort (pixels par mètre). */
const MOST = 2.4;
/** On peut amener le bord du domaine jusqu'ici dans l'écran (px) : rien ne reste sous les panneaux. */
const EDGE = 130;

/** Place prise par les panneaux du haut et du bas (px) quand on voit tout le domaine. */
const PANELS = 156;

/** Pixels par mètre pour voir tout le domaine, entre les panneaux. */
export const wholeScale = ([W, S, E, N]: Bbox, width: number, height: number): number => Math.min(width / (E - W), Math.max(80, height - PANELS) / (N - S));

/** Le rectangle qui contient toutes les pistes et le plus haut sommet (tout le domaine s'il n'y a pas de piste). */
export function pistesBox(w: World): Bbox {
  let [c0, r0, c1, r1] = [Infinity, Infinity, -1, -1];
  for (let i = 0; i < w.piste.length; i++) {
    if (!w.piste[i]) continue;
    const c = i % w.cols;
    const r = Math.floor(i / w.cols);
    if (c < c0) c0 = c;
    if (c > c1) c1 = c;
    if (r < r0) r0 = r;
    if (r > r1) r1 = r;
  }
  if (c1 < 0) return worldBbox(w);
  const box: Bbox = [w.west + c0 * w.cell, w.north - (r1 + 1) * w.cell, w.west + (c1 + 1) * w.cell, w.north - r0 * w.cell];
  const [top] = [...w.peaks].sort((a, b) => heightAt(w, b.x, b.y) - heightAt(w, a.x, a.y));
  return top ? [Math.min(box[0], top.x), Math.min(box[1], top.y), Math.max(box[2], top.x), Math.max(box[3], top.y)] : box;
}

/** Garde le domaine à l'écran et le grossissement dans ses bornes. */
export function clampView(v: MapView, box: Bbox, width: number, height: number): MapView {
  const least = wholeScale(box, width, height);
  const k = Math.max(least, Math.min(Math.max(MOST, least), v.k));
  const edge = EDGE * Math.min(1, k / least - 1);
  const hold = (at: number, lo: number, hi: number, size: number) => {
    const room = (size / 2 - edge) / k;
    return hi - lo <= 2 * room ? (lo + hi) / 2 : Math.max(lo + room, Math.min(hi - room, at));
  };
  return { k, x: hold(v.x, box[0], box[2], width), y: hold(v.y, box[1], box[3], height) };
}

/** Agrandit `f` fois en gardant sous le doigt (px, py) le même endroit du terrain. */
export function zoomAt(v: MapView, box: Bbox, width: number, height: number, px: number, py: number, f: number): MapView {
  const [x, y] = toGround(v, width, height, px, py);
  const { k } = clampView({ ...v, k: v.k * f }, box, width, height);
  return clampView({ k, x: x - (px - width / 2) / k, y: y + (py - height / 2) / k }, box, width, height);
}

// ---------- L'endroit choisi ----------

/** Ce qu'il y a sous le point de départ. */
export interface Spot {
  x: number;
  y: number;
  name: string;
  /** Piste rouge, neige non damée, forêt… */
  what: string;
  color: string;
  /** Altitude vraie (m), et pente vraie (0,3 = 30 %). */
  alt: number;
  slope: number;
}

/** À moins de cette distance (m), on est au sommet. */
const TOP = 25;

export function spotAt(w: World, x: number, y: number): Spot {
  const p = pisteAt(w, x, y);
  const d = 6;
  const slope = Math.hypot(heightAt(w, x + d, y) - heightAt(w, x - d, y), heightAt(w, x, y + d) - heightAt(w, x, y - d)) / (2 * d) / w.relief;
  const i = cellIndex(w, x, y);
  const forest = i >= 0 && w.surf[i] === FOREST;
  const label = p ? pisteLabel(p.kind) : '';
  const top = p ? undefined : w.peaks.find((k) => Math.hypot(k.x - x, k.y - y) < TOP);
  return {
    x,
    y,
    name: p ? title(p.name || label) : top ? title(top.name) : 'Hors-piste',
    what: p ? (p.name ? label : 'neige damée') : top ? 'hors-piste' : forest ? 'forêt' : 'neige non damée',
    color: p ? pisteColor(p.kind) : forest ? '#96b2a0' : '#c3d0df',
    alt: trueAltitude(w, heightAt(w, x, y)),
    slope,
  };
}

/**
 * La place libre la plus proche de (x, y) : dans le domaine, hors des bâtiments, et là où rien ne
 * gêne (`taken` : arbres, pylônes, canons…). Rien à moins de 40 m : le point tel quel.
 */
export function freePlace(w: World, x: number, y: number, taken: (x: number, y: number) => boolean): Point {
  const [W, S, E, N] = worldBbox(w);
  const m = w.cell * 3 + 1;
  const into = (px: number, py: number): Point => [Math.max(W + m, Math.min(E - m, px)), Math.max(S + m, Math.min(N - m, py))];
  let from = into(x, y);
  const house = buildingAt(w, ...from);
  if (house) from = into(...outsideRing(house.ring, ...from, 3));
  const ok = ([px, py]: Point) => !taken(px, py) && !buildingAt(w, px, py);
  for (let r = 0; r <= 40; r += 2)
    for (let a = 0, n = r ? Math.max(8, r * 2) : 1; a < n; a++) {
      const p = into(from[0] + Math.sin((a / n) * Math.PI * 2) * r, from[1] + Math.cos((a / n) * Math.PI * 2) * r);
      if (ok(p)) return p;
    }
  return from;
}

/**
 * Vers où regarder en partant de (x, y) : `heading`, ou la direction libre la plus proche si un mur,
 * un canon ou un pylône est à moins de `reach` mètres devant.
 */
export function freeHeading(x: number, y: number, heading: number, blocked: (x: number, y: number) => boolean, reach = 18): number {
  for (let k = 0; k <= 16; k++) {
    const h = heading + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
    let open = true;
    for (let d = 1; d <= reach && open; d++) open = !blocked(x + Math.sin(h) * d, y + Math.cos(h) * d);
    if (open) return h;
  }
  return heading;
}

// ---------- L'écran ----------

export interface StartMapOptions {
  world: World;
  ground: PlanImage;
  lifts: LiftLine[];
  /** Le skieur (ou la dameuse), s'il y en a un. */
  who?: { x: number; y: number; heading: number };
  /** Le point déjà posé. */
  point?: Point;
  /** Commencer près de cet endroit, en vue agrandie. */
  near?: Point;
  /** La place libre la plus proche. */
  free(x: number, y: number): Point;
  /** Direction de la descente à cet endroit (radians, 0 = nord). */
  heading(x: number, y: number): number;
  /** Le point vient d'être posé ou déplacé. */
  placed(p: Point): void;
  go(s: Spot): void;
  close(): void;
  /** On touche l'écran (sinon : souris et clavier). */
  touch: boolean;
}

/** Au-delà de ce déplacement (px), le doigt fait glisser la carte ; en deçà, il pose le point. */
const TAP = 9;
/** Hauteur de l'épingle (px) : sa tête est au-dessus du point. */
const PIN = 34;

export class StartMap {
  readonly root: HTMLElement;
  private canvas = el('canvas', { class: 'game-bigmap-view', 'aria-label': 'Carte du domaine' }) as HTMLCanvasElement;
  private panel = el('div', { class: 'game-bigmap-panel' });
  private box: Bbox;
  private view: MapView;
  private point?: Point;
  private labels: PlanLabel[];
  private frame = 0;
  private gliding = 0;
  private size: Point = [0, 0];
  private sized = new ResizeObserver(() => this.resize());
  private fingers = new Map<number, Point>();
  /** Les sommets écrits à l'écran : toucher leur nom ou leur triangle y pose le départ. */
  private tops: { at: Point; box: [number, number, number, number] }[] = [];
  /** Le geste en cours : la carte ou l'épingle, d'où il part, et s'il a vraiment bougé. */
  private drag?: { what: 'map' | 'pin'; from: Point; moved: boolean; grip: Point };

  constructor(private o: StartMapOptions) {
    this.box = worldBbox(o.world);
    this.labels = planLabels(o.world, o.lifts);
    this.point = o.point;
    this.view = { x: (this.box[0] + this.box[2]) / 2, y: (this.box[1] + this.box[3]) / 2, k: 0 };
    const tool = (glyph: Parameters<typeof icon>[0], label: string, run: () => void) => {
      const b = el('button', { type: 'button', title: label, 'aria-label': label }, icon(glyph, 20));
      b.addEventListener('click', run);
      return b;
    };
    const close = el('button', { type: 'button', class: 'game-bigmap-close' }, icon('x'), 'Fermer');
    close.addEventListener('click', () => o.close());
    this.root = el(
      'div',
      { class: 'game-bigmap', role: 'dialog', 'aria-label': 'Placer le départ sur la carte' },
      this.canvas,
      el('div', { class: 'game-bigmap-head' }, icon('map-pin', 18), 'Placer le départ'),
      close,
      el(
        'div',
        { class: 'game-bigmap-tools' },
        tool('plus', 'Agrandir', () => this.zoom(1.8)),
        tool('minus', 'Réduire', () => this.zoom(1 / 1.8)),
        tool('expand', 'Voir toutes les pistes', () => this.glide(this.pistes())),
        o.who ? tool('locate', 'Revenir où je suis', () => this.glide({ x: o.who!.x, y: o.who!.y, k: Math.max(this.view.k, 0.45) })) : '',
      ),
      this.panel,
    );
    this.gestures();
    this.tell();
  }

  /** À appeler une fois la carte à l'écran. */
  start(): void {
    this.sized.observe(this.canvas);
    this.resize();
    this.view = this.o.near ? clampView({ x: this.o.near[0], y: this.o.near[1], k: 0.45 }, this.box, ...this.size) : this.pistes();
    if (this.o.near) this.place(...this.o.near);
    this.draw();
  }

  /** La vue qui montre toutes les pistes, avec un peu d'air autour. */
  private pistes(): MapView {
    const [W, S, E, N] = pistesBox(this.o.world);
    return clampView({ x: (W + E) / 2, y: (S + N) / 2, k: wholeScale([W, S, E, N], ...this.size) * 0.94 }, this.box, ...this.size);
  }

  /** Clavier : Échap ferme, Entrée part, + et − agrandissent, les flèches déplacent la carte. */
  key(e: KeyboardEvent): boolean {
    const step = 90 / this.view.k;
    const move: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (e.key === 'Escape') this.o.close();
    else if (e.key === 'Enter' && !(e.target as Element | null)?.closest?.('button')) this.go();
    else if (e.key === '+' || e.key === '=') this.zoom(1.5);
    else if (e.key === '-') this.zoom(1 / 1.5);
    else if (move[e.key]) this.set({ ...this.view, x: this.view.x + move[e.key][0], y: this.view.y + move[e.key][1] });
    else return false;
    return true;
  }

  private go(): void {
    if (this.point) this.o.go(spotAt(this.o.world, ...this.point));
  }

  private place(x: number, y: number): void {
    this.point = this.o.free(x, y);
    this.o.placed(this.point);
    this.tell();
    // Le panneau du bas ne doit pas cacher l'épingle.
    const [, py] = toScreen(this.view, ...this.size, ...this.point);
    const low = this.size[1] - this.panel.offsetHeight - 34;
    if (this.size[1] && py > low) this.glide({ ...this.view, y: this.view.y - (py - low) / this.view.k });
    this.redraw();
  }

  /** Le panneau du bas : la consigne, puis l'endroit choisi et le bouton pour partir. */
  private tell(): void {
    const t = this.o.touch;
    if (!this.point) {
      this.panel.replaceChildren(el('p', {}, t ? 'Touchez la carte à l’endroit d’où vous voulez partir. Un doigt déplace la carte, deux doigts l’agrandissent.' : 'Cliquez sur la carte à l’endroit d’où vous voulez partir. Glissez pour la déplacer, tournez la molette pour l’agrandir.'));
      return;
    }
    const s = spotAt(this.o.world, ...this.point);
    const go = el('button', { type: 'button', class: 'primary' }, icon('play'), 'Partir d’ici');
    go.addEventListener('click', () => this.go());
    this.panel.replaceChildren(
      el('i', { class: 'game-dot', style: `background:${s.color}` }),
      el('div', { class: 'game-bigmap-spot' }, el('b', {}, s.name), el('span', {}, `${title(s.what)} · ${Math.round(s.alt)}\u00a0m · pente\u00a0${Math.round(s.slope * 100)}\u00a0%`)),
      go,
    );
  }

  // ---------- Gestes ----------

  private at(e: { clientX: number; clientY: number }): Point {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private gestures(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      c.setPointerCapture?.(e.pointerId);
      cancelAnimationFrame(this.gliding);
      const p = this.at(e);
      this.fingers.set(e.pointerId, p);
      if (this.fingers.size > 1) {
        // Un deuxième doigt : on agrandit, on ne pose rien.
        if (this.drag) this.drag = { ...this.drag, what: 'map', moved: true };
        return;
      }
      const pin = this.point && toScreen(this.view, ...this.size, ...this.point);
      const near = !!pin && Math.hypot(p[0] - pin[0], p[1] - (pin[1] - PIN * 0.6)) < (e.pointerType === 'mouse' ? 18 : 30);
      this.drag = { what: near ? 'pin' : 'map', from: p, moved: false, grip: pin ? [pin[0] - p[0], pin[1] - p[1]] : [0, 0] };
    });
    c.addEventListener('pointermove', (e) => {
      const was = this.fingers.get(e.pointerId);
      const p = this.at(e);
      if (!was || !this.drag) return;
      const pair = [...this.fingers.values()];
      this.fingers.set(e.pointerId, p);
      if (pair.length > 1) {
        const now = [...this.fingers.values()];
        const [ax, ay, bx, by] = [(pair[0][0] + pair[1][0]) / 2, (pair[0][1] + pair[1][1]) / 2, (now[0][0] + now[1][0]) / 2, (now[0][1] + now[1][1]) / 2];
        const apart = (q: Point[]) => Math.max(20, Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]));
        const v = this.view;
        this.set(zoomAt({ ...v, x: v.x - (bx - ax) / v.k, y: v.y + (by - ay) / v.k }, this.box, ...this.size, bx, by, apart(now) / apart(pair)));
        return;
      }
      const d = this.drag;
      if (!d.moved && Math.hypot(p[0] - d.from[0], p[1] - d.from[1]) < TAP) return;
      if (d.what === 'pin') {
        d.moved = true;
        this.point = this.inside(toGround(this.view, ...this.size, p[0] + d.grip[0], p[1] + d.grip[1]));
        this.tell();
        this.redraw();
        return;
      }
      // La carte suit le doigt depuis l'endroit où il s'est posé.
      const [fx, fy] = d.moved ? was : d.from;
      d.moved = true;
      this.set({ ...this.view, x: this.view.x - (p[0] - fx) / this.view.k, y: this.view.y + (p[1] - fy) / this.view.k });
    });
    const end = (e: PointerEvent, done: boolean) => {
      const p = this.fingers.get(e.pointerId);
      this.fingers.delete(e.pointerId);
      const d = this.drag;
      if (!p || !d || this.fingers.size) return;
      this.drag = undefined;
      if (d.what === 'pin' && d.moved && this.point) this.place(...this.point);
      else if (done && !d.moved && d.what === 'map') {
        const top = this.tops.find(({ box: b }) => p[0] > b[0] && p[0] < b[2] && p[1] > b[1] && p[1] < b[3]);
        this.place(...(top?.at ?? toGround(this.view, ...this.size, ...p)));
      }
    };
    c.addEventListener('pointerup', (e) => end(e, true));
    c.addEventListener('pointercancel', (e) => end(e, false));
    c.addEventListener('lostpointercapture', (e) => end(e, false));
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const lines = e.deltaMode === 1 ? 30 : 1;
        this.set(zoomAt(this.view, this.box, ...this.size, ...this.at(e), Math.exp(-e.deltaY * lines * (e.ctrlKey ? 0.01 : 0.0016))));
      },
      { passive: false },
    );
  }

  private inside([x, y]: Point): Point {
    const [W, S, E, N] = this.box;
    return [Math.max(W, Math.min(E, x)), Math.max(S, Math.min(N, y))];
  }

  // ---------- Vue ----------

  private zoom(f: number): void {
    // Autour de l'épingle si elle est à l'écran, sinon autour du centre.
    const [W, H] = this.size;
    const p = this.point && toScreen(this.view, W, H, ...this.point);
    const on = p && p[0] > 0 && p[0] < W && p[1] > 0 && p[1] < H ? p : ([W / 2, H / 2] as Point);
    this.glide(zoomAt(this.view, this.box, W, H, ...on, f));
  }

  private set(v: MapView): void {
    cancelAnimationFrame(this.gliding);
    this.view = clampView(v, this.box, ...this.size);
    this.redraw();
  }

  /** Va jusqu'à cette vue en un quart de seconde. */
  private glide(v: MapView): void {
    cancelAnimationFrame(this.gliding);
    const from = this.view;
    const to = clampView(v, this.box, ...this.size);
    let t0 = 0;
    const step = (t: number) => {
      t0 ||= t;
      const f = Math.min(1, (t - t0) / 240);
      const s = 1 - (1 - f) ** 3;
      this.view = { x: from.x + (to.x - from.x) * s, y: from.y + (to.y - from.y) * s, k: from.k * (to.k / from.k) ** s };
      this.draw();
      if (f < 1) this.gliding = requestAnimationFrame(step);
    };
    this.gliding = requestAnimationFrame(step);
  }

  private resize(): void {
    if (!this.root.isConnected) {
      this.sized.disconnect();
      return;
    }
    const [W, H] = [this.canvas.clientWidth, this.canvas.clientHeight];
    if (!W || !H) return;
    const ratio = Math.min(2.5, devicePixelRatio || 1);
    this.canvas.width = Math.round(W * ratio);
    this.canvas.height = Math.round(H * ratio);
    this.size = [W, H];
    this.view = clampView(this.view, this.box, W, H);
    this.draw();
  }

  private redraw(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    const ctx = this.canvas.getContext('2d');
    const [W, H] = this.size;
    if (!ctx || !W) return;
    const { world: w, ground, lifts, who } = this.o;
    const v = this.view;
    const to = (x: number, y: number) => toScreen(v, W, H, x, y);
    ctx.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0);
    ctx.fillStyle = '#dfe7f0';
    ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(ground.canvas, ...to(this.box[0], this.box[3]), (this.box[2] - this.box[0]) * v.k, (this.box[3] - this.box[1]) * v.k);
    // Ce qui dépasse du domaine (la remontée qui descend dans la vallée) s'arrête à son bord.
    ctx.save();
    ctx.beginPath();
    ctx.rect(...to(this.box[0], this.box[3]), (this.box[2] - this.box[0]) * v.k, (this.box[3] - this.box[1]) * v.k);
    ctx.clip();
    drawPlan(ctx, w, lifts, to, Math.min(1.6, 0.8 + v.k), v.k, true);
    ctx.restore();
    this.names(ctx, to, W, H);
    if (who) this.arrow(ctx, to(who.x, who.y), who.heading);
    if (this.point) this.pin(ctx, to(...this.point), this.o.heading(...this.point));
  }

  /** Les noms, du plus important au moins important ; un nom qui en toucherait un autre attend le zoom. */
  private names(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point, W: number, H: number): void {
    const taken: [number, number, number, number][] = [];
    this.tops = [];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const l of this.labels) {
      const [mx, y] = to(l.x, l.y);
      if (mx < 0 || mx > W || y < 0 || y > H) continue;
      const lift = l.type === 'lift';
      const peak = l.type === 'peak';
      ctx.font = `${lift ? 600 : 700} ${lift ? 11 : 12}px system-ui, sans-serif`;
      const half = ctx.measureText(l.text).width / 2 + (lift ? 6 : 3);
      // Trop petit pour être nommé à cette échelle.
      if (l.type === 'piste' && l.size * this.view.k < half * 0.55) continue;
      // Près du bord, le nom rentre dans l'écran.
      const x = Math.max(half + 4, Math.min(W - half - 4, mx));
      const box: [number, number, number, number] = [x - half - 2, y - 10, x + half + 2, y + (peak ? 24 : 10)];
      if (taken.some((t) => t[0] < box[2] && t[2] > box[0] && t[1] < box[3] && t[3] > box[1])) continue;
      taken.push(box);
      if (peak) {
        // Un triangle sur le sommet, son nom dessous.
        this.tops.push({ at: [l.x, l.y], box });
        ctx.beginPath();
        ctx.moveTo(mx, y - 7);
        ctx.lineTo(mx + 6.5, y + 4.5);
        ctx.lineTo(mx - 6.5, y + 4.5);
        ctx.closePath();
        ctx.fillStyle = l.color;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fill();
      }
      if (lift) {
        ctx.fillStyle = 'rgba(42, 46, 51, 0.88)';
        ctx.beginPath();
        ctx.roundRect(x - half, y - 8.5, half * 2, 17, 5);
        ctx.fill();
        ctx.fillStyle = '#fff';
      } else {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.lineWidth = 3.5;
        ctx.strokeText(l.text, x, y + (peak ? 15 : 0));
        ctx.fillStyle = l.color;
      }
      ctx.fillText(l.text, x, y + (peak ? 15 : lift ? 0.5 : 0));
    }
  }

  /** Là où l'on est : la même flèche rouge que sur le petit plan. */
  private arrow(ctx: CanvasRenderingContext2D, [x, y]: Point, heading: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(heading);
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(6.5, 7.5);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-6.5, 7.5);
    ctx.closePath();
    ctx.fillStyle = '#d62828';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }

  /** L'épingle du départ, et une flèche dans le sens de la descente. */
  private pin(ctx: CanvasRenderingContext2D, [x, y]: Point, heading: number): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.save();
    ctx.rotate(heading);
    // Vers le haut de la carte, la flèche passe au-dessus de la tête de l'épingle.
    if (Math.cos(heading) > 0.75) ctx.translate(0, -24);
    ctx.beginPath();
    ctx.moveTo(0, -27);
    ctx.lineTo(8, -14);
    ctx.lineTo(0, -18);
    ctx.lineTo(-8, -14);
    ctx.closePath();
    ctx.fillStyle = '#1f6fd1';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
    ctx.shadowColor = 'rgba(20, 40, 70, 0.45)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    const r = 11;
    const cy = -PIN + r;
    ctx.beginPath();
    ctx.arc(0, cy, r, Math.PI * 0.85, Math.PI * 0.15);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = '#1f6fd1';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, cy, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.restore();
  }
}
