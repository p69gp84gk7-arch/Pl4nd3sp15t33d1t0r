/**
 * Une carte du domaine en plein écran : un doigt la déplace, deux doigts (ou la molette) l'agrandissent,
 * et l'on y touche ou l'on y glisse quelque chose. La carte des départs et l'éditeur de carte en partent.
 */
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import type { LiftLine } from './lifts';
import { drawPlan, planLabels, type PlanImage, type PlanLabel } from './plan';
import type { Point } from './rings';
import { heightAt, worldBbox, type Bbox, type World } from './world';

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
export function clampView(v: MapView, box: Bbox, width: number, height: number, most = MOST): MapView {
  const least = wholeScale(box, width, height);
  const k = Math.max(least, Math.min(Math.max(most, least), v.k));
  const edge = EDGE * Math.min(1, k / least - 1);
  const hold = (at: number, lo: number, hi: number, size: number) => {
    const room = (size / 2 - edge) / k;
    return hi - lo <= 2 * room ? (lo + hi) / 2 : Math.max(lo + room, Math.min(hi - room, at));
  };
  return { k, x: hold(v.x, box[0], box[2], width), y: hold(v.y, box[1], box[3], height) };
}

/** Agrandit `f` fois en gardant sous le doigt (px, py) le même endroit du terrain. */
export function zoomAt(v: MapView, box: Bbox, width: number, height: number, px: number, py: number, f: number, most = MOST): MapView {
  const [x, y] = toGround(v, width, height, px, py);
  const { k } = clampView({ ...v, k: v.k * f }, box, width, height, most);
  return clampView({ k, x: x - (px - width / 2) / k, y: y + (py - height / 2) / k }, box, width, height, most);
}

// ---------- L'écran ----------

export interface BigMapOptions {
  world: World;
  ground: PlanImage;
  lifts: LiftLine[];
  /** Le skieur (ou la machine), s'il y en a un. */
  who?: { x: number; y: number; heading: number };
  /** On touche l'écran (sinon : souris et clavier). */
  touch: boolean;
}

/** Au-delà de ce déplacement (px), le doigt fait glisser la carte ; en deçà, il la touche. */
const TAP = 9;

export abstract class BigMap {
  readonly root: HTMLElement;
  protected canvas = el('canvas', { class: 'game-bigmap-view', 'aria-label': 'Carte du domaine' }) as HTMLCanvasElement;
  protected panel = el('div', { class: 'game-bigmap-panel' });
  protected box: Bbox;
  protected view: MapView;
  protected size: Point = [0, 0];
  /** Grossissement le plus fort (pixels par mètre). */
  protected most = MOST;
  protected world: World;
  protected ground: PlanImage;
  protected labels: PlanLabel[];
  private frame = 0;
  private gliding = 0;
  private sized = new ResizeObserver(() => this.resize());
  private fingers = new Map<number, Point>();
  /** Les sommets écrits à l'écran : on peut toucher leur nom ou leur triangle. */
  private tops: { at: Point; box: [number, number, number, number] }[] = [];
  /** Le geste en cours : la carte ou ce qu'on tient, d'où il part, et s'il a vraiment bougé. */
  private drag?: { what: 'map' | 'thing'; from: Point; moved: boolean; grip: Point };

  constructor(
    protected base: BigMapOptions,
    label: string,
    head: HTMLElement[],
    private close: () => void,
  ) {
    this.world = base.world;
    this.ground = base.ground;
    this.box = worldBbox(base.world);
    this.labels = planLabels(base.world, base.lifts);
    this.view = { x: (this.box[0] + this.box[2]) / 2, y: (this.box[1] + this.box[3]) / 2, k: 0 };
    const { who } = base;
    this.root = el(
      'div',
      { class: 'game-bigmap', role: 'dialog', 'aria-label': label },
      this.canvas,
      ...head,
      el(
        'div',
        { class: 'game-bigmap-tools' },
        this.toolButton('plus', 'Agrandir', () => this.zoom(1.8)),
        this.toolButton('minus', 'Réduire', () => this.zoom(1 / 1.8)),
        this.toolButton('expand', 'Voir toutes les pistes', () => this.seeAll()),
        who ? this.toolButton('locate', 'Revenir où je suis', () => this.glide({ x: who.x, y: who.y, k: Math.max(this.view.k, 0.45) })) : '',
      ),
      this.panel,
    );
    this.gestures();
  }

  // ---------- Ce que fait chaque carte ----------

