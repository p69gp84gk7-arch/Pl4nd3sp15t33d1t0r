/**
 * Les bâtiments de la station : le contour et la hauteur viennent de l'Éditeur, l'habillage du
 * type de bâtiment. Le Grand Hôtel a ses murs de pierre, ses rangées de fenêtres et son grand
 * toit brisé à lucarnes ; les petits bâtiments sont des chalets (soubassement de pierre, bois,
 * toit à deux pans qui déborde) ; les immeubles ont des balcons de bois ; l'usine à neige est
 * bardée de métal. Tous les toits portent leur neige.
 */
import * as THREE from 'three';
import { meshHeight } from './scene';
import { densify, GRAND_HOTEL, heightAt, type World } from './world';

type P2 = [number, number];
type P3 = [number, number, number];
export type BuildingStyle = 'hotel' | 'chalet' | 'flats' | 'industrial' | 'church';

/** Le rectangle (tourné) le plus serré autour d'un contour : centre, grand axe, demi-côtés. */
export function tightBox(ring: P2[]): { cx: number; cy: number; ux: number; uy: number; hl: number; hw: number } {
  let best = { cx: 0, cy: 0, ux: 1, uy: 0, hl: 0, hw: 0 };
  let area = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (d < 0.5) return;
    let ux = (b[0] - a[0]) / d;
    let uy = (b[1] - a[1]) / d;
    let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, y] of ring) {
      const u = x * ux + y * uy;
      const v = -x * uy + y * ux;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const S = (u1 - u0) * (v1 - v0);
    if (S >= area - 1e-6) return;
    area = S;
    const cu = (u0 + u1) / 2;
    const cv = (v0 + v1) / 2;
    const cx = cu * ux - cv * uy;
    const cy = cu * uy + cv * ux;
    let hl = (u1 - u0) / 2;
    let hw = (v1 - v0) / 2;
    if (hw > hl) {
      [hl, hw] = [hw, hl];
      [ux, uy] = [-uy, ux];
    }
    best = { cx, cy, ux, uy, hl, hw };
  });
  return best;
}

const areaOf = (ring: P2[]) => Math.abs(ring.reduce((a, [x, y], i) => a + x * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * y, 0)) / 2;

/** L'habillage d'un bâtiment d'après son nom, son type et sa taille. */
export function buildingStyle(b: { kind?: string; name?: string; ring: P2[] }): BuildingStyle {
  const kind = b.kind ?? '';
  const name = b.name ?? '';
  if (GRAND_HOTEL.test(name)) return 'hotel';
  if (/church|chapel/.test(kind) || /^[ée]glise/i.test(name)) return 'church';
  if (/industrial|service|garage|hangar|warehouse|shed|roof/.test(kind) || /usine|centrale|garage|atelier/i.test(name)) return 'industrial';
  return areaOf(b.ring) > 420 || /apartments|hotel/.test(kind) ? 'flats' : 'chalet';
}

/** Rentre un contour (sens direct) de `d` mètres ; undefined si la forme ne s'y prête pas. */
function inset(ring: P2[], d: number): P2[] | undefined {
  const n = ring.length;
  const out = ring.map((p, i): P2 => {
    const a = ring[(i + n - 1) % n];
    const b = ring[(i + 1) % n];
    const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1;
    const l2 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    // Normales vers l'intérieur (contour en sens direct : à gauche de la marche).
    const n1: P2 = [-(p[1] - a[1]) / l1, (p[0] - a[0]) / l1];
    const n2: P2 = [-(b[1] - p[1]) / l2, (b[0] - p[0]) / l2];
    const k = 1 + n1[0] * n2[0] + n1[1] * n2[1];
    if (k < 0.3) return [p[0] + n1[0] * d, p[1] + n1[1] * d];
    return [p[0] + ((n1[0] + n2[0]) * d) / k, p[1] + ((n1[1] + n2[1]) * d) / k];
  });
  // Un côté retourné : la forme est trop étroite.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if ((ring[j][0] - ring[i][0]) * (out[j][0] - out[i][0]) + (ring[j][1] - ring[i][1]) * (out[j][1] - out[i][1]) <= 0) return undefined;
  }
  return out;
}

