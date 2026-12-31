/**
 * La dameuse à treuil en 3D, aux mesures d'une vraie 600 à treuil (plan coté du constructeur) :
 * 8,9 m de la fraise à la lame, 4,2 m de large sur ses chenilles, 3,3 m de haut avec la flèche.
 * Cabine vitrée et son conducteur, chenilles à barrettes qui tournent, lame articulée, fraise,
 * tourelle et câble du treuil, projecteurs et gyrophares. Aucune marque n'est reproduite.
 *
 * Repère de la machine : X à droite, Y vers le haut depuis le sol, −Z vers l'avant. Les mesures sont
 * données en `f` (mètres vers l'avant) et `y`.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BLADE, MACHINE, PANEL, reachOf, type Groomer } from './groomer';
import { painted } from './liftModels';

const RED = '#d8181f';
const DEEP_RED = '#a81016';
const BLACK = '#1c1a18';
const DARK = '#312e2b';
const GREY = '#55514d';
const STEEL = '#a9b0b7';
const RUBBER = '#211f1d';
const ORANGE = '#ff8a00';

type FY = [f: number, y: number];
type Geo = THREE.BufferGeometry;

const box = (w: number, h: number, d: number, x: number, y: number, f: number, tilt = 0) => new THREE.BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, -f);
/** Un cylindre d'axe gauche-droite. */
const wheel = (r: number, w: number, x: number, y: number, f: number, segs = 20) => new THREE.CylinderGeometry(r, r, w, segs).rotateZ(Math.PI / 2).translate(x, y, -f);
/** Un tube entre deux points (x, y, f). */
function bar(a: [number, number, number], b: [number, number, number], r: number, r2 = r, segs = 9): Geo {
  const [p, q] = [new THREE.Vector3(a[0], a[1], -a[2]), new THREE.Vector3(b[0], b[1], -b[2])];
  const d = q.clone().sub(p);
  const g = new THREE.CylinderGeometry(r2, r, d.length(), segs);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
}
const hose = (pts: [number, number, number][], r = 0.022) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y, f]) => new THREE.Vector3(x, y, -f))), 14, r, 6);

/** Une pièce découpée dans une tôle vue de côté : contour (f, y), trous, de x0 à x1, arêtes adoucies. */
function side(outline: FY[], x0: number, x1: number, o: { holes?: FY[][]; round?: number } = {}): Geo {
  const shape = new THREE.Shape(outline.map(([f, y]) => new THREE.Vector2(f, y)));
  for (const h of o.holes ?? []) shape.holes.push(new THREE.Path(h.map(([f, y]) => new THREE.Vector2(f, y))));
  const r = o.round ?? 0;
  const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0 - 2 * r, bevelEnabled: r > 0, bevelSize: r, bevelThickness: r, bevelOffset: -r, bevelSegments: 3 });
  // f vers −Z, l'épaisseur vers X.
  return g.rotateY(Math.PI / 2).translate(x0 + r, 0, 0);
}

/** Un contour adouci qui passe près de ces points. */
function curved(pts: FY[], n = 40, tension = 0.35): FY[] {
  const c = new THREE.CatmullRomCurve3(pts.map(([f, y]) => new THREE.Vector3(f, y, 0)), true, 'catmullrom', tension);
  return c.getPoints(n).slice(0, -1).map((p) => [p.x, p.y]);
}

/** Une surface entre deux lignes de points. */
function sheet(a: THREE.Vector3[], b: THREE.Vector3[]): Geo {
  const pos: number[] = [];
  for (let i = 1; i < a.length; i++) for (const p of [a[i - 1], b[i - 1], a[i], a[i], b[i - 1], b[i]]) pos.push(p.x, p.y, p.z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  return g;
}

const both = (make: (s: -1 | 1) => Geo[]): Geo[] => [...make(-1), ...make(1)];

function merged(parts: Geo[], mat: THREE.Material): THREE.Mesh {
  const flat = parts.map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    out.deleteAttribute('uv');
    return out;
  });
  const mesh = new THREE.Mesh(mergeGeometries(flat)!, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// ---------- Les mesures ----------

const WHEELS: FY[] = [[-1.23, 0.47], [-0.47, 0.47], [0.27, 0.47], [1.01, 0.47], [1.77, 0.5]];
const WHEEL_R = 0.35;
const SPROCKET: FY = [-1.98, 0.64];
const SPROCKET_R = 0.31;
const TURRET: FY = [-0.72, 1.92];
/** Bout de la flèche, d'où sort le câble. */
const TIP: FY = [3.02, 2.42];

/** Le chemin d'une chenille, vu de côté : autour du barbotin, sous les galets, autour du galet avant. */
function trackPath(): { at: (s: number) => { f: number; y: number; a: number }; length: number } {
  const r = WHEEL_R + 0.03;
  const pts: FY[] = [];
  const arc = ([f, y]: FY, rad: number, from: number, to: number) => {
    for (let i = 0; i <= 10; i++) {
      const a = from + ((to - from) * i) / 10;
      pts.push([f + Math.cos(a) * rad, y + Math.sin(a) * rad]);
    }
  };
  const front = WHEELS[WHEELS.length - 1];
  // Dessus : du barbotin vers l'avant, avec un léger creux.
  arc(SPROCKET, SPROCKET_R + 0.03, Math.PI * 1.2, Math.PI * 0.52);
  pts.push([-1.0, 0.93], [0.4, 0.89]);
  arc(front, r, Math.PI * 0.5, -Math.PI * 0.42);
  pts.push([1.01, 0.09], [0.27, 0.09], [-0.47, 0.09], [-1.23, 0.09], [-1.5, 0.15]);
  const curve = new THREE.CatmullRomCurve3(pts.map(([f, y]) => new THREE.Vector3(f, y, 0)), true, 'catmullrom', 0.15);
  curve.arcLengthDivisions = 400;
  const length = curve.getLength();
  const N = 360;
  const table = Array.from({ length: N }, (_, i) => {
    const p = curve.getPointAt(i / N);
    const t = curve.getTangentAt(i / N);
    return { f: p.x, y: p.y, a: Math.atan2(t.y, t.x) };
  });
  return {
    length,
    at: (s) => {
      const k = ((((s / length) % 1) + 1) % 1) * N;
      const [i, u] = [Math.floor(k) % N, k % 1];
      const [p, q] = [table[i], table[(i + 1) % N]];
      const da = Math.atan2(Math.sin(q.a - p.a), Math.cos(q.a - p.a));
      return { f: p.f + (q.f - p.f) * u, y: p.y + (q.y - p.y) * u, a: p.a + da * u };
    },
  };
}

/** Une inscription peinte sur la carrosserie. */
function decal(text: string, color: string, w: number, h: number): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = Math.round((256 * h) / w);
  const c = canvas.getContext('2d');
  if (c) {
    c.fillStyle = color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `italic 900 ${canvas.height * 0.98}px system-ui, sans-serif`;
    c.fillText(text, 128, canvas.height * 0.54, 250);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 }));
}

