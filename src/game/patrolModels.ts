/**
 * Le matériel du pisteur en 3D : la barquette, le traîneau de la motoneige, la victime et ce qu'on
 * lui met, les skis en croix, le râtelier d'un poste de secours, l'hélicoptère, et l'avalanche du
 * PIDA. Aucune marque n'est reproduite ; la croix des postes est celle, verte et blanche, des
 * premiers secours.
 */
import * as THREE from 'three';
import { painted as p } from './liftModels';
import { bar, both, box, curved, type FY, type Geo, hose, merged, sheet, side } from './parts';
import type { Slide } from './pida';
import type { Care } from './rescue';

const SHELL = '#e2541b';
const STEEL = '#aeb5bc';
const DARK = '#25282d';
const GOLD = '#f2c445';
const PAD = '#20508c';
const STRAP = '#f3d13c';
const GREEN = '#0b8a53';

const paint = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.08, side: THREE.DoubleSide });
const cloth = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });

export function disposeAll(root: THREE.Object3D): void {
  root.removeFromParent();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.Points)) return;
    o.geometry.dispose();
    (o.material as THREE.Material).dispose();
  });
}

// ---------- La victime, et ce qu'on lui met ----------

const limb = (a: [number, number, number], b: [number, number, number], r: number, r2: number, hex: string) => p(bar(a, b, r, r2, 10), hex);
const ball = (x: number, y: number, f: number, r: number, hex: string) => p(new THREE.SphereGeometry(r, 14, 10).translate(x, y, -f), hex);

/** Allongée sur le dos, la tête vers l'avant. */
function lying(jacket: string, pants: string, helmet: string): Geo[] {
  return [
    p(new THREE.CapsuleGeometry(0.17, 0.34, 6, 14).rotateX(Math.PI / 2).scale(1.18, 0.8, 1).translate(0, 0.16, -0.32), jacket),
    p(new THREE.CapsuleGeometry(0.15, 0.1, 5, 12).rotateZ(Math.PI / 2).scale(1, 0.85, 1).translate(0, 0.15, 0.06), pants),
    ball(0, 0.18, 0.72, 0.105, '#e0b294'),
    p(new THREE.SphereGeometry(0.14, 18, 12).scale(1, 0.95, 1.05).translate(0, 0.17, -0.78), helmet),
    p(box(0.17, 0.05, 0.08, 0, 0.27, 0.73, 0.3), '#2b3c52'),
    ...both((s) => [
      limb([s * 0.2, 0.17, 0.5], [s * 0.3, 0.13, 0.2], 0.062, 0.052, jacket),
      limb([s * 0.3, 0.13, 0.2], [s * 0.17, 0.2, 0.0], 0.052, 0.044, jacket),
      ball(s * 0.15, 0.22, -0.03, 0.05, DARK),
      limb([s * 0.1, 0.15, -0.08], [s * 0.13, 0.2, -0.5], 0.088, 0.072, pants),
      limb([s * 0.13, 0.2, -0.5], [s * 0.14, 0.12, -0.86], 0.07, 0.062, pants),
      p(box(0.11, 0.28, 0.13, s * 0.14, 0.17, -0.95, 0.15), DARK),
    ]),
  ];
}

/** Assise dans la neige, les jambes devant. */
function sitting(jacket: string, pants: string, helmet: string): Geo[] {
  return [
    p(new THREE.CapsuleGeometry(0.17, 0.32, 6, 14).scale(1.15, 1, 0.82).rotateX(0.14).translate(0, 0.42, 0.06), jacket),
    p(new THREE.CapsuleGeometry(0.15, 0.1, 5, 12).rotateZ(Math.PI / 2).translate(0, 0.15, 0), pants),
    ball(0, 0.79, 0.0, 0.105, '#e0b294'),
    p(new THREE.SphereGeometry(0.14, 18, 12).scale(0.95, 1, 1.05).translate(0, 0.84, 0.02), helmet),
    p(box(0.17, 0.08, 0.05, 0, 0.84, 0.12), '#2b3c52'),
    ...both((s) => [
      limb([s * 0.2, 0.58, 0.0], [s * 0.28, 0.36, 0.12], 0.062, 0.052, jacket),
      limb([s * 0.28, 0.36, 0.12], [s * 0.1, 0.38, 0.32], 0.052, 0.044, jacket),
      ball(s * 0.07, 0.39, 0.35, 0.05, DARK),
      limb([s * 0.1, 0.16, 0.05], [s * 0.15, 0.36, 0.46], 0.088, 0.072, pants),
      limb([s * 0.15, 0.36, 0.46], [s * 0.16, 0.1, 0.78], 0.07, 0.062, pants),
      p(box(0.11, 0.26, 0.13, s * 0.16, 0.14, 0.86, -0.2), DARK),
    ]),
  ];
}

