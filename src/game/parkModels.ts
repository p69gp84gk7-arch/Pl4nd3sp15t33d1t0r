/** Le dessin des snowparks : kicks de neige taillés net, box colorés, fanions et portique d'entrée. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { painted } from './liftModels';
import { bank, boxTop, kickProfile, moduleLength, moduleSnow, placed, type Box, type Kick, type Park, type ParkModule } from './park';
import { meshHeight } from './scene';
import type { World } from './world';

/** Couleurs des box, tour à tour, et de chaque taille de kick. */
const BOX_COLORS = ['#ff6f00', '#1f6fd1', '#c2185b'];
const SIZE_COLORS: Record<Kick['size'], string> = { S: '#2e9e4f', M: '#1f6fd1', L: '#d62828' };
/** Le bleu des traits de repère, pulvérisés sur la neige. */
const DYE = '#2f74e0';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export function buildParkModels(w: World, step: number): THREE.Group {
  const group = new THREE.Group();
  const solid: THREE.BufferGeometry[] = [];
  // Les portiques à part : ils sont repliés pendant le damage.
  const gates = new THREE.Group();
  const masts: THREE.BufferGeometry[] = [];
  gates.name = 'gates';
  const ground = (x: number, y: number) => meshHeight(w, x, y, step);
  for (const p of w.parks) {
    let n = 0;
    for (const m of p.modules) group.add(...moduleModel(m, p.name, m.type === 'box' ? n++ : 0, ground, solid));
    gates.add(gate(p, ground, masts));
  }
  if (solid.length) group.add(solidMesh(solid));
  if (masts.length) gates.add(solidMesh(masts));
  group.add(gates);
  return group;
}

/** Tout ce qui est en couleurs unies (fanions, tubes, mâts), réuni en une seule forme. */
function solidMesh(solid: THREE.BufferGeometry[]): THREE.Mesh {
  const flat = solid.map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    out.deleteAttribute('uv');
    return out;
  });
  const mesh = new THREE.Mesh(mergeGeometries(flat)!, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide }));
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Un module et ce qui l'accompagne ; ses pièces unies vont dans `solid`. */
function moduleModel(m: ParkModule, park: string, n: number, ground: (x: number, y: number) => number, solid: THREE.BufferGeometry[]): THREE.Object3D[] {
  const snow = new THREE.Mesh(snowShape(m, ground), new THREE.MeshLambertMaterial({ map: snowPaint(m) }));
  snow.castShadow = snow.receiveShadow = true;
  if (m.type === 'kick') {
    // Un fanion de chaque côté de la lèvre : on la voit de loin.
    for (const side of [-1, 1]) solid.push(...flag(...placed(m, m.ramp - 0.2, side * (m.half + bank(m.lip) + 0.5)), m.dir, ground, SIZE_COLORS[m.size]));
    return [snow, sizeBoard(m, ground, solid)];
  }
  const color = BOX_COLORS[n % BOX_COLORS.length];
  const top = new THREE.Mesh(boxSheet(m), new THREE.MeshStandardMaterial({ map: sheetPaint(color, park, m.len), roughness: 0.32, metalness: 0 }));
  top.castShadow = top.receiveShadow = true;
  solid.push(...boxFrame(m, ground, color));
  return [snow, top];
}

/** Un box seul : celui que la dameuse déplace. */
export function boxModel(m: Box, park: string, ground: (x: number, y: number) => number): THREE.Group {
  const solid: THREE.BufferGeometry[] = [];
  return new THREE.Group().add(...moduleModel(m, park, 0, ground, solid), solidMesh(solid));
}

