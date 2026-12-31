/**
 * L'intérieur des salles des machines : cinq pompes et cinq compresseurs dans la première, deux
 * pompes dans la deuxième, les armoires électriques, les collecteurs, et le bureau avec l'ordinateur.
 * On y marche, et on s'approche d'une machine pour la commander ou la réparer.
 *
 * Même repère que dehors : x vers la droite du plan, y vers le fond (three.js : −Z), cap 0 = le fond.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { painted } from './liftModels';
import { bar, both, box, decal, hose, side, type Geo } from './parts';
import type { Machine, Net } from './snowmaking';
import { ringDistance } from './bump';
import { buildingAt, cellIndex, FOREST, heightAt, inRing, type World } from './world';

const BLUE = '#1d5fa8';
const DEEP = '#164a83';
const STEEL = '#aab1b8';
const GREY = '#6c737b';
const DARK = '#2c3036';
const BLACK = '#17191c';
const YELLOW = '#f2b90f';
const PALE = '#e6e9ec';
const RED = '#c8281e';

const p = painted;
const solid = (parts: Geo[]): Geo =>
  mergeGeometries(
    parts.map((g) => {
      const out = g.index ? g.toNonIndexed() : g;
      out.deleteAttribute('uv');
      return out;
    }),
  )!;
/** Un tuyau d'axe quelconque, avec une bride à chaque bout. */
const pipe = (a: [number, number, number], b: [number, number, number], r: number, hex: string): Geo[] => {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize().multiplyScalar(0.05);
  return [
    p(bar(a, b, r, r, 14), hex),
    p(bar(a, [a[0] + d.x, a[1] + d.y, a[2] + d.z], r * 1.45, r * 1.45, 14), GREY),
    p(bar([b[0] - d.x, b[1] - d.y, b[2] - d.z], b, r * 1.45, r * 1.45, 14), GREY),
  ];
};

/** Une pompe multicellulaire et son gros moteur, dans l'axe du fond ; elle refoule vers le haut. */
function pump(): Geo {
  const parts: Geo[] = [
    p(box(1.0, 0.24, 3.5, 0, 0.12, 0), PALE),
    p(box(0.8, 0.14, 3.3, 0, 0.3, 0), DARK),
    // Le moteur et ses ailettes.
    p(bar([0, 0.86, -1.6], [0, 0.86, -0.35], 0.42, 0.42, 26), BLUE),
    ...Array.from({ length: 22 }, (_, i) => p(new THREE.BoxGeometry(0.018, 0.07, 1.05).translate(0, 0.45, 0).rotateZ((i / 22) * Math.PI * 2).translate(0, 0.86, 0.98), DEEP)),
    p(bar([0, 0.86, -1.68], [0, 0.86, -1.6], 0.36, 0.42, 26), DEEP),
    p(bar([0, 0.86, -1.76], [0, 0.86, -1.68], 0.4, 0.4, 26), DARK),
    ...both((s) => [p(box(0.12, 0.34, 0.9, s * 0.32, 0.48, -0.98), DEEP)]),
    p(box(0.34, 0.26, 0.4, 0.44, 1.12, -0.95), DEEP),
    p(hose([[0.55, 1.1, -1.1], [0.72, 0.8, -1.2], [0.7, 0.2, -1.3], [0.7, 0.02, -1.5]], 0.03), BLACK),
    // L'accouplement, sous son carter jaune.
    p(bar([0, 0.86, -0.35], [0, 0.86, 0.02], 0.2, 0.2, 18), YELLOW),
    p(box(0.4, 0.4, 0.34, 0, 0.6, -0.16), YELLOW),
    // Le corps de pompe : ses étages serrés entre deux flasques par des tirants.
    p(bar([0, 0.86, 0.02], [0, 0.86, 0.34], 0.34, 0.4, 24), BLUE),
    ...Array.from({ length: 6 }, (_, i) => p(bar([0, 0.86, 0.36 + i * 0.14], [0, 0.86, 0.47 + i * 0.14], 0.33, 0.33, 24), i % 2 ? BLUE : DEEP)),
    p(bar([0, 0.86, 1.2], [0, 0.86, 1.5], 0.4, 0.34, 24), BLUE),
    ...Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      return p(bar([Math.sin(a) * 0.37, 0.86 + Math.cos(a) * 0.37, 0.2], [Math.sin(a) * 0.37, 0.86 + Math.cos(a) * 0.37, 1.36], 0.016), STEEL);
    }),
    ...both((s) => [p(box(0.1, 0.4, 0.16, s * 0.26, 0.5, 0.2), DEEP), p(box(0.1, 0.4, 0.16, s * 0.26, 0.5, 1.34), DEEP)]),
    // Aspiration (sur le côté, vers le fond) et refoulement (vers le haut), avec sa vanne.
    ...pipe([0, 1.2, 1.35], [0, 1.95, 1.35], 0.12, BLUE),
    p(bar([0, 1.95, 1.35], [0, 2.3, 1.35], 0.15, 0.15, 14), RED),
    p(new THREE.TorusGeometry(0.17, 0.018, 7, 18).rotateY(Math.PI / 2).translate(0.32, 2.12, -1.35), RED),
    p(bar([0.1, 2.12, 1.35], [0.32, 2.12, 1.35], 0.02), STEEL),
    ...pipe([-0.38, 0.86, 0.2], [-0.95, 0.86, 0.2], 0.15, BLUE),
    p(bar([-0.95, 0.86, 0.2], [-0.95, 0.06, 0.2], 0.15, 0.15, 14), BLUE),
    // Les manomètres.
    ...[0.24, 1.38].flatMap((f) => [p(bar([0.24, 1.15, f], [0.3, 1.45, f], 0.012), STEEL), p(bar([0.3, 1.52, f - 0.03], [0.3, 1.52, f + 0.02], 0.085, 0.085, 18), BLACK), p(bar([0.3, 1.52, f - 0.035], [0.3, 1.52, f - 0.03], 0.07, 0.07, 18), '#ffffff')]),
    // Le boîtier de commande, devant.
    p(bar([0.72, 0, -1.55], [0.72, 1.05, -1.55], 0.03), GREY),
    p(box(0.26, 0.36, 0.12, 0.72, 1.15, -1.55), PALE),
    p(box(0.06, 0.06, 0.02, 0.72, 1.07, -1.615), RED),
    p(box(0.06, 0.06, 0.02, 0.72, 1.16, -1.615), '#2aa84a'),
  ];
  return solid(parts);
}

