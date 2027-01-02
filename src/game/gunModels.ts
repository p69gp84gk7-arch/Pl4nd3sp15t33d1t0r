/**
 * Les canons à neige en 3D : des perches (type Rubis : un tube qui se penche, une tête à trois
 * étages de buses) et des ventilateurs (type TR8 : un fût court qui tourne et se relève, sur son mât,
 * ou sur un châssis quand le nivoculteur l'a déplacé). À côté de chacun, son regard : la chambre de la
 * vanne, avec l'eau et l'air qui en partent ; il suit le canon qu'on déplace. Aucun logo n'est reproduit.
 *
 * Chaque morceau est dessiné une fois et posé partout où il faut (maillages instanciés) ; un voyant
 * dit où en est chaque canon.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { isFan, pitOf, tiltOf } from './guns';
import { painted } from './liftModels';
import { bar, both, box, hose, side, wheel, type Geo } from './parts';
import type { Cannon, World } from './world';

const YELLOW = '#f5bd14';
const STEEL = '#aeb5bc';
const GALVA = '#8f979f';
const GREY = '#5c636b';
const DARK = '#2a2e33';
const BLACK = '#17191c';
const WHITE = '#eef1f4';

/** Hauteur où la perche s'articule ; axe du ventilateur sur son mât, puis sur son châssis (m). */
const PIVOT = 1.75;
const AXIS = { post: 4, sled: 1.95 };
/** Bout du fût : là d'où part la neige (m devant l'axe). */
const MUZZLE = 0.95;

const p = painted;
const join = (parts: Geo[]): Geo =>
  mergeGeometries(
    parts.map((g) => {
      const out = g.index ? g.toNonIndexed() : g;
      out.deleteAttribute('uv');
      return out;
    }),
  )!;
const post = (r: number, h: number, y: number, segs = 14, r2 = r) => new THREE.CylinderGeometry(r2, r, h, segs).translate(0, y, 0);

// ---------- La perche ----------

/** Sa base fixe : socle, abri de la vanne, matelas de protection, et le vérin qui la couche. */
const lanceBase = (): Geo =>
  join([
    p(post(0.5, 0.35, 0.1, 12), '#a7a29a'),
    p(post(0.36, 1.35, 0.95, 18), YELLOW),
    p(post(0.365, 0.05, 1.45, 18), '#c99a0c'),
    p(post(0.365, 0.05, 0.45, 18), '#c99a0c'),
    p(post(0.11, 0.5, 1.55, 10), GREY),
    // L'eau et l'air montent le long du pied.
    p(hose([[0.34, 0.12, 0.1], [0.42, 0.4, 0.12], [0.3, 1.1, 0.34], [0.1, 1.6, 0.16]], 0.03), BLACK),
    p(hose([[0.34, 0.12, -0.1], [0.45, 0.4, -0.2], [0.32, 1.1, -0.34], [0.1, 1.62, -0.14]], 0.022), '#2f6fb5'),
    // Le vérin.
    p(bar([0, 1.05, -0.4], [0, 1.95, -0.16], 0.035), DARK),
  ]);

/** Le regard : une chambre en béton enterrée, son couvercle entrouvert sur les vannes, et son coffret. */
const pitBox = (): Geo =>
  join([
    ...both((s) => [p(box(0.1, 1.5, 1, s * 0.45, -0.4, 0), '#a7a29a'), p(box(0.8, 1.5, 0.1, 0, -0.4, s * 0.45), '#a7a29a')]),
    ...both((s) => [p(box(0.14, 0.05, 1.06, s * 0.45, 0.37, 0), '#c4c0b8'), p(box(0.8, 0.05, 0.14, 0, 0.37, s * 0.46), '#c4c0b8')]),
    p(box(0.82, 0.04, 0.82, 0, -0.05, 0), DARK),
    // Dedans : la vanne d'eau, son volant rouge, et celle de l'air.
    p(bar([-0.34, 0.1, 0.12], [0.34, 0.1, 0.12], 0.06), '#2f6fb5'),
    p(post(0.03, 0.24, 0.24, 8).translate(-0.02, 0, 0.12), STEEL),
    p(new THREE.TorusGeometry(0.11, 0.018, 7, 18).rotateX(Math.PI / 2).translate(-0.02, 0.36, 0.12), '#d62828'),
    p(bar([-0.34, 0.08, -0.16], [0.34, 0.08, -0.16], 0.035), BLACK),
    // Le couvercle relevé, avec sa bande jaune et sa poignée.
    p(box(0.04, 0.92, 0.96, 0.62, 0.72, 0).rotateZ(0), GALVA),
    p(box(0.045, 0.12, 0.96, 0.62, 1.1, 0), YELLOW),
    p(bar([0.655, 0.86, -0.12], [0.655, 0.86, 0.12], 0.014), DARK),
    // Le coffret électrique, sur son pied.
    p(box(0.05, 1.1, 0.05, 0.2, 0.55, -0.62), GREY),
    p(box(0.34, 0.42, 0.18, 0.2, 1, -0.62), '#d5d9dd'),
    p(box(0.28, 0.34, 0.012, 0.2, 1, -0.525), GREY),
  ]);
