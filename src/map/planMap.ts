/**
 * La carte : crée la vue MapLibre, gère le fond de carte, l'affichage
 * des calques et le filtrage des sous-catégories.
 */
import maplibregl, {
  type ExpressionSpecification,
  type FilterSpecification,
  type RasterTileSource,
  type MapGeoJSONFeature,
  type PointLike,
  type GeoJSONSource,
  type LayerSpecification,
  type Map as MlMap,
  type StyleSpecification,
} from 'maplibre-gl';
import { GHOST, withGhosts } from './offPlan';
import { BASEMAPS, TERRAIN_SOURCE } from './basemaps';
import {
  CALQUES,
  type CalqueId,
  HIDDEN_IN_3D_LAYERS,
  isLabelLayer,
  LIDAR_SOURCES,
  ONLY_3D_LAYERS,
  SHADE_DEM_SOURCE_ID,
  SOURCE_ID,
  TERRAIN_SOURCE_ID,
  zoomWidth,
} from './calques';
import { lidarTiles } from './lidar';
import { DEFAULT_SHADING, hillshadePaint, type ShadingSettings } from './shading';
import { DEFAULT_THEME_ID, findTheme } from './themes';
import { registerLidarProtocol } from './lidar';
import { DEM_TILES, registerDemProtocol } from './ignElevation';
import type { Trees3DLayer } from './trees3d';
import { EMPTY_LEGEND, labelField, legendKey, normalizeLegend, scaleBy, sizeFactor, SIZE_MAX, SIZE_MIN, type LegendSettings } from './legend';
import type { CannonInput, LiftInput, Lifts3DLayer, PylonInput } from './lifts3d';
import { applyClearings, clearingGeometries } from './clearings';
import { AMBIANCES, type AmbianceId } from './ambiance';
import { registerIcons } from './icons';
import { withCourseLegs } from '../orienteering/course';
import type { PlanCollection } from '../osm/convert';
import type { Position } from 'geojson';
import type { Station } from '../stations';

const BACKGROUND = AMBIANCES.winter.ground;
/** Source du relief 3D (altitudes LiDAR HD de l'IGN). */
export const DEM_SOURCE_ID = 'ign-dem';
const EMPTY: PlanCollection = { type: 'FeatureCollection', features: [] };

/** Filtre d'origine de chaque couche, avant ajout des sous-catégories masquées. */
const baseFilters = new Map<string, FilterSpecification | undefined>();
for (const c of CALQUES) for (const l of c.layers) baseFilters.set(l.id, 'filter' in l ? l.filter : undefined);