/** Enlève les points en double ou alignés, et met le contour en sens direct. */
function clean(src: P2[]): P2[] {
  let ring = src.filter((p, i) => i === 0 || Math.hypot(p[0] - src[i - 1][0], p[1] - src[i - 1][1]) > 0.4);
  if (ring.length > 3 && Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 0.4) ring.pop();
  ring = ring.filter((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length];
    const b = ring[(i + 1) % ring.length];
    const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
    return Math.abs(cross) > 0.03 * Math.hypot(p[0] - a[0], p[1] - a[1]) * Math.hypot(b[0] - p[0], b[1] - p[1]);
  });
  if (ring.length >= 3 && THREE.ShapeUtils.isClockWise(ring.map(([x, y]) => new THREE.Vector2(x, y)))) ring.reverse();
  return ring;
}

/** Empile des faces colorées (repère du jeu : x, y, altitude). */
class Faces {
  pos: number[] = [];
  col: number[] = [];
  private c = new THREE.Color();
  tri(a: P3, b: P3, c: P3, hex: string): void {
    this.c.set(hex);
    for (const [x, y, z] of [a, b, c]) {
      this.pos.push(x, z, -y);
      this.col.push(this.c.r, this.c.g, this.c.b);
    }
  }
  quad(a: P3, b: P3, c: P3, d: P3, hex: string): void {
    this.tri(a, b, c, hex);
    this.tri(a, c, d, hex);
  }
  /** Un contour plein à l'altitude `z`. */
  cap(ring: P2[], z: number, hex: string): void {
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(ring.map(([x, y]) => new THREE.Vector2(x, y)), []))
      this.tri([...ring[i], z], [...ring[j], z], [...ring[k], z], hex);
  }
  /** Les côtés entre deux contours de même nombre de points. */
  band(low: P2[], z0: number, high: P2[], z1: number, hex: string): void {
    for (let i = 0; i < low.length; i++) {
      const j = (i + 1) % low.length;
      this.quad([...low[i], z0], [...low[j], z0], [...high[j], z1], [...high[i], z1], hex);
    }
  }
  mesh(): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, envMapIntensity: 0.35 }));
    m.castShadow = m.receiveShadow = true;
    return m;
  }
}

const SNOW = '#f4f7fb';
const GLASS = '#31465a';
const FRAME = '#efe9dd';
const WOOD = ['#7d5538', '#8d6242', '#6b4831', '#94704c'];
const PLASTER = ['#e7dcc6', '#dccdb0', '#ece6da', '#d8c6a8'];
const STONE = '#a3937c';

interface WallLook {
  /** Couleurs du bas et du haut des murs, et altitude relative où elles changent (m). */
  base: string;
  wall: string;
  baseHeight: number;
  floor: number;
  /** Écart entre deux fenêtres, et leur taille (m). */
  every: number;
  win: [number, number];
  frame: string;
  balcony?: string;
}

/** Profondeur des murs sous la neige (m) : même vus de loin, où le relief est simplifié. */
const BURIED = 4;
/** Neige du talus, un peu plus sombre que celle des toits : elle se fond dans le sol. */
const BANK = '#dfe6f2';

/**
 * La neige poussée contre les murs : un petit talus qui part du sol et monte sur le mur, tout
 * autour. Le bâtiment est posé dans la neige, sans jour dessous.
 */
function snowBank(w: World, f: Faces, ring: P2[], step: number): void {
  const outer = inset(ring, -0.9);
  if (!outer) return;
  ring.forEach((a, i) => {
    const j = (i + 1) % ring.length;
    const n = Math.max(1, Math.ceil(Math.hypot(ring[j][0] - a[0], ring[j][1] - a[1]) / 2));
    const at = (from: P2, to: P2, t: number, up: number): P3 => {
      const x = from[0] + (to[0] - from[0]) * t;
      const y = from[1] + (to[1] - from[1]) * t;
      return [x, y, meshHeight(w, x, y, step) + up];
    };
    for (let k = 0; k < n; k++) {
      const [t0, t1] = [k / n, (k + 1) / n];
      f.quad(at(outer[i], outer[j], t0, -0.12), at(outer[i], outer[j], t1, -0.12), at(a, ring[j], t1, 0.42), at(a, ring[j], t0, 0.42), BANK);
    }
  });
}

