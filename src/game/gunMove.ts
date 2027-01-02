/**
 * Déplacer un canon et son regard à la souris (ou au doigt) : la vue passe au-dessus, le canon suit le
 * pointeur sur la neige, la molette le tourne, un clic le pose. Le nivoculteur (snowMode.ts) dit s'il
 * peut être posé là, et où tombera sa neige.
 */
import * as THREE from 'three';
import type { Cannon } from './world';

export interface Ray {
  x: number;
  y: number;
  z: number;
}

/** Où un rayon touche la neige : on avance pas à pas au-dessus du relief, puis on affine. */
export function rayGround(height: (x: number, y: number) => number, from: Ray, dir: Ray, far = 3000): Ray | undefined {
  const at = (t: number): Ray => ({ x: from.x + dir.x * t, y: from.y + dir.y * t, z: from.z + dir.z * t });
  let [t, last] = [0, 0];
  for (let k = 0; k < 400 && t <= far; k++) {
    const q = at(t);
    const over = q.z - height(q.x, q.y);
    if (over <= 0) {
      let [a, b] = [last, t];
      for (let i = 0; i < 22; i++) {
        const m = (a + b) / 2;
        const o = at(m);
        if (o.z > height(o.x, o.y)) a = m;
        else b = m;
      }
      const o = at(b);
      return { x: o.x, y: o.y, z: height(o.x, o.y) };
    }
    last = t;
    // Plus on est haut, plus on peut avancer sans rien manquer.
    t += Math.max(0.6, over * 0.45);
  }
  return undefined;
}

/** Ce que montre le pointeur (de −1 à 1, du centre de l'image) : un point de la neige. */
export function pointed(camera: THREE.PerspectiveCamera, nx: number, ny: number, height: (x: number, y: number) => number, far?: number): Ray | undefined {
  const d = new THREE.Vector3(nx, ny, 0.5).unproject(camera).sub(camera.position).normalize();
  const { x, y, z } = camera.position;
  return rayGround(height, { x, y: -z, z: y }, { x: d.x, y: -d.z, z: d.y }, far);
}

/** Jusqu'où la vue s'éloigne (m). */
const RANGE = [18, 190] as const;
/** Près du bord de l'image, la souris fait défiler la vue. */
const EDGE = 0.84;

/**
 * La vue d'en haut, qu'on déplace, tourne et éloigne : elle sert à poser un canon ici, et à régler le
 * dévers d'une piste dans l'éditeur de carte.
 */
export class OverView {
  /** Le point de la neige au milieu de l'image. */
  x: number;
  y: number;
  tilt = 0.78;
  private pos = new THREE.Vector3();
  private gaze = new THREE.Vector3();
  private set = false;

  constructor(x: number, y: number, public heading: number, public dist: number, private height: (x: number, y: number) => number, private range: readonly [number, number] = RANGE) {
    [this.x, this.y] = [x, y];
  }

  /** En avant, à droite (m). */
  slide(go: number, right: number): void {
    const [s, c] = [Math.sin(this.heading), Math.cos(this.heading)];
    this.x += s * go + c * right;
    this.y += c * go - s * right;
  }
  /** Aux touches : d'autant plus vite qu'on est loin. */
  pan(go: number, right: number, dt: number): void {
    const v = this.dist * 0.9 * dt;
    this.slide(go * v, right * v);
  }
  orbit(dx: number, dy: number): void {
    this.heading += dx * 0.006;
    this.tilt = Math.max(0.32, Math.min(1.35, this.tilt + dy * 0.005));
  }
  zoom(by: number): void {
    this.dist = Math.max(this.range[0], Math.min(this.range[1], this.dist * Math.exp(-by)));
  }

  /** Combien de mètres sous un pixel, au milieu de l'image. */
  perPixel(camera: THREE.PerspectiveCamera, high: number): number {
    return (2 * Math.tan((camera.fov * Math.PI) / 360) * this.dist) / Math.max(200, high);
  }