// ---------- Les morceaux ----------

/** Le châssis, le pont arrière, le moteur et ses ouïes : tout ce qui ne bouge pas, hors cabine. */
function chassis(): Geo[] {
  const p = (g: Geo, hex: string) => painted(g, hex);
  const vents = both((s) => [
    p(side(curved([[-0.32, 1.06], [0.3, 1.02], [0.78, 1.1], [0.72, 1.55], [0.5, 1.78], [-0.1, 1.82], [-0.34, 1.6]]), s < 0 ? -1.22 : 0.82, s < 0 ? -0.82 : 1.22, { round: 0.05 }), BLACK),
    // Les ouïes, en lames penchées.
    ...Array.from({ length: 6 }, (_, i) => p(box(0.05, 0.5, 0.045, s * 1.235, 1.42, -0.2 + i * 0.16, 0.45), i % 2 ? DARK : GREY)),
    // Le capot rouge au-dessus.
    p(side([[-0.36, 1.78], [0.62, 1.72], [0.78, 1.9], [0.5, 2.02], [-0.05, 1.98]], s < 0 ? -1.24 : 0.62, s < 0 ? -0.62 : 1.24, { round: 0.04 }), RED),
    // L'aile au-dessus de la chenille, et la jupe arrière.
    p(side([[-2.25, 1.02], [2.2, 0.99], [2.28, 1.05], [0.9, 1.1], [-2.0, 1.14]], s < 0 ? -1.95 : 1.0, s < 0 ? -1.0 : 1.95, { round: 0.02 }), DARK),
    p(side([[-2.62, 1.0], [-2.2, 1.24], [-1.5, 1.42], [-1.4, 1.36], [-2.1, 1.12], [-2.55, 0.9]], s < 0 ? -2.0 : 0.98, s < 0 ? -0.98 : 2.0), GREY),
    // Main courante du plateau.
    p(bar([s * 1.05, 1.72, -0.5], [s * 1.05, 1.68, -1.9], 0.022), GREY),
    p(bar([s * 1.05, 1.68, -1.9], [s * 1.05, 1.4, -2.2], 0.022), GREY),
    ...[-0.6, -1.2, -1.8].map((f) => p(bar([s * 1.05, 1.42, f], [s * 1.05, 1.7, f], 0.018), GREY)),
    // Marchepied devant la chenille, et garde-boue.
    p(box(0.5, 0.05, 0.36, s * 1.5, 1.08, 1.5), GREY),
    p(box(0.5, 0.03, 0.05, s * 1.5, 1.11, 1.66), STEEL),
  ]);
  return [
    // La coque entre les chenilles.
    p(side([[-2.2, 0.42], [-2.35, 0.75], [-2.2, 1.1], [2.15, 1.1], [2.42, 0.85], [2.3, 0.45], [2.0, 0.36], [-1.9, 0.36]], -0.44, 0.44, { round: 0.03 }), DARK),
    p(side([[-2.25, 1.05], [2.3, 1.02], [2.35, 1.16], [-2.2, 1.2]], -1.0, 1.0), BLACK),
    // Le pont arrière.
    p(side([[-2.28, 1.12], [-0.3, 1.12], [-0.3, 1.62], [-1.5, 1.52], [-2.1, 1.34]], -1.02, 1.02, { round: 0.04 }), DARK),
    ...[-0.6, -1.0, -1.4].map((f, i) => p(box(1.9, 0.02, 0.26, 0, 1.62 - i * 0.04, f, 0.08), GREY)),
    ...vents,
    // Pot d'échappement et prise d'air, à droite derrière la cabine.
    p(bar([0.72, 1.9, 0.25], [0.72, 2.45, 0.25], 0.1, 0.1, 14), DARK),
    p(bar([0.72, 2.45, 0.25], [0.72, 2.72, 0.25], 0.06, 0.06, 12), STEEL),
    p(bar([0.72, 2.72, 0.25], [0.72, 2.8, 0.14], 0.062, 0.055, 12), STEEL),
    p(bar([-0.72, 1.9, 0.3], [-0.72, 2.3, 0.3], 0.13, 0.13, 14), BLACK),
    p(bar([-0.72, 2.3, 0.3], [-0.72, 2.36, 0.3], 0.16, 0.12, 14), DARK),
    // Perche arrière (feux de travail et antenne).
    p(bar([-0.95, 1.5, -1.55], [-0.95, 2.75, -1.68], 0.03), DARK),
    p(bar([0.95, 1.5, -1.55], [0.95, 2.75, -1.68], 0.03), DARK),
    p(bar([-0.95, 2.35, -1.64], [0.95, 2.35, -1.64], 0.025), DARK),
    p(bar([-0.95, 2.75, -1.68], [-0.95, 3.4, -1.72], 0.008, 0.004, 5), BLACK),
    // Attelage arrière.
    p(box(0.7, 0.45, 0.3, 0, 0.75, -2.4), BLACK),
  ];
}

