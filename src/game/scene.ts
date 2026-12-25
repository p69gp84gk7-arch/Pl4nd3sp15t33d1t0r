/**
 * Le décor 3D du jeu (three.js) : le relief enneigé avec les pistes colorées, les sapins à leur
 * vraie hauteur (LiDAR IGN), les remontées, et le skieur.
 *
 * Repère three.js : X vers l'est, Y vers le haut (altitude), Z vers le sud (−nord).
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FUN_ZONES, PISTE_DIFFICULTIES } from '../osm/categories';
import { cableAt, carriersAt, type CarrierType, type LiftLine } from './lifts';
import { borderPieces, cellCenter, cellIndex, FOREST, heightAt, PISTE, toCell, type World } from './world';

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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSnowPos;\nvarying vec3 vSnowNormal;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSnowNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D detailMap;\nvarying vec3 vSnowPos;\nvarying vec3 vSnowNormal;')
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
          vec3 powder = vec3(0.84, 0.89, 0.97) * (0.8 + bumps * 0.24);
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
          snow *= mix(vec3(1.0), vec3(0.74, 0.8, 0.9), smoothstep(0.3, 0.85, edge));
          diffuseColor.rgb *= mix(vec3(1.0), snow, max(near, 0.55));
        }`,
      );
  };
  return mat;
}

/**
 * Un sapin de 1 m de haut (mis ensuite à sa vraie hauteur) : tronc, et cinq étages de branches
 * en cônes un peu irréguliers, vert sombre dessous, poudrés de neige sur le dessus.
 */
function firGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = painted(new THREE.CylinderGeometry(0.025, 0.04, 0.3, 6).translate(0, 0.15, 0), '#4a3627');
  parts.push(trunk);
  const tiers = 5;
  const dark = new THREE.Color('#1c3a2a');
  const mid = new THREE.Color('#2b5138');
  const snow = new THREE.Color('#e9eff5');
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const r = 0.34 * (1 - f * 0.78);
    const h = 0.36 - f * 0.12;
    const y = 0.14 + f * 0.66;
    const cone = new THREE.ConeGeometry(r, h, 9, 2, true).toNonIndexed();
    cone.translate(0, y + h / 2, 0);
    const pos = cone.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      // Branches qui retombent un peu au bout, et pointes irrégulières.
      const px = pos.getX(i);
      const pz = pos.getZ(i);
      const rr = Math.hypot(px, pz);
      const ang = Math.atan2(pz, px);
      const wob = 1 + Math.sin(ang * 4 + t * 1.7) * 0.08;
      pos.setX(i, px * wob);
      pos.setZ(i, pz * wob);
      pos.setY(i, pos.getY(i) - (rr / Math.max(r, 1e-3)) * 0.035);
      // Le haut de chaque étage est enneigé, le dessous sombre.
      const up = (pos.getY(i) - y) / h;
      c.copy(dark).lerp(mid, Math.min(1, up * 1.4));
      if (up > 0.55 && Math.sin(ang * 3 + t) > -0.4) c.lerp(snow, Math.min(1, (up - 0.55) * 2.4) * 0.85);
      col.set([c.r, c.g, c.b], i * 3);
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

/**
 * Les sapins : un tous les 7 m environ là où l'IGN mesure des arbres (ou dans les forêts du plan),
 * à leur vraie hauteur. Regroupés par secteurs pour ne dessiner que ceux à l'écran.
 */
