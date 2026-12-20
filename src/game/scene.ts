/**
 * Le décor 3D du jeu (three.js) : le relief enneigé avec les pistes colorées, les sapins à leur
 * vraie hauteur (LiDAR IGN), les remontées, et le skieur.
 *
 * Repère three.js : X vers l'est, Y vers le haut (altitude), Z vers le sud (−nord).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FUN_ZONES, PISTE_DIFFICULTIES } from '../osm/categories';
import { cellCenter, FOREST, heightAt, PISTE, type World } from './world';

/** Cases par côté d'un morceau de relief (pour ne dessiner que ce qui est à l'écran). */
const CHUNK = 64;

/** Couleur d'une piste ou d'un espace ludique. */
export function pisteColor(kind: string): string {
  if (kind.startsWith('fun:')) return FUN_ZONES[kind.slice(4) as keyof typeof FUN_ZONES]?.color ?? '#5c6bc0';
  return PISTE_DIFFICULTIES[kind as keyof typeof PISTE_DIFFICULTIES]?.color ?? PISTE_DIFFICULTIES.inconnue.color;
}

/** Libellé d'une piste pour l'écran de jeu. */
export function pisteLabel(kind: string): string {
  if (kind.startsWith('fun:')) return FUN_ZONES[kind.slice(4) as keyof typeof FUN_ZONES]?.label ?? 'Espace ludique';
  const d = PISTE_DIFFICULTIES[kind as keyof typeof PISTE_DIFFICULTIES];
  return !d || kind === 'inconnue' ? 'Piste' : kind === 'horspiste' || kind === 'rando' || kind === 'debutant' ? d.label : `Piste ${d.label.toLowerCase()}`;
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const SNOW_RGB: [number, number, number] = [246, 249, 253];
const POWDER_RGB: [number, number, number] = [236, 242, 250];
const FOREST_RGB: [number, number, number] = [214, 224, 220];
const ROCK_RGB: [number, number, number] = [128, 124, 120];

/** Image du sol : neige, pistes teintées avec un liseré à leur couleur, sous-bois, rochers. */
export function groundTexture(w: World): THREE.DataTexture {
  const { cols, rows, surf, piste, h, cell } = w;
  const data = new Uint8Array(cols * rows * 4);
  const tint = w.pistes.map((p) => {
    const c = rgb(pisteColor(p.kind));
    return { fill: mix(SNOW_RGB, c, p.kind === 'noire' ? 0.24 : 0.22), edge: mix(SNOW_RGB, c, 0.55) };
  });
  // Petites variations de la neige, toujours les mêmes (graine fixe).
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      let col: [number, number, number];
      if (surf[i] === PISTE && piste[i]) {
        const p = piste[i];
        const edge =
          (c > 0 && piste[i - 1] !== p) ||
          (c < cols - 1 && piste[i + 1] !== p) ||
          (r > 0 && piste[i - cols] !== p) ||
          (r < rows - 1 && piste[i + cols] !== p);
        col = edge ? tint[p - 1].edge : tint[p - 1].fill;
      } else if (surf[i] === FOREST) col = FOREST_RGB;
      else {
        // Pente très raide (plus de 42°) : le rocher apparaît.
        const c1 = Math.min(cols - 1, c + 1);
        const r1 = Math.min(rows - 1, r + 1);
        const steep = Math.hypot(h[r * cols + c1] - h[i], h[r1 * cols + c] - h[i]) / cell;
        col = steep > 1.1 ? ROCK_RGB : steep > 0.85 ? mix(POWDER_RGB, ROCK_RGB, (steep - 0.85) / 0.25) : POWDER_RGB;
      }
      const n = rand() * 6;
      data[i * 4] = Math.max(0, Math.min(255, col[0] + n));
      data[i * 4 + 1] = Math.max(0, Math.min(255, col[1] + n));
      data[i * 4 + 2] = Math.max(0, Math.min(255, col[2] + n));
      data[i * 4 + 3] = 255;
    }
  const tex = new THREE.DataTexture(data, cols, rows, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Le relief, découpé en morceaux. `step` : une case sur `step` (2 = un point tous les 8 m). */
export function buildTerrain(w: World, map: THREE.Texture, step: number): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ map });
  const { cols, rows, h, cell } = w;
  const at = (c: number, r: number) => h[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))];
  const span = CHUNK * step;
  for (let r0 = 0; r0 < rows - 1; r0 += span)
    for (let c0 = 0; c0 < cols - 1; c0 += span) {
      const cs: number[] = [];
      const rs: number[] = [];
      for (let c = c0; c < Math.min(cols - 1, c0 + span); c += step) cs.push(c);
      cs.push(Math.min(cols - 1, c0 + span));
      for (let r = r0; r < Math.min(rows - 1, r0 + span); r += step) rs.push(r);
      rs.push(Math.min(rows - 1, r0 + span));
      const nc = cs.length;
      const nr = rs.length;
      const pos = new Float32Array(nc * nr * 3);
      const nor = new Float32Array(nc * nr * 3);
      const uv = new Float32Array(nc * nr * 2);
      let k = 0;
      for (const r of rs)
        for (const c of cs) {
          const [x, y] = cellCenter(w, c, r);
          pos[k * 3] = x;
          pos[k * 3 + 1] = at(c, r);
          pos[k * 3 + 2] = -y;
          // Normale d'après la pente (est-ouest, nord-sud).
          const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * cell);
          const dy = (at(c, r - 1) - at(c, r + 1)) / (2 * cell);
          const len = Math.hypot(dx, 1, dy);
          nor[k * 3] = -dx / len;
          nor[k * 3 + 1] = 1 / len;
          nor[k * 3 + 2] = dy / len;
          uv[k * 2] = (c + 0.5) / cols;
          uv[k * 2 + 1] = (r + 0.5) / rows;
          k++;
        }
      const idx: number[] = [];
      for (let j = 0; j < nr - 1; j++)
        for (let i = 0; i < nc - 1; i++) {
          const a = j * nc + i;
          idx.push(a, a + nc, a + 1, a + 1, a + nc, a + nc + 1);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx);
      g.computeBoundingSphere();
      group.add(new THREE.Mesh(g, mat));
    }
  return group;
}