/** Bras de poussée de la lame et vérins, dessinés à plat depuis leur charnière sur le châssis. */
const ARMS = { f: 1.95, y: 0.55, long: 1.82 };
function arms(): Geo[] {
  const p = (g: Geo, hex: string) => painted(g, hex);
  const end = ARMS.f + ARMS.long;
  return [
    ...both((s) => [
      p(bar([s * 0.62, 0.55, ARMS.f], [s * 0.5, 0.55, end - 0.1], 0.075), BLACK),
      p(bar([s * 0.3, 0.98, ARMS.f + 0.3], [s * 0.32, 0.84, ARMS.f + 0.95], 0.06), DARK),
      p(bar([s * 0.32, 0.84, ARMS.f + 0.95], [s * 0.34, 0.66, end], 0.034), STEEL),
      p(hose([[s * 0.2, 0.9, ARMS.f + 0.2], [s * 0.24, 1.14, ARMS.f + 0.8], [s * 0.3, 1.0, ARMS.f + 1.3], [s * 0.36, 0.72, end]]), BLACK),
      p(hose([[s * 0.14, 0.9, ARMS.f + 0.2], [s * 0.15, 1.08, ARMS.f + 0.7], [s * 0.18, 0.95, ARMS.f + 1.25], [s * 0.2, 0.7, end]]), BLACK),
    ]),
    p(bar([-0.5, 0.55, end - 0.1], [0.5, 0.55, end - 0.1], 0.07), DARK),
    p(bar([-0.6, 0.55, ARMS.f + 0.9], [0.6, 0.55, ARMS.f + 0.9], 0.05), DARK),
  ];
}

/** Les roues du train : galets et barbotin d'un côté. Elles tournent ensemble. */
function roller(r: number): Geo {
  const parts = [
    painted(wheel(r, 0.26, 0, 0, 0, 26), RUBBER),
    painted(wheel(r * 0.7, 0.285, 0, 0, 0, 22), GREY),
    painted(wheel(r * 0.3, 0.33, 0, 0, 0, 14), DARK),
    ...Array.from({ length: 6 }, (_, i) => {
      const a = (i * Math.PI) / 3;
      return painted(wheel(0.022, 0.3, 0, Math.sin(a) * r * 0.5, Math.cos(a) * r * 0.5, 7), STEEL);
    }),
  ];
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
}

function sprocket(): Geo {
  const parts = [painted(wheel(SPROCKET_R, 0.3, 0, 0, 0, 26), GREY), painted(wheel(SPROCKET_R * 0.45, 0.36, 0, 0, 0, 16), DARK)];
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    parts.push(painted(new THREE.BoxGeometry(0.34, 0.1, 0.06).translate(0, SPROCKET_R + 0.03, 0).rotateX(a), STEEL));
  }
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
}

/** Une barrette : un profil d'aluminium en travers de la chenille, avec ses crampons. */
function cleat(): Geo {
  const parts = [
    painted(new THREE.BoxGeometry(1.62, 0.035, 0.07).translate(0, 0.02, 0), '#423e3a'),
    painted(new THREE.CylinderGeometry(0.012, 0.045, 0.075, 4, 1).rotateY(Math.PI / 4).scale(14, 1, 1).translate(0.4, 0.07, 0), '#6d747b'),
    painted(new THREE.CylinderGeometry(0.012, 0.045, 0.075, 4, 1).rotateY(Math.PI / 4).scale(14, 1, 1).translate(-0.4, 0.07, 0), '#6d747b'),
    ...[-0.6, -0.2, 0.2, 0.6].map((x) => painted(new THREE.ConeGeometry(0.024, 0.06, 5).translate(x, 0.12, 0), STEEL)),
  ];
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
}

/** Les bandes de caoutchouc d'une chenille, le long de son chemin. */
function belts(path: ReturnType<typeof trackPath>): Geo[] {
  const out: Geo[] = [];
  for (const x of [-0.72, -0.48, -0.24, 0, 0.24, 0.48, 0.72]) {
    const row = (dx: number) =>
      Array.from({ length: 91 }, (_, i) => {
        const p = path.at((path.length * i) / 90);
        return new THREE.Vector3(x + dx, p.y, -p.f);
      });
    out.push(painted(sheet(row(-0.07), row(0.07)), RUBBER));
  }
  return out;
}

const CAB_X = 1.04;
/** La cabine vue de côté, sa porte vitrée et le pare-brise. */
const CAB: FY[] = [[0.72, 1.16], [2.28, 1.12], [2.44, 1.32], [2.42, 1.62], [2.18, 2.72], [2.08, 2.8], [0.86, 2.86], [0.68, 2.78], [0.62, 2.0]];
const DOOR: FY[] = [[1.02, 2.66], [2.02, 2.62], [2.24, 1.66], [2.06, 1.5], [1.02, 1.72]];

function cabFrame(): Geo[] {
  const p = (g: Geo, hex: string) => painted(g, hex);
  return [
    ...both((s) => [
      p(side(CAB, s < 0 ? -CAB_X - 0.05 : CAB_X - 0.03, s < 0 ? -CAB_X + 0.03 : CAB_X + 0.05, { holes: [DOOR], round: 0.02 }), RED),
      // Le bas de porte noir, la poignée et les joints.
      p(side([[1.0, 1.7], [2.05, 1.48], [2.22, 1.62], [2.24, 1.4], [2.1, 1.24], [1.0, 1.3]], s < 0 ? -CAB_X - 0.065 : CAB_X, s < 0 ? -CAB_X : CAB_X + 0.065), DEEP_RED),
      p(box(0.03, 0.035, 0.2, s * (CAB_X + 0.08), 1.62, 1.2), BLACK),
      p(bar([s * (CAB_X + 0.055), 2.66, 1.44], [s * (CAB_X + 0.055), 1.6, 1.5], 0.018), BLACK),
      // Montant avant.
      p(bar([s * (CAB_X - 0.02), 2.74, 2.16], [s * (CAB_X - 0.02), 1.62, 2.42], 0.04), BLACK),
      // Rétroviseur sur son bras.
      p(bar([s * CAB_X, 2.62, 2.18], [s * 1.36, 2.6, 2.46], 0.018), BLACK),
      p(bar([s * 1.36, 2.6, 2.46], [s * 1.36, 2.0, 2.5], 0.018), BLACK),
      p(bar([s * CAB_X, 1.86, 2.4], [s * 1.36, 2.0, 2.5], 0.018), BLACK),
      p(box(0.2, 0.36, 0.09, s * 1.38, 2.38, 2.48), BLACK),
      p(box(0.17, 0.16, 0.08, s * 1.38, 2.1, 2.5), BLACK),
      // Essuie-glace.
      p(bar([s * 0.35, 1.62, 2.46], [s * 0.62, 2.35, 2.31], 0.012), BLACK),
    ]),
    // Le toit, son bandeau noir et le nez rouge sous le pare-brise.
    p(side([[0.7, 2.76], [2.14, 2.7], [2.2, 2.76], [2.06, 2.86], [0.84, 2.92], [0.68, 2.86]], -CAB_X + 0.02, CAB_X - 0.02, { round: 0.03 }), RED),
    p(side([[1.9, 2.68], [2.26, 2.62], [2.3, 2.72], [2.18, 2.83], [1.9, 2.86]], -0.98, 0.98, { round: 0.03 }), BLACK),
    p(side([[2.2, 1.1], [2.46, 1.14], [2.52, 1.34], [2.46, 1.6], [2.36, 1.62], [2.3, 1.2]], -CAB_X, CAB_X, { round: 0.03 }), RED),
    p(box(1.5, 0.12, 0.03, 0, 1.36, 2.53), BLACK),
    // Le dos de la cabine, sous la lunette.
    p(box(CAB_X * 2, 0.9, 0.06, 0, 1.62, 0.7), RED),
    p(box(CAB_X * 2, 0.16, 0.06, 0, 2.76, 0.74), RED),
    // Barre de toit et supports de projecteurs.
    p(box(0.62, 0.17, 0.1, -0.6, 2.93, 2.0), BLACK),
    p(box(0.62, 0.17, 0.1, 0.6, 2.93, 2.0), BLACK),
  ];
}

