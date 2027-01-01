/**
 * Le dessin des clients. Le personnage du jeu est trop détaillé pour en montrer trente à la fois :
 * on le fige dans cinq postures, on l'allège, et la carte graphique passe de l'une à l'autre. Tous
 * les clients à skis se dessinent ainsi d'un coup, ceux en snowboard aussi, chacun avec ses couleurs.
 */
import * as THREE from 'three';
import { lying, wedging, type Crowd } from './clients';
import { SkierModel } from './skierModel';

/** Couleurs repères : ce qui les porte prendra la couleur de chaque client. */
const MARKS = { jacket: '#ff0000', pants: '#00ff00', helmet: '#0000ff', skis: '#ff00ff' };
const PARTS = ['jacket', 'pants', 'helmet', 'skis'] as const;
/** Les postures vers lesquelles le corps se déforme, depuis la descente tout droit. */
const SHAPES = [
  { turnG: -0.62, steer: -0.7 },
  { turnG: 0.62, steer: 0.7 },
  { brake: true, speed: 4 },
  { fallen: 1, speed: 0 },
];
/** Distance (m) où l'on passe du modèle de près à sa silhouette. */
const NEAR = 42;

/** Un bâton réduit à l'essentiel : poignée, tube, rondelle. */
function simplePole(): THREE.BufferGeometry[] {
  const bar = (w: number, h: number, y: number, hex: string) => {
    const g = new THREE.BoxGeometry(w, h, w).translate(0, y, 0);
    const c = new THREE.Color(hex);
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.getAttribute('position').count }, () => [c.r, c.g, c.b]).flat(), 3));
    return g;
  };
  return [bar(0.034, 0.14, 0, '#1b1e23'), bar(0.017, 1.08, -0.6, '#d5dae0'), bar(0.06, 0.012, -1.05, '#1b1e23')];
}

/** Une pièce du personnage, et la place de ses points dans chaque posture. */
interface Piece {
  geo: THREE.BufferGeometry;
  /** Sa couleur, si elle n'en a qu'une. */
  color?: THREE.Color;
  ski: boolean;
  at: Float32Array[];
}

/** Le personnage entier, figé dans ses postures. */
function frozen(board: boolean): Piece[] {
  const model = new SkierModel({ board, ...MARKS }, 1);
  const pose = (m: Partial<Parameters<SkierModel['update']>[0]>) => {
    model.reset();
    model.update(
      {
        x: 0, y: 0, z: 0, heading: 0, ground: (_x, y) => -0.2 * y, speed: 9, turnG: 0, toFall: 0, steep: 0.2, air: false, spin: 0, flip: 0, fakie: false,
        charge: 0, brake: false, push: false, fallen: 0, sink: 0, ...m,
      },
      1 / 60,
    );
    // La chute se couche par la place du personnage, pas par sa posture.
    model.root.position.set(0, 0, 0);
    model.root.quaternion.identity();
    model.root.updateMatrixWorld(true);
  };

  const pieces: (Piece & { object: THREE.Object3D })[] = [];
  pose({});
  model.root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const named = (name: string) => o.parent?.name === name;
    const mat = o.material as THREE.MeshStandardMaterial;
    if (named('pole')) for (const geo of simplePole()) pieces.push({ object: o, geo, ski: false, at: [] });
    else pieces.push({ object: o, geo: o.geometry, color: o.geometry.getAttribute('color') ? undefined : mat.color, ski: named('ski'), at: [] });
  });
  const at = new THREE.Vector3();
  for (const m of [{}, ...SHAPES]) {
    pose(m);
    for (const { object, geo, at: list } of pieces) {
      const p = geo.getAttribute('position');
      const out = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) at.fromBufferAttribute(p, i).applyMatrix4(object.matrixWorld).toArray(out, i * 3);
      list.push(out);
    }
  }
  model.dispose();
  return pieces;
}

/**
 * Le personnage allégé : les points à moins de `cell` mètres les uns des autres n'en font plus
 * qu'un, le même dans toutes les postures. `part` dit quelle couleur du client chaque point prend.
 */
