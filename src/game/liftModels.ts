/**
 * Les remontées en 3D, d'après les appareils réels de Superbagnères : télécabine à cabines
 * sombres et gare en pierre, télésiège débrayable six places à gare vitrée habillée de bois,
 * télésièges fixes quatre et trois places, téléskis à perches.
 *
 * Repère local de chaque pièce : la ligne part vers −Z, Y vers le haut, câble montant à droite.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cableAt, carriersAt, type LiftLine, type LiftModel } from './lifts';
import { meshHeight } from './scene';
import { layFoot, mergeFeet, Solids, type Block, type Foot } from './solids';
import { heightAt, roomTaken, type World } from './world';

const GALVA = '#a3abb3';
const STEEL = '#8a949f';
const DARK = '#3d434b';
const BLACK = '#1f2328';
const CONCRETE = '#b9b4aa';
const WOOD = '#8a5f3f';
const DARK_WOOD = '#5a4030';
const GLASS = '#27384a';
const STONE = '#a89a86';
const SNOW = '#f4f7fb';

/** Une pièce et sa couleur ; `open` : elle s'écarte devant le skieur, elle n'arrête personne. */
type Part = [geo: THREE.BufferGeometry, hex: string, open?: 'open'];

/** Ajoute des couleurs par sommet à une géométrie (pour fusionner des pièces de couleurs différentes). */
export function painted(g: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex);
  const n = geo.getAttribute('position').count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

/** Une pièce : une géométrie tournée vers `heading` (0 = nord) puis posée en (x, y, z). */
function placed(g: THREE.BufferGeometry, x: number, y: number, z: number, heading: number, hex: string): THREE.BufferGeometry {
  return painted(placedAt(g, x, y, z, heading), hex);
}

/** Une pièce posée au sol : son pied est prolongé jusque sous la neige, même en pleine pente. */
function planted(w: World, step: number, g: THREE.BufferGeometry, x: number, y: number, z: number, heading: number, hex: string): THREE.BufferGeometry {
  g.computeBoundingBox();
  const foot = g.boundingBox!.min.y;
  const src = g.getAttribute('position');
  const low: boolean[] = [];
  for (let i = 0; i < src.count; i++) low.push(foot < 0.4 && src.getY(i) < foot + 0.01);
  placedAt(g, x, y, z, heading);
  const p = g.getAttribute('position');
  low.forEach((yes, i) => {
    if (yes) p.setY(i, Math.min(p.getY(i), meshHeight(w, p.getX(i), -p.getZ(i), step) - 1.5));
  });
  return painted(g, hex);
}
const placedAt = (g: THREE.BufferGeometry, x: number, y: number, z: number, heading: number) => g.rotateY(-heading).translate(x, z, -y);

const box = (w: number, h: number, d: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const rod = (r1: number, r2: number, h: number, x = 0, y = 0, z = 0, segs = 8) => new THREE.CylinderGeometry(r1, r2, h, segs).translate(x, y, z);
/** Un tube plié qui passe par ces points. */
const tube = (r: number, pts: [number, number, number][], segs = 8, round = 5) =>
  new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.3), segs, r, round);

/** Un volume aux angles coupés, étage par étage : [hauteur, demi-largeur, demi-longueur]. */
function loft(levels: [number, number, number][], cut = 0.28): THREE.BufferGeometry {
  const ring = ([y, x, z]: [number, number, number]) => {
    const c = Math.min(x, z) * cut;
    return [
      [x - c, z], [-x + c, z], [-x, z - c], [-x, -z + c], [-x + c, -z], [x - c, -z], [x, -z + c], [x, z - c],
    ].map(([a, b]) => [a, y, b]);
  };
  const pos: number[] = [];
  const rs = levels.map(ring);
  const tri = (...p: number[][]) => p.forEach((q) => pos.push(...q));
  for (let i = 0; i + 1 < rs.length; i++)
    for (let k = 0; k < 8; k++) {
      const m = (k + 1) % 8;
      tri(rs[i][k], rs[i + 1][k], rs[i + 1][m], rs[i][k], rs[i + 1][m], rs[i][m]);
    }
  for (const [r, up] of [[rs[0], true], [rs[rs.length - 1], false]] as const)
    for (let k = 1; k < 7; k++) up ? tri(r[0], r[k + 1], r[k]) : tri(r[0], r[k], r[k + 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  return g;
}

/** Un profil (dans le plan de face, X et Y) étiré sur toute la longueur `len`, centré. */
function extrude(profile: [number, number][], len: number): THREE.BufferGeometry {
  const s = new THREE.Shape(profile.map(([x, y]) => new THREE.Vector2(x, y)));
  return new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false }).translate(0, 0, -len / 2);
}

// ---------- Sièges, cabines, perches ----------

