/**
 * Le personnage du jeu : un grand skieur (près de 2 m avec casque et chaussures) ou un
 * snowboardeur, aux proportions d'un adulte.
 *
 * Son corps n'est pas un empilement de pièces : la veste, les manches et le pantalon sont des
 * surfaces continues, retendues à chaque image sur un squelette (bassin, dos, genoux, coudes).
 * Les pieds restent sur les skis et les mains où l'on veut : genoux et coudes en découlent.
 *
 * Les postures suivent la technique enseignée en école de ski : skis parallèles, jambes
 * inclinées dans le virage et buste qui reste droit, tourné vers la pente ; on se grandit entre
 * deux virages en plantant le bâton, on fléchit dans la courbe ; chasse-neige à petite vitesse ;
 * pas de patineur pour avancer sur le plat.
 *
 * Repère du personnage : X à droite, Y perpendiculaire à la neige, −Z vers l'avant.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Grab, SKATE_MAX } from './physics';
import { skateBody, skateLeg, type SkateLeg } from './skate';

/** Ce que porte le joueur : skis ou snowboard, et les couleurs de sa tenue. */
export interface SkierLook {
  /** true : snowboard ; false : skis. */
  board: boolean;
  jacket: string;
  pants: string;
  helmet: string;
  /** Couleur des skis ou de la planche. */
  skis: string;
}

export const DEFAULT_LOOK: SkierLook = { board: false, jacket: '#d62828', pants: '#1d2a44', helmet: '#f5f5f5', skis: '#ffb000' };

/** Échelle de tout le personnage : un skieur de taille moyenne (1,70 m environ, casque compris). */
const SCALE = 0.92;

/** Mesures du squelette, avant agrandissement (m). */
export const BODY = {
  /** Cheville au-dessus de la neige (ski, fixation, semelle). */
  ankle: 0.15,
  shin: 0.45,
  thigh: 0.46,
  /** Hanches d'un skieur debout, jambes souples. */
  hip: 0.99,
  /** Écart de chaque hanche au milieu du bassin. */
  hipHalf: 0.095,
  /** Des hanches à la base du cou, et aux épaules. */
  spine: 0.54,
  shoulder: 0.455,
  shoulderHalf: 0.195,
  upperArm: 0.3,
  foreArm: 0.27,
  /** De la base du cou au centre de la tête, et du centre de la tête au sommet du casque. */
  head: 0.165,
  helmet: 0.15,
} as const;

/** Taille du personnage debout, casque et chaussures compris (m). */
export const SKIER_HEIGHT = (BODY.hip + BODY.spine + BODY.head + BODY.helmet) * SCALE;

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const X = V(1, 0, 0);
const Y = V(0, 1, 0);

/**
 * Articulation du milieu (genou, coude) d'un membre de deux os `la` et `lb` qui va de `a` vers
 * `c`, pliée du côté de `hint`. Si `c` est trop loin, le membre se tend vers lui : `end` donne
 * le bout réellement atteint.
 */
export function solveLimb(a: THREE.Vector3, c: THREE.Vector3, la: number, lb: number, hint: THREE.Vector3): { mid: THREE.Vector3; end: THREE.Vector3; axis: THREE.Vector3 } {
  const dir = c.clone().sub(a);
  const want = dir.length() || 1e-4;
  dir.divideScalar(want);
  const d = clamp(want, Math.abs(la - lb) + 0.02, la + lb - 0.004);
  const bend = hint.clone().addScaledVector(dir, -hint.dot(dir));
  if (bend.lengthSq() < 1e-6) bend.set(0, 0, -1).addScaledVector(dir, dir.z);
  bend.normalize();
  const along = (la * la + d * d - lb * lb) / (2 * d);
  const out = Math.sqrt(Math.max(0, la * la - along * along));
  return {
    mid: a.clone().addScaledVector(dir, along).addScaledVector(bend, out),
    end: a.clone().addScaledVector(dir, d),
    axis: new THREE.Vector3().crossVectors(dir, bend).normalize(),
  };
}

/** Un anneau d'une surface : position le long du membre (0 à 1), demi-largeur, demi-épaisseur, couleur. */
type Ring = [at: number, rx: number, rz: number, color: string, ox?: number];

/** Une surface souple (manche, jambe de pantalon, veste) tendue sur une ligne qui se plie. */
class Sleeve {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private nor: Float32Array;
  private geo = new THREE.BufferGeometry();
  private centers: THREE.Vector3[];
  private t = V();
  private b = V();
  private a = V();

  constructor(
    readonly rings: Ring[],
    mat: THREE.Material,
    private segs = 18,
    /** Couleur selon l'angle (0 à 1, 0 à droite, 0,25 devant ou derrière) : bandes, empiècements. */
    paint?: (ring: number, angle: number) => string | undefined,
  ) {
    const n = rings.length * (segs + 1);
    this.pos = new Float32Array(n * 3);
    this.nor = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const c = new THREE.Color();
    const idx: number[] = [];
    rings.forEach((r, i) => {
      for (let k = 0; k <= segs; k++) {
        c.set(paint?.(i, (k % segs) / segs) ?? r[3]);
        col.set([c.r, c.g, c.b], (i * (segs + 1) + k) * 3);
        if (i && k) {
          const p = i * (segs + 1) + k;
          const q = p - segs - 1;
          idx.push(q - 1, p - 1, q, q, p - 1, p);
        }
      }
    });
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.geo.setIndex(idx);
    this.centers = rings.map(() => V());
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
  }

  /** Retend la surface : `path(t)` donne la ligne du milieu, `side(t)` la direction de la largeur. */
  fit(path: (t: number, out: THREE.Vector3) => void, side: (t: number, out: THREE.Vector3) => void): void {
    const { rings, segs, centers, pos, nor, t, a, b } = this;
    rings.forEach((r, i) => path(r[0], centers[i]));
    rings.forEach((r, i) => {
      t.copy(centers[Math.min(rings.length - 1, i + 1)]).sub(centers[Math.max(0, i - 1)]).normalize();
      side(r[0], a);
      a.addScaledVector(t, -a.dot(t)).normalize();
      b.crossVectors(a, t).normalize();
      const [, rx, rz] = r;
      // La surface s'évase ou se resserre : la lumière en tient compte.
      const next = rings[Math.min(rings.length - 1, i + 1)];
      const prev = rings[Math.max(0, i - 1)];
      const gap = centers[Math.min(rings.length - 1, i + 1)].distanceTo(centers[Math.max(0, i - 1)]) || 1;
      const taper = clamp((prev[1] + prev[2] - next[1] - next[2]) / 2 / gap, -1.5, 1.5);
      for (let k = 0; k <= segs; k++) {
        const w = (k / segs) * Math.PI * 2;
        const cs = Math.cos(w);
        const sn = Math.sin(w);
        const j = (i * (segs + 1) + k) * 3;
        const c = centers[i];
        pos[j] = c.x + a.x * cs * rx + b.x * sn * rz;
        pos[j + 1] = c.y + a.y * cs * rx + b.y * sn * rz;
        pos[j + 2] = c.z + a.z * cs * rx + b.z * sn * rz;
        let nx = (a.x * cs) / rx + (b.x * sn) / rz;
        let ny = (a.y * cs) / rx + (b.y * sn) / rz;
        let nz = (a.z * cs) / rx + (b.z * sn) / rz;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx = nx / l + t.x * taper;
        ny = ny / l + t.y * taper;
        nz = nz / l + t.z * taper;
        const m = Math.hypot(nx, ny, nz) || 1;
        nor[j] = nx / m;
        nor[j + 1] = ny / m;
        nor[j + 2] = nz / m;
      }
    });
    this.geo.getAttribute('position').needsUpdate = true;
    this.geo.getAttribute('normal').needsUpdate = true;
  }
}

/** Point à la part `t` du trajet a → b → c, avec un coude arrondi autour de b. */
function bent(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, la: number, lb: number, t: number, out: THREE.Vector3, soft = 0.075): void {
  const s = t * (la + lb);
  if (s <= la - soft) out.lerpVectors(a, b, s / la);
  else if (s >= la + soft) out.lerpVectors(b, c, (s - la) / lb);
  else {
    const u = (s - la + soft) / (2 * soft);
    const p = V().lerpVectors(a, b, (la - soft) / la);
    const q = V().lerpVectors(b, c, soft / lb);
    out.copy(p).multiplyScalar((1 - u) ** 2).addScaledVector(b, 2 * u * (1 - u)).addScaledVector(q, u * u);
  }
}