/** La planche de bord, le plancher et l'écran : on les voit aussi depuis la place du conducteur. */
function dash(): Geo[] {
  const p = (g: Geo, hex: string) => painted(g, hex);
  return [
    p(box(1.95, 0.05, 1.5, 0, 1.2, 1.5), DARK),
    p(side([[2.05, 1.22], [2.38, 1.25], [2.44, 1.64], [2.2, 1.69], [2.02, 1.5]], -1.0, 1.0, { round: 0.03 }), BLACK),
    p(box(0.24, 0.16, 0.03, 0.16, 1.8, 2.02, 0.35), BLACK),
    p(box(0.21, 0.13, 0.008, 0.16, 1.805, 2.003, 0.35), '#2f8fd0'),
    p(bar([0.16, 1.6, 2.1], [0.16, 1.76, 2.05], 0.018), BLACK),
    p(new THREE.TorusGeometry(0.17, 0.016, 7, 20).rotateX(-1.0).translate(-0.3, 1.76, -1.88), BLACK),
    p(bar([-0.3, 1.5, 2.1], [-0.3, 1.76, 1.88], 0.025), BLACK),
  ];
}

/** L'intérieur : sièges, accoudoir et manette ; et le conducteur. */
function cabin(): Geo[] {
  const p = (g: Geo, hex: string) => painted(g, hex);
  const x = -0.3;
  return [
    // Sièges : conducteur, puis passager plus petit.
    p(box(0.5, 0.14, 0.5, x, 1.52, 1.25), DARK),
    p(box(0.48, 0.66, 0.13, x, 1.88, 0.96, -0.14), DARK),
    p(box(0.26, 0.17, 0.1, x, 2.3, 0.9), DARK),
    p(box(0.34, 0.26, 0.4, x, 1.34, 1.25), BLACK),
    p(box(0.42, 0.12, 0.4, 0.5, 1.5, 1.15), DARK),
    p(box(0.4, 0.55, 0.1, 0.5, 1.82, 0.94, -0.1), DARK),
    // Accoudoir, manette de lame et écran.
    p(box(0.14, 0.07, 0.46, x + 0.36, 1.76, 1.36), BLACK),
    p(bar([x + 0.36, 1.78, 1.52], [x + 0.35, 1.94, 1.54], 0.024, 0.03), GREY),
    // Le conducteur : veste orange, pantalon sombre, bonnet.
    p(new THREE.CapsuleGeometry(0.17, 0.32, 5, 12).scale(1.12, 1, 0.8).rotateX(0.1).translate(x, 1.92, -1.1), '#ff7a1a'),
    p(box(0.4, 0.045, 0.27, x, 1.98, 1.11, -0.1), '#dfe5ea'),
    p(new THREE.SphereGeometry(0.105, 16, 12).scale(0.9, 1.1, 1).translate(x, 2.32, -1.14), '#d9a07c'),
    p(new THREE.SphereGeometry(0.118, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52).translate(x, 2.345, -1.13), '#22334d'),
    p(new THREE.SphereGeometry(0.03, 8, 6).translate(x, 2.47, -1.12), '#dfe5ea'),
    p(box(0.17, 0.045, 0.03, x, 2.335, 1.24), BLACK),
    ...[-1, 1].flatMap((s) => [
      p(bar([x + s * 0.21, 2.06, 1.1], [x + s * 0.25, 1.82, 1.28], 0.058, 0.05), '#ff7a1a'),
      p(bar([x + s * 0.25, 1.82, 1.28], s < 0 ? [x - 0.15, 1.82, 1.74] : [x + 0.36, 1.9, 1.5], 0.05, 0.038), '#ff7a1a'),
      p(new THREE.SphereGeometry(0.045, 8, 7).translate(s < 0 ? x - 0.15 : x + 0.36, s < 0 ? 1.83 : 1.92, s < 0 ? -1.78 : -1.53), BLACK),
      p(bar([x + s * 0.1, 1.62, 1.2], [x + s * 0.13, 1.6, 1.66], 0.085, 0.07), '#22262c'),
      p(bar([x + s * 0.13, 1.6, 1.66], [x + s * 0.13, 1.28, 1.86], 0.065, 0.05), '#22262c'),
      p(box(0.11, 0.09, 0.28, x + s * 0.13, 1.27, 1.93), BLACK),
    ]),
  ];
}