/** Les tuyaux, du regard au pied du canon, couchés sur la neige (longs d'un mètre, étirés). */
const pitHoses = (): Geo =>
  join([
    p(hose([[1.02, 0.14, 0.12], [0.86, 0.3, 0.16], [0.6, 0.12, 0.3], [0.3, 0.12, 0.05], [0, 0.22, 0.1]], 0.04), BLACK),
    p(hose([[1.02, 0.12, -0.16], [0.84, 0.28, -0.1], [0.55, 0.12, -0.28], [0.25, 0.11, -0.2], [0, 0.2, -0.1]], 0.028), '#2f6fb5'),
  ]);

/** Déplacée, elle tient sur un châssis à trois patins. */
const lanceSled = (): Geo =>
  join([
    p(box(0.16, 0.12, 2.1, 0, 0.32, 0.1), GALVA),
    p(box(1.9, 0.12, 0.16, 0, 0.32, -0.75), GALVA),
    ...both((s) => [p(box(0.26, 0.05, 0.9, s * 0.9, 0.06, -0.75), YELLOW), p(bar([s * 0.9, 0.08, -0.75], [s * 0.9, 0.4, -0.75], 0.05), GREY), p(bar([s * 0.85, 0.36, -0.7], [0, 1.4, 0], 0.035), GALVA)]),
    p(box(0.3, 0.05, 0.8, 0, 0.06, 1.0), YELLOW),
    p(bar([0, 0.08, 1.0], [0, 0.4, 1.0], 0.05), GREY),
    p(post(0.12, 1.45, 1.0, 12), GREY),
    p(box(0.34, 0.5, 0.26, 0.42, 0.66, -0.75), '#d5d9dd'),
  ]);

/** Le tube, long d'un mètre (étiré à sa vraie longueur). */
const lancePole = (): Geo => join([p(post(0.075, 1, 0.5, 9, 0.055), GREY), p(new THREE.CylinderGeometry(0.018, 0.018, 0.96, 5).translate(0.075, 0.48, 0.02), BLACK), p(new THREE.CylinderGeometry(0.014, 0.014, 0.96, 5).translate(-0.07, 0.48, 0.03), '#2f6fb5')]);

/** La tête : trois étages de métal brossé, leurs buses jaunes et les nucléateurs. */
const lanceHead = (): Geo => {
  const parts: Geo[] = [p(post(0.09, 0.2, 0.05, 6, 0.13), GREY)];
  for (let k = 0; k < 3; k++) {
    const y = 0.24 + k * 0.2;
    parts.push(p(post(0.15 - k * 0.012, 0.13, y, 6), k % 2 ? '#c3c9cf' : STEEL), p(post(0.1, 0.07, y + 0.1, 6), DARK));
    for (const a of [-1.05, 0, 1.05])
      parts.push(p(new THREE.CylinderGeometry(0.03, 0.036, 0.05, 8).rotateX(-Math.PI / 2).translate(0, y, -0.14 + k * 0.01).rotateY(a + (k % 2 ? 0.5 : 0)), a ? YELLOW : '#d8dde2'));
  }
  parts.push(p(new THREE.ConeGeometry(0.13, 0.1, 6).translate(0, 0.78, 0), GREY));
  return join(parts);
};

// ---------- Le ventilateur ----------

