/**
 * Le canon avalancheur en 3D : un socle scellé, une tourelle qui tourne, un long tube avec sa réserve
 * d'air et ses deux bouteilles, et la flèche qu'il lance. Aucune marque n'est reproduite.
 */
import * as THREE from 'three';
import { BLASTER, type Aim, type Blaster } from './blaster';
import { painted as p } from './liftModels';
import { bar, both, box, curved, type Geo, hose, merged, side } from './parts';

const STEEL = '#b4bbc2';
const DARK = '#2a2e34';
const ORANGE = '#e8641b';
const TUBE = '#4c555e';
const CONCRETE = '#a9a7a2';
const BOTTLE = '#7f8a94';

const disc = (r: number, h: number, y: number, hex: string, segs = 22): Geo => p(new THREE.CylinderGeometry(r, r, h, segs).translate(0, y, 0), hex);
/** Un cylindre couché, de l'arrière vers l'avant. */
const pipe = (r: number, a: number, b: number, y: number, hex: string, x = 0, r2 = r): Geo => p(bar([x, y, a], [x, y, b], r, r2, 16), hex);

const base = (): Geo[] => [
  // Le massif descend dans la pente : il ne flotte jamais.
  disc(0.72, 1.5, -0.62, CONCRETE, 26),
  disc(0.3, 0.05, 0.155, STEEL),
  disc(0.17, 0.95, 0.6, STEEL),
  disc(0.27, 0.05, 1.08, DARK),
  ...[0, 1, 2, 3, 4, 5].map((k) => p(box(0.02, 0.5, 0.17, 0, 0.4, 0.2).rotateY((k * Math.PI) / 3), STEEL)),
  ...[0, 1, 2, 3, 4, 5].map((k) => p(new THREE.CylinderGeometry(0.02, 0.02, 0.06, 8).translate(Math.sin(k + 0.5) * 0.25, 0.2, Math.cos(k + 0.5) * 0.25), DARK)),
];

const turret = (): Geo[] => {
  const y = BLASTER.pivot;
  return [
    disc(0.3, 0.035, 1.125, ORANGE, 30),
    disc(0.2, 0.09, 1.17, DARK),
    // Les deux flasques qui portent le tube.
    ...both((s) => [
      p(side(curved([[-0.2, 1.2], [0.2, 1.2], [0.15, y + 0.09], [0, y + 0.14], [-0.15, y + 0.09]], 24, 0.2), s * 0.2, s * 0.17), ORANGE),
      p(new THREE.CylinderGeometry(0.055, 0.055, 0.05, 14).rotateZ(Math.PI / 2).translate(s * 0.22, y, 0), DARK),
    ]),
    // Les bouteilles et leur berceau, d'un côté ; le tableau et son manomètre, de l'autre.
    ...[0, 1].flatMap((k) => {
      const f = -0.34 - k * 0.25;
      return [
        p(new THREE.CapsuleGeometry(0.105, 0.78, 6, 16).translate(-0.42, 1.28, -f), BOTTLE),
        p(new THREE.SphereGeometry(0.108, 16, 8, 0, 6.3, 0, 1.3).scale(1, 0.9, 1).translate(-0.42, 1.68, -f), '#20242a'),
        p(new THREE.CylinderGeometry(0.03, 0.03, 0.1, 10).translate(-0.42, 1.83, -f), '#c9a13c'),
      ];
    }),
    p(box(0.3, 0.05, 0.62, -0.38, 0.79, -0.47), DARK),
    p(box(0.03, 0.05, 0.62, -0.54, 1.3, -0.47), DARK),
    p(bar([-0.2, 1.12, 0], [-0.36, 0.8, -0.3], 0.03), DARK),
    p(hose([[-0.42, 1.88, -0.34], [-0.36, 2, -0.3], [-0.22, 1.9, -0.36], [-0.12, 1.55, -0.5]], 0.016), DARK),
    p(bar([0.2, 1.13, -0.05], [0.44, 1.2, -0.4], 0.022), DARK),
    p(box(0.3, 0.24, 0.1, 0.45, 1.34, -0.42), '#e9ebee'),
    p(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 18).rotateX(Math.PI / 2).translate(0.4, 1.38, 0.48), DARK),
    p(new THREE.CylinderGeometry(0.05, 0.05, 0.034, 18).rotateX(Math.PI / 2).translate(0.4, 1.38, 0.482), '#ffffff'),
    p(new THREE.CylinderGeometry(0.018, 0.018, 0.05, 10).rotateX(Math.PI / 2).translate(0.52, 1.38, 0.49), '#d62828'),
  ];
};

