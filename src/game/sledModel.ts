/**
 * La motoneige du nivoculteur en 3D : chenille à crampons qui tourne, skis qui suivent le guidon,
 * suspension, phare, caisse à outils et pelle à l'arrière ; et son conducteur, casqué, en veste de
 * travail à bandes réfléchissantes. Aucune marque n'est reproduite.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { painted } from './liftModels';
import { bar, both, box, curved, type FY, type Geo, glow, hose, merged, sheet, side, wheel } from './parts';
import { backpack } from './skierModel';
import type { Sled } from './sled';

const HULL = '#f4a50c';
const BLACK = '#1b1c1e';
const DARK = '#303338';
const GREY = '#5d636a';
const STEEL = '#b3b9bf';
const RUBBER = '#1a1a1a';
const JACKET = '#1f6fb2';
const HIVIS = '#e8f04a';
const PANTS = '#20262e';
const HELMET = '#f1f3f5';

const p = painted;

/** Le chemin de la chenille, vu de côté. */
const LOOP: FY[] = [[-1.42, 0.3], [-1.3, 0.1], [-1.05, 0.05], [0.12, 0.05], [0.4, 0.14], [0.62, 0.38], [0.52, 0.55], [0.3, 0.56], [-1.2, 0.5], [-1.38, 0.44]];

function hull(): Geo[] {
  return [
    // Le tunnel d'aluminium et les marchepieds.
    p(side([[-1.55, 0.6], [0.55, 0.62], [0.55, 0.72], [-1.55, 0.72]], -0.27, 0.27), GREY),
    ...both((s) => [
      p(side([[-1.5, 0.42], [0.5, 0.4], [0.62, 0.66], [-1.5, 0.68]], s < 0 ? -0.285 : 0.265, s < 0 ? -0.265 : 0.285), DARK),
      p(box(0.2, 0.03, 1.5, s * 0.38, 0.4, -0.45), GREY),
      ...[-0.9, -0.55, -0.2, 0.1].map((f) => p(box(0.18, 0.015, 0.05, s * 0.38, 0.425, f), STEEL)),
      p(side([[0.18, 0.4], [0.5, 0.42], [0.62, 0.72], [0.35, 0.7]], s < 0 ? -0.5 : 0.3, s < 0 ? -0.3 : 0.5, { round: 0.02 }), BLACK),
    ]),
    // Le bavolet arrière et le pare-chocs.
    p(box(0.5, 0.36, 0.02, 0, 0.44, -1.62, -0.25), BLACK),
    p(hose([[-0.28, 0.62, -1.45], [-0.26, 0.68, -1.72], [0.26, 0.68, -1.72], [0.28, 0.62, -1.45]], 0.02), STEEL),
    p(box(0.1, 0.08, 0.16, 0, 0.5, -1.62), DARK),
    // Le ventre du capot.
    p(side(curved([[0.2, 0.42], [0.95, 0.34], [1.32, 0.46], [1.42, 0.62], [1.1, 0.78], [0.3, 0.72]], 30), -0.36, 0.36, { round: 0.06 }), BLACK),
    // Le pare-chocs avant.
    p(hose([[-0.24, 0.5, 1.2], [-0.2, 0.6, 1.52], [0.2, 0.6, 1.52], [0.24, 0.5, 1.2]], 0.018), GREY),
    // Pot d'échappement et ouïes.
    p(bar([0.2, 0.34, 0.9], [0.2, 0.28, 1.05], 0.04), STEEL),
    ...both((s) => [0, 1, 2].map((i) => p(box(0.015, 0.05, 0.16, s * 0.4, 0.62 + i * 0.075, 0.82 - i * 0.05, 0.5), DARK))),
  ];
}