/** Les vitres, légèrement teintées. */
function windows(): Geo {
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => sheet([a, b], [d, c]);
  const V = (x: number, y: number, f: number) => new THREE.Vector3(x, y, -f);
  const parts = [
    ...both((s) => [side(DOOR.map(([f, y]): FY => [f, y]), s < 0 ? -CAB_X - 0.012 : CAB_X, s < 0 ? -CAB_X : CAB_X + 0.012)]),
    quad(V(-CAB_X + 0.04, 2.7, 2.2), V(CAB_X - 0.04, 2.7, 2.2), V(CAB_X - 0.04, 1.62, 2.46), V(-CAB_X + 0.04, 1.62, 2.46)),
    quad(V(-CAB_X + 0.06, 2.7, 0.72), V(CAB_X - 0.06, 2.7, 0.72), V(CAB_X - 0.06, 2.06, 0.68), V(-CAB_X + 0.06, 2.06, 0.68)),
  ];
  return mergeGeometries(parts.map((g) => {
    const o = g.index ? g.toNonIndexed() : g;
    o.deleteAttribute('uv');
    return o;
  }))!;
}

/** La tourelle du treuil : carter rouge, tambour, flèche ajourée et poulie. */
function turret(): Geo[] {
  const p = (g: Geo, hex: string) => painted(g, hex);
  const [tf, ty] = TURRET;
  // Les contours sont dans le repère de la machine, puis ramenés à l'axe de la tourelle.
  const back = (g: Geo) => g.translate(0, -ty, tf);
  const boom: FY[] = [[-0.98, 3.02], [-0.55, 3.3], [0.2, 3.38], [1.3, 3.32], [2.1, 3.12], [2.72, 2.76], [3.08, 2.46], [2.98, 2.32], [2.86, 2.34], [2.5, 2.62], [1.95, 2.92], [1.2, 3.08], [0.3, 3.12], [-0.02, 3.04], [-0.12, 2.82], [-0.5, 2.8]];
  return [
    p(new THREE.CylinderGeometry(0.62, 0.72, 0.2, 28).translate(0, -0.12, 0), DARK),
    p(back(side(curved([[-1.52, 2.84], [-1.18, 3.02], [-0.6, 2.96], [-0.1, 2.86], [0.02, 2.5], [-0.1, 2.02], [-0.5, 1.9], [-1.1, 1.92], [-1.36, 2.3]], 46), -0.56, 0.56, { round: 0.13 })), RED),
    // Le tambour et le câble enroulé, visibles à l'arrière et sur le flanc.
    ...both((s) => [p(back(wheel(0.25, 0.05, s * 0.6, 2.36, -0.74, 28)), DEEP_RED), p(back(wheel(0.1, 0.09, s * 0.62, 2.36, -0.74, 16)), GREY)]),
    p(back(wheel(0.3, 0.7, 0, 2.55, -1.22, 26)), STEEL),
    p(back(wheel(0.36, 0.05, -0.36, 2.55, -1.22, 26)), BLACK),
    p(back(wheel(0.36, 0.05, 0.36, 2.55, -1.22, 26)), BLACK),
    p(back(box(0.5, 0.3, 0.25, 0, 2.12, -1.36)), GREY),
    // La flèche : deux tôles ajourées réunies par des entretoises.
    ...both((s) => [
      p(back(side(boom, s < 0 ? -0.17 : 0.1, s < 0 ? -0.1 : 0.17, { round: 0.012, holes: [[[-0.42, 3.12], [-0.02, 3.24], [-0.1, 2.96], [-0.4, 2.92]], [[0.42, 3.27], [1.3, 3.22], [1.55, 3.12], [1.2, 3.14], [0.45, 3.18]]] })), RED),
      p(back(bar([s * 0.3, 2.4, -0.3], [s * 0.16, 3.05, 0.1], 0.05)), DARK),
    ]),
    p(back(side([[-0.55, 3.24], [0.2, 3.36], [1.3, 3.3], [2.1, 3.1], [2.72, 2.74], [2.68, 2.7], [2.05, 3.06], [1.3, 3.27], [0.2, 3.33], [-0.5, 3.2]], -0.11, 0.11)), DEEP_RED),
    // Vérins de flèche, feux et poulie au bout.
    p(back(bar([0, 2.85, -0.05], [0, 3.1, 0.75], 0.045)), STEEL),
    p(back(wheel(0.17, 0.09, 0, TIP[1] + 0.06, TIP[0] - 0.08, 22)), GREY),
    p(back(wheel(0.06, 0.24, 0, TIP[1] + 0.06, TIP[0] - 0.08, 12)), BLACK),
    p(back(box(0.12, 0.1, 0.1, 0.24, 2.98, 2.5)), BLACK),
    p(back(new THREE.TorusGeometry(0.055, 0.016, 7, 16).rotateY(Math.PI / 2).translate(0, TIP[1] - 0.13, -TIP[0])), ORANGE),
  ];
}

/** Le pli entre la lame et ses oreilles, devant son dos (m). */
const HINGE = 0.2;

/**
 * Un panneau creux de la lame, de `from` à `to` (m, vers la droite), avec sa grille et son couteau.
 * Repère : f = 0 au dos de la lame, y = 0 au couteau. `low` : de combien la grille descend au bout.
 */
function bladePanel(from: number, to: number, low: (x: number) => number, ribs: number[]): Geo[] {
  const p = (g: Geo, hex: string) => painted(g, hex);
  const PROFILE: FY[] = [[0.3, 0], [0.2, 0.1], [0.14, 0.26], [0.12, 0.44], [0.16, 0.62], [0.27, 0.8]];
  const xs = [from, to];
  const out: Geo[] = [];
  const line = (y: number, f: number, back = 0) => xs.map((x) => new THREE.Vector3(x, y, -(f - back)));
  for (let i = 1; i < PROFILE.length; i++) {
    const [a, b] = [PROFILE[i - 1], PROFILE[i]];
    out.push(p(sheet(line(a[1], a[0]), line(b[1], b[0])), i % 2 ? '#393532' : '#443f3b'));
    // Le dos, un peu en arrière.
    out.push(p(sheet(line(b[1], b[0], 0.09), line(a[1], a[0], 0.09)), BLACK));
  }
  out.push(p(sheet(line(0.8, 0.27, 0.09), line(0.8, 0.27)), GREY), p(sheet(line(0, 0.3), line(0, 0.3, 0.09)), BLACK));
  // Le couteau et ses dents.
  out.push(p(bar([from, 0.03, 0.31], [to, 0.03, 0.31], 0.035, 0.035, 5), STEEL));
  for (let x = from + 0.1; x < to; x += 0.17) out.push(p(new THREE.ConeGeometry(0.03, 0.09, 4).rotateX(Math.PI).translate(x, -0.03, -0.31), STEEL));
  // Les joues et nervures.
  for (const x of [from, ...ribs, to]) out.push(p(box(0.04, 0.78, 0.14, x, 0.42, 0.1), BLACK));
  // La grille au-dessus : on voit le pied de la lame au travers.
  const top = (x: number) => 1.2 - low(x);
  out.push(p(bar([from, top(from), 0.42], [to, top(to), 0.42], 0.028, 0.028, 6), BLACK));
  out.push(p(bar([from, 1.0 - low(from) * 0.5, 0.35], [to, 1.0 - low(to) * 0.5, 0.35], 0.012, 0.012, 5), DARK));
  const n = Math.round((to - from) / 0.115);
  for (let i = 0; i <= n; i++) {
    const x = from + ((to - from) * i) / n;
    out.push(p(bar([x, 0.79, 0.27], [x, top(x), 0.42], i % n === 0 || Math.abs(x) < 0.05 ? 0.026 : 0.011, undefined, 5), BLACK));
  }
  return out;
}