/** Un compresseur à vis dans son capot, l'écran vers le fond de la salle. */
function compressor(): Geo {
  return solid([
    p(box(2.3, 0.12, 1.5, 0, 0.08, 0), DARK),
    p(side([[-0.72, 0.14], [0.72, 0.14], [0.72, 1.86], [0.62, 1.98], [-0.72, 1.98]], -1.12, 1.12, { round: 0.03 }), PALE),
    p(box(2.26, 0.2, 0.012, 0, 1.62, 0.736), YELLOW),
    p(box(0.02, 1.5, 0.014, -0.18, 0.95, 0.736), GREY),
    p(box(0.02, 1.5, 0.014, 0.52, 0.95, 0.736), GREY),
    ...Array.from({ length: 11 }, (_, i) => p(box(0.56, 0.028, 0.03, -0.62, 0.36 + i * 0.075, 0.74, 0.5), DARK)),
    p(box(0.5, 0.42, 0.02, 0.18, 1.2, 0.745), DARK),
    p(box(0.12, 0.05, 0.03, 0.05, 0.84, 0.75), RED),
    ...Array.from({ length: 8 }, (_, i) => p(box(1.7, 0.03, 0.06, 0, 2.0, -0.45 + i * 0.13), DARK)),
    ...pipe([0.85, 1.98, -0.35], [0.85, 3.3, -0.35], 0.06, STEEL),
    p(hose([[-1.05, 0.25, -0.6], [-1.25, 0.12, -0.5], [-1.3, 0.03, 0.1], [-1.28, 0.02, 0.6]], 0.02), BLACK),
  ]);
}