/** Une bande de surface entre des rangées de points (chacune de gauche à droite). */
function strip(rows: { p: THREE.Vector3; uv: [number, number] }[][]): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const n = rows[0].length;
  rows.forEach((row, r) => {
    for (const c of row) {
      pos.push(c.p.x, c.p.y, c.p.z);
      uv.push(...c.uv);
    }
    if (!r) return;
    for (let i = 1; i < n; i++) {
      const [a, b, c, d] = [(r - 1) * n + i - 1, (r - 1) * n + i, r * n + i - 1, r * n + i];
      idx.push(a, b, c, b, d, c);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Demi-largeur au pied des talus, au plus haut du module (m). */
const reach = (m: ParkModule) => m.half + bank(m.type === 'kick' ? m.lip : m.height);
const snowLength = (m: ParkModule) => (m.type === 'kick' ? moduleLength(m) : m.ramp);

/**
 * La neige d'un module : rampe, marche nette sous la lèvre, table et réception, talus sur les côtés.
 * `grow` (0 à 1) : une bosse qui sort de terre.
 */
export function snowShape(m: ParkModule, ground: (x: number, y: number) => number, grow = 1): THREE.BufferGeometry {
  const total = snowLength(m);
  const wide = reach(m);
  const height = (u: number) => (m.type === 'kick' ? kickProfile(m, u) : moduleSnow(m, u, 0));
  const row = (u: number, from = u) => {
    const h = height(from);
    const b = bank(h);
    const across = [-1, -0.8, -0.6, -0.4, -0.2, 0].map((t) => -m.half + t * b);
    for (let i = 1; i < 8; i++) across.push(-m.half + (2 * m.half * i) / 8);
    across.push(...[0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => m.half + t * b));
    return across.map((v, i) => {
      const [x, y] = placed(m, u, v);
      // Le pied des talus et les deux bouts s'enfoncent un peu : aucune fente avec la piste.
      const rim = i === 0 || i === across.length - 1 || u <= 0 || (m.type === 'kick' && u >= total);
      return { p: V(x, ground(x, y) + moduleSnow(m, from, v) * grow - (rim ? 0.12 : -0.015), -y), uv: [(v + wide) / (2 * wide), u / total] as [number, number] };
    });
  };
  const ticks = (a: number, b: number, d: number) => {
    const n = Math.max(1, Math.ceil((b - a) / d));
    return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  };
  if (m.type === 'box') return strip(ticks(0, m.ramp, 0.3).map((u) => row(u)));
  const after = m.ramp + 1e-4;
  return mergeGeometries([
    strip(ticks(0, m.ramp, 0.45).map((u) => row(u))),
    strip([row(m.ramp), row(after)]),
    strip([row(after), ...ticks(m.ramp, m.ramp + m.table, 0.8).slice(1).map((u) => row(u)), ...ticks(m.ramp + m.table, total, 0.5).slice(1).map((u) => row(u))]),
  ])!;
}

/** Les textures dessinées, gardées : les mêmes modules reviennent à chaque préparation du domaine. */
function canvasTexture(wd: number, ht: number, draw: (c: CanvasRenderingContext2D) => void): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = wd;
  canvas.height = ht;
  const c = canvas.getContext('2d');
  if (c) draw(c);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** La neige d'un module vue de dessus : damée à la main, avec les traits bleus de repère. */
export function snowPaint(m: ParkModule): THREE.Texture {
  const total = snowLength(m);
  const wide = reach(m);
  const [W, H] = [256, Math.min(1024, Math.max(128, Math.round(total * 32)))];
  return canvasTexture(W, H, (c) => {
    const px = (v: number) => ((v + wide) / (2 * wide)) * W;
    // Le haut de l'image est la fin du module.
    const py = (u: number) => H - (u / total) * H;
    c.fillStyle = '#f6f9ff';
    c.fillRect(0, 0, W, H);
    // Le râteau laisse de fines rainures dans le sens de la glisse.
    for (let x = 0; x < W; x += 4) {
      c.fillStyle = x % 8 ? 'rgba(190,208,235,0.16)' : 'rgba(255,255,255,0.5)';
      c.fillRect(x, 0, 2, H);
    }
    // Les talus, un peu plus gris : la neige y est tassée à la pelle.
    c.fillStyle = 'rgba(176,196,226,0.22)';
    c.fillRect(0, 0, px(-m.half), H);
    c.fillRect(px(m.half), 0, W, H);
    const line = (u: number, size: number, alpha: number) => {
      c.globalAlpha = alpha;
      c.fillStyle = DYE;
      c.fillRect(px(-m.half), py(u + size), px(m.half) - px(-m.half), Math.max(2, py(u) - py(u + size)));
    };
    const edge = (from: number, to: number, alpha: number) => {
      c.globalAlpha = alpha;
      c.fillStyle = DYE;
      for (const s of [-1, 1]) c.fillRect(px(s * (m.half - 0.12)) - 2, py(to), 4, py(from) - py(to));
    };
    if (m.type === 'kick') {
      edge(0.4, m.ramp, 0.55);
      line(m.ramp - 0.32, 0.32, 0.85);
      // La fin de la table, puis des repères dans la réception.
      line(m.ramp + m.table - 0.15, 0.3, 0.7);
      for (const t of [0.3, 0.55, 0.8]) line(m.ramp + m.table + m.land * t, 0.14, 0.32);
    } else edge(0.2, m.ramp, 0.5);
    c.globalAlpha = 1;
  });
}

/** Le dessus d'un box : une plaque lisse qui suit sa forme. */
function boxSheet(b: Box): THREE.BufferGeometry {
  const rows = [];
  const n = b.arch ? 14 : 6;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    rows.push(
      [-1, 1].map((s) => {
        const [x, y] = placed(b, b.ramp + b.len * t, s * b.half);
        return { p: V(x, boxTop(b, t), -y), uv: [s < 0 ? 0 : 1, t] as [number, number] };
      }),
    );
  }
  return strip(rows);
}

function sheetPaint(color: string, name: string, len: number): THREE.Texture {
  const [W, H] = [128, 1024];
  return canvasTexture(W, H, (c) => {
    c.fillStyle = color;
    c.fillRect(0, 0, W, H);
    // Des chevrons clairs qui montrent le sens, et le nom du snowpark au milieu.
    c.strokeStyle = 'rgba(255,255,255,0.8)';
    c.lineWidth = 13;
    for (const y of [70, 130, 190, H - 190, H - 130, H - 70]) {
      c.beginPath();
      c.moveTo(14, y + 24);
      c.lineTo(W / 2, y - 24);
      c.lineTo(W - 14, y + 24);
      c.stroke();
    }
    c.save();
    c.translate(W / 2, H / 2);
    c.rotate(-Math.PI / 2);
    // Un mètre en long vaut H / len pixels, un mètre en travers W / 1,2 : on rend aux lettres leur forme.
    c.scale(H / len / (W / 1.2), 1);
    c.fillStyle = '#ffffff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '800 62px system-ui, sans-serif';
    const text = name.replace(/^snow ?park /i, '').toUpperCase();
    const most = (520 * (W / 1.2)) / (H / len);
    c.fillText(text, 0, 4, most);
    c.restore();
    // De fines rayures laissées par les carres.
    c.strokeStyle = 'rgba(0,0,0,0.07)';
    c.lineWidth = 1;
    for (let i = 0; i < 40; i++) {
      const x = (i * 53) % W;
      const y = (i * 197) % H;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + ((i * 7) % 9) - 4, y + 60 + ((i * 31) % 90));
      c.stroke();
    }
  });
}

/** Les côtés d'un box, ses deux bouts, ses tubes d'acier et ses pieds. */
function boxFrame(b: Box, ground: (x: number, y: number) => number, color: string): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const n = b.arch ? 12 : 4;
  const point = (t: number, s: number, drop = 0) => {
    const [x, y] = placed(b, b.ramp + b.len * t, s);
    return V(x, boxTop(b, t) - drop, -y);
  };
  const foot = (t: number, s: number) => {
    const [x, y] = placed(b, b.ramp + b.len * t, s);
    return V(x, Math.min(ground(x, y) - 0.1, boxTop(b, t) - 0.2), -y);
  };
  const band = (rows: [THREE.Vector3, THREE.Vector3][], hex: string) => out.push(painted(strip(rows.map((r) => r.map((p) => ({ p, uv: [0, 0] as [number, number] })))), hex));
  for (const s of [-1, 1]) {
    const side: [THREE.Vector3, THREE.Vector3][] = [];
    const white: [THREE.Vector3, THREE.Vector3][] = [];
    const rail: THREE.Vector3[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      side.push(s < 0 ? [foot(t, s * b.half), point(t, s * b.half)] : [point(t, s * b.half), foot(t, s * b.half)]);
      const o = s * (b.half + 0.006);
      white.push(s < 0 ? [point(t, o, 0.2), point(t, o, 0.12)] : [point(t, o, 0.12), point(t, o, 0.2)]);
      rail.push(point(t, s * (b.half - 0.005), 0.01));
    }
    band(side, color);
    band(white, '#ffffff');
    out.push(painted(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rail), n * 2, 0.035, 7), '#9aa5b1'));
  }
  for (const t of [0, 1]) band([[foot(t, -b.half), foot(t, b.half)], [point(t, -b.half), point(t, b.half)]], '#3a4350');
  return out;
}

