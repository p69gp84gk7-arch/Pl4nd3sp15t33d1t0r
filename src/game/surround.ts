/**
 * Les montagnes autour de la station : le vrai relief (mesures mondiales, un point tous les 60 m
 * environ) sur une douzaine de kilomètres au-delà du domaine. On ne peut pas y skier : c'est le
 * décor, à la place d'un vide au bout du terrain. Sans réseau, le ciel garde ses montagnes peintes.
 */
import * as THREE from 'three';
import { isNoData } from '../map/ignElevation';
import { terrariumGrid } from '../panorama/terrain';
import { SUN_DIR } from './sky';
import { snowDetail } from './snow';
import { FOREST, heightAt, toCell, worldBbox, type World } from './world';

/** Le relief alentour : grille régulière (ligne 0 au nord), altitudes réelles (m). */
export interface Around {
  west: number;
  north: number;
  cell: number;
  cols: number;
  rows: number;
  h: Float32Array;
}

/** Largeur du décor au-delà du domaine (m), et finesse de la grille chargée. */
const MARGIN = 12000;
const CELL = 90;

export async function loadAround(w: World, signal?: AbortSignal): Promise<Around | undefined> {
  const [W, S, E, N] = worldBbox(w);
  const cols = Math.ceil((E - W + 2 * MARGIN) / CELL);
  const rows = Math.ceil((N - S + 2 * MARGIN) / CELL);
  const a: Around = { west: W - MARGIN, north: N + MARGIN, cell: CELL, cols, rows, h: new Float32Array() };
  try {
    const g = await terrariumGrid(w.frame.toMercator([a.west, a.north - rows * CELL, a.west + cols * CELL, a.north]), cols, rows, 11, signal);
    let bad = 0;
    for (const v of g.h) if (isNoData(v)) bad++;
    if (bad > g.h.length * 0.02) return undefined;
    let last = 1000;
    a.h = g.h.map((v) => (last = isNoData(v) ? last : v));
    return a;
  } catch {
    return undefined;
  }
}

/** Altitude réelle du relief alentour en un point (m). */
export function aroundHeight(a: Around, x: number, y: number): number {
  const fc = Math.max(0, Math.min(a.cols - 1.001, (x - a.west) / a.cell - 0.5));
  const fr = Math.max(0, Math.min(a.rows - 1.001, (a.north - y) / a.cell - 0.5));
  const [c, r] = [Math.floor(fc), Math.floor(fr)];
  const [u, v] = [fc - c, fr - r];
  const at = (i: number, j: number) => a.h[j * a.cols + i];
  return (at(c, r) * (1 - u) + at(c + 1, r) * u) * (1 - v) + (at(c, r + 1) * (1 - u) + at(c + 1, r + 1) * u) * v;
}

/** Repères le long d'un axe : serrés près du domaine, plus larges au loin. */
function ticks(lo: number, hi: number): { t: number; inside: boolean }[] {
  const out: { t: number; inside: boolean }[] = [];
  const far: number[] = [];
  for (let d = 0, k = 45; d < MARGIN - CELL; d += k, k = Math.min(230, k * 1.09)) far.push(d);
  for (const d of [...far].reverse()) out.push({ t: lo - d, inside: false });
  const n = Math.max(2, Math.round((hi - lo) / 60));
  for (let i = 1; i < n; i++) out.push({ t: lo + ((hi - lo) * i) / n, inside: true });
  for (const d of far) out.push({ t: hi + d, inside: false });
  return out;
}