const cabinet = (n: number): Geo =>
  solid(
    Array.from({ length: n }, (_, i): Geo[] => {
      const y = i * 0.86;
      return [
        p(new THREE.BoxGeometry(0.5, 2.1, 0.82).translate(0, 1.08, -y), '#c9ced3'),
        p(new THREE.BoxGeometry(0.02, 1.9, 0.74).translate(0.255, 1.08, -y), '#d9dde1'),
        p(new THREE.BoxGeometry(0.03, 0.18, 0.03).translate(0.275, 1.05, -y + 0.3), DARK),
        p(new THREE.BoxGeometry(0.02, 0.24, 0.34).translate(0.268, 1.62, -y), i % 2 ? '#0d2a3f' : GREY),
        ...[0, 1, 2].map((k) => p(new THREE.SphereGeometry(0.022, 8, 6).translate(0.275, 1.86, -y - 0.1 + k * 0.1), ['#39d46a', '#ffb52e', '#e33'][k])),
        p(new THREE.BoxGeometry(0.02, 0.1, 0.1).rotateX(Math.PI / 4).translate(0.268, 1.36, -y), YELLOW),
      ];
    }).flat(),
  );

/** Le bureau, ses deux écrans, le clavier et la chaise, contre le mur de droite. */
const desk = (): Geo =>
  solid([
    p(new THREE.BoxGeometry(0.8, 0.04, 2.1).translate(0, 0.76, 0), '#b98b57'),
    ...both((s) => [p(new THREE.BoxGeometry(0.7, 0.74, 0.04).translate(0, 0.37, s * 1.0), PALE)]),
    p(new THREE.BoxGeometry(0.44, 0.62, 0.42).translate(0.05, 0.4, 0.72), PALE),
    ...both((s) => [p(new THREE.BoxGeometry(0.05, 0.42, 0.72).translate(0.16, 1.17, s * 0.4), BLACK), p(new THREE.CylinderGeometry(0.02, 0.02, 0.2, 8).translate(0.18, 0.88, s * 0.4), DARK), p(new THREE.BoxGeometry(0.2, 0.015, 0.26).translate(0.16, 0.785, s * 0.4), DARK)]),
    p(new THREE.BoxGeometry(0.16, 0.02, 0.44).translate(-0.16, 0.79, 0.05), DARK),
    p(new THREE.BoxGeometry(0.1, 0.03, 0.06).translate(-0.14, 0.79, -0.32), BLACK),
    p(new THREE.CylinderGeometry(0.04, 0.035, 0.1, 12).translate(-0.05, 0.83, 0.62), RED),
    // La chaise.
    p(new THREE.BoxGeometry(0.46, 0.07, 0.46).translate(-0.85, 0.48, -0.55), DARK),
    p(new THREE.BoxGeometry(0.06, 0.5, 0.42).rotateZ(0.12).translate(-1.1, 0.82, -0.55), DARK),
    p(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 8).translate(-0.85, 0.25, -0.55), GREY),
    ...[0, 1, 2, 3, 4].map((i) => p(new THREE.BoxGeometry(0.3, 0.03, 0.04).translate(0.14, 0.05, 0).rotateY((i * Math.PI * 2) / 5).translate(-0.85, 0, -0.55), GREY)),
  ]);

/** Un endroit où agir : une machine, l'ordinateur ou la porte. */
export interface Spot {
  kind: 'machine' | 'pc' | 'door';
  machine?: Machine;
  x: number;
  y: number;
  /** Hauteur de l'étiquette (m). */
  up: number;
  reach: number;
}

export interface Walker {
  x: number;
  y: number;
  heading: number;
  /** Regard vers le haut ou le bas (radians), et pas (m). */
  pitch: number;
  step: number;
  speed: number;
}

export class PlantRoom {
  readonly scene = new THREE.Scene();
  readonly spots: Spot[] = [];
  readonly walker: Walker;
  private boxes: [number, number, number, number][] = [];
  private lamps: { m: Machine; mat: THREE.MeshBasicMaterial; shaft: THREE.Object3D }[] = [];
  private screen: THREE.CanvasTexture;
  private canvas = document.createElement('canvas');
  private size: [number, number];
  private clock = 0;
  private drawn = -1;

