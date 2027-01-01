/**
 * Les « calques » du plan : chacun regroupe des couches de dessin de la carte
 * et peut être affiché ou masqué d'un clic dans le panneau.
 */
import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  SourceSpecification,
} from 'maplibre-gl';
import {
  EQUIPMENT,
  FUN_ZONES,
  LIFT_TYPES,
  NETWORK_KINDS,
  OTHER_ACTIVITIES,
  PISTE_DIFFICULTIES,
  POI_CATEGORIES,
} from '../osm/categories';
import type { PlanLayerId } from '../osm/convert';
import { COURSE_COLORS } from '../orienteering/course';
import { LIDAR_ATTRIBUTION, LIDAR_CLASS_TILES, lidarTiles } from './lidar';
import { DEFAULT_SHADING, hillshadePaint } from './shading';

export type CalqueId = PlanLayerId | 'shading' | 'hillshade' | 'lidarRelief' | 'lidarTrees' | 'lidarClass' | 'trees3d' | 'labels';

export interface LegendItem {
  kind: string;
  label: string;
  color?: string;
  icon?: string;
  dashed?: boolean;
}

export interface Calque {
  id: CalqueId;
  label: string;
  group: 'Domaine skiable' | 'Terrain' | 'Services' | 'Affichage';
  defaultVisible: boolean;
  /** Sous-catégories que l'on peut masquer une par une. */
  items?: LegendItem[];
  /** Couleur de la pastille dans le panneau (si pas de sous-catégories). */
  swatch?: string;
  /** Réglage d'intensité (opacité) proposé dans le panneau, valeur par défaut. */
  intensity?: number;
  layers: LayerSpecification[];
}

export const SOURCE_ID = 'plan';
export const TERRAIN_SOURCE_ID = 'terrain-dem';
/** Altitudes LiDAR utilisées pour calculer l'ombrage (source distincte de celle du relief 3D). */
export const SHADE_DEM_SOURCE_ID = 'ign-dem-shade';

/** Sources d'images LiDAR de l'IGN (relief, arbres, classes). */
export const LIDAR_SOURCES: Record<string, SourceSpecification> = {
  'lidar-relief': { type: 'raster', tiles: lidarTiles('relief', DEFAULT_SHADING.color), tileSize: 256, maxzoom: 18, attribution: LIDAR_ATTRIBUTION },
  'lidar-trees': { type: 'raster', tiles: lidarTiles('trees'), tileSize: 256, maxzoom: 18, attribution: LIDAR_ATTRIBUTION },
  'lidar-class': { type: 'raster', tiles: LIDAR_CLASS_TILES, tileSize: 256, maxzoom: 18, attribution: LIDAR_ATTRIBUTION },
};
export const FONT_REGULAR = ['Noto Sans Regular'];
export const FONT_BOLD = ['Open Sans Semibold'];

const isLayer = (id: PlanLayerId): FilterSpecification => ['==', ['get', 'layer'], id];
const all = (...f: FilterSpecification[]): FilterSpecification => ['all', ...f] as FilterSpecification;
const areaOnly: FilterSpecification = ['==', ['get', 'area'], true];
const lineOnly: FilterSpecification = ['==', ['get', 'area'], false];
const isClearing: FilterSpecification = ['==', ['get', 'kind'], 'clearing'];
const notClearing: FilterSpecification = ['!=', ['get', 'kind'], 'clearing'];
const isRando: FilterSpecification = ['==', ['get', 'kind'], 'rando'];
const notRando: FilterSpecification = ['!=', ['get', 'kind'], 'rando'];

function matchColor(table: Record<string, { color: string }>, fallback: string): ExpressionSpecification {
  const pairs = Object.entries(table).flatMap(([k, v]) => [k, v.color]);
  return ['match', ['get', 'kind'], ...pairs, fallback] as unknown as ExpressionSpecification;
}

const equipmentColor = matchColor(EQUIPMENT, '#555555');
const pisteColor = matchColor(PISTE_DIFFICULTIES, PISTE_DIFFICULTIES.inconnue.color);
const funColor = matchColor(FUN_ZONES, FUN_ZONES.other.color);
const activityColor = matchColor(OTHER_ACTIVITIES, OTHER_ACTIVITIES.other.color);
const draggedLifts = Object.entries(LIFT_TYPES)
  .filter(([, v]) => v.dashed)
  .map(([k]) => k);