/** Un télésiège : `seats` places, assises et dossiers séparés, arceau tubulaire et garde-corps relevé. */
function chair(o: { seats: number; pad: string; back: string; frame: string; tube: number; thick: number; high: number }): Part[] {
  const p: Part[] = [];
  const pitch = 0.5;
  const w = o.seats * pitch + 0.08;
  const h = w / 2;
  const r = o.tube;
  // Pince, suspente qui part vers l'arrière, traverse et arceau de chaque côté.
  p.push([box(0.2, 0.24, 0.55), BLACK]);
  p.push([tube(r * 1.3, [[0, 0, 0], [0, -0.35, 0.06], [0, -0.85, 0.4], [0, -1.2, 0.46]], 7), o.frame]);
  for (const s of [-1, 1])
    p.push([
      tube(r, [[0, -1.2, 0.46], [s * h * 0.8, -1.22, 0.46], [s * h, -1.42, 0.44], [s * h, -2.12, 0.36], [s * h, -2.33, 0.22], [s * h, -2.34, -0.24]], 11),
      o.frame,
    ]);
  p.push([box(w, r * 1.6, r * 1.6, 0, -2.35, 0.26), o.frame]);
  for (let i = 0; i < o.seats; i++) {
    const x = (i - (o.seats - 1) / 2) * pitch;
    p.push([box(pitch - 0.05, o.thick, 0.5, x, -2.27, 0), o.pad]);
    p.push([new THREE.BoxGeometry(pitch - 0.05, o.high, o.thick * 0.75).rotateX(0.16).translate(x, -2.18 + o.high / 2, 0.31), o.back]);
  }
  // Garde-corps relevé au-dessus des têtes, avec ses repose-pieds.
  for (const s of [-1, 1]) p.push([tube(r * 0.75, [[s * h, -1.75, 0.38], [s * h * 0.98, -1.3, -0.1], [s * h * 0.96, -1.0, -0.42]], 5, 4), o.frame]);
  p.push([box(w * 0.96, r * 1.4, r * 1.4, 0, -1.0, -0.42), o.frame]);
  for (let i = 0; i < Math.floor(o.seats / 2); i++) {
    const x = (i - (Math.floor(o.seats / 2) - 1) / 2) * pitch * 2;
    p.push([box(0.04, 0.4, 0.04, x, -0.84, -0.6), o.frame]);
    p.push([box(0.5, 0.04, 0.05, x, -0.64, -0.7), BLACK]);
  }
  return p;
}

/** Une cabine dix places : caisse bleu nuit en trapèze arrondi, vitrages hauts, double suspente. */
function cabin(): Part[] {
  const p: Part[] = [];
  const body = '#151d2e';
  const top = -1.15;
  p.push([box(0.26, 0.28, 0.8), BLACK]);
  for (const s of [-1, 1]) p.push([tube(0.045, [[0, -0.1, s * 0.18], [0, -0.5, s * 0.3], [0, -0.9, s * 0.62], [0, top, s * 0.66]], 6), STEEL]);
  p.push([loft([[top + 0.06, 0.62, 0.78], [top - 0.06, 0.78, 0.96], [top - 0.22, 0.86, 1.05]]), '#20293b']);
  p.push([loft([[top - 0.22, 0.86, 1.05], [top - 0.95, 1.0, 1.2], [top - 1.5, 1.02, 1.22]]), '#4d6b87']);
  p.push([loft([[top - 1.5, 1.04, 1.24], [top - 1.95, 0.98, 1.17], [top - 2.2, 0.84, 1.02]]), body]);
  // Montants entre les vitres, portes et porte-skis.
  for (const sx of [-1, 1])
    for (const z of [-0.93, -0.38, 0.38, 0.93]) p.push([tube(0.035, [[sx * 0.87, top - 0.2, z * 0.88], [sx * 1.01, top - 0.95, z], [sx * 1.04, top - 1.52, z]], 3, 4), body]);
  for (const sz of [-1, 1]) for (const x of [-0.75, 0, 0.75]) p.push([tube(0.035, [[x * 0.86, top - 0.2, sz * 1.06], [x, top - 0.95, sz * 1.21], [x, top - 1.52, sz * 1.24]], 3, 4), body]);
  p.push([box(0.14, 0.7, 0.62, 1.1, top - 1.45, 0), '#5b6470']);
  return p;
}

