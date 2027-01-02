/**
 * Le personnage du jeu : un skieur (sa taille se règle, voir `SIZES`) ou un snowboardeur,
 * aux proportions d'un adulte.
 *
 * Son corps n'est pas un empilement de pièces : la veste, les manches et le pantalon sont des
 * surfaces continues, retendues à chaque image sur un squelette (bassin, dos, genoux, coudes).
 * Les pieds restent sur les skis et les mains où l'on veut : genoux et coudes en découlent.
 *
 * Les postures suivent la technique enseignée en école de ski : skis parallèles, jambes
 * inclinées dans le virage et buste qui reste droit, tourné vers la pente ; on se grandit entre
 * deux virages en plantant le bâton, on fléchit dans la courbe ; chasse-neige à petite vitesse ;
 * lancé, on freine en dérapage, skis en travers ; pas de patineur pour avancer sur le plat.
 * À pied, il porte ses skis sur le dos.
 *
 * Repère du personnage : X à droite, Y perpendiculaire à la neige, −Z vers l'avant.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { airPose, type Grip } from './airPoses';
import { CUTS, DEFAULT_LOOK, SKINS, type Cut, type Fit, type SkierLook } from './outfits';
import { type Grab, SKATE_MAX } from './physics';
import { SIZES } from './settings';
import { skateBody, skateLeg, type SkateLeg } from './skate';
import { strideOf, walkLeg, type Foot } from './walk';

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

/** À pied : la cheville au-dessus de la semelle (m). */
const SOLE = 0.112;

/** Taille du personnage debout, casque et chaussures compris (m), à l'échelle 1 (voir `SIZES`). */
export const SKIER_HEIGHT = BODY.hip + BODY.spine + BODY.head + BODY.helmet;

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

/** Un anneau d'une surface : position le long du membre (0 à 1), demi-largeur, demi-épaisseur, couleur, décalage vers l'arrière. */
type Ring = [at: number, rx: number, rz: number, color: string, oz?: number];

interface SleeveOptions {
  segs?: number;
  /**
   * Coupe du vêtement (fermetures, coutures, poches), dessinée par-dessus les bandes de couleur :
   * `x` fait le tour (0 à 1, comme `paint`), `y` va du bas (0) au haut (1) du trajet.
   */
  art?: (pen: Pen) => void;
  /** Couleur selon l'anneau et l'angle (0 à 1, 0 à droite, 0,25 derrière, 0,75 devant) : bandes, poches, empiècements. */
  paint?: (ring: number, angle: number) => string | undefined;
  /** Plis du tissu : force (0 : lisse) selon la position le long du membre. */
  folds?: (at: number) => number;
  /** Longueur du membre (m), pour la taille du grain du tissu. */
  long?: number;
  /** Section plutôt carrée (plus de 0) qu'ovale. */
  square?: number;
  /** Une veste longue ou ample passe plus loin devant les cuisses : de combien en plus (m), selon la hauteur. */
  drape?: (t: number) => number;
}

/** La même couleur, plus sombre. */
const shade = (hex: string, k: number) => `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`;

/** Un crayon pour la coupe des vêtements : lignes et aplats, qui font le tour sans couture. */
interface Pen {
  line: (pts: [number, number][], width: number, color: string) => void;
  fill: (pts: [number, number][], color: string) => void;
}