export function buildTrees(w: World, max: number, shadows = true): THREE.Group {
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
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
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
      mesh.castShadow = shadows;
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

/** Couleur des murs des bâtiments, la même que dans l'Éditeur en hiver. */
export const BUILDING_WALL = '#e2dbd2';

/**
 * Les bâtiments de l'Éditeur, comme dans sa vue 3D : leur contour monté à leur hauteur (8 m si
 * elle n'est pas notée), murs clairs un peu plus sombres en bas, et un toit plat couvert de neige.
 * Ils sont posés sur le relief (le bas des murs descend jusqu'au point le plus bas du terrain).
 */
export function buildBuildings(w: World): THREE.Group {
  const group = new THREE.Group();
  if (!w.buildings.length) return group;
  const parts: THREE.BufferGeometry[] = [];
  const wall = new THREE.Color(BUILDING_WALL);
  const foot = wall.clone().multiplyScalar(0.72);
  const snow = new THREE.Color('#f4f7fb');
  for (const b of w.buildings) {
    let ring = b.ring.slice();
    if (ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
    if (ring.length < 3) continue;
    if (THREE.ShapeUtils.isClockWise(ring.map(([x, y]) => new THREE.Vector2(x, y)))) ring = ring.reverse();
    const grounds = ring.map(([x, y]) => heightAt(w, x, y));
    const low = Math.min(...grounds) - 0.6;
    const top = grounds.reduce((a, z) => a + z, 0) / grounds.length + b.height;
    const pos: number[] = [];
    const col: number[] = [];
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[(i + 1) % n];
      // Les murs : un peu plus sombres au pied (comme le dégradé de l'Éditeur).
      const quad: [number, number, number, THREE.Color][] = [
        [ax, low, ay, foot],
        [bx, low, by, foot],
        [bx, top, by, wall],
        [ax, top, ay, wall],
      ];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [x, z, y, c] = quad[k];
        pos.push(x, z, -y);
        col.push(c.r, c.g, c.b);
      }
    }
    // Le toit plat, enneigé.
    const tris = THREE.ShapeUtils.triangulateShape(ring.map(([x, y]) => new THREE.Vector2(x, y)), []);
    for (const t of tris)
      for (const k of [t[0], t[2], t[1]]) {
        pos.push(ring[k][0], top + 0.25, -ring[k][1]);
        col.push(snow.r, snow.g, snow.b);
      }
    // Le rebord de neige du toit.
    for (let i = 0; i < n; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[(i + 1) % n];
      const quad: [number, number, number][] = [
        [ax, top, ay],
        [bx, top, by],
        [bx, top + 0.25, by],
        [ax, top + 0.25, ay],
      ];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        const [x, z, y] = quad[k];
        pos.push(x, z, -y);
        col.push(snow.r, snow.g, snow.b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    parts.push(g);
  }
  if (!parts.length) return group;
  const geo = mergeGeometries(parts)!;
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return group;
}

/** Une pièce : une géométrie tournée vers `heading` (0 = nord) puis posée en (x, y, z). */
function placed(g: THREE.BufferGeometry, x: number, y: number, z: number, heading: number, hex: string): THREE.BufferGeometry {
  return painted(g.rotateY(-heading).translate(x, z, -y), hex);
}

const STEEL = '#8a949f';
const DARK = '#3d434b';
const CONCRETE = '#b9b4aa';
const ROOF = '#7a2e2a';
const WOOD = '#8a6a55';
const GLASS = '#2b3a4a';

/**
 * Un pylône : fût conique sur son socle, traverse en haut, balanciers de galets sous chaque
 * câble, échelle et passerelle. Repère local : câble montant à droite (+X), marche vers −Z.
 */
function pylonParts(h: number, side: number, small: boolean): [THREE.BufferGeometry, string][] {
  const parts: [THREE.BufferGeometry, string][] = [];
  const r = small ? 0.16 : 0.32;
  parts.push([new THREE.BoxGeometry(r * 5, 0.6, r * 5).translate(0, 0.1, 0), CONCRETE]);
  parts.push([new THREE.CylinderGeometry(r * 0.75, r * 1.25, h, 8).translate(0, h / 2, 0), STEEL]);
  // Traverse (le « T » en haut du pylône).
  const arm = side * 2 + (small ? 0.6 : 1.4);
  parts.push([new THREE.BoxGeometry(arm, small ? 0.2 : 0.4, small ? 0.2 : 0.45).translate(0, h + 0.15, 0), STEEL]);
  if (!small) {
    // Passerelle et garde-corps le long de la traverse.
    parts.push([new THREE.BoxGeometry(arm, 0.06, 0.9).translate(0, h + 0.38, 0.55), DARK]);
    parts.push([new THREE.BoxGeometry(arm, 0.05, 0.05).translate(0, h + 1.3, 0.98), DARK]);
    // Échelle le long du fût.
    parts.push([new THREE.BoxGeometry(0.05, h, 0.05).translate(-0.22, h / 2, r + 0.12), DARK]);
    parts.push([new THREE.BoxGeometry(0.05, h, 0.05).translate(0.22, h / 2, r + 0.12), DARK]);
    for (let y = 0.6; y < h; y += 0.9) parts.push([new THREE.BoxGeometry(0.44, 0.04, 0.04).translate(0, y, r + 0.12), DARK]);
  }
  // Balanciers : une poutre sous chaque câble, avec ses galets.
  for (const sx of [-side, side]) {
    const len = small ? 1.2 : 3.2;
    parts.push([new THREE.BoxGeometry(0.16, 0.22, len).translate(sx, h - 0.05, 0), DARK]);
    const n = small ? 2 : 4;
    for (let k = 0; k < n; k++) {
      const z = -len / 2 + (len * (k + 0.5)) / n;
      parts.push([new THREE.CylinderGeometry(0.2, 0.2, 0.1, 10).rotateZ(Math.PI / 2).translate(sx, h - 0.05, z), '#202428']);
    }
  }
  return parts;
}

/**
 * Une gare : la structure qui porte la grande roue (sous un toit), le quai d'embarquement et la
 * cabane du conducteur. Repère local : la ligne part vers −Z (vers l'autre gare).
 */
function stationParts(l: LiftLine, top: boolean): [THREE.BufferGeometry, string][] {
  const parts: [THREE.BufferGeometry, string][] = [];
  const side = l.side;
  const hs = l.station;
  if (l.type === 'tbar') {
    // Téléski : un mât avec la roue, une petite cabane.
    parts.push([new THREE.BoxGeometry(1.2, 0.5, 1.2).translate(0, 0.1, 1), CONCRETE]);
    parts.push([new THREE.CylinderGeometry(0.22, 0.3, hs + 0.6, 8).translate(0, (hs + 0.6) / 2, 1), STEEL]);
    parts.push([new THREE.BoxGeometry(side * 2 + 0.6, 0.25, 0.4).translate(0, hs + 0.3, 1), STEEL]);
    if (!top) {
      parts.push([new THREE.BoxGeometry(2.4, 2.4, 2.4).translate(side + 3.4, 1.2, 2), WOOD]);
      parts.push([new THREE.BoxGeometry(2.5, 0.6, 0.06).translate(side + 3.4, 1.6, 0.79), GLASS]);
      parts.push([new THREE.ConeGeometry(2.1, 1.2, 4, 1).rotateY(Math.PI / 4).translate(side + 3.4, 3.0, 2), ROOF]);
    }
    return parts;
  }
  const w = side * 2 + 3;
  const len = l.type === 'cabin' ? 14 : 10;
  // Socle et quai.
  parts.push([new THREE.BoxGeometry(w + 2, 0.5, len + 4).translate(0, 0.05, 0), CONCRETE]);
  // Poteaux d'acier qui portent la roue et le toit.
  for (const sx of [-w / 2, w / 2])
    for (const sz of [-len / 2 + 1, len / 2 - 1]) parts.push([new THREE.BoxGeometry(0.35, hs + 1.6, 0.35).translate(sx, (hs + 1.6) / 2, sz), STEEL]);
  // Poutre centrale (où tourne la roue) et toit à deux pans.
  parts.push([new THREE.BoxGeometry(0.8, 0.6, len).translate(0, hs + 0.7, 0), DARK]);
  const roof = new THREE.CylinderGeometry(w / 2 + 0.9, w / 2 + 0.9, len + 1.2, 3, 1, false).rotateX(Math.PI / 2).rotateZ(Math.PI);
  roof.scale(1, 0.32, 1);
  parts.push([roof.translate(0, hs + 2.0, 0), ROOF]);
  // Garde-corps du quai et portillons.
  for (const sx of [-w / 2 - 0.8, w / 2 + 0.8]) parts.push([new THREE.BoxGeometry(0.06, 1.0, len).translate(sx, 0.8, 0), DARK]);
  if (l.type === 'cabin') {
    // Télécabine : la gare est un vrai bâtiment vitré.
    parts.push([new THREE.BoxGeometry(w + 1.6, hs - 0.2, 4).translate(0, (hs - 0.2) / 2 + 0.3, len / 2 + 2), '#d9d4cc']);
    parts.push([new THREE.BoxGeometry(w + 1.65, 1.0, 3.2).translate(0, hs - 1.2, len / 2 + 2), GLASS]);
  }
  // La cabane du conducteur, à côté de l'embarquement.
  const hx = w / 2 + 2.8;
  const hz = top ? -1 : 2;
  parts.push([new THREE.BoxGeometry(2.8, 2.6, 2.8).translate(hx, 1.6, hz), WOOD]);
  parts.push([new THREE.BoxGeometry(0.06, 0.9, 2.2).translate(hx - 1.43, 2.0, hz), GLASS]);
  parts.push([new THREE.BoxGeometry(2.2, 0.9, 0.06).translate(hx, 2.0, hz - 1.43), GLASS]);
  parts.push([new THREE.ConeGeometry(2.4, 1.3, 4, 1).rotateY(Math.PI / 4).translate(hx, 3.55, hz), ROOF]);
  return parts;
}

/** Les remontées fixes : câbles, pylônes, gares (et le tapis des tapis roulants). */
export function buildLifts(w: World, lines: LiftLine[]): THREE.Group {
  const group = new THREE.Group();
  const cable = new THREE.LineBasicMaterial({ color: '#2a2e33' });
  const parts: THREE.BufferGeometry[] = [];
  for (const l of lines) {
    if (l.type === 'carpet') {
      // Un tapis roulant : une bande sombre posée sur la neige, avec ses bordures.
      for (let i = 0; i + 1 < l.pts.length; i++) {
        const [a, b] = [l.pts[i], l.pts[i + 1]];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const heading = Math.atan2(b[0] - a[0], b[1] - a[1]);
        const pitch = Math.atan2(b[2] - a[2], len);
        const at = (g: THREE.BufferGeometry, hex: string) =>
          parts.push(placed(g.rotateX(pitch), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 - l.height + 0.1, heading, hex));
        at(new THREE.BoxGeometry(1.2, 0.25, len + 0.5), '#2f3640');
        for (const sx of [-0.75, 0.75]) at(new THREE.BoxGeometry(0.25, 0.4, len + 0.5).translate(sx, 0.08, 0), '#c9ced4');
      }
      continue;
    }
    // Les deux brins du câble (montant et descendant), avec leur flèche entre les pylônes.
    for (const [side, down] of [
      [l.side, false],
      [-l.side, true],
    ] as const) {
      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= l.length + 0.01; s += Math.min(10, l.length)) {
        const p = cableAt(l, s, side, down);
        pts.push(new THREE.Vector3(p.x, p.z, -p.y));
      }
      const end = cableAt(l, l.length, side, down);
      pts.push(new THREE.Vector3(end.x, end.z, -end.y));
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), cable));
    }
    const heading = (i: number) => {
      const a = l.pts[Math.max(0, i - 1)];
      const b = l.pts[Math.min(l.pts.length - 1, i + 1)];
      return Math.atan2(b[0] - a[0], b[1] - a[1]);
    };
    for (const i of l.pylons) {
      const [x, y, cz] = l.pts[i];
      const gz = heightAt(w, x, y);
      for (const [g, hex] of pylonParts(cz - gz, l.side, l.type === 'tbar')) parts.push(placed(g, x, y, gz, heading(i), hex));
    }
    for (const top of [false, true]) {
      const i = top ? l.pts.length - 1 : 0;
      const [x, y] = l.pts[i];
      // La gare regarde vers la ligne : en bas vers le haut, en haut vers le bas.
      const h = heading(i) + (top ? Math.PI : 0);
      for (const [g, hex] of stationParts(l, top)) parts.push(placed(g, x, y, heightAt(w, x, y) - 0.2, h, hex));
    }
  }
  if (parts.length) group.add(new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshLambertMaterial({ vertexColors: true })));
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