/** Forme de ce qui est accroché au câble en (0, 0, 0), tourné vers −Z. */
export function carrierGeometry(model: LiftModel): THREE.BufferGeometry {
  let p: Part[] = [];
  if (model === 'cabin10') p = cabin();
  else if (model === 'six') p = chair({ seats: 6, pad: '#c8202b', back: '#20242a', frame: '#9aa3ac', tube: 0.034, thick: 0.13, high: 0.68 });
  else if (model === 'quad') p = chair({ seats: 4, pad: '#23272d', back: '#23272d', frame: '#8d96a0', tube: 0.034, thick: 0.12, high: 0.52 });
  else if (model === 'quadOld') p = chair({ seats: 4, pad: '#4a3a30', back: '#4a3a30', frame: '#c3c8cd', tube: 0.024, thick: 0.05, high: 0.4 });
  else if (model === 'triple') p = chair({ seats: 3, pad: '#4a3a30', back: '#4a3a30', frame: '#c3c8cd', tube: 0.024, thick: 0.05, high: 0.4 });
  else if (model === 'platter') {
    // Une perche : enrouleur, tige, et la rondelle qu'on glisse entre les jambes.
    p.push([box(0.14, 0.16, 0.36), BLACK]);
    p.push([rod(0.11, 0.11, 0.36, 0, -0.3, 0, 10), '#d9a514']);
    p.push([tube(0.017, [[0, -0.45, 0], [0, -1.8, 0.03], [0, -2.9, 0.06], [0, -3.12, 0.0]], 6, 4), GALVA]);
    p.push([new THREE.CylinderGeometry(0.13, 0.13, 0.04, 16).rotateX(1.2).translate(0, -3.14, -0.02), BLACK]);
  } else {
    // Fil neige : une simple poignée au ras de la neige.
    p.push([box(0.12, 0.14, 0.3), BLACK]);
    p.push([rod(0.02, 0.02, 0.5, 0, -0.25, 0, 5), DARK]);
    p.push([box(0.4, 0.05, 0.05, 0, -0.5, 0), '#d9a514']);
  }
  return mergeGeometries(p.map(([g, hex]) => painted(g, hex)))!;
}

/** La même silhouette en quelques facettes, pour tout ce qui passe au loin. */
export function farCarrier(model: LiftModel): THREE.BufferGeometry {
  const p: Part[] = [];
  const seats = { six: 6, quad: 4, quadOld: 4, triple: 3 }[model as string];
  if (seats) {
    const w = seats * 0.5;
    const [pad, frame] = model === 'six' ? ['#7d2028', '#9aa3ac'] : model === 'quad' ? ['#23272d', '#8d96a0'] : ['#4a3a30', '#c3c8cd'];
    p.push([box(0.08, 1.2, 0.08, 0, -0.6, 0.25), frame], [box(w, 0.05, 0.05, 0, -1.22, 0.46), frame]);
    for (const s of [-1, 1]) p.push([box(0.05, 1.1, 0.05, (s * w) / 2, -1.78, 0.4), frame]);
    p.push([box(w, 0.1, 0.5, 0, -2.27, 0), pad], [box(w, 0.5, 0.08, 0, -1.92, 0.31), pad]);
  } else if (model === 'cabin10') {
    p.push([box(0.26, 0.28, 0.8), BLACK], [box(0.07, 1, 0.7, 0, -0.65, 0), STEEL]);
    p.push([box(1.6, 0.25, 2, 0, -1.25, 0), '#20293b'], [box(1.95, 1.3, 2.35, 0, -2, 0), '#4d6b87'], [box(2, 0.7, 2.4, 0, -2.98, 0), '#151d2e']);
  } else if (model === 'platter') p.push([box(0.2, 0.45, 0.24, 0, -0.22, 0), '#d9a514'], [box(0.035, 2.7, 0.035, 0, -1.8, 0), GALVA], [box(0.24, 0.14, 0.12, 0, -3.14, 0), BLACK]);
  else return carrierGeometry(model);
  return mergeGeometries(p.map(([g, hex]) => painted(g, hex)))!;
}

/** Hauteur du siège sous le câble (là où s'assoit le skieur). */
export const SEAT_DROP = 2.2;

// ---------- Pylônes ----------

const isDrag = (l: LiftLine) => l.type === 'tbar';

/** Rayon du fût d'un pylône (m). */
const shaftOf = (l: LiftLine): number => (isDrag(l) ? 0.13 : l.model === 'cabin10' || l.model === 'six' ? 0.42 : 0.3);
/** Rayon de ce qu'on heurte au pied d'un pylône : le fût et son matelas (m). */
export const pylonRadius = (l: LiftLine): number => (isDrag(l) ? 0.2 : shaftOf(l) + 0.24);

