/**
 * Arbres en 3D à leur vraie hauteur, d'après le LiDAR HD de l'IGN.
 *
 * Pour chaque morceau de carte (tuile d'environ 450 m de côté) :
 * 1. on télécharge la hauteur de la végétation (MNH) et l'altitude du sol (MNT) ;
 * 2. on repère les arbres : un sommet local de la végétation de plus de 3 m ;
 * 3. on écarte les « faux arbres » : sommets posés sur un bâtiment d'après les
 *    classes LiDAR de l'IGN ou les contours des bâtiments d'OpenStreetMap ;
 * 4. on dessine un cône par arbre avec three.js, posé sur le relief.
 */
import maplibregl, { type CustomLayerInterface, type CustomRenderMethodInput, type Map as MlMap } from 'maplibre-gl';
import * as THREE from 'three';
import type { Geometry, Position } from 'geojson';
import { ELEVATION_LAYERS, fetchGrid, isNoData, lngLatToTile, tileBounds3857 } from './ignElevation';
import { fetchClassGrid, looksLikeVegetation } from './lidarClass';
import { renderScene, sharedRenderer } from './threeShared';

export interface Tree {
  /** Position dans la grille (colonne, ligne), en pixels. */
  col: number;
  row: number;
  /** Hauteur de l'arbre en mètres. */
  height: number;
}

export interface DetectOptions {
  /** Taille d'un pixel en mètres. */
  metersPerPx: number;
  /** Hauteur minimale d'un arbre (m). */
  minHeight?: number;
  /** Nombre maximal d'arbres gardés (les plus hauts d'abord). */
  max?: number;
}

/**
 * Repère les arbres dans une grille de hauteurs de végétation :
 * un pixel est un arbre s'il est le plus haut de son voisinage
 * (voisinage d'autant plus large que l'arbre est grand, comme sa couronne).
 */
export function detectTrees(canopy: Float32Array, size: number, opts: DetectOptions): Tree[] {
  const minHeight = opts.minHeight ?? 3;
  const trees: Tree[] = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const i = row * size + col;
      const h = canopy[i];
      if (!(h >= minHeight) || isNoData(h)) continue;
      const r = Math.max(1, Math.min(5, Math.round((0.8 + 0.07 * h) / opts.metersPerPx)));
      let isTop = true;
      for (let dy = -r; dy <= r && isTop; dy++) {
        const y = row + dy;
        if (y < 0 || y >= size) continue;
        for (let dx = -r; dx <= r; dx++) {
          const x = col + dx;
          if (x < 0 || x >= size || (dx === 0 && dy === 0) || dx * dx + dy * dy > r * r) continue;
          const j = y * size + x;
          const v = canopy[j];
          // En cas d'égalité, seul le premier pixel (dans l'ordre de lecture) compte.
          if (v > h || (v === h && j < i)) {
            isTop = false;
            break;
          }
        }
      }
      if (isTop) trees.push({ col, row, height: h });
    }
  }
  if (opts.max && trees.length > opts.max) {
    trees.sort((a, b) => b.height - a.height);
    trees.length = opts.max;
  }
  return trees;
}

/** Rayon de la couronne (m) selon la hauteur de l'arbre. */
export const crownRadius = (h: number): number => Math.min(5, Math.max(1, 0.9 + 0.11 * h));

const TILE_ZOOM = 16;
const GRID = 512;
const MAX_TILES_IN_VIEW = 36;
const MAX_CACHED_TILES = 120;
export const TREES_MIN_ZOOM = 14.5;

interface TreeTile {
  key: string;
  /** Pour chaque arbre : x, y (unités Mercator), altitude du sol, hauteur. */
  data: Float64Array;
  mesh?: THREE.InstancedMesh;
  /** Nombre d'arbres réellement dessinés (hors bâtiments). */
  shown?: number;
}

/** Contour d'un bâtiment en coordonnées Mercator de MapLibre (0 à 1). */
interface Footprint {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  ring: [number, number][];
}

