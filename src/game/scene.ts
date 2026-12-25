/**
 * Le décor 3D du jeu (three.js) : le relief enneigé avec les pistes colorées, les sapins à leur
 * vraie hauteur (LiDAR IGN), les remontées, et le skieur.
 *
 * Repère three.js : X vers l'est, Y vers le haut (altitude), Z vers le sud (−nord).
 */
import * as THREE from 'three';
import type { SkateLeg } from './skate';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FUN_ZONES, PISTE_DIFFICULTIES } from '../osm/categories';
import { SUN_DIR } from './sky';
import { softDisc } from './skierModel';
import { painted } from './liftModels';
import { borderPieces, cellCenter, cellIndex, densify, EDGE_MAX, FOREST, heightAt, pisteEdges, toCell, YARD_KIND, type World } from './world';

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

/** Image du sol naturel : neige, sous-bois, rochers. Les pistes damées viennent par-dessus (edgeTexture). */
export function groundTexture(w: World): THREE.DataTexture {
  const { cols, rows, surf, h, cell } = w;
  const data = new Uint8Array(cols * rows * 4);
  // Petites variations de la neige, toujours les mêmes (graine fixe).
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      let col: [number, number, number];
      if (surf[i] === FOREST) col = FOREST_RGB;
      else {
        // Pente très raide (plus de 42°) : le rocher apparaît.
        const c1 = Math.min(cols - 1, c + 1);
        const r1 = Math.min(rows - 1, r + 1);
        const steep = Math.hypot(h[r * cols + c1] - h[i], h[r1 * cols + c] - h[i]) / cell / w.relief;
        col = steep > 1.1 ? ROCK_RGB : steep > 0.85 ? mix(POWDER_RGB, ROCK_RGB, (steep - 0.85) / 0.25) : POWDER_RGB;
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

let snowDetail: THREE.DataTexture | undefined;

/** Un grain de neige qui se répète : bruit doux à plusieurs échelles (valeurs autour de 0,5). */
export function snowDetailTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  let seed = 3;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Bruit de valeurs, périodique pour se raccorder sans couture.
  const octave = (cells: number) => {
    const grid = Array.from({ length: cells * cells }, rand);
    const at = (i: number, j: number) => grid[((j + cells) % cells) * cells + ((i + cells) % cells)];
    return (x: number, y: number) => {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const i = Math.floor(fx);
      const j = Math.floor(fy);
      const tx = fx - i;
      const ty = fy - j;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const a = at(i, j) + (at(i + 1, j) - at(i, j)) * sx;
      const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx;
      return a + (b - a) * sy;
    };
  };
  const o = [octave(4), octave(16), octave(64)];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const v = o[0](x, y) * 0.5 + o[1](x, y) * 0.3 + o[2](x, y) * 0.2;
      // Quelques paillettes qui brillent.
      const sparkle = rand() > 0.996 ? 0.25 : 0;
      const k = (y * size + x) * 4;
      data[k] = Math.round(Math.min(1, v + sparkle) * 255);
      data[k + 1] = data[k];
      data[k + 2] = data[k];
      data[k + 3] = 255;
    }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * La matière du relief : l'image du sol naturel, et par-dessus la neige damée des pistes, au bord
 * net : rainures fines du dameur et passages qui suivent la piste, bourrelet au bord. De près, le
 * grain de la neige et ses paillettes.
 */
export function snowMaterial(map: THREE.Texture, edges: THREE.Texture): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map });
  mat.addEventListener('dispose', () => edges.dispose());
  const detail = (snowDetail ??= snowDetailTexture());
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.detailMap = { value: detail };
    shader.uniforms.edgeMap = { value: edges };
    shader.uniforms.sunDir = { value: SUN_DIR };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowPos;\nvarying vec3 vSnowNormal;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSnowNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D detailMap;\nuniform highp sampler2D edgeMap;\nuniform vec3 sunDir;\nvarying vec3 vSnowPos;\nvarying vec3 vSnowNormal;',
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float dist = length(vSnowPos - cameraPosition);
          float g = texture2D(detailMap, vSnowPos.xz / 9.0).r * 0.6 + texture2D(detailMap, vSnowPos.xz / 41.0).r * 0.4;
          float bumps = texture2D(detailMap, vSnowPos.xz / 5.0).r;
          // Distance au bord de la piste (m) : positive sur la neige damée. Le bord est un peu
          // irrégulier, comme laissé par la lame.
          float d = texture2D(edgeMap, vMapUv).r;
          float rim = d + (bumps - 0.5) * 0.5;
          float soft = max(0.12, fwidth(d) * 0.75);
          float groomed = smoothstep(-soft, soft, rim);
          // Hors piste : neige bosselée, bleutée dans les creux, qui se lisse au loin.
          float near = 1.0 - smoothstep(80.0, 600.0, dist);
          vec3 powder = diffuseColor.rgb * mix(vec3(1.0), vec3(0.88, 0.925, 0.99) * (0.84 + bumps * 0.24), max(near, 0.6));
          // Le rocher perce la neige par plaques nettes, avec ses fissures.
          float bare = 1.0 - smoothstep(0.28, 0.72, diffuseColor.r);
          float crack = texture2D(detailMap, vec2(vSnowPos.x + vSnowPos.z, vSnowPos.y * 2.2) / 14.0).r;
          float rock = smoothstep(0.42, 0.56, bare * 0.95 + (g - 0.5) * 1.1 + (crack - 0.5) * 0.7);
          vec3 stone = vec3(0.4, 0.375, 0.35) * (0.6 + crack * 0.75);
          powder = mix(mix(powder, vec3(0.8, 0.85, 0.93) * (0.9 + bumps * 0.14), smoothstep(0.1, 0.6, bare)), stone, rock * smoothstep(0.1, 0.3, bare));
          // Damée : des passages de 5 m le long de la piste, un sur deux un peu plus clair (la
          // fraise couche la neige dans un sens puis dans l'autre), un cordon entre deux, et les
          // rainures tous les 14 cm tant que l'œil peut les séparer. Au milieu des très grandes
          // pistes (loin de tout bord), les passages suivent la pente.
          vec2 fall = vSnowNormal.xz / max(length(vSnowNormal.xz), 1e-4);
          float far = step(${(EDGE_MAX - 6).toFixed(1)}, d);
          float across = mix(d, dot(vSnowPos.xz, vec2(-fall.y, fall.x)), far);
          float grain = fwidth(across) / 0.14;
          float ridges = sin(across * 6.2832 / 0.14) * (1.0 - smoothstep(0.18, 0.55, grain));
          float lane = across / 5.0;
          float blur = fwidth(lane);
          float seen = (1.0 - smoothstep(0.15, 0.5, blur)) * (1.0 - smoothstep(45.0, 140.0, dist));
          float side = smoothstep(-0.04 - blur, 0.04 + blur, sin(lane * 3.14159));
          float cordon = 1.0 - smoothstep(0.02, 0.05 + blur, abs(fract(lane + 0.5) - 0.5));
          float wear = 0.975 + g * 0.05;
          vec3 flat_ = vec3(0.985, 0.99, 1.0) * wear;
          flat_ *= 1.0 + ridges * 0.055 + (side - 0.5) * 0.05 * seen - cordon * 0.07 * seen;
          diffuseColor.rgb = mix(powder, flat_, groomed);
          // Le bourrelet au bord : une crête claire dehors, une ombre fine dedans.
          float edge = 1.0 - smoothstep(0.0, 1.1 + soft, abs(rim + 0.35));
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.74, 0.81, 0.93), edge * 0.75);
          // Versants au soleil un peu dorés, versants à l'ombre plus bleus : le relief se lit de loin.
          float lit = clamp(dot(normalize(vSnowNormal), sunDir) * 1.3 - 0.1, 0.0, 1.0);
          diffuseColor.rgb *= mix(vec3(0.84, 0.92, 1.07), vec3(1.02, 1.0, 0.975), lit);
          // Paillettes de glace, tout près.
          float glint = texture2D(detailMap, vSnowPos.xz * 1.7 + cameraPosition.xz * 0.013).r;
          diffuseColor.rgb += smoothstep(0.86, 0.96, glint) * 0.4 * (1.0 - smoothstep(4.0, 26.0, dist)) * lit;
        }`,
      );
  };
  return mat;
}

/**
 * Un sapin de 1 m de haut (mis ensuite à sa vraie hauteur) : un tronc et des étages de branches
 * en étoile qui retombent, vert sombre au cœur, chargées de neige au bout. `far` : la même
 * silhouette avec bien moins de facettes, pour les forêts au loin.
 */
function firGeometry(far = false): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const dark = new THREE.Color('#1d3f30');
  const mid = new THREE.Color('#3a6b50');
  const snow = new THREE.Color('#eef3fa');
  const noise = (n: number) => Math.abs(Math.sin(n * 12.9898) * 43758.5453) % 1;
  // `at` : place du point le long de la branche (0 : contre le tronc).
  const put = (x: number, y: number, z: number, up: number, c: THREE.Color, at = 1) => {
    pos.push(x * at, y, z * at);
    const d = Math.hypot(x, z) || 1;
    const l = Math.hypot(1, up);
    nor.push(x / d / l, up / l, z / d / l);
    col.push(c.r, c.g, c.b);
  };
  const tiers = far ? 4 : 10;
  const segs = far ? 8 : 18;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const r = 0.25 * (1 - f) ** 0.85 + 0.035;
    const h = (far ? 0.42 : 0.24) * (1 - f * 0.45);
    const top = Math.min(1, 0.12 + f * (1 - 0.12 - h) + h);
    const turn = t * 1.9;
    // Une pointe de branche sur deux : longue et basse, puis un creux entre deux branches.
    const ring = Array.from({ length: segs }, (_, k) => {
      const tip = k % 2 === 0;
      const n = noise(t * 31 + k + 1);
      const rr = r * (tip ? 0.88 + n * 0.24 : 0.6 + n * 0.12);
      const a = turn + (k / segs) * Math.PI * 2;
      // Les étages du haut sont plus enneigés ; quelques branches restent vertes.
      const white = tip ? (n > 0.35 ? 0.45 + n * 0.45 : 0.08) : 0.04 + n * 0.12;
      return { x: Math.cos(a) * rr, y: top - h * (tip ? 1 : 0.82), z: Math.sin(a) * rr, c: mid.clone().lerp(snow, white) };
    });
    const heart = t === tiers - 1 ? snow : dark.clone().lerp(snow, 0.12 + 0.2 * f);
    ring.forEach((a, k) => {
      const b = ring[(k + 1) % segs];
      put((a.x + b.x) / 2, top, (a.z + b.z) / 2, 0.7, heart, 0);
      put(b.x, b.y, b.z, 0.7, b.c);
      put(a.x, a.y, a.z, 0.7, a.c);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (far) return g;
  const trunk = painted(new THREE.CylinderGeometry(0.014, 0.022, 0.3, 6).translate(0, 0.15, 0), '#4a3627');
  trunk.deleteAttribute('uv');
  return mergeGeometries([g, trunk])!;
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

/**
 * Les sapins : un tous les 7 m environ là où l'IGN mesure des arbres (ou dans les forêts du plan),
 * à leur vraie hauteur. Regroupés par secteurs pour ne dessiner que ceux à l'écran.
 */
export function buildTrees(w: World, max: number, shadows = true): THREE.Group {
  const free = clearings(w);
  const group = new THREE.Group();
  const { cols, rows, cell, surf, canopy } = w;
  let stride = Math.max(1, Math.round(7 / cell));
  const count = () => {
    let n = 0;
    for (let r = 0; r < rows; r += stride) for (let c = 0; c < cols; c += stride) if (surf[r * cols + c] === FOREST) n++;
    return n;
  };
  while (count() > max) stride++;
  const geom = firGeometry();
  const simple = firGeometry(true);
  // Des deux côtés : on voit le dessous des branches quand on skie sous les arbres.
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  let seed = 11;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const REGION = 80;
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
          if (surf[i] !== FOREST || rand() > 0.85 || free[i]) continue;
          const [x, y] = cellCenter(w, c + (rand() - 0.5) * stride, r + (rand() - 0.5) * stride);
          const tall = canopy ? Math.max(4, Math.min(35, canopy[i])) : 10 + rand() * 8;
          spots.push([x, y, tall]);
        }
      if (!spots.length) continue;
      const near = new THREE.InstancedMesh(geom, mat, spots.length);
      near.castShadow = shadows;
      spots.forEach(([x, y, tall], n) => {
        q.setFromAxisAngle(up, rand() * Math.PI * 2);
        const s = tall * (0.9 + rand() * 0.2);
        m.compose(new THREE.Vector3(x, heightAt(w, x, y) - 0.3, -y), q, new THREE.Vector3(s, s, s));
        near.setMatrixAt(n, m);
        near.setColorAt(n, tint.setScalar(0.85 + rand() * 0.3));
      });
      near.computeBoundingSphere();
      // De loin, les mêmes arbres avec dix fois moins de facettes.
      const far = new THREE.InstancedMesh(simple, mat, spots.length);
      far.instanceMatrix = near.instanceMatrix;
      far.instanceColor = near.instanceColor;
      far.boundingSphere = near.boundingSphere;
      const lod = new THREE.LOD();
      lod.position.copy(near.boundingSphere!.center);
      for (const x of [near, far]) x.position.copy(lod.position).negate();
      lod.addLevel(near, 0);
      lod.addLevel(far, 380);
      group.add(lod);
    }
  return group;
}

/** Inclinaison des perches (radians). */
const LANCE_TILT = 0.32;

/** Pièce de révolution le long de l'axe Y (profil [rayon, hauteur]). */
function lathe(profile: [number, number][], segs = 16): THREE.BufferGeometry {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segs);
}

/**
 * Perche à neige (dessinée pour 9 m) : socle béton, matelas de protection rouge avec bande
 * blanche, coffret électrique, tube galvanisé incliné avec ses colliers, tête à buses.
 * Tournée vers −Z (le nord à heading 0).
 */
function lanceGeometry(): THREE.BufferGeometry {
  const H = 9;
  const tilt = (g: THREE.BufferGeometry) => g.rotateX(-LANCE_TILT);
  const parts: THREE.BufferGeometry[] = [
    painted(new THREE.CylinderGeometry(0.45, 0.5, 0.35, 12).translate(0, 0.1, 0), '#a7a29a'),
    // Matelas de protection, cylindre rouge avec une bande blanche.
    painted(new THREE.CylinderGeometry(0.42, 0.42, 1.5, 16).translate(0, 1.0, 0), '#c62828'),
    painted(new THREE.CylinderGeometry(0.425, 0.425, 0.16, 16).translate(0, 1.45, 0), '#f4f4f4'),
    painted(new THREE.CylinderGeometry(0.425, 0.425, 0.08, 16).translate(0, 0.55, 0), '#8e1b1b'),
    // Coffret (bornes eau / air / électricité) au pied.
    painted(new THREE.BoxGeometry(0.5, 0.7, 0.32).translate(0.62, 0.35, 0.2), '#d8dbe0'),
    painted(new THREE.BoxGeometry(0.52, 0.06, 0.34).translate(0.62, 0.72, 0.2), '#9aa1a9'),
    painted(new THREE.CylinderGeometry(0.035, 0.035, 0.6, 6).rotateZ(Math.PI / 2).translate(0.3, 0.25, 0.2), '#2f3439'),
    // Le tube, galvanisé, et ses colliers.
    painted(tilt(new THREE.CylinderGeometry(0.055, 0.075, H, 8).translate(0, H / 2, 0)), '#b5bcc4'),
    ...[0.35, 0.6, 0.82].map((t) => painted(tilt(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 8).translate(0, H * t, 0)), '#7d858e')),
    // Tête : un bloc de buses et son petit chapeau.
    painted(tilt(new THREE.CylinderGeometry(0.11, 0.09, 0.55, 10).translate(0, H + 0.2, 0)), '#3c4248'),
    painted(tilt(new THREE.CylinderGeometry(0.14, 0.11, 0.08, 10).translate(0, H + 0.5, 0)), '#2b3035'),
    // Tuyaux souples qui montent le long du tube.
    painted(tilt(new THREE.CylinderGeometry(0.018, 0.018, H * 0.8, 5).translate(0.08, H * 0.42, 0.03)), '#1f2328'),
  ];
  return mergeGeometries(parts)!;
}

/**
 * Enneigeur ventilateur sur mât, dans le style d'un TR8 (dessiné pour un axe à 4 m) : mât
 * galvanisé et son pied, tourelle pivotante, fourche, fût cylindrique blanc avec la couronne
 * de buses à l'avant, grille du ventilateur à l'arrière, armoire électrique sur le mât.
 */
function fanGeometry(): THREE.BufferGeometry {
  const AX = 4;
  const PITCH = 0.32;
  // Le fût : axe horizontal vers −Z, relevé de PITCH, centré sur la tourelle.
  const barrel = (g: THREE.BufferGeometry) => g.rotateX(-Math.PI / 2).rotateX(PITCH).translate(0, AX + 0.15, 0);
  const R = 0.5;
  const parts: THREE.BufferGeometry[] = [
    // Pied et mât.
    painted(new THREE.CylinderGeometry(0.55, 0.65, 0.3, 12).translate(0, 0.1, 0), '#a7a29a'),
    painted(new THREE.CylinderGeometry(0.32, 0.32, 0.06, 12).translate(0, 0.28, 0), '#8f969e'),
    painted(new THREE.CylinderGeometry(0.11, 0.13, AX - 0.35, 10).translate(0, (AX - 0.35) / 2 + 0.25, 0), '#b5bcc4'),
    // Armoire électrique accrochée au mât.
    painted(new THREE.BoxGeometry(0.45, 0.65, 0.25).translate(0, 1.4, 0.24), '#d9dce1'),
    painted(new THREE.BoxGeometry(0.47, 0.05, 0.27).translate(0, 1.75, 0.24), '#8f969e'),
    // Tourelle et fourche.
    painted(new THREE.CylinderGeometry(0.2, 0.24, 0.3, 12).translate(0, AX - 0.25, 0), '#3c4248'),
    ...[-1, 1].map((s) => painted(new THREE.BoxGeometry(0.07, 0.55, 0.22).translate(s * (R + 0.06), AX - 0.02, 0), '#3c4248')),
    // Fût : corps blanc, légèrement bombé.
    painted(barrel(lathe([[R * 0.98, -0.75], [R, -0.6], [R, 0.45], [R * 0.97, 0.62]], 20)), '#eceff2'),
    // Bandeau gris foncé au milieu et liseré rouge.
    painted(barrel(new THREE.CylinderGeometry(R + 0.012, R + 0.012, 0.16, 20, 1, true)), '#4a5057'),
    painted(barrel(new THREE.CylinderGeometry(R + 0.014, R + 0.014, 0.05, 20, 1, true).translate(0, 0.12, 0)), '#c62828'),
    // Couronne de buses à l'avant (sortie), et le cône intérieur sombre.
    painted(barrel(new THREE.TorusGeometry(R * 0.92, 0.055, 6, 20).rotateX(Math.PI / 2).translate(0, -0.76, 0)), '#2b3035'),
    painted(barrel(new THREE.CylinderGeometry(R * 0.86, R * 0.86, 0.02, 20).translate(0, -0.72, 0)), '#1b1e22'),
    painted(barrel(new THREE.ConeGeometry(0.16, 0.3, 10).rotateX(Math.PI).translate(0, -0.6, 0)), '#5b6168'),
    // Grille du ventilateur à l'arrière (entrée d'air).
    painted(barrel(new THREE.CylinderGeometry(R * 0.95, R * 0.95, 0.03, 20).translate(0, 0.63, 0)), '#30353b'),
    ...[0, 1, 2, 3].map((k) =>
      painted(barrel(new THREE.BoxGeometry(R * 1.85, 0.035, 0.03).rotateY((k * Math.PI) / 4).translate(0, 0.66, 0)), '#8f969e'),
    ),
  ];
  return mergeGeometries(parts)!;
}

/**
 * Les canons à neige, en décor : perches inclinées et enneigeurs ventilateurs sur mât.
 * Chacun est mis à sa hauteur (perche : longueur du tube ; ventilateur : hauteur de l'axe).
 */
export function buildCannons(w: World): THREE.Group {
  const group = new THREE.Group();
  if (!w.cannons.length) return group;
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 });
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const [kind, geo, base] of [
    ['snow_lance', lanceGeometry(), 9],
    ['snow_cannon', fanGeometry(), 4],
  ] as const) {
    const list = w.cannons.filter((c) => (kind === 'snow_lance') === (c.kind === 'snow_lance'));
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((c, k) => {
      // Orientés vers l'aval (là où l'on souffle la neige), un peu variés.
      const e = w.cell;
      const fall = Math.atan2(heightAt(w, c.x - e, c.y) - heightAt(w, c.x + e, c.y), heightAt(w, c.x, c.y - e) - heightAt(w, c.x, c.y + e));
      const heading = fall + (((k * 61) % 9) - 4) * 0.12;
      // Perche : seule la longueur du tube change ; ventilateur : toujours sur son mât de 4 m.
      const s = kind === 'snow_lance' ? Math.max(0.5, Math.min(1.6, c.height / base)) : 1;
      q.setFromAxisAngle(up, -heading);
      m.compose(new THREE.Vector3(c.x, heightAt(w, c.x, c.y) - 0.1, -c.y), q, new THREE.Vector3(1, s, 1));
      mesh.setMatrixAt(k, m);
    });
    mesh.computeBoundingSphere();
    mesh.castShadow = true;
    group.add(mesh);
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

/** La neige soulevée par les skis (virages appuyés, freinages, réceptions). */
export class SnowSpray {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private next = 0;

  constructor(
    private max = 900,
    size = 0.2,
    private lifetime = 0.5,
  ) {
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.points = new THREE.Points(
      g,
      new THREE.PointsMaterial({ color: '#ffffff', size, map: softDisc(), transparent: true, opacity: 0.8, depthWrite: false }),
    );
    this.points.frustumCulled = false;
    this.pos.fill(-1e5);
  }

  /** Lance `n` grains depuis (x, y, z), poussés dans la direction (vx, vy) (repère du jeu). */
  emit(n: number, x: number, y: number, z: number, vx: number, vy: number, rise = 1.2): void {
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % this.max;
      this.pos.set([x + (Math.random() - 0.5) * 0.6, z + 0.1, -(y + (Math.random() - 0.5) * 0.6)], i * 3);
      this.vel.set([vx * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 2, rise + Math.random() * 2.4, -(vy * (0.4 + Math.random() * 0.6) + (Math.random() - 0.5) * 2)], i * 3);
      this.life[i] = this.lifetime * (1 + Math.random());
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.pos[i * 3 + 1] = -1e5;
        continue;
      }
      this.vel[i * 3 + 1] -= 9.81 * dt;
      for (let a = 0; a < 3; a++) {
        this.vel[i * 3 + a] *= 1 - 1.5 * dt;
        this.pos[i * 3 + a] += this.vel[i * 3 + a] * dt;
      }
    }
    this.points.geometry.getAttribute('position').needsUpdate = true;
  }
}

/**
 * Les traces laissées dans la neige : deux sillons fins (un par ski), ou une large trace de
 * snowboard, qui s'effacent au bout de quelques centaines de mètres.
 */
export class SkiTracks {
  readonly mesh: THREE.Mesh;
  private pts: { corners: number[]; gap: boolean[] }[] = [];
  private pos: Float32Array;
  private geo = new THREE.BufferGeometry();
  private lastX = NaN;
  private lastY = NaN;
  private broken = [true, true];

  constructor(private max = 500) {
    // Deux skis × deux bords × points.
    this.pos = new Float32Array(max * 4 * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.mesh = new THREE.Mesh(
      this.geo,
      new THREE.MeshBasicMaterial({ color: '#9fb2c9', transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
    );
    this.mesh.frustumCulled = false;
  }

  /** Oublie toutes les traces (nouveau départ). */
  clear(): void {
    this.pts = [];
    this.broken = [true, true];
    this.lastX = this.lastY = NaN;
    this.geo.setIndex([]);
  }

  /** Interrompt la trace (saut, arrêt, remontée). */
  lift(): void {
    this.broken = [true, true];
  }

  /**
   * Ajoute un point de trace sous le skieur (direction des skis `heading`). En pas de patineur,
   * `legs` donne la place de chaque ski : les traces s'ouvrent en V, l'une après l'autre.
   */
  add(w: World, step: number, x: number, y: number, heading: number, board: boolean, deep = false, legs?: [SkateLeg, SkateLeg]): void {
    if (Math.hypot(x - this.lastX, y - this.lastY) < (legs ? 0.3 : 0.6)) return;
    this.lastX = x;
    this.lastY = y;
    const [hx, hy] = [Math.cos(heading), -Math.sin(heading)];
    const wide = deep ? 0.045 : 0;
    // Reconstruit la bande : chaque ski a ses deux bords, chacun posé sur la neige.
    const lanes = board ? [[-0.14, 0.14]] : [[-0.16, -0.08], [0.08, 0.16]];
    const corners = lanes.flatMap(([a, b], i) =>
      [a - wide, b + wide].flatMap((o) => {
        const l = legs?.[i];
        const side = l ? (i ? l.x : -l.x) + (o - (a + b) / 2) : o;
        const [px, py] = [x + hx * side + hy * (l?.z ?? 0), y + hy * side - hx * (l?.z ?? 0)];
        return [px, meshHeight(w, px, py, step) + 0.02, -py];
      }),
    );
    this.pts.push({ corners, gap: [0, 1].map((i) => this.broken[i] || !!legs && !legs[i].down) });
    this.broken = [0, 1].map((i) => !!legs && !legs[i].down);
    if (this.pts.length > this.max) this.pts.shift();
    const idx: number[] = [];
    this.pts.forEach((p, i) => {
      this.pos.set(p.corners, i * 12);
      lanes.forEach((_, l) => {
        const k = (i * 2 + l) * 2;
        if (i > 0 && !p.gap[l]) {
          const q = ((i - 1) * 2 + l) * 2;
          idx.push(q, q + 1, k, k, q + 1, k + 1);
        }
      });
    });
    this.geo.setIndex(idx);
    this.geo.getAttribute('position').needsUpdate = true;
  }
}
