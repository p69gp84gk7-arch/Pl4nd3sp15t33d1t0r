/**
 * La carte : crée la vue MapLibre, gère le fond de carte, l'affichage
 * des calques et le filtrage des sous-catégories.
 */
import maplibregl, {
  type FilterSpecification,
  type MapGeoJSONFeature,
  type PointLike,
  type GeoJSONSource,
  type LayerSpecification,
  type Map as MlMap,
  type StyleSpecification,
} from 'maplibre-gl';
import { BASEMAPS, TERRAIN_SOURCE } from './basemaps';
import { CALQUES, type CalqueId, isLabelLayer, LIDAR_SOURCES, SOURCE_ID, TERRAIN_SOURCE_ID } from './calques';
import { registerLidarProtocol } from './lidar';
import { registerIcons } from './icons';
import type { PlanCollection } from '../osm/convert';
import type { Station } from '../stations';

const BACKGROUND = '#f4f6f8';
const EMPTY: PlanCollection = { type: 'FeatureCollection', features: [] };

/** Filtre d'origine de chaque couche, avant ajout des sous-catégories masquées. */
const baseFilters = new Map<string, FilterSpecification | undefined>();
for (const c of CALQUES) for (const l of c.layers) baseFilters.set(l.id, 'filter' in l ? l.filter : undefined);

function buildStyle(): StyleSpecification {
  const sources: StyleSpecification['sources'] = {
    [TERRAIN_SOURCE_ID]: TERRAIN_SOURCE,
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
      const on = c.defaultVisible && (!isLabelLayer(l.id) || labelsOn);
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

  constructor(container: HTMLElement, station: Station) {
    registerLidarProtocol();
    for (const c of CALQUES) this.visible.set(c.id, c.defaultVisible);
    this.map = new maplibregl.Map({
      container,
      style: buildStyle(),
      center: station.center,
      zoom: station.zoom,
      hash: true,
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
    void this.ready.then(() => registerIcons(this.map));
  }

  /** Résolu dès que la carte est prête à recevoir des données. */
  whenReady(): Promise<void> {
    return this.ready;
  }

  setData(data: PlanCollection): void {
    (this.map.getSource(SOURCE_ID) as GeoJSONSource | undefined)?.setData(data);
  }

  flyTo(station: Station): void {
    this.map.flyTo({ center: station.center, zoom: station.zoom, bearing: 0, pitch: 0 });
  }

  setBasemap(id: string): void {
    this.basemap = id;
    for (const b of BASEMAPS) {
      if (!b.source) continue;
      const layerId = `basemap-${b.id}`;
      this.map.setLayoutProperty(layerId, 'visibility', b.id === id ? 'visible' : 'none');
      this.map.setPaintProperty(layerId, 'raster-opacity', this.basemapOpacity);
    }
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
    const calque = CALQUES.find((c) => c.id === id);
    for (const l of calque?.layers ?? []) if (l.type === 'raster') this.map.setPaintProperty(l.id, 'raster-opacity', value);
  }

  isKindVisible(id: CalqueId, kind: string): boolean {
    return !this.hiddenKinds.get(id)?.has(kind);
  }

  setKindVisible(id: CalqueId, kind: string, on: boolean): void {
    const set = this.hiddenKinds.get(id) ?? new Set<string>();
    if (on) set.delete(kind);
    else set.add(kind);
    this.hiddenKinds.set(id, set);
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

  private refreshVisibility(): void {
    const labelsOn = this.isVisible('labels');
    for (const c of CALQUES) {
      for (const l of c.layers) {
        const on = this.isVisible(c.id) && (!isLabelLayer(l.id) || labelsOn);
        this.map.setLayoutProperty(l.id, 'visibility', on ? 'visible' : 'none');
      }
    }
  }
}