/** Le capot, en deux tons, et les flancs. */
function hood(): Geo[] {
  return [
    p(side(curved([[0.1, 0.72], [1.1, 0.6], [1.42, 0.68], [1.3, 0.86], [0.75, 1.04], [0.35, 1.06], [0.12, 0.95]], 40), -0.3, 0.3, { round: 0.1 }), HULL),
    ...both((s) => [
      p(side(curved([[0.0, 0.5], [0.95, 0.44], [1.28, 0.6], [1.05, 0.84], [0.4, 0.94], [0.05, 0.86]], 34), s < 0 ? -0.4 : 0.24, s < 0 ? -0.24 : 0.4, { round: 0.05 }), HULL),
      p(side([[0.12, 0.62], [0.72, 0.56], [0.88, 0.66], [0.2, 0.74]], s < 0 ? -0.408 : 0.39, s < 0 ? -0.39 : 0.408), BLACK),
    ]),
    p(side(curved([[0.42, 1.0], [0.72, 1.0], [0.78, 1.1], [0.6, 1.16], [0.4, 1.1]], 20), -0.16, 0.16, { round: 0.03 }), BLACK),
  ];
}

/** La selle, le porte-bagages, la caisse à outils et la pelle. */
function seat(): Geo[] {
  return [
    p(side(curved([[-1.05, 0.72], [0.1, 0.72], [0.22, 0.92], [0.02, 0.98], [-0.35, 0.9], [-0.95, 0.95], [-1.1, 0.88]], 36), -0.19, 0.19, { round: 0.06 }), BLACK),
    ...both((s) => [p(bar([s * 0.24, 0.8, -1.0], [s * 0.24, 0.8, -1.6], 0.014), STEEL)]),
    // La caisse à outils orange, ses ferrures, et la pelle posée dessus.
    p(box(0.52, 0.26, 0.38, 0, 0.92, -1.36), '#e2541b'),
    p(box(0.54, 0.05, 0.4, 0, 1.06, -1.36), '#b83f10'),
    ...both((s) => [p(box(0.05, 0.08, 0.02, s * 0.15, 1.02, -1.165), STEEL)]),
    p(bar([-0.5, 1.11, -1.38], [0.28, 1.11, -1.34], 0.016), '#c79a5b'),
    p(box(0.24, 0.02, 0.22, 0.4, 1.11, -1.33), STEEL),
    // Un rouleau de flexible.
    p(new THREE.TorusGeometry(0.13, 0.03, 7, 20).rotateX(Math.PI / 2).translate(-0.05, 1.12, 1.4), BLACK),
  ];
}

/** Un ski : sa spatule relevée, sa lisse, son bras. Autour de son pivot. */
function ski(): Geo[] {
  const line = Array.from({ length: 12 }, (_, i): FY => {
    const f = -0.52 + i * 0.105;
    return [f, 0.03 + Math.max(0, f - 0.32) ** 2 * 1.5];
  });
  const row = (x: number, up = 0) => line.map(([f, y]) => new THREE.Vector3(x * (1 - Math.max(0, f - 0.35) * 0.7), y + up, -f));
  return [
    p(sheet(row(-0.1, 0.03), row(0.1, 0.03)), HULL),
    p(sheet(row(0.1), row(-0.1)), BLACK),
    p(sheet(row(-0.1), row(-0.1, 0.03)), HULL),
    p(sheet(row(0.1, 0.03), row(0.1)), HULL),
    p(box(0.03, 0.05, 0.5, 0, 0.0, -0.05), STEEL),
    p(hose([[0, 0.06, -0.3], [0, 0.17, 0], [0, 0.2, 0.3], [0, 0.18, 0.52]], 0.016), BLACK),
    p(bar([0, 0.05, 0], [0, 0.42, -0.03], 0.035), GREY),
  ];
}

/** Les bras de suspension avant (fixes) et leurs amortisseurs. */
const arms = (): Geo[] =>
  both((s) => [
    p(bar([s * 0.2, 0.44, 1.02], [s * 0.5, 0.32, 0.95], 0.022), GREY),
    p(bar([s * 0.2, 0.44, 0.72], [s * 0.5, 0.32, 0.92], 0.022), GREY),
    p(bar([s * 0.22, 0.56, 0.95], [s * 0.5, 0.42, 0.94], 0.018), GREY),
    p(bar([s * 0.26, 0.72, 0.86], [s * 0.45, 0.38, 0.94], 0.03), '#d8dde2'),
    p(bar([s * 0.26, 0.72, 0.86], [s * 0.34, 0.56, 0.9], 0.042), HULL),
  ]);

