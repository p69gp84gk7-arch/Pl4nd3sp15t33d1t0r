/**
 * De quoi dessiner une machine en 3D, pièce par pièce : boîtes, tubes, tôles découpées, flexibles.
 *
 * Repère d'une machine : X à droite, Y vers le haut depuis le sol, −Z vers l'avant. Les mesures sont
 * données en `f` (mètres vers l'avant) et `y`.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type FY = [f: number, y: number];
export type Geo = THREE.BufferGeometry;

export const box = (w: number, h: number, d: number, x: number, y: number, f: number, tilt = 0) => new THREE.BoxGeometry(w, h, d).rotateX(tilt).translate(x, y, -f);
/** Un cylindre d'axe gauche-droite. */
export const wheel = (r: number, w: number, x: number, y: number, f: number, segs = 20) => new THREE.CylinderGeometry(r, r, w, segs).rotateZ(Math.PI / 2).translate(x, y, -f);
/** Un tube entre deux points (x, y, f). */
export function bar(a: [number, number, number], b: [number, number, number], r: number, r2 = r, segs = 9): Geo {
  const [p, q] = [new THREE.Vector3(a[0], a[1], -a[2]), new THREE.Vector3(b[0], b[1], -b[2])];
  const d = q.clone().sub(p);
  const g = new THREE.CylinderGeometry(r2, r, d.length(), segs);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
}
export const hose = (pts: [number, number, number][], r = 0.022) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y, f]) => new THREE.Vector3(x, y, -f))), 14, r, 6);

/** Une pièce découpée dans une tôle vue de côté : contour (f, y), trous, de x0 à x1, arêtes adoucies. */
export function side(outline: FY[], x0: number, x1: number, o: { holes?: FY[][]; round?: number } = {}): Geo {
  const shape = new THREE.Shape(outline.map(([f, y]) => new THREE.Vector2(f, y)));
  for (const h of o.holes ?? []) shape.holes.push(new THREE.Path(h.map(([f, y]) => new THREE.Vector2(f, y))));
  const r = o.round ?? 0;
  const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0 - 2 * r, bevelEnabled: r > 0, bevelSize: r, bevelThickness: r, bevelOffset: -r, bevelSegments: 3 });
  // f vers −Z, l'épaisseur vers X.
  return g.rotateY(Math.PI / 2).translate(x0 + r, 0, 0);
}

/** Un contour adouci qui passe près de ces points. */
export function curved(pts: FY[], n = 40, tension = 0.35): FY[] {
  const c = new THREE.CatmullRomCurve3(pts.map(([f, y]) => new THREE.Vector3(f, y, 0)), true, 'catmullrom', tension);
  return c.getPoints(n).slice(0, -1).map((p) => [p.x, p.y]);
}

/** Une surface entre deux lignes de points. */
export function sheet(a: THREE.Vector3[], b: THREE.Vector3[]): Geo {
  const pos: number[] = [];
  for (let i = 1; i < a.length; i++) for (const p of [a[i - 1], b[i - 1], a[i], a[i], b[i - 1], b[i]]) pos.push(p.x, p.y, p.z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.computeVertexNormals();
  return g;
}

export const both = (make: (s: -1 | 1) => Geo[]): Geo[] => [...make(-1), ...make(1)];

export function merged(parts: Geo[], mat: THREE.Material): THREE.Mesh {
  const flat = parts.map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    out.deleteAttribute('uv');
    return out;
  });
  const mesh = new THREE.Mesh(mergeGeometries(flat)!, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/** Une inscription peinte sur la carrosserie. */
export function decal(text: string, color: string, w: number, h: number): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = Math.round((256 * h) / w);
  const c = canvas.getContext('2d');
  if (c) {
    c.fillStyle = color;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `italic 900 ${canvas.height * 0.98}px system-ui, sans-serif`;
    c.fillText(text, 128, canvas.height * 0.54, 250);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -2 }));
}

let halo: THREE.Texture | undefined;
/** Un halo de lumière doux. */
export function glow(): THREE.Texture {
  if (halo) return halo;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  if (x) {
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
  }
  return (halo = new THREE.CanvasTexture(c));
}