function buildStyle(): StyleSpecification {
  const sources: StyleSpecification['sources'] = {
    [TERRAIN_SOURCE_ID]: TERRAIN_SOURCE,
    // Relief 3D : une précision de 3 à 4 m par pixel suffit à la forme des montagnes.
    [DEM_SOURCE_ID]: {
      type: 'raster-dem',
      tiles: DEM_TILES,
      encoding: 'terrarium',
      tileSize: 256,
      minzoom: 8,
      maxzoom: 15,
      attribution: '<a href="https://geoservices.ign.fr/lidarhd" target="_blank">Relief LiDAR HD © IGN</a>',
    },
    // Ombrage : mêmes altitudes, un niveau plus précis.
    [SHADE_DEM_SOURCE_ID]: {
      type: 'raster-dem',
      tiles: DEM_TILES,
      encoding: 'terrarium',
      tileSize: 256,
      minzoom: 8,
      maxzoom: 16,
    },
    ...LIDAR_SOURCES,
    [SOURCE_ID]: {
      type: 'geojson',
      data: EMPTY,
      attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank">Données © contributeurs OpenStreetMap</a>',
    },
  };
  const layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': BACKGROUND } },
  ];
  for (const b of BASEMAPS) {
    if (!b.source) continue;
    sources[`basemap-${b.id}`] = b.source;
    layers.push({
      id: `basemap-${b.id}`,
      type: 'raster',
      source: `basemap-${b.id}`,
      layout: { visibility: 'none' },
    });
  }
  // Chaque couche démarre visible ou masquée selon le réglage par défaut de son calque.
  const labelsOn = CALQUES.find((c) => c.id === 'labels')?.defaultVisible ?? true;
  for (const c of CALQUES) {
    for (const l of c.layers) {
      const on = c.defaultVisible && (!isLabelLayer(l.id) || labelsOn) && !ONLY_3D_LAYERS.has(l.id);
      layers.push({ ...l, layout: { ...('layout' in l ? l.layout : {}), visibility: on ? 'visible' : 'none' } } as LayerSpecification);
    }
  }
  // Objets retirés du plan (« Afficher sur le plan » décoché) : un fantôme gris en pointillés,
  // seulement dans l'éditeur, pour pouvoir les retrouver et les remettre.
  layers.push(
    {
      id: GHOST_FILL,
      type: 'fill',
      source: SOURCE_ID,
      filter: ['all', ['==', ['get', 'layer'], GHOST], ['==', ['get', 'area'], true]],
      layout: { visibility: 'none' },
      paint: { 'fill-color': '#8a96a3', 'fill-opacity': 0.12 },
    },
    {
      id: GHOST_LINE,
      type: 'line',
      source: SOURCE_ID,
      filter: ['==', ['get', 'layer'], GHOST],
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#5f6b78', 'line-width': 3.5, 'line-opacity': 0.85, 'line-dasharray': [1, 1.6] },
    },
  );
  // Surlignage de l'objet sélectionné dans l'éditeur (au-dessus de tout).
  const selected: FilterSpecification = ['==', ['get', 'id'], ''];
  layers.push(
    {
      id: 'edit-selected-fill',
      type: 'fill',
      source: SOURCE_ID,
      filter: ['all', selected, ['==', ['get', 'area'], true]],
      paint: { 'fill-color': '#ffd400', 'fill-opacity': 0.25 },
    },
    {
      id: 'edit-selected-line',
      type: 'line',
      source: SOURCE_ID,
      filter: selected,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffd400', 'line-width': 9, 'line-opacity': 0.55 },
    },
    {
      id: 'edit-selected-point',
      type: 'circle',
      source: SOURCE_ID,
      filter: ['all', selected, ['==', ['geometry-type'], 'Point']],
      paint: { 'circle-radius': 17, 'circle-color': '#ffd400', 'circle-opacity': 0.45 },
    },
  );
  return {
    version: 8,
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources,
    layers,
    sky: AMBIANCES.winter.sky,
  };
}

/**
 * Multiplie une taille de style (nombre, ou expression « interpolate » / « step »
 * selon le zoom) par un facteur, en gardant la même forme d'expression.
 */
export function scaleSize(value: unknown, k: number): unknown {
  if (typeof value === 'number') return Math.round(value * k * 1000) / 1000;
  if (!Array.isArray(value)) return value;
  const [op] = value;
  if (op === 'interpolate') {
    // ['interpolate', type, input, z1, v1, z2, v2…]
    return value.map((v, i) => (i >= 4 && i % 2 === 0 ? scaleSize(v, k) : v));
  }
  if (op === 'step') {
    // ['step', input, v0, z1, v1…]
    return value.map((v, i) => (i === 2 || (i > 2 && i % 2 === 0) ? scaleSize(v, k) : v));
  }
  return ['*', value, k];
}

const GHOST_FILL = 'ghost-fill';
const GHOST_LINE = 'ghost-line';

export class PlanMap {
  readonly map: MlMap;
  private visible = new Map<CalqueId, boolean>();
  private hiddenKinds = new Map<CalqueId, Set<string>>();
  private basemap = 'neutral';
  private basemapOpacity = 1;
  private ready: Promise<void>;
  private visibilityListeners = new Set<(id: CalqueId, on: boolean) => void>();
  /** Couches 3D (arbres, remontées) : absentes tant qu'on n'est jamais passé en vue 3D. */
  private trees?: Trees3DLayer;
  private lifts3d?: Lifts3DLayer;
  private loading3d?: Promise<void>;
  /** Message pendant le chargement des arbres 3D. */
  onTreesStatus?: (msg: string) => void;
  private data: PlanCollection = EMPTY;
  private view3d = false;
  private exaggeration = 1.3;
  private ambiance: AmbianceId = 'winter';
  private themeId = DEFAULT_THEME_ID;
  private shading: ShadingSettings = { ...DEFAULT_SHADING };
  private intensities = new Map<CalqueId, number>();
  private intensityListeners = new Set<(id: CalqueId, value: number) => void>();
  private basemapListeners = new Set<(id: string, opacity: number) => void>();