/** Ce qu'on met à la victime, posé sur elle. */
function gear(c: Care, lies: boolean): Geo[] {
  const leg = (r: number, a: number, b: number, hex: string) => (lies ? limb([0.135, 0.2 - 0.02, -a], [0.14, 0.13, -b], r, r, hex) : limb([0.15, 0.36 - (a - 0.5) * 0.7, 0.46 + (a - 0.5)], [0.16, 0.36 - (b - 0.5) * 0.7, 0.46 + (b - 0.5) * 0.9], r, r, hex));
  switch (c) {
    case 'attelle':
      return [leg(0.1, 0.42, 0.9, '#2f6fc4'), leg(0.106, 0.5, 0.56, STRAP), leg(0.106, 0.74, 0.8, STRAP)];
    case 'pansement':
      return [leg(0.084, 0.6, 0.76, '#ffffff')];
    case 'echarpe':
      return lies ? [p(box(0.42, 0.03, 0.26, 0, 0.3, 0.26, 0.2), '#fbfbfb')] : [p(box(0.4, 0.24, 0.03, 0, 0.44, 0.24, -0.2), '#fbfbfb'), limb([0.16, 0.52, 0.16], [0.03, 0.7, -0.02], 0.02, 0.02, '#fbfbfb')];
    case 'collier':
      return lies ? [p(new THREE.CylinderGeometry(0.112, 0.118, 0.11, 18).rotateX(Math.PI / 2).translate(0, 0.17, -0.61), '#f2f2ee')] : [p(new THREE.CylinderGeometry(0.112, 0.118, 0.1, 18).translate(0, 0.68, 0), '#f2f2ee')];
    case 'oxygene':
      return lies
        ? [p(new THREE.SphereGeometry(0.06, 12, 8).scale(1, 0.7, 1.1).translate(0, 0.29, -0.66), '#bfe3f0'), p(bar([0.34, 0.08, 0.5], [0.34, 0.08, 0.05], 0.065, 0.065, 14), '#f4f4f4'), p(bar([0.34, 0.08, 0.56], [0.34, 0.08, 0.5], 0.03, 0.05, 10), GREEN), p(hose([[0.34, 0.1, 0.56], [0.26, 0.3, 0.66], [0.06, 0.32, 0.67]], 0.012), '#dfeef4')]
        : [p(new THREE.SphereGeometry(0.055, 12, 8).translate(0, 0.77, -0.11), '#bfe3f0'), p(bar([0.4, 0.07, 0.1], [0.4, 0.5, 0.1], 0.065, 0.065, 14), '#f4f4f4'), p(bar([0.4, 0.5, 0.1], [0.4, 0.57, 0.1], 0.05, 0.03, 10), GREEN), p(hose([[0.4, 0.56, 0.1], [0.28, 0.74, 0.2], [0.03, 0.77, 0.14]], 0.012), '#dfeef4')];
    case 'matelas':
      // Une coquille souple, remontée de chaque côté.
      return lies
        ? [...both((s) => [p(new THREE.CapsuleGeometry(0.07, 1.6, 4, 8).rotateX(Math.PI / 2).translate(s * 0.3, 0.13, 0.05), PAD)]), p(box(0.6, 0.07, 1.8, 0, 0.035, -0.05), PAD), p(box(0.5, 0.16, 0.08, 0, 0.1, 0.94), PAD), ...[0.3, -0.25, -0.7].map((f) => p(box(0.62, 0.02, 0.05, 0, 0.3, f), STRAP))]
        : [...both((s) => [p(box(0.09, 0.34, 0.5, s * 0.34, 0.2, 0.1), PAD)]), p(box(0.66, 0.06, 0.9, 0, 0.03, 0.25), PAD), p(box(0.66, 0.5, 0.08, 0, 0.3, -0.2), PAD)];
    case 'couverture': {
      const rows = Array.from({ length: 13 }, (_, i) => i / 12);
      // Assise : des épaules aux genoux pliés, puis jusqu'aux chaussures.
      const along: [number, number][] = [[0.14, 0.72], [0.3, 0.58], [0.44, 0.5], [0.58, 0.45], [0.72, 0.34], [0.86, 0.26], [0.94, 0.16]];
      const line = (k: number): THREE.Vector3[] => rows.map((u) => {
        const x = (u - 0.5) * 0.84;
        const drop = Math.max(0, Math.abs(x) - 0.24);
        const wave = Math.sin(u * 19 + k * 7) * 0.012;
        const [f, y] = along[Math.round(k * 6)];
        return lies ? new THREE.Vector3(x * 0.95, 0.335 - drop * 1.35 + wave, -(0.42 - k * 1.36)) : new THREE.Vector3(x, y - drop * 1.5 + wave, -(f - drop * 0.5));
      });
      return [0, 1, 2, 3, 4, 5].map((i) => p(sheet(line(i / 6), line((i + 1) / 6)), i % 2 ? GOLD : '#ffdf7a'));
    }
  }
}