/** Le guidon, ses poignées et ses protège-mains, autour de sa colonne. */
const bars = (): Geo[] => [
  p(bar([0, 0, 0.06], [0, 0.22, -0.06], 0.02), DARK),
  p(hose([[-0.38, 0.2, -0.16], [-0.2, 0.27, -0.06], [0, 0.23, -0.05], [0.2, 0.27, -0.06], [0.38, 0.2, -0.16]], 0.015), DARK),
  ...both((s) => [p(bar([s * 0.28, 0.245, -0.1], [s * 0.4, 0.195, -0.17], 0.022), BLACK), p(side([[-0.12, 0.14], [0.0, 0.14], [0.02, 0.3], [-0.1, 0.3]], s < 0 ? -0.42 : 0.4, s < 0 ? -0.4 : 0.42), BLACK)]),
  p(box(0.12, 0.07, 0.03, 0, 0.27, -0.02, -0.5), BLACK),
];

/** Le conducteur : assis, penché vers l'avant, les mains au guidon. */
function rider(jacket: string, pack: boolean): Geo[] {
  const limb = (a: [number, number, number], b: [number, number, number], r: number, r2: number, hex: string) => p(bar(a, b, r, r2, 12), hex);
  const ball = (x: number, y: number, f: number, r: number, hex: string) => p(new THREE.SphereGeometry(r, 14, 10).translate(x, y, -f), hex);
  return [
    // Le bassin et le buste.
    p(new THREE.CapsuleGeometry(0.165, 0.1, 5, 14).rotateZ(Math.PI / 2).translate(0, 1.05, 0.42), PANTS),
    p(new THREE.CapsuleGeometry(0.165, 0.3, 6, 16).scale(1.15, 1, 0.82).rotateX(-0.28).translate(0, 1.34, 0.36), jacket),
    p(new THREE.CylinderGeometry(0.197, 0.2, 0.05, 18).scale(1, 1, 0.76).rotateX(-0.28).translate(0, 1.27, 0.38), HIVIS),
    p(new THREE.CylinderGeometry(0.193, 0.196, 0.035, 18).scale(1, 1, 0.76).rotateX(-0.28).translate(0, 1.42, 0.335), '#dfe5ea'),
    ...both((s) => [
      p(bar([s * 0.1, 1.24, -0.27], [s * 0.1, 1.54, -0.2], 0.016), HIVIS),
      // Bras : épaule, coude ouvert, gant sur la poignée.
      ball(s * 0.2, 1.5, -0.3, 0.075, jacket),
      limb([s * 0.2, 1.5, -0.3], [s * 0.35, 1.29, -0.12], 0.07, 0.058, jacket),
      ball(s * 0.35, 1.29, -0.12, 0.058, jacket),
      limb([s * 0.35, 1.29, -0.12], [s * 0.35, 1.21, 0.14], 0.056, 0.044, jacket),
      p(bar([s * 0.35, 1.22, 0.11], [s * 0.35, 1.215, 0.15], 0.05), '#dfe5ea'),
      ball(s * 0.35, 1.2, 0.19, 0.052, BLACK),
      // Jambes : genou devant, botte sur le marchepied.
      limb([s * 0.11, 1.02, -0.4], [s * 0.31, 0.92, 0.06], 0.1, 0.08, PANTS),
      ball(s * 0.31, 0.92, 0.06, 0.082, PANTS),
      limb([s * 0.31, 0.92, 0.06], [s * 0.37, 0.55, -0.14], 0.078, 0.066, PANTS),
      p(box(0.12, 0.1, 0.31, s * 0.38, 0.49, -0.08), BLACK),
      p(bar([s * 0.365, 0.6, -0.12], [s * 0.37, 0.68, -0.08], 0.076), DARK),
    ]),
    // Le sac du pisteur, et ses bretelles.
    ...(pack
      ? [
          backpack('#2b3037', '#fcbf49').rotateX(-0.28).translate(0, 1.6, 0.27),
          ...both((s) => [p(bar([s * 0.1, 1.53, -0.24], [s * 0.125, 1.52, -0.36], 0.02), '#2b3037'), p(bar([s * 0.105, 1.53, -0.215], [s * 0.125, 1.22, -0.27], 0.022), '#2b3037')]),
        ]
      : []),
    p(new THREE.CylinderGeometry(0.07, 0.085, 0.1, 12).translate(0, 1.61, 0.27), BLACK),
    // Le casque, sa visière, le masque et la mentonnière.
    p(new THREE.SphereGeometry(0.15, 22, 16).scale(0.92, 1, 1.06).translate(0, 1.76, 0.235), HELMET),
    p(new THREE.SphereGeometry(0.153, 20, 8, Math.PI * 1.18, Math.PI * 0.64, Math.PI * 0.37, Math.PI * 0.2).scale(0.93, 1, 1.07).translate(0, 1.76, 0.232), '#22262b'),
    p(new THREE.SphereGeometry(0.156, 20, 6, Math.PI * 1.24, Math.PI * 0.52, Math.PI * 0.41, Math.PI * 0.12).scale(0.93, 1, 1.07).translate(0, 1.76, 0.232), '#ff9a3c'),
    p(new THREE.TorusGeometry(0.105, 0.032, 8, 16, Math.PI).rotateX(-Math.PI / 2).translate(0, 1.685, 0.17), HELMET),
    p(side([[-0.02, 1.855], [0.13, 1.85], [0.13, 1.838], [0, 1.835]], -0.09, 0.09).translate(0, 0, 0.1), HULL),
    p(new THREE.CylinderGeometry(0.146, 0.146, 0.028, 20).scale(0.94, 1, 1.07).translate(0, 1.8, 0.236), HULL),
  ];
}