/** Le tube, autour de son pivot. */
const tube = (): Geo[] => [
  pipe(0.075, -0.75, BLASTER.tube, 0, TUBE),
  pipe(0.092, BLASTER.tube - 0.14, BLASTER.tube + 0.01, 0, ORANGE),
  pipe(0.09, 1.05, 1.13, 0, DARK),
  pipe(0.115, -1, -0.55, 0, DARK),
  pipe(0.095, -1.06, -1, 0, '#d62828'),
  // La réserve d'air, sous le tube.
  p(new THREE.CapsuleGeometry(0.11, 0.62, 6, 16).rotateX(Math.PI / 2).translate(0, -0.2, 0.28), ORANGE),
  p(box(0.06, 0.16, 0.1, 0, -0.1, -0.62), DARK),
  p(box(0.1, 0.14, 0.2, 0, -0.08, 0.05), DARK),
  // La visée, et la poignée.
  p(box(0.018, 0.07, 0.02, 0, 0.11, 2.2), DARK),
  p(box(0.06, 0.07, 0.02, 0, 0.12, -0.45), DARK),
  p(bar([0.1, 0, -0.95], [0.32, 0.02, -1.02], 0.016), DARK),
  p(bar([-0.1, 0, -0.95], [-0.32, 0.02, -1.02], 0.016), DARK),
];

const paint = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25, side: THREE.DoubleSide });

/** Au repos : le tube un peu levé. */
const REST = 0.16;

export class BlasterModel {
  readonly root = new THREE.Group();
  private turn = new THREE.Group();
  private lift = new THREE.Group();
  private tube: THREE.Mesh;
  private kicked = 0;

  constructor(readonly gun: Blaster, z: number) {
    const mat = paint();
    this.tube = merged(tube(), mat);
    this.lift.add(this.tube);
    this.lift.position.y = BLASTER.pivot;
    this.turn.add(merged(turret(), mat), this.lift);
    this.root.add(merged(base(), mat), this.turn);
    this.root.position.set(gun.x, z, -gun.y);
    this.rest();
  }

  rest(): void {
    this.point({ dir: this.gun.aim ?? 0, up: REST });
  }

  point(a: Pick<Aim, 'dir' | 'up'>): void {
    this.turn.rotation.y = -a.dir;
    this.lift.rotation.x = a.up;
  }

  /** Le recul du départ, puis le retour. */
  kick(): void {
    this.kicked = 1;
  }
  update(dt: number): void {
    if (!this.kicked) return;
    this.kicked = Math.max(0, this.kicked - dt * 1.6);
    this.tube.position.z = 0.34 * this.kicked ** 2;
  }
}

/** La flèche : un corps orange, une pointe et quatre ailettes. */
export function dartModel(): THREE.Mesh {
  const fin = (k: number) => p(side([[-0.55, 0.04], [-0.25, 0.04], [-0.42, 0.17], [-0.6, 0.17]], -0.006, 0.006).rotateZ((k * Math.PI) / 2), DARK);
  return merged([pipe(0.05, -0.5, 0.45, 0, ORANGE), p(new THREE.ConeGeometry(0.05, 0.2, 14).rotateX(-Math.PI / 2).translate(0, 0, -0.55), DARK), ...[0, 1, 2, 3].map(fin)], paint());
}