  /** Ce que le doigt peut saisir ici : sa place à l'écran. Rien : il déplace la carte. */
  protected abstract hold(p: Point, mouse: boolean): Point | undefined;
  /** Ce qu'on tient est mené là (m). */
  protected abstract pull(x: number, y: number): void;
  /** On l'a lâché. */
  protected abstract drop(): void;
  /** On a touché la carte là (m). */
  protected abstract tap(x: number, y: number, mouse: boolean): void;
  /** On a touché ce qu'on tient, sans le déplacer. */
  protected press(_at: Point): void {}
  /** La souris passe là, sans rien tenir ; rien : elle a quitté la carte. */
  protected hover(_at?: Point): void {}
  /** Dessine par-dessus le plan. */
  protected abstract paint(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => Point): void;
  /** Autour de quoi agrandir avec les boutons (le milieu de l'écran, sinon). */
  protected abstract focus(): Point | undefined;

  protected toolButton(glyph: IconName, label: string, run: () => void): HTMLButtonElement {
    const b = el('button', { type: 'button', title: label, 'aria-label': label }, icon(glyph, 20)) as HTMLButtonElement;
    b.addEventListener('click', run);
    return b;
  }

  /** À appeler une fois la carte à l'écran ; `near` : commencer près de cet endroit, en vue agrandie. */
  start(near?: Point): void {
    this.sized.observe(this.canvas);
    this.resize();
    this.view = near ? this.fit({ x: near[0], y: near[1], k: 0.45 }) : this.pistes();
    this.draw();
  }

  protected seeAll(): void {
    this.glide(this.pistes());
  }

  /** La vue qui montre toutes les pistes, avec un peu d'air autour. */
  private pistes(): MapView {
    const [W, S, E, N] = pistesBox(this.world);
    return this.fit({ x: (W + E) / 2, y: (S + N) / 2, k: wholeScale([W, S, E, N], ...this.size) * 0.94 });
  }