/** Le mât carré, son matelas de protection, sa console et son armoire. */
const fanPost = (): Geo =>
  join([
    p(new THREE.BoxGeometry(1.1, 0.35, 1.1).translate(0, 0.1, 0), '#a7a29a'),
    p(new THREE.BoxGeometry(0.62, 1.9, 0.62).translate(0, 1.2, 0), YELLOW),
    p(new THREE.BoxGeometry(0.63, 0.05, 0.63).translate(0, 1.6, 0), '#c99a0c'),
    p(new THREE.BoxGeometry(0.24, 3.0, 0.24).translate(0, 1.75, 0), GALVA),
    p(new THREE.BoxGeometry(0.9, 0.1, 0.9).translate(0, 3.2, 0), GREY),
    ...both((s) => [p(bar([s * 0.4, 3.15, 0], [s * 0.12, 2.6, 0], 0.04), GREY)]),
    p(new THREE.BoxGeometry(0.4, 0.62, 0.24).translate(0.36, 2.45, 0.1), '#d5d9dd'),
    p(hose([[0.1, 3.2, -0.2], [0.35, 2.6, -0.36], [0.4, 1.2, -0.42], [0.55, 0.1, -0.7]], 0.045), BLACK),
  ]);

/** Le châssis d'acier : deux longerons, un essieu, un timon, deux vérins à manivelle. */
const fanSled = (): Geo =>
  join([
    ...both((s) => [
      p(box(0.12, 0.14, 2.3, s * 0.62, 0.5, -0.05), GALVA),
      p(wheel(0.34, 0.2, s * 0.92, 0.34, -0.35, 18), BLACK),
      p(wheel(0.18, 0.21, s * 0.92, 0.34, -0.35, 12), '#c9ced4'),
      p(bar([s * 0.62, 0.5, 1.05], [0, 0.42, 2.35], 0.05), GALVA),
      p(bar([s * 0.85, 0.02, -1.2], [s * 0.85, 0.95, -1.2], 0.045), STEEL),
      p(box(0.34, 0.04, 0.34, s * 0.85, 0.03, -1.2), GREY),
      p(bar([s * 0.85, 0.92, -1.2], [s * 1.02, 0.92, -1.2], 0.018), DARK),
    ]),
    p(box(1.5, 0.12, 0.14, 0, 0.5, -1.15), GALVA),
    p(box(1.5, 0.12, 0.14, 0, 0.5, 0.95), GALVA),
    p(box(1.3, 0.08, 1.2, 0, 0.6, -0.1), GREY),
  ]);

/** Le corps noir sous le fût, qui pivote avec lui (dessiné sous un axe à `y` = 0). */
const fanBody = (): Geo =>
  join([
    p(side([[-0.62, -1.02], [0.52, -1.02], [0.66, -0.72], [0.4, -0.52], [-0.5, -0.52], [-0.74, -0.7]], -0.42, 0.42, { round: 0.04 }), BLACK),
    p(new THREE.CylinderGeometry(0.34, 0.38, 0.1, 18).translate(0, -1.06, 0), GREY),
    p(box(0.5, 0.34, 0.02, 0, -0.77, -0.7), GREY),
    ...both((s) => [p(side([[-0.2, -0.6], [0.24, -0.6], [0.14, 0.1], [-0.1, 0.1]], s < 0 ? -0.68 : 0.62, s < 0 ? -0.62 : 0.68), DARK), p(wheel(0.09, 0.06, s * 0.7, 0, 0, 12), STEEL)]),
    // Vannes et tuyau, à droite.
    p(hose([[0.42, -0.8, 0.2], [0.62, -0.7, 0.5], [0.6, -0.3, 0.72], [0.45, 0, 0.7]], 0.035), BLACK),
    // Le vérin qui relève le fût.
    p(bar([0, -0.55, -0.3], [0, -0.28, -0.52], 0.04), STEEL),
  ]);

