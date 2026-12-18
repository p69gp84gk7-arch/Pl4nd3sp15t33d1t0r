/**
 * La carte : crée la vue MapLibre, gère le fond de carte, l'affichage
 * des calques et le filtrage des sous-catégories.
 */
import maplibregl, {
  type FilterSpecification,
  type RasterTileSource,
  type MapGeoJSONFeature,
  type PointLike,
  type GeoJSONSource,
  type LayerSpecification,
  type Map as MlMap,
  type StyleSpecification,
} from 'maplibre-gl';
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
import { Trees3DLayer } from './trees3d';
import { Lifts3DLayer, type LiftInput, type PylonInput } from './lifts3d';
import { AMBIANCES, type AmbianceId } from './ambiance';
import { registerIcons } from './icons';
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

export class PlanMap {
  readonly map: MlMap;
  private visible = new Map<CalqueId, boolean>();
  private hiddenKinds = new Map<CalqueId, Set<string>>();
  private basemap = 'neutral';
  private basemapOpacity = 1;
  private ready: Promise<void>;
  private visibilityListeners = new Set<(id: CalqueId, on: boolean) => void>();
  readonly trees = new Trees3DLayer();
  readonly lifts3d = new Lifts3DLayer();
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
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
    this.map.on('styleimagemissing', () => registerIcons(this.map));
    // On n'attend que la structure de la carte, pas toutes les images (les tuiles LiDAR
    // peuvent mettre plusieurs secondes) : les données s'affichent ainsi plus vite.
    this.ready = new Promise((resolve) => this.map.once('style.load', () => resolve()));
    void this.ready.then(() => {
      registerIcons(this.map);
      // Les arbres 3D se dessinent sous les noms et pictogrammes.
      this.map.addLayer(this.trees, 'labels:pistes');
      this.map.addLayer(this.lifts3d, 'labels:pistes');
      this.trees.setExaggeration(this.exaggeration);
      this.lifts3d.setExaggeration(this.exaggeration);
      this.refreshVisibility();
    });
  }

  /** Résolu dès que la carte est prête à recevoir des données. */
  whenReady(): Promise<void> {
    return this.ready;
  }

  setData(data: PlanCollection): void {
    (this.map.getSource(SOURCE_ID) as GeoJSONSource | undefined)?.setData(data);
    this.trees.setBuildings(data.features.filter((f) => f.properties.layer === 'buildings').map((f) => f.geometry));
    this.data = data;
    this.refreshLifts3d();
  }

  /** Remontées et pylônes affichés, transmis à la couche 3D. */
  private refreshLifts3d(): void {
    const lifts: LiftInput[] = [];
    const pylons: PylonInput[] = [];
    for (const f of this.data.features) {
      const p = f.properties;
      if (p.layer === 'lifts' && this.isKindVisible('lifts', p.kind)) {
        const id = String((p as { id?: string }).id ?? lifts.length);
        if (f.geometry.type === 'LineString') lifts.push({ id, kind: p.kind, coords: f.geometry.coordinates });
        if (f.geometry.type === 'MultiLineString')
          f.geometry.coordinates.forEach((coords: Position[], i) => lifts.push({ id: `${id}:${i}`, kind: p.kind, coords }));
      }
      if (p.layer === 'equipment' && p.kind === 'pylon' && f.geometry.type === 'Point')
        pylons.push({ coord: f.geometry.coordinates, ...(p.height ? { height: p.height } : {}) });
    }
    this.lifts3d.setData(lifts, pylons);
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
    for (const fn of this.visibilityListeners) fn(id, on);
  }

  onVisibilityChange(fn: (id: CalqueId, on: boolean) => void): void {
    this.visibilityListeners.add(fn);
  }

  /** Objets du plan sous un point de l'écran (une petite marge facilite la sélection au doigt). */
  featuresAt(point: { x: number; y: number }, margin = 6): MapGeoJSONFeature[] {
    const layers = CALQUES.flatMap((c) => c.layers)
      .filter((l) => 'source' in l && l.source === SOURCE_ID && this.map.getLayer(l.id))
      .map((l) => l.id);
    const box: [PointLike, PointLike] = [
      [point.x - margin, point.y - margin],
      [point.x + margin, point.y + margin],
    ];
    return this.map.queryRenderedFeatures(box, { layers });
  }

  /** Surligne un objet (ou rien). */
  highlight(id: string | undefined): void {
    const sel: FilterSpecification = ['==', ['get', 'id'], id ?? ''];
    this.map.setFilter('edit-selected-fill', ['all', sel, ['==', ['get', 'area'], true]]);
    this.map.setFilter('edit-selected-line', sel);
    this.map.setFilter('edit-selected-point', ['all', sel, ['==', ['geometry-type'], 'Point']]);
  }

  /** Règle l'intensité (opacité) des images d'un calque. */
  setIntensity(id: CalqueId, value: number): void {
    this.intensities.set(id, value);
    const calque = CALQUES.find((c) => c.id === id);
    for (const l of calque?.layers ?? []) if (l.type === 'raster') this.map.setPaintProperty(l.id, 'raster-opacity', value);
    for (const fn of this.intensityListeners) fn(id, value);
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

  setKindVisible(id: CalqueId, kind: string, on: boolean): void {
    const set = this.hiddenKinds.get(id) ?? new Set<string>();
    if (on) set.delete(kind);
    else set.add(kind);
    this.hiddenKinds.set(id, set);
    if (id === 'lifts') this.refreshLifts3d();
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
    this.map.setTerrain(on ? { source: DEM_SOURCE_ID, exaggeration: this.exaggeration } : null);
    const pitch = this.map.getPitch();
    if (animate && on && pitch < 20) this.map.easeTo({ pitch: 60, duration: 800, freezeElevation: true });
    if (animate && !on && pitch > 0) this.map.easeTo({ pitch: 0, duration: 600, freezeElevation: true });
    // En 3D, le tracé au sol des remontées devient une ombre légère sous le câble.
    for (const id of ['lifts-cable', 'lifts-drag']) this.map.setPaintProperty(id, 'line-opacity', on ? 0.3 : 1);
    this.refreshVisibility();
  }

  /** Exagération du relief (1 = réel ; 1,5 = montagnes 50 % plus hautes). */
  setExaggeration(value: number): void {
    this.exaggeration = value;
    if (this.view3d) this.map.setTerrain({ source: DEM_SOURCE_ID, exaggeration: value });
    this.trees.setExaggeration(value);
    this.lifts3d.setExaggeration(value);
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

  /** Recalcule l'apparence d'après le thème et l'ambiance (hiver / été). */
  private applyLook(): void {
    const a = AMBIANCES[this.ambiance];
    const t = findTheme(this.themeId);
    const set = (layer: string, prop: string, value: unknown) => this.map.setPaintProperty(layer, prop, value);
    set('background', 'background-color', t.ground?.[this.ambiance] ?? a.ground);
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
    set('pistes-casing', 'line-width', zoomWidth(3.5 * w * t.casingWidth, 10 * w * t.casingWidth));
    set('pistes-casing', 'line-color', t.casingColor);
    // Contour des noms
    for (const l of CALQUES.flatMap((c) => c.layers)) {
      if (l.type === 'symbol') set(l.id, 'text-halo-color', t.labelHalo);
    }
    this.map.setSky(a.sky);
    this.trees.setSeason(this.ambiance);
  }

  private refreshVisibility(): void {
    this.trees.setEnabled(this.isVisible('trees3d') && this.view3d);
    this.lifts3d.setEnabled(this.isVisible('lifts') && this.view3d);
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
