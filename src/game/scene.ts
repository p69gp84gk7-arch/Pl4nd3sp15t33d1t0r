/**
 * Le décor 3D du jeu (three.js) : le relief enneigé avec les pistes colorées, les sapins à leur
 * vraie hauteur (LiDAR IGN), les remontées, et le skieur.
 *
 * Repère three.js : X vers l'est, Y vers le haut (altitude), Z vers le sud (−nord).
 */
import * as THREE from 'three';
import { FUN_ZONES, PISTE_DIFFICULTIES } from '../osm/categories';
import { borderPieces, cellCenter, cellIndex, FOREST, heightAt, pisteEdges, toCell, YARD_KIND, type World } from './world';

/** Cases par côté d'un morceau de relief (pour ne dessiner que ce qui est à l'écran). */
const CHUNK = 64;
/** De la neige sombre sous les bords d'un morceau (m) : cache les fentes entre deux finesses. */
const SKIRT = 14;

/** Couleur d'une piste ou d'un espace ludique. */
export function pisteColor(kind: string): string {
  if (kind === YARD_KIND) return '#a9bcd3';
  if (kind.startsWith('fun:')) return FUN_ZONES[kind.slice(4) as keyof typeof FUN_ZONES]?.color ?? '#5c6bc0';
  return PISTE_DIFFICULTIES[kind as keyof typeof PISTE_DIFFICULTIES]?.color ?? PISTE_DIFFICULTIES.inconnue.color;
}

/** Libellé d'une piste pour l'écran de jeu. */
export function pisteLabel(kind: string): string {
  if (kind === YARD_KIND) return 'Front de neige';
  if (kind.startsWith('fun:')) return FUN_ZONES[kind.slice(4) as keyof typeof FUN_ZONES]?.label ?? 'Espace ludique';
  const d = PISTE_DIFFICULTIES[kind as keyof typeof PISTE_DIFFICULTIES];
  return !d || kind === 'inconnue' ? 'Piste' : kind === 'horspiste' || kind === 'rando' || kind === 'debutant' ? d.label : `Piste ${d.label.toLowerCase()}`;
}

const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Neige non damée, un peu plus grise et bleutée (la neige damée est dessinée par snowMaterial). */
const POWDER_RGB: [number, number, number] = [242, 246, 252];
const FOREST_RGB: [number, number, number] = [214, 224, 220];
const ROCK_RGB: [number, number, number] = [126, 122, 118];

/** Hauteur (m, réels) sous le point le plus haut où la neige tient partout, puis où le rocher revient. */
const CAP = 250;
const CAP_FADE = 130;

/**
 * Le haut du plus haut sommet est toujours enneigé, même dans ses faces raides : 1 tout en haut (pas
 * de rocher), 0 plus bas.
 */
export function snowCap(w: World): (z: number) => number {
  let top = -Infinity;
  for (const z of w.h) if (z > top) top = z;
  return (z) => Math.max(0, Math.min(1, 1 - ((top - z) / w.relief - CAP) / CAP_FADE));
}

/** Image du sol naturel : neige, sous-bois, rochers. Les pistes damées viennent par-dessus (edgeTexture). */
export function groundTexture(w: World): THREE.DataTexture {
  const { cols, rows, surf, h, cell } = w;
  const data = new Uint8Array(cols * rows * 4);
  // Petites variations de la neige, toujours les mêmes (graine fixe).
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const cap = snowCap(w);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      let col: [number, number, number];
      if (surf[i] === FOREST) col = FOREST_RGB;
      else {
        // Pente très raide (plus de 42°) : le rocher apparaît.
        // Mesurée de part et d'autre, sur trois cases : une marche du relevé ne fait pas un rocher.
        const at = (dc: number, dr: number) => h[Math.max(0, Math.min(rows - 1, r + dr)) * cols + Math.max(0, Math.min(cols - 1, c + dc))];
        const gx = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1);
        const gy = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1);
        const steep = Math.hypot(gx, gy) / 8 / cell / w.relief;
        col = steep > 0.85 ? mix(POWDER_RGB, ROCK_RGB, Math.min(1, (steep - 0.85) / 0.25) * (1 - cap(h[i]))) : POWDER_RGB;
      }
      const n = rand() * 12;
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

/**
 * La carte des bords de piste (distance au bord en m, positive sur la piste) : interpolée, elle
 * donne un bord net et des passages de dameuse qui suivent la piste, même tout près.
 */