  constructor(container: HTMLElement, station: Station) {
    registerLidarProtocol();
    registerDemProtocol();
    for (const c of CALQUES) this.visible.set(c.id, c.defaultVisible);
    this.map = new maplibregl.Map({
      container,
      style: buildStyle(),
      center: station.center,
      zoom: station.zoom,
      hash: true,
      maxPitch: 85,
      attributionControl: { compact: false },
      // Nécessaire pour pouvoir exporter l'image de la carte plus tard.
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-left');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
    this.map.on('styleimagemissing', (e) => registerIcons(this.map, e.id));
    // On n'attend que la structure de la carte, pas toutes les images (les tuiles LiDAR
    // peuvent mettre plusieurs secondes) : les données s'affichent ainsi plus vite.
    this.ready = new Promise((resolve) => this.map.once('style.load', () => resolve()));
    void this.ready.then(() => {
      registerIcons(this.map);
      this.refreshVisibility();
    });
  }

  /** Télécharge et ajoute les couches 3D, à la première vue en relief. */
  private load3d(): Promise<void> {
    this.loading3d ??= (async () => {
      try {
        const [{ Trees3DLayer, Lifts3DLayer }] = await Promise.all([import('./layers3d'), this.ready]);
        const trees = (this.trees = new Trees3DLayer());
        const lifts = (this.lifts3d = new Lifts3DLayer());
        trees.onStatus = (msg) => this.onTreesStatus?.(msg);
        // Les arbres 3D se dessinent sous les noms et pictogrammes.
        this.map.addLayer(trees, 'labels:pistes');
        this.map.addLayer(lifts, 'labels:pistes');
        for (const l of [trees, lifts]) {
          l.setExaggeration(this.exaggeration);
          l.setSeason(this.ambiance);
        }
        this.refreshBuildings3d();
        this.refreshLifts3d();
        this.refreshVisibility();
      } catch {
        // Pas de réseau : nouvel essai à la prochaine vue 3D.
        this.loading3d = undefined;
        this.onTreesStatus?.('Arbres et remontées en 3D : pas de réseau pour les charger.');
      }
    })();
    return this.loading3d;
  }

  /** Résolu dès que la carte est prête à recevoir des données. */
  whenReady(): Promise<void> {
    return this.ready;
  }

  /** Retire des objets de l'affichage seulement (ex. les autres parcours d'orientation). */
  dataFilter?: (data: PlanCollection) => PlanCollection;

  setData(data: PlanCollection): void {
    // La forêt effacée est retirée des zones de forêt à l'affichage.
    // Les parcours d'orientation sont reliés par des lignes (départ, balises, arrivée) ;
    // on peut n'en montrer qu'un seul (filtre posé par la rubrique « Orientation »).
    const shown = this.dataFilter ? this.dataFilter(data) : data;
    (this.map.getSource(SOURCE_ID) as GeoJSONSource | undefined)?.setData(withGhosts(applyClearings(withCourseLegs(shown))));
    this.data = data;
    this.refreshBuildings3d();
    this.refreshLifts3d();
  }

  /** Pas d'arbres 3D sur les bâtiments ni dans la forêt effacée. */
  private refreshBuildings3d(): void {
    this.trees?.setBuildings([
      ...this.data.features.filter((f) => f.properties.layer === 'buildings').map((f) => f.geometry),
      ...clearingGeometries(this.data),
    ]);
  }

  /** Remontées et pylônes affichés, transmis à la couche 3D. */
  private refreshLifts3d(): void {
    if (!this.lifts3d) return;
    const lifts: LiftInput[] = [];
    const pylons: PylonInput[] = [];
    const cannons: CannonInput[] = [];
    const showEquipment = this.isVisible('equipment');
    for (const f of this.data.features) {
      const p = f.properties;
      const h = p.height ? { height: p.height } : {};
      if (p.layer === 'lifts' && this.isVisible('lifts') && this.isKindVisible('lifts', p.kind)) {
        const id = String((p as { id?: string }).id ?? lifts.length);
        if (f.geometry.type === 'LineString') lifts.push({ id, kind: p.kind, coords: f.geometry.coordinates, ...h });
        if (f.geometry.type === 'MultiLineString')
          f.geometry.coordinates.forEach((coords: Position[], i) => lifts.push({ id: `${id}:${i}`, kind: p.kind, coords, ...h }));
      }
      if (p.layer === 'equipment' && p.kind === 'pylon' && f.geometry.type === 'Point')
        pylons.push({ coord: f.geometry.coordinates, ...h });
      if (
        showEquipment &&
        p.layer === 'equipment' &&
        (p.kind === 'snow_cannon' || p.kind === 'snow_lance') &&
        this.isKindVisible('equipment', p.kind) &&
        f.geometry.type === 'Point'
      )
        cannons.push({ coord: f.geometry.coordinates, kind: p.kind, ...h });
    }
    this.lifts3d.setData(lifts, pylons, cannons);
  }

  flyTo(station: Station): void {
    this.map.flyTo({ center: station.center, zoom: station.zoom, bearing: 0, pitch: 0, freezeElevation: true });
  }

  setBasemap(id: string): void {
    this.basemap = id;
    for (const b of BASEMAPS) {
      if (!b.source) continue;
      const layerId = `basemap-${b.id}`;
      this.map.setLayoutProperty(layerId, 'visibility', b.id === id ? 'visible' : 'none');
      this.map.setPaintProperty(layerId, 'raster-opacity', this.basemapOpacity);
    }
    for (const fn of this.basemapListeners) fn(this.basemap, this.basemapOpacity);
  }

  get currentBasemap(): { id: string; opacity: number } {
    return { id: this.basemap, opacity: this.basemapOpacity };
  }

  onBasemapChange(fn: (id: string, opacity: number) => void): void {
    this.basemapListeners.add(fn);
  }

  setBasemapOpacity(opacity: number): void {
    this.basemapOpacity = opacity;
    this.setBasemap(this.basemap);
  }

  isVisible(id: CalqueId): boolean {
    return this.visible.get(id) ?? false;
  }

  setVisible(id: CalqueId, on: boolean): void {
    if (this.visible.get(id) === on) return;
    this.visible.set(id, on);
    this.refreshVisibility();
    if (id === 'equipment' || id === 'lifts') this.refreshLifts3d();
    for (const fn of this.visibilityListeners) fn(id, on);
    // Mémorisé avec le projet (un calque décoché le reste au retour).
    this.emitLegend();
  }

  onVisibilityChange(fn: (id: CalqueId, on: boolean) => void): void {
    this.visibilityListeners.add(fn);
  }

  private ghosts = false;

  /** Montre (dans l'éditeur) ou cache les objets retirés du plan. */
  showGhosts(on: boolean): void {
    this.ghosts = on;
    void this.ready.then(() => this.applyGhosts(on));
  }

  private applyGhosts(on: boolean): void {
    for (const id of [GHOST_FILL, GHOST_LINE]) if (this.map.getLayer(id)) this.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }

  /** Objets du plan sous un point de l'écran (une petite marge facilite la sélection au doigt). */
  featuresAt(point: { x: number; y: number }, margin = 6): MapGeoJSONFeature[] {
    const layers = CALQUES.flatMap((c) => c.layers)
      .filter((l) => 'source' in l && l.source === SOURCE_ID && this.map.getLayer(l.id))
      .map((l) => l.id);
    if (this.ghosts) layers.push(GHOST_FILL, GHOST_LINE);
    const box: [PointLike, PointLike] = [
      [point.x - margin, point.y - margin],
      [point.x + margin, point.y + margin],
    ];
    return this.map.queryRenderedFeatures(box, { layers });
  }

  /** Surligne un objet (ou rien). */
  highlight(id: string | undefined): void {
    const sel: FilterSpecification = ['==', ['get', 'id'], id ?? ''];
    try {
      this.map.setFilter('edit-selected-fill', ['all', sel, ['==', ['get', 'area'], true]]);
      this.map.setFilter('edit-selected-line', sel);
      this.map.setFilter('edit-selected-point', ['all', sel, ['==', ['geometry-type'], 'Point']]);
    } catch {
      // Carte pas encore chargée : on surlignera une fois prête.
      this.map.once('load', () => this.highlight(id));
    }
  }

  /** Règle l'intensité (opacité) des images d'un calque. */
  setIntensity(id: CalqueId, value: number): void {
    this.intensities.set(id, value);
    const calque = CALQUES.find((c) => c.id === id);
    for (const l of calque?.layers ?? []) if (l.type === 'raster') this.map.setPaintProperty(l.id, 'raster-opacity', value);
    for (const fn of this.intensityListeners) fn(id, value);
    this.emitLegend();
  }

  intensityOf(id: CalqueId): number | undefined {
    return this.intensities.get(id);
  }

  onIntensityChange(fn: (id: CalqueId, value: number) => void): void {
    this.intensityListeners.add(fn);
  }

  isKindVisible(id: CalqueId, kind: string): boolean {
    return !this.hiddenKinds.get(id)?.has(kind);
  }

  setKindVisible(id: CalqueId, kind: string, on: boolean, notify = true): void {
    const set = this.hiddenKinds.get(id) ?? new Set<string>();
    if (on) set.delete(kind);
    else set.add(kind);
    this.hiddenKinds.set(id, set);
    if (id === 'lifts' || id === 'equipment') this.refreshLifts3d();
    const calque = CALQUES.find((c) => c.id === id);
    if (!calque) return;
    for (const l of calque.layers) {
      const base = baseFilters.get(l.id);
      const hidden = [...set];
      const filter: FilterSpecification | undefined =
        hidden.length === 0
          ? base
          : (['all', ...(base ? [base] : []), ['!', ['in', ['get', 'kind'], ['literal', hidden]]]] as FilterSpecification);
      this.map.setFilter(l.id, filter ?? null);
    }
    if (notify) this.emitLegend();
  }

  // ---------- Image de la carte (mise à plat, impression) ----------

  /**
   * Photographie la vue actuelle en haute définition : la carte est redessinée
   * `scale` fois plus fine, on attend que tout soit chargé, puis on copie l'image.
   */
  async captureImage(scale: number, onProgress?: (msg: string) => void): Promise<HTMLCanvasElement> {
    const map = this.map;
    const old = map.getPixelRatio();
    const canvas = map.getCanvas();
    // Taille maximale d'une image que la carte (et la tablette) acceptent.
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGLRenderingContext | null;
    const maxSize = Math.min(gl?.getParameter(gl.MAX_TEXTURE_SIZE) ?? 4096, 8192);
    const cssW = canvas.clientWidth || canvas.width / old;
    const cssH = canvas.clientHeight || canvas.height / old;
    const ratio = Math.max(1, Math.min(scale, maxSize / Math.max(cssW, cssH)));
    if (this.view3d) await this.load3d();
    // Les fantômes de l'éditeur ne vont pas sur l'image.
    if (this.ghosts) this.applyGhosts(false);
    try {
      if (Math.abs(ratio - old) > 0.01) this.setPixelRatioNow(ratio);
      onProgress?.('Chargement de la vue en haute définition…');
      await this.whenIdle(30000);
      // Une image de plus pour être sûr que les objets 3D sont dessinés.
      map.triggerRepaint();
      await new Promise<void>((resolve) => map.once('render', () => resolve()));
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d')?.drawImage(canvas, 0, 0);
      return copy;
    } finally {
      if (this.ghosts) this.applyGhosts(true);
      if (Math.abs(map.getPixelRatio() - old) > 0.01) this.setPixelRatioNow(old);
    }
  }

  /**
   * Change la finesse de l'image. MapLibre oublie alors de redessiner l'image de
   * profondeur du relief qui sert à cacher les noms derrière les montagnes : tous
   * les noms et pictos disparaissaient de l'image haute définition. On le force.
   */
  private setPixelRatioNow(ratio: number): void {
    this.map.setPixelRatio(ratio);
    const painter = (this.map as unknown as { painter?: { terrainFacilitator?: { depthDirty: boolean } } }).painter;
    if (painter?.terrainFacilitator) painter.terrainFacilitator.depthDirty = true;
    this.map.triggerRepaint();
  }

  /** Attend que la carte ait fini de charger (ou abandonne après `timeout` ms). */
  whenIdle(timeout: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(() => {
        this.map.off('idle', done);
        resolve();
      }, timeout);
      this.map.once('idle', done);
      this.map.triggerRepaint();
    });
  }