export class Patient {
  readonly root = new THREE.Group();
  private body!: THREE.Mesh;
  private on = new Map<Care, THREE.Mesh>();

  constructor(
    private lies: boolean,
    private colors: { jacket: string; pants: string; helmet: string },
  ) {
    this.pose();
  }

  private pose(): void {
    const { jacket, pants, helmet } = this.colors;
    this.body = merged((this.lies ? lying : sitting)(jacket, pants, helmet), cloth());
    this.root.add(this.body);
  }

  /** On l'allonge, avec tout ce qu'on lui a mis. */
  lay(cares: readonly Care[]): void {
    if (this.lies) return;
    this.lies = true;
    for (const m of [this.body, ...this.on.values()]) {
      disposeAll(m);
      m.removeFromParent();
    }
    this.on.clear();
    this.pose();
    this.wear(cares);
  }

  /** Montre ce qui a été mis. */
  wear(cares: readonly Care[]): void {
    for (const [c, m] of this.on) m.visible = cares.includes(c);
    for (const c of cares) {
      if (this.on.has(c)) continue;
      const m = merged(gear(c, this.lies), c === 'couverture' ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.12, side: THREE.DoubleSide }) : cloth());
      this.on.set(c, m);
      this.root.add(m);
    }
    // Le matelas la soulève un peu.
    this.body.position.y = cares.includes('matelas') ? 0.05 : 0;
  }
}

/** Ses skis (ou sa planche), posés à côté. */
export function looseSkis(hex: string): THREE.Mesh {
  return merged([p(box(0.1, 0.03, 1.65, 0.75, 0.05, 0, 0.02), hex), p(box(0.1, 0.03, 1.65, 0.98, 0.06, 0.12, -0.03).rotateY(0.18), hex)], paint());
}

/** Deux skis plantés en croix : « quelqu'un est à terre, écartez-vous ». */
export function crossedSkis(): THREE.Mesh {
  return merged(
    both((s) => [
      p(bar([s * 0.42, -0.25, 0], [-s * 0.36, 1.45, s * 0.05], 0.055, 0.05, 6).scale(1, 1, 0.45), s < 0 ? '#f0442c' : '#f5f5f5'),
      p(box(0.09, 0.07, 0.1, s * 0.12, 0.42, s * 0.03), DARK),
    ]),
    paint(),
  );
}

// ---------- La barquette et le traîneau ----------