/** Le fût, axe vers l'avant : coque blanche, flancs jaunes, couronne de buses, grille arrière. */
const fanBarrel = (): Geo => {
  const R = 0.56;
  const lie = (g: Geo) => g.rotateX(-Math.PI / 2);
  // Après `lie`, +Y devient −Z : l'avant.
  const ring = (r: number, t: number, y: number, hex: string, segs = 24) => p(lie(new THREE.TorusGeometry(r, t, 7, segs).rotateX(Math.PI / 2).translate(0, y, 0)), hex);
  const shell = new THREE.LatheGeometry([[0.5, -0.78], [0.57, -0.74], [0.6, -0.4], [R + 0.02, 0.1], [R - 0.02, 0.6], [R, 0.9], [R - 0.05, 0.92], [R - 0.06, 0.55]].map(([r, y]) => new THREE.Vector2(r, y)), 26);
  const parts: Geo[] = [
    p(lie(shell), WHITE),
    ring(0.53, 0.035, -0.76, DARK),
    ring(R - 0.01, 0.045, 0.9, DARK),
    ring(R - 0.075, 0.022, 0.86, '#d8dde2'),
    // Le moteur et son cône, au milieu ; les pales.
    p(lie(new THREE.CylinderGeometry(0.17, 0.2, 0.9, 16).translate(0, 0.05, 0)), DARK),
    p(lie(new THREE.ConeGeometry(0.17, 0.26, 16).translate(0, 0.62, 0)), GREY),
    p(lie(new THREE.CircleGeometry(0.5, 24).rotateX(Math.PI / 2).translate(0, -0.45, 0)), BLACK),
    p(lie(new THREE.CircleGeometry(0.5, 24).rotateX(-Math.PI / 2).translate(0, -0.1, 0)), BLACK),
    ...Array.from({ length: 9 }, (_, i) => p(lie(new THREE.BoxGeometry(0.34, 0.015, 0.12).rotateX(0.6).translate(0.33, -0.05, 0).rotateY((i * Math.PI * 2) / 9)), GREY)),
    // La grille d'aspiration.
    ...[0.18, 0.3, 0.42].map((r) => ring(r, 0.009, -0.8, STEEL, 20)),
    ...[0, 1, 2].map((i) => p(lie(new THREE.BoxGeometry(1.02, 0.012, 0.02).translate(0, -0.8, 0).rotateY((i * Math.PI) / 3)), STEEL)),
    // Les panneaux jaunes des flancs.
    ...both((s) => [p(lie(new THREE.CylinderGeometry(0.612, 0.612, 0.62, 10, 1, true, -0.5, 1.0).rotateY((s * Math.PI) / 2).translate(0, -0.22, 0)), YELLOW)]),
  ];
  // La couronne : les buses jaunes, tout autour, et les nucléateurs.
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    parts.push(p(lie(new THREE.CylinderGeometry(0.02, 0.026, 0.07, 6).translate(0, 0.93, 0).translate((R - 0.03) * Math.sin(a), 0, (R - 0.03) * Math.cos(a))), i % 4 ? YELLOW : '#d8dde2'));
  }
  return join(parts);
};