function lighter(pieces: Piece[], cell: number): THREE.BufferGeometry {
  // 1. Les points regroupés : moyenne des places et des couleurs.
  const groups = new Map<string, number>();
  const sum: number[][] = [];
  const index: number[] = [];
  const seen = new Set<string>();
  pieces.forEach(({ geo, color, ski, at }, k) => {
    const n = geo.getAttribute('position').count;
    const col = geo.getAttribute('color');
    const nor = geo.getAttribute('normal');
    const idx = geo.index;
    const thin = geo.type === 'BoxGeometry' ? 1e-3 : cell;
    const ids: number[] = [];
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      if (color) c.copy(color);
      else c.fromBufferAttribute(col, i);
      const [part, tone] = partOf(c);
      const [x, y, z] = [0, 1, 2].map((a) => at[0][i * 3 + a]);
      // Dessus et dessous d'un ski : deux feuilles, même très proches.
      const key = `${k},${part},${Math.round(x / thin)},${Math.round(y / thin)},${Math.round(z / thin)}${ski ? `,${nor && nor.getY(i) < 0 ? 0 : 1}` : ''}`;
      let id = groups.get(key);
      if (id === undefined) {
        groups.set(key, (id = sum.length));
        sum.push(new Array<number>(5 + at.length * 3).fill(0));
        sum[id][4] = part;
      }
      const s = sum[id];
      s[0]++;
      s[1] += tone[0];
      s[2] += tone[1];
      s[3] += tone[2];
      at.forEach((shape, j) => [0, 1, 2].forEach((a) => (s[5 + j * 3 + a] += shape[i * 3 + a])));
      ids.push(id);
    }
    for (let t = 0; t < (idx ? idx.count : n); t += 3) {
      const [a, b, d] = [0, 1, 2].map((q) => ids[idx ? idx.getX(t + q) : t + q]);
      if (a === b || b === d || a === d) continue;
      const same = [a, b, d].sort((p, q) => p - q).join();
      if (seen.has(same)) continue;
      seen.add(same);
      index.push(a, b, d);
    }
  });

  // 2. Une surface par posture, avec sa lumière.
  const geo = new THREE.BufferGeometry();
  geo.setIndex(index);
  const surface = (j: number) => {
    const g = new THREE.BufferGeometry();
    g.setIndex(index);
    g.setAttribute('position', new THREE.Float32BufferAttribute(sum.flatMap((s) => [0, 1, 2].map((a) => s[5 + j * 3 + a] / s[0])), 3));
    g.computeVertexNormals();
    return [g.getAttribute('position'), g.getAttribute('normal')] as [THREE.BufferAttribute, THREE.BufferAttribute];
  };
  const all = pieces[0].at.map((_, j) => surface(j));
  geo.setAttribute('position', all[0][0]);
  geo.setAttribute('normal', all[0][1]);
  geo.morphAttributes.position = all.slice(1).map((s) => s[0]);
  geo.morphAttributes.normal = all.slice(1).map((s) => s[1]);
  geo.setAttribute('color', new THREE.Float32BufferAttribute(sum.flatMap((s) => [s[1] / s[0], s[2] / s[0], s[3] / s[0]]), 3));
  geo.setAttribute('part', new THREE.Float32BufferAttribute(sum.map((s) => s[4]), 1));
  return geo;
}

/** Le client à skis (ou en snowboard), de plus en plus simple : une forme par taille de maille `cells` (m). */
export function clientGeometry(board: boolean, ...cells: number[]): THREE.BufferGeometry[] {
  const pieces = frozen(board);
  return cells.map((cell) => lighter(pieces, cell));
}

/** À quelle couleur du client correspond une couleur du modèle (0 : aucune), et sa teinte. */
function partOf(c: THREE.Color): [part: number, tone: [number, number, number]] {
  const { r, g, b } = c;
  const none = (v: number) => v < 1e-4;
  const tone = Math.max(r, g, b);
  const part = none(tone) ? 0 : none(g) && none(b) ? 1 : none(r) && none(b) ? 2 : none(r) && none(g) ? 3 : none(g) && Math.abs(r - b) < 1e-3 ? 4 : 0;
  if (part) return [part, [tone, tone, tone]];
  // Les liserés clairs de la veste restent presque blancs.
  return [0, r > 0.95 && g > 0.3 && Math.abs(g - b) < 1e-3 ? [0.8, 0.8, 0.8] : [r, g, b]];
}

/** Tous les clients, dessinés en quatre fois au plus : à skis ou en snowboard, de près ou de loin. */
export class CrowdView {
  readonly group = new THREE.Group();
  private sets: { near: THREE.InstancedMesh; far: THREE.InstancedMesh }[];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private tip = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private n = new THREE.Vector3();
  private s = new THREE.Vector3();
  private look = new THREE.Vector3();
  private c = new THREE.Color();
  private shape = { morphTargetInfluences: SHAPES.map(() => 0) } as unknown as THREE.Mesh;