/** Ajoute des couleurs par sommet à une géométrie (pour fusionner des pièces de couleurs différentes). */
function painted(g: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex);
  const n = geo.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Forme d'un siège, d'une cabine ou d'une perche, accrochée au câble en (0, 0, 0), tournée vers −Z. */
export function carrierGeometry(type: CarrierType): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, hex: string) => parts.push(painted(g, hex));
  if (type === 'chair') {
    const grey = '#59616b';
    const seat = '#1f4e8c';
    // Pince sur le câble, suspente (barre verticale puis coudée vers l'arrière).
    add(new THREE.BoxGeometry(0.18, 0.22, 0.5), '#2a2e33');
    add(new THREE.CylinderGeometry(0.045, 0.045, 1.5, 6).translate(0, -0.75, 0), grey);
    add(new THREE.CylinderGeometry(0.045, 0.045, 0.75, 6).rotateX(-0.55).translate(0, -1.75, 0.2), grey);
    add(new THREE.BoxGeometry(2.3, 0.08, 0.08).translate(0, -2.05, 0.4), grey);
    // Assise et dossier rembourrés (quatre places).
    add(new THREE.BoxGeometry(2.2, 0.14, 0.58).translate(0, -2.27, 0.02), seat);
    add(new THREE.BoxGeometry(2.2, 0.62, 0.1).rotateX(0.18).translate(0, -1.95, 0.33), seat);
    for (const sx of [-0.55, 0, 0.55]) add(new THREE.BoxGeometry(0.03, 0.6, 0.11).rotateX(0.18).translate(sx, -1.95, 0.33), '#173a69');
    // Accoudoirs.
    for (const sx of [-1.12, 1.12]) {
      add(new THREE.BoxGeometry(0.06, 0.06, 0.5).translate(sx, -1.98, 0.05), grey);
      add(new THREE.BoxGeometry(0.06, 0.32, 0.06).translate(sx, -2.14, -0.2), grey);
    }
    // Garde-corps relevé, avec son repose-pieds.
    add(new THREE.BoxGeometry(2.2, 0.05, 0.05).translate(0, -1.2, 0.2), grey);
    for (const sx of [-1.1, 1.1]) add(new THREE.BoxGeometry(0.05, 0.9, 0.05).translate(sx, -1.65, 0.25), grey);
  } else if (type === 'cabin') {
    const red = '#c62828';
    add(new THREE.BoxGeometry(0.2, 0.25, 0.6), '#2a2e33');
    add(new THREE.CylinderGeometry(0.06, 0.06, 1.3, 6).translate(0, -0.7, 0), '#59616b');
    add(new THREE.BoxGeometry(0.9, 0.12, 0.3).translate(0, -1.38, 0), '#59616b');
    // Toit arrondi, caisse, bandeau de vitres tout autour, plancher.
    add(new THREE.CylinderGeometry(0.95, 1.08, 0.35, 12).translate(0, -1.55, 0), red);
    add(new THREE.CylinderGeometry(1.08, 1.08, 0.5, 12).translate(0, -1.97, 0), red);
    add(new THREE.CylinderGeometry(1.1, 1.1, 0.95, 12).translate(0, -2.7, 0), GLASS);
    for (let k = 0; k < 6; k++)
      add(new THREE.BoxGeometry(0.08, 0.95, 0.08).translate(Math.cos((k * Math.PI) / 3) * 1.1, -2.7, Math.sin((k * Math.PI) / 3) * 1.1), red);
    add(new THREE.CylinderGeometry(1.08, 0.95, 0.55, 12).translate(0, -3.45, 0), red);
  } else if (type === 'tbar') {
    // Enrouleur sur le câble, câble télescopique, et l'archet en T.
    add(new THREE.BoxGeometry(0.15, 0.18, 0.4), '#2a2e33');
    add(new THREE.CylinderGeometry(0.14, 0.14, 0.4, 10).translate(0, -0.35, 0), '#f2b705');
    add(new THREE.CylinderGeometry(0.02, 0.02, 2.2, 4).translate(0, -1.65, 0), '#30353b');
    add(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6).translate(0, -2.95, 0), '#6b7280');
    add(new THREE.CylinderGeometry(0.035, 0.035, 0.95, 6).rotateZ(Math.PI / 2).translate(0, -3.2, 0), '#f2b705');
  }
  return mergeGeometries(parts)!;
}