/** Couleur par sommet d'une pièce, pour en fusionner plusieurs. */
function tint(g: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  geo.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = geo.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/**
 * Un ski (ou une planche) avec sa vraie forme : large devant et derrière, plus étroit sous le
 * pied, spatule relevée. Semelle à y = 0, avant vers −Z.
 */
function skiGeometry(o: { front: number; back: number; tip: number; waist: number; tail: number; tipRise: number; tailRise: number; color: string; dark: string }): THREE.BufferGeometry {
  const N = 34;
  const T = 0.017;
  const L = o.front + o.back;
  const rows: { z: number; w: number; y: number }[] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const z = -o.front + u * L;
    // Ligne de cotes, puis bouts arrondis.
    const f = z < 0 ? -z / o.front : z / o.back;
    const wide = o.waist + ((z < 0 ? o.tip : o.tail) - o.waist) * Math.min(1, f / 0.84) ** 1.9;
    const end = Math.max(0, (f - 0.84) / 0.16);
    const w = wide * Math.sqrt(Math.max(0.02, 1 - end * end * 0.98));
    const lift = Math.max(0, (f - 0.78) / 0.22);
    rows.push({ z, w, y: (z < 0 ? o.tipRise : o.tailRise) * lift * lift });
  }
  const pos: number[] = [];
  const col: number[] = [];
  const main = new THREE.Color(o.color);
  const deep = new THREE.Color(o.dark);
  const steel = new THREE.Color('#aab2bb');
  const base = new THREE.Color('#16191d');
  const quad = (a: number[], b: number[], c: number[], d: number[], k: THREE.Color) => {
    for (const p of [a, b, c, a, c, d]) {
      pos.push(...p);
      col.push(k.r, k.g, k.b);
    }
  };
  for (let i = 0; i < N; i++) {
    const p = rows[i];
    const q = rows[i + 1];
    const u = i / N;
    // Dessin du dessus : bouts foncés et un filet au milieu.
    const face = u < 0.14 || u > 0.86 || (u > 0.2 && u < 0.235) || (u > 0.765 && u < 0.8) ? deep : main;
    const s = 0.22;
    for (const [l, r, k] of [
      [-1, -s, face],
      [-s, s, deep],
      [s, 1, face],
    ] as const)
      quad([p.w * l, p.y + T, p.z], [q.w * l, q.y + T, q.z], [q.w * r, q.y + T, q.z], [p.w * r, p.y + T, p.z], k);
    quad([-p.w, p.y, p.z], [p.w, p.y, p.z], [q.w, q.y, q.z], [-q.w, q.y, q.z], base);
    quad([p.w, p.y, p.z], [p.w, p.y + T, p.z], [q.w, q.y + T, q.z], [q.w, q.y, q.z], steel);
    quad([-p.w, p.y + T, p.z], [-p.w, p.y, p.z], [-q.w, q.y, q.z], [-q.w, q.y + T, q.z], steel);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

const ball = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, segs = 14) =>
  new THREE.SphereGeometry(r, segs, Math.round(segs * 0.7)).scale(sx, sy, sz).translate(x, y, z);
const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const pipe = (r1: number, r2: number, h: number, x: number, y: number, z: number, segs = 12, open = false) =>
  new THREE.CylinderGeometry(r1, r2, h, segs, 1, open).translate(x, y, z);

/** Un disque flou (blanc au centre, transparent au bord), pour le halo sous le skieur. */
export function softDisc(): THREE.Texture {
  const N = 64;
  const data = new Uint8Array(N * N * 4).fill(255);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) data[(y * N + x) * 4 + 3] = 255 * Math.max(0, 1 - Math.hypot(x - 31.5, y - 31.5) / 31.5);
  const tex = new THREE.DataTexture(data, N, N);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Ce que fait le skieur à cet instant. */
export interface Motion {
  /** Position (m, repère du jeu) ; `z` : altitude quand il est en l'air. */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Altitude de la neige telle qu'elle est dessinée. */
  ground: (x: number, y: number) => number;
  speed: number;
  /** Force du virage (en g, positive vers la droite). */
  turnG: number;
  /** Direction de la pente par rapport à la marche (radians) et raideur : le buste la regarde. */
  toFall: number;
  steep: number;
  air: boolean;
  spin: number;
  flip: number;
  grab?: Grab;
  /** Glisse en marche arrière. */
  fakie: boolean;
  /** Saut armé (0 à 1). */
  charge: number;
  brake: boolean;
  push: boolean;
  /** Chute : 1 au moment de la chute, 0 debout. */
  fallen: number;
  /** Enfoncement des skis dans la neige (m) : 0 sur une piste damée. */
  sink: number;
  /** Assis sur un siège à cette altitude. */
  seat?: number;
  /** Avancée dans le cycle du pas de patineur (0 à 1). */
  stride?: number;
  /** Virage demandé (−1 à 1) : le regard et le buste l'annoncent. */
  steer?: number;
  /** En l'air : vitesse verticale (m/s), temps depuis le décollage et avant la réception (s), vitesses de rotation (rad/s). */
  vz?: number;
  airTime?: number;
  toLand?: number;
  spinV?: number;
  flipV?: number;
}

/** La posture : des nombres, lissés d'une image à l'autre pour des gestes fluides. */
const POSE = {
  /** Hauteur des hanches, flexion du buste vers l'avant, recul des hanches. */
  hip: BODY.hip as number,
  back: 0,
  bend: 0.3,
  /** Inclinaison des jambes et du buste (vers la droite), vrille du buste, regard. */
  lean: 0,
  chest: 0,
  twist: 0,
  look: 0,
  /** Skis : demi-écart, chasse-neige (angle), avance du ski intérieur, relevés vers l'avant, recul. */
  gap: 0.12,
  wedge: 0,
  lead: 0,
  pitch: 0,
  footY: 0,
  footZ: 0,
  cross: 0,
  /** Mains (repère du buste) : gauche puis droite. */
  lx: -0.3, ly: 0.2, lz: -0.36,
  rx: 0.3, ry: 0.2, rz: -0.36,
  /** Bâtons (direction, repère des skis) : gauche puis droite. */
  lpx: -0.12, lpy: -0.72, lpz: 0.68,
  rpx: 0.12, rpy: -0.72, rpz: 0.68,
  /** Main droite sur les skis (1) : grab ; où la poser (repère des skis). */
  hold: 0,
  gx: 0, gy: 0, gz: 0,
  switchYaw: 0,
  sink: 0,
  /** Part du pas de patineur dans le geste (0 à 1), et passage du corps d'un ski à l'autre (m, à droite). */
  skate: 0,
  sway: 0,
};
type Pose = typeof POSE;
const KEYS = Object.keys(POSE) as (keyof Pose)[];

/**
 * Chaque partie du corps rejoint la posture voulue comme un ressort : vivacité (rad/s) et
 * amortissement (1 : sans dépasser ; moins : un léger élan). Les pieds réagissent d'abord, puis
 * les hanches, le buste, et les mains en dernier : c'est ce décalage qui rend le geste naturel.
 */
const SPRINGS: Record<string, [number, number]> = {
  feet: [15, 1],
  hip: [11, 0.8],
  lean: [9.5, 0.9],
  trunk: [7.5, 0.82],
  look: [7, 1],
  hands: [8.5, 0.7],
  poles: [9.5, 0.62],
  hold: [15, 1],
  slow: [8, 1],
};
const PART: Record<keyof Pose, string> = {
  hip: 'hip', back: 'hip', bend: 'trunk', lean: 'lean', chest: 'trunk', twist: 'trunk', look: 'look',
  gap: 'feet', wedge: 'feet', lead: 'feet', pitch: 'feet', footY: 'feet', footZ: 'feet', cross: 'feet',
  lx: 'hands', ly: 'hands', lz: 'hands', rx: 'hands', ry: 'hands', rz: 'hands',
  lpx: 'poles', lpy: 'poles', lpz: 'poles', rpx: 'poles', rpy: 'poles', rpz: 'poles',
  hold: 'hold', gx: 'hold', gy: 'hold', gz: 'hold', switchYaw: 'slow', sink: 'slow', skate: 'slow', sway: 'slow',
};

/** Un pas de ressort (position, vitesse) vers `to`, stable quel que soit `dt`. */
function spring(x: number, v: number, to: number, w: number, z: number, dt: number): [number, number] {
  const n = Math.max(1, Math.ceil(dt * 240));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    v = (v + (to - x) * w * w * h) / (1 + 2 * z * w * h + w * w * h * h);
    x += v * h;
  }
  return [x, v];
}
const smooth = (t: number) => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};
/** Petite oscillation irrégulière (−1 à 1), différente pour chaque `k` : un corps n'est jamais figé. */
const drift = (t: number, k: number) => (Math.sin(t * 1.7 + k * 5.1) + 0.6 * Math.sin(t * 2.9 + k * 2.3) + 0.35 * Math.sin(t * 4.7 + k * 7.7)) / 1.95;