/** Un pylône tubulaire : fût, matelas de protection, tête en treillis, balanciers de galets, passerelles. */
function pylonParts(h: number, l: LiftLine): Part[] {
  const p: Part[] = [];
  const small = isDrag(l);
  const big = l.model === 'cabin10' || l.model === 'six';
  const side = l.side;
  const r = shaftOf(l);
  p.push([rod(r * 2.2, r * 2.4, 0.5, 0, 0.05, 0, 12), CONCRETE]);
  p.push([rod(r * (big ? 0.72 : 0.85), r * 1.15, h, 0, h / 2, 0, small ? 8 : 14), small ? DARK : GALVA]);
  // Matelas : rouge sur les télésièges, bois et rouge sur le débrayable.
  if (!small) {
    p.push([rod(r + 0.22, r + 0.22, 1.9, 0, 1.15, 0, 12), l.model === 'cabin10' ? '#2b3a55' : '#c22b2b']);
    p.push([rod(r + 0.235, r + 0.235, 0.22, 0, 1.55, 0, 12), '#f2f2f2']);
  }
  const arm = side * 2 + (small ? 0.5 : 1.2);
  if (small) {
    p.push([box(arm, 0.14, 0.14, 0, h + 0.1, 0), DARK]);
  } else if (big) {
    // Tête en treillis : deux membrures et leurs croisillons.
    for (const y of [h + 0.1, h + 0.75]) for (const z of [-0.28, 0.28]) p.push([box(arm, 0.12, 0.12, 0, y, z), GALVA]);
    const n = Math.max(4, Math.round(arm / 0.9));
    for (let i = 0; i < n; i++) {
      const x = -arm / 2 + (arm * (i + 0.5)) / n;
      const len = Math.hypot(arm / n, 0.65);
      for (const z of [-0.28, 0.28])
        p.push([new THREE.BoxGeometry(len, 0.06, 0.06).rotateZ((i % 2 ? -1 : 1) * Math.atan2(0.65, arm / n)).translate(x, h + 0.42, z), GALVA]);
    }
  } else p.push([box(arm, 0.32, 0.34, 0, h + 0.2, 0), GALVA]);
  // Balanciers et galets sous chaque câble ; passerelle avec garde-corps à côté.
  const len = small ? 0.9 : big ? 4.6 : 3;
  const wheels = small ? 2 : big ? 8 : 4;
  for (const s of [-1, 1]) {
    p.push([box(0.12, small ? 0.12 : 0.2, len, s * side, h - 0.12, 0), DARK]);
    for (let k = 0; k < wheels; k++) {
      const wr = small ? 0.11 : 0.17;
      p.push([new THREE.CylinderGeometry(wr, wr, 0.09, 9).rotateZ(Math.PI / 2).translate(s * side + s * 0.09, h - 0.12, -len / 2 + (len * (k + 0.5)) / wheels), BLACK]);
    }
    if (small) continue;
    const x = s * (side + 0.62);
    p.push([box(0.55, 0.05, len + 0.6, x, h - 0.35, 0), DARK]);
    for (const y of [0.25, 0.7]) p.push([box(0.04, 0.04, len + 0.6, x + s * 0.27, h + y - 0.35 + 0.3, 0), STEEL]);
    for (const z of [-len / 2, 0, len / 2]) p.push([box(0.04, 1.0, 0.04, x + s * 0.27, h + 0.15, z), STEEL]);
  }
  if (!small) {
    // Échelle le long du fût, et numéro de pylône (plaque jaune).
    for (const x of [-0.2, 0.2]) p.push([box(0.045, h - 2, 0.045, x, h / 2 + 1, r + 0.16), DARK]);
    for (let y = 2.4; y < h; y += 1.1) p.push([box(0.4, 0.035, 0.035, 0, y, r + 0.16), DARK]);
    p.push([box(0.5, 0.36, 0.04, 0, 3.1, -r - 0.03), '#f0c419']);
  }
  return p;
}

// ---------- Gares ----------

/** La cabane du conducteur : soubassement de pierre, bardage, vitres, toit enneigé qui déborde. */
function hut(x: number, z: number, o: { base?: string; wall?: string; roof?: string; size?: number } = {}): Part[] {
  const s = o.size ?? 3;
  const wall = o.wall ?? WOOD;
  const p: Part[] = [];
  p.push([box(s, 1.1, s, x, 0.55, z), o.base ?? STONE]);
  p.push([box(s - 0.08, 1.7, s - 0.08, x, 1.9, z), wall]);
  // Vitres tournées vers la ligne.
  p.push([box(s - 0.7, 1.0, 0.06, x, 2.0, z - s / 2 + 0.02), GLASS]);
  for (const d of [-1, 1]) p.push([box(0.06, 1.0, s - 1, x + (d * s) / 2 - d * 0.02, 2.0, z), GLASS]);
  p.push([box(0.85, 1.9, 0.06, x - s * 0.18, 1.0, z + s / 2 + 0.01), DARK_WOOD]);
  // Toit à deux pans, avec sa couche de neige.
  const half = s / 2 + 0.55;
  const long = s + 1.1;
  p.push([extrude([[-half, 2.62], [half, 2.62], [half, 2.75], [0, 3.72], [-half, 2.75]], long).translate(x, 0, z), o.roof ?? '#3b3f46']);
  p.push([extrude([[-half, 2.76], [0, 3.73], [half, 2.76], [half, 2.98], [0.25, 3.95], [-0.25, 3.95], [-half, 2.98]], long + 0.06).translate(x, 0, z), SNOW]);
  return p;
}

/** Garde-corps en tube le long de Z. */
function rail(x: number, z0: number, z1: number): Part[] {
  const p: Part[] = [];
  const len = Math.abs(z1 - z0);
  for (const y of [0.55, 1.05]) p.push([box(0.05, 0.05, len, x, y, (z0 + z1) / 2), '#c9ced4']);
  for (let z = Math.min(z0, z1); z <= Math.max(z0, z1) + 0.01; z += 1.6) p.push([box(0.06, 1.05, 0.06, x, 0.52, z), '#c9ced4']);
  return p;
}