/** Le milieu de la lame, avec son tablier, ses vérins et sa rotule. */
function blade(): Geo[] {
  const p = (g: Geo, hex: string) => painted(g, hex);
  return [
    ...bladePanel(-PANEL.mid, PANEL.mid, () => 0, [-0.5, 0.5]),
    p(box(1.7, 0.5, 0.12, 0, 0.42, -0.16), DARK),
    p(new THREE.SphereGeometry(0.17, 14, 10).translate(0, 0.42, 0.3), GREY),
    ...both((s) => [
      p(bar([s * 0.35, 0.72, -0.22], [s * 1.36, 0.62, -0.06], 0.045), DARK),
      p(hose([[s * 0.2, 0.6, -0.35], [s * 0.5, 1.02, -0.2], [s * 0.95, 0.85, -0.12], [s * 1.2, 0.66, -0.08]]), BLACK),
      // L'axe de l'oreille.
      p(bar([s * PANEL.mid, 0.02, HINGE], [s * PANEL.mid, 0.86, HINGE], 0.05), STEEL),
    ]),
  ];
}

/** Une oreille (`s` : −1 à gauche, 1 à droite), dessinée depuis son axe. */
function ear(s: number): Geo[] {
  const low = (x: number) => (Math.abs(x) / PANEL.ear) * 0.34;
  const parts = s < 0 ? bladePanel(-PANEL.ear, 0, low, []) : bladePanel(0, PANEL.ear, low, []);
  parts.push(painted(bar([s * 0.05, 0.6, 0.0], [s * 0.52, 0.56, 0.06], 0.03), STEEL), painted(box(0.12, 0.16, 0.08, s * 0.55, 0.56, 0.07), DARK));
  // Le bout, peint : on le voit bien depuis la cabine.
  parts.push(painted(box(0.05, 0.86, 0.2, s * PANEL.ear, 0.44, 0.2), ORANGE));
  return parts.map((g) => g.translate(0, 0, HINGE));
}

/** La fraise : bras, carter articulé en deux moitiés, bavette et finisseurs. */
function tiller(): Geo[] {
  const p = (g: Geo, hex: string) => painted(g, hex);
  const out: Geo[] = [
    p(bar([0, 0.8, -2.3], [0, 0.62, -3.15], 0.09), BLACK),
    ...both((s) => [p(bar([s * 0.4, 1.0, -2.3], [s * 0.3, 0.72, -3.2], 0.05), STEEL), p(bar([s * 0.55, 0.62, -2.35], [s * 1.0, 0.5, -3.3], 0.055), BLACK), p(hose([[s * 0.15, 1.0, -2.4], [s * 0.3, 1.25, -2.8], [s * 0.55, 0.85, -3.3]]), BLACK)]),
    p(box(0.5, 0.4, 0.3, 0, 0.6, -3.25), GREY),
  ];
  for (const s of [-1, 1]) {
    const [a, b] = s < 0 ? [-2.74, -0.05] : [0.05, 2.74];
    // Le carter, ouvert vers le bas, et le couvercle de la bavette.
    out.push(
      p(side(curved([[-3.72, 0.2], [-3.66, 0.42], [-3.4, 0.55], [-3.12, 0.42], [-3.06, 0.18], [-3.12, 0.36], [-3.4, 0.47], [-3.62, 0.36]], 32), a, b), DARK),
      p(side([[-3.66, 0.4], [-3.98, 0.24], [-4.3, 0.08], [-4.32, 0.05], [-3.98, 0.2], [-3.68, 0.32]], a, b), BLACK),
      p(box(0.05, 0.45, 0.8, s * 2.76, 0.3, -3.4), GREY),
      p(bar([s * 0.35, 0.62, -3.28], [s * 2.2, 0.58, -3.3], 0.045), GREY),
      p(bar([s * 2.2, 0.58, -3.3], [s * 2.2, 0.45, -3.6], 0.03), STEEL),
    );
    // Les finisseurs : des peignes souples qui dessinent les rainures.
    for (let x = a + 0.05; x < b; x += 0.14) out.push(p(box(0.075, 0.025, 0.42, x, 0.045, -4.45, 0.06), RUBBER));
  }
  return out;
}

/** L'arbre de fraise et ses dents : il tourne vite quand elle travaille. */
function shaft(): Geo[] {
  const parts: Geo[] = [painted(wheel(0.09, 5.4, 0, 0, 0, 14), STEEL)];
  for (let i = 0, x = -2.62; x <= 2.62; x += 0.09, i++) {
    const a = i * 0.9;
    parts.push(painted(new THREE.BoxGeometry(0.025, 0.1, 0.05).translate(x, 0.13, 0).rotateX(a), '#c3c9cf'));
  }
  return parts;
}

/** Une lampe ronde tournée vers l'avant ou l'arrière. */
const lamp = (x: number, y: number, f: number, r: number, back = false) => new THREE.CircleGeometry(r, 14).rotateY(back ? 0 : Math.PI).translate(x, y, -f);

