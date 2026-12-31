/**
 * Le dessin de la neige à travailler : un morceau de surface par carré de 32 m, refait quand la lame
 * ou la fraise y passe, et seulement autour de la machine. Au loin, les tas des canons sont de
 * simples dômes.
 */
import * as THREE from 'three';
import { CELL, GROOMED, SIDE, TRACKED, type GroomMap, type Pile, type SnowPack, type Tile } from './snowpack';
import type { World } from './world';

const N = SIDE + 1;
/** Avec un nœud de plus tout autour, pour les pentes au bord. */
const W = N + 2;

interface Piece {
  mesh: THREE.Mesh;
  tile: Tile;
  rev: number;
  /** Altitude du relief à chaque nœud. */
  base: Float32Array;
}

export class PackMesh {
  readonly group = new THREE.Group();
  private pieces = new Map<Tile, Piece>();
  private spare: THREE.Mesh[] = [];
  private domes: THREE.InstancedMesh;
  /** Neige et altitude du morceau qu'on refait (gardées : pas de mémoire neuve à chaque image). */
  private over = new Float32Array(W * W);
  private seen = new Uint8Array(W * W);

  constructor(
    private pack: SnowPack,
    private piles: Pile[],
    private w: World,
    private mat: THREE.Material,
    private ground: (x: number, y: number) => number,
    /** Distance (m) jusqu'où elle est dessinée en détail. */
    readonly reach: number,
    /** Nombre de tas qu'il pourra y avoir. */
    room = piles.length,
  ) {
    const dome = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    // Un dôme plus doux qu'une demi-sphère, comme un vrai tas.
    const p = dome.getAttribute('position');
    for (let i = 0; i < p.count; i++) p.setY(i, Math.max(0, p.getY(i)) ** 1.6 - 0.06);
    dome.computeVertexNormals();
    this.domes = new THREE.InstancedMesh(dome, new THREE.MeshLambertMaterial({ color: '#f1f5fc' }), Math.max(1, room));
    this.domes.frustumCulled = false;
    this.group.add(this.domes);
  }

  /** Les tas lointains, en orange quand le radar est allumé. */
  far(x: number, y: number, radar: boolean): void {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    let n = 0;
    for (const p of this.piles) {
      if (p.flat || Math.hypot(p.x - x, p.y - y) < this.reach) continue;
      q.setFromAxisAngle(up, -p.dir);
      this.domes.setMatrixAt(n++, m.compose(new THREE.Vector3(p.x, this.ground(p.x, p.y), -p.y), q, new THREE.Vector3(p.wide, p.high * Math.min(1, (p.left ?? p.volume) / p.volume), p.long)));
    }
    this.domes.count = n;
    this.domes.instanceMatrix.needsUpdate = true;
    (this.domes.material as THREE.MeshLambertMaterial).color.set(radar ? '#f79a3a' : '#f1f5fc');
  }