/** Hauteur du siège sous le câble (là où s'assoit le skieur). */
export const SEAT_DROP = 2.2;

/** Les sièges, cabines et perches qui tournent, et les grandes roues des gares. */
export class LiftCarriers {
  readonly group = new THREE.Group();
  private meshes = new Map<CarrierType, THREE.InstancedMesh>();
  private wheels: { mesh: THREE.Mesh; lift: LiftLine; top: boolean }[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private one = new THREE.Vector3(1, 1, 1);
  private up = new THREE.Vector3(0, 1, 0);

  constructor(private lines: LiftLine[]) {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (const type of ['chair', 'cabin', 'tbar'] as const) {
      // Une place en plus pour le siège du joueur.
      const n = lines.filter((l) => l.type === type).reduce((a, l) => a + Math.max(2, Math.round((2 * l.length) / l.spacing)), 0) + 1;
      if (n <= 1) continue;
      const mesh = new THREE.InstancedMesh(carrierGeometry(type), mat, n);
      mesh.frustumCulled = false;
      this.meshes.set(type, mesh);
      this.group.add(mesh);
    }
    const wheelMat = new THREE.MeshLambertMaterial({ color: '#4b5563' });
    for (const l of lines) {
      if (l.type === 'carpet') continue;
      for (const top of [false, true]) {
        const [x, y, z] = top ? l.pts[l.pts.length - 1] : l.pts[0];
        const mesh = new THREE.Mesh(new THREE.TorusGeometry(l.side, 0.12, 5, 20).rotateX(Math.PI / 2), wheelMat);
        // Rayons de la roue, pour voir qu'elle tourne.
        const spokes = new THREE.Mesh(new THREE.BoxGeometry(l.side * 2, 0.1, 0.12), wheelMat);
        const spokes2 = spokes.clone();
        spokes2.rotation.y = Math.PI / 2;
        mesh.add(spokes, spokes2);
        mesh.position.set(x, z, -y);
        this.group.add(mesh);
        this.wheels.push({ mesh, lift: l, top });
      }
    }
  }

  /** Place tout au temps `t`. `ride` : le siège du joueur (sur la remontée `lift`, à `s` mètres du bas). */
  update(t: number, ride?: { lift: number; s: number }): void {
    const count = new Map<CarrierType, number>();
    const put = (type: CarrierType, x: number, y: number, z: number, heading: number) => {
      const mesh = this.meshes.get(type);
      if (!mesh) return;
      const i = count.get(type) ?? 0;
      if (i >= mesh.count) return;
      this.q.setFromAxisAngle(this.up, -heading);
      this.m.compose(new THREE.Vector3(x, z, -y), this.q, this.one);
      mesh.setMatrixAt(i, this.m);
      count.set(type, i + 1);
    };
    this.lines.forEach((l, li) => {
      if (l.type === 'carpet') return;
      for (const c of carriersAt(l, t)) {
        // Pas de siège vide juste à côté du joueur.
        if (ride && ride.lift === li && c.up && Math.abs(c.x - cableAt(l, ride.s, l.side).x) + Math.abs(c.y - cableAt(l, ride.s, l.side).y) < l.spacing * 0.5)
          continue;
        put(l.type, c.x, c.y, c.z, c.heading);
      }
    });
    if (ride) {
      const l = this.lines[ride.lift];
      if (l && l.type !== 'carpet') {
        const p = cableAt(l, ride.s, l.side);
        put(l.type, p.x, p.y, p.z, p.heading);
      }
    }
    for (const [type, mesh] of this.meshes) {
      // Les places en trop sont rangées sous la neige, invisibles.
      for (let i = count.get(type) ?? 0; i < mesh.count; i++) {
        this.m.makeScale(0, 0, 0);
        mesh.setMatrixAt(i, this.m);
      }
      mesh.instanceMatrix.needsUpdate = true;
    }
    for (const wh of this.wheels) wh.mesh.rotation.y = ((wh.top ? -1 : 1) * (wh.lift.speed * t)) / wh.lift.side;
  }
}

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

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

/** Hauteur des hanches du skieur debout (m). */
const HIP = 0.95;
/** Longueur de la cuisse et du tibia (m). */
const THIGH = 0.45;
const SHIN = 0.43;
/** Hauteur de la cheville au-dessus de la semelle (m). */
const ANKLE = 0.12;

/** Un disque flou (blanc au centre, transparent au bord), pour le halo sous le skieur. */
function softDisc(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c);
}