  /** Position de la caméra (pour retrouver plus tard où tombe un point GPS sur le plan mis à plat). */
  get camera(): { center: [number, number]; zoom: number; bearing: number; pitch: number; view3d: boolean } {
    const c = this.map.getCenter();
    return {
      center: [c.lng, c.lat],
      zoom: this.map.getZoom(),
      bearing: this.map.getBearing(),
      pitch: this.map.getPitch(),
      view3d: this.view3d,
    };
  }

  /** Place la caméra tout de suite (sans animation), en 3D ou en 2D. */
  showCamera(c: { center: [number, number]; zoom: number; bearing: number; pitch: number; view3d: boolean }): void {
    if (c.view3d !== this.view3d) this.setView3D(c.view3d, false);
    this.map.jumpTo({ center: c.center, zoom: c.zoom, bearing: c.bearing, pitch: c.pitch });
  }

  // ---------- Vue 3D ----------

  get is3D(): boolean {
    return this.view3d;
  }

  get reliefExaggeration(): number {
    return this.exaggeration;
  }

  /** Active ou coupe le relief 3D. En 3D, la carte s'incline pour montrer les montagnes. */
  setView3D(on: boolean, animate = true): void {
    this.view3d = on;
    if (on) void this.load3d();
    this.map.setTerrain(on ? { source: DEM_SOURCE_ID, exaggeration: this.exaggeration } : null);
    const pitch = this.map.getPitch();
    if (animate && on && pitch < 20) this.map.easeTo({ pitch: 60, duration: 800, freezeElevation: true });
    if (animate && !on && pitch > 0) this.map.easeTo({ pitch: 0, duration: 600, freezeElevation: true });
    // En 3D, le tracé au sol des remontées devient une ombre légère sous le câble.
    for (const id of ['lifts-cable', 'lifts-drag']) this.map.setPaintProperty(id, 'line-opacity', on ? 0.3 : 1);
    // En 3D, de près, le pictogramme des canons s'efface : on voit la perche et son matelas rouge.
    const cannons: ExpressionSpecification = ['in', ['get', 'kind'], ['literal', ['snow_cannon', 'snow_lance']]];
    this.map.setPaintProperty(
      'equipment-points',
      'icon-opacity',
      on ? (['interpolate', ['linear'], ['zoom'], 17, 1, 18, ['case', cannons, 0, 1]] as ExpressionSpecification) : 1,
    );
    this.refreshVisibility();
  }