const toMercator = ([lng, lat]: Position): [number, number] => {
  const c = maplibregl.MercatorCoordinate.fromLngLat({ lng, lat });
  return [c.x, c.y];
};

/** Contours extérieurs des bâtiments (polygones et multipolygones). */
export function footprintsOf(geometries: Geometry[]): Footprint[] {
  const out: Footprint[] = [];
  const addRing = (ring: Position[]) => {
    const pts = ring.map(toMercator);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    out.push({ minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys), ring: pts });
  };
  for (const g of geometries) {
    if (g.type === 'Polygon' && g.coordinates[0]) addRing(g.coordinates[0]);
    else if (g.type === 'MultiPolygon') for (const poly of g.coordinates) if (poly[0]) addRing(poly[0]);
  }
  return out;
}

function distToSegment(px: number, py: number, [ax, ay]: [number, number], [bx, by]: [number, number]): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Vrai si le point est dans un bâtiment ou à moins de `margin` de son contour. */
export function insideFootprint(fp: Footprint, x: number, y: number, margin: number): boolean {
  if (x < fp.minX - margin || x > fp.maxX + margin || y < fp.minY - margin || y > fp.maxY + margin) return false;
  const r = fp.ring;
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i];
    const [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    if (margin > 0 && distToSegment(x, y, r[i], r[j]) < margin) return true;
  }
  return inside;
}

export type TreeSeason = 'winter' | 'summer';

const SEASON_COLORS: Record<TreeSeason, [string, string]> = {
  // [couleur sombre, couleur claire] : chaque arbre prend une teinte entre les deux.
  summer: ['#264a26', '#4f7d3a'],
  winter: ['#2c4436', '#6f8a7a'],
};

/** Couche MapLibre « personnalisée » qui dessine les arbres avec three.js. */
export class Trees3DLayer implements CustomLayerInterface {
  readonly id = 'trees-3d';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map?: MlMap;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private geometry: THREE.BufferGeometry;
  private material = new THREE.MeshLambertMaterial({ color: '#ffffff' });
  private tiles = new Map<string, TreeTile>();
  private loading = new Set<string>();
  private exaggeration = 1;
  private season: TreeSeason = 'winter';
  private enabled = false;
  /** Point de référence des coordonnées (évite les erreurs d'arrondi loin de l'origine). */
  private origin?: maplibregl.MercatorCoordinate;
  private meterScale = 1;
  private footprints: Footprint[] = [];
  private footprintsKey = '';
  private moveHandler = () => this.update();
  onStatus?: (msg: string) => void;

  constructor() {
    // Un cône à 7 faces : la couronne, posée un peu au-dessus du sol (le tronc).
    const cone = new THREE.ConeGeometry(1, 0.85, 7);
    cone.rotateX(Math.PI / 2); // la pointe vers le haut (axe z)
    cone.translate(0, 0, 0.15 + 0.425);
    this.geometry = cone;
    this.scene.add(new THREE.AmbientLight('#ffffff', 1.4));
    const sun = new THREE.DirectionalLight('#ffffff', 1.6);
    sun.position.set(-1, 1, 2); // soleil au nord-ouest, comme l'ombrage IGN
    this.scene.add(sun);
  }

  onAdd(map: MlMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    this.renderer = sharedRenderer(map, gl);
    map.on('moveend', this.moveHandler);
    this.update();
  }

