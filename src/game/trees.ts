/**
 * Les sapins du jeu : un tous les 7 m environ là où l'IGN mesure des arbres (ou dans les forêts du
 * plan), à leur vraie hauteur. Des étages de branches tombantes aux aiguilles dessinées,
 * chargées de neige ; de loin, la même silhouette en bien moins de facettes.
 */
import * as THREE from 'three';
import { painted } from './liftModels';
import { cellCenter, densify, FOREST, heightAt, toCell, type World } from './world';

/** Côté d'un secteur de forêt (cases), et distance où ses arbres sont simplifiés (m). */
const REGION = 48;
const NEAR = 230;

/** Un arbre : position (m), hauteur (m), et de quoi varier son allure (rotation, éclat). */
export interface Tree {
  x: number;
  y: number;
  tall: number;
  turn: number;
  tone: number;
}

const noise = (n: number) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;

/**
 * Des branches de sapin qui tombent, vues de face : tiges, rameaux et aiguilles, neige posée
 * dessus. Le haut est plein (contre le tronc), le bas s'effile en pointes. Se répète en largeur.
 */
function boughTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const depth = new Float32Array(size * size);
  let seed = 5;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const put = (x: number, y: number, r: number, g: number, b: number) => {
    const i = Math.round(Math.max(0, Math.min(size - 1, y))) * size + (((Math.round(x) % size) + size) % size);
    data.set([r, g, b, 255], i * 4);
    depth[i] = 1;
  };
  // Un trait qui s'affine ; `snow` : part de neige (0 à 1).
  const stroke = (x0: number, y0: number, x1: number, y1: number, wide: number, light: number, snow: number) => {
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const w = wide * (1 - t * 0.8);
      for (let o = -w; o <= w; o += 0.7) {
        const [x, y] = [x0 + (x1 - x0) * t + o * 0.8, y0 + (y1 - y0) * t + o * 0.35];
        const l = light * (0.8 + rand() * 0.4);
        const s = snow * (0.75 + rand() * 0.35);
        // Neige sur le dessus du rameau, vert sombre bleuté dessous.
        const m = o < w * 0.35 ? Math.min(1, s) : s * 0.25;
        put(x, y, (38 + 40 * l) * (1 - m) + 236 * m, (66 + 56 * l) * (1 - m) + 243 * m, (54 + 38 * l) * (1 - m) + 252 * m);
      }
    }
  };
  // Le fond du haut : l'intérieur sombre de l'arbre, plein sur les deux premiers cinquièmes.
  for (let y = 0; y < size * 0.5; y++)
    for (let x = 0; x < size; x++) {
      const edge = 0.36 + 0.1 * Math.sin((x / size) * Math.PI * 2 * 5) + 0.05 * Math.sin((x / size) * Math.PI * 2 * 13 + 1);
      if (y / size < edge) {
        const v = 0.7 + rand() * 0.5;
        put(x, y, 24 * v, 44 * v, 36 * v);
      }
    }
  // Les branches, de l'arrière vers l'avant : une tige et ses rameaux en arêtes.
  const N = 15;
  for (let b = 0; b < N; b++) {
    const front = b / N;
    const x0 = ((b * 0.618) % 1) * size;
    const len = size * (0.66 + rand() * 0.32);
    const lean = (rand() - 0.5) * 34;
    const white = 0.45 + rand() * 0.6;
    for (let k = 0; k < 24; k++) {
      const t = (k + 1) / 25;
      const [x, y] = [x0 + lean * t, len * t];
      const side = (1 - t * 0.72) * 40 * (0.8 + rand() * 0.4);
      for (const m of [-1, 1]) stroke(x, y - 4, x + m * side, y + 10 + side * 0.55, 2.3, 0.25 + front * 0.75, white * (0.35 + 0.65 * (1 - t * 0.4)));
    }
    stroke(x0, 0, x0 + lean, len, 2.6, 0.3 + front * 0.5, white * 0.8);
  }
  // Les pixels vides prennent la couleur moyenne : pas de liseré clair autour des aiguilles.
  for (let i = 0; i < depth.length; i++) if (!depth[i]) data.set([70, 92, 84, 0], i * 4);
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Un sapin de 1 m : des jupes de branches qui se chevauchent (moins nombreuses pour les arbres au loin). */
function firBoughs(TIERS: number, SEGS: number, long: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const col: number[] = [];
  for (let t = 0; t < TIERS; t++) {
    const f = t / (TIERS - 1);
    const r = 0.235 * (1 - f) ** 0.9 + 0.022;
    const h = long * (1 - f * 0.52);
    const top = Math.min(1, 0.1 + f * (0.9 - h) + h);
    const turn = t * 2.4;
    // Autour : la texture tourne plus ou moins selon la largeur, pour des aiguilles de même taille.
    const laps = Math.max(1, Math.round(5 * (1 - f) + 0.6));
    const at = (k: number, low: boolean) => {
      const a = turn + ((k % SEGS) / SEGS) * Math.PI * 2;
      const wob = 0.82 + 0.36 * noise(t * 17 + (k % SEGS) * 3.1);
      const rr = low ? r * wob : r * 0.1;
      const y = low ? top - h * (0.92 + 0.16 * noise(t * 5 + (k % SEGS))) : top;
      return { x: Math.cos(a) * rr, y, z: Math.sin(a) * rr, a, u: (k / SEGS) * laps + t * 0.37, low };
    };
    const put = (p: ReturnType<typeof at>) => {
      pos.push(p.x, p.y, p.z);
      // Éclairé comme un volume : vers l'extérieur et le haut.
      const up = 0.75;
      const l = Math.hypot(1, up);
      nor.push(Math.cos(p.a) / l, up / l, Math.sin(p.a) / l);
      uv.push(p.u, p.low ? 1 : 0.02);
      // Plus sombre au cœur et en bas de l'arbre, plus enneigé en haut.
      const k = (p.low ? 1 : 0.62) * (0.8 + 0.3 * f);
      col.push(k, k, k);
    };
    for (let k = 0; k < SEGS; k++) {
      const [a, b, c, d] = [at(k, false), at(k + 1, false), at(k, true), at(k + 1, true)];
      for (const p of [a, b, c, b, d, c]) put(p);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

function firTrunk(): THREE.BufferGeometry {
  const trunk = painted(new THREE.CylinderGeometry(0.012, 0.021, 0.34, 6, 1, true).translate(0, 0.17, 0), '#4a3a2e');
  trunk.deleteAttribute('uv');
  return trunk;
}

/**
 * La lumière d'un arbre : la même des deux côtés d'une branche (l'arbre est un volume), le dessous
 * plus sombre. Une branche collée à la caméra s'efface au lieu de boucher la vue.
 */
function leafy(mat: THREE.MeshLambertMaterial, textured: boolean): THREE.MeshLambertMaterial {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vNearCam;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvNearCam = -mvPosition.z;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vNearCam;')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        ${
          textured
            ? `// Au loin, les aiguilles fines ne doivent pas fondre : on les épaissit un peu.
        vec2 px = fwidth(vMapUv) * 256.0;
        diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + 0.3 * max(0.0, log2(max(px.x, px.y)))));
        if (!gl_FrontFacing) diffuseColor.rgb *= 0.5;`
            : ''
        }
        float hush = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        if (vNearCam < 4.5 && hush > (vNearCam - 1.2) / 3.3) discard;`,
      );
  };
  return mat;
}

/** Les cases sans arbres : sous les remontées, autour des gares et contre les bâtiments. */
function clearings(w: World): Uint8Array {
  const free = new Uint8Array(w.cols * w.rows);
  const clear = (x: number, y: number, r: number) => {
    const n = Math.ceil(r / w.cell);
    const [c0, r0] = toCell(w, x, y);
    for (let dr = -n; dr <= n; dr++)
      for (let dc = -n; dc <= n; dc++) {
        const c = Math.round(c0) + dc;
        const rr = Math.round(r0) + dr;
        if (c >= 0 && rr >= 0 && c < w.cols && rr < w.rows && Math.hypot(dc, dr) * w.cell <= r + w.cell / 2) free[rr * w.cols + c] = 1;
      }
  };
  for (const l of w.lifts) {
    for (let i = 0; i + 1 < l.pts.length; i++) {
      const [a, b] = [l.pts[i], l.pts[i + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5));
      for (let k = 0; k <= n; k++) clear(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n, 7);
    }
    for (const p of [l.pts[0], l.pts[l.pts.length - 1]]) clear(p[0], p[1], 26);
  }
  for (const b of w.buildings) for (const [x, y] of b.ring) clear(x, y, 5);
  for (const f of w.fences) for (const [x, y] of densify(f.pts, 4, true)) clear(x, y, 3);
  for (const p of w.signs) clear(p.x, p.y, 5);
  return free;
}


/** Où sont les arbres, et leur taille : toujours les mêmes pour un même domaine. */
export function treeSpots(w: World, max: number): Tree[] {
  const free = clearings(w);
  const { cols, rows, cell, surf, canopy } = w;
  let stride = Math.max(1, Math.round(7 / cell));
  const count = () => {
    let n = 0;
    for (let r = 0; r < rows; r += stride) for (let c = 0; c < cols; c += stride) if (surf[r * cols + c] === FOREST) n++;
    return n;
  };
  while (count() > max) stride++;
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out: Tree[] = [];
  for (let r = 0; r < rows; r += stride)
    for (let c = 0; c < cols; c += stride) {
      const i = r * cols + c;
      if (surf[i] !== FOREST || rand() > 0.85 || free[i]) continue;
      const [x, y] = cellCenter(w, c + (rand() - 0.5) * stride, r + (rand() - 0.5) * stride);
      const tall = (canopy ? Math.max(4, Math.min(35, canopy[i])) : 10 + rand() * 8) * (0.9 + rand() * 0.2);
      out.push({ x, y, tall, turn: rand() * Math.PI * 2, tone: 0.82 + rand() * 0.32 });
    }
  return out;
}

/** Rayon du tronc à hauteur de skieur (m). */
export const trunkRadius = (t: Tree): number => Math.max(0.12, t.tall * 0.019);

/** Dessine les arbres, regroupés par secteurs pour ne montrer que ceux à l'écran. */
export function buildTrees(w: World, spots: Tree[], shadows = true): THREE.Group {
  const group = new THREE.Group();
  const boughs = firBoughs(9, 7, 0.27);
  const simple = firBoughs(5, 5, 0.38);
  const trunk = firTrunk();
  const tex = boughTexture();
  const leaf = leafy(new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5 }), true);
  const bark = leafy(new THREE.MeshLambertMaterial({ vertexColors: true }), false);
  const regions = new Map<string, Tree[]>();
  for (const t of spots) {
    const [c, r] = toCell(w, t.x, t.y);
    const key = `${Math.floor(c / REGION)},${Math.floor(r / REGION)}`;
    const list = regions.get(key);
    if (list) list.push(t);
    else regions.set(key, [t]);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  for (const list of regions.values()) {
    const near = new THREE.InstancedMesh(boughs, leaf, list.length);
    list.forEach((t, n) => {
      q.setFromAxisAngle(up, t.turn);
      // Un peu plus ou moins large selon l'arbre.
      const wide = t.tall * (0.86 + 0.34 * noise(t.turn));
      m.compose(new THREE.Vector3(t.x, heightAt(w, t.x, t.y) - 0.3, -t.y), q, new THREE.Vector3(wide, t.tall, wide));
      near.setMatrixAt(n, m);
      near.setColorAt(n, tint.setScalar(t.tone));
    });
    near.computeBoundingSphere();
    near.castShadow = shadows;
    const like = (g: THREE.BufferGeometry, mat: THREE.Material) => {
      const x = new THREE.InstancedMesh(g, mat, list.length);
      x.instanceMatrix = near.instanceMatrix;
      x.instanceColor = near.instanceColor;
      x.boundingSphere = near.boundingSphere;
      return x;
    };
    const wood = like(trunk, bark);
    wood.castShadow = shadows;
    const lod = new THREE.LOD();
    lod.position.copy(near.boundingSphere!.center);
    const close = new THREE.Group().add(near, wood);
    const far = like(simple, leaf);
    for (const x of [close, far]) x.position.copy(lod.position).negate();
    lod.addLevel(close, 0);
    lod.addLevel(far, NEAR);
    group.add(lod);
  }
  return group;
}