  /** Exagération du relief (1 = réel ; 1,5 = montagnes 50 % plus hautes). */
  setExaggeration(value: number): void {
    this.exaggeration = value;
    if (this.view3d) this.map.setTerrain({ source: DEM_SOURCE_ID, exaggeration: value });
    this.trees?.setExaggeration(value);
    this.lifts3d?.setExaggeration(value);
  }

  get currentAmbiance(): AmbianceId {
    return this.ambiance;
  }

  /** Applique une ambiance (hiver enneigé ou été). */
  setAmbiance(id: AmbianceId): void {
    this.ambiance = id;
    this.applyLook();
  }

  get currentThemeId(): string {
    return this.themeId;
  }

  /**
   * Applique un thème graphique : fond, forêt, pistes, noms…
   * (l'ombrage et le fond de carte sont réglés à part, voir setShading et setBasemap).
   */
  setTheme(id: string): void {
    this.themeId = findTheme(id).id;
    this.applyLook();
    this.setIntensity('lidarTrees', findTheme(id).treesShade);
  }

  get currentShading(): ShadingSettings {
    return { ...this.shading };
  }

  /** Règle l'ombrage du relief (couleur des ombres, force, lumière, détails fins). */
  setShading(s: ShadingSettings): void {
    const colorChanged = s.color !== this.shading.color;
    this.shading = { ...s };
    for (const [prop, value] of Object.entries(hillshadePaint(s))) this.map.setPaintProperty('shading', prop, value);
    this.map.setPaintProperty('lidar-relief', 'raster-opacity', s.fine);
    // Les détails fins sont des images teintées à la volée : on les redemande dans la nouvelle couleur.
    if (colorChanged) (this.map.getSource('lidar-relief') as RasterTileSource | undefined)?.setTiles(lidarTiles('relief', s.color));
  }