/** Une gare. `cabin` : de quel côté est la cabane du conducteur (1 à droite, −1 à gauche, 0 : pas de place). */
function stationParts(l: LiftLine, top: boolean, cabin: -1 | 0 | 1 = 1): Part[] {
  const p: Part[] = [];
  const s = l.side;
  const hs = l.station;
  if (l.model === 'rope') {
    p.push([box(0.8, 0.4, 0.8, 0, 0.1, 0.8), CONCRETE]);
    p.push([rod(0.1, 0.12, hs + 0.5, 0, (hs + 0.5) / 2, 0.8), STEEL]);
    return p;
  }
  if (isDrag(l)) {
    // Téléski : portique treillis, tendeur, et cabane en bois sombre au départ.
    for (const x of [-0.45, 0.45]) p.push([rod(0.07, 0.09, hs + 0.7, x, (hs + 0.7) / 2, 1), DARK]);
    for (let y = 0.6; y < hs; y += 0.8) p.push([new THREE.BoxGeometry(1.1, 0.05, 0.05).rotateZ(Math.round(y / 0.8) % 2 ? 0.7 : -0.7).translate(0, y, 1), DARK]);
    p.push([box(1.6, 0.4, 1.4, 0, 0.1, 1), CONCRETE]);
    p.push([box(s * 2 + 0.5, 0.2, 0.3, 0, hs + 0.45, 1), DARK]);
    if (!top) {
      p.push([box(0.9, 0.7, 1.5, 0, hs + 0.9, 1), '#c9ced4']);
      if (cabin) p.push(...hut(cabin * (s + 3.6), 1.5, { wall: DARK_WOOD, base: DARK_WOOD, size: 2.5 }));
      if (cabin) p.push(...rail(cabin * (s + 1.1), -7, 0));
    }
    return p;
  }
  if (l.model === 'cabin10') {
    // Télécabine : hall en pierre, grandes baies sombres verticales, bandeau vitré bleuté, toit plat enneigé.
    const w = s * 2 + 7;
    const len = 26;
    const z = 7;
    const h = hs + 3.4;
    const wall = (gx: number, gz: number, x: number, zz: number) => p.push([box(gx, h + 5, gz, x, h / 2 - 2.5, zz), STONE]);
    wall(0.8, len, -w / 2, z);
    wall(0.8, len, w / 2, z);
    wall(w, 0.8, 0, z + len / 2);
    for (const d of [-1, 1]) {
      for (let i = 0; i < 6; i++) p.push([box(0.12, h - 2.4, 1.7, d * (w / 2 + 0.4), (h - 2.4) / 2 + 0.6, z - len / 2 + 3 + i * 4), '#1d2430']);
      p.push([box(0.1, 0.9, len - 1.5, d * (w / 2 + 0.42), h - 0.95, z), '#5f86a8']);
    }
    // Fronton au-dessus de l'ouverture par où passent les cabines, et toiture débordante.
    p.push([box(w, 1.9, 0.8, 0, h - 0.95, z - len / 2), STONE]);
    p.push([box(w - 1, 0.8, 0.1, 0, h - 0.95, z - len / 2 - 0.42), '#5f86a8']);
    p.push([box(w + 2.4, 0.45, len + 3, 0, h + 0.2, z - 0.8), '#4a4f55']);
    p.push([box(w + 2.2, 0.45, len + 2.8, 0, h + 0.62, z - 0.8), SNOW]);
    // Quai et mécanique à l'intérieur.
    p.push([box(w - 1, 5, len - 1, 0, -2.2, z), CONCRETE]);
    p.push([box(s * 2 + 1, 0.7, len - 4, 0, hs + 1.3, z), DARK]);
    for (const x of [-s, s]) for (const d of [-6, 2, 9]) p.push([box(0.3, hs + 1, 0.3, x * 0.25, (hs + 1) / 2, z + d), STEEL]);
    return p;
  }
  if (l.model === 'six') {
    // Débrayable six places : capot vitré fumé sur une ceinture de bois, pied central en béton.
    const w = s * 2 + 3.2;
    const len = 21;
    const z = 6;
    const y = hs + 0.55;
    const h = w / 2;
    p.push([extrude([[-h, y - 0.75], [h, y - 0.75], [h + 0.12, y + 0.55], [-h - 0.12, y + 0.55]], len).translate(0, 0, z), WOOD]);
    for (const k of [0.1, -0.25, -0.6]) p.push([box(w + 0.2, 0.05, len + 0.06, 0, y + k + 0.25, z), DARK_WOOD]);
    p.push([extrude([[-h - 0.05, y + 0.55], [h + 0.05, y + 0.55], [h - 0.1, y + 1.7], [h - 0.75, y + 2.35], [-h + 0.75, y + 2.35], [-h + 0.1, y + 1.7]], len - 0.3).translate(0, 0, z), '#2a333d']);
    for (let i = 0; i <= 7; i++) {
      const zz = z - len / 2 + 0.3 + (i * (len - 0.6)) / 7;
      p.push([extrude([[-h - 0.1, y + 0.55], [h + 0.1, y + 0.55], [h - 0.05, y + 1.72], [h - 0.73, y + 2.4], [-h + 0.73, y + 2.4], [-h + 0.05, y + 1.72]], 0.09).translate(0, 0, zz), '#8b949c']);
    }
    p.push([box(w - 1.7, 0.28, len - 0.6, 0, y + 2.52, z), SNOW]);
    p.push([box(1.5, y - 0.7, 3.2, 0, (y - 0.7) / 2, z + 3.5), CONCRETE]);
    for (const x of [-0.7, 0.7]) p.push([rod(0.2, 0.26, y - 0.6, x, (y - 0.6) / 2, z - 7, 10), GALVA]);
    // Quai de neige bordé, portillons, tapis d'embarquement et cabane.
    if (cabin) p.push(...rail(cabin * (h + 1.1), z - 4, z + 9));
    if (!top) for (let i = 0; i < 7; i++) p.push([box(0.08, 1.05, 0.5, s - 1.75 + i * 0.58, 0.6, z + 6.5), '#d23b32', 'open']);
    if (cabin) p.push(...hut(cabin * (h + 3.2), top ? 1 : 4, { size: 3.6 }));
    return p;
  }
  if (l.model === 'quad') {
    // Fixe quatre places récent : motrice carénée sur un pied incliné, tapis d'embarquement orange.
    p.push([box(3, 0.6, 5, 0, 0.1, 3), CONCRETE]);
    p.push([new THREE.BoxGeometry(0.7, hs + 1.6, 0.9).rotateX(0.32).translate(0, (hs + 1.2) / 2, 2.6), GALVA]);
    p.push([box(1.5, 0.9, 6, 0, hs + 0.75, 1), '#6e7780']);
    p.push([loft([[hs + 2.25, 1.0, 2.0], [hs + 1.9, 1.25, 2.4], [hs + 1.2, 1.3, 2.5]]).translate(0, 0, 1.2), top ? '#8b949c' : '#e9ecef']);
    p.push([box(1.6, 0.18, 3.4, 0, hs + 2.34, 1.2), SNOW]);
    if (!top) p.push([box(s * 1.2 + 0.6, 0.12, 5.5, s, 0.3, 3.4), '#f07f1a']);
    if (cabin) p.push(...rail(cabin * (s + 2), 0, 9));
    if (cabin) p.push(...hut(cabin * (s + 4.4), top ? 0 : 3, { size: 3 }));
    return p;
  }
  // Fixe plus ancien : cabine blanche vitrée sur une seule colonne de béton, long train de galets.
  p.push([box(2.6, 0.6, 3.6, 0, 0.1, 1.5), CONCRETE]);
  p.push([box(1.1, hs + 0.7, 1.5, 0, (hs + 0.7) / 2, 1.5), CONCRETE]);
  p.push([box(0.5, 0.45, 9, 0, hs + 0.5, -1), '#6e7780']);
  for (const x of [-s, s]) {
    p.push([box(0.16, 0.22, 5, x, hs + 0.14, -3.6), DARK]);
    p.push([box(s, 0.16, 0.2, x / 2, hs + 0.35, -3.6), DARK]);
    for (let k = 0; k < 7; k++) p.push([new THREE.CylinderGeometry(0.17, 0.17, 0.09, 9).rotateZ(Math.PI / 2).translate(x, hs + 0.14, -5.8 + k * 0.72), BLACK]);
  }
  if (!top) {
    p.push([loft([[hs + 3.1, 1.35, 2.1], [hs + 2.9, 1.5, 2.3], [hs + 0.75, 1.35, 2.0]], 0.16).translate(0, 0, 1.7), '#eceff1']);
    for (const d of [-1, 1]) p.push([box(0.06, 0.85, 2.6, d * 1.45, hs + 2.0, 1.7), GLASS]);
    p.push([box(2.0, 0.85, 0.06, 0, hs + 2.0, -0.52), GLASS]);
    p.push([box(2.8, 0.22, 4.3, 0, hs + 3.2, 1.7), SNOW]);
  }
  if (cabin) p.push(...rail(cabin * (s + 2), 0, 9));
  if (cabin) p.push(...hut(cabin * (s + 4.2), top ? 0 : 3, { base: DARK_WOOD, wall: WOOD, size: 2.9 }));
  return p;
}