/** La coque, vue de côté : le fond, relevé aux deux bouts. */
function hull(half: number, wide: number, high: number, hex: string): Geo[] {
  const n = 18;
  const floor = (f: number) => Math.max(0, Math.abs(f) / half - 0.68) ** 2 * 1.9 * high + 0.03;
  const ring = (k: number, up: number): THREE.Vector3[] =>
    Array.from({ length: n + 1 }, (_, i) => {
      const f = (i / n - 0.5) * 2 * half;
      const thin = 1 - Math.max(0, Math.abs(f) / half - 0.72) * 0.75;
      return new THREE.Vector3(k * wide * thin * (0.8 + up * 0.2), floor(f) + up * high * (1 - Math.max(0, Math.abs(f) / half - 0.7) * 0.6), -f);
    });
  return [
    p(sheet(ring(-1, 0), ring(1, 0)), hex),
    ...both((s) => [p(sheet(ring(s, 0), ring(s, 1)), hex), p(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ring(s, 1)), 24, 0.018, 6), DARK)]),
    // Les deux patins qui la tiennent en travers de la pente.
    ...both((s) => [p(box(0.02, 0.035, half * 1.2, s * wide * 0.5, 0.012, 0), STEEL)]),
  ];
}

/** La barquette : une coque légère, un pisteur devant entre les brancards. */
export class Barquette {
  readonly root = new THREE.Group();
  private bed = new THREE.Group();
  /** Milieu de la barquette → pisteur (m). */
  static readonly pole = 2.35;

  constructor() {
    this.root.add(
      merged(hull(1.08, 0.29, 0.24, SHELL), paint()),
      merged([
        ...both((s) => [
          // Les brancards, devant et derrière.
          p(hose([[s * 0.24, 0.24, 0.86], [s * 0.29, 0.5, 1.25], [s * 0.27, 0.86, 1.9], [s * 0.26, 0.92, 2.25]], 0.017), STEEL),
          p(bar([s * 0.26, 0.915, 2.1], [s * 0.26, 0.93, 2.32], 0.026), DARK),
          p(hose([[s * 0.24, 0.24, -0.86], [s * 0.26, 0.5, -1.1], [s * 0.22, 0.72, -1.38]], 0.015), STEEL),
        ]),
        p(box(0.44, 0.05, 1.72, 0, 0.07, 0), PAD),
      ], cloth()),
      this.bed,
    );
    this.bed.position.y = 0.07;
  }

  /** Installe la victime, ou la fait descendre (sans argument). */
  load(who?: Patient): void {
    this.bed.clear();
    if (!who) return;
    who.root.position.set(0, 0, 0);
    who.root.quaternion.identity();
    this.bed.add(who.root);
    this.bed.add(merged([0.35, -0.2, -0.66].map((f) => p(box(0.56, 0.02, 0.05, 0, 0.4, f), STRAP)), cloth()));
  }
}

/** Le traîneau : plus large, sur deux skis, tiré par la motoneige. */
export class Traineau {
  readonly root = new THREE.Group();
  private bed = new THREE.Group();

  constructor() {
    const skid: FY[] = [[-1.25, 0.03], [0.95, 0.03], [1.25, 0.12], [1.38, 0.3]];
    this.root.add(
      merged(hull(1.25, 0.4, 0.3, '#f4a50c').map((g) => g.translate(0, 0.16, 0)), paint()),
      merged([
        ...both((s) => [
          p(hose(skid.map(([f, y]): [number, number, number] => [s * 0.34, y, f]), 0.03), DARK),
          ...[-0.8, 0, 0.8].map((f) => p(bar([s * 0.34, 0.04, f], [s * 0.3, 0.2, f], 0.016), STEEL)),
          p(hose([[s * 0.37, 0.46, -1.0], [s * 0.4, 0.66, -0.8], [s * 0.4, 0.66, 0.5], [s * 0.36, 0.46, 0.75]], 0.016), STEEL),
          // Le timon, jusqu'au crochet.
          p(bar([s * 0.3, 0.24, 1.1], [0, 0.42, 2.35], 0.022), STEEL),
        ]),
        p(box(0.62, 0.06, 2.0, 0, 0.24, -0.05), PAD),
        p(box(0.62, 0.42, 0.07, 0, 0.46, -1.02, 0.2), PAD),
      ], cloth()),
      this.bed,
    );
    this.bed.position.y = 0.26;
  }