  get infoScale(): { text: number; icons: number } {
    return { ...this.scales };
  }

  /**
   * Taille des informations : `text` agrandit ou réduit tous les noms,
   * `icons` tous les pictogrammes et pastilles (1 = taille normale).
   */
  setInfoScale(text: number, icons: number): void {
    this.scales = { text, icons };
    this.applySymbols();
  }

  /**
   * Recalcule la taille et le texte de tous les noms et pictos : taille générale
   * (section « Style ») × taille de chaque élément (légende), noms masqués.
   */
  private applySymbols(): void {
    const { sizes, noLabels } = this.legend;
    for (const c of CALQUES) {
      const textK = sizeFactor(c.id, sizes, this.scales.text);
      const iconK = sizeFactor(c.id, sizes, this.scales.icons);
      for (const l of c.layers) {
        if (l.type !== 'symbol' || !this.map.getLayer(l.id)) continue;
        const layout = (l.layout ?? {}) as Record<string, unknown>;
        if (layout['text-field'] !== undefined) {
          this.map.setLayoutProperty(l.id, 'text-size', scaleBy(layout['text-size'] ?? 16, textK));
          this.map.setLayoutProperty(l.id, 'text-field', labelField(layout['text-field'], c.id, noLabels));
        }
        if (layout['icon-image'] !== undefined) {
          this.map.setLayoutProperty(l.id, 'icon-size', scaleBy(layout['icon-size'] ?? 1, iconK));
        }
      }
    }
  }