const headingAt = (l: LiftLine, i: number): number => {
  const a = l.pts[Math.max(0, i - 1)];
  const b = l.pts[Math.min(l.pts.length - 1, i + 1)];
  return Math.atan2(b[0] - a[0], b[1] - a[1]);
};

/** Les gares d'une remontée : où elles sont posées, vers où elles regardent, et leurs pièces. */
function stations(w: World, l: LiftLine): { x: number; y: number; z: number; heading: number; parts: Part[] }[] {
  return (l.cut ? [true] : [false, true]).map((top) => {
    const i = top ? l.pts.length - 1 : 0;
    const [x, y] = l.pts[i];
    // La gare regarde vers la ligne : en bas vers le haut, en haut vers le bas.
    const h = headingAt(l, i) + (top ? Math.PI : 0);
    // La cabane se met du côté libre ; s'il y a des bâtiments des deux côtés, c'est l'un d'eux qui sert.
    const [ux, uy] = [Math.sin(h), Math.cos(h)];
    const taken = (s: number) => roomTaken(w, x, y, ux, uy, s > 0 ? l.side + 1.5 : -l.side - 8, s > 0 ? l.side + 8 : -l.side - 1.5, -8, 3);
    const cabin = !taken(1) ? 1 : !taken(-1) ? -1 : 0;
    return { x, y, z: heightAt(w, x, y) - 0.2, heading: h, parts: stationParts(l, top, cabin) };
  });
}