  /** Clavier : Échap ferme, + et − agrandissent, les flèches déplacent la carte. */
  key(e: KeyboardEvent): boolean {
    const step = 90 / this.view.k;
    const move: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (e.ctrlKey || e.metaKey) return false;
    if (e.key === 'Escape') this.close();
    else if (e.key === '+' || e.key === '=') this.zoom(1.5);
    else if (e.key === '-') this.zoom(1 / 1.5);
    else if (move[e.key]) this.set({ ...this.view, x: this.view.x + move[e.key][0], y: this.view.y + move[e.key][1] });
    else return false;
    return true;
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
        if (this.drag?.what === 'thing' && this.drag.moved) this.drop();
        if (this.drag) this.drag = { ...this.drag, what: 'map', moved: true };
        return;
      }
      const thing = this.hold(p, e.pointerType === 'mouse');
      this.drag = { what: thing ? 'thing' : 'map', from: p, moved: false, grip: thing ? [thing[0] - p[0], thing[1] - p[1]] : [0, 0] };
    });
    c.addEventListener('pointermove', (e) => {
      const was = this.fingers.get(e.pointerId);
      const p = this.at(e);
      if (!was || !this.drag) {
        if (e.pointerType === 'mouse') this.hover(this.inside(this.groundAt(p)));
        return;
      }
      const pair = [...this.fingers.values()];
      this.fingers.set(e.pointerId, p);
      if (pair.length > 1) {
        const now = [...this.fingers.values()];
        const [ax, ay, bx, by] = [(pair[0][0] + pair[1][0]) / 2, (pair[0][1] + pair[1][1]) / 2, (now[0][0] + now[1][0]) / 2, (now[0][1] + now[1][1]) / 2];
        const apart = (q: Point[]) => Math.max(20, Math.hypot(q[0][0] - q[1][0], q[0][1] - q[1][1]));
        const v = this.view;
        this.set(zoomAt({ ...v, x: v.x - (bx - ax) / v.k, y: v.y + (by - ay) / v.k }, this.box, ...this.size, bx, by, apart(now) / apart(pair), this.most));
        return;
      }
      const d = this.drag;
      if (!d.moved && Math.hypot(p[0] - d.from[0], p[1] - d.from[1]) < TAP) return;
      if (d.what === 'thing') {
        d.moved = true;
        this.pull(...this.inside(this.groundAt([p[0] + d.grip[0], p[1] + d.grip[1]])));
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
      if (d.what === 'thing' && d.moved) this.drop();
      else if (d.what === 'thing' && done) this.press(this.groundAt(p));
      else if (done && !d.moved && d.what === 'map') {
        const top = this.tops.find(({ box: b }) => p[0] > b[0] && p[0] < b[2] && p[1] > b[1] && p[1] < b[3]);
        this.tap(...(top?.at ?? this.groundAt(p)), e.pointerType === 'mouse');
      }
    };
    c.addEventListener('pointerup', (e) => end(e, true));
    c.addEventListener('pointercancel', (e) => end(e, false));
    c.addEventListener('lostpointercapture', (e) => end(e, false));
    c.addEventListener('pointerleave', () => this.hover());
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const lines = e.deltaMode === 1 ? 30 : 1;
        this.set(zoomAt(this.view, this.box, ...this.size, ...this.at(e), Math.exp(-e.deltaY * lines * (e.ctrlKey ? 0.01 : 0.0016)), this.most));
      },
      { passive: false },
    );
  }

  /** L'endroit du terrain sous ce point de l'écran (m). */
  protected groundAt(p: Point): Point {
    return toGround(this.view, ...this.size, ...p);
  }

  /** Le point le plus proche dans le domaine. */
  protected inside([x, y]: Point): Point {
    const [W, S, E, N] = this.box;
    return [Math.max(W, Math.min(E, x)), Math.max(S, Math.min(N, y))];
  }

  // ---------- Vue ----------

  /** Le panneau ne doit pas cacher ces endroits (m) : la carte glisse juste ce qu'il faut. */
  protected show(...at: Point[]): void {
    const [W, H] = this.size;
    if (!H || !at.length) return;
    const on = at.map((p) => toScreen(this.view, W, H, ...p));
    const all = this.canvas.getBoundingClientRect();
    const box = this.panel.getBoundingClientRect();
    // Sur un téléphone couché, il peut être sur le côté.
    const side = box.left - all.left > W * 0.35 && all.right - box.right < 90;
    const low = (side ? H : box.top - all.top) - 20;
    const far = (side ? box.left - all.left : W) - 20;
    const dx = Math.max(0, Math.max(...on.map(([x]) => x)) - far);
    const dy = Math.max(0, Math.max(...on.map(([, y]) => y)) - low);
    const { x, y, k } = this.view;
    if (dx || dy) this.glide({ x: x + dx / k, y: y - dy / k, k });
  }

  /** Recule s'il le faut pour montrer tous ces endroits (m), au-dessus du panneau et entre les boutons. */
  protected showAll(at: Point[]): void {
    const [W, H] = this.size;
    if (!H || !at.length) return;
    const all = this.canvas.getBoundingClientRect();
    const box = this.panel.getBoundingClientRect();
    const side = box.left - all.left > W * 0.35 && all.right - box.right < 90;
    const [x0, x1] = [70, (side ? box.left - all.left : W) - 70];
    const [y0, y1] = [116, (side ? H : box.top - all.top) - 56];
    const on = at.map((p) => toScreen(this.view, W, H, ...p));
    if (on.every(([x, y]) => x > x0 && x < x1 && y > y0 && y < y1)) return;
    const [xs, ys] = [at.map((p) => p[0]), at.map((p) => p[1])];
    const [W0, E0, S0, N0] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(this.view.k, (x1 - x0) / (E0 - W0 || 1), (y1 - y0) / (N0 - S0 || 1));
    this.glide({ k, x: (W0 + E0) / 2 + (W / 2 - (x0 + x1) / 2) / k, y: (S0 + N0) / 2 - (H / 2 - (y0 + y1) / 2) / k });
  }

  protected zoom(f: number): void {
    // Autour de ce qui est choisi s'il est à l'écran, sinon autour du centre.
    const [W, H] = this.size;
    const at = this.focus();
    const p = at && toScreen(this.view, W, H, ...at);
    const on = p && p[0] > 0 && p[0] < W && p[1] > 0 && p[1] < H ? p : ([W / 2, H / 2] as Point);
    this.glide(zoomAt(this.view, this.box, W, H, ...on, f, this.most));
  }

  private fit(v: MapView): MapView {
    return clampView(v, this.box, ...this.size, this.most);
  }

  private set(v: MapView): void {
    cancelAnimationFrame(this.gliding);
    this.view = this.fit(v);
    this.redraw();
  }

  /** Va jusqu'à cette vue en un quart de seconde. */
  protected glide(v: MapView): void {
    cancelAnimationFrame(this.gliding);
    const from = this.view;
    const to = this.fit(v);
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
    this.view = this.fit(this.view);
    this.draw();
  }

  protected redraw(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private draw(): void {
    const ctx = this.canvas.getContext('2d');
    const [W, H] = this.size;
    if (!ctx || !W) return;
    const { world: w, ground } = this;
    const { lifts, who } = this.base;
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
    this.paint(ctx, to);
    if (who) this.arrow(ctx, to(who.x, who.y), who.heading);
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
}