export function buildBuildings(w: World, step: number): THREE.Group {
  const group = new THREE.Group();
  const f = new Faces();
  for (const b of w.buildings) {
    const ring = clean(b.ring);
    if (ring.length < 3) continue;
    const style = buildingStyle(b);
    // Le sol tout le long des murs, tel qu'il est dessiné : pas seulement aux angles.
    const grounds = densify(ring, 2).map(([x, y]) => meshHeight(w, x, y, step));
    const low = Math.min(...grounds) - BURIED;
    const ground = grounds.reduce((a, z) => a + z, 0) / grounds.length;
    const seed = Math.abs(Math.round(ring[0][0] * 7 + ring[0][1] * 13));
    const bx = tightBox(ring);
    const square = areaOf(ring) / Math.max(1, 4 * bx.hl * bx.hw);

    snowBank(w, f, ring, step);
    if (style === 'hotel') {
      hotel(w, f, ring, low, ground, b.height);
      continue;
    }
    const pitched = square > 0.8 && bx.hw < 13 && style !== 'industrial';
    // La hauteur donnée est celle du faîte : les murs s'arrêtent plus bas quand le toit a deux pans.
    const slope = style === 'church' ? 0.85 : style === 'flats' ? 0.42 : 0.5;
    const rise = pitched ? Math.min(b.height * 0.55, bx.hw * slope) : 0;
    const eave = ground + Math.max(2.6, b.height - rise);
    const look: WallLook =
      style === 'industrial'
        ? { base: '#8f979f', wall: '#b9c0c6', baseHeight: 1.1, floor: 3.6, every: 6, win: [2.2, 0.8], frame: '#6e7780' }
        : style === 'church'
          ? { base: STONE, wall: '#cbbfa9', baseHeight: 1, floor: 9, every: 4.5, win: [0.9, 2.6], frame: STONE }
          : style === 'flats'
            ? { base: STONE, wall: PLASTER[seed % 4], baseHeight: 2.6, floor: 2.8, every: 3.3, win: [1.4, 1.35], frame: '#6b4831', balcony: WOOD[seed % 4] }
            : { base: seed % 3 ? STONE : PLASTER[seed % 4], wall: WOOD[seed % 4], baseHeight: 2.5, floor: 2.7, every: 2.9, win: [1.1, 1.1], frame: FRAME };
    walls(w, f, ring, low, ground, eave, look);
    if (pitched) gable(f, bx, eave, rise, { over: style === 'church' ? 0.4 : 0.9, wall: look.wall, fascia: '#4c3526' });
    else {
      // Toit plat : acrotère, puis la couche de neige un peu en retrait.
      const rim = '#5b6168';
      const inner = inset(ring, 0.35);
      f.band(ring, eave, ring, eave + 0.35, rim);
      if (inner) {
        f.band(ring, eave + 0.35, inner, eave + 0.6, SNOW);
        f.cap(inner, eave + 0.6, SNOW);
      } else f.cap(ring, eave + 0.35, SNOW);
    }
    if (style === 'chalet' && pitched) chimney(f, bx, eave + rise, seed);
  }
  if (f.pos.length) group.add(f.mesh());
  return group;
}