export function edgeTexture(w: World): THREE.DataTexture {
  const d = pisteEdges(w);
  const half = new Uint16Array(d.length);
  for (let i = 0; i < d.length; i++) half[i] = THREE.DataUtils.toHalfFloat(d[i]);
  const tex = new THREE.DataTexture(half, w.cols, w.rows, THREE.RedFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Altitude de la surface du relief telle qu'elle est dessinée (un point sur `step` cases, deux
 * triangles par carré), pour poser exactement dessus ce qui doit coller à la neige.
 */
export function meshHeight(w: World, x: number, y: number, step: number): number {
  const { cols, rows, h } = w;
  const [fc0, fr0] = toCell(w, x, y);
  const fc = Math.max(0, Math.min(cols - 1, fc0));
  const fr = Math.max(0, Math.min(rows - 1, fr0));
  const c0 = Math.min(Math.floor(fc / step) * step, Math.max(0, cols - 1 - 1));
  const r0 = Math.min(Math.floor(fr / step) * step, Math.max(0, rows - 1 - 1));
  const c1 = Math.min(cols - 1, c0 + step);
  const r1 = Math.min(rows - 1, r0 + step);
  const fx = Math.max(0, Math.min(1, (fc - c0) / (c1 - c0 || 1)));
  const fy = Math.max(0, Math.min(1, (fr - r0) / (r1 - r0 || 1)));
  const h00 = h[r0 * cols + c0];
  const h10 = h[r0 * cols + c1];
  const h01 = h[r1 * cols + c0];
  const h11 = h[r1 * cols + c1];
  // Mêmes triangles que buildTerrain : coupés suivant la diagonale (1, 0)–(0, 1).
  if (fx + fy <= 1) return h00 + (h10 - h00) * fx + (h01 - h00) * fy;
  return h11 + (h01 - h11) * (1 - fx) + (h10 - h11) * (1 - fy);
}

/** Écart entre deux jalons le long d'une piste (m). */
export const POLE_SPACING = 25;

/**
 * Les jalons des pistes, comme sur le terrain : des piquets à la couleur de la piste, plantés
 * tous les 25 m juste à l'extérieur du bord. Ceux du bord droit (en descendant) ont le haut
 * orange fluo. Seul le bord du domaine skiable est jalonné (voir borderPieces) : jamais de jalon
 * au milieu d'une piste, ni entre deux pistes qui se touchent.
 */
export function polePositions(w: World, maxPoles = 6000): { x: number; y: number; piste: number; right: boolean }[] {
  const out: { x: number; y: number; piste: number; right: boolean }[] = [];
  const onPiste = (x: number, y: number) => {
    const i = cellIndex(w, x, y);
    return i >= 0 && w.piste[i] !== 0;
  };
  for (const b of borderPieces(w)) {
    // Pas de jalons autour des gares.
    if (w.pistes[b.piste - 1]?.kind === YARD_KIND) continue;
    const pts = b.pts;
    let walked = POLE_SPACING / 2;
    for (let i = 1; i < pts.length && out.length < maxPoles; i++) {
      walked += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (walked < POLE_SPACING) continue;
      const prev = pts[Math.max(0, i - 2)];
      const next = pts[Math.min(pts.length - 1, i + 2)];
      const dx = next[0] - prev[0];
      const dy = next[1] - prev[1];
      const d = Math.hypot(dx, dy) || 1;
      // Vers l'extérieur de la piste : du côté où il n'y a pas de piste.
      let nx = dy / d;
      let ny = -dx / d;
      const probe = Math.max(3, w.cell);
      if (onPiste(pts[i][0] + nx * probe, pts[i][1] + ny * probe)) [nx, ny] = [-nx, -ny];
      const x = pts[i][0] + nx * 1.2;
      const y = pts[i][1] + ny * 1.2;
      if (onPiste(x, y) && onPiste(x + nx * probe, y + ny * probe)) continue;
      walked = 0;
      // Côté droit en descendant : la pente descend vers (gx, gy) ; la droite du skieur est (gy, −gx).
      const e = w.cell;
      const gx = heightAt(w, x - e, y) - heightAt(w, x + e, y);
      const gy = heightAt(w, x, y - e) - heightAt(w, x, y + e);
      out.push({ x, y, piste: b.piste, right: nx * gy - ny * gx > 0 });
    }
  }
  return out;
}

export function buildPoles(w: World, step: number, maxPoles = 6000): THREE.Group {
  const group = new THREE.Group();
  const poles = polePositions(w, maxPoles);
  group.userData = { count: poles.length, max: maxPoles };
  if (!poles.length) return group;
  const H = 1.8;
  // Le piquet (à la couleur de la piste) et, à droite, son haut orange fluo.
  const body = new THREE.CylinderGeometry(0.035, 0.04, H, 6).translate(0, H / 2, 0);
  const cap = new THREE.CylinderGeometry(0.045, 0.045, 0.35, 6).translate(0, H - 0.2, 0);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0 });
  const mesh = new THREE.InstancedMesh(body, mat, poles.length);
  const rights = poles.filter((p) => p.right);
  const capMat = new THREE.MeshStandardMaterial({ color: '#ff6a00', emissive: '#ff3d00', emissiveIntensity: 0.35, roughness: 0.5 });
  // De loin, un jalon de 4 cm deviendrait plus fin qu'un pixel et disparaîtrait : on l'épaissit
  // (et on l'allonge un peu) avec la distance, pour que le balisage reste lisible.
  for (const m of [mat, capMat])
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec3 foot = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float d = distance(foot, cameraPosition);
          float k = clamp(d / 18.0, 1.0, 10.0);
          transformed.xz *= k;
          transformed.y *= mix(1.0, 1.6, clamp((d - 30.0) / 400.0, 0.0, 1.0));
        }`,
      );
    };
  const caps = new THREE.InstancedMesh(cap, capMat, Math.max(1, rights.length));
  caps.count = rights.length;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const color = new THREE.Color();
  let k = 0;
  poles.forEach((p, n) => {
    // Légèrement penché, comme planté à la main.
    q.setFromEuler(new THREE.Euler(((n * 37) % 7) * 0.008 - 0.024, 0, ((n * 53) % 7) * 0.008 - 0.024));
    m.compose(new THREE.Vector3(p.x, meshHeight(w, p.x, p.y, step) - 0.15, -p.y), q, new THREE.Vector3(1, 1, 1));
    mesh.setMatrixAt(n, m);
    mesh.setColorAt(n, color.set(pisteColor(w.pistes[p.piste - 1]?.kind ?? '')));
    if (p.right) caps.setMatrixAt(k++, m);
  });
  mesh.computeBoundingSphere();
  caps.computeBoundingSphere();
  mesh.castShadow = true;
  group.add(mesh, caps);
  return group;
}

/** Un morceau de relief : `n` cases de côté depuis (c0, r0), un point sur `step`, et sa jupe. */
function terrainPiece(w: World, c0: number, r0: number, n: number, step: number): THREE.BufferGeometry {
  const { cols, rows, h, cell } = w;
  const at = (c: number, r: number) => h[Math.min(rows - 1, Math.max(0, r)) * cols + Math.min(cols - 1, Math.max(0, c))];
  const ticks = (from: number, size: number) => {
    const out: number[] = [];
    const end = Math.min(size - 1, from + n);
    for (let c = from; c < end; c += step) out.push(c);
    out.push(end);
    return out;
  };
  const cs = ticks(c0, cols);
  const rs = ticks(r0, rows);
  const nc = cs.length;
  const nr = rs.length;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const vert = (c: number, r: number, down: number) => {
    const [x, y] = cellCenter(w, c, r);
    pos.push(x, at(c, r) - down, -y);
    // Normale d'après la pente (est-ouest, nord-sud).
    const dx = (at(c + 1, r) - at(c - 1, r)) / (2 * cell);
    const dy = (at(c, r - 1) - at(c, r + 1)) / (2 * cell);
    const len = Math.hypot(dx, 1, dy);
    nor.push(-dx / len, 1 / len, dy / len);
    uv.push((c + 0.5) / cols, (r + 0.5) / rows);
  };
  for (const r of rs) for (const c of cs) vert(c, r, 0);
  const idx: number[] = [];
  for (let j = 0; j < nr - 1; j++)
    for (let i = 0; i < nc - 1; i++) {
      const a = j * nc + i;
      idx.push(a, a + nc, a + 1, a + 1, a + nc, a + nc + 1);
    }
  // La jupe, tout autour, dans le sens des aiguilles : ses faces regardent dehors.
  const rim: [number, number][] = [];
  for (let i = 0; i < nc - 1; i++) rim.push([i, 0]);
  for (let j = 0; j < nr - 1; j++) rim.push([nc - 1, j]);
  for (let i = nc - 1; i > 0; i--) rim.push([i, nr - 1]);
  for (let j = nr - 1; j > 0; j--) rim.push([0, j]);
  const first = nc * nr;
  for (const [i, j] of rim) vert(cs[i], rs[j], SKIRT);
  rim.forEach(([i, j], k) => {
    const m = (k + 1) % rim.length;
    const a = j * nc + i;
    const b = rim[m][1] * nc + rim[m][0];
    idx.push(a, b, first + k, b, first + m, first + k);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/**
 * Le relief, découpé en morceaux : un point sur `step` cases près du skieur (jusqu'à `reach`
 * largeurs de morceau), deux puis quatre fois moins de points au loin.
 */
export function buildTerrain(w: World, mat: THREE.Material, step: number, reach: number): THREE.Group {
  const group = new THREE.Group();
  const wide = CHUNK * w.cell;
  for (let r0 = 0; r0 < w.rows - 1; r0 += CHUNK)
    for (let c0 = 0; c0 < w.cols - 1; c0 += CHUNK) {
      const lod = new THREE.LOD();
      [1, 2, 4].forEach((k, i) => {
        const g = terrainPiece(w, c0, r0, CHUNK, step * k);
        if (!i) lod.position.copy(g.boundingSphere!.center);
        const mesh = new THREE.Mesh(g, mat);
        mesh.position.copy(lod.position).negate();
        mesh.receiveShadow = true;
        lod.addLevel(mesh, [0, reach, reach * 3][i] * wide);
      });
      group.add(lod);
    }
  return group;
}

/** Normale du relief en un point (repère three.js). */
export function normalAt(w: World, x: number, y: number, out = new THREE.Vector3()): THREE.Vector3 {
  const d = w.cell;
  const dx = (heightAt(w, x + d, y) - heightAt(w, x - d, y)) / (2 * d);
  const dy = (heightAt(w, x, y + d) - heightAt(w, x, y - d)) / (2 * d);
  return out.set(-dx, 1, dy).normalize();
}