/** Un fanion souple planté dans la neige. */
function flag(x: number, y: number, dir: number, ground: (x: number, y: number) => number, hex: string): THREE.BufferGeometry[] {
  const z = ground(x, y);
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.55);
  shape.lineTo(0, 2.25);
  shape.quadraticCurveTo(0.14, 2.5, 0.4, 2.42);
  shape.quadraticCurveTo(0.62, 2.2, 0.5, 1.7);
  shape.quadraticCurveTo(0.36, 1.05, 0, 0.55);
  const place = (g: THREE.BufferGeometry) => g.rotateY(-dir).translate(x, z, -y);
  return [painted(place(new THREE.CylinderGeometry(0.018, 0.028, 2.9, 6).translate(0, 1.05, 0)), '#dfe5ec'), painted(place(new THREE.ShapeGeometry(shape, 6)), hex)];
}

/** Un texte sur un panneau, lisible des deux côtés. */
function board(text: string, hex: string, wd: number, ht: number): THREE.Group {
  const k = 512 / wd;
  const map = canvasTexture(512, Math.round(ht * k), (c) => {
    const [W, H] = [512, Math.round(ht * k)];
    c.fillStyle = hex;
    c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(255,255,255,0.85)';
    c.lineWidth = Math.max(4, H * 0.05);
    c.strokeRect(H * 0.08, H * 0.08, W - H * 0.16, H - H * 0.16);
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    let px = H * 0.62;
    do c.font = `800 ${px}px system-ui, sans-serif`;
    while (c.measureText(text).width > W * 0.86 && (px -= 2) > 10);
    c.fillText(text, W / 2, H * 0.53);
  });
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ map });
  for (const back of [0, Math.PI]) {
    const face = new THREE.Mesh(new THREE.PlaneGeometry(wd, ht), mat);
    face.rotation.y = back;
    face.position.z = back ? -0.03 : 0.03;
    g.add(face);
  }
  return g;
}