export class SkierModel {
  readonly root = new THREE.Group();
  private shadow: THREE.Mesh;
  private pose: Pose = { ...POSE };
  private vel = Object.fromEntries(KEYS.map((k) => [k, 0])) as Pose;
  /** La posture dessinée : celle des gestes, plus l'élan du corps et ses petits mouvements. */
  private shown: Pose = { ...POSE };
  /** Le poids du corps sur les jambes : écart de hauteur (m) et sa vitesse. */
  private bob = 0;
  private bobV = 0;
  private baseV = 0;
  private lastBase = NaN;
  private lastSpeed = 0;
  /** Rotations de l'image d'avant, et reste de salto à finir après la réception. */
  private lastSpin = 0;
  private lastFlip = 0;
  private flipRest = 0;
  private flipRestV = 0;
  private push = 0;
  /** Place de chaque ski pendant le pas de patineur. */
  private skateLegs: [SkateLeg, SkateLeg] = [skateLeg(0, 0, 0), skateLeg(0, 1, 0)];
  private down = 0;
  private downV = 0;
  private normal = V(0, 1, 0);
  private seated = false;
  private torso: Sleeve;
  private seatPants: Sleeve;
  private legs: Sleeve[] = [];
  private arms: Sleeve[] = [];
  private skis: THREE.Group[] = [];
  private boots: THREE.Group[] = [];
  private cuffs: THREE.Group[] = [];
  private hands: THREE.Group[] = [];
  private poles: THREE.Group[] = [];
  private head = new THREE.Group();
  /** Planter de bâton : temps restant, côté, et sens du dernier virage. */
  private plant = 0;
  private plantSide = 1;
  private lastTurn = 0;
  private clock = 0;
  private fresh = true;