  constructor(
    readonly which: 1 | 2,
    private net: Net,
    env?: THREE.Texture,
  ) {
    const first = which === 1;
    const [W, D] = (this.size = first ? [27, 15] : [14, 10.5]);
    const { scene } = this;
    scene.background = new THREE.Color('#10151b');
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.15, side: THREE.DoubleSide, envMap: env ?? null, envMapIntensity: 0.35 });
    const add = (g: Geo, x: number, y: number, turn = 0) => {
      const m = new THREE.Mesh(g, paint);
      m.position.set(x, 0, -y);
      m.rotation.y = turn;
      scene.add(m);
      return m;
    };
    this.shell(W, D);

    // Les machines.
    const lampGeo = new THREE.SphereGeometry(0.06, 12, 10);
    const machine = (m: Machine, geo: Geo, x: number, y: number, half: [number, number], front: number, lamp: [number, number, number], shaft: Geo, at: [number, number, number]) => {
      add(geo, x, y);
      const mat = new THREE.MeshBasicMaterial({ toneMapped: false });
      const bulb = new THREE.Mesh(lampGeo, mat);
      bulb.position.set(x + lamp[0], lamp[1], -(y + lamp[2]));
      const spin = new THREE.Mesh(shaft, paint);
      spin.position.set(x + at[0], at[1], -(y + at[2]));
      scene.add(bulb, spin);
      this.lamps.push({ m, mat, shaft: spin });
      this.boxes.push([x - half[0], x + half[0], y - half[1], y + half[1]]);
      this.spots.push({ kind: 'machine', machine: m, x: x + (m.kind === 'comp' ? 0.2 : 0.5), y: y + front, up: m.kind === 'comp' ? 2.35 : 1.95, reach: 1.9 });
      const plate = decal(m.id, '#ffffff', 0.5, 0.3);
      if (m.kind === 'comp') {
        plate.position.set(x + 0.82, 1.62, -(y + 0.746));
        plate.rotation.y = Math.PI;
      } else {
        // Sur le bout du moteur, vers l'entrée.
        plate.position.set(x, 0.86, -(y - 1.775));
        plate.scale.setScalar(0.9);
      }
      scene.add(plate);
    };
    const fan = solid([...Array.from({ length: 7 }, (_, i) => p(new THREE.BoxGeometry(0.06, 0.26, 0.012).rotateY(0.6).translate(0, 0.17, 0).rotateZ((i / 7) * Math.PI * 2), '#d8dde2')), p(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 12).rotateX(Math.PI / 2), GREY)]);
    const pumps = first ? net.pumps : net.boosts;
    const gap = first ? 4.7 : 4.2;
    pumps.forEach((m, i) => machine(m, pump(), (i - (pumps.length - 1) / 2) * gap - (first ? 0 : 1), first ? 3.1 : 1.6, [0.75, 1.85], -2.75, [0.72, 1.39, -1.55], fan, [0, 0.86, -1.79]));
    if (first) net.comps.forEach((m, i) => machine(m, compressor(), [-11, -7.8, -4.6, 4.6, 7.8][i], -6.2, [1.2, 0.8], 1.7, [0.18, 1.5, 0.77], fan, [-0.62, 1.32, 0.72]));

    // Les collecteurs : l'eau au fond, l'air au-dessus des compresseurs.
    const pipes: Geo[] = [];
    const y = (first ? 3.1 : 1.6) + 1.35;
    const wide = W / 2 - 0.6;
    pipes.push(...pipe([-wide, 2.95, y], [wide, 2.95, y], 0.24, BLUE));
    pumps.forEach((_, i) => pipes.push(p(bar([(i - (pumps.length - 1) / 2) * gap - (first ? 0 : 1), 2.3, y], [(i - (pumps.length - 1) / 2) * gap - (first ? 0 : 1), 2.95, y], 0.12, 0.12, 14), BLUE)));
    for (let x = -wide + 1.2; x < wide; x += 3.2) pipes.push(p(box(0.06, 1.4, 0.06, x, 3.9, y), GREY), p(box(0.6, 0.06, 0.1, x, 2.68, y), GREY));
    pipes.push(p(bar([wide, 2.95, y], [wide, 2.95, D / 2], 0.24, 0.24, 14), BLUE));
    if (first) {
      pipes.push(...pipe([-12.4, 3.35, -6.55], [12.4, 3.35, -6.55], 0.1, STEEL), p(bar([12.4, 3.35, -6.55], [12.4, 3.35, D / 2], 0.1, 0.1, 12), STEEL));
      // Le ballon d'air et la tour de refroidissement de l'air.
      pipes.push(p(bar([11.7, 0.3, -5.9], [11.7, 2.7, -5.9], 0.55, 0.55, 24), '#2f8fbf'), p(new THREE.SphereGeometry(0.55, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.45, 1).translate(11.7, 2.7, 5.9), '#2f8fbf'), p(bar([11.7, 2.9, -5.9], [11.7, 3.35, -6.5], 0.06), STEEL));
      this.boxes.push([11.1, 12.4, -6.6, -5.3]);
    }
    // Le palan sur son rail jaune.
    pipes.push(p(box(W - 1, 0.24, 0.16, 0, 4.7, first ? 1.6 : 0.4), YELLOW), p(box(0.4, 0.4, 0.34, -2.5, 4.42, first ? 1.6 : 0.4), YELLOW), p(bar([-2.5, 4.3, first ? 1.6 : 0.4], [-2.5, 3.5, first ? 1.6 : 0.4], 0.012), STEEL));
    add(solid(pipes), 0, 0);

    // Les armoires électriques à gauche, le bureau à droite.
    const n = first ? 6 : 4;
    add(cabinet(n), -W / 2 + 0.35, first ? -2.6 : -2.2);
    this.boxes.push([-W / 2, -W / 2 + 0.7, first ? -3.1 : -2.7, (first ? -2.6 : -2.2) + n * 0.86]);
    const [dx, dy] = [W / 2 - 0.55, first ? -1.6 : -2.1];
    add(desk(), dx, dy);
    this.boxes.push([dx - 0.45, W / 2, dy - 1.1, dy + 1.1], [dx - 1.15, dx - 0.5, dy + 0.3, dy + 0.85]);
    this.spots.push({ kind: 'pc', x: dx - 0.95, y: dy - 0.15, up: 1.6, reach: 1.7 });
    this.canvas.width = 256;
    this.canvas.height = 150;
    this.screen = new THREE.CanvasTexture(this.canvas);
    this.screen.colorSpace = THREE.SRGBColorSpace;
    for (const s of [-1, 1]) {
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.38), new THREE.MeshBasicMaterial({ map: this.screen, toneMapped: false }));
      glass.position.set(dx + 0.13, 1.17, -dy + s * 0.4);
      glass.rotation.y = -Math.PI / 2;
      scene.add(glass);
    }
    this.spots.push({ kind: 'door', x: 0, y: -D / 2 + 0.8, up: 2.5, reach: 1.5 });
    this.walker = { x: 0, y: -D / 2 + 1.6, heading: 0.15, pitch: 0, step: 0, speed: 0 };
  }

  /** Les murs, le sol peint, la porte, les fenêtres hautes et les néons. */
  private shell(W: number, D: number): void {
    const { scene } = this;
    const H = 5.2;
    const floor = document.createElement('canvas');
    floor.width = 1024;
    floor.height = Math.round((1024 * D) / W);
    const c = floor.getContext('2d');
    if (c) {
      const k = 1024 / W;
      c.fillStyle = '#858b90';
      c.fillRect(0, 0, floor.width, floor.height);
      for (let i = 0; i < 2600; i++) {
        c.fillStyle = `rgba(${i % 2 ? '30,34,38' : '235,238,240'},${0.02 + Math.random() * 0.05})`;
        const r = Math.random() * 14;
        c.fillRect(Math.random() * 1024, Math.random() * floor.height, r, r * Math.random());
      }
      // Les allées, bordées de jaune.
      c.strokeStyle = '#e8b713';
      c.lineWidth = 0.09 * k;
      const row = (y0: number, y1: number) => c.strokeRect(0.95 * k, (D / 2 - y1) * k, (W - 3.2) * k, (y1 - y0) * k);
      if (this.which === 1) {
        row(0.75, 6.1);
        c.strokeRect(1.0 * k, (D / 2 + 4.85) * k, 9.1 * k, 2.6 * k);
        c.strokeRect((W / 2 + 3.1) * k, (D / 2 + 4.85) * k, 6 * k, 2.6 * k);
      } else row(-0.7, 4.6);
    }
    const tex = new THREE.CanvasTexture(floor);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.05 }));
    scene.add(ground);
    const wall: Geo[] = [];
    const slab = (w: number, h: number, d: number, x: number, y: number, f: number, hex: string) => wall.push(p(box(w, h, d, x, y, f), hex));
    // Bas des murs peint en gris-bleu, haut clair ; charpente apparente.
    for (const [w, d, x, f] of [[W, 0.2, 0, D / 2 + 0.1], [W, 0.2, 0, -D / 2 - 0.1], [0.2, D, W / 2 + 0.1, 0], [0.2, D, -W / 2 - 0.1, 0]] as const) {
      slab(w, 1.3, d, x, 0.65, f, '#5f7485');
      slab(w, H - 1.3, d, x, 1.3 + (H - 1.3) / 2, f, '#dfe3e6');
      slab(w - (w > 1 ? 0.01 : -0.02), 0.05, d - (d > 1 ? 0.01 : -0.02), x, 1.3, f, YELLOW);
    }
    slab(W, 0.1, D, 0, H + 0.05, 0, '#9aa3ab');
    for (let x = -W / 2 + 2; x < W / 2; x += 4) slab(0.18, 0.34, D, x, H - 0.17, 0, '#59626b');
    // La porte, et une grande porte sectionnelle à côté.
    slab(1.1, 2.2, 0.06, 0, 1.1, -D / 2 + 0.02, '#3b6f4b');
    slab(1.3, 0.1, 0.1, 0, 2.25, -D / 2 + 0.04, DARK);
    slab(0.1, 0.05, 0.1, 0.42, 1.05, -D / 2 + 0.08, STEEL);
    const m = new THREE.Mesh(solid(wall), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
    scene.add(m);
    // Des ombres douces au pied des murs seraient fausses : juste les néons et les fenêtres, qui éclairent.
    const light = new THREE.MeshBasicMaterial({ color: '#f4fbff', toneMapped: false });
    const tubes: Geo[] = [];
    for (let x = -W / 2 + 3.4; x < W / 2 - 1; x += 5) for (const f of [-D / 4, D / 4]) tubes.push(box(1.6, 0.05, 0.14, x, H - 0.42, f));
    for (let x = -W / 2 + 2.6; x < W / 2 - 1; x += 3.6) tubes.push(box(2.2, 0.55, 0.03, x, 4.1, D / 2 - 0.01));
    const lit = new THREE.Mesh(mergeGeometries(tubes)!, light);
    const exit = new THREE.Mesh(box(0.7, 0.24, 0.04, 0, 2.5, -D / 2 + 0.06), new THREE.MeshBasicMaterial({ color: '#15b45a', toneMapped: false }));
    const word = decal('SORTIE', '#ffffff', 0.62, 0.17);
    word.position.set(0, 2.5, D / 2 - 0.085);
    word.rotation.y = Math.PI;
    scene.add(lit, exit, word);
    scene.add(new THREE.HemisphereLight('#f3f8ff', '#79828b', 1.9));
    for (const [x, z, k] of [[-W / 3, 2, 1], [W / 3, -2, 1], [0, D / 3, 0.6]]) {
      const sun = new THREE.DirectionalLight('#ffffff', 0.75 * k);
      sun.position.set(x, 9, z);
      sun.target.position.set(x * 0.3, 0, -z * 0.6);
      scene.add(sun, sun.target);
    }
  }

  /** Marche : avancer ou reculer, et tourner. */
  walk(go: number, turn: number, dt: number): void {
    const s = this.walker;
    s.heading += turn * 2.1 * dt;
    s.speed += (go * (go < 0 ? 1.7 : 3) - s.speed) * Math.min(1, dt * 9);
    if (Math.abs(s.speed) < 0.02) s.speed = 0;
    const [nx, ny] = [s.x + Math.sin(s.heading) * s.speed * dt, s.y + Math.cos(s.heading) * s.speed * dt];
    // Un pas de côté reste possible le long d'un obstacle.
    if (this.free(nx, s.y)) s.x = nx;
    if (this.free(s.x, ny)) s.y = ny;
    s.step += Math.abs(s.speed) * dt;
  }

  private free(x: number, y: number): boolean {
    const r = 0.36;
    const [W, D] = this.size;
    if (Math.abs(x) > W / 2 - r || Math.abs(y) > D / 2 - r) return false;
    return !this.boxes.some(([a, b, c, d]) => x > a - r && x < b + r && y > c - r && y < d + r);
  }

  /** L'endroit où l'on peut agir d'ici : assez près, et plutôt devant soi. */
  near(): Spot | undefined {
    const s = this.walker;
    let best: Spot | undefined;
    let least = Infinity;
    for (const q of this.spots) {
      const d = Math.hypot(q.x - s.x, q.y - s.y);
      if (d > q.reach) continue;
      const off = Math.abs(Math.atan2(Math.sin(Math.atan2(q.x - s.x, q.y - s.y) - s.heading), Math.cos(Math.atan2(q.x - s.x, q.y - s.y) - s.heading)));
      const cost = d + (d < 0.7 ? 0 : off * 0.6);
      if (cost < least) [best, least] = [q, cost];
    }
    return best;
  }

  camera(camera: THREE.PerspectiveCamera, look: { yaw: number; lift: number }): void {
    const s = this.walker;
    const h = s.heading + look.yaw;
    const bob = Math.sin(s.step * 4.4) * 0.018 * Math.min(1, Math.abs(s.speed));
    const upright = camera.aspect < 0.8;
    const fov = upright ? 74 : 62;
    if (camera.fov !== fov || camera.view?.enabled) {
      camera.fov = fov;
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
    camera.position.set(s.x, 1.68 + bob, -s.y);
    camera.lookAt(s.x + Math.sin(h) * 4, 1.68 + bob - 0.75 - look.lift * 5 - (upright ? 0.5 : 0), -(s.y + Math.cos(h) * 4));
  }

  update(dt: number): void {
    this.clock += dt;
    const beat = Math.sin(this.clock * 9) > 0;
    for (const { m, mat, shaft } of this.lamps) {
      mat.color.set(m.fault ? (beat ? '#ff2a1a' : '#4a0f0a') : m.speed > 0.95 ? '#35e06c' : m.speed > 0.05 ? '#ffb020' : '#46505a');
      shaft.rotation.z -= m.speed * dt * 21;
    }
    // L'écran de l'ordinateur : les courbes de l'installation, en petit.
    if (this.clock - this.drawn < 0.5) return;
    this.drawn = this.clock;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    const n = this.net;
    c.fillStyle = '#0c1c2a';
    c.fillRect(0, 0, 256, 150);
    c.fillStyle = '#143a57';
    c.fillRect(0, 0, 256, 20);
    c.fillStyle = '#e8f3fb';
    c.font = 'bold 12px system-ui, sans-serif';
    c.fillText('NEIGE DE CULTURE', 8, 14);
    c.font = '11px system-ui, sans-serif';
    [`Eau ${n.out.toFixed(0)} bar`, `Air ${n.air.toFixed(1)} bar`, `${n.flow.toFixed(0)} m³/h`].forEach((t, i) => c.fillText(t, 8, 40 + i * 17));
    n.pumps.concat(n.comps, n.boosts).forEach((m, i) => {
      c.fillStyle = m.fault ? '#ff4030' : m.speed > 0.5 ? '#36d86b' : '#4a5c6b';
      c.fillRect(110 + (i % 5) * 28, 32 + Math.floor(i / 5) * 24, 20, 14);
    });
    n.guns.forEach((g, i) => {
      c.fillStyle = g.fault ? '#ff4030' : g.state === 'run' ? '#4cc3ff' : g.on ? '#ffb020' : '#2b4356';
      c.fillRect(8 + (i % 40) * 6, 100 + Math.floor(i / 40) * 7, 4, 5);
    });
    this.screen.needsUpdate = true;
  }

  dispose(): void {
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.MeshStandardMaterial).map?.dispose();
      (o.material as THREE.Material).dispose();
    });
  }
}