/** Le tas de neige devant la lame : une langue plus épaisse au milieu, à l'échelle 1 pour une lame pleine. */
function heap(): Geo {
  const pos: number[] = [];
  const idx: number[] = [];
  const [N, M] = [36, 14];
  for (let i = 0; i <= N; i++)
    for (let j = 0; j <= M; j++) {
      const u = -1 + (2 * i) / N;
      const t = j / M;
      const wide = Math.max(0, 1 - Math.abs(u) ** 3) ** 0.6;
      const lump = 1 + 0.05 * Math.sin(u * 9 + t * 4) + 0.05 * Math.sin(u * 17 - t * 9);
      const ahead = Math.abs(u) > 0.63 ? ((Math.abs(u) - 0.63) / 0.37) * 0.42 : 0;
      pos.push(u * 2.28, Math.max(-0.05, 0.92 * wide * (1 - t) ** 1.25 * lump), -(0.24 + ahead * (1 - t) + t * 1.75 * wide));
      if (i < N && j < M) {
        const a = i * (M + 1) + j;
        const b = a + M + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------- La machine entière ----------

/** Un groupe tenu par une charnière (f, y) : on le tourne autour d'elle. */
function hinged(parts: THREE.Object3D[], f: number, y: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(0, y, -f);
  for (const o of parts) {
    o.position.add(new THREE.Vector3(0, -y, f));
    g.add(o);
  }
  return g;
}

export class GroomerModel {
  readonly root = new THREE.Group();
  /** Ce qu'on voit depuis l'intérieur (caméra dans la cabine) : tout sauf le conducteur et son siège. */
  private cabin: THREE.Mesh;
  private panes: THREE.Mesh;
  private blade = new THREE.Group();
  /** Les oreilles de la lame, chacune sur son axe : gauche, droite. */
  private ears: THREE.Mesh[] = [];
  private arms: THREE.Group;
  private tillerArm: THREE.Group;
  private shaft: THREE.Mesh;
  private turret = new THREE.Group();
  private heap: THREE.Mesh;
  private cleats: THREE.InstancedMesh;
  private rollers: THREE.InstancedMesh;
  private sprockets: THREE.InstancedMesh;
  private path = trackPath();
  private lamps: THREE.MeshBasicMaterial[] = [];
  private beacons: THREE.MeshBasicMaterial;
  private halo: THREE.Sprite[] = [];
  private aim = 0;
  private clock = 0;
  /** Chemin de chaque chenille (m) : elles ne tournent pas à la même vitesse dans un virage. */
  private run: [number, number] = [0, 0];

  constructor() {
    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.12 });
    const dull = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.2, side: THREE.DoubleSide });
    const glass = new THREE.MeshStandardMaterial({ color: '#1b2732', transparent: true, opacity: 0.38, roughness: 0.04, metalness: 0.5, side: THREE.DoubleSide, depthWrite: false });
    this.root.add(merged(chassis(), dull), merged(cabFrame(), paint), merged(dash(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 })), (this.cabin = merged(cabin(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }))));
    this.panes = new THREE.Mesh(windows(), glass);
    this.panes.renderOrder = 2;
    this.root.add(this.panes);
    for (const s of [-1, 1]) {
      const n = decal('600', '#ffffff', 0.62, 0.3);
      n.position.set(s * (CAB_X + 0.06), 1.98, -0.84);
      n.rotation.set(0, (s * Math.PI) / 2, 0);
      n.rotateZ(s * -1.35);
      this.root.add(n);
      const t = decal('TREUIL', '#ffffff', 0.66, 0.17);
      t.position.set(s * 0.572, 0.84, 0.06);
      t.rotation.y = (s * Math.PI) / 2;
      this.turret.add(t);
    }

    // Les chenilles.
    this.root.add(...[-1, 1].map((s) => {
      const m = merged(belts(this.path), dull);
      m.position.x = s * MACHINE.gauge;
      return m;
    }));
    const n = Math.round(this.path.length / 0.165);
    this.cleats = new THREE.InstancedMesh(cleat(), dull, n * 2);
    this.rollers = new THREE.InstancedMesh(roller(WHEEL_R), dull, WHEELS.length * 4);
    this.sprockets = new THREE.InstancedMesh(sprocket(), dull, 4);
    for (const m of [this.cleats, this.rollers, this.sprockets]) {
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.root.add(m);
    }

    // Le treuil.
    this.turret.add(merged(turret(), paint));
    this.turret.position.set(0, TURRET[1], -TURRET[0]);
    this.root.add(this.turret);

    // La lame et son tas de neige.
    this.blade.rotation.order = 'YXZ';
    this.blade.add(merged(blade(), dull));
    for (const s of [-1, 1]) {
      const e = merged(ear(s), dull);
      e.position.set(s * PANEL.mid, 0, -HINGE);
      this.ears.push(e);
      this.blade.add(e);
    }
    this.heap = new THREE.Mesh(heap(), new THREE.MeshLambertMaterial({ color: '#f2f6fd', side: THREE.DoubleSide }));
    this.heap.castShadow = this.heap.receiveShadow = true;
    this.blade.add(this.heap);
    this.arms = hinged([merged(arms(), dull)], ARMS.f, ARMS.y);
    this.root.add(this.blade, this.arms);

    // La fraise.
    this.shaft = merged(shaft(), dull);
    this.shaft.position.set(0, 0.26, 3.38);
    this.tillerArm = hinged([merged(tiller(), dull), this.shaft], -2.35, 0.8);
    this.root.add(this.tillerArm);

    // Les projecteurs et les gyrophares.
    const light = (geos: Geo[], hex: string) => {
      const m = new THREE.MeshBasicMaterial({ color: hex, toneMapped: false });
      this.lamps.push(m);
      return new THREE.Mesh(mergeGeometries(geos)!, m);
    };
    this.root.add(
      light([-0.78, -0.6, -0.42, 0.42, 0.6, 0.78].map((x) => lamp(x, 2.93, 2.056, 0.062)), '#fffbe8'),
      light([-0.86, 0.86].flatMap((x) => [lamp(x, 1.36, 2.55, 0.06), lamp(x * 0.8, 1.36, 2.55, 0.06)]), '#fffbe8'),
      light([-0.8, -0.3, 0.3, 0.8].map((x) => lamp(x, 2.35, -1.67, 0.06, true)), '#fff3d6'),
      light([-0.98, 0.98].map((x) => lamp(x, 1.3, -2.33, 0.05, true)), '#ff2a1a'),
    );
    this.beacons = new THREE.MeshBasicMaterial({ color: ORANGE, toneMapped: false });
    this.root.add(new THREE.Mesh(mergeGeometries([-0.86, 0.86].map((x) => new THREE.CylinderGeometry(0.06, 0.07, 0.13, 14).translate(x, 2.97, -1.2)))!, this.beacons));
    for (const x of [-0.86, 0.86]) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(), color: '#ff9a2a', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      s.position.set(x, 2.99, -1.2);
      s.scale.setScalar(0.9);
      this.halo.push(s);
      this.root.add(s);
    }
  }

  /** Vue depuis la cabine : le conducteur disparaît (c'est nous), et les vitres ne voilent pas la vue. */
  set inside(on: boolean) {
    // La flèche du treuil, au repos, pend devant le pare-brise : on ne la garde pas dans la vue de cabine.
    this.cabin.visible = this.panes.visible = this.turret.visible = !on;
  }

  /** L'œil du conducteur, et le bout de la flèche, dans le repère du jeu (three.js). */
  eye(out: THREE.Vector3): THREE.Vector3 {
    return this.root.localToWorld(out.set(-0.3, 2.34, -1.62));
  }

  tip(out: THREE.Vector3): THREE.Vector3 {
    return this.turret.localToWorld(out.set(0, TIP[1] - 0.12 - TURRET[1], -(TIP[0] - TURRET[0])));
  }

  /** Remet la machine en place d'après ses mesures du moment. */
  update(s: Groomer, dt: number): void {
    this.clock += dt;
    this.root.position.set(s.x, s.z, -s.y);
    // Cap, puis cabrage, puis dévers.
    this.root.rotation.set(s.pitch, -s.heading, s.roll, 'YXZ');

    // Chaque chenille avance selon son côté du virage.
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1);
    const v = new THREE.Vector3();
    const half = this.cleats.count / 2;
    [-1, 1].forEach((k, i) => {
      this.run[i] += (s.speed - k * s.spin * MACHINE.gauge) * dt;
      const x = k * MACHINE.gauge;
      for (let n = 0; n < half; n++) {
        // En marche avant, le bas de la chenille recule sous la machine : le dessus avance.
        const p = this.path.at((n * this.path.length) / half + this.run[i]);
        q.setFromEuler(e.set(p.a, 0, 0));
        this.cleats.setMatrixAt(i * half + n, m.compose(v.set(x, p.y, -p.f), q, one));
      }
      q.setFromEuler(e.set(-this.run[i] / WHEEL_R, 0, 0));
      WHEELS.forEach(([f, y], n) => {
        // Des galets doubles, de part et d'autre du milieu de la chenille.
        for (const d of [0, 1]) this.rollers.setMatrixAt((i * WHEELS.length + n) * 2 + d, m.compose(v.set(x + (d ? 0.55 : -0.5) * 1, y, -f), q, one));
      });
      q.setFromEuler(e.set(-this.run[i] / SPROCKET_R, 0, 0));
      for (const d of [0, 1]) this.sprockets.setMatrixAt(i * 2 + d, m.compose(v.set(x + (d ? 0.5 : -0.45), SPROCKET[1], -SPROCKET[0]), q, one));
    });
    this.cleats.instanceMatrix.needsUpdate = this.rollers.instanceMatrix.needsUpdate = this.sprockets.instanceMatrix.needsUpdate = true;

    // La lame : posée à sa hauteur, un peu relevée du nez quand elle est haute.
    const up = Math.min(1, s.blade / BLADE.up);
    this.blade.position.set(0, Math.max(0.02, s.blade), -(MACHINE.blade.at - 0.32));
    // Penchée vers l'avant par le gavage, tournée par l'orientation ; les oreilles sur leur axe.
    this.blade.rotation.set(up * 0.12 - s.now.bite * 0.24, -s.now.angle, 0);
    this.ears[0].rotation.y = -s.now.left * PANEL.fold;
    this.ears[1].rotation.y = s.now.right * PANEL.fold;
    this.arms.rotation.x = Math.atan2(this.blade.position.y + 0.42 - ARMS.y, ARMS.long);
    const full = Math.cbrt(Math.min(1, s.load / MACHINE.blade.holds));
    this.heap.visible = s.load > 0.15;
    // Le tas s'élargit avec les oreilles, et glisse du côté où la neige file.
    const [l, r] = [reachOf(s.now.left), reachOf(s.now.right)];
    this.heap.scale.set(((0.55 + full * 0.45) * (l + r)) / 4.6, full, 0.35 + full * 0.65);
    this.heap.position.x = (r - l) / 2 + Math.sin(s.now.angle) * 1.1 * (1.2 - full * 0.6);

    // La fraise descend au sol, ou se relève.
    this.tillerArm.rotation.x += ((s.tilling || (s.tiller && Math.abs(s.speed) < 0.2) ? 0 : -0.26) - this.tillerArm.rotation.x) * Math.min(1, dt * 4);
    if (s.tilling) this.shaft.rotation.x -= dt * 22;

    // La tourelle suit l'ancrage ; sans câble, la flèche revient au repos, vers l'avant.
    let want = 0;
    if (s.rope) want = Math.atan2(s.rope.x - s.x, s.rope.y - s.y) - s.heading;
    const d = Math.atan2(Math.sin(want - this.aim), Math.cos(want - this.aim));
    this.aim += Math.max(-1.6 * dt, Math.min(1.6 * dt, d));
    this.turret.rotation.y = -this.aim;

    // Les gyrophares battent.
    const beat = Math.max(0, Math.sin(this.clock * 7)) ** 3;
    this.beacons.color.setRGB(0.6 + beat * 0.9, 0.26 + beat * 0.35, 0.02);
    for (const h of this.halo) h.material.opacity = beat * 0.75;
  }

  /** Vers où pointe la flèche (radians par rapport au nez) : pour savoir quand accrocher le câble. */
  get boom(): number {
    return this.aim;
  }

  dispose(): void {
    this.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
  }
}

let halo: THREE.Texture | undefined;
/** Un halo de lumière doux. */
export function glow(): THREE.Texture {
  if (halo) return halo;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  if (x) {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
  }
  return (halo = new THREE.CanvasTexture(c));
}