/** Un membre arrondi (capsule) qui part de son articulation vers le bas, sur `len` m. */
function limb(r1: number, r2: number, len: number, mat: THREE.Material, segs = 10): THREE.Mesh {
  const g = new THREE.CylinderGeometry(r1, r2, len, segs, 1).translate(0, -len / 2, 0);
  const m = new THREE.Mesh(g, mat);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(r1, segs, 6), mat);
  m.add(cap);
  return m;
}

/**
 * Le skieur (ou le snowboardeur) : casque et masque, veste, gants, pantalon, chaussures, skis
 * à spatule relevée et bâtons à rondelle. Il plie vraiment les genoux, met les skis sur la carre
 * dans les virages (tout le corps s'incline), garde le buste tourné vers la pente, et se
 * penche en avant avec la vitesse.
 */
export class SkierModel {
  readonly root = new THREE.Group();
  /** Inclinaison dans les virages : skis sur la carre et corps penché, autour du point d'appui. */
  private edge = new THREE.Group();
  /** Le corps (tourné de profil sur un snowboard), descendu quand on plie les jambes. */
  private body = new THREE.Group();
  /** Le haut du corps, qui pivote aux hanches (buste face à la pente, penché en avant). */
  private upper = new THREE.Group();
  /** Skis (ou planche) : ils restent sous les pieds, ou pendent du télésiège. */
  private feet = new THREE.Group();
  private hips: THREE.Group[] = [];
  private knees: THREE.Group[] = [];
  private shoulders: THREE.Group[] = [];
  private shadow: THREE.Mesh;
  private seated = false;