export class SledModel {
  readonly root = new THREE.Group();
  private lugs: THREE.InstancedMesh;
  private loop: THREE.CatmullRomCurve3;
  private table: { f: number; y: number; a: number }[] = [];
  private length: number;
  private skis: THREE.Mesh[] = [];
  private bars: THREE.Mesh;
  private man: THREE.Mesh;
  private screen: THREE.Mesh;
  private lamp = new THREE.MeshBasicMaterial({ color: '#fffbe8', toneMapped: false });
  private tail = new THREE.MeshBasicMaterial({ color: '#ff2a1a', toneMapped: false });
  private lean = 0;

  constructor(jacket = JACKET, pack = false) {
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.12, side: THREE.DoubleSide });
    const dull = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.2, side: THREE.DoubleSide });
    const cloth = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    this.root.add(merged(hull(), dull), merged(hood(), paint), merged([...seat(), ...arms()], dull));
    // La chenille : une bande de caoutchouc, et ses crampons qui défilent.
    this.loop = new THREE.CatmullRomCurve3(LOOP.map(([f, y]) => new THREE.Vector3(f, y, 0)), true, 'catmullrom', 0.3);
    this.length = this.loop.getLength();
    const N = 160;
    for (let i = 0; i < N; i++) {
      const q = this.loop.getPointAt(i / N);
      const t = this.loop.getTangentAt(i / N);
      this.table.push({ f: q.x, y: q.y, a: Math.atan2(t.y, t.x) });
    }
    const rim = (x: number) => [...this.table, this.table[0]].map((q) => new THREE.Vector3(x, q.y, -q.f));
    this.root.add(merged([p(sheet(rim(-0.2), rim(0.2)), RUBBER), ...both((s) => [-1.05, -0.62, -0.2, 0.15].map((f) => p(wheel(0.085, 0.05, s * 0.13, 0.15, f, 12), GREY))), p(wheel(0.15, 0.3, 0, 0.3, -1.2, 14), DARK), p(wheel(0.12, 0.3, 0, 0.4, 0.42, 14), DARK)], dull));
    const lug = mergeGeometries([box(0.38, 0.035, 0.022, 0, 0, 0)])!;
    this.lugs = new THREE.InstancedMesh(lug, new THREE.MeshStandardMaterial({ color: '#232323', roughness: 0.9 }), 34);
    this.lugs.frustumCulled = false;
    this.lugs.castShadow = true;
    this.root.add(this.lugs);
    for (const s of [-1, 1]) {
      const m = merged(ski(), dull);
      m.position.set(s * 0.5, 0, -0.95);
      this.skis.push(m);
      this.root.add(m);
    }
    this.bars = merged(bars(), dull);
    this.bars.position.set(0, 0.98, -0.32);
    this.bars.rotation.order = 'YXZ';
    this.root.add(this.bars);
    this.man = merged(rider(jacket, pack), cloth);
    this.root.add(this.man);
    // Le pare-brise fumé.
    const arc = (y: number, f: number, r: number) => Array.from({ length: 9 }, (_, i) => new THREE.Vector3((i / 4 - 1) * r, y - Math.abs(i / 4 - 1) ** 2 * 0.05, -(f - (i / 4 - 1) ** 2 * 0.14)));
    this.screen = new THREE.Mesh(sheet(arc(1.04, 0.78, 0.3), arc(1.3, 0.52, 0.24)), new THREE.MeshStandardMaterial({ color: '#1c262e', transparent: true, opacity: 0.45, roughness: 0.06, metalness: 0.4, side: THREE.DoubleSide, depthWrite: false }));
    this.screen.renderOrder = 2;
    this.root.add(this.screen);
    // Le phare, double, et le feu arrière.
    const eye = both((s) => [new THREE.SphereGeometry(0.075, 14, 10).scale(1.25, 0.6, 0.5).rotateX(-0.35).translate(s * 0.12, 0.79, -1.36)]);
    this.root.add(new THREE.Mesh(mergeGeometries(eye)!, this.lamp), new THREE.Mesh(box(0.3, 0.05, 0.02, 0, 0.72, -1.57), this.tail));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(), color: '#fff3d0', transparent: true, depthWrite: false, opacity: 0.35, blending: THREE.AdditiveBlending }));
    halo.position.set(0, 0.8, -1.46);
    halo.scale.setScalar(0.7);
    this.root.add(halo);
  }

  /** Vue du conducteur : il disparaît. */
  set inside(on: boolean) {
    this.man.visible = !on;
  }

  eye(out: THREE.Vector3): THREE.Vector3 {
    return this.root.localToWorld(out.set(0, 1.74, 0.12));
  }

  update(s: Sled, dt: number): void {
    this.root.position.set(s.x, s.z, -s.y);
    this.lean += (s.bars * Math.min(1, Math.abs(s.speed) / 7) - this.lean) * Math.min(1, dt * 6);
    this.root.rotation.set(s.pitch, -s.heading, s.roll - this.lean * 0.05, 'YXZ');
    for (const m of this.skis) m.rotation.y = -s.bars * 0.5;
    this.bars.rotation.y = -s.bars * 0.42;
    // Le conducteur se penche dans le virage, et vers l'avant quand ça monte.
    this.man.rotation.set(-Math.max(-0.12, Math.min(0.16, s.pitch * 0.3)) * 0.4, 0, -this.lean * 0.13);
    this.man.position.set(this.lean * 0.07, s.air ? 0.07 : 0, 0);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1);
    const v = new THREE.Vector3();
    const n = this.lugs.count;
    for (let i = 0; i < n; i++) {
      const k = ((((i / n + s.odo / this.length) % 1) + 1) % 1) * this.table.length;
      const t = this.table[Math.floor(k) % this.table.length];
      q.setFromEuler(e.set(t.a, 0, 0));
      this.lugs.setMatrixAt(i, m.compose(v.set(0, t.y - Math.cos(t.a) * 0.015, -t.f), q, one));
    }
    this.lugs.instanceMatrix.needsUpdate = true;
    this.tail.color.set(s.speed < 0.4 ? '#ff4030' : '#b5140a');
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
  }
}