  constructor(readonly look: SkierLook = DEFAULT_LOOK) {
    const board = look.board;
    const fabric = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
    const hard = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.08 });
    const shade = (hex: string, k: number) => `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`;
    const jacket = look.jacket;
    const dark = shade(jacket, 0.42);
    const light = `#${new THREE.Color(jacket).lerp(new THREE.Color('#ffffff'), 0.82).getHexString()}`;
    const pants = look.pants;
    const pantsDark = shade(pants, 0.7);
    const black = '#1b1e23';

    // --- Buste : veste ajustée, épaules plus larges que la taille, col montant ---
    const s = BODY.spine;
    const T = (h: number) => (h + 0.13) / (s + 0.2);
    this.torso = new Sleeve(
      [
        [T(-0.13), 0.168, 0.128, dark],
        [T(-0.125), 0.186, 0.142, dark],
        [T(-0.09), 0.184, 0.14, jacket],
        [T(-0.03), 0.178, 0.133, jacket],
        [T(0.05), 0.168, 0.124, jacket],
        [T(0.12), 0.163, 0.12, jacket],
        [T(0.2), 0.17, 0.123, jacket],
        [T(0.28), 0.184, 0.129, jacket],
        [T(0.285), 0.186, 0.13, light],
        [T(0.315), 0.192, 0.131, light],
        [T(0.32), 0.193, 0.131, dark],
        [T(0.38), 0.202, 0.13, dark],
        [T(0.43), 0.2, 0.124, dark],
        [T(0.47), 0.18, 0.112, dark],
        [T(0.5), 0.142, 0.097, dark],
        [T(0.525), 0.1, 0.085, dark],
        [T(0.545), 0.078, 0.076, jacket],
        [T(0.6), 0.071, 0.072, jacket],
        [T(0.605), 0.055, 0.056, black],
      ],
      fabric,
      26,
      // Fermeture éclair sur le devant.
      (i, a) => (i < 17 && Math.abs(a - 0.75) < 0.012 ? light : undefined),
    );
    this.seatPants = new Sleeve(
      [
        [0, 0.05, 0.05, pants],
        [0.18, 0.13, 0.115, pants],
        [0.45, 0.168, 0.13, pants],
        [0.75, 0.172, 0.13, pants],
        [1, 0.16, 0.12, pants],
      ],
      fabric,
      20,
    );
    this.root.add(this.torso.mesh, this.seatPants.mesh);

    for (const side of [0, 1]) {
      // Jambe de pantalon : cuisse, genou, mollet, puis le bas qui recouvre la chaussure.
      const leg = new Sleeve(
        [
          [0, 0.098, 0.112, pants],
          [0.09, 0.097, 0.113, pants],
          [0.2, 0.092, 0.106, pants],
          [0.33, 0.082, 0.093, pants],
          [0.44, 0.071, 0.08, pants],
          [0.485, 0.0695, 0.08, pants],
          [0.51, 0.067, 0.076, pants],
          [0.54, 0.069, 0.078, pants],
          [0.62, 0.067, 0.079, pants],
          [0.72, 0.064, 0.077, pants],
          [0.8, 0.063, 0.074, pants],
          [0.87, 0.069, 0.08, pants],
          [0.915, 0.076, 0.089, pantsDark],
          [0.92, 0.066, 0.078, black],
        ],
        fabric,
        18,
        // Une bande le long de l'extérieur de la jambe.
        (i, a) => (i < 12 && Math.abs(a - (side ? 0 : 0.5)) < 0.05 + (side && a > 0.5 ? 1 : 0) ? shade(pants, 1.9) : undefined),
      );
      const arm = new Sleeve(
        [
          [0, 0.03, 0.034, dark],
          [0.03, 0.052, 0.058, dark],
          [0.075, 0.067, 0.074, dark],
          [0.13, 0.069, 0.076, dark],
          [0.135, 0.0695, 0.0765, jacket],
          [0.24, 0.061, 0.067, jacket],
          [0.4, 0.054, 0.059, jacket],
          [0.5, 0.053, 0.058, jacket],
          [0.56, 0.0515, 0.056, jacket],
          [0.7, 0.05, 0.053, jacket],
          [0.8, 0.0465, 0.049, jacket],
          [0.805, 0.047, 0.0495, light],
          [0.85, 0.045, 0.047, light],
          [0.855, 0.0445, 0.0465, jacket],
          [0.95, 0.044, 0.046, dark],
          [0.985, 0.036, 0.037, black],
        ],
        fabric,
        16,
      );
      this.legs.push(leg);
      this.arms.push(arm);
      this.root.add(leg.mesh, arm.mesh);

      // Chaussure : coque, talon, semelle, boucles ; et le collier qui suit le tibia.
      const boot = new THREE.Group();
      const shellHex = '#2c3138';
      const steel = '#c3c9d0';
      const shell = [
        tint(ball(0.052, 0, -0.045, -0.125, 0.98, 0.78, 1.15), shellHex),
        tint(box(0.1, 0.075, 0.19, 0, -0.055, -0.03), shellHex),
        tint(ball(0.052, 0, -0.035, 0.05, 0.95, 1.05, 0.9), shellHex),
        tint(ball(0.05, 0, -0.015, -0.055, 0.92, 0.9, 1.3), '#3d444d'),
        tint(box(0.082, 0.024, 0.315, 0, -0.098, -0.045), '#101215'),
        ...(board ? [] : [-0.07, -0.115].map((z) => tint(box(0.108, 0.011, 0.02, 0, -0.028, z), steel))),
      ];
      boot.add(new THREE.Mesh(mergeGeometries(shell)!, hard));
      const cuff = new THREE.Group();
      cuff.add(
        new THREE.Mesh(
          mergeGeometries([
            tint(pipe(0.063, 0.055, 0.2, 0, 0.1, 0.004, 14), '#4a525c'),
            tint(box(0.06, 0.19, 0.03, 0, 0.1, -0.05), shellHex),
            ...(board ? [] : [0.07, 0.13].map((y) => tint(box(0.12, 0.012, 0.03, 0, y, -0.045), steel))),
          ])!,
          hard,
        ),
      );
      this.boots.push(boot);
      this.cuffs.push(cuff);
      this.root.add(boot, cuff);

      // Gant : paume, doigts refermés, pouce, manchette.
      const hand = new THREE.Group();
      const m = side ? 1 : -1;
      hand.add(
        new THREE.Mesh(
          mergeGeometries([
            tint(ball(0.046, 0, -0.045, 0, 0.78, 1.15, 1.02), black),
            tint(ball(0.035, 0, -0.088, -0.022, 0.95, 0.85, 1.15), black),
            tint(ball(0.018, -m * 0.012, -0.045, -0.048, 0.9, 1.5, 1), black),
            tint(pipe(0.043, 0.04, 0.045, 0, 0.0, 0, 12), shade(jacket, 0.75)),
          ])!,
          new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }),
        ),
      );
      this.hands.push(hand);
      this.root.add(hand);

      if (!board) {
        // Bâton : poignée, dragonne, tube, rondelle, pointe.
        const pole = new THREE.Group();
        pole.add(
          new THREE.Mesh(
            mergeGeometries([
              tint(pipe(0.017, 0.015, 0.13, 0, 0.0, 0, 10), black),
              tint(ball(0.02, 0, 0.068, 0), black),
              tint(pipe(0.0085, 0.006, 1.06, 0, -0.59, 0, 8), '#d5dae0'),
              tint(pipe(0.0092, 0.0088, 0.22, 0, -0.24, 0, 8), jacket),
              tint(pipe(0.045, 0.045, 0.008, 0, -1.05, 0, 14), black),
              tint(pipe(0.006, 0.002, 0.07, 0, -1.14, 0, 6), '#8d949c'),
            ])!,
            hard,
          ),
        );
        this.poles.push(pole);
        this.root.add(pole);
      }
    }

    // --- Skis ou planche ---
    const deep = shade(look.skis, 0.28);
    const glide = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.12, side: THREE.DoubleSide });
    if (board) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(skiGeometry({ front: 0.79, back: 0.79, tip: 0.148, waist: 0.125, tail: 0.148, tipRise: 0.09, tailRise: 0.085, color: look.skis, dark: deep }), glide));
      const parts: THREE.BufferGeometry[] = [];
      for (const z of [-0.26, 0.26]) {
        // Fixation : embase, spoiler dans le dos, sangles.
        const r = z < 0 ? 0.26 : -0.1;
        const put = (b: THREE.BufferGeometry, hex: string) => parts.push(tint(b.rotateY(r).translate(0, 0, z), hex));
        put(box(0.24, 0.02, 0.13, 0, 0.028, 0), '#15181c');
        put(box(0.02, 0.2, 0.12, -0.115, 0.13, 0), '#22262c');
        put(box(0.05, 0.03, 0.135, 0.075, 0.1, 0), '#2f353d');
        put(box(0.05, 0.03, 0.135, -0.01, 0.15, 0), '#2f353d');
      }
      g.add(new THREE.Mesh(mergeGeometries(parts)!, hard));
      this.skis.push(g);
      this.root.add(g);
    } else
      for (let k = 0; k < 2; k++) {
        const g = new THREE.Group();
        g.add(new THREE.Mesh(skiGeometry({ front: 0.93, back: 0.85, tip: 0.066, waist: 0.045, tail: 0.063, tipRise: 0.13, tailRise: 0.12, color: look.skis, dark: deep }), glide));
        g.add(
          new THREE.Mesh(
            mergeGeometries([
              tint(box(0.062, 0.016, 0.46, 0, 0.024, -0.02), '#2a2f36'),
              tint(box(0.066, 0.045, 0.075, 0, 0.05, -0.225), '#15181c'),
              tint(ball(0.02, 0, 0.075, -0.225), look.skis),
              tint(box(0.062, 0.055, 0.1, 0, 0.055, 0.155), '#15181c'),
              tint(box(0.03, 0.03, 0.06, 0, 0.09, 0.19), look.skis),
            ])!,
            hard,
          ),
        );
        this.skis.push(g);
        this.root.add(g);
      }

    // --- Tête : visage, tour de cou, casque avec visière et oreillettes, masque ---
    const skin = '#dba78a';
    const shell = new THREE.SphereGeometry(0.128, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.9, 1.02, 1.08).translate(0, 0.02, 0.008);
    const parts = [
      tint(ball(0.094, 0, 0, 0, 0.86, 1.18, 1, 20), skin),
      tint(new THREE.ConeGeometry(0.014, 0.036, 8).rotateX(-0.5).translate(0, -0.025, -0.098), skin),
      tint(ball(0.076, 0, -0.082, -0.012, 0.92, 0.72, 1.06, 18), black),
      tint(pipe(0.06, 0.066, 0.09, 0, -0.125, 0.012, 16), black),
    ];
    this.head.add(new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 })));
    this.head.add(
      new THREE.Mesh(
        mergeGeometries([
          tint(shell, look.helmet),
          // Arrière du casque plus bas, oreillettes, liseré, aérations.
          tint(new THREE.SphereGeometry(0.1265, 20, 8, Math.PI * 0.08, Math.PI * 0.84, Math.PI * 0.45, Math.PI * 0.2).scale(0.9, 1.02, 1.08).translate(0, 0.02, 0.008), look.helmet),
          ...[-1, 1].map((k) => tint(ball(0.048, k * 0.09, -0.032, 0.01, 0.42, 1.15, 0.95), black)),
          tint(new THREE.TorusGeometry(0.1235, 0.007, 6, 30).rotateX(Math.PI / 2).scale(0.9, 1, 1.08).translate(0, 0.012, 0.008), black),
          ...[-0.045, 0, 0.045].map((x) => tint(ball(0.012, x, 0.142 - Math.abs(x) * 0.35, -0.02, 0.55, 0.35, 2.6, 8), '#2b3036')),
        ])!,
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.05, side: THREE.DoubleSide }),
      ),
    );
    const patch = (r: number, wide: number, top: number, high: number) =>
      new THREE.SphereGeometry(r, 24, 8, Math.PI * (1.5 - wide / 2), Math.PI * wide, Math.PI * top, Math.PI * high).scale(0.93, 1, 1.04);
    this.head.add(
      new THREE.Mesh(patch(0.114, 0.64, 0.405, 0.2), new THREE.MeshStandardMaterial({ color: '#17191d', roughness: 0.6, side: THREE.DoubleSide })),
      new THREE.Mesh(
        patch(0.1185, 0.58, 0.425, 0.158),
        new THREE.MeshStandardMaterial({ color: '#ff9b2e', roughness: 0.06, metalness: 0.85, emissive: '#7a3200', emissiveIntensity: 0.35, side: THREE.DoubleSide }),
      ),
      new THREE.Mesh(
        new THREE.CylinderGeometry(0.1285, 0.1285, 0.032, 26, 1, true, -Math.PI * 0.72, Math.PI * 1.44).scale(0.92, 1, 1.09).translate(0, 0.008, 0.008),
        new THREE.MeshStandardMaterial({ color: '#23272d', roughness: 0.8, side: THREE.DoubleSide }),
      ),
    );
    this.root.add(this.head);
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });

    // Un léger halo sombre sous les pieds (l'ombre portée vient du soleil).
    this.root.scale.setScalar(SCALE);
    this.head.scale.setScalar(0.95);
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.8, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#1d2a44', map: softDisc(), transparent: true, opacity: 0.22, depthWrite: false }),
    );
    this.skeleton();
  }

  /** La tache d'ombre au sol (à ajouter à la scène). */
  get ground(): THREE.Object3D {
    return this.shadow;
  }

  /** Où sont ses yeux (repère three.js), pour la caméra « Yeux du skieur ». */
  eyes(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld();
    return this.head.getWorldPosition(out);
  }

  /** La place des skis, s'il est en pas de patineur (pour ses traces). */
  skateSteps(): [SkateLeg, SkateLeg] | undefined {
    return this.shown.skate > 0.5 ? this.skateLegs : undefined;
  }

  /** Assis (sur un télésiège) ou debout : la posture change d'un coup. */
  setSeated(on: boolean): void {
    if (on !== this.seated) this.fresh = true;
    this.seated = on;
  }

  /** Nouveau départ : pas de geste enchaîné depuis l'ancienne posture. */
  reset(): void {
    this.fresh = true;
    this.plant = 0;
  }

  /** Place le personnage et son geste pour cette image. */
  update(m: Motion, dt: number): void {
    this.clock += dt;
    const snap = this.fresh;
    this.fresh = false;
    const k = (rate: number) => (snap ? 1 : 1 - Math.exp(-rate * dt));

    // À la réception, la rotation du saut est remise à zéro d'un coup : le corps, lui, finit son
    // mouvement depuis l'angle où il est (180° pour un demi-tour, quelques degrés sinon).
    if (snap) this.flipRest = this.flipRestV = 0;
    else {
      if (this.lastSpin && !m.spin) this.pose.switchYaw += this.lastSpin;
      if (this.lastFlip && !m.flip) this.flipRest = Math.atan2(Math.sin(this.lastFlip), Math.cos(this.lastFlip));
      [this.flipRest, this.flipRestV] = m.flip ? [0, 0] : spring(this.flipRest, this.flipRestV, 0, 9, 1, dt);
    }
    this.lastSpin = m.spin;
    this.lastFlip = m.flip;
    const flip = m.flip || (Math.abs(this.flipRest) > 1e-3 ? this.flipRest : 0);

    // 1. La neige sous les skis : la pente mesurée sous leur longueur et leur largeur.
    const sw = this.pose.switchYaw;
    const yawNow = m.heading + m.spin + sw;
    const fx = Math.sin(m.heading);
    const fy = Math.cos(m.heading);
    const spots = [
      [fx * 0.85, fy * 0.85],
      [-fx * 0.7, -fy * 0.7],
      [fy * 0.35, -fx * 0.35],
      [-fy * 0.35, fx * 0.35],
      [0, 0],
    ].map(([dx, dy]) => V(m.x + dx, m.ground(m.x + dx, m.y + dy), -(m.y + dy)));
    if (m.seat !== undefined) this.normal.set(0, 1, 0);
    else {
      const n = V().crossVectors(spots[2].clone().sub(spots[3]), spots[0].clone().sub(spots[1])).normalize();
      if (n.y < 0) n.negate();
      if (m.air && (m.toLand ?? 1) > 0.28) {
        // En l'air, les skis suivent la trajectoire ; ils se remettent à plat sur la pente avant de toucher.
        const a = Math.atan2(m.vz ?? 0, Math.max(3, m.speed)) * 0.55;
        n.set(-Math.sin(a) * fx, Math.cos(a), Math.sin(a) * fy);
      }
      this.normal.lerp(n, k(m.air ? 7 : 16)).normalize();
    }
    // Le plan des skis passe au-dessus de tous ces points : jamais un bout de ski sous la neige damée.
    let lift = -Infinity;
    const at = V(m.x, 0, -m.y);
    for (const p of spots) lift = Math.max(lift, p.y + ((p.x - at.x) * this.normal.x + (p.z - at.z) * this.normal.z) / this.normal.y);

    // 2. La posture voulue, puis on y va en douceur.
    const q = this.root.quaternion
      .setFromUnitVectors(Y, this.normal)
      .multiply(new THREE.Quaternion().setFromAxisAngle(Y, -yawNow));
    const up = V(0, 1, 0).applyQuaternion(q.clone().invert());
    const want = this.aim(m, up, dt);
    // Par le chemin le plus court.
    want.switchYaw += 2 * Math.PI * Math.round((this.pose.switchYaw - want.switchYaw) / (2 * Math.PI));
    // Planter de bâton et poussée : des gestes vifs, les mains suivent de plus près.
    const quick = this.plant > 0 || (m.push && !m.air && m.speed < 7) ? 1.8 : 1;
    for (const key of KEYS) {
      if (snap) {
        this.pose[key] = want[key];
        this.vel[key] = 0;
        continue;
      }
      const part = PART[key];
      const [w, z] = SPRINGS[part];
      [this.pose[key], this.vel[key]] = spring(this.pose[key], this.vel[key], want[key], part === 'hands' || part === 'poles' ? w * quick : w, z, dt);
    }

    // 3. Mise en place : salto autour du centre du corps, chute couchée dans la neige.
    const base = m.seat !== undefined ? m.seat - this.pose.hip * SCALE + 0.1 : m.air ? Math.max(m.z, lift) : lift - this.pose.sink;
    this.weight(m, base, snap, dt);
    this.skeleton();
    this.root.position.set(m.x, base, -m.y);
    if (flip) {
      const c = V(0, this.shown.hip * 0.85 * SCALE, 0);
      const before = c.clone().applyQuaternion(q);
      q.multiply(new THREE.Quaternion().setFromAxisAngle(X, -flip * Math.cos(sw)));
      this.root.position.add(before).sub(c.applyQuaternion(q));
    }
    // La chute et le relevé prennent leur temps.
    if (snap) [this.down, this.downV] = [Math.min(1, m.fallen), 0];
    else [this.down, this.downV] = spring(this.down, this.downV, Math.min(1, m.fallen), m.fallen > 0 ? 10 : 6.5, 0.85, dt);
    const f = clamp(this.down, 0, 1.08);
    if (f > 0.002) {
      q.multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), f * 1.3));
      this.root.position.y += f * 0.2;
    }
    this.shadow.position.set(m.x, spots[4].y + 0.05, -m.y);
    this.shadow.quaternion.setFromUnitVectors(Y, this.normal);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.22 / (1 + Math.max(0, base - spots[4].y) * 0.4);
  }

  /**
   * Le corps a du poids : quand la neige monte ou descend sous les skis, les jambes encaissent et
   * le buste reste calme ; à la réception, il s'enfonce sur les jambes puis remonte.
   */
  private weight(m: Motion, base: number, snap: boolean, dt: number): void {
    const s = Object.assign(this.shown, this.pose);
    if (snap || m.seat !== undefined || !Number.isFinite(this.lastBase) || Math.abs(base - this.lastBase) > 3) {
      this.bob = this.bobV = this.push = 0;
      this.baseV = m.seat !== undefined || snap ? 0 : this.baseV;
      if (snap) this.lastSpeed = m.speed;
    } else if (dt > 0) {
      const v = (base - this.lastBase) / dt;
      this.bobV -= clamp(v - this.baseV, -7, 7) * 0.62;
      this.baseV = v;
      [this.bob, this.bobV] = spring(this.bob, this.bobV, 0, 10.5, 0.55, dt);
      this.bob = clamp(this.bob, -0.34, 0.07);
      this.push += (clamp((m.speed - this.lastSpeed) / dt, -9, 9) - this.push) * (1 - Math.exp(-6 * dt));
      this.lastSpeed = m.speed;
    }
    this.lastBase = base;
    if (m.seat !== undefined) {
      s.look += 0.35 * drift(this.clock * 0.3, 2);
      return;
    }
    this.stroke(m, s);
    const low = -this.bob;
    s.hip = clamp(s.hip + this.bob, 0.5, 1.01);
    s.bend += low * 0.9;
    s.ly += low * 0.3;
    s.ry += low * 0.3;
    s.lx -= Math.max(0, low) * 0.35;
    s.rx += Math.max(0, low) * 0.35;
    // L'élan : le corps part vers l'avant quand les skis freinent.
    s.back += this.push * 0.006;
    if (m.fallen > 0) return;
    // Jamais figé : la neige vibre sous les skis, on respire, on passe d'un pied sur l'autre.
    const t = this.clock;
    const rough = Math.min(1, m.speed / 14) * (m.air ? 0.35 : 1);
    const calm = m.air ? 0 : 1 - Math.min(1, m.speed / 1.5);
    s.hip += rough * 0.008 * drift(t * 6, 1);
    s.chest += rough * 0.025 * drift(t * 1.4, 3) + calm * 0.05 * Math.sin(t * 0.6);
    s.twist += (0.02 + rough * 0.03) * drift(t * 0.9, 4);
    s.bend += calm * 0.02 * Math.sin(t * 1.7);
    s.look += calm * 0.45 * drift(t * 0.35, 5);
    if (s.hold < 0.2) {
      const a = 0.008 + rough * 0.016;
      s.ly += a * drift(t * 2.2, 6);
      s.ry += a * drift(t * 2.1, 7);
      s.lz += a * drift(t * 1.7, 8);
      s.rz += a * drift(t * 1.9, 9);
    }
  }

  /** Avance-t-on en pas de patineur ? Pas en descente raide : là, la pente suffit. */
  private skating(m: Motion): boolean {
    if (!m.push || m.brake || m.air || m.fakie || m.fallen > 0 || m.charge > 0 || this.look.board || m.speed >= SKATE_MAX) return false;
    return m.steep * Math.cos(m.toFall) < 0.3;
  }

  /**
   * Le pas de patineur, ajouté à la posture : il suit exactement le rythme des poussées
   * (`stride`), et entre ou sort en douceur (`skate`).
   */
  private stroke(m: Motion, s: Pose): void {
    const k = clamp(s.skate, 0, 1);
    if (k < 0.002) return;
    const at = m.stride ?? (this.clock / 1.3) % 1;
    this.skateLegs = [skateLeg(at, 0, m.speed), skateLeg(at, 1, m.speed)];
    const b = skateBody(at);
    const to = (key: keyof Pose, v: number) => (s[key] += (v - s[key]) * k);
    s.sway += 0.085 * b.sway * k;
    s.hip += (0.022 * b.rise - 0.03 * b.poles) * k;
    s.chest += 0.05 * b.sway * k;
    s.twist -= 0.07 * b.sway * k;
    s.bend += 0.3 * b.poles * k;
    // Les deux bras ensemble, de devant jusque derrière les hanches ; les bâtons restent dans
    // l'axe de la marche (et d'aplomb si la neige penche).
    const e = b.poles;
    for (const [x, y, z, px, py, pz, sign] of [
      ['lx', 'ly', 'lz', 'lpx', 'lpy', 'lpz', -1],
      ['rx', 'ry', 'rz', 'rpx', 'rpy', 'rpz', 1],
    ] as const) {
      to(x, sign * (0.25 - 0.01 * e));
      to(y, 0.33 - 0.33 * e);
      to(z, -0.48 + 0.64 * e);
      to(px, -Math.tan(s.lean) * (0.93 - 0.5 * e));
      to(py, -0.93 + 0.5 * e);
      to(pz, 0.3 + 0.6 * e);
    }
  }

  /** La posture qui convient à ce que fait le skieur. `up` : la verticale vue depuis les skis. */
  private aim(m: Motion, up: THREE.Vector3, dt: number): Pose {
    const p: Pose = { ...POSE };
    const hands = (x: number, y: number, z: number) => Object.assign(p, { lx: -x, ly: y, lz: z, rx: x, ry: y, rz: z });
    const sticks = (x: number, y: number, z: number) => Object.assign(p, { lpx: -x, lpy: y, lpz: z, rpx: x, rpy: y, rpz: z });
    p.switchYaw = m.fakie ? Math.PI : 0;
    p.sink = m.sink;
    // Dans la poudreuse, les spatules remontent à la surface.
    p.pitch = m.sink * 0.6;
    if (m.seat !== undefined) {
      Object.assign(p, { hip: 1, bend: 0.02, back: 0, footY: 0.42, footZ: -0.5, pitch: 0.18, gap: 0.13, sink: 0, switchYaw: 0 });
      hands(0.16, 0.1, -0.3);
      sticks(0.05, -0.35, -0.9);
      return p;
    }
    // En marche arrière, la droite du corps est à gauche de la marche.
    const facing = Math.cos(this.pose.switchYaw);
    const side = clamp(Math.atan2(up.x, up.y), -0.6, 0.6);
    const tilt = Math.atan2(up.z, up.y);

    if (m.fallen > 0) {
      Object.assign(p, { hip: 0.72, bend: 0.5, gap: 0.24, wedge: -0.25, lead: 0.2 });
      hands(0.5, 0.42, -0.2);
      sticks(0.7, -0.1, 0.6);
      return p;
    }

    if (m.air) {
      // Un saut a trois temps : on se déplie en quittant la neige, on se ramasse, puis on tend
      // les jambes vers la réception.
      const off = 1 - smooth((m.airTime ?? 0.6) / 0.3);
      const land = 1 - smooth(((m.toLand ?? 1) - 0.06) / 0.34);
      const tall = Math.max(off, land * 0.85);
      Object.assign(p, { hip: 0.74 + 0.21 * tall, bend: 0.62 - 0.3 * tall, back: 0.05, gap: 0.115 + 0.03 * land, pitch: 0.07 * (1 - land), lead: 0.05 * drift(this.clock * 0.8, 1) });
      hands(0.44 - 0.08 * off, 0.2 + 0.2 * off - 0.02 * land, -0.24 - 0.12 * off - 0.14 * land);
      sticks(0.35, -0.45, 0.8);
      const v = m.spinV ?? 0;
      p.chest = clamp(v * 0.045, -0.24, 0.24);
      // Vrille : un bras ramené devant, l'autre derrière, le regard vers la réception. On s'ouvre pour l'arrêter.
      const s = Math.sign(v || m.spin);
      const turning = (m.spinV === undefined ? Number(Math.abs(m.spin) > 0.3) : smooth(Math.abs(v) / 4.5)) * (1 - land * 0.7);
      if (turning > 0.02) {
        const to = (key: keyof Pose, x: number) => (p[key] += (x - p[key]) * turning);
        to('twist', -s * 0.35);
        to('look', -s * 0.75);
        for (const [key, x] of (s > 0 ? [['lx', -0.12], ['lz', -0.34], ['rx', 0.36], ['rz', 0.08]] : [['rx', 0.12], ['rz', -0.34], ['lx', -0.36], ['lz', 0.08]]) as [keyof Pose, number][]) to(key, x);
      }
      const tuck = (m.flipV === undefined ? Number(Math.abs(m.flip) > 0.3) : smooth(Math.abs(m.flipV) / 3.5)) * (1 - land);
      p.hip -= (p.hip - 0.62) * tuck;
      p.bend += (0.98 - p.bend) * tuck;
      if (m.grab) this.grabPose(p, m.grab);
      return p;
    }

    // --- Sur la neige ---
    const lean = clamp(Math.atan(m.turnG * 1.15), -0.86, 0.86) * facing;
    const hard = Math.min(1, Math.abs(m.turnG));
    // Flexion dans la courbe, extension entre deux virages ; plus bas quand ça va vite.
    let crouch = clamp(0.2 + hard * 0.4 + m.speed / 80, 0, 0.74);
    p.lean = side * 0.9 + lean;
    p.chest = side * 0.95 + lean * 0.38;
    // Buste et regard vers la pente, jambes qui tournent dessous.
    const fall = m.steep > 0.05 && m.speed > 1.5 ? clamp(m.toFall, -1.2, 1.2) : 0;
    p.twist = clamp(-fall * 0.42, -0.5, 0.5) * facing;
    p.look = clamp(-fall * 0.35 - Math.sign(lean) * hard * 0.25, -0.7, 0.7) * facing;
    // On regarde et on tourne le buste vers le virage avant que les skis y soient.
    const steer = (m.steer ?? 0) * facing;
    p.look = clamp(p.look - steer * 0.28, -0.8, 0.8);
    p.twist = clamp(p.twist - steer * 0.07, -0.55, 0.55);
    p.lead = -Math.sign(lean) * Math.min(0.11, Math.abs(lean) * 0.14);
    p.gap = 0.115 + hard * 0.035;
    p.back = tilt * 0.22 + crouch * 0.1;
    p.bend = 0.26 + crouch * 0.55;
    hands(0.3, 0.17 - crouch * 0.02, -0.37);
    // Bras extérieur un peu plus bas et plus loin, bras intérieur plus haut : l'équilibre du virage.
    p.ly += lean * 0.07;
    p.ry -= lean * 0.07;
    p.lx -= Math.max(0, lean) * 0.08;
    p.rx += Math.max(0, -lean) * 0.08;

    // Changement de virage : on se grandit et on plante le bâton du côté du nouveau virage.
    const turn = Math.abs(m.turnG) > 0.12 ? Math.sign(m.turnG) : 0;
    if (turn && turn !== this.lastTurn) {
      if (m.speed > 3 && !m.brake) {
        this.plant = 0.42;
        this.plantSide = turn * Math.sign(facing || 1);
      }
      this.lastTurn = turn;
    }
    this.plant = Math.max(0, this.plant - dt);
    if (this.plant > 0) {
      const w = Math.sin((this.plant / 0.42) * Math.PI);
      crouch = Math.max(0.05, crouch - 0.25 * w);
      if (this.plantSide > 0) Object.assign(p, { rx: 0.33, ry: 0.2 - 0.04 * w, rz: -0.38 - 0.13 * w, rpy: -0.72 - 0.4 * w, rpz: 0.68 - 0.95 * w });
      else Object.assign(p, { lx: -0.33, ly: 0.2 - 0.04 * w, lz: -0.38 - 0.13 * w, lpy: -0.72 - 0.4 * w, lpz: 0.68 - 0.95 * w });
    }

    if (m.brake && m.speed <= 4.5 && !this.look.board) {
      // Chasse-neige : talons écartés, spatules rapprochées, skis sur les carres intérieures.
      const w = m.speed > 0.4 ? 1 : 0.35;
      Object.assign(p, { wedge: 0.33 * w, gap: 0.12 + 0.2 * w, lead: 0, bend: 0.36 });
      crouch = 0.42;
      hands(0.34, 0.16, -0.4);
    } else if (m.brake) {
      // Dérapage : bas sur les appuis, buste vers l'aval.
      crouch = 0.68;
      p.bend = 0.55;
      p.gap = 0.16;
      hands(0.42, 0.24, -0.36);
    } else if (this.skating(m)) {
      // Pas de patineur : buste et regard dans l'axe, jambes souples. Le geste est dans `stroke`.
      p.skate = 1;
      p.twist = 0;
      p.look = -steer * 0.3;
      p.lead = 0;
      p.back = tilt * 0.22 + 0.02;
      p.bend = 0.42;
      crouch = 0.22;
    } else if (m.push && m.speed < SKATE_MAX && (this.look.board || m.fakie)) {
      // Snowboard : on se balance pour prendre de l'élan.
      const c = (this.clock * 1.15) % 1;
      const w = c < 0.45 ? c / 0.45 : 1 - (c - 0.45) / 0.55;
      const e = w * w * (3 - 2 * w);
      crouch = 0.15 + e * 0.3;
      p.bend = 0.3 + e * 0.55;
      hands(0.27, 0.34 - e * 0.36, -0.5 + e * 0.62);
      sticks(0.04, -0.93 + e * 0.5, 0.32 + e * 0.55);
    } else if (m.push) {
      // Recherche de vitesse : en boule, mains devant le visage, bâtons sous les bras.
      crouch = 1;
      p.bend = 1.22;
      p.back = 0.17;
      p.gap = 0.14;
      hands(0.085, 0.5, -0.36);
      sticks(0.1, -0.1, 1);
      p.look *= 0.4;
    }
    if (m.charge > 0) {
      // Le saut s'arme : on se ramasse, bras en arrière.
      crouch = Math.max(crouch, 0.45 + m.charge * 0.5);
      p.bend = 0.55 + m.charge * 0.35;
      hands(0.36, 0.06, -0.1 + m.charge * 0.22);
      sticks(0.15, -0.5, 0.85);
    }
    p.hip = BODY.hip - crouch * 0.37;
    if (m.fakie) {
      // En marche arrière, on regarde par-dessus l'épaule.
      p.twist += 0.45;
      p.look = 1.15;
      p.bend = Math.max(0.2, p.bend - 0.1);
    }
    return p;
  }

  /** Les cinq grabs : jambes ramassées, une main sur le ski. */
  private grabPose(p: Pose, g: Grab): void {
    const far = this.look.board;
    const hold = (gx: number, gy: number, gz: number) => Object.assign(p, { hold: 1, gx, gy, gz });
    Object.assign(p, { hip: 0.55, bend: 1.02, back: 0.1, chest: 0.26, twist: 0, look: 0, lx: -0.62, ly: 0.36, lz: -0.05, lpx: -0.6, lpy: -0.3, lpz: 0.7, rpx: 0.3, rpy: 0.15, rpz: 0.95 });
    if (g === 'safety') hold(0.21, 0.05, -0.02);
    else if (g === 'mute') {
      Object.assign(p, { chest: -0.12, twist: 0.35, cross: 0.2, pitch: 0.16 });
      hold(-0.14, 0.1, -0.34);
    } else if (g === 'japan') {
      Object.assign(p, { hip: 0.6, footZ: 0.24, pitch: -0.3, chest: -0.1, twist: 0.3, bend: 0.75 });
      hold(-0.05, 0.12, 0.06);
    } else if (g === 'tail') {
      Object.assign(p, { hip: 0.66, bend: 0.42, footZ: -0.16, pitch: -0.62, chest: 0.32, twist: -0.4, look: -0.6 });
      hold(0.17, 0.06, 0.52);
    } else {
      Object.assign(p, { hip: 0.62, bend: 1.12, footZ: 0.08, pitch: 0.55, chest: 0.12 });
      hold(0.16, 0.05, -0.72);
    }
    // Sur une planche, la main avant ou arrière vient sur la carre, entre les pieds ou au bout.
    if (far) p.gx = g === 'tail' || g === 'nose' ? 0 : g === 'japan' ? -0.15 : 0.15;
  }

  /** Construit le squelette de la posture courante et retend les vêtements dessus. */
  private skeleton(): void {
    const p = this.shown;
    const board = this.look.board;
    const seated = this.seated;
    const sideways = board && !seated;

    // --- Skis et chevilles ---
    const ankles: THREE.Vector3[] = [];
    const footQ: THREE.Quaternion[] = [];
    const E = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
    const roll = clamp(p.lean, -1.05, 1.05);
    const skate = board || seated ? 0 : clamp(p.skate, 0, 1);
    for (const i of [0, 1]) {
      const m = i ? 1 : -1;
      const half = board ? 0.148 : 0.062;
      const wedge = board ? 0 : p.wedge * m;
      // Chasse-neige : chaque ski sur sa carre intérieure.
      const edge = -roll - (board ? 0 : clamp(p.wedge * 0.7, -0.2, 0.3) * -m);
      const pos = board ? V(0, 0, 0) : V(m * p.gap, 0, p.lead * m);
      pos.z += p.footZ;
      let [yaw, tip, on] = [wedge + p.cross * m, p.pitch, edge];
      let up = p.footY;
      if (skate > 0) {
        // Pas de patineur : chaque ski a sa place dans le cycle, spatules ouvertes vers l'extérieur.
        const l = this.skateLegs[i];
        pos.x += (m * l.x - pos.x) * skate;
        pos.z += (l.z - pos.z) * skate;
        up += l.y * skate;
        yaw -= m * l.yaw * skate;
        on += m * l.roll * skate;
        tip += l.pitch * skate;
      }
      pos.y = up + 0.004 + Math.abs(Math.sin(on)) * half + Math.abs(Math.sin(tip)) * (skate > 0 ? 0.85 * skate : 0);
      const rot = E(tip, yaw, on);
      if (!board || i === 0) {
        const ski = this.skis[board ? 0 : i];
        ski.position.copy(pos);
        ski.quaternion.copy(rot);
      }
      const foot = sideways ? V(0, BODY.ankle, i ? 0.26 : -0.26) : V(board ? m * 0.11 : 0, BODY.ankle, 0.03);
      ankles.push(foot.applyQuaternion(rot).add(pos));
      const turn = sideways ? E(0, -Math.PI / 2 + (i ? -0.1 : 0.26), 0) : new THREE.Quaternion();
      footQ.push(rot.clone().multiply(turn));
    }

    // --- Bassin : au-dessus des pieds, déporté dans le virage ; jamais plus loin que les jambes ---
    const mid = ankles[0].clone().add(ankles[1]).multiplyScalar(0.5);
    const leg = BODY.thigh + BODY.shin - 0.012;
    const facing = sideways ? -Math.PI / 2 + 0.25 : 0;
    const pelvisQ = E(0, facing + p.twist * 0.25, 0)
      .premultiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), -p.lean * 0.45))
      .multiply(E(-p.bend * 0.45, 0, 0));
    let hip = V();
    const hipAt = (h: number) =>
      seated ? V(0, h, 0) : V(mid.x * 0.6 * (1 - skate) + p.sway + Math.sin(p.lean) * h, Math.cos(p.lean) * h, (sideways ? 0 : p.back) + mid.z * 0.55).add(sideways ? V(-p.back * 0.6, 0, 0) : V());
    const joint = (i: number) => V((i ? 1 : -1) * BODY.hipHalf, -0.03, 0).applyQuaternion(pelvisQ).add(hip);
    for (let h = p.hip, n = 0; n < 12; n++, h -= 0.03) {
      hip = hipAt(h);
      if (seated || [0, 1].every((i) => joint(i).distanceTo(ankles[i]) <= leg)) break;
    }

    // --- Dos : du bassin au buste, courbé ---
    const chestQ = new THREE.Quaternion()
      .setFromAxisAngle(V(0, 0, 1), -p.chest)
      .multiply(E(0, facing + p.twist, 0))
      .multiply(E(-p.bend, 0, 0));
    const pelvisUp = V(0, 1, 0).applyQuaternion(pelvisQ);
    const chestUp = V(0, 1, 0).applyQuaternion(chestQ);
    const pelvisX = V(1, 0, 0).applyQuaternion(pelvisQ);
    const chestX = V(1, 0, 0).applyQuaternion(chestQ);
    const waist = hip.clone().addScaledVector(pelvisUp, 0.12);
    const neck = waist.clone().addScaledVector(pelvisUp, 0.05).addScaledVector(chestUp, BODY.spine - 0.17);
    const low = hip.clone().addScaledVector(pelvisUp, -0.13);
    const high = neck.clone().addScaledVector(chestUp, 0.07);
    const span = BODY.spine + 0.2;
    const spineAt = (t: number, out: THREE.Vector3) => {
      // Bas : droit dans l'axe du bassin ; haut : droit dans l'axe du buste ; entre les deux, un arc.
      const s = t * span;
      const a = 0.17;
      const b = span - 0.27;
      if (s <= a) out.copy(low).addScaledVector(pelvisUp, s);
      else if (s >= b) out.copy(high).addScaledVector(chestUp, s - span);
      else {
        const u = (s - a) / (b - a);
        const p0 = V().copy(low).addScaledVector(pelvisUp, a);
        const p3 = V().copy(high).addScaledVector(chestUp, b - span);
        const len = (b - a) / 3;
        const p1 = p0.clone().addScaledVector(pelvisUp, len);
        const p2 = p3.clone().addScaledVector(chestUp, -len);
        out
          .copy(p0)
          .multiplyScalar((1 - u) ** 3)
          .addScaledVector(p1, 3 * u * (1 - u) ** 2)
          .addScaledVector(p2, 3 * u * u * (1 - u))
          .addScaledVector(p3, u ** 3);
      }
    };
    this.torso.fit(spineAt, (t, out) => out.lerpVectors(pelvisX, chestX, clamp((t - 0.2) / 0.45, 0, 1)));
    this.seatPants.fit(
      (t, out) => out.copy(hip).addScaledVector(pelvisUp, -0.17 + t * 0.2),
      (_t, out) => out.copy(pelvisX),
    );

    // --- Jambes ---
    for (const i of [0, 1]) {
      const from = joint(i);
      const ahead = V(sideways ? 0 : (i ? 1 : -1) * 0.08, 0.1, -1).applyQuaternion(footQ[i]);
      const k = solveLimb(from, ankles[i], BODY.thigh, BODY.shin, ahead);
      this.legs[i].fit(
        (t, out) => bent(from, k.mid, k.end, BODY.thigh, BODY.shin, t, out, 0.085),
        (_t, out) => out.copy(k.axis),
      );
      this.boots[i].position.copy(ankles[i]);
      this.boots[i].quaternion.copy(footQ[i]);
      const up = k.mid.clone().sub(k.end).normalize();
      this.cuffs[i].position.copy(ankles[i]);
      this.cuffs[i].quaternion.setFromRotationMatrix(frame(up, k.axis));
    }

    // --- Bras, mains, bâtons ---
    const chestAt = (x: number, y: number, z: number) => V(x, y - BODY.spine, z).applyQuaternion(chestQ).add(neck);
    for (const i of [0, 1]) {
      const m = i ? 1 : -1;
      const from = chestAt(m * BODY.shoulderHalf, BODY.shoulder, 0);
      const goal = i ? chestAt(p.rx, p.ry, p.rz) : chestAt(p.lx, p.ly, p.lz);
      if (i && p.hold > 0.01) {
        // Grab : la main va sur le ski, là où il est vraiment.
        const ski = this.skis[board ? 0 : p.gx < 0 ? 0 : 1];
        const on = V(board ? p.gx : p.gx < 0 ? p.gx + p.gap : p.gx - p.gap, p.gy, p.gz).applyQuaternion(ski.quaternion).add(ski.position);
        goal.lerp(on, clamp(p.hold, 0, 1));
      }
      const hint = V(m * 0.5, -0.75, 0.42).applyQuaternion(chestQ);
      const a = solveLimb(from, goal, BODY.upperArm, BODY.foreArm, hint);
      const root = from.clone().lerp(chestAt(0, BODY.shoulder - 0.01, 0), 0.22);
      this.arms[i].fit(
        (t, out) => bent(root, a.mid, a.end, BODY.upperArm, BODY.foreArm, t, out, 0.06),
        (_t, out) => out.copy(a.axis).negate(),
      );
      const hand = this.hands[i];
      hand.position.copy(a.end);
      const down = a.end.clone().sub(a.mid).normalize();
      hand.quaternion.setFromRotationMatrix(frame(down.clone().negate(), chestX));
      const pole = this.poles[i];
      if (pole) {
        const d = (i ? V(p.rpx, p.rpy, p.rpz) : V(p.lpx, p.lpy, p.lpz)).normalize();
        pole.position.copy(a.end).addScaledVector(down, 0.075);
        pole.quaternion.setFromUnitVectors(V(0, -1, 0), d);
        // La pointe ne passe pas sous la neige.
        const tip = pole.position.y + d.y * 1.2;
        if (tip < 0.0 && !seated && p.hold < 0.5) {
          const y = clamp(-pole.position.y / 1.2, -1, 1);
          const flat = Math.hypot(d.x, d.z) || 1;
          const r = Math.sqrt(1 - y * y) / flat;
          pole.quaternion.setFromUnitVectors(V(0, -1, 0), V(d.x * r, y, d.z * r).normalize());
        }
      }
    }

    // --- Tête : dans l'axe du cou, le regard à l'horizontale ---
    this.head.position.copy(neck).addScaledVector(chestUp, BODY.head * 0.75).add(V(0, BODY.head * 0.25, 0));
    this.head.quaternion.copy(
      new THREE.Quaternion()
        .setFromAxisAngle(V(0, 0, 1), -p.chest * 0.45)
        .multiply(E(0, facing * 0.35 + p.twist * 0.6 + p.look, 0))
        .multiply(E(-0.1 - p.bend * 0.16, 0, 0)),
    );
  }

  /** Libère la mémoire de la carte graphique. */
  dispose(): void {
    for (const o of [this.root, this.shadow])
      o.traverse((m) => {
        if (m instanceof THREE.Mesh) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
      });
  }
}

/** Repère dont Y suit `up` et X va au plus près de `x`. */
function frame(up: THREE.Vector3, x: THREE.Vector3): THREE.Matrix4 {
  const a = x.clone().addScaledVector(up, -x.dot(up)).normalize();
  const b = new THREE.Vector3().crossVectors(a, up);
  return new THREE.Matrix4().makeBasis(a, up, b);
}