  // ---------- Légende : réglages élément par élément ----------

  private legend: LegendSettings = structuredClone(EMPTY_LEGEND);
  private legendListeners = new Set<() => void>();

  /** Réglages de la légende (pour les enregistrer avec le projet). */
  get legendSettings(): LegendSettings {
    const hidden: string[] = [];
    for (const [id, set] of this.hiddenKinds) for (const k of set) hidden.push(legendKey(id, k));
    const calques: Record<string, boolean> = {};
    for (const c of CALQUES) calques[c.id] = this.isVisible(c.id);
    return {
      sizes: { ...this.legend.sizes },
      noLabels: [...this.legend.noLabels],
      hidden,
      calques,
      intensities: Object.fromEntries(this.intensities),
    };
  }

  /** Applique des réglages de légende (ouverture d'un projet). */
  setLegend(raw: unknown): void {
    const s = normalizeLegend(raw);
    this.legend = { sizes: s.sizes, noLabels: s.noLabels, hidden: [] };
    // Calques cochés / décochés et intensités enregistrés (sinon : ceux par défaut).
    for (const c of CALQUES) {
      const on = s.calques?.[c.id] ?? c.defaultVisible;
      if (this.isVisible(c.id) !== on) this.setVisible(c.id, on);
      const v = s.intensities?.[c.id];
      if (v !== undefined && v !== this.intensities.get(c.id)) this.setIntensity(c.id, v);
    }
    const wanted = new Set(s.hidden);
    for (const c of CALQUES) {
      for (const item of c.items ?? []) {
        const on = !wanted.has(legendKey(c.id, item.kind));
        if (this.isKindVisible(c.id, item.kind) !== on) this.setKindVisible(c.id, item.kind, on, false);
      }
    }
    this.applySymbols();
    this.emitLegend();
  }

  kindSize(id: CalqueId, kind: string): number {
    return this.legend.sizes[legendKey(id, kind)] ?? 1;
  }

