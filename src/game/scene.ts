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
import { borderPieces, cellCenter, FOREST, heightAt, PISTE, toCell, type World } from './world';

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

const GROOMED_RGB: [number, number, number] = [250, 252, 255];
const POWDER_RGB: [number, number, number] = [236, 242, 250];
const FOREST_RGB: [number, number, number] = [214, 224, 220];
const ROCK_RGB: [number, number, number] = [128, 124, 120];

/** Image du sol : neige, pistes damées bordées d'un liseré à leur couleur, sous-bois, rochers. */
export function groundTexture(w: World): THREE.DataTexture {
  const { cols, rows, surf, piste, h, cell } = w;
  const data = new Uint8Array(cols * rows * 4);
  // Seule la bordure de la piste est colorée ; dedans, la neige damée, un peu plus lisse et claire.
  // Les pistes sont en neige damée, blanche : seules leurs bordures sont colorées (des lignes
  // fines posées sur la neige, voir buildBorders).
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
      const n = rand() * (surf[i] === PISTE ? 3 : 7);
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

/**
 * Les bordures des pistes : une ligne fine à la couleur de la piste, posée sur la neige le long
 * du vrai contour, et des jalons (piquets à la couleur de la piste) tous les 30 m environ.
 * Seul le bord du domaine skiable est dessiné (voir borderPieces) : les lignes ne se croisent pas.
 */
export function buildBorders(w: World, step: number, maxPoles = 6000): THREE.Group {
  const group = new THREE.Group();
  const HALF = 0.3;
  const LIFT = 0.12;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const poles: [number, number, number][] = [];
  const color = new THREE.Color();
  for (const b of borderPieces(w)) {
    const kind = w.pistes[b.piste - 1]?.kind ?? '';
    color.set(pisteColor(kind));
    const pts = b.pts;
    const n = pts.length;
    if (n < 2) continue;
    const base = pos.length / 3;
    // Deux bordures qui se touchent ne se mélangent pas : chaque piste un peu plus haut que l'autre.
    const lift = LIFT + (b.piste % 5) * 0.04;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(n - 1, i + 1)];
      let dx = next[0] - prev[0];
      let dy = next[1] - prev[1];
      const d = Math.hypot(dx, dy) || 1;
      dx /= d;
      dy /= d;
      // De part et d'autre du contour.
      for (const s of [-1, 1]) {
        const x = p[0] + dy * HALF * s;
        const y = p[1] - dx * HALF * s;
        pos.push(x, meshHeight(w, x, y, step) + lift, -y);
        col.push(color.r, color.g, color.b);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = base + i * 2;
      const c = a + 2;
      idx.push(a, a + 1, c, c, a + 1, c + 1);
    }
    let walked = 0;
    for (let i = 1; i < n && poles.length < maxPoles; i++) {
      walked += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (walked < 30) continue;
      walked = 0;
      poles.push([pts[i][0], pts[i][1], b.piste]);
    }
  }
  if (idx.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    const mesh = new THREE.Mesh(g, mat);
    group.add(mesh);
  }
  if (poles.length) {
    const geo = painted(new THREE.CylinderGeometry(0.035, 0.035, 1.6, 5).translate(0, 0.8, 0), '#ffffff');
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), poles.length);
    const m = new THREE.Matrix4();
    poles.forEach(([x, y, p], n) => {
      m.makeTranslation(x, heightAt(w, x, y) - 0.1, -y);
      mesh.setMatrixAt(n, m);
      // Chaque jalon prend la couleur de sa piste.
      mesh.setColorAt(n, color.set(pisteColor(w.pistes[p - 1]?.kind ?? '')));
    });
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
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