/** Avant chaque kick, à gauche : sa taille (S, M ou L). */
function sizeBoard(k: Kick, ground: (x: number, y: number) => number, solid: THREE.BufferGeometry[]): THREE.Group {
  const [x, y] = placed(k, -2.5, -(k.half + bank(k.lip) + 0.6));
  const z = ground(x, y);
  const g = board(k.size, SIZE_COLORS[k.size], 0.72, 0.72);
  // Tourné vers celui qui arrive d'en haut.
  g.position.set(x, z + 1.5, -y);
  g.rotation.y = -k.dir;
  solid.push(painted(new THREE.CylinderGeometry(0.03, 0.035, 2, 7).translate(x, z + 0.85, -y), '#6b4a31'), painted(new THREE.BoxGeometry(0.8, 0.8, 0.045).rotateY(-k.dir).translate(x, z + 1.5, -y), '#ffffff'));
  return g;
}

/** Distance entre les deux mâts du portique et l'axe, et distance au départ (m). */
export const GATE = { half: 4.6, along: 9 };

/** Où sont les deux mâts du portique. */
export function gatePosts(p: Park): [number, number][] {
  const i = Math.min(p.path.length - 2, Math.round(GATE.along / 3));
  const [a, b] = [p.path[i], p.path[i + 1]];
  const at = { x: a[0], y: a[1], dir: Math.atan2(b[0] - a[0], b[1] - a[1]) };
  return [placed(at, 0, -GATE.half), placed(at, 0, GATE.half)];
}

/** Le portique d'entrée : deux mâts et une banderole au nom du snowpark. */
function gate(p: Park, ground: (x: number, y: number) => number, solid: THREE.BufferGeometry[]): THREE.Group {
  const [l, r] = gatePosts(p);
  const z = Math.max(ground(...l), ground(...r)) + 4.1;
  for (const [x, y] of [l, r]) {
    const g = ground(x, y);
    solid.push(painted(new THREE.CylinderGeometry(0.06, 0.09, z - g + 0.9, 9).translate(x, (z + g) / 2, -y), '#dfe5ec'), painted(new THREE.CylinderGeometry(0.2, 0.32, 0.5, 10).translate(x, g + 0.12, -y), '#ff6f00'));
  }
  const g = board(p.name.toUpperCase(), '#ff6f00', GATE.half * 2 - 0.3, 1.05);
  g.position.set((l[0] + r[0]) / 2, z - 0.25, -(l[1] + r[1]) / 2);
  g.rotation.y = -Math.atan2(r[0] - l[0], r[1] - l[1]) + Math.PI / 2;
  return g;
}
