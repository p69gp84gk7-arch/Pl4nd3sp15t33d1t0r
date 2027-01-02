/**
 * La piste en 3D dans l'éditeur de carte, pour régler son dévers : la neige bouge en même temps que
 * le curseur ou le pinceau. En orange, elle penche vers la droite en descendant ; en bleu, vers la gauche.
 */
import * as THREE from 'three';
import { el } from '../ui/dom';
import { OverView, pointed } from './gunMove';
import { arrow, INK } from './mapDraw';
import type { Point, Ring } from './rings';
import { leanInk, marksOf, zoneRing, type Mark, type Stroke, type TiltGround } from './tilts';
import { buildTrees, treeSpots } from './trees';
import { densify, FOREST, heightAt, inRing, nearestLine, type TiltLine, type World } from './world';

export interface TiltViewOptions {
  world: World;
  ground: TiltGround;
  rings: Ring[];
  lines: TiltLine[];
  touch: boolean;
  /** Où regarder d'abord. */
  at: Point;
  /** Le doigt (ou la souris) se pose là : `true` s'il sert, sinon il déplace la vue. */
  hold(x: number, y: number): boolean;
  pull(x: number, y: number): void;
  /** Il se lève ; `done` faux : un deuxième doigt est venu agrandir la vue. */
  drop(done: boolean): void;
  tap(x: number, y: number): void;
  /** La souris passe là ; rien : elle n'est plus sur la neige. */
  hover(at?: Point): void;
  /** La place prise par le panneau : à droite et en bas (px). */
  hidden(): Point;
  /** Le morceau de piste à montrer : celui qu'on règle, ou ce que couvre le pinceau. */
  zone(): Omit<Stroke, 'tilt'> | undefined;
}

/** Le dévers (m par m) où la couleur est la plus forte. */
const STRONG = 0.2;
/** Une couleur d'écran, telle que la lumière la prend (de 0 à 255). */
const linear = (rgb: number[]): number[] => rgb.map((v) => 255 * (v / 255) ** 2.2);
const RIGHT = linear([243, 138, 32]);
const LEFT = linear([52, 120, 232]);
const SNOW = linear([252, 253, 255]);
const GROOMED = linear([244, 248, 253]);
const WILD = linear([226, 234, 244]);
const WOOD = linear([190, 207, 201]);
/** La vue s'approche et s'éloigne entre ces distances (m). */
const RANGE = [25, 2200] as const;
/** Au-delà de ce déplacement (px), ce n'est plus un clic. */
const TAP = 7;