/**
 * Les sapins : un tous les 7 m environ là où l'IGN mesure des arbres (ou dans les forêts du plan),
 * à leur vraie hauteur. Regroupés par secteurs pour ne dessiner que ceux à l'écran.
 */
export function buildTrees(w: World, max: number): THREE.Group {
  const group = new THREE.Group();
  const { cols, rows, cell, surf, canopy } = w;
  let stride = Math.max(1, Math.round(7 / cell));
  const count = () => {
    let n = 0;
    for (let r = 0; r < rows; r += stride) for (let c = 0; c < cols; c += stride) if (surf[r * cols + c] === FOREST) n++;
    return n;
  };
  while (count() > max) stride++;
  const cone = new THREE.ConeGeometry(0.32, 0.82, 7, 1).translate(0, 0.59, 0);
  const trunk = new THREE.CylinderGeometry(0.04, 0.05, 0.2, 5).translate(0, 0.1, 0);
  const geom = mergeGeometries([trunk.toNonIndexed(), cone.toNonIndexed()])!;
  // Tronc brun, branches vertes poudrées de neige en haut.
  const colors = new Float32Array(geom.getAttribute('position').count * 3);
  const posAttr = geom.getAttribute('position');
  const trunkCount = trunk.toNonIndexed().getAttribute('position').count;
  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    const c = i < trunkCount ? [0.36, 0.27, 0.2] : y > 0.85 ? [0.82, 0.88, 0.9] : [0.16, 0.33, 0.22];
    colors.set(c, i * 3);
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const REGION = 128;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  for (let R = 0; R < rows; R += REGION)
    for (let C = 0; C < cols; C += REGION) {
      const spots: [number, number, number][] = [];
      for (let r = R; r < Math.min(rows, R + REGION); r += stride)
        for (let c = C; c < Math.min(cols, C + REGION); c += stride) {
          const i = r * cols + c;
          if (surf[i] !== FOREST || rand() > 0.85) continue;
          const [x, y] = cellCenter(w, c + (rand() - 0.5) * stride, r + (rand() - 0.5) * stride);
          const tall = canopy ? Math.max(4, Math.min(35, canopy[i])) : 10 + rand() * 8;
          spots.push([x, y, tall]);
        }
      if (!spots.length) continue;
      const mesh = new THREE.InstancedMesh(geom, mat, spots.length);
      spots.forEach(([x, y, tall], n) => {
        q.setFromAxisAngle(up, rand() * Math.PI * 2);
        const s = tall * (0.9 + rand() * 0.2);
        m.compose(new THREE.Vector3(x, heightAt(w, x, y) - 0.3, -y), q, new THREE.Vector3(s, s, s));
        mesh.setMatrixAt(n, m);
        mesh.setColorAt(n, tint.setScalar(0.85 + rand() * 0.3));
      });
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  return group;
}

/** Hauteur du câble au-dessus de la neige selon le type de remontée. */
const cableHeight = (kind: string) => (/drag|t_bar|j_bar|platter|rope|carpet/.test(kind) ? 4 : 11);

/** Les remontées : câbles, pylônes et gares. */
export function buildLifts(w: World): THREE.Group {
  const group = new THREE.Group();
  const cable = new THREE.LineBasicMaterial({ color: '#3b3f45' });
  const steel = new THREE.MeshLambertMaterial({ color: '#7d8590' });
  const station = new THREE.MeshLambertMaterial({ color: '#8a6a55' });
  const pylons: THREE.BufferGeometry[] = [];
  const stations: THREE.BufferGeometry[] = [];
  for (const l of w.lifts) {
    const H = cableHeight(l.kind);
    // Points du câble tous les 20 m environ, au-dessus du relief.
    const pts: [number, number][] = [];
    for (let s = 0; s + 1 < l.pts.length; s++) {
      const [a, b] = [l.pts[s], l.pts[s + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 20));
      for (let t = 0; t < n; t++) pts.push([a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n]);
    }
    pts.push(l.pts[l.pts.length - 1]);
    for (const side of [-1.6, 1.6]) {
      const line: THREE.Vector3[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [x, y] = pts[i];
        const j = Math.min(pts.length - 1, i + 1);
        const k = Math.max(0, i - 1);
        const dx = pts[j][0] - pts[k][0];
        const dy = pts[j][1] - pts[k][1];
        const d = Math.hypot(dx, dy) || 1;
        const ox = (-dy / d) * side;
        const oy = (dx / d) * side;
        line.push(new THREE.Vector3(x + ox, heightAt(w, x, y) + H, -(y + oy)));
      }
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(line), cable));
    }
    // Un pylône tous les 100 m environ.
    for (let i = 5; i < pts.length - 3; i += 5) {
      const [x, y] = pts[i];
      const z = heightAt(w, x, y);
      pylons.push(new THREE.CylinderGeometry(0.35, 0.5, H, 6).translate(x, z + H / 2, -y));
      pylons.push(new THREE.BoxGeometry(4, 0.35, 0.35).translate(x, z + H, -y));
    }
    for (const [x, y] of [l.pts[0], l.pts[l.pts.length - 1]]) {
      const z = heightAt(w, x, y);
      stations.push(new THREE.BoxGeometry(7, H * 0.45 + 2, 7).translate(x, z + (H * 0.45 + 2) / 2 - 0.5, -y));
    }
  }
  if (pylons.length) group.add(new THREE.Mesh(mergeGeometries(pylons)!, steel));
  if (stations.length) group.add(new THREE.Mesh(mergeGeometries(stations)!, station));
  return group;
}