  camera(camera: THREE.PerspectiveCamera, snap: boolean, dt: number, low = 0.1): void {
    const z = this.height(this.x, this.y);
    const flat = Math.cos(this.tilt) * this.dist;
    const want = new THREE.Vector3(this.x - Math.sin(this.heading) * flat, z + Math.sin(this.tilt) * this.dist, -(this.y - Math.cos(this.heading) * flat));
    want.y = Math.max(want.y, this.height(want.x, -want.z) + 3);
    // Le panneau couvre le bas de l'image : on regarde un peu plus bas.
    const look = new THREE.Vector3(this.x, z - this.dist * low, -this.y);
    if (!this.set && !snap) this.pos.copy(camera.position);
    if (!this.set) this.gaze.copy(look);
    const k = snap ? 1 : 1 - Math.exp(-dt * 7);
    this.set = true;
    this.pos.lerp(want, k);
    this.gaze.lerp(look, k);
    if (Math.abs(camera.fov - 50) > 0.05 || camera.view?.enabled) {
      camera.fov = 50;
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
    camera.position.copy(this.pos);
    camera.lookAt(this.gaze);
    camera.updateMatrixWorld();
  }
}

export class GunMove {
  readonly from: Cannon;
  /** Il se tourne tout seul vers la piste, tant qu'on ne l'a pas réglé. */
  auto = true;
  readonly view: OverView;
  /** Le pointeur de la souris, quand elle est sur l'image. */
  private mouse?: [number, number];
  private stirred = false;

  constructor(readonly n: number, private c: Cannon, heading: number, private height: (x: number, y: number) => number, private bounds: readonly [number, number, number, number]) {
    this.from = { ...c };
    this.view = new OverView(c.x, c.y, heading, 46, height);
  }

  /** La souris est là, ou n'est plus sur l'image (elle est sur un bouton). */
  hover(at?: [number, number]): void {
    this.mouse = at;
    this.stirred ||= !!at;
  }

  /** Le doigt tire le canon ; la vue le suit. */
  pull(dx: number, dy: number, camera: THREE.PerspectiveCamera): void {
    const m = this.view.perPixel(camera, window.innerHeight);
    const [s, co] = [Math.sin(this.view.heading), Math.cos(this.view.heading)];
    const [right, go] = [dx * m, (-dy * m) / Math.max(0.45, Math.sin(this.view.tilt))];
    this.put(this.c.x + s * go + co * right, this.c.y + co * go - s * right);
    this.mouse = undefined;
  }

  private put(x: number, y: number): void {
    const [w, s, e, n] = this.bounds;
    this.c.x = Math.max(w + 2, Math.min(e - 2, x));
    this.c.y = Math.max(s + 2, Math.min(n - 2, y));
  }

  /** Renvoie `true` si le canon a bougé. */
  update(camera: THREE.PerspectiveCamera, inp: { go: number; right: number; zoom: number }, dt: number): boolean {
    const { view: v, c } = this;
    const was = [c.x, c.y];
    if (inp.zoom) v.zoom(inp.zoom * dt * 1.3);
    if (inp.go || inp.right) v.pan(inp.go, inp.right, dt);
    const m = this.mouse;
    if (m) {
      const push = (k: number) => (Math.abs(k) > EDGE ? (Math.sign(k) * (Math.abs(k) - EDGE)) / (1 - EDGE) : 0);
      v.pan(push(m[1]) * 0.8, push(m[0]) * 0.8, dt);
      const at = pointed(camera, m[0], m[1], this.height, 900);
      if (at) this.put(at.x, at.y);
    } else if (this.stirred || inp.go || inp.right) {
      // Sans souris, le canon reste au milieu de l'image quand on la fait défiler.
      if (!this.stirred) this.put(v.x, v.y);
    } else [v.x, v.y] = [c.x, c.y];
    return c.x !== was[0] || c.y !== was[1];
  }

  /** Il revient là où il était. */
  undo(): void {
    Object.assign(this.c, this.from);
    if (this.from.dir === undefined) this.c.dir = undefined;
    if (this.from.moved === undefined) this.c.moved = undefined;
  }
}