  /** Met le dessin à jour autour de (x, y) ; `budget` : morceaux refaits au plus par image. */
  sync(x: number, y: number, budget = 5): void {
    const near = (t: Tile, more: number) => Math.hypot((t.ti + 0.5) * SIDE * CELL - x, (t.tj + 0.5) * SIDE * CELL - y) < this.reach + more;
    for (const [t, p] of this.pieces)
      if (!near(t, 40) || this.pack.tile(t.ti, t.tj) !== t) {
        this.group.remove(p.mesh);
        this.spare.push(p.mesh);
        this.pieces.delete(t);
      }
    const todo: [number, Tile][] = [];
    for (const t of this.pack.tiles.values()) {
      const had = this.pieces.get(t);
      if (had ? had.rev !== t.rev : near(t, 20)) todo.push([Math.hypot((t.ti + 0.5) * SIDE * CELL - x, (t.tj + 0.5) * SIDE * CELL - y), t]);
    }
    todo.sort((a, b) => a[0] - b[0]);
    for (const [, t] of todo.slice(0, budget)) {
      let p = this.pieces.get(t);
      if (!p) {
        const mesh = this.spare.pop() ?? this.blank();
        p = { mesh, tile: t, rev: 0, base: new Float32Array(W * W) };
        for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) p.base[j * W + i] = this.ground((t.ti * SIDE + i - 1) * CELL, (t.tj * SIDE + j - 1) * CELL);
        this.pieces.set(t, p);
        this.group.add(mesh);
      }
      this.draw(p);
    }
  }

  private blank(): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['lay', 4], ['over', 1]] as const) {
      const a = new THREE.BufferAttribute(new Float32Array(N * N * size), size);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
    }
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(SIDE * SIDE * 6), 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere();
    const mesh = new THREE.Mesh(g, this.mat);
    mesh.receiveShadow = true;
    return mesh;
  }

  private draw(p: Piece): void {
    const { tile: t, base } = p;
    p.rev = t.rev;
    // La neige du carré et du bord de ses voisins, dans un même tableau.
    const { over, seen } = this;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        const [i0, i1] = di < 0 ? [0, 1] : di ? [SIDE + 1, W] : [1, SIDE + 1];
        const [j0, j1] = dj < 0 ? [0, 1] : dj ? [SIDE + 1, W] : [1, SIDE + 1];
        const n = !di && !dj ? t : this.pack.tile(t.ti + di, t.tj + dj);
        for (let j = j0; j < j1; j++)
          for (let i = i0; i < i1; i++) {
            const k = n ? ((j - 1 + SIDE) % SIDE) * SIDE + ((i - 1 + SIDE) % SIDE) : 0;
            over[j * W + i] = n ? n.d[k] : 0;
            seen[j * W + i] = n ? n.seen[k] : 0;
          }
      }
    const g = p.mesh.geometry;
    const [pos, nor, uv, lay, ov] = ['position', 'normal', 'uv', 'lay', 'over'].map((n) => (g.getAttribute(n) as THREE.BufferAttribute).array as Float32Array);
    const { west, north, cell, cols, rows } = this.w;
    let [low, high, top] = [Infinity, -Infinity, 0];
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const k = j * N + i;
        const m = (j + 1) * W + i + 1;
        const [x, y] = [(t.ti * SIDE + i) * CELL, (t.tj * SIDE + j) * CELL];
        // Un peu au-dessus du relief là où l'on a travaillé ; en dessous juste à côté, pour qu'aucun bord ne dépasse.
        const z = base[m] + over[m] + (seen[m] ? 0.028 : -0.06);
        pos[k * 3] = x;
        pos[k * 3 + 1] = z;
        pos[k * 3 + 2] = -y;
        const dx = (base[m + 1] + over[m + 1] - base[m - 1] - over[m - 1]) / (2 * CELL);
        const dy = (base[m + W] + over[m + W] - base[m - W] - over[m - W]) / (2 * CELL);
        const l = Math.hypot(dx, 1, dy);
        nor[k * 3] = -dx / l;
        nor[k * 3 + 1] = 1 / l;
        nor[k * 3 + 2] = dy / l;
        uv[k * 2] = (x - west) / cell / cols;
        uv[k * 2 + 1] = (north - y) / cell / rows;
        ov[k] = over[m];
        const n = i < SIDE && j < SIDE ? t : this.pack.tile(t.ti + (i === SIDE ? 1 : 0), t.tj + (j === SIDE ? 1 : 0));
        const q = (j % SIDE) * SIDE + (i % SIDE);
        const state = n ? n.state[q] : 0;
        lay[k * 4] = state === GROOMED ? 1 : 0;
        lay[k * 4 + 1] = state === TRACKED ? 1 : 0;
        lay[k * 4 + 2] = n ? n.across[q] : 0;
        lay[k * 4 + 3] = n ? n.along[q] : 0;
        if (seen[m]) {
          low = Math.min(low, z);
          high = Math.max(high, z);
          top = Math.max(top, over[m]);
        }
      }
    // Seulement les petits carrés touchés.
    const idx = g.index!.array as Uint16Array;
    let n = 0;
    for (let j = 0; j < SIDE; j++)
      for (let i = 0; i < SIDE; i++) {
        const m = (j + 1) * W + i + 1;
        if (!(seen[m] | seen[m + 1] | seen[m + W] | seen[m + W + 1])) continue;
        const a = j * N + i;
        idx[n++] = a;
        idx[n++] = a + 1;
        idx[n++] = a + N;
        idx[n++] = a + 1;
        idx[n++] = a + N + 1;
        idx[n++] = a + N;
      }
    g.setDrawRange(0, n);
    g.index!.needsUpdate = true;
    for (const a of Object.values(g.attributes)) (a as THREE.BufferAttribute).needsUpdate = true;
    g.boundingSphere!.center.set((t.ti + 0.5) * SIDE * CELL, (low + high) / 2 || 0, -(t.tj + 0.5) * SIDE * CELL);
    g.boundingSphere!.radius = Math.hypot(23, (high - low) / 2 || 0);
    p.mesh.visible = n > 0;
    // Seuls les vrais tas portent une ombre.
    p.mesh.castShadow = top > 0.4;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const p of this.pieces.values()) p.mesh.geometry.dispose();
    for (const m of this.spare) m.geometry.dispose();
    this.domes.geometry.dispose();
    (this.domes.material as THREE.Material).dispose();
    this.mat.dispose();
    this.pieces.clear();
    this.spare = [];
  }
}

/** La carte de ce qui est damé, pour la carte graphique. */
export function workTexture(map: GroomMap): THREE.DataTexture {
  const tex = new THREE.DataTexture(map.data, map.cols, map.rows, THREE.RGFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  map.dirty.clear();
  return tex;
}

/** N'envoie à la carte graphique que les morceaux de lignes qui ont changé. */
export function refreshWork(tex: THREE.DataTexture, map: GroomMap): void {
  if (!map.dirty.size) return;
  // three.js compte ces plages comme si chaque point avait quatre valeurs, quel que soit le format.
  for (const [row, [a, b]] of map.dirty) tex.addUpdateRange((row * map.cols + a) * 4, (b - a + 1) * 4);
  map.dirty.clear();
  tex.needsUpdate = true;
}
