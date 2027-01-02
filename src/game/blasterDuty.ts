/**
 * Servir le canon avalancheur : pointer le tube (azimut, hausse, pression), demander la zone, tirer, et
 * suivre la flèche jusqu'à la neige. La tournée, les plaques et les coulées restent au mode Pisteur
 * (patrolMode.ts), qui lui dit quel point viser et apprend de lui où la flèche est tombée.
 */
import * as THREE from 'three';
import { el } from '../ui/dom';
import { aimAt, BLASTER, fly, missBy, sayMiss, type Aim, type Blaster, type Flight, type Wind } from './blaster';
import { type BlasterModel, dartModel } from './blasterModel';
import type { Level } from './faults';
import { disposeAll, type Powder } from './patrolModels';
import type { Shot } from './pida';
import type { SiteView } from './sitePanel';
import { heightAt, type World } from './world';

const DEG = 180 / Math.PI;
const one = (v: number): string => v.toFixed(1).replace('.', ',').replace('-', '−');
const within = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, v));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** « 143,5° » */
const azimuth = (rad: number): string => `${one((((rad * DEG) % 360) + 360) % 360)}°`;

/** Combien de temps l'image reste sur un tir manqué (s). */
const LINGER = 1.7;
/** Les points de la trajectoire dessinée. */
const DOTS = 44;

interface Shell {
  flight: Flight;
  t: number;
  n: number;
  mesh: THREE.Object3D;
  /** Tombée, depuis… (s). */
  down: number;
}

export interface DutyHost {
  camera: THREE.PerspectiveCamera;
  ground(x: number, y: number): number;
  powder(): Powder;
  toast(msg: string, big?: boolean): void;
  /** La flèche est tombée : sur le point `n` visé, ou à côté (`miss` le dit). */
  landed(n: number, at: { x: number; y: number }, miss: string): void;
}

export class BlasterDuty {
  /** Ce qu'il dessine : la trajectoire, le rond où tombe la flèche, et la flèche. */
  readonly decor = new THREE.Group();
  /** Le tour noir des jumelles. */
  readonly glasses = el('div', { class: 'patrol-glasses', hidden: '' });
  /** On est au canon : les commandes pointent le tube. */
  manned = false;
  aim: Aim = { dir: 0, up: 0.16, bar: 12 };
  /** Le point qu'on observe aux jumelles. */
  spying = false;
  private shell?: Shell;
  private held = { dir: 0, up: 0 };
  private arc: THREE.Points;
  private ring: THREE.Mesh;
  private sheets = new Map<number, Aim | undefined>();
  private camPos = new THREE.Vector3();
  private gaze = new THREE.Vector3();
  private cut = '';
  private clock = 0;