/** L'image d'un vêtement : ses bandes de couleur au bord net, puis sa coupe. Rien hors d'un navigateur. */
function garment(rings: Ring[], art: (pen: Pen) => void): THREE.Texture | undefined {
  if (typeof document === 'undefined') return undefined;
  const c = document.createElement('canvas');
  const W = (c.width = 512);
  const H = (c.height = 512);
  const g = c.getContext('2d');
  if (!g) return undefined;
  const y = (v: number) => (1 - v) * H;
  rings.forEach((r, i) => {
    g.fillStyle = r[3];
    const to = i + 1 < rings.length ? rings[i + 1][0] : 1;
    g.fillRect(0, Math.floor(y(to)), W, Math.ceil(y(r[0]) - y(to)) + 1);
  });
  const draw = (pts: [number, number][], end: () => void) => {
    // Trois fois, pour passer par-dessus le raccord.
    for (const o of [-1, 0, 1]) {
      g.beginPath();
      pts.forEach(([u, v], i) => (i ? g.lineTo((u + o) * W, y(v)) : g.moveTo((u + o) * W, y(v))));
      end();
    }
  };
  g.lineJoin = g.lineCap = 'round';
  art({
    line: (pts, width, color) => {
      g.strokeStyle = color;
      g.lineWidth = width * W;
      draw(pts, () => g.stroke());
    },
    fill: (pts, color) => {
      g.fillStyle = color;
      draw(pts, () => (g.closePath(), g.fill()));
    },
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Une surface souple (manche, jambe de pantalon, veste) tendue sur une ligne qui se plie. */
class Sleeve {
  readonly mesh: THREE.Mesh;
  /** Cuisses gauche et droite levées (0 à 1) : le devant du bas de la veste se pose dessus. */
  lap: [number, number] = [0, 0];
  private pos: Float32Array;
  private nor: Float32Array;
  private geo = new THREE.BufferGeometry();
  private centers: THREE.Vector3[];
  /** Contour de chaque anneau, plis compris (une fois pour toutes). */
  private outline: Float32Array;
  private segs: number;
  private drape: number[];
  private t = V();
  private b = V();
  private a = V();

  constructor(
    readonly rings: Ring[],
    mat: THREE.Material,
    o: SleeveOptions = {},
  ) {
    const segs = (this.segs = o.segs ?? 18);
    const n = rings.length * (segs + 1);
    this.pos = new Float32Array(n * 3);
    this.nor = new Float32Array(n * 3);
    this.outline = new Float32Array(n * 2);
    const col = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const weave = new Float32Array(n * 2);
    const c = new THREE.Color();
    const idx: number[] = [];
    const p = 1 - (o.square ?? 0) * 0.5;
    rings.forEach((r, i) => {
      const deep = o.folds?.(r[0]) ?? 0;
      for (let k = 0; k <= segs; k++) {
        const w = ((k % segs) / segs) * Math.PI * 2;
        const j = i * (segs + 1) + k;
        // Des plis en travers, irréguliers, différents devant et derrière.
        const at = r[0] * (o.long ?? 1) * 100;
        const fold = 1 + deep * (0.6 * Math.sin(at * 1.15 + 2.1 * Math.sin(w + 0.6)) + 0.4 * Math.sin(at * 0.6 + w * 3 + 1.3));
        const [cs, sn] = [Math.cos(w), Math.sin(w)];
        this.outline.set([Math.sign(cs) * Math.abs(cs) ** p * r[1] * fold, Math.sign(sn) * Math.abs(sn) ** p * r[2] * fold + (r[4] ?? 0)], j * 2);
        c.set(o.paint?.(i, (k % segs) / segs) ?? r[3]);
        col.set([c.r, c.g, c.b], j * 3);
        uv.set([k / segs, r[0]], j * 2);
        weave.set([(k / segs) * Math.max(1, Math.round((r[1] + r[2]) * 12)), (r[0] * (o.long ?? 1)) / 0.32], j * 2);
        if (i && k) {
          const q = j - segs - 1;
          idx.push(q - 1, j - 1, q, q, j - 1, j);
        }
      }
    });
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nor, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.geo.setAttribute('uv1', new THREE.BufferAttribute(weave, 2));
    this.geo.setIndex(idx);
    const map = o.art && garment(rings, o.art);
    if (map && mat instanceof THREE.MeshStandardMaterial) {
      mat = mat.clone();
      Object.assign(mat, { map, vertexColors: false });
    }
    this.centers = rings.map(() => V());
    this.drape = rings.map((q) => o.drape?.(q[0]) ?? 0);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
  }

  /** Retend la surface : `path(t)` donne la ligne du milieu, `side(t)` la direction de la largeur. */
  fit(path: (t: number, out: THREE.Vector3) => void, side: (t: number, out: THREE.Vector3) => void): void {
    const { rings, segs, centers, pos, nor, outline, t, a, b } = this;
    const row = segs + 1;
    const last = rings.length - 1;
    rings.forEach((r, i) => path(r[0], centers[i]));
    rings.forEach((r, i) => {
      t.copy(centers[Math.min(last, i + 1)]).sub(centers[Math.max(0, i - 1)]).normalize();
      side(r[0], a);
      a.addScaledVector(t, -a.dot(t)).normalize();
      b.crossVectors(a, t).normalize();
      const c = centers[i];
      const low = this.lap[0] || this.lap[1] ? Math.max(0, 1 - r[0] / 0.34) : 0;
      const wide = this.drape[i];
      for (let k = 0; k <= segs; k++) {
        const j = (i * row + k) * 3;
        const u = outline[(i * row + k) * 2];
        const v = outline[(i * row + k) * 2 + 1];
        const right = clamp(u / r[1] / 2 + 0.5, 0, 1);
        const thigh = low && v < 0.03 * Math.sign(wide) ? low * smooth(((wide ? 0.03 - v : -v) / r[2]) * (wide ? 2.6 : 1.8)) * (this.lap[0] * (1 - right) + this.lap[1] * right) : 0;
        const up = thigh * 0.07;
        const w = v - thigh * (0.17 + wide);
        pos[j] = c.x + a.x * u + b.x * w + t.x * up;
        pos[j + 1] = c.y + a.y * u + b.y * w + t.y * up;
        pos[j + 2] = c.z + a.z * u + b.z * w + t.z * up;
      }
    });
    // La lumière suit la surface telle qu'elle est, plis compris.
    for (let i = 0; i <= last; i++) {
      const lo = Math.max(0, i - 1) * row;
      const hi = Math.min(last, i + 1) * row;
      for (let k = 0; k <= segs; k++) {
        const m = k % segs;
        const p = (i * row + ((m + segs - 1) % segs)) * 3;
        const q = (i * row + m + 1) * 3;
        const d = (lo + m) * 3;
        const e = (hi + m) * 3;
        const [ux, uy, uz] = [pos[q] - pos[p], pos[q + 1] - pos[p + 1], pos[q + 2] - pos[p + 2]];
        const [vx, vy, vz] = [pos[e] - pos[d], pos[e + 1] - pos[d + 1], pos[e + 2] - pos[d + 2]];
        let nx = vy * uz - vz * uy;
        let ny = vz * ux - vx * uz;
        let nz = vx * uy - vy * ux;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l;
        ny /= l;
        nz /= l;
        const j = (i * row + k) * 3;
        nor[j] = nx;
        nor[j + 1] = ny;
        nor[j + 2] = nz;
      }
    }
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
  if (geo.getAttribute('uv')) geo.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = geo.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/**
 * Un ski (ou une planche) freestyle, à double spatule : le talon est arrondi et relevé comme la
 * spatule avant, pour glisser aussi en marche arrière. Bouts en demi-cercle, relevé court et
 * progressif, taille cintrée sous le pied. Semelle à y = 0, avant vers −Z.
 */
function skiGeometry(o: { front: number; back: number; tip: number; waist: number; tail: number; tipRise: number; tailRise: number; round: number; bend: number; color: string; dark: string }): THREE.BufferGeometry {
  const rows: { z: number; w: number; y: number; thin: number }[] = [];
  // Des tranches serrées dans les bouts arrondis, plus larges au milieu.
  const zs: number[] = [];
  const END = 12;
  for (let i = 0; i <= END; i++) zs.push(-o.front + o.round * (1 - Math.cos((i / END) * (Math.PI / 2))));
  const MID = 26;
  for (let i = 1; i < MID; i++) zs.push(-o.front + o.round + ((o.front + o.back - 2 * o.round) * i) / MID);
  for (let i = END; i >= 0; i--) zs.push(o.back - o.round * (1 - Math.cos((i / END) * (Math.PI / 2))));
  for (const z of zs) {
    const front = z < 0;
    const len = front ? o.front : o.back;
    const f = Math.abs(z) / len;
    const e = len - Math.abs(z);
    // Ligne de cotes jusqu'au point le plus large, puis le bout bien rond.
    const wide = o.waist + ((front ? o.tip : o.tail) - o.waist) * Math.min(1, f / (1 - o.round / len)) ** 2;
    const k = Math.max(0, 1 - e / o.round);
    const w = Math.max(0.002, wide * (1 - k ** 2.25) ** (1 / 2.25));
    const lift = Math.max(0, 1 - e / o.bend);
    rows.push({ z, w, y: (front ? o.tipRise : o.tailRise) * lift ** 2.1, thin: 1 - 0.55 * Math.max(0, 1 - e / (o.bend * 1.2)) });
  }
  const T = 0.017;
  const pos: number[] = [];
  const col: number[] = [];
  const main = new THREE.Color(o.color);
  const deep = new THREE.Color(o.dark);
  const pale = main.clone().lerp(new THREE.Color('#ffffff'), 0.75);
  const steel = new THREE.Color('#aab2bb');
  const black = new THREE.Color('#16191d');
  const quad = (a: number[], b: number[], c: number[], d: number[], k: THREE.Color) => {
    for (const p of [a, b, c, a, c, d]) {
      pos.push(...p);
      col.push(k.r, k.g, k.b);
    }
  };
  for (let i = 0; i + 1 < rows.length; i++) {
    const p = rows[i];
    const q = rows[i + 1];
    const z = (p.z + q.z) / 2;
    const e = (z < 0 ? o.front : o.back) - Math.abs(z);
    // Dessin du dessus : bouts foncés à filet clair, pareils devant et derrière.
    const band = e < o.bend * 0.62 ? deep : e < o.bend * 0.7 ? pale : main;
    const line = e < o.bend * 0.7 ? band : deep;
    const [a, b] = [p.y + T * p.thin, q.y + T * q.thin];
    for (const [l, r, k] of [
      [-1, -0.3, band],
      [-0.3, -0.12, line],
      [-0.12, 0.12, e < o.bend * 0.62 ? main : band],
      [0.12, 0.3, line],
      [0.3, 1, band],
    ] as const)
      quad([p.w * l, a, p.z], [q.w * l, b, q.z], [q.w * r, b, q.z], [p.w * r, a, p.z], k);
    // Semelle : noire, à la couleur du ski dans les spatules (on la voit de derrière).
    quad([-p.w, p.y, p.z], [p.w, p.y, p.z], [q.w, q.y, q.z], [-q.w, q.y, q.z], e < o.bend * 0.8 ? main : black);
    quad([p.w, p.y, p.z], [p.w, a, p.z], [q.w, b, q.z], [q.w, q.y, q.z], steel);
    quad([-p.w, a, p.z], [-p.w, p.y, p.z], [-q.w, q.y, q.z], [-q.w, b, q.z], steel);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Un volume lisse qui suit une ligne : [centre x, y, z, demi-largeur, demi-hauteur], bouts fermés. */
function hull(rows: [number, number, number, number, number][], along: 'y' | 'z', segs = 14): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  rows.forEach(([x, y, z, a, b], i) => {
    for (let k = 0; k < segs; k++) {
      const w = (k / segs) * Math.PI * 2;
      const [u, v] = [Math.cos(w) * a, Math.sin(w) * b];
      if (along === 'z') pos.push(x + u, y + v, z);
      else pos.push(x + u, y, z - v);
      const m = (k + 1) % segs;
      if (i) idx.push((i - 1) * segs + k, (i - 1) * segs + m, i * segs + k, i * segs + k, (i - 1) * segs + m, i * segs + m);
    }
  });
  const cap = (i: number, flip: boolean) => {
    const c = pos.length / 3;
    pos.push(rows[i][0], rows[i][1], rows[i][2]);
    for (let k = 0; k < segs; k++) {
      const [a, b] = [i * segs + k, i * segs + ((k + 1) % segs)];
      idx.push(c, flip ? b : a, flip ? a : b);
    }
  };
  cap(0, true);
  cap(rows.length - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * La coque du casque : `L(a)` donne jusqu'où elle descend selon le côté (a = 0 : devant, π :
 * derrière). Renvoie aussi la ligne de son bord, pour le jonc et la visière.
 */
function helmetShell(color: string, stripe: string): { shell: THREE.BufferGeometry; rim: THREE.Vector3[]; vents: THREE.BufferGeometry[] } {
  const ease = (x: number, lo: number, hi: number) => smooth((x - lo) / (hi - lo));
  const down = (a: number) => {
    const c = Math.cos(a);
    return Math.PI * (c > 0 ? 0.6 - 0.145 * ease(c, 0.35, 0.9) : 0.6 + 0.085 * ease(-c, 0.1, 0.9));
  };
  const at = (a: number, th: number) => {
    const s = Math.sin(th);
    const back = Math.max(0, -Math.cos(a));
    // Un peu plus long derrière, une arête douce au sommet.
    return V(Math.sin(a) * s * 0.116, Math.cos(th) * 0.127 + 0.02, -Math.cos(a) * s * (0.128 + back * 0.012) + 0.006);
  };
  const A = 36;
  const H = 14;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const [c1, c2] = [new THREE.Color(color), new THREE.Color(stripe)];
  for (let j = 0; j <= H; j++)
    for (let i = 0; i <= A; i++) {
      const a = (i / A) * Math.PI * 2;
      const p = at(a, (down(a) * j) / H);
      pos.push(p.x, p.y, p.z);
      const c = Math.abs(p.x) < 0.02 && p.y > 0.06 ? c2 : c1;
      col.push(c.r, c.g, c.b);
      if (i && j) {
        const q = j * (A + 1) + i;
        idx.push(q - A - 2, q - 1, q - A - 1, q - A - 1, q - 1, q);
      }
    }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  shell.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  shell.setIndex(idx);
  shell.computeVertexNormals();
  const rim = Array.from({ length: A }, (_, i) => at((i / A) * Math.PI * 2, down((i / A) * Math.PI * 2)));
  // Aérations : des fentes sombres, posées à plat sur la coque, dans le sens de la marche.
  const vents = [-1, 1].flatMap((k) =>
    [[0.62, 0.7], [1.35, 0.5], [2.35, 0.62]].map(([a, th]) => {
      const p = at(k * a, th);
      const n = p.clone().sub(V(0, 0.02, 0.006)).divide(V(0.0135, 0.0161, 0.0169)).normalize();
      const f = V(0, 0, 1).addScaledVector(n, -n.z).normalize();
      const g = new THREE.SphereGeometry(0.01, 10, 6).scale(0.75, 0.3, 2.3);
      return g.applyMatrix4(new THREE.Matrix4().makeBasis(V().crossVectors(n, f), n, f).setPosition(p));
    }),
  );
  return { shell, rim, vents };
}

/** Une plaque bombée devant le visage (écran du masque, monture), avec le creux du nez. */
function visor(r: number, half: number, low: number, high: number, notch: number): THREE.BufferGeometry {
  const A = 22;
  const H = 6;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= H; j++)
    for (let i = 0; i <= A; i++) {
      const u = (i / A) * 2 - 1;
      const a = u * half;
      // Coins arrondis, et le bas remonte au-dessus du nez.
      const round = Math.sqrt(Math.max(0, 1 - Math.abs(u) ** 5));
      const mid = (low + high) / 2;
      const b = mid + (low - mid) * round + notch * Math.exp(-((u / 0.17) ** 2));
      const t = mid + (high - mid) * round;
      const y = b + ((t - b) * j) / H;
      const bulge = 1 + 0.035 * (1 - ((2 * j) / H - 1) ** 2);
      pos.push(Math.sin(a) * r * 0.95 * bulge, y, -Math.cos(a) * r * bulge);
      if (i && j) {
        const q = j * (A + 1) + i;
        idx.push(q - A - 2, q - A - 1, q - 1, q - A - 1, q, q - 1);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Un verre de lunettes, arrondi, posé devant un œil : centré sur l'angle `mid`, large de deux fois `half`. */
function lens(r: number, mid: number, half: number, low: number, high: number): THREE.BufferGeometry {
  const A = 12;
  const H = 6;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= H; j++)
    for (let i = 0; i <= A; i++) {
      const u = (i / A) * 2 - 1;
      const h = (high - low) * 0.5 * Math.sqrt(Math.max(0, 1 - Math.abs(u) ** 3.2));
      const a = mid + u * half;
      pos.push(Math.sin(a) * r * 0.95, (low + high) / 2 + ((2 * j) / H - 1) * h, -Math.cos(a) * r);
      if (i && j) {
        const q = j * (A + 1) + i;
        idx.push(q - A - 2, q - A - 1, q - 1, q - A - 1, q, q - 1);
      }
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Les cheveux et les oreilles, sous un bonnet ou un bandeau ; `full` : tout le crâne se voit. */
function hairOf(hex: string, full: boolean): THREE.BufferGeometry[] {
  return [
    // La nuque, et les tempes.
    tint(ball(0.1, 0, -0.03, 0.024, 0.9, 0.86, 0.88, 18), hex),
    ...(full
      ? [
          tint(ball(0.106, 0, 0.022, 0.012, 0.9, 1.02, 0.98, 22), hex),
          // Quelques mèches, ramenées sur le côté.
          ...[-0.05, -0.02, 0.012, 0.045].map((x, i) => tint(ball(0.036, x, 0.108 + 0.006 * Math.sin(i * 2), -0.045 + 0.012 * i, 1, 0.55, 1.5, 10), hex)),
        ]
      : []),
  ];
}

/** Un bonnet à revers et pompon. */
function beanie(hex: string, accent: string): THREE.BufferGeometry[] {
  const dome = hull(
    [
      [0, 0.03, 0.006, 0.103, 0.116],
      [0, 0.07, 0.008, 0.102, 0.114],
      [0, 0.105, 0.012, 0.087, 0.096],
      [0, 0.134, 0.016, 0.058, 0.064],
      [0, 0.15, 0.018, 0.022, 0.026],
    ],
    'y',
    26,
  );
  const cuff = hull([[0, 0.02, 0.005, 0.104, 0.117], [0, 0.024, 0.005, 0.109, 0.122], [0, 0.062, 0.007, 0.109, 0.122], [0, 0.068, 0.007, 0.103, 0.115]], 'y', 26);
  const puff = [0, 1, 2, 3, 4, 5].map((i) => ball(0.02, 0.014 * Math.cos(i * 1.05), 0.168 + 0.007 * (i % 2), 0.018 + 0.014 * Math.sin(i * 1.05), 1, 1, 1, 8));
  return [tint(dome, hex), tint(cuff, shade(hex, 0.8)), ...puff.map((b) => tint(b, accent))];
}

/** Un bandeau sur les oreilles. */
function headband(hex: string, accent: string): THREE.BufferGeometry[] {
  return [
    tint(hull([[0, 0.016, 0.006, 0.101, 0.113], [0, 0.02, 0.006, 0.105, 0.117], [0, 0.066, 0.008, 0.104, 0.115], [0, 0.07, 0.008, 0.1, 0.111]], 'y', 26), hex),
    tint(hull([[0, 0.036, 0.007, 0.1052, 0.1172], [0, 0.0365, 0.007, 0.1062, 0.1182], [0, 0.049, 0.0075, 0.106, 0.118], [0, 0.0495, 0.0075, 0.105, 0.117]], 'y', 26), accent),
  ];
}

/** Un petit sac à dos, attaché au haut du dos (repère de la capuche : le cou). */
export function backpack(hex: string, accent: string): THREE.BufferGeometry {
  return mergeGeometries([
    tint(hull([[0, -0.46, 0.17, 0.1, 0.03], [0, -0.445, 0.178, 0.125, 0.05], [0, -0.3, 0.19, 0.132, 0.062], [0, -0.16, 0.184, 0.126, 0.056], [0, -0.085, 0.165, 0.108, 0.042], [0, -0.065, 0.155, 0.08, 0.02]], 'y', 20), hex),
    // Une poche, et la pelle rangée dehors.
    tint(hull([[0, -0.42, 0.235, 0.07, 0.01], [0, -0.41, 0.238, 0.088, 0.02], [0, -0.28, 0.245, 0.086, 0.022], [0, -0.265, 0.24, 0.07, 0.01]], 'y', 16), shade(hex, 0.75)),
    tint(box(0.16, 0.012, 0.01, 0, -0.34, 0.267), accent),
    tint(box(0.012, 0.3, 0.012, 0.07, -0.24, 0.252), '#aeb6bf'),
  ])!;
}

/** Le grain du tissu et ses petits faux plis, en relief (se répète). */
function clothTexture(size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [u, v] = [x / size, y / size];
      const crease = Math.sin(tau * (3 * v + 0.35 * Math.sin(tau * u) + 0.2 * Math.sin(tau * (2 * u + v)))) * 0.5 + 0.5;
      const soft = Math.sin(tau * (u * 2 - v)) * Math.sin(tau * (v * 2 + u)) * 0.5 + 0.5;
      const weave = ((x + y) % 4 < 2 ? 1 : 0) * 0.06;
      data.fill(Math.round(255 * Math.min(1, crease ** 2 * 0.55 + soft * 0.35 + weave)), (y * size + x) * 4, (y * size + x) * 4 + 3);
      data[(y * size + x) * 4 + 3] = 255;
    }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.channel = 1;
  tex.needsUpdate = true;
  return tex;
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

/** Freiner à skis : lancé à plus que ça (m/s), on met les skis en travers ; moins vite, on fait le chasse-neige. */
export const SLIP_SPEED = 6;
/** En travers, l'angle des skis avec la marche (radians). */
const ACROSS = 1.32;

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
  /** Tiré par la perche d'un téléski. */
  tow?: boolean;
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
  /** Déséquilibre après une réception limite (0 à 1). */
  wobble?: number;
  /** Il glisse sur un box. */
  box?: boolean;
  /** Le film passe à l'envers (« Rembobiner »). */
  back?: boolean;
  /** À pied, les skis sur le dos : avancée dans la foulée (0 à 1), et ce que font ses mains. */
  walk?: { at: number; busy?: 'probe' | 'stoop' };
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
  /** Tête relevée, et buste penché vers un côté du corps (vers l'arrière de la planche si positif). */
  nod: 0,
  tilt: 0,
  /** Skis : demi-écart, chasse-neige (angle), avance du ski intérieur, relevés vers l'avant, recul. */
  gap: 0.12,
  wedge: 0,
  lead: 0,
  pitch: 0,
  footY: 0,
  footZ: 0,
  cross: 0,
  /** En l'air : un ski relevé et l'autre baissé, skis ouverts vers l'extérieur, ski droit plus haut que le gauche. */
  scissor: 0,
  flare: 0,
  liftD: 0,
  /** Les deux skis (ou la planche) ensemble : pivotés sous le corps, basculés de côté, décalés à droite. */
  swing: 0,
  roll: 0,
  footX: 0,
  /** Mains (repère du buste) : gauche puis droite. */
  lx: -0.3, ly: 0.2, lz: -0.36,
  rx: 0.3, ry: 0.2, rz: -0.36,
  /** Bâtons (direction, repère des skis) : gauche puis droite. */
  lpx: -0.12, lpy: -0.72, lpz: 0.68,
  rpx: 0.12, rpy: -0.72, rpz: 0.68,
  /** Mains sur les skis (1), gauche puis droite : elles vont à l'endroit de la figure (`grips`). */
  holdL: 0,
  hold: 0,
  switchYaw: 0,
  sink: 0,
  /** Part du pas de patineur dans le geste (0 à 1), et passage du corps d'un ski à l'autre (m, à droite). */
  skate: 0,
  sway: 0,
};
export type Pose = typeof POSE;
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
  hip: 'hip', back: 'hip', bend: 'trunk', lean: 'lean', chest: 'trunk', twist: 'trunk', look: 'look', nod: 'look', tilt: 'trunk',
  scissor: 'feet', flare: 'feet', liftD: 'feet', swing: 'feet', roll: 'feet', footX: 'feet',
  gap: 'feet', wedge: 'feet', lead: 'feet', pitch: 'feet', footY: 'feet', footZ: 'feet', cross: 'feet',
  lx: 'hands', ly: 'hands', lz: 'hands', rx: 'hands', ry: 'hands', rz: 'hands',
  lpx: 'poles', lpy: 'poles', lpz: 'poles', rpx: 'poles', rpy: 'poles', rpz: 'poles',
  hold: 'hold', holdL: 'hold', switchYaw: 'slow', sink: 'slow', skate: 'slow', sway: 'slow',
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
  /** À pied : la place de chaque pied, et à quel point il marche (0 à 1). */
  private feet?: [Foot, Foot];
  private gait = 0;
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
  private hood = new THREE.Group();
  readonly look: SkierLook;
  /** Les mesures de la coupe portée. */
  private fit: Fit = CUTS.classic;
  /** Planter de bâton : temps restant, côté, et sens du dernier virage. */
  private plant = 0;
  private plantSide = 1;
  private lastTurn = 0;
  /** Freinage en dérapage : skis en travers vers la droite (1), vers la gauche (−1), ou non (0). */
  private slip = 0;
  private clock = 0;
  private fresh = true;
  /** Où chaque main tient ses skis (gauche, droite), et depuis combien de temps la figure est tenue (s). */
  private grips: [Grip?, Grip?] = [];
  private held = 0;
  private lastGrab?: Grab;
  /** Le dernier saut était voulu (0 à 1 : à quel point il était armé), et la hauteur dont le corps se ramasse (m). */
  private popped = 0;
  private lastCharge = 0;
  private tucked = 0;

  /** `size` : échelle du personnage (1 = 1,85 m, casque et chaussures compris). */
  constructor(
    wear: Partial<SkierLook> = {},
    private size: number = SIZES.normal.scale,
  ) {
    const look = (this.look = { ...DEFAULT_LOOK, ...wear });
    const { board, cut } = look;
    const fit = (this.fit = CUTS[cut]);
    const cloth = clothTexture();
    const fabric = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, side: THREE.DoubleSide, bumpMap: cloth, bumpScale: 1.1, envMapIntensity: 0.55 });
    const knit = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, envMapIntensity: 0.4 });
    const hard = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.08, envMapIntensity: 0.8 });
    const tinted = (hex: string, k: number) => `#${new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), k).getHexString()}`;
    const jacket = look.jacket;
    const deepJacket = shade(jacket, 0.4);
    const light = cut === 'classic' || cut === 'patrol' ? look.accent : tinted(jacket, 0.85);
    const accent = look.accent;
    const pants = look.pants;
    const pantsDark = shade(pants, 0.62);
    const black = '#1b1e23';

    // --- Buste : veste technique, épaules larges, taille marquée, col montant et capuche ---
    const s = BODY.spine;
    const T = (h: number) => (h + 0.13 + fit.hem) / (s + 0.2 + fit.hem);
    /** La silhouette : hauteur au-dessus des hanches (m), demi-largeur, demi-épaisseur, recul. */
    const shape: [h: number, x: number, z: number, back?: number][] = [
      [-0.13, 0.195, 0.149],
      [-0.1, 0.197, 0.151],
      [-0.06, 0.193, 0.148, 0.004],
      [-0.01, 0.183, 0.14, 0.004],
      [0.05, 0.17, 0.13],
      [0.1, 0.166, 0.126, -0.003],
      [0.16, 0.169, 0.127, -0.005],
      [0.22, 0.178, 0.131, -0.007],
      [0.28, 0.189, 0.136, -0.007],
      [0.36, 0.2, 0.136, -0.003],
      [0.41, 0.201, 0.131, 0.002],
      [0.445, 0.193, 0.124, 0.006],
      [0.475, 0.17, 0.112, 0.009],
      [0.5, 0.136, 0.098, 0.009],
      [0.52, 0.107, 0.089, 0.006],
      [0.54, 0.091, 0.085, 0.002],
      [0.58, 0.086, 0.085],
      [0.6, 0.082, 0.082],
    ];
    const at = (h: number): [number, number, number] => {
      let n = 1;
      while (n < shape.length - 1 && shape[n][0] < h) n++;
      const [a, b] = [shape[n - 1], shape[n]];
      const t = clamp((h - a[0]) / (b[0] - a[0]), 0, 1);
      // Ample jusqu'aux épaules, la veste se referme toujours au cou.
      const wide = (1 + (fit.bust - 1) * (1 - smooth((h - 0.38) / 0.14))) * (fit.hem > 0.05 ? 1 + 0.05 * smooth((0.02 - h) / 0.2) : 1);
      return [(a[1] + (b[1] - a[1]) * t) * wide, (a[2] + (b[2] - a[2]) * t) * wide, (a[3] ?? 0) + ((b[3] ?? 0) - (a[3] ?? 0)) * t];
    };
    const ring = (h: number, color: string, k = 1): Ring => {
      const [x, z, back] = at(h);
      return [T(h), x * k, z * k, color, back];
    };
    const low = -0.13 - fit.hem;
    /** Les bandes de couleur de chaque coupe, du bas vers le haut : à partir de cette hauteur, cette couleur. */
    const bands: [number, string][] =
      cut === 'freestyle'
        ? [[low, deepJacket], [low + 0.045, jacket]]
        : cut === 'race'
          ? [[low, jacket]]
          : cut === 'retro'
            ? [[low, pants], [0.035, '#f5f5f5'], [0.075, jacket], [0.2, accent], [0.27, '#f5f5f5'], [0.3, '#fff200'], [0.33, jacket], [0.5, '#f5f5f5']]
            : cut === 'patrol'
              ? [[low, deepJacket], [low + 0.03, jacket], [0.02, '#e9edf0'], [0.055, jacket], [0.335, '#e9edf0'], [0.355, accent]]
              : cut === 'puffy'
                ? [[low, deepJacket], [low + 0.03, jacket], [0.52, accent]]
                : [[low, deepJacket], [low + 0.027, jacket], [0.28, light], [0.299, jacket]];
    const colorAt = (h: number) => bands.reduce((c, [from, hex]) => (h >= from - 1e-6 ? hex : c), bands[0][1]);
    const heights = new Set<number>(shape.map((q) => q[0]).filter((h) => h > low + 0.01));
    for (const [h] of bands) heights.add(h);
    // La doudoune : des boudins d'un peu plus de 7 cm, cousus.
    const baffle = 0.074;
    if (cut === 'puffy') for (let h = low + 0.03; h < 0.47; h += baffle / 4) heights.add(+h.toFixed(4));
    const swell = (h: number) => (cut === 'puffy' && h > low + 0.03 && h < 0.47 ? 0.945 + 0.085 * Math.abs(Math.sin(((h - low - 0.03) / baffle) * Math.PI)) ** 0.6 : 1);
    const bust: Ring[] = [ring(low, black, 0.9), ...[...heights].sort((a, b) => a - b).flatMap((h) => (bands.some(([b]) => b === h && h > low) ? [ring(h - 0.004, colorAt(h - 0.005), swell(h)), ring(h, colorAt(h), swell(h))] : [ring(h, colorAt(h), swell(h))])), [T(0.606), 0.072, 0.072, black]];
    this.torso = new Sleeve(bust, fabric, {
      segs: 32,
      long: 0.74,
      square: 0.24,
      folds: (t) => fit.folds * (0.02 * Math.max(0, 1 - Math.abs(t - 0.3) / 0.26) + 0.006),
      drape: (t) => (fit.hem > 0.05 ? 0.045 + 0.7 * Math.max(0, T(-0.1) - t) * (s + 0.2 + fit.hem) : 0),
      art: ({ line, fill }) => {
        const seam = shade(jacket, 0.62);
        const box2 = (x0: number, x1: number, y0: number, y1: number, hex: string) => fill([[x0, T(y0)], [x1, T(y0)], [x1, T(y1)], [x0, T(y1)]], hex);
        const straps = () => {
          // Les bretelles du sac, et sa sangle de poitrine.
          for (const m of [-1, 1]) line([[0.75 + m * 0.075, T(0.5)], [0.75 + m * 0.1, T(0.36)], [0.75 + m * 0.12, T(0.16)], [0.75 + m * 0.19, T(0.06)]], 0.026, black);
          line([[0.655, T(0.31)], [0.845, T(0.31)]], 0.008, black);
        };
        if (cut !== 'classic') {
          this.pattern(cut, { line, fill, box: box2, T, jacket, accent, seam, black });
          if (look.pack) straps();
          return;
        }
        for (const x of [0, 0.5]) {
          // Panneaux sombres sous les bras.
          fill([[x - 0.045, T(-0.1)], [x - 0.03, T(0.12)], [x - 0.012, T(0.25)], [x + 0.012, T(0.25)], [x + 0.03, T(0.12)], [x + 0.045, T(-0.1)]], deepJacket);
        }
        // Empiècement des épaules, devant et derrière.
        line([[0, T(0.37)], [0.12, T(0.345)], [0.25, T(0.335)], [0.38, T(0.345)], [0.5, T(0.37)]], 0.004, seam);
        line([[0.5, T(0.37)], [0.62, T(0.36)], [0.745, T(0.33)]], 0.004, seam);
        line([[1, T(0.37)], [0.88, T(0.36)], [0.755, T(0.33)]], 0.004, seam);
        // Fermeture sous rabat, poches biaisées à zip, poche de poitrine.
        line([[0.737, T(-0.12)], [0.737, T(0.6)]], 0.003, seam);
        line([[0.75, T(-0.12)], [0.75, T(0.6)]], 0.007, black);
        for (const m of [-1, 1]) {
          line([[0.75 + m * 0.075, T(0.13)], [0.75 + m * 0.115, T(0.0)]], 0.014, seam);
          line([[0.75 + m * 0.075, T(0.13)], [0.75 + m * 0.115, T(0.0)]], 0.005, black);
        }
        line([[0.815, T(0.41)], [0.815, T(0.335)]], 0.005, black);
        // Une petite montagne, sur le cœur et dans le dos.
        const peak = (x: number, y: number, k: number) => {
          fill([[x - 0.034 * k, T(y)], [x - 0.008 * k, T(y + 0.038 * k)], [x + 0.003 * k, T(y + 0.022 * k)], [x + 0.012 * k, T(y + 0.03 * k)], [x + 0.034 * k, T(y)]], light);
        };
        peak(0.67, 0.37, 0.75);
        peak(0.25, 0.375, 1.5);
        if (look.pack) straps();
      },
    });
    this.seatPants = new Sleeve(
      [
        [0, 0.05, 0.05, pants],
        [0.18, 0.13, 0.118, pants],
        [0.45, 0.17, 0.134, pants, 0.006],
        [0.75, 0.174, 0.134, pants, 0.004],
        [1, 0.162, 0.122, pants],
      ],
      fabric,
      { segs: 22, long: 0.2 },
    );
    this.root.add(this.torso.mesh, this.seatPants.mesh);
    // La capuche, posée sur le haut du dos.
    if (fit.hood) this.hood.add(
      new THREE.Mesh(
        mergeGeometries([
          tint(new THREE.TorusGeometry(0.093, 0.032, 10, 26, Math.PI * 1.36).rotateZ(-Math.PI * 0.18).rotateX(Math.PI / 2).scale(1.06, 0.92, 1), jacket),
          tint(ball(0.08, 0, -0.035, 0.085, 1.15, 0.95, 0.5, 16), jacket),
          tint(new THREE.TorusGeometry(0.083, 0.012, 6, 26, Math.PI * 1.36).rotateZ(-Math.PI * 0.18).rotateX(Math.PI / 2).translate(0, 0.024, 0), deepJacket),
        ])!.scale(fit.hood, fit.hood, fit.hood),
        knit,
      ),
    );
    // Un col roulé ou montant, pour les coupes sans capuche.
    else this.hood.add(new THREE.Mesh(tint(new THREE.TorusGeometry(0.078, 0.02, 8, 24).rotateX(Math.PI / 2).translate(0, 0.02, 0), cut === 'retro' ? '#f5f5f5' : jacket), knit));
    if (look.pack) this.hood.add(new THREE.Mesh(backpack(cut === 'patrol' ? '#2b3037' : shade(accent, 0.55), accent), fabric));
    this.root.add(this.hood);

    for (const side of [0, 1]) {
      const m = side ? 1 : -1;
      // Pantalon un peu ample : cuisse, genou, mollet, puis le bas qui recouvre la chaussure.
      const legRings: Ring[] = [
        [0, 0.086, 0.1, pants],
        [0.06, 0.092, 0.107, pants],
        [0.13, 0.097, 0.112, pants],
        [0.2, 0.098, 0.112, pants],
        [0.27, 0.093, 0.105, pants],
        [0.34, 0.088, 0.099, pants],
        [0.41, 0.083, 0.094, pants, -0.002],
        [0.46, 0.081, 0.094, pants, -0.005],
        [0.5, 0.079, 0.093, pants, -0.006],
        [0.54, 0.078, 0.089, pants, -0.002],
        [0.6, 0.077, 0.087, pants, 0.003],
        [0.67, 0.077, 0.088, pants, 0.005],
        [0.74, 0.076, 0.086, pants, 0.003],
        [0.8, 0.077, 0.087, pants],
        [0.85, 0.08, 0.092, pants, -0.003],
        [0.89, 0.085, 0.1, pants, -0.006],
        [0.92, 0.087, 0.104, pantsDark, -0.007],
        [0.94, 0.087, 0.105, pantsDark, -0.007],
        [0.942, 0.066, 0.078, black, -0.004],
      ].map(([t, x, z, hex, back]) => {
        // Sous une veste longue, le haut des cuisses ne s'élargit pas : il ne se voit pas, et passerait au travers.
        const ample = fit.hem > 0.05 ? 0.94 + (fit.leg - 0.94) * smooth(((t as number) - 0.2) / 0.28) : fit.leg;
        const wide = ample + (fit.ankle - fit.leg) * smooth(((t as number) - 0.6) / 0.3);
        // Bandes réfléchissantes du pisteur, guêtres blanches des années 80.
        const color = cut === 'patrol' && (t as number) >= 0.67 && (t as number) < 0.74 ? '#e9edf0' : cut === 'retro' && (t as number) >= 0.85 && (t as number) < 0.94 ? '#f5f5f5' : hex;
        return [t, (x as number) * wide, (z as number) * wide, color, back] as Ring;
      });
      const leg = new Sleeve(legRings, fabric, {
        segs: 22,
        long: 0.91,
        square: 0.1,
        folds: (t) => fit.folds * (0.012 + 0.03 * Math.max(0, 1 - Math.abs(t - 0.52) / 0.12) + 0.028 * Math.max(0, 1 - Math.abs(t - 0.84) / 0.12)),
        // Zip d'aération sur le côté, poche plaquée à rabat, genou articulé, bas renforcé.
        art: ({ line, fill }) => {
          const o = side ? 1 : 0.5;
          const seam = shade(pants, 0.6);
          const x = (d: number) => o + m * d;
          if (cut === 'race' || cut === 'retro') {
            // D'un seul tenant : une large bande sur le côté, sans poche.
            line([[o, 0.02], [o, 0.9]], cut === 'race' ? 0.07 : 0.1, accent);
            if (cut === 'race') line([[x(-0.07), 0.02], [x(-0.07), 0.9]], 0.014, '#f5f5f5');
            return;
          }
          line([[o, 0.02], [o, 0.88]], 0.006, seam);
          line([[o, 0.1], [o, 0.42]], 0.01, black);
          fill([[x(-0.04), 0.19], [x(-0.2), 0.19], [x(-0.2), 0.36], [x(-0.04), 0.36]], shade(pants, 0.86));
          line([[x(-0.04), 0.19], [x(-0.2), 0.19], [x(-0.2), 0.36], [x(-0.04), 0.36], [x(-0.04), 0.19]], 0.005, seam);
          line([[x(-0.035), 0.225], [x(-0.205), 0.225]], 0.006, seam);
          for (const y of [0.43, 0.57]) line([[0.6, y], [0.68, y + (y < 0.5 ? -0.015 : 0.015)], [0.82, y + (y < 0.5 ? -0.015 : 0.015)], [0.9, y]], 0.005, seam);
        },
      });
      const arm = new Sleeve(
        [
          [0, 0.02, 0.022, jacket],
          [0.025, 0.05, 0.056, jacket],
          [0.06, 0.068, 0.076, jacket],
          [0.11, 0.075, 0.083, jacket],
          [0.17, 0.074, 0.08, jacket],
          [0.24, 0.07, 0.075, jacket],
          [0.32, 0.066, 0.071, jacket],
          [0.4, 0.063, 0.068, jacket],
          [0.46, 0.062, 0.068, jacket],
          [0.51, 0.061, 0.068, jacket],
          [0.56, 0.06, 0.065, jacket],
          [0.63, 0.059, 0.062, jacket],
          [0.71, 0.057, 0.059, jacket],
          [0.715, 0.0575, 0.0595, light],
          [0.74, 0.0565, 0.0585, light],
          [0.745, 0.056, 0.058, jacket],
          [0.82, 0.053, 0.054, jacket],
          [0.88, 0.051, 0.052, jacket],
          [0.885, 0.049, 0.05, deepJacket],
          [0.95, 0.046, 0.047, deepJacket],
          [0.985, 0.036, 0.037, black],
        ].map(([t, x, z, c]) => {
          const a = t as number;
          const wide = 1 + (fit.arm - 1) * smooth(a / 0.12) * (1 - smooth((a - 0.84) / 0.1));
          const puff = cut === 'puffy' && a > 0.05 && a < 0.88 ? 0.95 + 0.1 * Math.abs(Math.sin(a * 24)) : 1;
          const sleeve =
            cut === 'retro' && a < 0.885 ? (a < 0.24 ? '#f5f5f5' : a < 0.46 ? accent : jacket) : cut === 'patrol' && a < 0.24 ? accent : (cut === 'freestyle' || cut === 'race' || cut === 'puffy') && c === light ? jacket : c;
          return [t, (x as number) * 0.93 * wide * puff, (z as number) * 0.92 * wide * puff, sleeve] as Ring;
        }),
        fabric,
        {
          art: ({ line }) => {
            if (cut === 'race') line([[side ? 0.5 : 0, 0.05], [side ? 0.5 : 0, 0.95]], 0.16, accent);
            if (cut === 'puffy') for (let t = 0.065; t < 0.88; t += Math.PI / 24) line([[0, t], [0.5, t], [1, t]], 0.008, shade(jacket, 0.62));
            line([[0.25, 0.02], [0.25, 0.88]], 0.006, shade(jacket, 0.62));
            line([[0.75, 0.1], [0.75, 0.88]], 0.004, shade(jacket, 0.7));
          },
          segs: 18, long: 0.57, folds: (t) => fit.folds * (0.01 + 0.034 * Math.max(0, 1 - Math.abs(t - 0.52) / 0.16) + 0.02 * Math.max(0, 1 - Math.abs(t - 0.84) / 0.1)) },
      );
      this.legs.push(leg);
      this.arms.push(arm);
      this.root.add(leg.mesh, arm.mesh);

      // Chaussure : coque galbée, semelle, boucles ; et le collier qui suit le tibia.
      const boot = new THREE.Group();
      const shellHex = '#2b3037';
      const steel = '#c9ced5';
      const shell = [
        tint(
          hull(
            [
              [0, -0.08, -0.18, 0.018, 0.012],
              [0, -0.073, -0.168, 0.04, 0.028],
              [0, -0.066, -0.135, 0.05, 0.041],
              [0, -0.056, -0.09, 0.052, 0.052],
              [0, -0.04, -0.045, 0.051, 0.068],
              [0, -0.026, 0.005, 0.05, 0.082],
              [0, -0.03, 0.05, 0.047, 0.078],
              [0, -0.042, 0.08, 0.036, 0.058],
              [0, -0.05, 0.092, 0.014, 0.024],
            ],
            'z',
          ),
          shellHex,
        ),
        tint(box(0.078, 0.022, 0.31, 0, -0.1, -0.045), '#0f1114'),
        ...(board
          ? [tint(box(0.1, 0.012, 0.05, 0, -0.008, -0.075), '#4a525c')]
          : [-0.06, -0.108].flatMap((z) => [tint(box(0.106, 0.01, 0.018, 0, -0.012 - (z + 0.06) * -0.5, z), steel), tint(box(0.012, 0.022, 0.034, m * 0.054, -0.026, z), steel)])),
      ];
      boot.add(new THREE.Mesh(mergeGeometries(shell)!, hard));
      const cuff = new THREE.Group();
      cuff.add(
        new THREE.Mesh(
          mergeGeometries([
            tint(hull([[0, -0.01, 0, 0.05, 0.058], [0, 0.05, 0.002, 0.056, 0.066], [0, 0.12, 0.002, 0.06, 0.07], [0, 0.19, -0.002, 0.063, 0.075], [0, 0.2, -0.002, 0.06, 0.072]], 'y'), '#434b55'),
            tint(hull([[0, 0.195, -0.002, 0.052, 0.063], [0, 0.225, -0.004, 0.054, 0.066], [0, 0.228, -0.004, 0.044, 0.055]], 'y'), '#14171b'),
            ...(board ? [] : [0.06, 0.13].flatMap((y) => [tint(box(0.11, 0.012, 0.026, 0, y, -0.056), steel), tint(box(0.012, 0.026, 0.04, m * 0.062, y, -0.03), steel)])),
          ])!,
          hard,
        ),
      );
      this.boots.push(boot);
      this.cuffs.push(cuff);
      this.root.add(boot, cuff);

      // Gant : manchette, paume, quatre doigts refermés sur la poignée, pouce.
      const hand = new THREE.Group();
      hand.add(
        new THREE.Mesh(
          mergeGeometries([
            tint(hull([[0, 0.03, 0, 0.049, 0.049], [0, 0.0, 0, 0.047, 0.047], [0, -0.022, 0, 0.038, 0.039]], 'y'), '#2b3037'),
            tint(ball(0.047, 0, -0.056, 0.004, 0.86, 1.06, 0.92), black),
            ...[-0.027, -0.009, 0.009, 0.027].map((x, i) => tint(ball(0.0165, x, -0.088 - (i % 3 ? 0.004 : 0), -0.022, 0.62, 1.1, 1.65, 10), black)),
            tint(ball(0.0155, -m * 0.03, -0.06, -0.038, 0.95, 1.5, 1.1, 10), black),
            tint(box(0.05, 0.03, 0.006, 0, -0.05, 0.046), deepJacket),
          ])!,
          knit,
        ),
      );
      this.hands.push(hand);
      this.root.add(hand);

      if (!board) {
        // Bâton : poignée moulée, dragonne, tube, petite rondelle, pointe.
        const pole = new THREE.Group();
        pole.add(
          new THREE.Mesh(
            mergeGeometries([
              tint(pipe(0.0165, 0.014, 0.13, 0, 0.0, 0, 10), black),
              tint(ball(0.019, 0, 0.068, 0, 1.1, 0.8, 1.1, 10), black),
              tint(new THREE.TorusGeometry(0.05, 0.005, 5, 14, Math.PI * 1.2).scale(0.55, 1, 1.6).rotateZ(-0.6).translate(0.012, 0.012, 0), '#2b3037'),
              tint(pipe(0.008, 0.0056, 1.06, 0, -0.59, 0, 8), '#d5dae0'),
              tint(pipe(0.0088, 0.0084, 0.2, 0, -0.22, 0, 8), jacket),
              tint(pipe(0.036, 0.03, 0.01, 0, -1.05, 0, 14), black),
              tint(pipe(0.006, 0.002, 0.07, 0, -1.14, 0, 6), '#8d949c'),
            ])!,
            hard,
          ),
        );
        pole.name = 'pole';
        this.poles.push(pole);
        this.root.add(pole);
      }
    }

    // --- Skis ou planche ---
    const deep = shade(look.skis, 0.22);
    const glide = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.05, side: THREE.DoubleSide, envMapIntensity: 0.5 });
    if (board) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(skiGeometry({ front: 0.79, back: 0.79, tip: 0.148, waist: 0.125, tail: 0.148, tipRise: 0.085, tailRise: 0.085, round: 0.2, bend: 0.3, color: look.skis, dark: deep }), glide));
      const parts: THREE.BufferGeometry[] = [];
      for (const z of [-0.26, 0.26]) {
        // Fixation : embase, spoiler dans le dos, sangles.
        const r = z < 0 ? 0.26 : -0.1;
        const put = (b: THREE.BufferGeometry, hex: string) => parts.push(tint(b.rotateY(r).translate(0, 0, z), hex));
        put(box(0.24, 0.02, 0.13, 0, 0.028, 0), '#15181c');
        put(hull([[-0.116, 0.035, 0, 0.012, 0.05], [-0.114, 0.08, 0, 0.012, 0.058], [-0.11, 0.15, 0, 0.011, 0.054], [-0.104, 0.205, 0, 0.009, 0.042], [-0.101, 0.235, 0, 0.005, 0.02]], 'y', 14), '#2a2f36');
        put(box(0.05, 0.03, 0.135, 0.075, 0.1, 0), '#2f353d');
        put(box(0.05, 0.03, 0.135, -0.01, 0.15, 0), '#2f353d');
      }
      g.add(new THREE.Mesh(mergeGeometries(parts)!, hard));
      g.name = 'ski';
      this.skis.push(g);
      this.root.add(g);
    } else
      for (let k = 0; k < 2; k++) {
        const g = new THREE.Group();
        // Cotes d'un ski freestyle : 120 mm aux deux spatules, 90 mm sous le pied (un peu élargi pour bien se lire).
        g.add(new THREE.Mesh(skiGeometry({ front: 0.9, back: 0.86, tip: 0.066, waist: 0.05, tail: 0.0655, tipRise: 0.085, tailRise: 0.08, round: 0.1, bend: 0.27, color: look.skis, dark: deep }), glide));
        g.add(
          new THREE.Mesh(
            mergeGeometries([
              tint(box(0.066, 0.014, 0.44, 0, 0.024, -0.02), '#2a2f36'),
              // Butée avant : mâchoires et ressort ; talonnière avec son levier.
              tint(hull([[0, 0.045, -0.265, 0.018, 0.014], [0, 0.05, -0.25, 0.03, 0.024], [0, 0.052, -0.215, 0.034, 0.026], [0, 0.046, -0.19, 0.03, 0.014]], 'z', 10), '#15181c'),
              tint(ball(0.017, 0, 0.078, -0.235, 1.2, 0.7, 1.6, 10), look.skis),
              tint(hull([[0, 0.05, 0.105, 0.028, 0.02], [0, 0.062, 0.135, 0.034, 0.034], [0, 0.066, 0.175, 0.032, 0.036], [0, 0.05, 0.215, 0.022, 0.022]], 'z', 10), '#15181c'),
              tint(box(0.03, 0.012, 0.085, 0, 0.104, 0.19), look.skis),
            ])!,
            hard,
          ),
        );
        g.name = 'ski';
        this.skis.push(g);
        this.root.add(g);
      }

    // --- Tête : visage, tour de cou remonté, casque, masque à écran miroir ---
    const { skin, hair } = SKINS[look.skin] ?? SKINS[1];
    const neckHex = cut === 'retro' ? '#f5f5f5' : cut === 'freestyle' || cut === 'puffy' ? accent : pantsDark;
    this.head.add(
      new THREE.Mesh(
        mergeGeometries([
          tint(ball(0.094, 0, 0.002, 0, 0.84, 1.16, 1, 22), skin),
          // Joues, nez.
          ...[-1, 1].map((k) => tint(ball(0.036, k * 0.036, -0.034, -0.064, 1, 0.9, 0.8, 12), skin)),
          tint(hull([[0, -0.034, -0.088, 0.008, 0.006], [0, -0.036, -0.1, 0.012, 0.01], [0, -0.04, -0.108, 0.011, 0.009], [0, -0.042, -0.113, 0.004, 0.004]], 'z', 10), skin),
          // Le tour de cou couvre la bouche, le menton et le cou.
          tint(hull([[0, -0.19, 0.012, 0.064, 0.066], [0, -0.135, 0.008, 0.063, 0.067], [0, -0.1, -0.004, 0.069, 0.082], [0, -0.075, -0.01, 0.074, 0.09], [0, -0.054, -0.01, 0.077, 0.09], [0, -0.05, -0.008, 0.07, 0.082]], 'y', 20), neckHex),
        ])!,
        knit,
      ),
    );
    const soft = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide, envMapIntensity: 0.5 });
    const bare = look.head !== 'helmet';
    if (!bare) {
      const { shell, rim, vents } = helmetShell(look.helmet, cut === 'classic' ? shade(look.helmet, 0.22) : accent);
      const edge = new THREE.CatmullRomCurve3(rim, true);
      const brim = new THREE.CatmullRomCurve3([-0.95, -0.6, -0.3, 0, 0.3, 0.6, 0.95].map((a) => V(Math.sin(a) * 0.119, 0.036 - 0.004 * Math.cos(a * 2), -Math.cos(a) * 0.137 + 0.006)));
      shell.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(shell.getAttribute('position').count * 2), 2));
      const flat = shell.toNonIndexed();
      flat.deleteAttribute('uv');
      const cheek = cut === 'race' ? look.helmet : '#1f2328';
      this.head.add(
        new THREE.Mesh(
          mergeGeometries([
            flat,
            tint(new THREE.TubeGeometry(edge, 48, 0.0058, 6, true), '#22262c'),
            // Visière courte, oreillettes (en dur pour la course), aérations, molette de réglage derrière.
            ...(cut === 'race' ? [] : [tint(new THREE.TubeGeometry(brim, 20, 0.0085, 6), '#22262c')]),
            ...[-1, 1].map((k) => tint(ball(0.05, k * 0.086, -0.046, 0.012, 0.4, 1.12, 0.92), cheek)),
            ...(cut === 'race' ? [] : vents.map((v) => tint(v, '#15181c'))),
            tint(ball(0.016, 0, -0.062, 0.128, 1.4, 1, 0.5, 10), '#15181c'),
          ])!,
          new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.26, metalness: 0.02, side: THREE.DoubleSide, envMapIntensity: 0.9 }),
        ),
      );
    } else this.head.add(new THREE.Mesh(mergeGeometries([...hairOf(hair, look.head === 'band'), ...(look.head === 'beanie' ? beanie(look.helmet, accent) : headband(look.helmet, accent))])!, knit));
    const mirror = (color: string, emissive: string) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.07, metalness: 0.92, emissive, emissiveIntensity: 0.15, side: THREE.DoubleSide, envMapIntensity: 1.5 });
    if (look.eyes === 'goggles') {
      // Masque : monture, écran miroir, et sa sangle autour de la tête.
      const k = bare ? 0.965 : 1;
      this.head.add(
        new THREE.Mesh(
          mergeGeometries([
            tint(visor(0.114, 1.12, -0.047, 0.037, 0.022), '#17191d'),
            tint(new THREE.CylinderGeometry(0.1305 * k, 0.1305 * k, 0.034, 30, 1, true, -Math.PI * 0.74, Math.PI * 1.48).scale(0.915, 1, 1.075).rotateX(0.05).translate(0, 0.004, 0.012), '#20242a'),
            tint(box(0.05, 0.024, 0.008, 0, -0.002, bare ? 0.148 : 0.153), cut === 'classic' ? jacket : accent),
          ])!,
          soft,
        ),
        new THREE.Mesh(visor(0.12, 1.02, -0.04, 0.03, 0.021), cut === 'race' ? mirror('#5aa9ff', '#00224f') : cut === 'freestyle' ? mirror('#c77dff', '#2c0052') : mirror('#ff9430', '#5a2200')),
      );
    } else {
      // Lunettes de soleil : deux verres, un pont, deux branches.
      const frameHex = cut === 'retro' ? accent : '#17191d';
      this.head.add(
        new THREE.Mesh(
          mergeGeometries([
            tint(visor(0.107, 0.86, -0.022, 0.024, 0.014), frameHex),
            ...[-1, 1].map((m) => tint(box(0.005, 0.009, 0.11, m * 0.084, 0.008, -0.02), frameHex)),
          ])!,
          soft,
        ),
        ...[-1, 1].map((m) => new THREE.Mesh(lens(0.1115, m * 0.4, 0.33, -0.0175, 0.0205), cut === 'retro' ? mirror('#ff5fc4', '#4f0035') : mirror('#3a4048', '#101418'))),
      );
    }
    this.root.add(this.head);
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });

    // Un léger halo sombre sous les pieds (l'ombre portée vient du soleil).
    this.root.scale.setScalar(this.size);
    this.head.scale.setScalar(0.95);
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.8, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#1d2a44', map: softDisc(), transparent: true, opacity: 0.22, depthWrite: false }),
    );
    this.skeleton();
  }

  /** Les motifs du buste, selon la coupe (`0.25` : le dos ; `0.75` : le devant). */
  private pattern(cut: Cut, p: Pen & { box: (x0: number, x1: number, y0: number, y1: number, hex: string) => void; T: (h: number) => number; jacket: string; accent: string; seam: string; black: string }): void {
    const { line, fill, box: rect, T, jacket, accent, seam, black } = p;
    const zip = (from: number, to: number, hex = black) => line([[0.75, T(from)], [0.75, T(to)]], 0.007, hex);
    if (cut === 'freestyle') {
      // Une large bande en biais, une poche kangourou, deux cordons.
      fill([[0.5, T(0.3)], [1, T(0.12)], [1, T(0.2)], [0.5, T(0.38)]], accent);
      fill([[0, T(0.12)], [0.5, T(0.3)], [0.5, T(0.38)], [0, T(0.2)]], accent);
      fill([[0.655, T(-0.08)], [0.845, T(-0.08)], [0.82, T(0.1)], [0.68, T(0.1)]], shade(jacket, 0.85));
      line([[0.655, T(-0.08)], [0.68, T(0.1)], [0.82, T(0.1)], [0.845, T(-0.08)]], 0.006, seam);
      for (const m of [-1, 1]) line([[0.75 + m * 0.028, T(0.52)], [0.75 + m * 0.032, T(0.37)]], 0.007, '#f5f5f5');
    } else if (cut === 'race') {
      // Combinaison : des lignes qui filent des épaules aux hanches, et un dossard.
      for (const x of [0, 0.5]) line([[x, T(-0.13)], [x + 0.01, T(0.16)], [x, T(0.44)]], 0.09, accent);
      for (const x of [0.085, 0.415, 0.585, 0.915]) line([[x, T(-0.13)], [x + (x < 0.5 ? 1 : -1) * 0.015 * Math.sign(0.25 - (x % 0.5)), T(0.16)], [x, T(0.44)]], 0.012, '#f5f5f5');
      rect(0.645, 0.855, 0.16, 0.38, '#f5f5f5');
      rect(0.145, 0.355, 0.16, 0.38, '#f5f5f5');
      for (const x of [0.75, 0.25]) {
        // Le numéro 7 : une barre, un jambage (l'image se lit de l'intérieur : on l'écrit à l'envers).
        line([[x + 0.035, T(0.335)], [x - 0.035, T(0.335)], [x + 0.008, T(0.2)]], 0.018, '#14181d');
      }
      zip(0.4, 0.6);
    } else if (cut === 'retro') {
      // Des éclairs et des triangles, par-dessus les bandes.
      for (let k = 0; k < 8; k++) fill([[k / 8, T(0.2)], [(k + 0.5) / 8, T(0.262)], [(k + 1) / 8, T(0.2)]], jacket);
      fill([[0.6, T(0.5)], [0.7, T(0.34)], [0.67, T(0.4)], [0.76, T(0.34)]], '#fff200');
      fill([[0.3, T(0.48)], [0.18, T(0.34)], [0.24, T(0.39)], [0.14, T(0.345)]], '#fff200');
      line([[0, T(0.055)], [1, T(0.055)]], 0.012, black);
      zip(0.07, 0.6, '#f5f5f5');
    } else if (cut === 'puffy') {
      for (let h = -0.13 - CUTS.puffy.hem + 0.03; h < 0.47; h += 0.074) line([[0, T(h)], [0.5, T(h)], [1, T(h)]], 0.007, seam);
      zip(-0.13, 0.6);
      rect(0.8, 0.85, 0.33, 0.36, accent);
    } else if (cut === 'patrol') {
      // Croix blanche dans le dos et sur la poitrine, pour qu'on le repère de loin.
      const cross = (x: number, y: number, k: number) => {
        rect(x - 0.045 * k, x + 0.045 * k, y - 0.021 * k, y + 0.021 * k, '#f8fafb');
        rect(x - 0.0155 * k, x + 0.0155 * k, y - 0.0625 * k, y + 0.0625 * k, '#f8fafb');
      };
      cross(0.25, 0.22, 1.5);
      cross(0.66, 0.27, 0.55);
      zip(-0.13, 0.6);
      for (const m of [-1, 1]) line([[0.75 + m * 0.075, T(0.16)], [0.75 + m * 0.115, T(0.07)]], 0.006, black);
    }
  }

  /** La tache d'ombre au sol (à ajouter à la scène). */
  get ground(): THREE.Object3D {
    return this.shadow;
  }

  /** Change sa taille (réglage du menu pause). */
  resize(size: number): void {
    this.size = size;
    this.root.scale.setScalar(size);
  }

  /** Où sont ses yeux (repère three.js), pour la caméra « Yeux du skieur ». */
  eyes(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld();
    return this.head.getWorldPosition(out);
  }

  /** Derrière les cuisses (repère three.js) : là où la perche du téléski le tire. */
  thighs(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld();
    return this.root.localToWorld(out.set(0, this.shown.hip * 0.85, this.shown.back + 0.12));
  }

  /** La place des skis, s'il est en pas de patineur (pour ses traces). */
  skateSteps(): [SkateLeg, SkateLeg] | undefined {
    return this.shown.skate > 0.5 ? this.skateLegs : undefined;
  }

  /** Ce chemin à pied (m), en foulées. */
  paces(way: number, speed: number): number {
    return way / (strideOf(speed) * this.size);
  }

  /** Où se pose un pied : devant le corps, et sur le côté (m). */
  footfall(speed: number): { ahead: number; out: number; size: number } {
    const f = walkLeg(0, 0, strideOf(speed));
    return { ahead: -f.z * this.gait * this.size, out: 0.11 * this.size, size: this.size };
  }

  /** À quel point les skis sont en travers de la marche, en freinant (0 à 1) : pour la trace et la neige soulevée. */
  get across(): number {
    return this.slip ? clamp(Math.abs(Math.sin(this.shown.switchYaw - this.shown.swing)) / Math.sin(ACROSS), 0, 1) : 0;
  }

  /** Assis (sur un télésiège) ou debout : la posture change d'un coup. */
  setSeated(on: boolean): void {
    if (on !== this.seated) this.fresh = true;
    this.seated = on;
  }

  /** Nouveau départ : pas de geste enchaîné depuis l'ancienne posture. */
  reset(): void {
    this.fresh = true;
    this.plant = this.slip = 0;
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
      if (m.back) {
        // À l'envers : il reprend en l'air la rotation que la réception avait remise à zéro.
        if (!this.lastSpin && m.spin) this.pose.switchYaw -= m.spin;
      } else if (this.lastSpin && !m.spin) this.pose.switchYaw += this.lastSpin;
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
      .setFromUnitVectors(Y, m.walk ? Y : this.normal)
      .multiply(new THREE.Quaternion().setFromAxisAngle(Y, -yawNow));
    const up = V(0, 1, 0).applyQuaternion(q.clone().invert());
    if (m.charge > 0) this.lastCharge = m.charge;
    else if (m.air && this.lastCharge) [this.popped, this.lastCharge] = [this.lastCharge, 0];
    else if (!m.air) this.popped = this.lastCharge = 0;
    this.held = m.air && m.grab && m.grab === this.lastGrab ? this.held + dt : 0;
    this.lastGrab = m.grab;
    const want = this.aim(m, up, dt);
    // Par le chemin le plus court.
    want.switchYaw += 2 * Math.PI * Math.round((this.pose.switchYaw - want.switchYaw) / (2 * Math.PI));
    // Planter de bâton et poussée : des gestes vifs, les mains suivent de plus près.
    const quick = this.plant > 0 || (m.push && !m.air && m.speed < 7) ? 1.8 : 1;
    // La détente d'un saut est explosive : les jambes et le buste se déplient en un dixième de seconde.
    const burst = m.air && this.popped && (m.airTime ?? 1) < 0.2 ? 1.9 : 1;
    for (const key of KEYS) {
      if (snap) {
        this.pose[key] = want[key];
        this.vel[key] = 0;
        continue;
      }
      const part = PART[key];
      const [w, z] = SPRINGS[part];
      [this.pose[key], this.vel[key]] = spring(this.pose[key], this.vel[key], want[key], part === 'hands' || part === 'poles' ? w * Math.max(quick, burst) : part === 'hip' || part === 'trunk' || part === 'feet' ? w * burst : w, z, dt);
    }

    // 3. Mise en place : salto autour du centre du corps, chute couchée dans la neige.
    const base = m.walk ? spots[4].y - this.pose.sink : m.seat !== undefined ? m.seat - this.pose.hip * this.size + 0.1 : m.air ? Math.max(m.z, lift) : lift - this.pose.sink;
    if (!!m.walk !== !!this.feet) this.standing = NaN;
    this.feet = m.walk && this.footing(m, m.walk.at, base, k(9));
    this.weight(m, base, snap, dt);
    // En l'air, c'est le corps qui suit la trajectoire : quand les jambes se plient, ce sont les
    // skis qui remontent vers lui. Elles se déplient juste avant de toucher la neige.
    const rest = 1 - smooth(((m.toLand ?? 1) - 0.04) / 0.3);
    const tuck = m.air && m.seat === undefined ? Math.max(0, 0.95 - this.shown.hip) * this.size * 0.85 * smooth((m.airTime ?? 1) / 0.25) * (1 - rest) : 0;
    this.tucked += (tuck - this.tucked) * k(m.air ? 14 : 22);
    this.skeleton();
    this.root.position.set(m.x, base + this.tucked, -m.y);
    if (flip) {
      const c = V(0, this.shown.hip * 0.85 * this.size, 0);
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
    this.stride(m, s, dt);
    const low = -this.bob;
    s.hip = clamp(s.hip + this.bob, m.air ? 0.4 : 0.5, 1.01);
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
    if (s.hold < 0.2 && s.holdL < 0.2) {
      const a = 0.008 + rough * 0.016;
      s.ly += a * drift(t * 2.2, 6);
      s.ry += a * drift(t * 2.1, 7);
      s.lz += a * drift(t * 1.7, 8);
      s.rz += a * drift(t * 1.9, 9);
    }
  }

  /** À pied : chaque pied se pose sur la neige là où il est, même dans la pente. */
  private footing(m: Motion, at: number, base: number, ease: number): [Foot, Foot] {
    this.gait += (clamp(Math.abs(m.speed) / 0.5, 0, 1) - this.gait) * ease;
    const [sn, cs] = [Math.sin(m.heading), Math.cos(m.heading)];
    return [0, 1].map((i) => {
      const f = walkLeg(at, i, strideOf(m.speed));
      const z = f.z * this.gait;
      const [right, ahead] = [(i ? 0.11 : -0.11) * this.size, -z * this.size];
      const snow = (d: number) => m.ground(m.x + cs * right + sn * (ahead + d), m.y - sn * right + cs * (ahead + d));
      const lie = Math.atan2(snow(0.14) - snow(-0.14), 0.28);
      return { z, y: clamp((snow(0) - base - this.pose.sink) / this.size, -0.55, 0.55) + f.y * this.gait, pitch: f.pitch * this.gait + clamp(lie, -0.7, 0.7) * (f.down ? 1 : 0.5), down: f.down };
    }) as [Foot, Foot];
  }
  private standing = NaN;

  /** La marche, ajoutée à la posture : hanches portées par les jambes, bras et bâtons à l'opposé des pieds. */
  private stride(m: Motion, s: Pose, dt: number): void {
    const { feet } = this;
    if (!feet || !m.walk) return;
    // Aussi haut que les deux jambes le permettent, sans à-coup.
    const leg = (BODY.thigh + BODY.shin) * 0.985;
    const high = Math.min(s.hip, ...feet.map((f) => f.y + SOLE + Math.sqrt(Math.max(0.09, leg * leg - f.z * f.z)) + 0.02 * this.gait));
    this.standing = Number.isFinite(this.standing) ? this.standing + (high - this.standing) * (1 - Math.exp(-dt * 16)) : high;
    s.hip = this.standing;
    const a = Math.cos(2 * Math.PI * m.walk.at) * this.gait;
    s.sway += 0.028 * Math.sin(2 * Math.PI * m.walk.at) * this.gait;
    s.twist += 0.1 * a;
    s.look -= 0.06 * a;
    // Bras gauche devant quand le pied droit est devant ; le bâton se plante, puis reste en arrière.
    for (const [z, y, pz, way] of [['lz', 'ly', 'lpz', -1], ['rz', 'ry', 'rpz', 1]] as const) {
      s[z] -= 0.17 * a * way;
      s[y] += 0.05 * a * way;
      s[pz] -= 0.3 * a * way;
    }
    if (m.walk.busy === 'probe') {
      // Il sonde : le bâton droit s'enfonce dans la neige, et ressort.
      const t = Math.sin(this.clock * 7);
      s.ry += 0.1 * t;
      s.bend -= 0.05 * t;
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

  /**
   * Freiner lancé, c'est mettre les skis en travers et déraper jusqu'à l'arrêt ; parti doucement, on
   * reste en chasse-neige. Le côté : celui où l'on tourne ; en traversée, vers le haut de la pente ;
   * sinon celui du dernier virage.
   */
  private sideslip(m: Motion): number {
    if (!m.brake || this.look.board || m.box) return (this.slip = 0);
    const steer = m.steer ?? 0;
    if (this.slip) {
      if (steer * this.slip < -0.6) this.slip = -this.slip;
    } else if (m.speed > SLIP_SPEED) {
      const cross = m.steep > 0.05 ? Math.sin(m.toFall) : 0;
      this.slip = Math.abs(steer) > 0.15 ? Math.sign(steer) : Math.abs(cross) > 0.35 ? -Math.sign(cross) : this.lastTurn || 1;
    }
    return this.slip;
  }

  /** La posture qui convient à ce que fait le skieur. `up` : la verticale vue depuis les skis. */
  private aim(m: Motion, up: THREE.Vector3, dt: number): Pose {
    const p: Pose = { ...POSE };
    const board = this.look.board;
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
    if (m.tow) {
      // Au téléski : debout, jambes souples, la perche entre les cuisses ; une main la tient,
      // l'autre garde les bâtons.
      const s = 0.02 * drift(this.clock * 0.6, 2);
      Object.assign(p, { hip: BODY.hip - 0.055 + s * 0.4, bend: 0.12 - Math.atan2(up.z, up.y) * 0.75, back: 0.02 + Math.atan2(up.z, up.y) * 0.62, gap: 0.12, lean: s, look: 0.3 * drift(this.clock * 0.25, 4), chest: Math.atan2(up.x, up.y) });
      Object.assign(p, { lx: -0.27, ly: 0.02, lz: -0.16, rx: 0.03, ry: 0.23, rz: -0.33 });
      Object.assign(p, { lpx: -0.1, lpy: -0.5, lpz: 0.8, rpx: 0.32, rpy: -0.42, rpz: 0.8 });
      return p;
    }
    if (m.walk) {
      // À pied : le poids des skis le penche un peu en avant, et plus encore dans la montée.
      const climb = -m.steep * Math.cos(m.toFall) * Math.sign(m.speed || 1);
      const { busy } = m.walk;
      Object.assign(p, { hip: 0.9, bend: 0.15 + clamp(climb, -0.15, 0.7) * 0.5, back: 0, gap: 0.11, pitch: 0, switchYaw: 0, nod: 0.06 });
      hands(0.27, 0.13, -0.3);
      sticks(0.06, -0.9, 0.34);
      p.look = -(m.steer ?? 0) * 0.35;
      if (busy === 'probe') Object.assign(p, { bend: 0.42, hip: 0.82, rx: 0.1, ry: 0.2, rz: -0.46, rpx: 0, rpy: -0.96, rpz: -0.2, nod: -0.1 });
      if (busy === 'stoop') Object.assign(p, { bend: 0.95, hip: 0.6, back: 0.1, lx: -0.12, rx: 0.12, ly: 0.02, ry: 0.02, lz: -0.5, rz: -0.5, lpy: -0.3, lpz: 0.95, rpy: -0.3, rpz: 0.95, nod: -0.15 });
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
      // les jambes vers la réception, qu'on regarde venir.
      const t = m.airTime ?? 0.6;
      const off = 1 - smooth(t / 0.3);
      const land = 1 - smooth(((m.toLand ?? 1) - 0.06) / 0.34);
      const tall = Math.max(off, land * 0.85);
      // Plus le saut est grand, plus on se ramasse.
      const big = smooth((t + (m.toLand ?? 0.6) - 0.5) / 1.3);
      const v = m.spinV ?? 0;
      const low = 0.77 - 0.11 * big;
      Object.assign(p, { hip: low + (0.95 - low) * tall, bend: 0.62 - 0.32 * tall, back: 0.05, gap: 0.115 + 0.03 * land, pitch: 0.07 * (1 - land), lead: 0.05 * drift(this.clock * 0.8, 1) });
      hands(0.44 - 0.08 * off, 0.2 + 0.2 * off - 0.02 * land, -0.24 - 0.12 * off - 0.14 * land);
      sticks(0.35, -0.45, 0.8);
      // Saut voulu : on s'appuie sur les talons des skis (« ollie »), les spatules partent les premières, puis on nivelle.
      const pop = this.popped * smooth(t / 0.05) * (1 - smooth((t - 0.1) / 0.26));
      p.pitch += pop * (board ? 0.42 : 0.3);
      p.lead += pop * (board ? 0 : 0.05);
      p.ly += pop * 0.14;
      p.ry += pop * 0.14;
      p.chest = clamp(v * 0.045, -0.24, 0.24);
      if (board) p.look = 0.5 * land;
      // Vrille : un bras ramené devant, l'autre derrière, le regard vers la réception. On s'ouvre pour l'arrêter.
      const s = Math.sign(v || m.spin);
      const turning = (m.spinV === undefined ? Number(Math.abs(m.spin) > 0.3) : smooth(Math.abs(v) / 4.5)) * (1 - land * 0.7);
      const to = (key: keyof Pose, x: number, w: number) => (p[key] += (x - p[key]) * w);
      if (turning > 0.02) {
        to('twist', -s * 0.35, turning);
        to('look', -s * 0.75, turning);
        for (const [key, x] of (s > 0 ? [['lx', -0.12], ['lz', -0.34], ['rx', 0.36], ['rz', 0.08]] : [['rx', 0.12], ['rz', -0.34], ['lx', -0.36], ['lz', 0.08]]) as [keyof Pose, number][]) to(key, x, turning);
      }
      // Salto : genoux à la poitrine ; en arrière, la tête part la première, en avant, le menton rentre.
      const fv = m.flipV ?? (Math.abs(m.flip) > 0.3 ? Math.sign(m.flip) * 5 : 0);
      const tuck = smooth(Math.abs(fv) / 3.5) * (1 - land);
      if (tuck > 0.01) {
        to('hip', 0.58, tuck);
        to('bend', fv > 0 ? 1.12 : 0.86, tuck);
        to('nod', fv > 0 ? -0.3 : 0.42, tuck);
        for (const [key, x] of [['lx', -0.3], ['rx', 0.3], ['ly', 0.06], ['ry', 0.06], ['lz', -0.36], ['rz', -0.36]] as [keyof Pose, number][]) to(key, x, tuck * (1 - turning * 0.6));
      }
      if (m.grab) {
        // La figure : on y va d'un geste, puis on la pousse à fond ; on la lâche pour poser les jambes.
        const g = airPose(m.grab, board, smooth(this.held / 0.55));
        this.grips = [g.left ?? this.grips[0], g.right ?? this.grips[1]];
        const w = 1 - land;
        for (const key of Object.keys(g.pose) as (keyof Pose)[]) to(key, g.pose[key]!, w);
        p.holdL = g.left ? w : 0;
        p.hold = g.right ? w : 0;
        // En tournant, le regard reste vers la réception.
        p.look += (-s * 0.6 - p.look) * turning * 0.6;
      }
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

    const slip = this.sideslip(m);
    if (slip) {
      // Dérapage : le bas du corps pivote, les skis raclent la neige en travers ; le buste et le
      // regard restent face à la marche. Les jambes se couchent vers l'arrière de la glisse (les
      // carres mordent), le haut du corps reste d'aplomb. En traversée, on pivote un peu moins.
      const a = ACROSS - 0.4 * Math.abs(Math.sin(m.toFall)) * clamp(m.steep * 3, 0, 1);
      const hard = clamp(m.speed / 14, 0, 1);
      const legs = 0.36;
      p.switchYaw = slip * (a - legs);
      p.swing = -slip * legs;
      p.twist = slip * (a - legs) * 0.8;
      p.look = slip * 0.16;
      p.lean = side * 0.9 + slip * (0.26 + 0.28 * hard);
      p.chest = side * 0.95 + slip * (0.04 + 0.12 * hard);
      p.lead = -slip * 0.07;
      p.gap = 0.15;
      crouch = 0.4 + 0.25 * hard;
      p.bend = 0.38 + 0.08 * hard;
      hands(0.42, 0.22, -0.3);
      sticks(0.34, -0.55, 0.7);
    } else if (m.brake && !this.look.board) {
      // Chasse-neige : talons écartés, spatules rapprochées, skis sur les carres intérieures.
      const w = m.speed > 0.4 ? 1 : 0.35;
      Object.assign(p, { wedge: 0.33 * w, gap: 0.12 + 0.2 * w, lead: 0, bend: 0.38 });
      crouch = 0.44;
      hands(0.35, 0.17, -0.4);
    } else if (m.brake) {
      // Snowboard : la planche en travers sur la carre arrière, face à la pente ; on continue tout droit.
      const w = clamp(m.speed / 2.5, 0, 1);
      p.switchYaw += (m.fakie ? 1 : -1) * 1.4 * w;
      p.lean = side * 0.9 * (1 - w) - 0.26 * w;
      p.chest = side * 0.95 * (1 - w) + 0.06 * w;
      p.twist = 0;
      p.look = 0.1 * w;
      crouch = 0.3 + 0.35 * w;
      p.bend = 0.4 + 0.2 * w;
      hands(0.46, 0.26, -0.24);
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
    if (m.box) {
      // Sur un box : bien à plat sur ses pieds, genoux souples, bras écartés pour l'équilibre. En
      // travers, les skis s'écartent et le regard reste vers la sortie.
      const s = Math.sin(m.spin);
      const w = Math.abs(s);
      const sway = 0.05 * drift(this.clock * 1.6, 3);
      Object.assign(p, { lean: 0, chest: sway, lead: 0, gap: 0.12 + 0.09 * w, bend: 0.34 + 0.1 * w, back: 0.02, twist: -s * (this.look.board ? 0.45 : 0.6), look: -s * 0.75 });
      p.hip = BODY.hip - 0.13 - 0.06 * w;
      hands(0.42 + 0.06 * w, 0.24 + sway, -0.2);
      p.ly -= sway * 2;
      sticks(0.4, -0.5, 0.72);
    }
    if (m.wobble) {
      // Réception limite : les bras battent l'air, le buste part d'un côté puis de l'autre.
      const w = smooth(m.wobble * 1.4);
      const a = Math.sin(this.clock * 13);
      const c = Math.cos(this.clock * 11);
      p.chest += a * 0.2 * w;
      p.twist += c * 0.14 * w;
      p.back += 0.07 * w;
      for (const [key, x] of [['lx', -0.58], ['rx', 0.58], ['ly', 0.4 + a * 0.22], ['ry', 0.4 - a * 0.22], ['lz', -0.05 + c * 0.16], ['rz', -0.05 - c * 0.16]] as [keyof Pose, number][]) p[key] += (x - p[key]) * w;
    }
    if (m.fakie && !slip) {
      // En marche arrière, on regarde par-dessus l'épaule.
      p.twist += 0.45;
      p.look = 1.15;
      p.bend = Math.max(0.2, p.bend - 0.1);
    }
    return p;
  }

  /** Construit le squelette de la posture courante et retend les vêtements dessus. */
  private skeleton(): void {
    const p = this.shown;
    const board = this.look.board;
    const seated = this.seated;
    const { feet } = this;
    const sideways = board && !seated && !feet;

    // --- Skis et chevilles ---
    const ankles: THREE.Vector3[] = [];
    const footQ: THREE.Quaternion[] = [];
    const E = (x: number, y: number, z: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
    const roll = clamp(p.lean, -1.05, 1.05);
    const skate = board || seated ? 0 : clamp(p.skate, 0, 1);
    for (const i of [0, 1]) {
      const m = i ? 1 : -1;
      if (feet) {
        // À pied : la chaussure sur la neige, pointe un peu ouverte. Le talon levé, elle pivote sur sa pointe.
        const f = feet[i];
        const rot = E(f.pitch, -m * 0.14, 0);
        ankles.push(V(0, SOLE, 0.03).applyQuaternion(rot).add(V(m * 0.11, f.y + Math.abs(Math.sin(f.pitch)) * (f.pitch < 0 ? 0.13 : 0.1), f.z)));
        footQ.push(rot);
        continue;
      }
      const half = board ? 0.148 : 0.062;
      const wedge = board ? 0 : p.wedge * m;
      // Chasse-neige : chaque ski sur sa carre intérieure.
      const edge = -roll - (board ? 0 : clamp(p.wedge * 0.7, -0.2, 0.3) * -m) + p.roll + (board ? 0 : p.flare * m);
      const pos = board ? V(0, 0, 0) : V(m * p.gap, 0, p.lead * m);
      if (p.swing && !board) pos.applyAxisAngle(Y, p.swing);
      pos.x += p.footX;
      pos.z += p.footZ;
      let [yaw, tip, on] = [wedge + (board ? 0 : p.cross * m) + p.swing, p.pitch - (board ? 0 : p.scissor * m), edge];
      let up = p.footY + (board ? 0 : p.liftD * m);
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
      .multiply(E(-p.bend, 0, -p.tilt));
    const pelvisUp = V(0, 1, 0).applyQuaternion(pelvisQ);
    const chestUp = V(0, 1, 0).applyQuaternion(chestQ);
    const pelvisX = V(1, 0, 0).applyQuaternion(pelvisQ);
    const chestX = V(1, 0, 0).applyQuaternion(chestQ);
    const waist = hip.clone().addScaledVector(pelvisUp, 0.12);
    const neck = waist.clone().addScaledVector(pelvisUp, 0.05).addScaledVector(chestUp, BODY.spine - 0.17);
    const low = hip.clone().addScaledVector(pelvisUp, -0.13 - this.fit.hem);
    const high = neck.clone().addScaledVector(chestUp, 0.07);
    const span = BODY.spine + 0.2 + this.fit.hem;
    const spineAt = (t: number, out: THREE.Vector3) => {
      // Bas : droit dans l'axe du bassin ; haut : droit dans l'axe du buste ; entre les deux, un arc.
      const s = t * span;
      const a = 0.17 + this.fit.hem;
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
    // Le devant de la veste remonte avec les cuisses.
    const knees = [0, 1].map((i) => {
      const ahead = V(sideways ? 0 : (i ? 1 : -1) * 0.08, 0.1, -1).applyQuaternion(footQ[i]);
      return solveLimb(joint(i), ankles[i], BODY.thigh, BODY.shin, ahead);
    });
    const fore = V().crossVectors(pelvisX, pelvisUp).negate();
    this.torso.lap = [0, 1].map((i) => clamp(knees[i].mid.clone().sub(joint(i)).dot(fore) / BODY.thigh, 0, 1)) as [number, number];
    if (feet) this.shoulder(chestQ, neck);
    this.hood.position.copy(neck).addScaledVector(chestUp, -0.004);
    this.hood.quaternion.copy(chestQ);
    this.torso.fit(spineAt, (t, out) => out.lerpVectors(pelvisX, chestX, clamp((t - 0.2) / 0.45, 0, 1)));
    this.seatPants.fit(
      (t, out) => out.copy(hip).addScaledVector(pelvisUp, -0.17 + t * 0.2),
      (_t, out) => out.copy(pelvisX),
    );

    // --- Jambes ---
    for (const i of [0, 1]) {
      const from = joint(i);
      const k = knees[i];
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
      const hint = V(m * 0.5, -0.75, 0.42);
      const hold = clamp(i ? p.hold : p.holdL, 0, 1);
      const grip = this.grips[i];
      if (grip && hold > 0.01) {
        // Grab : la main va sur le ski, là où il est vraiment (la paume dessus : le poignet reste au-dessus).
        const ski = this.skis[board ? 0 : grip.ski];
        const on = V(...grip.at).applyQuaternion(ski.quaternion).add(ski.position);
        on.addScaledVector(from.clone().sub(on).normalize(), 0.075);
        goal.lerp(on, hold);
        if (grip.elbow) hint.lerp(V(...grip.elbow), hold);
      }
      hint.applyQuaternion(chestQ);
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
        if (tip < 0.0 && !seated && p.hold < 0.5 && p.holdL < 0.5 && this.tucked < 0.05) {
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
        .multiply(E(-0.1 - p.bend * 0.16 + p.nod, 0, 0)),
    );
  }

  /** Les skis sur le sac : un de chaque côté, talons en bas, spatules croisées au-dessus de la tête ; la planche, à plat derrière. */
  private shoulder(chestQ: THREE.Quaternion, neck: THREE.Vector3): void {
    const up = new THREE.Quaternion().setFromAxisAngle(X, Math.PI / 2);
    if (this.look.board) {
      this.skis[0].position.copy(V(0, -0.27, 0.295).applyQuaternion(chestQ).add(neck));
      this.skis[0].quaternion.copy(chestQ).multiply(up);
      return;
    }
    for (const i of [0, 1]) {
      const m = i ? 1 : -1;
      this.skis[i].position.copy(V(m * 0.17, -0.3, 0.2).applyQuaternion(chestQ).add(neck));
      // Semelle contre le sac, fixation dehors.
      this.skis[i].quaternion
        .copy(chestQ)
        .multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), m * 0.17))
        .multiply(new THREE.Quaternion().setFromAxisAngle(Y, (m * Math.PI) / 2))
        .multiply(up);
    }
  }

  /** Libère la mémoire de la carte graphique. */
  dispose(): void {
    for (const o of [this.root, this.shadow])
      o.traverse((m) => {
        if (m instanceof THREE.Mesh) {
          m.geometry.dispose();
          (m.material as THREE.MeshStandardMaterial).bumpMap?.dispose();
          (m.material as THREE.MeshStandardMaterial).map?.dispose();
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