/** « TR8 », en lettres sombres sur les deux flancs. */
function letters(): { geo: Geo; map: THREE.Texture } {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const c = canvas.getContext('2d');
  if (c) {
    c.fillStyle = '#1d2024';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = 'italic 900 54px system-ui, sans-serif';
    c.fillText('TR8', 64, 35);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const one = (s: number) => new THREE.PlaneGeometry(0.46, 0.23).rotateY((s * Math.PI) / 2).translate(s * 0.622, 0.02, 0.24);
  return { geo: mergeGeometries([one(-1), one(1)])!, map };
}

/** La glace qui prend sur une tête en panne : des boules et des stalactites. */
const iceGeometry = (r: number): Geo =>
  join(
    Array.from({ length: 11 }, (_, i) => {
      const a = i * 2.4;
      const g = i % 3 ? new THREE.IcosahedronGeometry(r * (0.34 + (i % 4) * 0.08), 0) : new THREE.ConeGeometry(r * 0.16, r * 1.2, 5).rotateX(Math.PI).translate(0, -r * 0.5, 0);
      return p(g.translate(Math.sin(a) * r * 0.8, Math.cos(a) * r * 0.8, 0), i % 2 ? '#d9efff' : '#bfe3fb');
    }),
  );

// ---------- Tout le domaine ----------

/** Couleur du voyant : arrêté, démarre ou attend, en marche, en panne, sans courant. */
export const LAMPS = { off: '#5b6470', wait: '#ffab1a', run: '#36d86b', fault: '#ff2d1f', dark: '#14161a' } as const;
export type Lamp = keyof typeof LAMPS;

type Part = 'pit' | 'pitHose' | 'lanceBase' | 'lanceSled' | 'lancePole' | 'lanceHead' | 'fanPost' | 'fanSled' | 'fanBody' | 'fanBarrel' | 'letters' | 'lamp' | 'ice' | 'fanIce';

/** Où et comment un canon est posé. `pose` : tiré par la motoneige (matrice de son socle). */
export interface GunPose {
  x: number;
  y: number;
  z: number;
  dir: number;
  tilt: number;
  pose?: THREE.Matrix4;
  /** Les patins ou les roues au lieu du socle. */
  mobile: boolean;
}

/** La chute d'un canon (s), et la part du temps avant qu'il touche la neige. */
const FALL = { span: 1.05, hit: 0.78 };
/** Un canon qui bascule part doucement, accélère, et rebondit à peine : 0 debout, 1 couché. */
export const topple = (t: number): number => (t >= 1 ? 1 : t < FALL.hit ? (t / FALL.hit) ** 2 : 1 - 0.06 * Math.sin((Math.PI * (t - FALL.hit)) / (1 - FALL.hit)));

export class GunModels {
  readonly group = new THREE.Group();
  private parts = {} as Record<Part, THREE.InstancedMesh>;
  /** Rang de chaque canon dans les maillages de son type. */
  private rank: number[] = [];
  private poses: GunPose[] = [];
  private none = new THREE.Matrix4().makeScale(0, 0, 0);
  /** Les canons renversés : à quel point chacun est couché (0 à 1), et le temps de ceux qui tombent. */
  private lying = new Map<number, number>();
  private falling = new Map<number, number>();

  constructor(private w: World, dirs: number[], private ground: (x: number, y: number) => number) {
    const list = w.cannons;
    let [lances, fans] = [0, 0];
    for (const c of list) this.rank.push(isFan(c) ? fans++ : lances++);
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.18, side: THREE.DoubleSide });
    const ice = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.86 });
    const text = letters();
    const make = (part: Part, geo: Geo, mat: THREE.Material, count: number) => {
      const m = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
      m.count = count;
      m.castShadow = part !== 'letters' && part !== 'lamp';
      m.frustumCulled = false;
      for (let i = 0; i < m.count; i++) m.setMatrixAt(i, this.none);
      this.parts[part] = m;
      this.group.add(m);
    };
    make('pit', pitBox(), paint, list.length);
    make('pitHose', pitHoses(), paint, list.length);
    make('lanceBase', lanceBase(), paint, lances);
    make('lanceSled', lanceSled(), paint, lances);
    make('lancePole', lancePole(), paint, lances);
    make('lanceHead', lanceHead(), paint, lances);
    make('fanPost', fanPost(), paint, fans);
    make('fanSled', fanSled(), paint, fans);
    make('fanBody', fanBody(), paint, fans);
    make('fanBarrel', fanBarrel(), paint, fans);
    make('letters', text.geo, new THREE.MeshStandardMaterial({ map: text.map, transparent: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 }), fans);
    make('ice', iceGeometry(0.2), ice, lances);
    make('fanIce', iceGeometry(0.5), ice, fans);
    make('lamp', new THREE.SphereGeometry(0.085, 10, 8), new THREE.MeshBasicMaterial({ toneMapped: false }), list.length);
    const dark = new THREE.Color(LAMPS.off);
    list.forEach((c, n) => {
      this.parts.lamp.setColorAt(n, dark);
      this.set(n, { x: c.x, y: c.y, z: ground(c.x, c.y) - 0.1, dir: dirs[n], tilt: tiltOf(c), mobile: !!c.moved });
    });
  }

  private length(c: Cannon): number {
    return Math.max(2, Math.min(12, c.height) - PIVOT);
  }

  private root(q: GunPose, m: THREE.Matrix4): THREE.Matrix4 {
    if (q.pose) return m.copy(q.pose).multiply(new THREE.Matrix4().makeRotationY(-q.dir));
    return m.makeRotationY(-q.dir).setPosition(q.x, q.z, -q.y);
  }

  /** Le canon `n` bascule du côté `down` de sa fiche. */
  fall(n: number): void {
    this.lying.set(n, 0);
    this.falling.set(n, 0);
  }

  /** On le relève : `up` va de 0 (couché) à 1 (debout). Lâché en route, il retombe (`fall`). */
  raise(n: number, up: number): void {
    this.falling.delete(n);
    this.lying.set(n, 1 - up);
    this.set(n, this.poses[n]);
  }

  /** Fait avancer les chutes ; renvoie les canons qui viennent de toucher la neige. */
  update(dt: number): number[] {
    const hit: number[] = [];
    for (const [n, t] of this.falling) {
      const now = t + dt / FALL.span;
      if (t < FALL.hit && now >= FALL.hit) hit.push(n);
      this.lying.set(n, topple(now));
      if (now >= 1) this.falling.delete(n);
      else this.falling.set(n, now);
      this.set(n, this.poses[n]);
    }
    return hit;
  }

  /**
   * Ce qui fait basculer le canon vers `down`, à poser avant son socle : il tourne autour du bord de
   * son pied, et se couche sur la neige, même en pente. `reach` : hauteur de ce qui touche (m).
   */
  private tip(q: GunPose, down: number, share: number, reach: number, thick: number, edge: number): THREE.Matrix4 {
    const [sx, sz] = [Math.sin(down), -Math.cos(down)];
    const rise = (this.ground(q.x + sx * reach, q.y - sz * reach) - this.ground(q.x, q.y)) / reach;
    const turn = share * (Math.PI / 2 - Math.atan(rise) - Math.asin(Math.min(0.9, thick / reach)));
    return new THREE.Matrix4()
      .makeTranslation(q.x + sx * edge, q.z, -q.y + sz * edge)
      .multiply(new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(sz, 0, -sx), turn))
      .multiply(new THREE.Matrix4().makeTranslation(-sx * edge, 0, -sz * edge));
  }

  /** Pose (ou tourne) le canon `n`. */
  set(n: number, q: GunPose): void {
    this.poses[n] = q;
    const c = this.w.cannons[n];
    const k = this.rank[n];
    const { parts } = this;
    const put = (part: Part, i: number, m: THREE.Matrix4) => {
      parts[part].setMatrixAt(i, m);
      parts[part].instanceMatrix.needsUpdate = true;
    };
    // Le regard, de niveau avec le canon ; tiré par la motoneige, il n'en a plus : on le retrouve où il est posé.
    const pit = q.pose ? undefined : pitOf(this.w, { ...c, x: q.x, y: q.y, moved: q.mobile });
    const beside = pit && new THREE.Matrix4().makeRotationY(Math.PI / 2 - pit.dir).setPosition(pit.x, this.ground(pit.x, pit.y) - 0.06, -pit.y);
    put('pit', n, beside ?? this.none);
    if (pit) {
      const z = this.ground(pit.x, pit.y) - 0.06;
      const m = new THREE.Matrix4().makeRotationY(Math.PI / 2 - pit.dir).setPosition(q.x, q.z + 0.04, -q.y);
      const near = q.mobile ? (isFan(c) ? 1 : 0.3) : 0.3;
      const span = pit.off - 0.4 - near;
      // Étirés jusqu'au regard, et penchés s'il est un peu plus haut ou plus bas.
      m.multiply(new THREE.Matrix4().makeTranslation(near, 0, 0)).multiply(new THREE.Matrix4().makeRotationZ(Math.atan2(z - q.z, pit.off))).multiply(new THREE.Matrix4().makeScale(span, 1, 1));
      put('pitHose', n, m);
    } else put('pitHose', n, this.none);
    const { down } = c;
    const lie = down === undefined || q.pose ? 0 : (this.lying.get(n) ?? 1);
    if (!lie && down === undefined) this.lying.delete(n);
    // Renversé : tout le ventilateur bascule ; la perche penche à peine, mais son tube casse.
    const fan = isFan(c);
    const tip = !lie ? undefined : fan ? (q.mobile ? this.tip(q, down!, lie, 2.6, 0.5, 0.85) : this.tip(q, down!, lie, AXIS.post, 0.62, 0)) : this.tip(q, down!, lie * 0.17, 3, 0, 0.3);
    const root = tip ? tip.clone().multiply(new THREE.Matrix4().makeRotationY(-q.dir)) : this.root(q, new THREE.Matrix4());
    // Le socle ne tourne pas avec le canon.
    const foot = tip ?? q.pose ?? new THREE.Matrix4().makeTranslation(q.x, q.z, -q.y);
    if (fan) {
      const axis = q.mobile ? AXIS.sled : AXIS.post;
      const base = q.mobile && !q.pose ? root : foot;
      put('fanPost', k, q.mobile ? this.none : foot);
      put('fanSled', k, q.mobile ? base : this.none);
      const body = root.clone().multiply(new THREE.Matrix4().makeTranslation(0, axis, 0));
      put('fanBody', k, body);
      const barrel = body.clone().multiply(new THREE.Matrix4().makeRotationX(q.tilt));
      put('fanBarrel', k, barrel);
      put('letters', k, barrel);
      put('lamp', n, body.multiply(new THREE.Matrix4().makeTranslation(0, 0.72, 0.3)));
      return;
    }
    const pole = root.clone().multiply(new THREE.Matrix4().makeTranslation(0, PIVOT, 0)).multiply(new THREE.Matrix4().makeRotationX(-q.tilt));
    const len = this.length(c);
    put('lanceBase', k, q.mobile ? this.none : foot);
    put('lanceSled', k, q.mobile ? foot : this.none);
    const head = new THREE.Matrix4().makeTranslation(0, len, 0);
    if (lie) {
      // Le tube se couche, du pivot jusqu'à la neige ; la tête pend au bout, pliée.
      const at = new THREE.Vector3().setFromMatrixPosition(pole);
      const [ex, ey] = [q.x + Math.sin(down!) * len * 0.97, q.y + Math.cos(down!) * len * 0.97];
      const to = new THREE.Vector3(ex, this.ground(ex, ey) + 0.1, -ey).sub(at).normalize();
      const from = new THREE.Quaternion().setFromRotationMatrix(pole);
      const flat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0).applyQuaternion(from), to).multiply(from);
      pole.compose(at, from.slerp(flat, lie), new THREE.Vector3(1, 1, 1));
      head.multiply(new THREE.Matrix4().makeRotationX(lie * 0.55)).multiply(new THREE.Matrix4().makeRotationZ(lie * 0.3));
    }
    put('lanceHead', k, pole.clone().multiply(head));
    put('lancePole', k, pole.multiply(new THREE.Matrix4().makeScale(1, len, 1)));
    // Le voyant est sur le coffret du regard.
    put('lamp', n, beside ? beside.clone().multiply(new THREE.Matrix4().makeTranslation(0.2, 1.28, -0.62)) : foot.clone().multiply(new THREE.Matrix4().makeTranslation(0.42, 1, 0.75)));
  }

  /** D'où part la neige du canon `n`, et dans quelle direction (repère three.js). */
  muzzle(n: number, at: THREE.Vector3, to: THREE.Vector3): void {
    const q = this.poses[n];
    const c = this.w.cannons[n];
    const m = this.root(q, new THREE.Matrix4());
    if (isFan(c)) {
      m.multiply(new THREE.Matrix4().makeTranslation(0, q.mobile ? AXIS.sled : AXIS.post, 0)).multiply(new THREE.Matrix4().makeRotationX(q.tilt));
      at.set(0, 0, -MUZZLE).applyMatrix4(m);
      to.set(0, 0, -1).transformDirection(m);
      return;
    }
    m.multiply(new THREE.Matrix4().makeTranslation(0, PIVOT, 0)).multiply(new THREE.Matrix4().makeRotationX(-q.tilt));
    at.set(0, this.length(c) + 0.45, -0.12).applyMatrix4(m);
    to.set(0, 0.35, -1).transformDirection(m);
  }

  /** Le voyant du canon `n` ; `lit` : allumé (il clignote en panne). */
  lamp(n: number, lamp: Lamp, lit = true): void {
    this.parts.lamp.setColorAt(n, new THREE.Color(lit ? LAMPS[lamp] : '#3a1512'));
    this.parts.lamp.instanceColor!.needsUpdate = true;
  }

  /** La glace sur la tête du canon `n`. */
  ice(n: number, on: boolean): void {
    const c = this.w.cannons[n];
    const part = isFan(c) ? 'fanIce' : 'ice';
    const m = new THREE.Matrix4();
    if (on) {
      const [at, to] = [new THREE.Vector3(), new THREE.Vector3()];
      this.muzzle(n, at, to);
      m.lookAt(at, at.clone().add(to), new THREE.Vector3(0, 1, 0)).setPosition(at);
    } else m.copy(this.none);
    this.parts[part].setMatrixAt(this.rank[n], m);
    this.parts[part].instanceMatrix.needsUpdate = true;
  }

  poseOf(n: number): GunPose {
    return this.poses[n];
  }
}