  setKindSize(id: CalqueId, kind: string, size: number): void {
    const key = legendKey(id, kind);
    if (Math.abs(size - 1) < 0.001) delete this.legend.sizes[key];
    else this.legend.sizes[key] = Math.min(SIZE_MAX, Math.max(SIZE_MIN, size));
    this.applySymbols();
    this.emitLegend();
  }

  isKindLabelVisible(id: CalqueId, kind: string): boolean {
    return !this.legend.noLabels.includes(legendKey(id, kind));
  }

  setKindLabelVisible(id: CalqueId, kind: string, on: boolean): void {
    const key = legendKey(id, kind);
    this.legend.noLabels = this.legend.noLabels.filter((k) => k !== key);
    if (!on) this.legend.noLabels.push(key);
    this.applySymbols();
    this.emitLegend();
  }

  /** Prévient quand la légende change (pour enregistrer et mettre le panneau à jour). */
  onLegendChange(fn: () => void): void {
    this.legendListeners.add(fn);
  }

  private emitLegend(): void {
    for (const fn of this.legendListeners) fn();
  }

  private scales = { text: 1, icons: 1 };

  /** Recalcule l'apparence d'après le thème et l'ambiance (hiver / été). */
  private applyLook(): void {
    const a = AMBIANCES[this.ambiance];
    const t = findTheme(this.themeId);
    const set = (layer: string, prop: string, value: unknown) => this.map.setPaintProperty(layer, prop, value);
    set('background', 'background-color', t.ground?.[this.ambiance] ?? a.ground);
    set('lidar-trees-clearing', 'fill-color', t.ground?.[this.ambiance] ?? a.ground);
    // Forêt
    if (t.forest === 'pattern') {
      set('forest-fill', 'fill-pattern', `pattern-forest-${this.ambiance}`);
      set('forest-fill', 'fill-opacity', Math.min(1, t.forestOpacity));
    } else {
      set('forest-fill', 'fill-pattern', undefined);
      set('forest-fill', 'fill-color', a.forest);
      set('forest-fill', 'fill-opacity', t.forest === 'none' ? 0 : Math.min(1, a.forestOpacity * t.forestOpacity));
    }
    set('forest-outline', 'line-color', a.forestOutline);
    set('forest-outline', 'line-opacity', t.forest === 'none' ? 0 : 0.6);
    set('rock-fill', 'fill-color', a.rock);
    set('water-fill', 'fill-color', a.water);
    set('water-line', 'line-color', a.stream);
    set('buildings-3d', 'fill-extrusion-color', this.ambiance === 'winter' ? '#e2dbd2' : '#d6c6b4');
    // Pistes : épaisseur et liseré
    const w = t.pisteWidth;
    set('pistes-line', 'line-width', zoomWidth(2 * w, 6.5 * w));
    set('pistes-rando', 'line-width', zoomWidth(1.8 * w, 5 * w));
    set('pistes-casing', 'line-width', zoomWidth(3.5 * w * t.casingWidth, 10 * w * t.casingWidth));
    set('pistes-casing', 'line-color', t.casingColor);
    // Contour des noms
    for (const l of CALQUES.flatMap((c) => c.layers)) {
      if (l.type === 'symbol') set(l.id, 'text-halo-color', t.labelHalo);
    }
    this.map.setSky(a.sky);
    this.trees?.setSeason(this.ambiance);
    this.lifts3d?.setSeason(this.ambiance);
  }

  private refreshVisibility(): void {
    this.trees?.setEnabled(this.isVisible('trees3d') && this.view3d);
    this.lifts3d?.setEnabled((this.isVisible('lifts') || this.isVisible('equipment')) && this.view3d);
    const labelsOn = this.isVisible('labels');
    for (const c of CALQUES) {
      for (const l of c.layers) {
        const on =
          this.isVisible(c.id) &&
          (!isLabelLayer(l.id) || labelsOn) &&
          (this.view3d ? !HIDDEN_IN_3D_LAYERS.has(l.id) : !ONLY_3D_LAYERS.has(l.id));
        this.map.setLayoutProperty(l.id, 'visibility', on ? 'visible' : 'none');
      }
    }
  }
}