export function buildAround(w: World, a: Around): THREE.Mesh {
  // Un peu à l'intérieur du domaine : le bord du terrain de jeu recouvre la jointure.
  const IN = 30;
  const [W, S, E, N] = worldBbox(w);
  const xs = ticks(W + IN, E - IN);
  const ys = ticks(S + IN, N - IN).reverse();
  const z = (x: number, y: number) => {
    const real = w.base + (aroundHeight(a, x, y) - w.base) * w.relief;
    const ex = Math.max(W + 3, Math.min(E - 3, x));
    const ey = Math.max(S + 3, Math.min(N - 3, y));
    const out = Math.hypot(x - ex, y - ey);
    const t = Math.min(1, out / 700);
    const k = t * t * (3 - 2 * t);
    // Au bord, exactement le relief du jeu (un peu dessous) ; plus loin, le relief mondial.
    return (heightAt(w, ex, ey) - 5) * (1 - k) + real * k;
  };
  const forest = (x: number, y: number) => {
    const [c, r] = toCell(w, Math.max(W + 8, Math.min(E - 8, x)), Math.max(S + 8, Math.min(N - 8, y))).map(Math.round);
    return w.surf[r * w.cols + c] === FOREST;
  };
  // La forêt du bord du domaine se prolonge dans le décor avant de laisser place à la sienne.
  const edge = (x: number, y: number): [wood: number, k: number] => {
    const ex = Math.max(W + 8, Math.min(E - 8, x));
    const ey = Math.max(S + 8, Math.min(N - 8, y));
    let n = 0;
    for (const dx of [-60, 0, 60]) for (const dy of [-60, 0, 60]) n += forest(ex + dx, ey + dy) ? 1 : 0;
    return [n / 9, Math.min(1, Math.hypot(x - ex, y - ey) / 900)];
  };
  const pos = new Float32Array(xs.length * ys.length * 3);
  const wood = new Float32Array(xs.length * ys.length * 2);
  ys.forEach(({ t: y }, j) =>
    xs.forEach(({ t: x }, i) => {
      pos.set([x, z(x, y), -y], (j * xs.length + i) * 3);
      wood.set(edge(x, y), (j * xs.length + i) * 2);
    }),
  );
  const idx: number[] = [];
  for (let j = 0; j + 1 < ys.length; j++)
    for (let i = 0; i + 1 < xs.length; i++) {
      // Rien sous le domaine lui-même.
      if ((xs[i].inside || xs[i + 1].inside) && (ys[j].inside || ys[j + 1].inside)) continue;
      const p = j * xs.length + i;
      idx.push(p, p + xs.length, p + 1, p + 1, p + xs.length, p + xs.length + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('wood', new THREE.BufferAttribute(wood, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, aroundMaterial(w));
  mesh.frustumCulled = false;
  return mesh;
}

/** Neige en haut, forêts sombres sur les versants, rochers dans les parois. */
function aroundMaterial(w: World): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial();
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { detailMap: { value: snowDetail() }, sunDir: { value: SUN_DIR }, scale: { value: new THREE.Vector2(w.base, w.relief) } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 wood;\nvarying vec2 vWood;\nvarying vec3 vAt;\nvarying vec3 vUp;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvAt = transformed;\nvUp = objectNormal;\nvWood = wood;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D detailMap;\nuniform vec3 sunDir;\nuniform vec2 scale;\nvarying vec2 vWood;\nvarying vec3 vAt;\nvarying vec3 vUp;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          vec3 n = normalize(vUp);
          float alt = scale.x + (vAt.y - scale.x) / scale.y;
          vec4 a = texture2D(detailMap, vAt.xz / 900.0);
          vec4 b = texture2D(detailMap, vAt.xz / 210.0);
          // Deux grains tournés l'un par rapport à l'autre : le motif ne se répète pas à l'œil.
          vec2 q = mat2(0.8, 0.6, -0.6, 0.8) * vAt.xz;
          vec4 c = mix(texture2D(detailMap, vAt.xz / 61.0), texture2D(detailMap, q / 43.0), 0.5);
          float grain = a.r * 0.5 + b.r * 0.3 + c.r * 0.2;
          float steep = 1.0 - n.y;
          vec3 snow = vec3(0.93, 0.955, 1.0) * (0.92 + grain * 0.14);
          // Contre le domaine, la même neige que lui : pas de ligne à la jointure.
          snow *= mix(vec3(0.88, 0.92, 0.965), vec3(1.0), smoothstep(0.0, 0.7, vWood.y));
          // La forêt : jusque vers 1 800 m, en taches, avec des arbres enneigés.
          float wood = smoothstep(1950.0, 1650.0, alt + (grain - 0.5) * 700.0) * (1.0 - smoothstep(0.34, 0.5, steep));
          // Clairières, avalanches et prés de fauche ; la lisière est frangée d'arbres isolés.
          vec4 e = mix(texture2D(detailMap, q / 23.0), texture2D(detailMap, vAt.zx / 31.0), 0.5);
          wood *= smoothstep(0.3, 0.46, a.r * 0.55 + b.r * 0.3 + c.r * 0.12 + e.r * 0.1 + 0.02);
          wood = mix(smoothstep(0.25, 0.75, vWood.x + (a.r + b.r - 1.0) * 0.5) * 0.85, wood, smoothstep(0.05, 1.0, vWood.y + (b.r - 0.5) * 0.4));
          vec3 trees = mix(vec3(0.15, 0.23, 0.21), vec3(0.6, 0.68, 0.72), smoothstep(0.3, 0.8, c.r * 0.45 + e.r * 0.55) * 0.75);
          float rock = smoothstep(0.27, 0.44, steep + (b.r - 0.5) * 0.3 + (c.r - 0.5) * 0.24);
          vec3 stone = vec3(0.42, 0.42, 0.44) * (0.7 + c.r * 0.55);
          vec3 col = mix(snow, trees, wood);
          col = mix(col, stone, rock * 0.85);
          float lit = clamp(dot(n, sunDir) * 1.3 - 0.1, 0.0, 1.0);
          diffuseColor.rgb = col * mix(vec3(0.82, 0.91, 1.08), vec3(1.02, 1.0, 0.97), lit);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          // Crêtes et couloirs plus fins que la grille : la lumière les accroche.
          vec2 k = (texture2D(detailMap, vAt.xz / 620.0).gb - 0.5) * 0.9 + (texture2D(detailMap, vAt.xz / 170.0).gb - 0.5) * 0.5;
          normal = normalize(normal + (viewMatrix * vec4(k.x, 0.0, k.y, 0.0)).xyz * (0.35 + smoothstep(0.05, 0.4, 1.0 - vUp.y)));
        }`,
      );
  };
  return mat;
}