/** Une salle des machines sur le plan : son numéro, et là où l'on entre, devant le bâtiment. */
export interface PlantDoor {
  which: 1 | 2;
  name: string;
  x: number;
  y: number;
  /** Vers où regarde la porte (radians), et sa place sur le mur, s'il y a un bâtiment. */
  out: number;
  wall?: { x: number; y: number; wide: number };
}

/** Les salles des machines notées sur le plan : « SDM1 », « SDM2 », « Salle des machines »… */
export function plantDoors(w: World): PlantDoor[] {
  const out: PlantDoor[] = [];
  for (const s of w.signs) {
    if (!/\bSDM\b|\bSDM ?\d|salle des machines|usine [àa] neige/i.test(s.label)) continue;
    const n = /[12]/.exec(s.label)?.[0];
    const which = n === '2' || (!n && out.some((d) => d.which === 1)) ? 2 : 1;
    if (!out.some((d) => d.which === which)) out.push({ which, name: `Salle des machines ${which}`, ...entry(w, s.x, s.y) });
  }
  return out.sort((a, b) => a.which - b.which);
}

/** Devant le mur le plus commode du bâtiment tout proche : dégagé, à plat, du côté du repère. */
function entry(w: World, x: number, y: number): Omit<PlantDoor, 'which' | 'name'> {
  const house = w.buildings.map((b) => ({ b, d: inRing(b.ring, x, y) ? 0 : ringDistance(b.ring, x, y) })).filter((q) => q.d < 30).sort((a, b) => a.d - b.d)[0]?.b;
  let best: Omit<PlantDoor, 'which' | 'name'> = { x, y, out: 0 };
  if (!house) return best;
  let least = Infinity;
  const { ring } = house;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long < 2) return;
    const [ux, uy] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
    const wide = Math.min(2.6, long * 0.6);
    for (let t = wide / 2 + 0.3; t <= long - wide / 2 - 0.29; t += Math.max(0.5, long / 12)) {
      const at: [number, number] = [a[0] + ux * t, a[1] + uy * t];
      const inside = inRing(ring, at[0] + uy * 0.4, at[1] - ux * 0.4);
      const [nx, ny] = inside ? [-uy, ux] : [uy, -ux];
      const far = (d: number): [number, number] => [at[0] + nx * d, at[1] + ny * d];
      if ([1.5, 4, 8].some((d) => buildingAt(w, ...far(d)) || w.surf[cellIndex(w, ...far(d))] === FOREST)) continue;
      const [h0, h1, h2] = [0.5, 3, 9].map((d) => heightAt(w, ...far(d)));
      const cost = Math.hypot(at[0] - x, at[1] - y) + Math.abs(h1 - h0) * 9 + Math.abs(h2 - h1) * 4;
      if (cost >= least) continue;
      least = cost;
      const [px, py] = far(2.4);
      best = { x: px, y: py, out: Math.atan2(nx, ny), wall: { x: at[0], y: at[1], wide } };
    }
  });
  return best;
}