export const zoomWidth = (a: number, b: number): ExpressionSpecification => [
  'interpolate',
  ['exponential', 1.6],
  ['zoom'],
  12,
  a,
  17,
  b,
];

/** Couleur d'un parcours d'orientation (violet par défaut). */
const orientColor: ExpressionSpecification = ['downcase', ['coalesce', ['get', 'color'], COURSE_COLORS[0]]];
/** Taille selon le zoom, multipliée par la taille choisie pour le parcours. */
const byMarkScale = (a: number, b: number): ExpressionSpecification => {
  const k: ExpressionSpecification = ['coalesce', ['get', 'markScale'], 1];
  return ['interpolate', ['linear'], ['zoom'], 12, ['*', a, k], 17, ['*', b, k]];
};
const legWidth: ExpressionSpecification = [
  'interpolate',
  ['exponential', 1.6],
  ['zoom'],
  12,
  ['*', 1.2, ['coalesce', ['get', 'legWidth'], 1]],
  17,
  ['*', 3, ['coalesce', ['get', 'legWidth'], 1]],
];
const textHalo = { 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 };

export const CALQUES: Calque[] = [
  // Forêt et arbres d'abord : l'ombrage du relief se pose par-dessus (comme sur un plan peint).
  {
    id: 'forest',
    label: 'Forêt',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#7fae6a',
    layers: [
      {
        id: 'forest-fill',
        type: 'fill',
        source: SOURCE_ID,
        filter: all(isLayer('forest'), areaOnly, notClearing),
        paint: { 'fill-color': '#8fbc73', 'fill-opacity': 0.7 },
      },
      {
        id: 'forest-outline',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('forest'), areaOnly, notClearing),
        paint: { 'line-color': '#5e8c4a', 'line-width': 0.6, 'line-opacity': 0.6 },
      },
      {
        // Zones où la forêt est effacée : invisibles, mais on peut les toucher pour les modifier.
        id: 'forest-clearing',
        type: 'fill',
        source: SOURCE_ID,
        filter: all(isLayer('forest'), isClearing),
        paint: { 'fill-color': '#ffffff', 'fill-opacity': 0 },
      },
      {
        id: 'forest-clearing-outline',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('forest'), isClearing),
        minzoom: 14,
        paint: { 'line-color': '#8d6e63', 'line-width': 1, 'line-dasharray': [2, 2], 'line-opacity': 0.45 },
      },
    ],
  },
  {
    id: 'lidarTrees',
    label: 'Arbres en relief (LiDAR HD)',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#3e6b2f',
    intensity: 0.85,
    layers: [
      { id: 'lidar-trees', type: 'raster', source: 'lidar-trees', paint: { 'raster-opacity': 0.85 } },
      {
        // Efface les arbres de l'image LiDAR (et de la photo) dans les zones « forêt effacée ».
        id: 'lidar-trees-clearing',
        type: 'fill',
        source: SOURCE_ID,
        filter: all(isLayer('forest'), isClearing),
        paint: { 'fill-color': '#f7f9fc', 'fill-opacity': 1, 'fill-antialias': false },
      },
    ],
  },
  {
    // Réglages (couleur, force, lumière) dans la section « Style du plan ».
    id: 'shading',
    label: 'Ombrage du relief',
    group: 'Terrain',
    defaultVisible: true,
    swatch: DEFAULT_SHADING.color,
    layers: [{ id: 'shading', type: 'hillshade', source: SHADE_DEM_SOURCE_ID, paint: hillshadePaint(DEFAULT_SHADING) }],
  },
  {
    id: 'lidarRelief',
    label: 'Détails fins du relief (LiDAR HD)',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#7a7a7a',
    layers: [{ id: 'lidar-relief', type: 'raster', source: 'lidar-relief', paint: { 'raster-opacity': DEFAULT_SHADING.fine } }],
  },
  {
    id: 'lidarClass',
    label: 'Carte LiDAR : sol, végétation, bâtiments',
    group: 'Terrain',
    defaultVisible: false,
    swatch: '#3f7d3a',
    intensity: 0.7,
    layers: [{ id: 'lidar-class', type: 'raster', source: 'lidar-class', paint: { 'raster-opacity': 0.7 } }],
  },
  {
    id: 'hillshade',
    label: 'Relief mondial (hors France)',
    group: 'Terrain',
    defaultVisible: false,
    swatch: '#9a9a9a',
    layers: [
      {
        id: 'hillshade',
        type: 'hillshade',
        source: TERRAIN_SOURCE_ID,
        paint: {
          'hillshade-exaggeration': 0.55,
          'hillshade-shadow-color': '#5b6475',
          'hillshade-highlight-color': '#ffffff',
          'hillshade-accent-color': '#8b93a3',
        },
      },
    ],
  },
  {
    // Dessinés par une couche three.js à part (voir trees3d.ts), seulement en vue 3D.
    id: 'trees3d',
    label: 'Arbres 3D (en vue 3D)',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#2f5a2a',
    layers: [],
  },
  {
    id: 'rock',
    label: 'Rochers, éboulis et falaises',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#bdb6ab',
    layers: [
      {
        id: 'rock-fill',
        type: 'fill',
        source: SOURCE_ID,
        filter: all(isLayer('rock'), areaOnly),
        paint: { 'fill-color': '#c9c2b6', 'fill-opacity': 0.75 },
      },
      {
        id: 'rock-cliff',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('rock'), lineOnly),
        paint: { 'line-color': '#6f665b', 'line-width': zoomWidth(1, 3) },
      },
    ],
  },
  {
    id: 'water',
    label: 'Lacs et ruisseaux',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#7cbde8',
    layers: [
      {
        id: 'water-fill',
        type: 'fill',
        source: SOURCE_ID,
        filter: all(isLayer('water'), areaOnly),
        paint: { 'fill-color': '#9fd0f0' },
      },
      {
        id: 'water-line',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('water'), lineOnly),
        paint: {
          'line-color': '#5aa9e6',
          'line-width': ['match', ['get', 'kind'], 'river', 2.5, 1.2] as ExpressionSpecification,
        },
      },
    ],
  },
  {
    id: 'roads',
    label: 'Routes',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#ffffff',
    layers: [
      {
        id: 'roads-casing',
        type: 'line',
        source: SOURCE_ID,
        filter: isLayer('roads'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#8a8a8a', 'line-width': zoomWidth(2.5, 9) },
      },
      {
        id: 'roads-fill',
        type: 'line',
        source: SOURCE_ID,
        filter: isLayer('roads'),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': zoomWidth(1.5, 7) },
      },
    ],
  },
  {
    id: 'paths',
    label: 'Chemins et sentiers',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#8d6e63',
    layers: [
      {
        id: 'paths-line',
        type: 'line',
        source: SOURCE_ID,
        filter: isLayer('paths'),
        paint: {
          'line-color': '#8d6e63',
          'line-width': zoomWidth(0.8, 2.2),
          'line-dasharray': [3, 2],
        },
      },
    ],
  },
  {
    id: 'buildings',
    label: 'Bâtiments',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#b9a99a',
    layers: [
      {
        id: 'buildings-fill',
        type: 'fill',
        source: SOURCE_ID,
        filter: isLayer('buildings'),
        paint: { 'fill-color': '#c4b3a3', 'fill-outline-color': '#8a7766' },
      },
      {
        // Bâtiments en volume, seulement en vue 3D (hauteur OSM, sinon 8 m).
        id: 'buildings-3d',
        type: 'fill-extrusion',
        source: SOURCE_ID,
        filter: all(isLayer('buildings'), areaOnly),
        minzoom: 13,
        paint: {
          'fill-extrusion-color': '#d8cbbd',
          'fill-extrusion-height': ['coalesce', ['get', 'height'], 8] as ExpressionSpecification,
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.95,
          'fill-extrusion-vertical-gradient': true,
        },
      },
    ],
  },
  {
    id: 'skiArea',
    label: 'Domaine skiable et secteurs',
    group: 'Domaine skiable',
    defaultVisible: true,
    swatch: '#6a5acd',
    items: [
      { kind: 'domain', label: 'Limite du domaine skiable', color: '#6a5acd', dashed: true },
      { kind: 'sector', label: 'Secteurs du domaine', color: '#00695c', dashed: true },
    ],
    layers: [
      {
        id: 'skiarea-line',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('skiArea'), ['!=', ['get', 'kind'], 'sector']),
        paint: { 'line-color': '#6a5acd', 'line-width': 1.5, 'line-dasharray': [4, 3], 'line-opacity': 0.8 },
      },
      {
        id: 'sector-line',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('skiArea'), ['==', ['get', 'kind'], 'sector']),
        layout: { 'line-join': 'round' },
        paint: { 'line-color': '#00695c', 'line-width': zoomWidth(1, 2.2), 'line-dasharray': [1, 2], 'line-opacity': 0.75 },
      },
      {
        // Nom du secteur en grandes capitales espacées, au milieu de la zone.
        id: 'labels:sectors',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(isLayer('skiArea'), ['==', ['get', 'kind'], 'sector']),
        layout: {
          'text-field': ['upcase', ['coalesce', ['get', 'name'], '']] as ExpressionSpecification,
          'text-font': FONT_BOLD,
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 13, 16, 24] as ExpressionSpecification,
          'text-letter-spacing': 0.25,
          'text-max-width': 14,
        },
        paint: { 'text-color': '#00695c', 'text-opacity': 0.8, ...textHalo },
      },
    ],
  },
  {
    id: 'pistes',
    label: 'Pistes de ski alpin',
    group: 'Domaine skiable',
    defaultVisible: true,
    items: Object.entries(PISTE_DIFFICULTIES).map(([kind, v]) => ({ kind, label: v.label, color: v.color, ...(kind === 'rando' ? { dashed: true } : {}) })),
    layers: [
      {
        id: 'pistes-area',
        type: 'fill',
        source: SOURCE_ID,
        filter: all(isLayer('pistes'), areaOnly),
        paint: { 'fill-color': pisteColor, 'fill-opacity': 0.22 },
      },
      {
        id: 'pistes-casing',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('pistes'), lineOnly),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': zoomWidth(3.5, 10), 'line-opacity': 0.9 },
      },
      {
        id: 'pistes-line',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('pistes'), lineOnly, notRando),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': pisteColor, 'line-width': zoomWidth(2, 6.5) },
      },
      {
        // Ski de randonnée : tirets (on monte à peaux de phoque).
        id: 'pistes-rando',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('pistes'), lineOnly, isRando),
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: { 'line-color': PISTE_DIFFICULTIES.rando.color, 'line-width': zoomWidth(1.8, 5), 'line-dasharray': [2.2, 1.4] },
      },
      {
        // Espace débutant : pastille verte (pictogramme de pousse) au milieu de la zone ou du tracé.
        id: 'pistes-debutant',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(isLayer('pistes'), ['==', ['get', 'kind'], 'debutant']),
        layout: {
          'icon-image': 'piste-debutant',
          'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 17, 0.9] as ExpressionSpecification,
          'icon-allow-overlap': true,
          'text-field': ['coalesce', ['get', 'name'], 'Espace débutant'],
          'text-font': FONT_BOLD,
          'text-size': 12,
          'text-anchor': 'top',
          'text-offset': [0, 1.8],
          'text-optional': true,
          'text-max-width': 10,
        },
        paint: { 'text-color': '#2e7d32', ...textHalo },
      },
      {
        id: 'labels:pistes',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(isLayer('pistes'), lineOnly),
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name'], ['get', 'ref'], ''],
          'text-font': FONT_BOLD,
          'text-size': 12,
          'text-offset': [0, -1],
        },
        paint: { 'text-color': pisteColor, ...textHalo },
      },
    ],
  },
  {
    id: 'activities',
    label: 'Fond, raquettes, luge…',
    group: 'Domaine skiable',
    defaultVisible: true,
    items: Object.entries(OTHER_ACTIVITIES).map(([kind, v]) => ({ kind, label: v.label, color: v.color, dashed: true })),
    layers: [
      {
        id: 'activities-line',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('activities'), lineOnly),
        paint: { 'line-color': activityColor, 'line-width': zoomWidth(1.5, 4), 'line-dasharray': [2, 1.5] },
      },
      {
        id: 'activities-area',
        type: 'fill',
        source: SOURCE_ID,
        filter: all(isLayer('activities'), areaOnly),
        paint: { 'fill-color': activityColor, 'fill-opacity': 0.2 },
      },
      {
        id: 'labels:activities',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(isLayer('activities'), lineOnly),
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name'], ''],
          'text-font': FONT_REGULAR,
          'text-size': 11,
          'text-offset': [0, -0.9],
        },
        paint: { 'text-color': activityColor, ...textHalo },
      },
    ],
  },
  {
    id: 'lifts',
    label: 'Remontées mécaniques',
    group: 'Domaine skiable',
    defaultVisible: true,
    items: [
      ...Object.entries(LIFT_TYPES).map(([kind, v]) => ({ kind, label: v.label, color: '#1b1b1b', dashed: v.dashed })),
      { kind: 'station', label: 'Gares (départ / arrivée)', color: '#1b1b1b' },
    ],
    layers: [
      {
        id: 'lifts-cable',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('lifts'), lineOnly, ['!', ['in', ['get', 'kind'], ['literal', draggedLifts]]]),
        paint: { 'line-color': '#1b1b1b', 'line-width': zoomWidth(1.6, 3.5) },
      },
      {
        id: 'lifts-drag',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('lifts'), lineOnly, ['in', ['get', 'kind'], ['literal', draggedLifts]]),
        paint: { 'line-color': '#1b1b1b', 'line-width': zoomWidth(1.4, 3), 'line-dasharray': [2.5, 1.2] },
      },
      {
        id: 'lifts-station',
        type: 'circle',
        source: SOURCE_ID,
        filter: all(isLayer('lifts'), ['==', ['get', 'kind'], 'station']),
        paint: {
          'circle-color': '#1b1b1b',
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 17, 6] as ExpressionSpecification,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.2,
        },
      },
      {
        // Pictogramme du type de remontée au milieu du câble.
        id: 'lifts-icon',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(isLayer('lifts'), lineOnly),
        minzoom: 13,
        layout: {
          'symbol-placement': 'line-center',
          'icon-image': ['concat', 'lift-', ['get', 'kind']] as ExpressionSpecification,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.26, 17, 0.42] as ExpressionSpecification,
          'icon-rotation-alignment': 'viewport',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      },
      {
        id: 'labels:lifts',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(isLayer('lifts'), lineOnly),
        layout: {
          'symbol-placement': 'line-center',
          'text-field': ['coalesce', ['get', 'name'], ''],
          'text-font': FONT_BOLD,
          'text-size': 11,
          'text-offset': [0, -0.9],
        },
        paint: { 'text-color': '#1b1b1b', ...textHalo },
      },
    ],
  },
  {
    id: 'equipment',
    label: 'Équipements du domaine',
    group: 'Domaine skiable',
    defaultVisible: true,
    items: Object.entries(EQUIPMENT).map(([kind, v]) => ({
      kind,
      label: v.label,
      color: v.color,
      dashed: v.line,
      ...('icon' in v ? { icon: v.icon } : {}),
    })),
    layers: [
      {
        // Liseré bleu clair en pointillés le long des pistes enneigées artificiellement.
        id: 'equipment-snowmaking',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('equipment'), ['==', ['get', 'kind'], 'snowmaking_piste']),
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': EQUIPMENT.snowmaking_piste.color,
          'line-width': zoomWidth(1, 2.5),
          'line-offset': zoomWidth(3, 8),
          'line-dasharray': [0.5, 2],
        },
      },
      {
        id: 'equipment-fences',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('equipment'), lineOnly, ['in', ['get', 'kind'], ['literal', ['net', 'snow_fence']]]),
        paint: { 'line-color': equipmentColor, 'line-width': zoomWidth(1.5, 3.5), 'line-dasharray': [1, 0.6] },
      },
      {
        // Réseaux techniques : canalisations de neige et câbles électriques (trait plein)…
        id: 'equipment-networks',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('equipment'), lineOnly, ['in', ['get', 'kind'], ['literal', ['snow_pipe', 'power_line']]]),
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['coalesce', ['get', 'color'], equipmentColor] as ExpressionSpecification,
          'line-width': zoomWidth(1.2, 3.2),
        },
      },
      {
        // … et câbles de dialogue (pointillés).
        id: 'equipment-networks-com',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('equipment'), lineOnly, ['==', ['get', 'kind'], 'com_line']),
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': ['coalesce', ['get', 'color'], equipmentColor] as ExpressionSpecification,
          'line-width': zoomWidth(1, 2.6),
          'line-dasharray': [2, 1.5],
        },
      },
      {
        id: 'labels:equipment-networks',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(isLayer('equipment'), lineOnly, ['in', ['get', 'kind'], ['literal', [...NETWORK_KINDS]]]),
        minzoom: 15.5,
        layout: {
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name'], ''],
          'text-font': FONT_REGULAR,
          'text-size': 10,
          'text-offset': [0, -0.8],
        },
        paint: { 'text-color': ['coalesce', ['get', 'color'], equipmentColor] as ExpressionSpecification, ...textHalo },
      },
      {
        id: 'equipment-pylons',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(isLayer('equipment'), ['==', ['get', 'kind'], 'pylon']),
        minzoom: 14.5,
        layout: {
          'icon-image': 'icon-pylon',
          'icon-size': 0.3,
          'icon-allow-overlap': true,
          'text-field': ['step', ['zoom'], '', 16.5, ['coalesce', ['get', 'ref'], '']] as ExpressionSpecification,
          'text-font': FONT_REGULAR,
          'text-size': 10,
          'text-anchor': 'left',
          'text-offset': [0.8, 0],
          'text-optional': true,
        },
        paint: { 'text-color': '#37474f', ...textHalo },
      },
      {
        id: 'equipment-points',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(
          isLayer('equipment'),
          ['in', ['get', 'kind'], ['literal', ['snow_cannon', 'snow_lance', 'snow_plant', 'transformer', 'winch_anchor']]],
        ),
        minzoom: 13.5,
        layout: {
          'icon-image': ['concat', 'equip-', ['get', 'kind']] as ExpressionSpecification,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 13.5, 0.22, 17, 0.38] as ExpressionSpecification,
          'icon-allow-overlap': true,
          // Numéro des canons (ou nom) quand on est assez près.
          'text-field': ['step', ['zoom'], '', 16, ['coalesce', ['get', 'ref'], ['get', 'name'], '']] as ExpressionSpecification,
          'text-font': FONT_REGULAR,
          'text-size': 10,
          'text-anchor': 'left',
          'text-offset': [0.9, 0],
          'text-optional': true,
        },
        paint: { 'text-color': '#01579b', ...textHalo },
      },
    ],
  },
  {
    id: 'peaks',
    label: 'Sommets et cols',
    group: 'Terrain',
    defaultVisible: true,
    swatch: '#5d4037',
    layers: [
      {
        id: 'peaks-symbol',
        type: 'symbol',
        source: SOURCE_ID,
        filter: isLayer('peaks'),
        layout: {
          'icon-image': ['match', ['get', 'kind'], 'saddle', 'icon-saddle', 'icon-peak'] as ExpressionSpecification,
          'icon-size': 0.5,
          'text-field': [
            'format',
            ['coalesce', ['get', 'name'], ''],
            { 'font-scale': 1 },
            ['case', ['has', 'ele'], ['concat', '\n', ['get', 'ele'], ' m'], ''],
            { 'font-scale': 0.85 },
          ] as ExpressionSpecification,
          'text-font': FONT_BOLD,
          'text-size': 11,
          'text-anchor': 'top',
          'text-offset': [0, 0.6],
          'text-optional': true,
        },
        paint: { 'text-color': '#4e342e', ...textHalo },
      },
    ],
  },
  {
    id: 'fun',
    label: 'Espaces ludiques (snowpark, luge…)',
    group: 'Domaine skiable',
    defaultVisible: true,
    items: Object.entries(FUN_ZONES).map(([kind, v]) => ({ kind, label: v.label, color: v.color, icon: v.icon })),
    layers: [
      {
        id: 'fun-area',
        type: 'fill',
        source: SOURCE_ID,
        filter: all(isLayer('fun'), areaOnly),
        paint: { 'fill-color': funColor, 'fill-opacity': 0.18 },
      },
      {
        id: 'fun-outline',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('fun'), areaOnly),
        layout: { 'line-join': 'round' },
        paint: { 'line-color': funColor, 'line-width': zoomWidth(1, 2.5), 'line-dasharray': [3, 1.5] },
      },
      {
        // La pastille : rond coloré avec pictogramme, nom et petit texte d'information.
        id: 'fun-badge',
        type: 'symbol',
        source: SOURCE_ID,
        filter: isLayer('fun'),
        layout: {
          'icon-image': ['concat', 'fun-', ['get', 'kind']] as ExpressionSpecification,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.55, 17, 0.95] as ExpressionSpecification,
          'icon-allow-overlap': true,
          'text-field': [
            'format',
            ['coalesce', ['get', 'name'], ''],
            { 'font-scale': 1 },
            ['case', ['has', 'note'], ['concat', '\n', ['get', 'note']], ''],
            { 'font-scale': 0.8, 'text-font': ['literal', FONT_REGULAR] },
          ] as ExpressionSpecification,
          'text-font': FONT_BOLD,
          'text-size': 12,
          'text-max-width': 12,
          'text-anchor': 'top',
          'text-offset': [0, 1.9],
          'text-optional': true,
        },
        paint: { 'text-color': funColor, ...textHalo },
      },
    ],
  },
  {
    id: 'pois',
    label: 'Services et points remarquables',
    group: 'Services',
    defaultVisible: true,
    items: Object.entries(POI_CATEGORIES).map(([kind, v]) => ({ kind, label: v.label, color: v.color, icon: v.icon })),
    layers: [
      {
        id: 'pois-symbol',
        type: 'symbol',
        source: SOURCE_ID,
        filter: isLayer('pois'),
        layout: {
          'icon-image': ['concat', 'poi-', ['get', 'kind']] as ExpressionSpecification,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.32, 17, 0.5] as ExpressionSpecification,
          'icon-allow-overlap': false,
          'text-field': ['step', ['zoom'], '', 15.5, ['coalesce', ['get', 'name'], '']] as ExpressionSpecification,
          'text-font': FONT_REGULAR,
          'text-size': 11,
          'text-anchor': 'top',
          'text-offset': [0, 1.1],
          'text-optional': true,
        },
        paint: { 'text-color': '#333333', ...textHalo },
      },
    ],
  },
  {
    // Parcours d'orientation : pastilles numérotées, départ, arrivée et tracé.
    id: 'orienteering',
    label: "Parcours d'orientation",
    group: 'Services',
    defaultVisible: true,
    items: [
      { kind: 'control', label: 'Balises numérotées', color: COURSE_COLORS[0], icon: '1' },
      { kind: 'start', label: 'Départ', color: COURSE_COLORS[0], icon: 'i:triangle' },
      { kind: 'finish', label: 'Arrivée', color: COURSE_COLORS[0], icon: 'i:circle' },
      { kind: 'leg', label: 'Tracé du parcours', color: COURSE_COLORS[0] },
    ],
    layers: [
      {
        id: 'orienteering-leg',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('orienteering'), ['==', ['get', 'kind'], 'leg'], ['!=', ['get', 'legDash'], true]),
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': orientColor, 'line-width': legWidth, 'line-opacity': 0.85 },
      },
      {
        // Variante en pointillés (le motif ne peut pas changer d'un objet à l'autre dans une même couche).
        id: 'orienteering-leg-dash',
        type: 'line',
        source: SOURCE_ID,
        filter: all(isLayer('orienteering'), ['==', ['get', 'kind'], 'leg'], ['==', ['get', 'legDash'], true]),
        paint: { 'line-color': orientColor, 'line-width': legWidth, 'line-opacity': 0.85, 'line-dasharray': [2, 1.6] },
      },
      {
        // La pastille (ou le triangle / double rond) et le numéro de la balise.
        id: 'orienteering-mark',
        type: 'symbol',
        source: SOURCE_ID,
        filter: all(isLayer('orienteering'), ['==', ['geometry-type'], 'Point']),
        layout: {
          'symbol-sort-key': ['coalesce', ['get', 'num'], 0] as ExpressionSpecification,
          'icon-image': [
            'concat',
            'orient-',
            [
              'match',
              ['get', 'kind'],
              ['start', 'finish'],
              ['get', 'kind'],
              ['case', ['==', ['get', 'markShape'], 'square'], 'square', 'control'],
            ],
            '-',
            ['slice', orientColor, 1],
          ] as ExpressionSpecification,
          'icon-size': byMarkScale(0.5, 0.9),
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'text-field': ['case', ['==', ['get', 'kind'], 'control'], ['to-string', ['coalesce', ['get', 'num'], '?']], ''] as ExpressionSpecification,
          'text-font': FONT_BOLD,
          'text-size': byMarkScale(11, 19),
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': ['coalesce', ['get', 'numColor'], '#ffffff'] as ExpressionSpecification },
      },
    ],
  },
  {
    id: 'labels',
    label: 'Noms des pistes et remontées',
    group: 'Affichage',
    defaultVisible: true,
    swatch: '#333333',
    layers: [],
  },
];

/** Couches dessinées seulement en vue 3D. */
export const ONLY_3D_LAYERS = new Set(['buildings-3d']);
/** Couches masquées en vue 3D (remplacées par un dessin en volume). */
export const HIDDEN_IN_3D_LAYERS = new Set<string>(['equipment-pylons']);

/** Vrai pour une couche qui affiche des noms (contrôlée aussi par le calque « Noms »). */
export const isLabelLayer = (layerId: string): boolean => layerId.startsWith('labels:');
