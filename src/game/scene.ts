/**
 * Le décor 3D du jeu (three.js) : le relief enneigé avec les pistes colorées, les sapins à leur
 * vraie hauteur (LiDAR IGN), les remontées, et le skieur.
 *
 * Repère three.js : X vers l'est, Y vers le haut (altitude), Z vers le sud (−nord).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FUN_ZONES, PISTE_DIFFICULTIES } from '../osm/categories';
import { SUN_DIR } from './sky';
import { softDisc } from './skierModel';
import { painted } from './liftModels';
import { borderPieces, cellCenter, cellIndex, FOREST, heightAt, kickerHeight, kickerProfile, PISTE, toCell, type Kicker, type World } from './world';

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

const mix = (a: [number, number, number], b: [number, number, number], t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const GROOMED_RGB: [number, number, number] = [253, 254, 255];
/** Neige non damée, un peu plus grise et bleutée : le bord de la piste se voit. */
const POWDER_RGB: [number, number, number] = [242, 246, 252];
const FOREST_RGB: [number, number, number] = [214, 224, 220];
const ROCK_RGB: [number, number, number] = [128, 124, 120];

/** Image du sol : neige, pistes damées bordées d'un liseré à leur couleur, sous-bois, rochers. */
export function groundTexture(w: World): THREE.DataTexture {
  const { cols, rows, surf, piste, h, cell } = w;
  const data = new Uint8Array(cols * rows * 4);
  // Les pistes sont en neige damée, blanche : elles sont balisées par des jalons (buildPoles).
  // Petites variations de la neige, toujours les mêmes (graine fixe).
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      let col: [number, number, number];
      if (surf[i] === PISTE && piste[i]) {
        col = GROOMED_RGB;
      } else if (surf[i] === FOREST) col = FOREST_RGB;
      else {
        // Pente très raide (plus de 42°) : le rocher apparaît.
        const c1 = Math.min(cols - 1, c + 1);
        const r1 = Math.min(rows - 1, r + 1);
        const steep = Math.hypot(h[r * cols + c1] - h[i], h[r1 * cols + c] - h[i]) / cell;
        col = steep > 1.1 ? ROCK_RGB : steep > 0.85 ? mix(POWDER_RGB, ROCK_RGB, (steep - 0.85) / 0.25) : POWDER_RGB;
      }
      const groomed = surf[i] === PISTE && piste[i] !== 0;
      const n = rand() * (groomed ? 2 : 12);
      data[i * 4] = Math.max(0, Math.min(255, col[0] + n));
      data[i * 4 + 1] = Math.max(0, Math.min(255, col[1] + n));
      data[i * 4 + 2] = Math.max(0, Math.min(255, col[2] + n));
      // Canal alpha : 255 sur la piste damée, 0 ailleurs (le relief s'en sert pour le grain).
      data[i * 4 + 3] = groomed ? 255 : 0;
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

/** Hauteur de la neige telle qu'elle est dessinée, tremplins compris. */
export function drawnHeight(w: World, x: number, y: number, step: number): number {
  let z = meshHeight(w, x, y, step);
  for (const k of w.kickers) z += kickerHeight(k, x, y);
  return z;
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

/** Le relief, découpé en morceaux. `step` : une case sur `step` (2 = un point tous les 8 m). */
export function buildTerrain(w: World, map: THREE.Texture, step: number): THREE.Group {
  const group = new THREE.Group();
  const mat = snowMaterial(map);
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
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      group.add(mesh);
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
 * La matière du relief : l'image du sol (pistes, sous-bois, rochers) avec, de près, le grain de
 * la neige (bosses douces, paillettes) qui s'efface au loin.
 */
export function snowMaterial(map: THREE.Texture): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map });
  const detail = (snowDetail ??= snowDetailTexture());
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.detailMap = { value: detail };
    shader.uniforms.sunDir = { value: SUN_DIR };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowPos;\nvarying vec3 vSnowNormal;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSnowNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D detailMap;\nuniform vec3 sunDir;\nvarying vec3 vSnowPos;\nvarying vec3 vSnowNormal;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          // alpha 1 : piste damée ; alpha 0 : neige non damée. Entre les deux : le bord.
          float a = diffuseColor.a;
          float groomed = smoothstep(0.3, 0.7, a);
          diffuseColor.a = 1.0;
          float dist = length(vSnowPos - cameraPosition);
          float near = 1.0 - smoothstep(80.0, 600.0, dist);
          float g = texture2D(detailMap, vSnowPos.xz / 9.0).r * 0.6 + texture2D(detailMap, vSnowPos.xz / 41.0).r * 0.4;
          float bumps = texture2D(detailMap, vSnowPos.xz / 5.0).r;
          // Hors piste : neige bosselée, un peu bleutée dans les creux.
          vec3 powder = vec3(0.89, 0.93, 0.99) * (0.86 + bumps * 0.18);
          // Piste damée : les rainures du dameur, dans le sens de la pente, par bandes de
          // la largeur d'une fraise (environ 6 m), avec un léger joint entre deux passages.
          vec2 fall = vSnowNormal.xz;
          float steep = length(fall);
          vec2 dir = steep > 1e-4 ? fall / steep : vec2(0.0, 1.0);
          float across = dot(vSnowPos.xz, vec2(-dir.y, dir.x));
          float ridges = 0.5 + 0.5 * sin(across * 6.2832 / 0.12);
          float pass = smoothstep(0.0, 0.25, abs(fract(across / 6.0) - 0.5) * 2.0);
          float cord = mix(1.0, 0.95 + ridges * 0.05, (1.0 - smoothstep(5.0, 22.0, dist)) * smoothstep(0.02, 0.12, steep));
          cord *= mix(0.965, 1.0, pass * 0.7 + 0.3 * (1.0 - smoothstep(20.0, 160.0, dist)));
          vec3 groomedCol = vec3(1.0, 1.0, 1.0) * (0.97 + g * 0.04) * cord;
          vec3 snow = mix(powder, groomedCol, groomed);
          // Le bourrelet au bord de la piste : une ligne d'ombre douce là où s'arrête le dameur.
          float edge = 1.0 - abs(a * 2.0 - 1.0);
          snow *= mix(vec3(1.0), vec3(0.78, 0.84, 0.94), smoothstep(0.3, 0.85, edge));
          diffuseColor.rgb *= mix(vec3(1.0), snow, max(near, 0.55));
          // Versants au soleil un peu dorés, versants à l'ombre plus bleus : le relief se lit de loin.
          float lit = clamp(dot(normalize(vSnowNormal), sunDir) * 1.3 - 0.1, 0.0, 1.0);
          diffuseColor.rgb *= mix(vec3(0.84, 0.92, 1.07), vec3(1.02, 1.0, 0.975), lit);
          // Paillettes de glace, tout près.
          float glint = texture2D(detailMap, vSnowPos.xz * 1.7 + cameraPosition.xz * 0.013).r;
          diffuseColor.rgb += smoothstep(0.86, 0.96, glint) * 0.5 * (1.0 - smoothstep(4.0, 26.0, dist)) * lit;
        }`,
      );
  };
  return mat;
}

/**
 * Un sapin de 1 m de haut (mis ensuite à sa vraie hauteur) : tronc, et des étages de branches
 * en cônes un peu irréguliers, verts au cœur, chargés de neige au bout. `far` : une version
 * très simple, pour les forêts au loin.
 */
function firGeometry(far = false): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = painted(new THREE.CylinderGeometry(0.025, 0.04, 0.3, 6).translate(0, 0.15, 0), '#4a3627');
  if (!far) parts.push(trunk);
  const tiers = far ? 3 : 6;
  const dark = new THREE.Color('#234a37');
  const mid = new THREE.Color('#33624a');
  const snow = new THREE.Color('#f3f7fc');
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const r = 0.34 * (1 - f * 0.78);
    const h = (far ? 0.5 : 0.34) - f * (far ? 0.18 : 0.1);
    const y = 0.13 + f * (far ? 0.56 : 0.63);
    const cone = new THREE.ConeGeometry(r, h, far ? 6 : 10, far ? 1 : 2, true).toNonIndexed();
    cone.translate(0, y + h / 2, 0);
    const pos = cone.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      // Branches qui retombent un peu au bout, et pointes irrégulières.
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      const rr = Math.hypot(px, pz);
      const wob = 1 + Math.sin(Math.atan2(pz, px) * 4 + t * 1.7) * 0.08;
      pos.setX(i, px * wob);
      pos.setZ(i, pz * wob);
      pos.setY(i, pos.getY(i) - (rr / Math.max(r, 1e-3)) * 0.035);
    }
    // Facette par facette : la neige tient par plaques nettes, le vert se voit entre elles.
    for (let i = 0; i < pos.count; i += 3) {
      const patch = Math.abs(Math.sin(i * 12.9898 + t * 78.233) * 43758.5453) % 1;
      const top = t === tiers - 1 && pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2) > (y + h * 0.55) * 3;
      if (top || patch < (far ? 0.42 : 0.46)) c.copy(snow);
      else c.copy(dark).lerp(mid, (patch - 0.4) / 0.6);
      for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
    }
    cone.setAttribute('color', new THREE.BufferAttribute(col, 3));
    cone.deleteAttribute('uv');
    parts.push(cone);
  }
  trunk.deleteAttribute('uv');
  const geo = mergeGeometries(parts)!;
  geo.computeVertexNormals();
  return geo;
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
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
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
  private pts: { x: number; y: number; hx: number; hy: number; gap: boolean; wide: number }[] = [];
  private pos: Float32Array;
  private geo = new THREE.BufferGeometry();
  private lastX = NaN;
  private lastY = NaN;
  private broken = true;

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
    this.broken = true;
    this.lastX = this.lastY = NaN;
    this.geo.setIndex([]);
  }

  /** Interrompt la trace (saut, arrêt, remontée). */
  lift(): void {
    this.broken = true;
  }

  /** Ajoute un point de trace sous le skieur (direction des skis `heading`). */
  add(w: World, step: number, x: number, y: number, heading: number, board: boolean, deep = false): void {
    if (Math.hypot(x - this.lastX, y - this.lastY) < 0.6) return;
    this.lastX = x;
    this.lastY = y;
    this.pts.push({ x, y, hx: Math.cos(heading), hy: -Math.sin(heading), gap: this.broken, wide: deep ? 0.045 : 0 });
    this.broken = false;
    if (this.pts.length > this.max) this.pts.shift();
    // Reconstruit la bande : chaque ski a ses deux bords.
    const lanes = board ? [[-0.14, 0.14]] : [[-0.16, -0.08], [0.08, 0.16]];
    const idx: number[] = [];
    this.pts.forEach((p, i) => {
      const z = drawnHeight(w, p.x, p.y, step) + 0.012;
      lanes.forEach(([a, b], l) => {
        const k = (i * 2 + l) * 2;
        this.pos.set([p.x + p.hx * (a - p.wide), z, -(p.y + p.hy * (a - p.wide))], k * 3);
        this.pos.set([p.x + p.hx * (b + p.wide), z, -(p.y + p.hy * (b + p.wide))], (k + 1) * 3);
        if (i > 0 && !p.gap) {
          const q = ((i - 1) * 2 + l) * 2;
          idx.push(q, q + 1, k, k, q + 1, k + 1);
        }
      });
    });
    this.geo.setIndex(idx);
    this.geo.getAttribute('position').needsUpdate = true;
  }
}

/** Les tremplins : une rampe de neige damée, ses flancs, un filet bleu au bout et deux fanions. */
export function buildKickers(w: World, step: number): THREE.Group {
  const group = new THREE.Group();
  if (!w.kickers.length) return group;
  const snow = new THREE.MeshLambertMaterial({ color: '#dbe8fa', side: THREE.DoubleSide });
  const line = new THREE.MeshBasicMaterial({ color: '#1f6fd1' });
  const flagMat = new THREE.MeshLambertMaterial({ color: '#ff6a00', side: THREE.DoubleSide });
  const at = (k: Kicker, u: number, v: number): [number, number] => [k.x + Math.sin(k.dir) * u + Math.cos(k.dir) * v, k.y + Math.cos(k.dir) * u - Math.sin(k.dir) * v];
  for (const k of w.kickers) {
    const N = 14;
    const M = 6;
    const pos: number[] = [];
    const idx: number[] = [];
    const vert = (u: number, v: number, top: boolean) => {
      const [x, y] = at(k, u, v);
      const base = meshHeight(w, x, y, step);
      pos.push(x, base + (top ? kickerProfile(k, u) : -0.4), -y);
      return pos.length / 3 - 1;
    };
    const quad = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, a, c, d);
    const half = k.width / 2;
    for (let i = 0; i < N; i++) {
      const u0 = (i / N) * k.length;
      const u1 = ((i + 1) / N) * k.length;
      for (let j = 0; j < M; j++) {
        const v0 = -half + (j / M) * k.width;
        const v1 = -half + ((j + 1) / M) * k.width;
        quad(vert(u0, v0, true), vert(u0, v1, true), vert(u1, v1, true), vert(u1, v0, true));
      }
      for (const v of [-half, half]) quad(vert(u0, v, false), vert(u0, v, true), vert(u1, v, true), vert(u1, v, false));
    }
    quad(vert(k.length, -half, false), vert(k.length, -half, true), vert(k.length, half, true), vert(k.length, half, false));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const ramp = new THREE.Mesh(g, snow);
    ramp.castShadow = ramp.receiveShadow = true;
    group.add(ramp);
    // Filet bleu au bout (pour voir la fin du tremplin), et un fanion de chaque côté.
    for (const u of [k.length - 0.12, k.length - 1.2]) {
      const pts: THREE.Vector3[] = [];
      for (let j = 0; j <= 8; j++) {
        const [x, y] = at(k, u, -half + (j / 8) * k.width);
        pts.push(new THREE.Vector3(x, meshHeight(w, x, y, step) + kickerProfile(k, u) + 0.02, -y));
      }
      group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 10, 0.05, 5), line));
    }
    // Les bords de la rampe et deux guides, tracés en bleu comme dans un snowpark.
    for (const v of [-half, -half / 3, half / 3, half]) {
      const pts: THREE.Vector3[] = [];
      for (let j = 0; j <= 8; j++) {
        const u = (j / 8) * (k.length - 0.1);
        const [x, y] = at(k, u, v);
        pts.push(new THREE.Vector3(x, meshHeight(w, x, y, step) + kickerProfile(k, u) + 0.02, -y));
      }
      group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, Math.abs(v) === half ? 0.06 : 0.03, 5), line));
    }
    for (const v of [-half - 0.4, half + 0.4]) {
      const [x, y] = at(k, k.length, v);
      const z = meshHeight(w, x, y, step);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 3.4, 6), flagMat);
      pole.position.set(x, z + 1.7, -y);
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 0.5), flagMat);
      flag.position.set(x, z + 3.1, -y);
      flag.rotation.y = -k.dir + (v < 0 ? 0.3 : -0.3);
      group.add(pole, flag);
    }
  }
  return group;
}
