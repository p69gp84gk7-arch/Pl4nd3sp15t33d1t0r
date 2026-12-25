/**
 * Les détails du plan posés dans le jeu : filets de protection et barrières à neige à leur vrai
 * emplacement, et panneaux des services (restaurants, secours, toilettes, locaux techniques…).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { painted } from './liftModels';
import { meshHeight } from './scene';
import { densify, type World } from './world';

/** Hauteur des filets et des barrières (m). */
export const FENCE_HEIGHT = { net: 2, snow_fence: 1.3 } as const;
/** Écart entre deux piquets (m). */
const POST = 2.5;

export type FenceKind = keyof typeof FENCE_HEIGHT;
const kindOf = (kind: string): FenceKind => (kind === 'snow_fence' ? 'snow_fence' : 'net');

/** Un point d'une clôture, avec le côté (a → b) : pour savoir si le skieur la traverse. */
export interface FenceSegment {
  a: [number, number];
  b: [number, number];
  height: number;
}

export function fenceSegments(w: World): FenceSegment[] {
  return w.fences.flatMap((f) => f.pts.slice(1).map((b, i) => ({ a: f.pts[i], b, height: FENCE_HEIGHT[kindOf(f.kind)] })));
}

/** Le trajet p → q coupe-t-il cette clôture ? */
export function crosses(s: FenceSegment, p: [number, number], q: [number, number]): boolean {
  const side = (a: [number, number], b: [number, number], c: [number, number]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  return side(s.a, s.b, p) * side(s.a, s.b, q) <= 0 && side(p, q, s.a) * side(p, q, s.b) < 0;
}

/** Les mailles du filet (losanges de corde orange), répétées tous les 50 cm. */
function netTexture(): THREE.DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  const cells = 4;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = (x / n) * cells;
      const v = (y / n) * cells;
      const near = (t: number) => Math.abs(t - Math.round(t));
      const d = Math.min(near(u + v), near(u - v));
      data.set([255, 255, 255, Math.round(255 * Math.max(0, Math.min(1, (0.17 - d) * 14)))], (y * n + x) * 4);
    }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** Les filets (rouges, sur piquets) et les barrières à neige (lattes de bois) du plan. */
export function buildFences(w: World, step: number): THREE.Group {
  const group = new THREE.Group();
  const posts: THREE.BufferGeometry[] = [];
  const pos: number[] = [];
  const uv: number[] = [];
  const m = new THREE.Matrix4();
  for (const f of w.fences) {
    const kind = kindOf(f.kind);
    const H = FENCE_HEIGHT[kind];
    const line = densify(f.pts, POST, true).map(([x, y]) => new THREE.Vector3(x, meshHeight(w, x, y, step), -y));
    let run = 0;
    line.forEach((p, i) => {
      const next = line[i + 1];
      if (kind === 'net') {
        posts.push(painted(new THREE.CylinderGeometry(0.028, 0.034, H + 0.55, 6).translate(p.x, p.y + H / 2 - 0.1, p.z), i % 2 ? '#f2f2f2' : '#d9402a'));
        if (!next) return;
        // La toile, un peu détendue entre deux piquets ; elle suit la neige en bas.
        const len = p.distanceTo(next);
        const N = 4;
        for (let k = 0; k < N; k++) {
          const at = (t: number, top: boolean) => {
            const q = p.clone().lerp(next, t);
            const sag = Math.sin(Math.PI * t);
            q.y = top ? q.y + H - 0.1 * sag : meshHeight(w, q.x, -q.z, step) + 0.03;
            pos.push(q.x, q.y, q.z);
            uv.push((run + t * len) / 0.5, top ? H / 0.5 : 0);
          };
          const [t0, t1] = [k / N, (k + 1) / N];
          at(t0, false), at(t1, false), at(t1, true);
          at(t0, false), at(t1, true), at(t0, true);
        }
        run += len;
        // Cordes du haut et du bas.
        for (const y of [H - 0.05, 0.12]) {
          const a = p.clone().setY(p.y + y);
          const b = next.clone().setY(next.y + y);
          posts.push(bar(m, a, b, 0.014, '#8e1f14'));
        }
        return;
      }
      posts.push(painted(new THREE.BoxGeometry(0.09, H + 0.5, 0.09).translate(p.x, p.y + H / 2 - 0.15, p.z), '#5f4632'));
      if (!next) return;
      for (let k = 0; k < 5; k++) {
        const y = 0.25 + (k * (H - 0.35)) / 4;
        posts.push(bar(m, p.clone().setY(p.y + y), next.clone().setY(next.y + y), 0.055, k % 2 ? '#8a6543' : '#9b7350'));
      }
    });
  }
  if (posts.length) {
    const mesh = new THREE.Mesh(mergeGeometries(posts.map((g) => (g.deleteAttribute('uv'), g)))!, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.castShadow = true;
    group.add(mesh);
  }
  if (pos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: '#ff4a26', emissive: '#7a1505', map: netTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false })));
  }
  return group;
}

/** Une barre entre deux points. */
function bar(m: THREE.Matrix4, a: THREE.Vector3, b: THREE.Vector3, r: number, hex: string): THREE.BufferGeometry {
  const d = b.clone().sub(a);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  m.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1));
  return painted(new THREE.CylinderGeometry(r, r, d.length(), 5, 1, true).applyMatrix4(m), hex);
}

/** Les panneaux des services : deux poteaux de bois, une planche à la couleur du plan. */
export function buildSigns(w: World, step: number): THREE.Group {
  const group = new THREE.Group();
  const wood: THREE.BufferGeometry[] = [];
  for (const s of w.signs) {
    const z = meshHeight(w, s.x, s.y, step);
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 128;
    const ctx = c.getContext('2d');
    if (!ctx) continue;
    ctx.fillStyle = '#fbf7ef';
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = s.color;
    ctx.fillRect(0, 0, 512, 14);
    ctx.fillRect(0, 114, 512, 14);
    ctx.fillStyle = '#1d2a44';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let px = 58;
    do ctx.font = `700 ${px}px system-ui, sans-serif`;
    while (ctx.measureText(s.label).width > 480 && (px -= 4) > 22);
    ctx.fillText(s.label, 256, 66, 484);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    const board = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ map });
    // Lisible des deux côtés.
    for (const back of [0, Math.PI]) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), mat);
      face.rotation.y = back;
      face.position.z = back ? -0.035 : 0.035;
      board.add(face);
    }
    // Tourné vers l'amont : on le lit en descendant.
    const e = 8;
    const gx = meshHeight(w, s.x + e, s.y, step) - meshHeight(w, s.x - e, s.y, step);
    const gy = meshHeight(w, s.x, s.y + e, step) - meshHeight(w, s.x, s.y - e, step);
    const turn = Math.atan2(gx, -gy);
    board.position.set(s.x, z + 2.1, -s.y);
    board.rotation.y = turn;
    group.add(board);
    const frame = [
      ...[-1.1, 1.1].map((x) => painted(new THREE.CylinderGeometry(0.05, 0.06, 3.1, 7).translate(x, 1.05, 0), '#6b4a31')),
      painted(new THREE.BoxGeometry(2.5, 0.7, 0.05).translate(0, 2.1, 0), '#5a3d28'),
      painted(new THREE.BoxGeometry(2.7, 0.1, 0.24).translate(0, 2.52, 0), '#f4f7fb'),
    ];
    for (const g of frame) wood.push(g.rotateY(turn).translate(s.x, z, -s.y));
  }
  if (wood.length) {
    const mesh = new THREE.Mesh(mergeGeometries(wood)!, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.castShadow = true;
    group.add(mesh);
  }
  return group;
}