  load(who?: Patient): void {
    this.bed.clear();
    if (!who) return;
    who.root.position.set(0, 0, 0);
    who.root.quaternion.identity();
    this.bed.add(who.root);
  }
}

// ---------- Le poste ----------

/** Une croix blanche sur fond vert. */
function crossSign(): Geo[] {
  return [p(box(0.9, 0.9, 0.05, 0, 2.5, 0), GREEN), ...[0.03, -0.03].flatMap((f) => [p(box(0.6, 0.18, 0.012, 0, 2.5, f), '#ffffff'), p(box(0.18, 0.6, 0.012, 0, 2.5, f), '#ffffff')])];
}

/** Le râtelier d'un poste : la croix, et ses barquettes debout. */
export class PostRack {
  readonly root = new THREE.Group();
  private boats: THREE.Mesh[];

  constructor(most: number) {
    this.root.add(merged([...crossSign(), p(bar([0, 0, 0], [0, 2.1, 0], 0.05), '#6b4a31'), p(bar([0.4, 1.35, 0], [0.55 + most * 0.72, 1.35, 0], 0.03), '#6b4a31'), ...[0.45, 0.5 + most * 0.72].map((x) => p(bar([x, -0.3, 0], [x, 1.45, 0], 0.045), '#6b4a31'))], cloth()));
    this.boats = Array.from({ length: most }, (_, i) => {
      const m = merged(hull(1.02, 0.28, 0.2, SHELL), paint());
      m.rotation.set(Math.PI / 2 - 0.16, 0, 0);
      m.position.set(0.9 + i * 0.72, 1.02, 0.28);
      this.root.add(m);
      return m;
    });
  }

  show(count: number): void {
    this.boats.forEach((b, i) => (b.visible = i < count));
  }
}

// ---------- L'hélicoptère ----------

export class Helicopter {
  readonly root = new THREE.Group();
  private rotor: THREE.Group;
  private tail: THREE.Mesh;
  private blur: THREE.Mesh;

  constructor() {
    const red = '#d3262b';
    const white = '#f3f4f6';
    const body = curved([[2.3, 0.95], [1.9, 1.65], [0.9, 2.3], [-0.9, 2.45], [-1.9, 2.15], [-2.3, 1.65], [-1.7, 0.85], [0.2, 0.62], [1.7, 0.66]], 46);
    this.root.add(
      merged([
        p(side(body, -0.82, 0.82, { round: 0.3 }), red),
        p(side([[-1.5, 1.15], [1.6, 1.0], [1.9, 1.22], [-1.5, 1.42]], -0.85, 0.85), white),
        // La poutre, la dérive et le plan arrière.
        p(bar([0, 1.95, -1.6], [0, 2.15, -5.6], 0.3, 0.12, 14), red),
        p(side([[-5.1, 2.0], [-5.9, 2.0], [-6.35, 3.25], [-5.95, 3.25]], -0.05, 0.05), white),
        p(box(1.9, 0.05, 0.42, 0, 2.1, -4.6), white),
        // Le capot du moteur et le mât.
        p(side(curved([[0.7, 2.3], [0.3, 2.78], [-1.3, 2.75], [-1.9, 2.3]], 24), -0.42, 0.42, { round: 0.14 }), white),
        p(bar([0, 2.6, -0.2], [0, 3.12, -0.2], 0.09), DARK),
        // Les patins.
        ...both((s) => [p(hose([[s * 1.05, 0.06, -1.5], [s * 1.05, 0.05, 1.4], [s * 1.05, 0.12, 1.8], [s * 1.05, 0.3, 2.0]], 0.045), DARK), ...[-0.9, 0.9].map((f) => p(hose([[s * 1.05, 0.07, f], [s * 0.85, 0.5, f], [s * 0.4, 0.75, f]], 0.04), DARK))]),
      ], paint()),
      merged([p(side(curved([[2.16, 1.12], [1.8, 1.66], [0.98, 2.16], [0.85, 1.4], [1.5, 1.1]], 26), -0.84, 0.84, { round: 0.27 }), '#1b2733'), p(side([[-0.9, 1.5], [0.55, 1.5], [0.5, 2.05], [-0.8, 2.1]], -0.832, 0.832), '#1b2733')], new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.5 })),
    );
    this.rotor = new THREE.Group();
    this.rotor.position.set(0, 3.15, 0.2);
    this.rotor.add(merged([0, 1, 2, 3].map((i) => p(box(0.3, 0.03, 4.9, 0, 0, 2.55).rotateY((i * Math.PI) / 2), DARK)), cloth()));
    this.blur = new THREE.Mesh(new THREE.CircleGeometry(5, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#39424d', transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }));
    this.rotor.add(this.blur);
    this.tail = merged([p(box(0.03, 1.7, 0.16, 0, 0, 0), DARK), p(box(0.03, 0.16, 1.7, 0, 0, 0), DARK)], cloth());
    this.tail.position.set(0.16, 2.5, 5.9);
    this.root.add(this.rotor, this.tail);
  }

  /** `power` : de 0 (rotor arrêté) à 1. */
  update(dt: number, power: number): void {
    this.rotor.rotation.y += dt * (4 + power * 26);
    this.tail.rotation.x += dt * (8 + power * 50);
    (this.blur.material as THREE.MeshBasicMaterial).opacity = 0.2 * power;
  }
}