export class TiltView {
  readonly root: HTMLElement;
  private top = el('canvas', { class: 'map-3d-top' }) as HTMLCanvasElement;
  private gl: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 1, 9000);
  private geo = new THREE.BufferGeometry();
  private view: OverView;
  private size: Point = [0, 0];
  private raf = 0;
  private last = 0;
  private stale = true;
  /** Les cases de la piste choisie, et leur côté droit en descendant (radians). */
  private snow: number[] = [];
  private right: number[] = [];
  private outline: Ring[];
  private marks?: { gap: number; list: Mark[] };
  private sized = new ResizeObserver(() => this.resize());

  constructor(private o: TiltViewOptions) {
    this.gl = new THREE.WebGLRenderer({ antialias: true });
    this.gl.setPixelRatio(Math.min(o.touch ? 1.5 : 2, devicePixelRatio || 1));
    this.root = el('div', { class: 'map-3d' }, this.gl.domElement, this.top);
    this.scene.background = new THREE.Color('#cfdfef');
    this.scene.fog = new THREE.Fog('#cfdfef', 900, 3200);
    const sun = new THREE.DirectionalLight('#fff1dc', 3);
    sun.position.set(-0.8, 0.62, 0.42);
    this.scene.add(new THREE.HemisphereLight('#dfebff', '#7f8fa8', 1.35), sun);
    this.outline = o.rings.map((r) => densify(r, 8));
    this.build();
    const on = nearestLine(o.lines, ...o.at);
    // On regarde dans le sens de la descente : la droite de la piste est à droite de l'image.
    const down = on ? on.right - Math.PI / 2 : 0;
    this.view = new OverView(...o.at, down, o.touch ? 230 : 190, this.height, RANGE);
    this.view.tilt = 0.8;
    this.gestures();
  }

  /** À appeler une fois à l'écran. */
  start(): void {
    this.sized.observe(this.root);
    this.resize();
    this.view.camera(this.camera, true, 0);
    this.wake();
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.sized.disconnect();
    this.scene.traverse((m) => {
      const { geometry, material } = m as THREE.Mesh;
      geometry?.dispose();
      for (const q of material ? [material].flat() : []) {
        (q as THREE.MeshLambertMaterial).map?.dispose();
        q.dispose();
      }
    });
    this.gl.dispose();
    this.gl.forceContextLoss();
    this.root.remove();
  }

  /** La neige a changé, ou seulement ce qu'on montre dessus. */
  refresh(snow = true): void {
    this.stale ||= snow;
    this.wake();
  }
  get ground(): TiltGround {
    return this.o.ground;
  }
  /** Ce qu'on regarde. */
  get at(): Point {
    return [this.view.x, this.view.y];
  }

  zoom(f: number): void {
    this.view.zoom(Math.log(f));
    this.wake();
  }
  turn(by: number): void {
    this.view.orbit(by, 0);
    this.wake();
  }
  pan(go: number, right: number): void {
    this.view.slide(go * this.view.dist * 0.12, right * this.view.dist * 0.12);
    this.wake();
  }
  /** Toute la piste dans l'image ; trop longue, on s'éloigne seulement de `most` mètres. */
  whole(most = RANGE[1] as number): void {
    const all = this.o.rings.flat();
    const [x0, x1, y0, y1] = [0, 1].flatMap((k) => [all.reduce((a, p) => Math.min(a, p[k]), Infinity), all.reduce((a, p) => Math.max(a, p[k]), -Infinity)]);
    // Dans la place que laisse le panneau.
    const [W, H] = this.size[0] ? this.size : [this.root.clientWidth || 1, this.root.clientHeight || 1];
    const [right, bottom] = this.o.hidden();
    const free = Math.max(0.3, 1 - bottom / H);
    const need = (Math.hypot(x1 - x0, y1 - y0) * 0.95) / Math.min(1, (W - right) / (H * free)) / free;
    if (need <= most) [this.view.x, this.view.y] = [(x0 + x1) / 2, (y0 + y1) / 2];
    this.view.dist = Math.min(most, need);
    this.view.tilt = Math.max(this.view.tilt, 0.85);
    this.wake();
  }

  /** L'altitude telle qu'on la voit : avec les pentes accentuées du jeu. */
  private height = (x: number, y: number): number => {
    const { world: w, ground: g } = this.o;
    return g.inside(x, y) ? w.base + (g.height(x, y) - w.base) * w.relief : heightAt(w, x, y);
  };

  // ---------- La neige ----------

  private build(): void {
    const { world: w, ground: g, rings, lines, touch } = this.o;
    const { cols, rows } = g;
    const pos = new Float32Array(cols * rows * 3);
    const color = new Uint8Array(cols * rows * 3);
    for (let r = 0, i = 0; r < rows; r++)
      for (let c = 0; c < cols; c++, i++) {
        const [x, y] = [g.west + (c + 0.5) * g.cell, g.north - (r + 0.5) * g.cell];
        pos[i * 3] = x;
        pos[i * 3 + 2] = -y;
        const k = (r + g.r0) * w.cols + c + g.c0;
        color.set(w.surf[k] === FOREST ? WOOD : w.piste[k] ? GROOMED : WILD, i * 3);
        if (rings.reduce((on, ring) => on !== inRing(ring, x, y), false)) {
          this.snow.push(i);
          this.right.push(nearestLine(lines, x, y)?.right ?? 0);
        }
      }
    const index = new Uint32Array((cols - 1) * (rows - 1) * 6);
    for (let r = 0, k = 0; r < rows - 1; r++)
      for (let c = 0; c < cols - 1; c++) {
        const i = r * cols + c;
        index.set([i, i + cols, i + 1, i + 1, i + cols, i + cols + 1], k);
        k += 6;
      }
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(cols * rows * 3), 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(color, 3, true));
    this.geo.setIndex(new THREE.BufferAttribute(index, 1));
    this.scene.add(new THREE.Mesh(this.geo, new THREE.MeshLambertMaterial({ vertexColors: true })));
    const trees = treeSpots(w, touch ? 9000 : 26000).filter((t) => g.inside(t.x, t.y));
    this.scene.add(buildTrees(w, trees, false));
  }

  /** Repose la neige avec ses dévers, et sa couleur. */
  private shape(): void {
    const { world: w, ground: g } = this.o;
    const { cols, rows, h, cell } = g;
    const pos = this.geo.getAttribute('position') as THREE.BufferAttribute;
    const normal = this.geo.getAttribute('normal') as THREE.BufferAttribute;
    const color = this.geo.getAttribute('color') as THREE.BufferAttribute;
    const [p, n, q] = [pos.array as Float32Array, normal.array as Float32Array, color.array as Uint8Array];
    /** La pente (m par m) vers l'est et vers le nord. */
    const grade = (i: number): Point => {
      const [c, r] = [i % cols, Math.floor(i / cols)];
      const [a, b] = [c ? i - 1 : i, c < cols - 1 ? i + 1 : i];
      const [u, d] = [r ? i - cols : i, r < rows - 1 ? i + cols : i];
      return [(h[b] - h[a]) / (cell * (b - a)), (h[u] - h[d]) / (cell * Math.max(1, (d - u) / cols))];
    };
    for (let i = 0; i < h.length; i++) {
      p[i * 3 + 1] = w.base + (h[i] - w.base) * w.relief;
      const [gx, gy] = grade(i);
      const k = Math.hypot(gx * w.relief, gy * w.relief, 1);
      n[i * 3] = (-gx * w.relief) / k;
      n[i * 3 + 1] = 1 / k;
      n[i * 3 + 2] = (gy * w.relief) / k;
    }
    this.snow.forEach((i, j) => {
      const [gx, gy] = grade(i);
      const lean = -(gx * Math.sin(this.right[j]) + gy * Math.cos(this.right[j]));
      const t = Math.min(1, Math.abs(lean) / STRONG) ** 0.85 * 0.85;
      const to = lean > 0 ? RIGHT : LEFT;
      for (let k = 0; k < 3; k++) q[i * 3 + k] = SNOW[k] * (1 - t) + to[k] * t;
    });
    pos.needsUpdate = normal.needsUpdate = color.needsUpdate = true;
    this.geo.computeBoundingSphere();
    this.marks = undefined;
  }

  // ---------- L'image ----------

  private resize(): void {
    const [W, H] = [this.root.clientWidth, this.root.clientHeight];
    if (!W || !H) return;
    this.size = [W, H];
    this.gl.setSize(W, H, false);
    const k = Math.min(2, devicePixelRatio || 1);
    [this.top.width, this.top.height] = [Math.round(W * k), Math.round(H * k)];
    this.camera.aspect = W / H;
    this.camera.updateProjectionMatrix();
    this.wake();
  }

  private wake(): void {
    if (!this.raf && this.size[0]) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    }
  }

  private frame = (t: number): void => {
    this.raf = 0;
    const was = this.camera.position.clone();
    const turned = this.camera.quaternion.clone();
    const again = this.stale;
    if (this.stale) {
      this.stale = false;
      this.shape();
    }
    this.view.camera(this.camera, false, Math.min(0.05, Math.max(0.001, (t - this.last) / 1000)), 0);
    // Le milieu de la vue est au milieu de ce que le panneau laisse libre.
    const [W, H] = this.size;
    const [right, bottom] = this.o.hidden();
    this.camera.setViewOffset(W, H, right / 2, bottom / 2, W, H);
    this.last = t;
    this.draw();
    // Une image de plus tant que la vue glisse ; ensuite, plus rien ne tourne.
    const far = this.view.dist * 0.0004;
    if (again || this.camera.position.distanceTo(was) > far || this.camera.quaternion.angleTo(turned) > 0.0004) this.raf = requestAnimationFrame(this.frame);
  };

  private draw(): void {
    const fog = this.scene.fog as THREE.Fog;
    [fog.near, fog.far] = [this.view.dist + 700, this.view.dist + 2800];
    this.gl.render(this.scene, this.camera);
    const ctx = this.top.getContext('2d');
    if (!ctx) return;
    const [W, H] = this.size;
    ctx.setTransform(this.top.width / W, 0, 0, this.top.height / H, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // Le bord de la piste.
    ctx.strokeStyle = INK.on;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    for (const ring of this.outline) this.trace(ctx, [...ring, ring[0]]);
    this.zoned(ctx);
    // Les plus proches d'abord ; au loin, celles qui se toucheraient ne sont pas montrées.
    const { x: cx, z: cz } = this.camera.position;
    const shown: Point[] = [];
    for (const m of [...this.arrows()].sort((a, b) => Math.hypot(a.x - cx, a.y + cz) - Math.hypot(b.x - cx, b.y + cz))) {
      if (!this.clear(m.x, m.y)) continue;
      const side = m.lean < 0 ? -1 : 1;
      const long = Math.min(m.half * 0.8, 14 + this.view.dist * 0.02) * (0.55 + 0.45 * Math.min(1, Math.abs(m.lean) / 0.12)) * side;
      const [ux, uy] = [Math.sin(m.dir) * long, Math.cos(m.dir) * long];
      const [a, b] = [this.onScreen(m.x - ux, m.y - uy), this.onScreen(m.x + ux, m.y + uy)];
      const mid = this.onScreen(m.x, m.y);
      if (!a || !b || !mid || shown.some((p) => Math.abs(p[0] - mid[0]) < 44 && Math.abs(p[1] - mid[1]) < 27)) continue;
      shown.push(mid);
      const pct = Math.round(Math.abs(m.lean) * 100);
      const ink = leanInk(pct * side);
      if (pct && Math.hypot(b[0] - a[0], b[1] - a[1]) > 9) arrow(ctx, a, b, ink, 3);
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.lineWidth = 4;
      const text = pct ? `${pct}\u00a0%` : 'à plat';
      ctx.strokeText(text, mid[0], mid[1] - 13);
      ctx.fillStyle = ink;
      ctx.fillText(text, mid[0], mid[1] - 13);
    }
  }

  /** Ce que couvre le pinceau, ou l'endroit choisi. */
  private zoned(ctx: CanvasRenderingContext2D): void {
    const z = this.o.zone();
    const line = z && this.o.lines[z.line]?.line;
    if (!line) return;
    const ring = zoneRing(this.o.rings, line, z.from, z.to).map((p) => this.onScreen(...p));
    if (ring.some((p) => !p)) return;
    ctx.beginPath();
    ring.forEach((p, k) => (k ? ctx.lineTo(...p!) : ctx.moveTo(...p!)));
    ctx.closePath();
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = INK.on;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  /** Les flèches, le long des lignes : plus on est loin, plus elles s'espacent. */
  private arrows(): Mark[] {
    const gap = 2 ** Math.round(Math.log2(Math.max(20, this.view.dist / 7)));
    if (this.marks?.gap !== gap) this.marks = { gap, list: marksOf(this.o.ground, this.o.rings, this.o.lines, gap) };
    return this.marks.list;
  }

  private onScreen(x: number, y: number, up = 0.4): Point | undefined {
    const v = new THREE.Vector3(x, this.height(x, y) + up, -y).project(this.camera);
    return v.z > 1 || Math.abs(v.x) > 6 || Math.abs(v.y) > 6 ? undefined : [((v.x + 1) * this.size[0]) / 2, ((1 - v.y) * this.size[1]) / 2];
  }

  /** Ce point de la neige n'est pas caché par une bosse. */
  private clear(x: number, y: number): boolean {
    const c = this.camera.position;
    const z = this.height(x, y) + 1;
    for (let k = 1; k < 26; k++) {
      const t = k / 27;
      if (this.height(c.x + (x - c.x) * t, -c.z + (y + c.z) * t) > c.y + (z - c.y) * t + 0.6) return false;
    }
    return true;
  }

  private trace(ctx: CanvasRenderingContext2D, pts: Ring): void {
    let open = false;
    ctx.beginPath();
    for (const [x, y] of pts) {
      const p = this.clear(x, y) ? this.onScreen(x, y) : undefined;
      if (!p) open = false;
      else if (open) ctx.lineTo(...p);
      else {
        ctx.moveTo(...p);
        open = true;
      }
    }
    ctx.stroke();
  }

  // ---------- Gestes ----------

  private under(e: { clientX: number; clientY: number }): Point | undefined {
    const r = this.root.getBoundingClientRect();
    const p = pointed(this.camera, ((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2, this.height, 6000);
    return p && [p.x, p.y];
  }

  /** Un doigt (ou le bouton gauche) peint ou déplace la vue ; deux doigts l'agrandissent, la tournent et l'inclinent ; le bouton droit la tourne. */
  private gestures(): void {
    const c = this.top;
    const fingers = new Map<number, Point>();
    let drag: { what: 'thing' | 'pan' | 'orbit'; from: Point; moved: boolean } | undefined;
    const spot = (e: PointerEvent): Point => [e.clientX, e.clientY];
    const pan = (dx: number, dy: number) => {
      const m = this.view.perPixel(this.camera, this.size[1]);
      this.view.slide((dy * m) / Math.max(0.4, Math.sin(this.view.tilt)), -dx * m);
      this.wake();
    };
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      c.setPointerCapture?.(e.pointerId);
      fingers.set(e.pointerId, spot(e));
      if (fingers.size > 1) {
        if (drag?.what === 'thing') this.o.drop(drag.moved);
        drag = { what: 'orbit', from: spot(e), moved: true };
        return;
      }
      const at = e.button ? undefined : this.under(e);
      drag = { what: e.button === 2 ? 'orbit' : at && this.o.hold(...at) ? 'thing' : 'pan', from: spot(e), moved: false };
    });
    c.addEventListener('pointermove', (e) => {
      const was = fingers.get(e.pointerId);
      const p = spot(e);
      if (!was || !drag) {
        if (e.pointerType === 'mouse') this.o.hover(this.under(e));
        return;
      }
      if (fingers.size > 1) {
        const pair = (): [Point, Point] => [...fingers.values()].slice(0, 2) as [Point, Point];
        const [a, b] = pair();
        fingers.set(e.pointerId, p);
        const [u, v] = pair();
        const span = (s: Point, t: Point) => Math.max(20, Math.hypot(t[0] - s[0], t[1] - s[1]));
        const angle = (s: Point, t: Point) => Math.atan2(t[1] - s[1], t[0] - s[0]);
        this.view.zoom(Math.log(span(u, v) / span(a, b)));
        const turned = angle(u, v) - angle(a, b);
        this.view.heading -= Math.atan2(Math.sin(turned), Math.cos(turned));
        // Les deux doigts ensemble, vers le haut ou le bas : la vue s'incline ; de côté : elle glisse.
        pan((u[0] + v[0] - a[0] - b[0]) / 2, 0);
        this.view.orbit(0, (u[1] + v[1] - a[1] - b[1]) / 2);
        this.wake();
        return;
      }
      if (!drag.moved && Math.hypot(p[0] - drag.from[0], p[1] - drag.from[1]) < (drag.what === 'thing' ? 2 : TAP)) return;
      drag.moved = true;
      fingers.set(e.pointerId, p);
      const [dx, dy] = [p[0] - was[0], p[1] - was[1]];
      if (drag.what === 'orbit') {
        this.view.orbit(dx, dy);
        this.wake();
      } else if (drag.what === 'pan') pan(dx, dy);
      else {
        const at = this.under(e);
        if (at) this.o.pull(...at);
      }
    });
    const end = (e: PointerEvent, done: boolean) => {
      if (!fingers.delete(e.pointerId) || fingers.size) return;
      const d = drag;
      drag = undefined;
      if (d?.what === 'thing') this.o.drop(true);
      else if (done && d?.what === 'pan' && !d.moved && !e.button) {
        const at = this.under(e);
        if (at) this.o.tap(...at);
      }
    };
    c.addEventListener('pointerup', (e) => end(e, true));
    c.addEventListener('pointercancel', (e) => end(e, false));
    c.addEventListener('lostpointercapture', (e) => end(e, false));
    c.addEventListener('pointerleave', () => this.o.hover());
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.view.zoom(-e.deltaY * (e.deltaMode === 1 ? 30 : 1) * (e.ctrlKey ? 0.01 : 0.0014));
        this.wake();
      },
      { passive: false },
    );
  }
}