/** Une buse de canon : d'où sort la neige, et vers où (direction horizontale, radians). */
export interface Nozzle {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/** Inclinaison des perches (radians). */
const LANCE_TILT = 0.3;

/**
 * Les canons à neige : perches (longue perche fine inclinée, matelas de protection rouge à la
 * base) et canons ventilateurs (châssis sur roues, mât, gros fût tourné vers le haut).
 */
export function buildCannons(w: World): { group: THREE.Group; nozzles: Nozzle[] } {
  const group = new THREE.Group();
  const nozzles: Nozzle[] = [];
  if (!w.cannons.length) return { group, nozzles };
  // Perche dessinée pour 9 m de haut (mise à l'échelle ensuite), penchée vers −Z.
  const H = 9;
  const lance = mergeGeometries([
    painted(new THREE.CylinderGeometry(0.5, 0.55, H / 5, 12).translate(0, H / 10, 0), '#d62828'),
    painted(new THREE.CylinderGeometry(0.51, 0.51, 0.2, 12).translate(0, H / 5 - 0.35, 0), '#f5f5f5'),
    painted(new THREE.CylinderGeometry(0.05, 0.08, H, 6).translate(0, H / 2, 0).rotateX(-LANCE_TILT), '#9aa3ad'),
    painted(new THREE.CylinderGeometry(0.1, 0.1, 0.5, 8).translate(0, H, 0).rotateX(-LANCE_TILT), '#3d434b'),
    painted(new THREE.BoxGeometry(0.4, 0.5, 0.3).translate(0.45, 0.6, 0.45), '#5b6470'),
  ])!;
  // Canon ventilateur dessiné pour 3 m de haut.
  const fan = mergeGeometries([
    painted(new THREE.BoxGeometry(1.8, 0.35, 1.1).translate(0, 0.55, 0), '#3d434b'),
    ...[-0.75, 0.75].map((sx) => painted(new THREE.CylinderGeometry(0.33, 0.33, 0.22, 12).rotateZ(Math.PI / 2).translate(sx, 0.33, 0.35), '#1f2328')),
    painted(new THREE.CylinderGeometry(0.5, 0.5, 1.2, 12).translate(0, 1.15, 0), '#d62828'),
    painted(new THREE.CylinderGeometry(0.12, 0.14, 1.9, 8).translate(0, 1.6, 0), '#8a949f'),
    painted(new THREE.CylinderGeometry(0.7, 0.62, 1.5, 16, 1, true).rotateX(Math.PI / 2 - 0.45).translate(0, 2.55, -0.2), '#eef0f2'),
    painted(new THREE.CylinderGeometry(0.72, 0.72, 0.18, 16, 1, true).rotateX(Math.PI / 2 - 0.45).translate(0, 2.88, -0.85), '#f39c12'),
    painted(new THREE.CylinderGeometry(0.55, 0.55, 0.06, 16).rotateX(Math.PI / 2 - 0.45).translate(0, 2.25, 0.4), '#2b2f35'),
  ])!;
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const lances = w.cannons.filter((c) => c.kind === 'snow_lance');
  const fans = w.cannons.filter((c) => c.kind !== 'snow_lance');
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (const [list, geo, base] of [
    [lances, lance, H],
    [fans, fan, 3],
  ] as const) {
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((c, k) => {
      // Orientation variée mais toujours la même pour un canon donné.
      const heading = ((Math.round(c.x * 7 + c.y * 13) * 137.5) % 360) * (Math.PI / 180);
      const s = c.height / base;
      const gz = heightAt(w, c.x, c.y);
      q.setFromAxisAngle(up, -heading);
      m.compose(new THREE.Vector3(c.x, gz - 0.05, -c.y), q, new THREE.Vector3(s, s, s));
      mesh.setMatrixAt(k, m);
      const reach = base === H ? Math.sin(LANCE_TILT) * c.height : 1.0 * s;
      const top = base === H ? Math.cos(LANCE_TILT) * c.height : 2.9 * s;
      nozzles.push({ x: c.x + Math.sin(heading) * reach, y: c.y + Math.cos(heading) * reach, z: gz + top, heading });
    });
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return { group, nozzles };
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
const HIP = 0.85;

/** Le skieur (ou le snowboardeur) : un personnage simple, qui se penche dans les virages et se baisse avec la vitesse. */
export class SkierModel {
  readonly root = new THREE.Group();
  /** Inclinaison dans les virages et flexion (ne tourne pas avec la position de profil du snowboardeur). */
  private lean = new THREE.Group();
  private body = new THREE.Group();
  /** Skis (ou planche) et chaussures (ils suivent les pieds quand on est assis). */
  private feet = new THREE.Group();
  private legs: THREE.Group[] = [];
  private shadow: THREE.Mesh;
  private seated = false;

  constructor(readonly look: SkierLook = DEFAULT_LOOK) {
    const lam = (c: string) => new THREE.MeshLambertMaterial({ color: c });
    const gear = lam(look.skis);
    const bootMat = lam('#2b2b2b');
    // Snowboard : de profil, les pieds l'un devant l'autre sur la planche.
    const feetAt: [number, number][] = look.board
      ? [
          [0, -0.22],
          [0, 0.22],
        ]
      : [
          [-0.13, 0],
          [0.13, 0],
        ];
    if (look.board) {
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 1.5), gear);
      board.position.set(0, 0.02, 0);
      const nose = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.03, 0.16), gear);
      nose.position.set(0, 0.05, -0.8);
      nose.rotation.x = 0.4;
      const tail = nose.clone();
      tail.position.z = 0.8;
      tail.rotation.x = -0.4;
      this.feet.add(board, nose, tail);
    } else
      for (const [sx] of feetAt) {
        const ski = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 1.7), gear);
        ski.position.set(sx, 0.02, -0.05);
        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.03, 0.18), gear);
        tip.position.set(sx, 0.06, -0.93);
        tip.rotation.x = 0.45;
        this.feet.add(ski, tip);
      }
    for (const [sx, sz] of feetAt) {
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.16, 0.28), bootMat);
      boot.position.set(sx, 0.1, sz);
      if (look.board) boot.rotation.y = Math.PI / 2.4;
      this.feet.add(boot);
    }
    const pants = lam(look.pants);
    const jacket = lam(look.jacket);
    // De profil sur la planche : le corps tourné d'un quart de tour (pied gauche devant).
    this.body.rotation.y = look.board ? Math.PI / 2.3 : 0;
    const legAt: [number, number][] = look.board
      ? [
          [-0.15, 0.04],
          [0.15, 0.04],
        ]
      : [
          [-0.13, 0.04],
          [0.13, 0.04],
        ];
    for (const [sx, sz] of legAt) {
      // La jambe pivote à la hanche (pour s'asseoir sur le télésiège).
      const hip = new THREE.Group();
      hip.position.set(sx, HIP, sz);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.7, 6), pants);
      leg.position.set(0, -0.35, 0);
      hip.add(leg);
      hip.rotation.x = -0.25;
      if (look.board) hip.rotation.z = sx > 0 ? -0.18 : 0.18;
      this.legs.push(hip);
      this.body.add(hip);
    }
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.42, 4, 8), jacket);
    torso.position.set(0, 1.12, 0);
    torso.rotation.x = look.board ? -0.15 : -0.35;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), lam('#e9b99a'));
    head.position.set(0, 1.55, -0.14);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 8, 0, Math.PI * 2, 0, Math.PI / 1.9), lam(look.helmet));
    helmet.position.copy(head.position).add(new THREE.Vector3(0, 0.02, 0));
    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.05), lam('#1f2937'));
    goggles.position.set(0, 1.57, -0.26);
    this.body.add(torso, head, helmet, goggles);
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.55, 6), jacket);
      if (look.board) {
        // Bras écartés pour l'équilibre, pas de bâtons.
        arm.position.set(sx * 0.34, 1.12, -0.05);
        arm.rotation.set(0, 0, sx * 1.1);
        this.body.add(arm);
      } else {
        arm.position.set(sx * 0.27, 1.1, -0.18);
        arm.rotation.set(-0.9, 0, sx * 0.25);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.15, 4), lam('#9aa3ad'));
        pole.position.set(sx * 0.36, 0.62, 0.02);
        pole.rotation.x = 0.55;
        this.body.add(arm, pole);
      }
    }
    this.lean.add(this.body);
    this.root.add(this.feet, this.lean);
    this.shadow = new THREE.Mesh(
      new THREE.CircleGeometry(0.9, 20).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#1d2a44', transparent: true, opacity: 0.22, depthWrite: false }),
    );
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
    for (const hip of this.legs) hip.rotation.x = on ? 1.45 : -0.25;
    // Assis : les skis pendent au bout des jambes, devant le siège.
    this.feet.position.set(0, on ? HIP - 0.15 : 0, on ? -0.72 : 0);
    this.feet.rotation.x = on ? 0.35 : 0;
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
    this.lean.rotation.z = -lean * 0.45;
    this.lean.rotation.y = this.twist;
    this.lean.position.y = -crouch * 0.28;
    this.lean.scale.y = 1 - crouch * 0.12;
    this.shadow.position.set(x, groundZ + 0.06, -y);
    this.shadow.quaternion.setFromUnitVectors(Y_AXIS, normal);
    const above = Math.max(0, z - groundZ);
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = 0.22 / (1 + above * 0.4);
  }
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