  constructor(readonly look: SkierLook = DEFAULT_LOOK) {
    const fabric = (c: string) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.78, metalness: 0 });
    const shiny = (c: string, rough = 0.32, metal = 0.1) => new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });
    const jacket = fabric(look.jacket);
    const jacketDark = fabric(new THREE.Color(look.jacket).multiplyScalar(0.62).getStyle());
    const pants = fabric(look.pants);
    const gloves = fabric('#20242a');
    const boots = shiny('#2a2e35', 0.4);
    const bootCuff = shiny('#596270', 0.45);
    const gear = shiny(look.skis, 0.28, 0.15);
    const base = shiny('#15181c', 0.5);
    const steel = shiny('#c9cfd6', 0.25, 0.8);
    const skin = fabric('#e2b597');

    // --- Skis ou planche ---
    if (look.board) {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.022, 1.3), gear);
      deck.position.set(0, 0.022, 0);
      const baseBoard = new THREE.Mesh(new THREE.BoxGeometry(0.284, 0.01, 1.3), base);
      baseBoard.position.set(0, 0.006, 0);
      for (const z of [-1, 1]) {
        // Spatule et talon arrondis, relevés.
        const end = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.022, 16, 1, false, 0, Math.PI).rotateY(z < 0 ? Math.PI / 2 : -Math.PI / 2), gear);
        end.position.set(0, 0.05, z * 0.68);
        end.rotation.x = z * -0.35;
        this.feet.add(end);
      }
      for (const z of [-0.24, 0.24]) {
        const binding = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.07, 0.16), base);
        binding.position.set(0, 0.06, z);
        binding.rotation.y = z < 0 ? 0.25 : -0.1;
        this.feet.add(binding);
      }
      this.feet.add(deck, baseBoard);
    } else
      for (const sx of [-0.12, 0.12]) {
        const ski = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.018, 1.55), gear);
        ski.position.set(sx, 0.018, 0.02);
        const sole = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.008, 1.55), base);
        sole.position.set(sx, 0.005, 0.02);
        // Spatule relevée en deux morceaux, et talon légèrement relevé.
        const tip1 = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.016, 0.14), gear);
        tip1.position.set(sx, 0.03, -0.81);
        tip1.rotation.x = 0.28;
        const tip2 = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.014, 0.1), gear);
        tip2.position.set(sx, 0.07, -0.91);
        tip2.rotation.x = 0.7;
        const tail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.016, 0.1), gear);
        tail.position.set(sx, 0.026, 0.83);
        tail.rotation.x = -0.25;
        // Fixation : butée, talonnière et plaque.
        const plate = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.025, 0.42), steel);
        plate.position.set(sx, 0.04, 0.02);
        const toe = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.07), base);
        toe.position.set(sx, 0.07, -0.16);
        const heel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.06, 0.09), base);
        heel.position.set(sx, 0.075, 0.2);
        this.feet.add(ski, sole, tip1, tip2, tail, plate, toe, heel);
      }

    // --- Jambes : hanche, cuisse, genou, tibia, chaussure (proportions d'un adulte de 1,78 m) ---
    this.body.rotation.y = look.board ? Math.PI / 2.3 : 0;
    const legX = look.board ? 0.16 : 0.1;
    // Le bassin, dans le pantalon, relie les deux jambes.
    const pelvis = new THREE.Mesh(
      lathe([[0.0, -0.1], [0.12, -0.1], [0.155, -0.04], [0.165, 0.03], [0.155, 0.1], [0.0, 0.1]], 16),
      pants,
    );
    pelvis.scale.set(1, 1, 0.72);
    pelvis.position.set(0, HIP, 0.01);
    this.body.add(pelvis);
    for (const sx of [-legX, legX]) {
      const hip = new THREE.Group();
      hip.position.set(sx, HIP - 0.04, 0.01);
      // Cuisse forte en haut, genou plus fin ; mollet galbé.
      const thigh = new THREE.Mesh(lathe([[0.0, 0.02], [0.088, 0.0], [0.084, -0.15], [0.07, -0.33], [0.058, -THIGH], [0.0, -THIGH - 0.03]], 12), pants);
      const knee = new THREE.Group();
      knee.position.set(0, -THIGH, 0);
      const shin = new THREE.Mesh(lathe([[0.0, 0.03], [0.058, 0.0], [0.064, -0.12], [0.056, -0.26], [0.05, -SHIN + 0.08], [0.0, -SHIN + 0.06]], 12), pants);
      // La chaussure : coque haute, collier, boucles, semelle.
      const shell = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.13, 0.31), boots);
      shell.position.set(0, -SHIN - 0.06, -0.035);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.068, 0.22, 12), bootCuff);
      cuff.position.set(0, -SHIN + 0.04, 0.005);
      const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.2, 0.03), boots);
      tongue.position.set(0, -SHIN + 0.0, -0.075);
      tongue.rotation.x = -0.15;
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.025, 0.32), base);
      sole.position.set(0, -SHIN - 0.13, -0.035);
      knee.add(shin, cuff, tongue, shell, sole);
      for (const by of [-0.02, 0.06]) {
        const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.012, 0.05), steel);
        buckle.position.set(0, -SHIN + by, -0.06);
        knee.add(buckle);
      }
      thigh.add(knee);
      hip.add(thigh);
      this.hips.push(hip);
      this.knees.push(knee);
      this.body.add(hip);
    }

    // --- Haut du corps : buste galbé (hanches, taille, poitrine, épaules), cou, tête ---
    this.upper.position.set(0, HIP, 0);
    const torso = new THREE.Mesh(
      lathe([[0.0, -0.02], [0.15, -0.02], [0.162, 0.06], [0.15, 0.16], [0.152, 0.26], [0.172, 0.36], [0.185, 0.44], [0.178, 0.51], [0.13, 0.565], [0.07, 0.595], [0.0, 0.6]], 20),
      jacket,
    );
    torso.scale.set(1, 1, 0.66);
    // Bas de veste plus sombre, fermeture éclair et col montant.
    const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.158, 0.07, 18, 1, true), jacketDark);
    hem.scale.set(1, 1, 0.68);
    hem.position.set(0, 0.02, 0);
    const zip = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.5, 0.012), jacketDark);
    zip.position.set(0, 0.3, -0.118);
    const panel = new THREE.Mesh(new THREE.CylinderGeometry(0.181, 0.176, 0.05, 20, 1, true), jacketDark);
    panel.scale.set(1, 1, 0.67);
    panel.position.set(0, 0.4, 0);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.09, 14), jacketDark);
    collar.position.set(0, 0.6, 0);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.06, 10), skin);
    neck.position.set(0, 0.66, 0);
    // Tête, casque (coque), masque (verre miroir, cadre, sangle).
    const head = new THREE.Group();
    head.position.set(0, 0.76, -0.01);
    const face = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), skin);
    face.scale.set(0.92, 1.12, 1);
    const chin = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), skin);
    chin.position.set(0, -0.06, -0.035);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.118, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.47), shiny(look.helmet, 0.25, 0.05));
    shell.position.set(0, 0.025, 0.01);
    shell.scale.set(0.95, 1, 1.08);
    // Le masque : verre miroir orangé sur le devant, sangle qui fait le tour par l'arrière.
    const lens = new THREE.Mesh(
      new THREE.SphereGeometry(0.104, 18, 6, Math.PI * 1.2, Math.PI * 0.6, Math.PI * 0.42, Math.PI * 0.17),
      new THREE.MeshStandardMaterial({ color: '#ff8a1a', roughness: 0.08, metalness: 0.9, emissive: '#5a2200', emissiveIntensity: 0.3, side: THREE.DoubleSide }),
    );
    const rim = new THREE.Mesh(
      new THREE.SphereGeometry(0.1, 18, 6, Math.PI * 1.17, Math.PI * 0.66, Math.PI * 0.39, Math.PI * 0.23),
      shiny('#1a1d21', 0.5),
    );
    const strap = new THREE.Mesh(new THREE.TorusGeometry(0.112, 0.014, 4, 20, Math.PI).rotateX(Math.PI / 2), shiny('#1a1d21', 0.6));
    strap.position.set(0, -0.005, 0);
    head.add(face, chin, shell, strap, rim, lens);
    this.upper.add(torso, hem, panel, zip, collar, neck, head);
    // Bras : épaule, bras, coude, avant-bras, gant (et bâton).
    for (const sx of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(sx * 0.195, 0.5, 0);
      const arm = limb(0.058, 0.048, 0.3, jacket);
      const elbow = new THREE.Group();
      elbow.position.set(0, -0.3, 0);
      const fore = limb(0.048, 0.04, 0.26, jacket);
      const cuffW = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 10), gloves);
      cuffW.position.set(0, -0.25, 0);
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), gloves);
      glove.scale.set(0.9, 1.25, 0.95);
      glove.position.set(0, -0.31, 0);
      elbow.add(fore, cuffW, glove);
      if (!look.board) {
        // Le bâton, tenu dans le gant, pointe vers l'arrière et le bas.
        const pole = new THREE.Group();
        pole.position.set(0, -0.31, 0);
        pole.rotation.x = -1.55;
        const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.018, 0.14, 8).translate(0, 0.02, 0), base);
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.006, 1.2, 6).translate(0, -0.6, 0), steel);
        const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.01, 10).translate(0, -1.1, 0), base);
        pole.add(grip, shaft, basket);
        elbow.add(pole);
      }
      arm.add(elbow);
      shoulder.add(arm);
      this.shoulders.push(shoulder);
      this.upper.add(shoulder);
    }
    this.body.add(this.upper);
    this.edge.add(this.feet, this.body);
    this.root.add(this.edge);
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) o.castShadow = true;
    });
    // Un léger halo sombre sous les pieds (l'ombre portée vient du soleil).
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.75, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#1d2a44', map: softDisc(), transparent: true, opacity: 0.22, depthWrite: false }),
    );
    this.legs(0.08);
    this.arms(0);
  }

  /** Plie les jambes pour que la cheville reste sur la chaussure, hanches descendues de `drop` m. */
  private legs(drop: number): void {
    const reach = Math.max(0.3, Math.min(THIGH + SHIN - 0.005, HIP - drop - ANKLE));
    // Triangle cuisse / tibia : angle au genou (genou vers l'avant).
    const a = Math.acos(Math.max(-1, Math.min(1, (THIGH * THIGH + reach * reach - SHIN * SHIN) / (2 * THIGH * reach))));
    const k = Math.acos(Math.max(-1, Math.min(1, (THIGH * THIGH + SHIN * SHIN - reach * reach) / (2 * THIGH * SHIN))));
    for (let i = 0; i < this.hips.length; i++) {
      this.hips[i].rotation.x = a;
      this.knees[i].rotation.x = -(Math.PI - k);
    }
  }

  /** Bras en avant, coudes pliés ; `swing` : petit mouvement de planter de bâton (−1 à 1). */
  private arms(swing: number): void {
    this.shoulders.forEach((sh, i) => {
      const side = i ? 1 : -1;
      if (this.look.board) {
        sh.rotation.set(0.2, 0, side * 1.0);
        (sh.children[0].children[1] as THREE.Group).rotation.x = 0.4;
      } else {
        sh.rotation.set(0.45 + swing * side * 0.15, 0, side * 0.18);
        (sh.children[0].children[1] as THREE.Group).rotation.x = 0.95;
      }
    });
  }

  /** La tache d'ombre au sol (à ajouter à la scène). */
  get ground(): THREE.Object3D {
    return this.shadow;
  }

  /** Assis (sur un télésiège) ou debout. */
  setSeated(on: boolean): void {
    if (on === this.seated) return;
    this.seated = on;
    // Assis, on fait face au câble, même en snowboard.
    this.body.rotation.y = on || !this.look.board ? 0 : Math.PI / 2.3;
    if (on) {
      // Cuisses à l'horizontale, tibias pendants ; les skis au bout, un peu relevés.
      for (const h of this.hips) h.rotation.x = Math.PI / 2;
      for (const k of this.knees) k.rotation.x = -Math.PI / 2 + 0.25;
      this.feet.position.set(0, HIP - SHIN - ANKLE + 0.02, -THIGH - 0.08);
      this.feet.rotation.x = 0.3;
    } else {
      this.feet.position.set(0, 0, 0);
      this.feet.rotation.x = 0;
      this.legs(0.08);
    }
  }

  /**
   * Place le skieur. `normal` : la pente sous ses pieds ; `lean` : inclinaison dans le virage
   * (−1 à 1) ; `crouch` : 0 debout, 1 en boule ; `flip` : salto en cours (radians, autour des
   * hanches) ; `fallen` : 1 couché dans la neige après une chute.
   */
  pose(x: number, y: number, z: number, heading: number, normal: THREE.Vector3, lean: number, crouch: number, groundZ: number, flip = 0, fallen = 0): void {
    const yaw = this.q1.setFromAxisAngle(Y_AXIS, -heading);
    // Les skis suivent la pente, mais le skieur reste plutôt droit (à mi-chemin de la verticale).
    const tilt = this.q2.identity().slerp(this.q3.setFromUnitVectors(Y_AXIS, normal), fallen ? 1 : 0.55);
    const q = this.root.quaternion.copy(tilt.multiply(yaw));
    if (flip) q.multiply(this.q3.setFromAxisAngle(X_AXIS, -flip));
    if (fallen) q.multiply(this.q3.setFromAxisAngle(Z_AXIS, fallen * 1.35));
    // Le salto tourne autour des hanches, pas des pieds.
    const pivot = this.v1.set(0, flip ? HIP : 0, 0);
    const turned = this.v2.copy(pivot).applyQuaternion(q);
    this.root.position.set(x, z, -y).add(pivot.applyQuaternion(tilt.set(0, 0, 0, 1))).sub(turned);
    this.root.position.y += fallen * 0.18;
    // Skis sur la carre et corps incliné dans le virage, autour du point d'appui.
    this.edge.rotation.z = -lean * 0.5;
    if (!this.seated) {
      // On plie les genoux (pas le dos) : les hanches descendent jusqu'à 0,4 m en boule.
      const drop = 0.05 + crouch * 0.34;
      this.body.position.y = -drop;
      this.legs(drop);
      this.upper.position.y = HIP;
      // Buste vers la pente, penché en avant (plus en boule), un peu dans le virage.
      this.upper.rotation.set(-(0.22 + crouch * 0.55), this.twist, lean * 0.12);
      this.swing += 0.08;
      this.arms(crouch > 0.85 ? 0 : Math.sin(this.swing) * 0.3 * Math.min(1, Math.abs(lean) * 2));
    } else {
      this.body.position.y = 0;
      this.upper.rotation.set(-0.1, 0, 0);
      this.arms(0);
    }
    this.shadow.position.set(x, groundZ + 0.06, -y);
    this.shadow.quaternion.setFromUnitVectors(Y_AXIS, normal);
    const above = Math.max(0, z - groundZ);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.22 / (1 + above * 0.4);
  }
  private swing = 0;
  /** Le haut du corps tourné vers la pente (radians, par rapport aux skis). */
  private twist = 0;
  setTwist(rad: number): void {
    this.twist = rad;
  }
  private q1 = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private q3 = new THREE.Quaternion();
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();

  /** Assis sur un siège dont l'assise est à l'altitude `seatZ`. */
  poseSeated(x: number, y: number, seatZ: number, heading: number, groundZ: number): void {
    this.pose(x, y, seatZ - HIP + 0.12, heading, new THREE.Vector3(0, 1, 0), 0, 0, groundZ);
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
    private max = 400,
    size = 0.22,
    private lifetime = 0.5,
  ) {
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.points = new THREE.Points(
      g,
      new THREE.PointsMaterial({ color: '#ffffff', size, transparent: true, opacity: 0.85, depthWrite: false }),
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
  private pts: { x: number; y: number; hx: number; hy: number; gap: boolean }[] = [];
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
  add(w: World, step: number, x: number, y: number, heading: number, board: boolean): void {
    if (Math.hypot(x - this.lastX, y - this.lastY) < 0.6) return;
    this.lastX = x;
    this.lastY = y;
    this.pts.push({ x, y, hx: Math.cos(heading), hy: -Math.sin(heading), gap: this.broken });
    this.broken = false;
    if (this.pts.length > this.max) this.pts.shift();
    // Reconstruit la bande : chaque ski a ses deux bords.
    const lanes = board ? [[-0.14, 0.14]] : [[-0.16, -0.08], [0.08, 0.16]];
    const idx: number[] = [];
    this.pts.forEach((p, i) => {
      const z = meshHeight(w, p.x, p.y, step) + 0.03;
      lanes.forEach(([a, b], l) => {
        const k = (i * 2 + l) * 2;
        this.pos.set([p.x + p.hx * a, z, -(p.y + p.hy * a)], k * 3);
        this.pos.set([p.x + p.hx * b, z, -(p.y + p.hy * b)], (k + 1) * 3);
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