  constructor(max: number) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.66, metalness: 0, envMapIntensity: 0.6 });
    mat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader
        .replace('#include <common>', `#include <common>\nattribute float part;\n${PARTS.map((p) => `attribute vec3 ${p}Color;`).join('\n')}`)
        .replace('#include <color_vertex>', `#include <color_vertex>\n${PARTS.map((p, i) => `if (abs(part - ${i + 1}.0) < 0.5) vColor.rgb *= ${p}Color;`).join('\n')}`);
    };
    const make = (geo: THREE.BufferGeometry, near: boolean) => {
      for (const p of PARTS) geo.setAttribute(`${p}Color`, new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3));
      const mesh = new THREE.InstancedMesh(geo, mat, max);
      mesh.setMorphAt(0, this.shape);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = near;
      mesh.receiveShadow = near;
      this.group.add(mesh);
      return mesh;
    };
    this.sets = [false, true].map((board) => {
      const [near, far] = clientGeometry(board, 0.034, 0.085);
      return { near: make(near, true), far: make(far, false) };
    });
  }

  /**
   * Place tout le monde. `size` : la taille du joueur ; `ground` : la neige telle qu'elle est
   * dessinée ; `close` : plus près de la caméra que ça (m), on ne le montre pas.
   */
  update(crowd: Crowd, camera: THREE.Camera, size: number, ground: (x: number, y: number) => number, close = 1): void {
    for (const set of this.sets) set.near.count = set.far.count = 0;
    camera.getWorldDirection(this.look);
    const weights = this.shape.morphTargetInfluences!;
    for (const c of crowd.clients) {
      if (!c.on) continue;
      const z = ground(c.x, c.y);
      this.p.set(c.x, z, -c.y).sub(camera.position);
      const d = this.p.length();
      // Derrière la caméra : ni lui ni son ombre ne se voient. Collé à elle, il boucherait la vue.
      if (this.p.dot(this.look) < -6 || d < close) continue;
      const near = d < NEAR;
      const set = this.sets[c.outfit.board ? 1 : 0];
      const mesh = near ? set.near : set.far;
      const i = mesh.count;
      // La neige sous ses skis : les deux bouts et les deux côtés.
      const [sn, cs] = [Math.sin(c.heading), Math.cos(c.heading)];
      const e = near ? 0.7 : 1.4;
      const [front, back] = [ground(c.x + sn * e, c.y + cs * e), ground(c.x - sn * e, c.y - cs * e)];
      const [right, left] = [ground(c.x + cs * e, c.y - sn * e), ground(c.x - cs * e, c.y + sn * e)];
      const [gf, gr] = [(front - back) / (2 * e), (right - left) / (2 * e)];
      this.n.set(-(gf * sn + gr * cs), 1, gf * cs - gr * sn).normalize();
      this.q.setFromUnitVectors(UP, this.n).multiply(this.tip.setFromAxisAngle(UP, -c.heading));
      const scale = size * c.outfit.size;
      const down = lying(c);
      if (down) this.q.multiply(this.tip.setFromAxisAngle(FRONT, down * 1.3));
      this.m.compose(this.p.set(c.x, Math.max(z, (front + back) / 2) + down * 0.2 * scale, -c.y), this.q, this.s.setScalar(scale));
      mesh.setMatrixAt(i, this.m);
      const up = 1 - down;
      const plough = wedging(c);
      [weights[0], weights[1], weights[2], weights[3]] = [Math.max(0, -c.lean) * up, Math.max(0, c.lean) * up, plough * (1 - Math.abs(c.lean)) * up, down];
      mesh.setMorphAt(i, this.shape);
      for (const p of PARTS) {
        const a = mesh.geometry.getAttribute(`${p}Color`) as THREE.InstancedBufferAttribute;
        this.c.set(c.outfit[p]);
        a.setXYZ(i, this.c.r, this.c.g, this.c.b);
      }
      mesh.count++;
    }
    for (const mesh of this.sets.flatMap((s) => [s.near, s.far])) {
      mesh.visible = mesh.count > 0;
      if (!mesh.count) continue;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.morphTexture!.needsUpdate = true;
      for (const p of PARTS) mesh.geometry.getAttribute(`${p}Color`).needsUpdate = true;
    }
  }
}
const UP = new THREE.Vector3(0, 1, 0);
const FRONT = new THREE.Vector3(0, 0, 1);