  onRemove(): void {
    this.map?.off('moveend', this.moveHandler);
    for (const t of this.tiles.values()) t.mesh?.dispose();
    this.tiles.clear();
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) this.update();
    this.map?.triggerRepaint();
  }

  setExaggeration(value: number): void {
    this.exaggeration = value;
    for (const t of this.tiles.values()) this.fillMesh(t);
    this.map?.triggerRepaint();
  }

  /** Contours des bâtiments : aucun arbre n'y est dessiné. */
  setBuildings(geometries: Geometry[]): void {
    const key = JSON.stringify(geometries);
    if (key === this.footprintsKey) return; // rien n'a changé : on évite de tout recalculer
    this.footprintsKey = key;
    this.footprints = footprintsOf(geometries);
    for (const t of this.tiles.values()) this.fillMesh(t);
    this.map?.triggerRepaint();
  }

  setSeason(season: TreeSeason): void {
    this.season = season;
    for (const t of this.tiles.values()) this.fillMesh(t);
    this.map?.triggerRepaint();
  }

  /** Charge les arbres des tuiles visibles qui manquent. */
  private update(): void {
    const map = this.map;
    if (!map || !this.enabled || map.getZoom() < TREES_MIN_ZOOM) {
      this.onStatus?.('');
      return;
    }
    const c = map.getCenter();
    const b = map.getBounds();
    const [x0, y0] = lngLatToTile(Math.max(b.getWest(), -180), Math.min(b.getNorth(), 85), TILE_ZOOM);
    const [x1, y1] = lngLatToTile(Math.min(b.getEast(), 180), Math.max(b.getSouth(), -85), TILE_ZOOM);
    const [cx, cy] = lngLatToTile(c.lng, c.lat, TILE_ZOOM);
    const wanted: [number, number][] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) wanted.push([x, y]);
    // En vue inclinée, la zone visible est immense : on garde les tuiles proches du centre.
    wanted.sort((a, b2) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b2[0] - cx, b2[1] - cy));
    const todo = wanted.slice(0, MAX_TILES_IN_VIEW).filter(([x, y]) => {
      const key = `${x}/${y}`;
      return !this.tiles.has(key) && !this.loading.has(key);
    });
    void this.loadTiles(todo);
  }

  private async loadTiles(list: [number, number][]): Promise<void> {
    const queue = [...list];
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [x, y] = next;
        const key = `${x}/${y}`;
        this.loading.add(key);
        this.onStatus?.(`Arbres 3D : chargement (${this.loading.size + queue.length} zones restantes)…`);
        try {
          const tile = await this.loadTile(x, y);
          this.tiles.set(key, tile);
          this.fillMesh(tile);
          this.evict();
          this.map?.triggerRepaint();
        } catch {
          // Zone sans données (hors France, réseau…) : on n'insiste pas.
          this.tiles.set(key, { key, data: new Float64Array(0) });
        } finally {
          this.loading.delete(key);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (this.loading.size === 0) this.onStatus?.(`Arbres 3D : ${this.countTrees().toLocaleString('fr-FR')} arbres affichés`);
  }

  private async loadTile(x: number, y: number): Promise<TreeTile> {
    const bbox = tileBounds3857(TILE_ZOOM, x, y);
    const [canopy, ground, classes] = await Promise.all([
      fetchGrid(ELEVATION_LAYERS.canopy, bbox, GRID),
      fetchGrid(ELEVATION_LAYERS.terrain, bbox, GRID),
      fetchClassGrid(TILE_ZOOM, x, y, GRID).catch(() => null),
    ]);
    const mercSize = bbox[2] - bbox[0];
    const lat = (Math.atan(Math.sinh((bbox[1] + bbox[3]) / 2 / 6378137)) * 180) / Math.PI;
    const metersPerPx = (mercSize / GRID) * Math.cos((lat * Math.PI) / 180);
    // Les sommets posés sur un toit, un pylône… ne sont pas des arbres.
    const trees = detectTrees(canopy, GRID, { metersPerPx, max: 6000 }).filter(
      (t) => !classes || looksLikeVegetation(classes, GRID, t.col, t.row),
    );
    const data = new Float64Array(trees.length * 4);
    const world = 2 * Math.PI * 6378137;
    trees.forEach((t, k) => {
      const mx = bbox[0] + ((t.col + 0.5) / GRID) * mercSize;
      const my = bbox[3] - ((t.row + 0.5) / GRID) * mercSize;
      const g = ground[t.row * GRID + t.col];
      data[k * 4] = mx / world + 0.5; // coordonnées Mercator de MapLibre (0 à 1)
      data[k * 4 + 1] = 0.5 - my / world;
      data[k * 4 + 2] = isNoData(g) ? 0 : g;
      data[k * 4 + 3] = t.height;
    });
    return { key: `${x}/${y}`, data };
  }

  /** (Re)construit les cônes d'une tuile avec l'exagération et la saison actuelles. */
  private fillMesh(tile: TreeTile): void {
    const n = tile.data.length / 4;
    if (n === 0) return;
    if (!this.origin) {
      this.origin = new maplibregl.MercatorCoordinate(tile.data[0], tile.data[1], 0);
      this.meterScale = this.origin.meterInMercatorCoordinateUnits();
    }
    if (!tile.mesh) {
      tile.mesh = new THREE.InstancedMesh(this.geometry, this.material, n);
      tile.mesh.frustumCulled = false;
      this.scene.add(tile.mesh);
    }
    const [dark, light] = SEASON_COLORS[this.season].map((c) => new THREE.Color(c));
    const m = new THREE.Matrix4();
    const color = new THREE.Color();
    const s = this.meterScale;
    const margin = 1.5 * s; // 1,5 m autour des murs
    // Seuls les bâtiments qui touchent cette tuile sont testés.
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < n; k++) {
      x0 = Math.min(x0, tile.data[k * 4]);
      x1 = Math.max(x1, tile.data[k * 4]);
      y0 = Math.min(y0, tile.data[k * 4 + 1]);
      y1 = Math.max(y1, tile.data[k * 4 + 1]);
    }
    const near = this.footprints.filter(
      (f) => f.maxX >= x0 - margin && f.minX <= x1 + margin && f.maxY >= y0 - margin && f.minY <= y1 + margin,
    );
    let shown = 0;
    for (let k = 0; k < n; k++) {
      const x = tile.data[k * 4];
      const y = tile.data[k * 4 + 1];
      if (near.some((f) => insideFootprint(f, x, y, margin))) continue;
      const h = tile.data[k * 4 + 3];
      const r = crownRadius(h);
      // Mètres à l'est et au nord du point de référence ; le sol suit l'exagération du relief.
      m.makeScale(r, r, h);
      m.setPosition(
        (tile.data[k * 4] - this.origin.x) / s,
        (this.origin.y - tile.data[k * 4 + 1]) / s,
        tile.data[k * 4 + 2] * this.exaggeration,
      );
      tile.mesh.setMatrixAt(shown, m);
      // Teinte légèrement différente pour chaque arbre (stable d'un affichage à l'autre).
      const t = (Math.sin(k * 12.9898 + h * 78.233) + 1) / 2;
      tile.mesh.setColorAt(shown, color.copy(dark).lerp(light, t * 0.8));
      shown++;
    }
    tile.mesh.count = shown;
    tile.shown = shown;
    tile.mesh.instanceMatrix.needsUpdate = true;
    if (tile.mesh.instanceColor) tile.mesh.instanceColor.needsUpdate = true;
  }

  private evict(): void {
    while (this.tiles.size > MAX_CACHED_TILES) {
      const first = this.tiles.keys().next().value as string;
      const t = this.tiles.get(first);
      if (t?.mesh) {
        this.scene.remove(t.mesh);
        t.mesh.dispose();
      }
      this.tiles.delete(first);
    }
  }

  countTrees(): number {
    let n = 0;
    for (const t of this.tiles.values()) n += t.shown ?? t.data.length / 4;
    return n;
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    if (!this.renderer || !this.origin || !this.enabled || (this.map && this.map.getZoom() < TREES_MIN_ZOOM)) return;
    const s = this.meterScale;
    const projection = new THREE.Matrix4().fromArray(
      (args.defaultProjectionData?.mainMatrix ?? args.modelViewProjectionMatrix) as ArrayLike<number> as number[],
    );
    // Passage des mètres locaux (est, nord, haut) aux coordonnées Mercator de la carte.
    const local = new THREE.Matrix4().makeTranslation(this.origin.x, this.origin.y, 0).scale(new THREE.Vector3(s, -s, s));
    this.camera.projectionMatrix = projection.multiply(local);
    renderScene(gl, this.renderer, this.scene, this.camera);
  }
}