// ---------- Le PIDA ----------

/** La charge posée sur la pente : un tube au bout d'une perche souple, avec sa flamme orange. */
export function chargeModel(): THREE.Mesh {
  return merged([p(bar([0, -0.3, 0], [0, 1.25, 0], 0.014), '#f3f4f6'), p(bar([0, 0.3, 0], [0, 0.62, 0], 0.06, 0.06, 12), '#c8452b'), p(side([[0.01, 0.98], [0.42, 1.1], [0.01, 1.22]], -0.005, 0.005), '#ff7a1a')], cloth());
}

/** Un nuage de poudre : de gros flocons flous, qui gonflent, montent et se dissipent. */
export class Powder {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private look: Float32Array;
  private life: Float32Array;
  private span: Float32Array;
  private next = 0;
  private live = 0;

  constructor(private max = 260) {
    this.pos = new Float32Array(max * 3).fill(-1e5);
    this.vel = new Float32Array(max * 3);
    this.look = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.span = new Float32Array(max).fill(1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('look', new THREE.BufferAttribute(this.look, 3));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { high: { value: 800 } },
      vertexShader: `
        attribute vec3 look;
        varying vec2 vLook;
        uniform float high;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float d = max(0.1, -mv.z);
          vLook = vec2(look.y * smoothstep(1.0, 9.0, d), look.z);
          gl_PointSize = min(look.x * projectionMatrix[1][1] * high * 0.5 / d, high * 0.9);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec2 vLook;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float a = atan(p.y, p.x);
          float edge = 0.8 + 0.2 * sin(a * 3.0 + vLook.y * 40.0) * sin(a * 5.0 - vLook.y * 23.0);
          float puff = smoothstep(edge, 0.05, length(p));
          if (puff <= 0.0) discard;
          vec3 col = mix(vec3(0.74, 0.82, 0.93), vec3(1.0), clamp(0.62 - p.y * 0.5, 0.0, 1.0));
          gl_FragColor = vec4(col, puff * vLook.x);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    const size = new THREE.Vector2();
    this.points.onBeforeRender = (r) => (mat.uniforms.high.value = r.getDrawingBufferSize(size).y);
  }

  /** Un flocon de `size` mètres en (x, y, z), poussé vers (vx, vy) (repère du jeu). */
  puff(x: number, y: number, z: number, vx: number, vy: number, rise: number, size: number, span = 4): void {
    const i = this.next;
    this.next = (i + 1) % this.max;
    this.pos.set([x, z, -y], i * 3);
    this.vel.set([vx, rise, -vy], i * 3);
    this.life[i] = this.span[i] = span * (0.75 + Math.random() * 0.5);
    this.look.set([size, 0, Math.random()], i * 3);
    this.live = Math.max(this.live, span * 1.3);
  }

  update(dt: number): void {
    this.points.visible = this.live > 0;
    if (!this.points.visible) return;
    this.live -= dt;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const t = 1 - Math.max(0, this.life[i]) / this.span[i];
      const slow = Math.exp(-dt * 0.8);
      for (let a = 0; a < 3; a++) {
        this.vel[i * 3 + a] *= slow;
        this.pos[i * 3 + a] += this.vel[i * 3 + a] * dt;
      }
      this.look[i * 3] += dt * (2.6 - t * 1.6);
      this.look[i * 3 + 1] = this.life[i] > 0 ? 0.62 * Math.min(1, t * 9) * (1 - t) ** 1.3 : 0;
    }
    this.points.geometry.getAttribute('position').needsUpdate = true;
    this.points.geometry.getAttribute('look').needsUpdate = true;
  }

  clear(): void {
    this.life.fill(0);
    this.pos.fill(-1e5);
    this.points.geometry.getAttribute('position').needsUpdate = true;
  }
}

/** Les blocs d'une coulée, et la cassure en haut. */
export class SlideMesh {
  readonly root = new THREE.Group();
  private blocks: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3();
  private done = false;

  constructor(
    private slide: Slide,
    private ground: (x: number, y: number) => number,
  ) {
    const g = new THREE.IcosahedronGeometry(1, 1);
    const at = g.getAttribute('position');
    // Des mottes irrégulières : chaque sommet est un peu déplacé, pareil pour ses copies.
    for (let i = 0; i < at.count; i++) {
      const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
      const k = 0.82 + 0.3 * Math.abs(Math.sin(x * 12.9 + y * 78.2 + z * 37.7));
      at.setXYZ(i, x * k, y * k * 0.72, z * k);
    }
    g.computeVertexNormals();
    this.blocks = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: '#f2f6fb', roughness: 0.95, flatShading: true }), slide.lumps.length);
    this.blocks.castShadow = this.blocks.receiveShadow = true;
    this.blocks.frustumCulled = false;
    // La cassure : de loin, une ligne d'ombre en arc en travers de la pente, là où la plaque s'est détachée.
    const top = slide.at(0);
    const row = (back: number) =>
      Array.from({ length: 81 }, (_, i) => {
        const u = i / 40 - 1;
        // Elle s'affine vers les deux bouts, et reste dentelée.
        const thin = back * (1 - u ** 4);
        const along = -6 - thin + u * u * 9 + Math.sin(i * 1.7) * 0.16 + Math.sin(i * 0.61 + 1) * 0.5;
        const x = top.x + Math.cos(top.dir) * u * slide.half * 0.95 + Math.sin(top.dir) * along;
        const y = top.y - Math.sin(top.dir) * u * slide.half * 0.95 + Math.cos(top.dir) * along;
        return new THREE.Vector3(x, ground(x, y) + 0.06, -y);
      });
    const crown = new THREE.Mesh(sheet(row(0), row(0.85)), new THREE.MeshBasicMaterial({ color: '#8fa6c8', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.root.add(this.blocks, crown);
  }

  update(): void {
    if (this.done) return;
    this.slide.lumps.forEach((l, i) => {
      const at = this.slide.lump(l);
      const roll = at.moving ? at.s * 0.7 : l.end * 0.7;
      this.q.setFromEuler(this.e.set(roll, l.turn, roll * 0.3));
      const hop = at.moving ? Math.abs(Math.sin(at.s * 0.5 + l.turn)) * 0.5 : 0;
      this.v.set(at.x, this.ground(at.x, at.y) + l.size * 0.35 + hop, -at.y);
      this.blocks.setMatrixAt(i, this.m.compose(this.v, this.q, this.s.setScalar(l.size)));
    });
    this.blocks.instanceMatrix.needsUpdate = true;
    this.done = this.slide.still;
  }
}