/** Couleurs du skieur (la tenue et le matériel). */
export interface SkierLook {
  jacket: string;
  pants: string;
  helmet: string;
  skis: string;
}

export const DEFAULT_LOOK: SkierLook = { jacket: '#d62828', pants: '#1d2a44', helmet: '#f5f5f5', skis: '#ffb000' };

/** Le skieur : un personnage simple, qui se penche dans les virages et se baisse avec la vitesse. */
export class SkierModel {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private shadow: THREE.Mesh;

  constructor(look: SkierLook = DEFAULT_LOOK) {
    const lam = (c: string) => new THREE.MeshLambertMaterial({ color: c });
    const skiMat = lam(look.skis);
    for (const sx of [-0.13, 0.13]) {
      const ski = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 1.7), skiMat);
      ski.position.set(sx, 0.02, -0.05);
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 0.18), skiMat);
      tip.position.set(sx, 0.06, -0.93);
      tip.rotation.x = 0.45;
      this.root.add(ski, tip);
    }
    const pants = lam(look.pants);
    const jacket = lam(look.jacket);
    for (const sx of [-0.13, 0.13]) {
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.16, 0.28), lam('#2b2b2b'));
      boot.position.set(sx, 0.1, 0);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.7, 6), pants);
      leg.position.set(sx, 0.5, 0.04);
      leg.rotation.x = -0.25;
      this.body.add(boot, leg);
    }
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.42, 4, 8), jacket);
    torso.position.set(0, 1.12, 0);
    torso.rotation.x = -0.35;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), lam('#e9b99a'));
    head.position.set(0, 1.55, -0.14);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 8, 0, Math.PI * 2, 0, Math.PI / 1.9), lam(look.helmet));
    helmet.position.copy(head.position).add(new THREE.Vector3(0, 0.02, 0));
    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.05), lam('#1f2937'));
    goggles.position.set(0, 1.57, -0.26);
    this.body.add(torso, head, helmet, goggles);
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.55, 6), jacket);
      arm.position.set(sx * 0.27, 1.1, -0.18);
      arm.rotation.set(-0.9, 0, sx * 0.25);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.15, 4), lam('#9aa3ad'));
      pole.position.set(sx * 0.36, 0.62, 0.02);
      pole.rotation.x = 0.55;
      this.body.add(arm, pole);
    }
    this.root.add(this.body);
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.9, 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#1d2a44', transparent: true, opacity: 0.22, depthWrite: false }),
    );
  }

  /** La tache d'ombre au sol (à ajouter à la scène). */
  get ground(): THREE.Object3D {
    return this.shadow;
  }

  /**
   * Place le skieur. `normal` : la pente sous ses pieds ; `lean` : inclinaison dans le virage
   * (−1 à 1) ; `crouch` : 0 debout, 1 en boule.
   */
  pose(x: number, y: number, z: number, heading: number, normal: THREE.Vector3, lean: number, crouch: number, groundZ: number): void {
    const yaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -heading);
    const tilt = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
    this.root.quaternion.copy(tilt.multiply(yaw));
    this.root.position.set(x, z, -y);
    this.body.rotation.z = -lean * 0.45;
    this.body.position.y = -crouch * 0.28;
    this.body.scale.y = 1 - crouch * 0.12;
    this.shadow.position.set(x, groundZ + 0.06, -y);
    this.shadow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
    const above = Math.max(0, z - groundZ);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.22 / (1 + above * 0.4);
  }
}

/** Normale du relief en un point (repère three.js). */
export function normalAt(w: World, x: number, y: number, out = new THREE.Vector3()): THREE.Vector3 {
  const d = w.cell;
  const dx = (heightAt(w, x + d, y) - heightAt(w, x - d, y)) / (2 * d);
  const dy = (heightAt(w, x, y + d) - heightAt(w, x, y - d)) / (2 * d);
  return out.set(-dx, 1, dy).normalize();
}