/** La porte, son auvent, sa lampe et son enseigne, posés contre le mur. */
export function doorModel(d: PlantDoor, ground: (x: number, y: number) => number): THREE.Group {
  const g = new THREE.Group();
  const { wall } = d;
  if (!wall) return g;
  const W = wall.wide;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 });
  // Vue de face : f = 0 est le mur, f négatif vers nous.
  const parts: Geo[] = [
    p(box(W + 0.3, 3.4, 0.16, 0, 0.9, -0.06), GREY),
    p(box(W, 2.5, 0.12, 0, 1.25, -0.12), BLUE),
    ...[0.45, 0.95, 1.45, 1.95].map((y) => p(box(W - 0.12, 0.05, 0.03, 0, y, -0.19), DEEP)),
    p(box(0.05, 0.3, 0.09, W / 2 - 0.2, 1.15, -0.2), PALE),
    p(box(W + 0.7, 0.1, 1.1, 0, 2.85, -0.55, 0.1), DARK),
    p(box(W + 0.66, 0.16, 1.0, 0, 2.97, -0.53, 0.1), '#f4f8fd'),
    ...both((s) => [p(bar([s * (W / 2 + 0.2), 2.3, -0.05], [s * (W / 2 + 0.2), 2.76, -0.95], 0.03), DARK)]),
    // Le pas de porte, déneigé.
    p(box(W + 0.6, 0.5, 1.5, 0, -0.2, -0.8), '#c3c8ce'),
  ];
  const body = new THREE.Mesh(solid(parts), mat);
  body.castShadow = body.receiveShadow = true;
  const sign = decal(W > 2 ? `SALLE DES MACHINES ${d.which}` : `SDM ${d.which}`, '#ffffff', W * 0.92, W * 0.92 * 0.16);
  sign.position.set(0, 2.36, 0.205);
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), new THREE.MeshBasicMaterial({ color: '#ffd98a', toneMapped: false }));
  lamp.position.set(0, 2.7, 0.35);
  g.add(body, sign, lamp);
  const low = Math.max(ground(wall.x, wall.y), ground(d.x, d.y) - 0.3);
  g.position.set(wall.x, low + 0.12, -wall.y);
  // +Z du modèle vers l'extérieur.
  g.rotation.y = Math.PI - d.out;
  return g;
}