/** Une pièce arrête les gens si elle est à leur hauteur : ni sous la neige, ni au-dessus des têtes (m). */
const KNEE = 0.55;
const HEAD = 1.7;

/** Ce qui est en dur dans les gares, d'après les pièces elles-mêmes : le dessin et les chocs vont ensemble. */
export function liftSolids(w: World, lines: LiftLine[]): Solids {
  const blocks: Block[] = [];
  const halls: Block[] = [];
  for (const l of lines) {
    if (l.type === 'carpet') continue;
    for (const s of stations(w, l)) {
      const feet: Foot[] = [];
      let roof = 0;
      for (const [g, , open] of s.parts) {
        g.computeBoundingBox();
        const { min, max } = g.boundingBox!;
        roof = Math.max(roof, max.y);
        if (!open && min.y < HEAD && max.y > KNEE) feet.push({ x0: min.x, x1: max.x, z0: min.z, z1: max.z, low: min.y, top: max.y });
        g.dispose();
      }
      const solid = mergeFeet(feet);
      const lay = (f: Foot) => layFoot(f, s.x, s.y, s.z, s.heading);
      blocks.push(...solid.map(lay));
      if (solid.length) halls.push(lay(solid.reduce((a, f) => ({ x0: Math.min(a.x0, f.x0), x1: Math.max(a.x1, f.x1), z0: Math.min(a.z0, f.z0), z1: Math.max(a.z1, f.z1), low: a.low, top: roof }), { ...solid[0], top: roof })));
    }
  }
  return new Solids(blocks, halls);
}