  constructor(
    private host: DutyHost,
    readonly w: World,
    readonly gun: Blaster,
    private model: BlasterModel | undefined,
    private shots: readonly Shot[],
    private level: Level,
    private wind: Wind,
  ) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DOTS * 3), 3));
    this.arc = new THREE.Points(g, new THREE.PointsMaterial({ size: 5, sizeAttenuation: false, color: '#ff7a1a', transparent: true, opacity: 0.9, depthTest: false, fog: false }));
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), new THREE.MeshBasicMaterial({ color: '#ff7a1a', transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthTest: false, fog: false }));
    for (const o of [this.arc, this.ring]) {
      o.frustumCulled = false;
      o.renderOrder = 6;
      o.visible = false;
    }
    this.decor.add(this.arc, this.ring);
    this.aim.dir = gun.aim ?? (shots[0] ? this.toward(shots[0]) : 0);
    this.model?.point(this.aim);
  }

  dispose(): void {
    this.model?.rest();
    this.glasses.remove();
    disposeAll(this.decor);
  }

  /** Le point que la caméra regarde. */
  private facing = 0;

  private toward(s: { x: number; y: number }): number {
    return Math.atan2(s.x - this.gun.x, s.y - this.gun.y);
  }

  /** Ce que dit la fiche de tir pour ce point, sans vent. Rien quand tous les points sont faits (n : -1). */
  sheet(n: number): Aim | undefined {
    const shot = this.shots[n];
    if (!shot) return undefined;
    if (!this.sheets.has(n)) this.sheets.set(n, aimAt(this.w, this.gun, shot));
    return this.sheets.get(n);
  }

  /** La flèche est en l'air, ou vient de tomber. */
  get flying(): boolean {
    return !!this.shell;
  }

  /** Assez près pour s'en servir. */
  near(s: { x: number; y: number }): boolean {
    return Math.hypot(s.x - this.gun.x, s.y - this.gun.y) < BLASTER.reach;
  }

  /** Où se tient le pisteur : juste derrière le tube. */
  get stand(): { x: number; y: number; heading: number } {
    const d = 1.85;
    return { x: this.gun.x - Math.sin(this.aim.dir) * d, y: this.gun.y - Math.cos(this.aim.dir) * d, heading: this.aim.dir };
  }

  // ---------- Pointer ----------

  /** Aux touches, à la manette ou aux boutons : d'abord tout doucement, puis de plus en plus vite ; et le réglage fin, qui reste lent. */
  steer(turn: number, up: number, fine: { turn: number; up: number }, dt: number): void {
    if (this.shell) return;
    this.turn((fine.turn * 0.7 * dt) / DEG, (fine.up * 0.5 * dt) / DEG);
    const go = (k: 'dir' | 'up', v: number, slow: number, fast: number) => {
      this.held[k] = Math.abs(v) > 0.05 ? this.held[k] + dt : 0;
      const ramp = Math.min(1, Math.max(0, this.held[k] - 0.35) / 1.7) ** 2;
      return (v * (slow + (fast - slow) * ramp) * dt) / DEG;
    };
    this.turn(go('dir', turn, 1.4, 20), go('up', up, 1, 9));
  }

  /** En radians. */
  private turn(dir: number, up: number): void {
    if (this.shell) return;
    this.aim.dir = wrap(this.aim.dir + dir);
    this.aim.up = within(this.aim.up + up, BLASTER.up);
  }

  /** Au doigt ou à la souris : le tube suit le geste. */
  drag(dx: number, dy: number): void {
    const { camera } = this.host;
    const k = (camera.fov / DEG / Math.max(300, window.innerHeight)) * 0.8;
    this.turn(dx * k, -dy * k);
  }

  /** Un cran de molette : un dixième de degré. */
  wheel(way: number): void {
    this.turn((way * 0.1) / DEG, 0);
  }

  /** Un curseur du panneau (degrés). */
  slide(what: 'dir' | 'tilt', deg: number): void {
    if (this.shell) return;
    if (what === 'dir') this.aim.dir = wrap(deg / DEG);
    else this.aim.up = within(deg / DEG, BLASTER.up);
  }

  /** Le point observé, on tourne le tube de son côté, à peu près : le reste se règle à la main. */
  rough(n: number): void {
    const s = this.sheet(n);
    const side = (k: number) => (Math.random() < 0.5 ? -1 : 1) * (k + Math.random() * k);
    this.aim.dir = wrap(this.toward(this.shots[n]) + side(3.2) / DEG);
    this.aim.up = within((s?.up ?? 0.3) + side(2) / DEG, BLASTER.up);
  }

  press(by: number): void {
    if (!this.shell) this.aim.bar = within(this.aim.bar + by, BLASTER.bar);
  }

  // ---------- Tirer ----------

  fire(n: number): void {
    if (this.shell) return;
    const flight = fly(this.w, this.gun, this.aim, this.wind);
    const mesh = dartModel();
    mesh.scale.setScalar(2.2);
    this.decor.add(mesh);
    this.shell = { flight, t: 0, n, mesh, down: 0 };
    this.cut = '';
    this.model?.kick();
    const [x, y, z] = flight.path[0];
    for (let i = 0; i < 12; i++) {
      const v = 5 + Math.random() * 14;
      const a = this.aim.dir + (Math.random() - 0.5) * 0.5;
      this.host.powder().puff(x, y, z, Math.sin(a) * v, Math.cos(a) * v, Math.sin(this.aim.up) * v + Math.random(), 0.9 + Math.random(), 1.5);
    }
  }

  private land(s: Shell): void {
    const { x, y, z, lost } = s.flight;
    const to = this.shots[s.n];
    const miss = missBy(this.gun, to, s.flight);
    s.mesh.visible = false;
    if (!lost)
      for (let i = 0; i < 14; i++) {
        const a = Math.random() * 6.28;
        const v = 2 + Math.random() * 6;
        this.host.powder().puff(x, y, z + 0.6, Math.sin(a) * v, Math.cos(a) * v, 3 + Math.random() * 9, 2 + Math.random() * 1.6, 2.4);
      }
    this.host.landed(s.n, { x, y }, lost ? 'perdue, loin de là' : miss.off < BLASTER.hit ? '' : sayMiss(miss));
    // Touché : la coulée prend l'image tout de suite.
    if (!lost && miss.off < BLASTER.hit) this.endShell();
  }

  private endShell(): void {
    if (this.shell) disposeAll(this.shell.mesh);
    this.shell = undefined;
    this.cut = '';
  }

  // ---------- À chaque image ----------

  update(dt: number, n: number, aiming: boolean): void {
    this.clock += dt;
    this.model?.point(this.aim);
    this.model?.update(dt);
    const s = this.shell;
    if (s) {
      if (s.down) {
        if ((s.down += dt) > LINGER) this.endShell();
      } else {
        s.t += dt;
        const { path, dt: step, t } = s.flight;
        const i = Math.min(path.length - 2, Math.floor(s.t / step));
        const k = Math.min(1, s.t / step - i);
        const [a, b] = [path[i], path[i + 1]];
        s.mesh.position.set(a[0] + (b[0] - a[0]) * k, a[2] + (b[2] - a[2]) * k, -(a[1] + (b[1] - a[1]) * k));
        s.mesh.rotation.set(Math.atan2(b[2] - a[2], Math.hypot(b[0] - a[0], b[1] - a[1])), -Math.atan2(b[0] - a[0], b[1] - a[1]), 0, 'YXZ');
        if (s.t >= t) {
          s.down = 1e-3;
          this.land(s);
        }
      }
    }
    if (this.manned && this.level === 'debutant' && !this.shell) this.aim.bar = this.sheet(n)?.bar ?? this.aim.bar;
    this.drawArc(n, this.manned && aiming && this.level === 'debutant' && !this.shell && !this.spying);
  }

  /** En Débutant : par où passera la flèche, et où elle tombera. */
  private ends?: Flight;
  private drawArc(n: number, on: boolean): void {
    this.arc.visible = this.ring.visible = on;
    if (!on) return;
    const f = (this.ends = fly(this.w, this.gun, this.aim, this.wind, 1 / 20));
    const pos = this.arc.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < DOTS; i++) {
      const q = f.path[Math.round((i / (DOTS - 1)) * (f.path.length - 1))];
      pos.setXYZ(i, q[0], q[2], -q[1]);
    }
    pos.needsUpdate = true;
    const good = missBy(this.gun, this.shots[n], f).off < BLASTER.hit;
    const color = good ? '#1fb45a' : '#ff7a1a';
    (this.arc.material as THREE.PointsMaterial).color.set(color);
    (this.ring.material as THREE.MeshBasicMaterial).color.set(color);
    // Le rond est couché sur la neige : sa taille est celle de la plaque à toucher.
    const e = 8;
    const h = (x: number, y: number) => heightAt(this.w, x, y);
    const up = new THREE.Vector3(h(f.x - e, f.y) - h(f.x + e, f.y), 2 * e, h(f.x, f.y + e) - h(f.x, f.y - e)).normalize();
    this.ring.position.set(f.x, this.host.ground(f.x, f.y) + 1, -f.y);
    this.ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), up);
    this.ring.scale.setScalar(BLASTER.hit);
  }

  // ---------- L'écran ----------

  /** Les curseurs, et où tombera la flèche (en Débutant) ou ce que dit la fiche de tir (en Pro). */
  aimView(n: number): SiteView['aim'] {
    const to = this.toward(this.shots[n]);
    const { aim } = this;
    const [lo, hi] = [to * DEG - 40, to * DEG + 40];
    const sheet = this.sheet(n);
    const miss = this.ends && missBy(this.gun, this.shots[n], this.ends);
    const lands =
      this.level === 'pro'
        ? { text: sheet ? `Fiche de tir, sans vent : azimut ${azimuth(sheet.dir)}, hausse ${one(sheet.up * DEG)}°, ${sheet.bar} bars.` : 'Pas de fiche pour ce point.', good: true }
        : miss
          ? miss.off < BLASTER.hit ? { text: 'Le rond est sur la plaque.', good: true } : { text: `Le tir serait ${sayMiss(miss)}.`, good: false }
          : { text: 'Amenez le rond sur la plaque.', good: false };
    const dir = to * DEG + wrap(aim.dir - to) * DEG;
    return { dir, tilt: aim.up * DEG, min: BLASTER.up[0] * DEG, max: BLASTER.up[1] * DEG, lands, dirs: [lo, hi], step: 0.1, names: ['Azimut', 'Hausse'], says: [azimuth(aim.dir), `${one(aim.up * DEG)}°`] };
  }

  /** L'image : derrière le tube, aux jumelles, ou près de la flèche qui arrive. */
  camera(n: number, snap: boolean, dt: number): boolean {
    this.glasses.hidden = !this.spying;
    if (!this.manned) {
      this.cut = '';
      return false;
    }
    const { camera } = this.host;
    // Tout est fait : on regarde encore le dernier point.
    if (this.shots[n]) this.facing = n;
    const shot = this.shots[this.facing];
    const s = this.shell;
    const upright = camera.aspect < 0.8;
    const want = new THREE.Vector3();
    const look = new THREE.Vector3();
    let fov = upright ? 52 : 46;
    let to = 'gun';
    const late = s && s.t > Math.min(1.3, s.flight.t * 0.42);
    if (s && late) {
      // Entre le canon et le point : on voit la flèche arriver dans la pente.
      to = 'hit';
      const { x, y, z } = s.flight;
      const back = Math.atan2(this.gun.x - x, this.gun.y - y) + 0.45;
      want.set(x + Math.sin(back) * 105, 0, -(y + Math.cos(back) * 105));
      want.y = Math.max(z + 26, this.host.ground(want.x, -want.z) + 9);
      look.set(x, z + 4, -y);
      fov = upright ? 58 : 46;
    } else if (this.spying) {
      to = 'spy';
      const { stand } = this;
      want.set(stand.x, this.host.ground(stand.x, stand.y) + 1.75, -stand.y);
      // La main tremble un peu.
      const d = Math.hypot(shot.x - this.gun.x, shot.y - this.gun.y);
      const [a, b] = [Math.sin(this.clock * 1.7) * d * 0.0022, Math.sin(this.clock * 2.3 + 1) * d * 0.0016];
      look.set(shot.x + a, heightAt(this.w, shot.x, shot.y) + b, -shot.y);
      fov = Math.max(5, Math.min(24, (Math.atan(58 / d) * 2 * DEG) / Math.min(1, camera.aspect)));
    } else {
      // Derrière et au-dessus du tube, tourné comme lui ; la pente visée reste dans l'image.
      const { dir } = this.aim;
      const [sn, cs] = [Math.sin(dir), Math.cos(dir)];
      const back = upright ? 7.2 : 6.4;
      const z = this.host.ground(this.gun.x, this.gun.y);
      want.set(this.gun.x - sn * back + cs * 1.15, 0, -(this.gun.y - cs * back - sn * 1.15));
      want.y = Math.max(z + 2.7, this.host.ground(want.x, -want.z) + 1.4);
      const d = Math.hypot(shot.x - this.gun.x, shot.y - this.gun.y);
      const aim = Math.atan2(heightAt(this.w, shot.x, shot.y) - want.y, d);
      // Le panneau couvre le bas : le point visé reste au-dessus du milieu.
      const low = Math.tan(aim - (upright ? 0.24 : 0.16));
      look.set(want.x + sn * 100, want.y + low * 100, want.z - cs * 100);
    }
    const jump = snap || this.cut !== to;
    this.cut = to;
    const k = jump ? 1 : 1 - Math.exp(-dt * (to === 'gun' ? 9 : 4));
    this.camPos.lerp(want, k);
    this.gaze.lerp(look, k);
    camera.fov = jump ? fov : camera.fov + (fov - camera.fov) * k;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.position.copy(this.camPos);
    camera.lookAt(this.gaze);
    return true;
  }
}