/** Les murs, avec leurs fenêtres (et balcons) étage par étage. */
function walls(w: World, f: Faces, ring: P2[], low: number, ground: number, top: number, look: WallLook): void {
  const split = Math.min(top, ground + look.baseHeight);
  f.band(ring, low, ring, split, look.base);
  if (top > split) f.band(ring, split, ring, top, look.wall);
  const floors = Math.max(1, Math.floor((top - ground + 0.2) / look.floor));
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 2.4) return;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    // Vers l'extérieur (contour en sens direct : à droite de la marche).
    const at = (u: number, out: number, z: number): P3 => [a[0] + ux * u + uy * out, a[1] + uy * u - ux * out, z];
    const pane = (u0: number, u1: number, z0: number, z1: number, out: number, hex: string) => f.quad(at(u0, out, z0), at(u1, out, z0), at(u1, out, z1), at(u0, out, z1), hex);
    const n = Math.max(1, Math.floor((len - 0.8) / look.every));
    const [ww, wh] = look.win;
    for (let k = 0; k < floors; k++) {
      const z0 = ground + k * look.floor + (look.floor - wh) * 0.45;
      if (z0 + wh > top - 0.2) break;
      for (let j = 0; j < n; j++) {
        const u = (len * (j + 0.5)) / n;
        const [gx, gy] = at(u, 0, 0);
        if (heightAt(w, gx, gy) > z0 - 0.3) continue;
        pane(u - ww / 2 - 0.12, u + ww / 2 + 0.12, z0 - 0.12, z0 + wh + 0.12, 0.04, look.frame);
        pane(u - ww / 2, u + ww / 2, z0, z0 + wh, 0.07, GLASS);
        pane(u - 0.035, u + 0.035, z0, z0 + wh, 0.09, look.frame);
      }
      // Un balcon filant sur les longues façades, garni de neige.
      if (look.balcony && k > 0 && len > 9) {
        const z = ground + k * look.floor + 0.05;
        const [c, d] = [at(0.6, 0, z), at(len - 0.6, 0, z)];
        const [e, g] = [at(len - 0.6, 1.25, z), at(0.6, 1.25, z)];
        f.quad(c, d, e, g, '#8d8478');
        const up = (p: P3, h: number): P3 => [p[0], p[1], p[2] + h];
        f.quad(g, e, up(e, 0.95), up(g, 0.95), look.balcony);
        f.quad(c, g, up(g, 0.95), up(c, 0.95), look.balcony);
        f.quad(e, d, up(d, 0.95), up(e, 0.95), look.balcony);
        f.quad(up(g, 0.95), up(e, 0.95), up(at(len - 0.6, 1.1, z), 1.05), up(at(0.6, 1.1, z), 1.05), SNOW);
      }
    }
  });
}

/** Un toit à deux pans qui déborde, avec ses pignons et 35 cm de neige. */
function gable(f: Faces, b: ReturnType<typeof tightBox>, eave: number, rise: number, o: { over: number; wall: string; fascia: string }): void {
  const at = (u: number, v: number, z: number): P3 => [b.cx + b.ux * u - b.uy * v, b.cy + b.uy * u + b.ux * v, z];
  const k = rise / b.hw;
  const L = b.hl + o.over;
  const W = b.hw + o.over;
  const edge = eave - o.over * k;
  const thick = 0.18;
  const snow = 0.38;
  for (const s of [-1, 1]) f.tri(at(s * b.hl, -b.hw, eave), at(s * b.hl, b.hw, eave), at(s * b.hl, 0, eave + rise), o.wall);
  for (const s of [-1, 1]) {
    const pan = (dz: number, inner: number, hex: string) =>
      f.quad(at(-L + inner, s * (W - inner), edge + dz + inner * k), at(L - inner, s * (W - inner), edge + dz + inner * k), at(L - inner, 0, eave + rise + dz), at(-L + inner, 0, eave + rise + dz), hex);
    pan(0, 0, o.fascia);
    pan(thick + snow, 0.12, SNOW);
    // Rives : planche de bois, puis tranche de neige.
    f.quad(at(-L, s * W, edge), at(L, s * W, edge), at(L, s * W, edge + thick), at(-L, s * W, edge + thick), o.fascia);
    f.quad(at(-L, s * W, edge + thick), at(L, s * W, edge + thick), at(L - 0.12, s * (W - 0.12), edge + thick + snow + 0.12 * k), at(-L + 0.12, s * (W - 0.12), edge + thick + snow + 0.12 * k), SNOW);
    for (const e of [-1, 1]) {
      f.quad(at(e * L, s * W, edge), at(e * L, 0, eave + rise), at(e * L, 0, eave + rise + thick), at(e * L, s * W, edge + thick), o.fascia);
      f.quad(at(e * L, s * W, edge + thick), at(e * L, 0, eave + rise + thick), at(e * (L - 0.12), 0, eave + rise + thick + snow), at(e * (L - 0.12), s * (W - 0.12), edge + thick + snow + 0.12 * k), SNOW);
    }
  }
}