/** Les remontées fixes : câbles, pylônes, gares (et le tapis des tapis roulants). */
export function buildLifts(w: World, lines: LiftLine[], step: number): THREE.Group {
  const group = new THREE.Group();
  const cable = new THREE.LineBasicMaterial({ color: '#4a525c' });
  const parts: THREE.BufferGeometry[] = [];
  for (const l of lines) {
    if (l.type === 'carpet') {
      // Un tapis roulant : une bande sombre qui suit la neige, avec ses bordures.
      const at = (k: number) => {
        const p = cableAt(l, Math.min(l.length, k), 0);
        const [ax, ay] = [Math.cos(p.heading) * 0.8, -Math.sin(p.heading) * 0.8];
        return { ...p, z: Math.max(...[-1, 0, 1].map((n) => meshHeight(w, p.x + ax * n, p.y + ay * n, step))) };
      };
      const n = Math.max(1, Math.round(l.length / 1.5));
      for (let i = 0; i < n; i++) {
        const [a, b] = [at((l.length * i) / n), at((l.length * (i + 1)) / n)];
        const flat = Math.hypot(b.x - a.x, b.y - a.y);
        const len = Math.hypot(flat, b.z - a.z) + 0.06;
        const lay = (g: THREE.BufferGeometry, hex: string) =>
          parts.push(placed(g.rotateX(Math.atan2(b.z - a.z, flat)), (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, Math.atan2(b.x - a.x, b.y - a.y), hex));
        lay(box(1.2, 0.3, len, 0, 0, 0), i % 2 ? '#2f3640' : '#363e49');
        for (const sx of [-0.72, 0.72]) lay(box(0.22, 0.5, len, sx, 0.02, 0), '#c9ced4');
      }
      continue;
    }
    // Les deux brins du câble (montant et descendant), avec leur flèche entre les pylônes.
    for (const [side, down] of [
      [l.side, false],
      [-l.side, true],
    ] as const) {
      // Le câble passe exactement par ses points d'appui : il repose sur les galets des pylônes.
      const pts = l.dist.map((s) => {
        const p = cableAt(l, s, side, down);
        return new THREE.Vector3(p.x, p.z, -p.y);
      });
      group.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), cable));
    }
    const heading = (i: number) => headingAt(l, i);
    for (const i of l.pylons) {
      const [x, y, cz] = l.pts[i];
      const gz = heightAt(w, x, y);
      for (const [g, hex] of pylonParts(cz - gz, l)) parts.push(planted(w, step, g, x, y, gz, heading(i), hex));
    }
    for (const s of stations(w, l)) for (const [g, hex] of s.parts) parts.push(planted(w, step, g, s.x, s.y, s.z, s.heading, hex));
  }
  if (parts.length) {
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** Les sièges, cabines et perches qui tournent, et les grandes roues des gares. */
export class LiftCarriers {
  readonly group = new THREE.Group();
  /** De près, le modèle complet ; au loin, sa silhouette. */
  private meshes = new Map<LiftModel, [near: THREE.InstancedMesh, far: THREE.InstancedMesh]>();
  private wheels: { mesh: THREE.Mesh; lift: LiftLine; top: boolean }[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private up = new THREE.Vector3(0, 1, 0);

  constructor(private lines: LiftLine[]) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.1, envMapIntensity: 0.9 });
    const moving = lines.filter((l) => l.type !== 'carpet');
    for (const model of new Set(moving.map((l) => l.model))) {
      // Une place en plus pour le siège du joueur.
      const n = moving.filter((l) => l.model === model).reduce((a, l) => a + Math.max(2, Math.round((2 * l.length) / l.spacing)), 0) + 1;
      const both = [carrierGeometry(model), farCarrier(model)].map((g) => new THREE.InstancedMesh(g, mat, n)) as unknown as [THREE.InstancedMesh, THREE.InstancedMesh];
      for (const mesh of both) mesh.frustumCulled = false;
      both[0].castShadow = true;
      this.meshes.set(model, both);
      this.group.add(...both);
    }
    const wheelMat = new THREE.MeshLambertMaterial({ color: '#4b5563' });
    for (const l of moving) {
      for (const top of l.cut ? [true] : [false, true]) {
        const [x, y, z] = top ? l.pts[l.pts.length - 1] : l.pts[0];
        // La roue et ses rayons, pour voir qu'elle tourne.
        const spokes = [0, Math.PI / 3, (2 * Math.PI) / 3].map((a) => new THREE.BoxGeometry(l.side * 2, 0.09, 0.12).rotateY(a));
        const mesh = new THREE.Mesh(mergeGeometries([new THREE.TorusGeometry(l.side, 0.1, 6, 32).rotateX(Math.PI / 2), ...spokes])!, wheelMat);
        mesh.position.set(x, z, -y);
        this.group.add(mesh);
        this.wheels.push({ mesh, lift: l, top });
      }
    }
  }

  /** Le joueur au téléski : la perche part du câble, devant lui, et passe entre ses jambes. */
  private tow(l: LiftLine, s: number, to: THREE.Vector3): void {
    const a = cableAt(l, Math.min(l.length, s + 3.2), l.side);
    const from = this.p.set(a.x, a.z, -a.y);
    const rod = from.clone().sub(to);
    this.q.setFromUnitVectors(this.up, rod.clone().normalize());
    this.m.compose(from, this.q.multiply(new THREE.Quaternion().setFromAxisAngle(this.up, -a.heading)), new THREE.Vector3(1, rod.length() / 3.14, 1));
  }

  /**
   * Place tout au temps `t`. `ride` : le siège du joueur (sur la remontée `lift`, à `s` mètres du
   * bas) ; `thighs` : où la perche d'un téléski le tire ; `eye` : la caméra.
   */
  update(t: number, eye: THREE.Vector3, ride?: { lift: number; s: number }, thighs?: THREE.Vector3): void {
    const count = new Map<THREE.InstancedMesh, number>();
    const add = (mesh: THREE.InstancedMesh) => {
      const i = count.get(mesh) ?? 0;
      if (i >= mesh.instanceMatrix.count) return;
      mesh.setMatrixAt(i, this.m);
      count.set(mesh, i + 1);
    };
    const put = (model: LiftModel, x: number, y: number, z: number, heading: number) => {
      const both = this.meshes.get(model);
      if (!both) return;
      this.q.setFromAxisAngle(this.up, -heading);
      this.m.compose(this.p.set(x, z, -y), this.q, this.one);
      add(both[this.p.distanceToSquared(eye) < 110 ** 2 ? 0 : 1]);
    };
    this.lines.forEach((l, li) => {
      if (l.type === 'carpet') return;
      const mine = ride && ride.lift === li ? cableAt(l, ride.s, l.side) : undefined;
      for (const c of carriersAt(l, t)) {
        // Pas de siège vide juste à côté du joueur.
        if (mine && c.up && Math.abs(c.x - mine.x) + Math.abs(c.y - mine.y) < l.spacing * 0.5) continue;
        put(l.model, c.x, c.y, c.z, c.heading);
      }
      const both = this.meshes.get(l.model);
      if (mine && thighs && l.model === 'platter' && both) {
        this.tow(l, ride!.s, thighs);
        add(both[0]);
      } else if (mine) put(l.model, mine.x, mine.y, mine.z, mine.heading);
    });
    for (const both of this.meshes.values())
      for (const mesh of both) {
        mesh.count = count.get(mesh) ?? 0;
        mesh.instanceMatrix.needsUpdate = true;
      }
    for (const wh of this.wheels) wh.mesh.rotation.y = ((wh.top ? -1 : 1) * (wh.lift.speed * t)) / wh.lift.side;
  }
}