function chimney(f: Faces, b: ReturnType<typeof tightBox>, ridge: number, seed: number): void {
  const u = b.hl * (seed % 2 ? 0.45 : -0.45);
  const v = b.hw * 0.3;
  const c: P2 = [b.cx + b.ux * u - b.uy * v, b.cy + b.uy * u + b.ux * v];
  const r = 0.4;
  const ring = ([[-r, -r], [r, -r], [r, r], [-r, r]] as P2[]).map(([p, q]): P2 => [c[0] + b.ux * p - b.uy * q, c[1] + b.uy * p + b.ux * q]);
  f.band(ring, ridge - 1.6, ring, ridge + 0.9, STONE);
  f.cap(ring, ridge + 0.9, SNOW);
}

/**
 * Le Grand Hôtel : longue façade de pierre ocre, quatre rangs de hautes fenêtres, corniche
 * claire, puis un grand comble brisé très pentu percé de lucarnes, enneigé au sommet.
 */
function hotel(w: World, f: Faces, ring: P2[], low: number, ground: number, height: number): void {
  const comble = Math.min(7.5, height * 0.36);
  const eave = ground + height - comble;
  const stone = '#b3a084';
  walls(w, f, ring, low, ground, eave, { base: '#8f7e66', wall: stone, baseHeight: 3.4, floor: 3.4, every: 3.2, win: [1.25, 1.95], frame: '#e6dcc6' });
  // Bandeaux de pierre claire entre les étages, et la corniche.
  const strip = (z: number, h: number, out: number, hex: string) => {
    const r = inset(ring, -out);
    if (!r) return;
    f.band(r, z, r, z + h, hex);
    f.band(ring, z + h, r, z + h, SNOW);
    f.band(r, z, ring, z, hex);
  };
  strip(ground + 3.3, 0.3, 0.12, '#d9ccb2');
  strip(eave - 0.45, 0.45, 0.55, '#d9ccb2');
  // Le comble : un brisis d'ardoise pentu, puis un terrasson enneigé.
  const slate = '#4d5560';
  const lower = inset(ring, 1.9);
  if (!lower) {
    f.cap(ring, eave + 0.3, SNOW);
    return;
  }
  const mid = eave + comble * 0.68;
  f.band(ring, eave, lower, mid, slate);
  const upper = inset(lower, 3.2) ?? inset(lower, 1.4);
  f.band(ring, eave + 0.02, inset(ring, 0.35) ?? ring, eave + 0.5, SNOW);
  if (upper) {
    f.band(lower, mid, upper, eave + comble, SNOW);
    f.cap(upper, eave + comble, SNOW);
  } else f.cap(lower, mid, SNOW);
  // Lucarnes régulières dans le brisis.
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 7) return;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    const at = (u: number, deep: number, z: number): P3 => [a[0] + ux * u - uy * deep, a[1] + uy * u + ux * deep, z];
    const n = Math.floor((len - 4) / 4.8);
    for (let j = 0; j < n; j++) {
      const u = 2 + ((len - 4) * (j + 0.5)) / n;
      const h = 0.85;
      const [z0, z1, zr] = [eave + 0.6, eave + 2.6, eave + 3.5];
      f.quad(at(u - h, 0.25, z0), at(u + h, 0.25, z0), at(u + h, 0.25, z1), at(u - h, 0.25, z1), '#e6dcc6');
      f.tri(at(u - h, 0.25, z1), at(u + h, 0.25, z1), at(u, 0.25, zr), '#e6dcc6');
      f.quad(at(u - 0.5, 0.2, z0 + 0.35), at(u + 0.5, 0.2, z0 + 0.35), at(u + 0.5, 0.2, z1 - 0.1), at(u - 0.5, 0.2, z1 - 0.1), GLASS);
      for (const s of [-1, 1]) {
        f.quad(at(u + s * h, 0.25, z0), at(u + s * h, 1.9, z0), at(u + s * h, 1.9, z1), at(u + s * h, 0.25, z1), slate);
        f.quad(at(u + s * (h + 0.2), 0, z1 - 0.15), at(u + s * (h + 0.2), 2.2, z1 - 0.15), at(u, 2.2, zr + 0.15), at(u, 0, zr + 0.15), SNOW);
      }
    }
  });
}
