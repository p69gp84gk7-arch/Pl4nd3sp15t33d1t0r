/**
 * Ce que l'on peut dessiner : pour chaque calque, les formes permises
 * (point, ligne, zone) et les types proposés dans la fiche d'un objet.
 */
import {
  EQUIPMENT,
  FUN_ZONES,
  LIFT_TYPES,
  OTHER_ACTIVITIES,
  PISTE_DIFFICULTIES,
  POI_CATEGORIES,
} from '../osm/categories';
import type { PlanLayerId } from '../osm/convert';

export type Shape = 'point' | 'line' | 'area';

export interface KindOption {
  kind: string;
  label: string;
  /** Formes pour lesquelles ce type a du sens (toutes si absent). */
  shapes?: Shape[];
}

/** Champs de la fiche d'un objet. */
export type FieldKey = 'name' | 'ref' | 'ele' | 'height' | 'seats' | 'note';

export interface LayerSchema {
  label: string;
  shapes: Shape[];
  kinds: KindOption[];
  /** Champs supplémentaires proposés dans la fiche. */
  fields: FieldKey[];
}

const fromTable = (t: Record<string, { label: string }>, shapes?: Shape[]): KindOption[] =>
  Object.entries(t).map(([kind, v]) => ({ kind, label: v.label, ...(shapes ? { shapes } : {}) }));

export const SCHEMA: Record<PlanLayerId, LayerSchema> = {
  pistes: {
    label: 'Piste de ski alpin',
    shapes: ['line', 'area'],
    kinds: fromTable(PISTE_DIFFICULTIES),
    fields: ['name', 'ref'],
  },
  activities: {
    label: 'Fond, raquettes, luge…',
    shapes: ['line', 'area'],
    // Le ski de randonnée se trace désormais avec les pistes.
    kinds: fromTable(OTHER_ACTIVITIES).filter((k) => k.kind !== 'skitour'),
    fields: ['name', 'ref'],
  },
  lifts: {
    label: 'Remontée mécanique',
    shapes: ['line', 'point'],
    kinds: [...fromTable(LIFT_TYPES, ['line']), { kind: 'station', label: 'Gare (départ / arrivée)', shapes: ['point'] }],
    fields: ['name', 'ref', 'seats', 'ele', 'height', 'note'],
  },
  equipment: {
    label: 'Équipement du domaine',
    shapes: ['point', 'line'],
    kinds: Object.entries(EQUIPMENT).map(([kind, v]) => ({
      kind,
      label: v.label,
      shapes: [v.line ? 'line' : 'point'] as Shape[],
    })),
    fields: ['name', 'ref', 'height', 'note'],
  },
  pois: {
    label: 'Service / point remarquable',
    shapes: ['point'],
    kinds: fromTable(POI_CATEGORIES),
    fields: ['name', 'ele', 'note'],
  },
  peaks: {
    label: 'Sommet ou col',
    shapes: ['point'],
    kinds: [
      { kind: 'peak', label: 'Sommet' },
      { kind: 'saddle', label: 'Col' },
    ],
    fields: ['name', 'ele'],
  },
  paths: {
    label: 'Chemin ou sentier',
    shapes: ['line'],
    kinds: [
      { kind: 'path', label: 'Sentier' },
      { kind: 'track', label: 'Piste forestière / 4x4' },
      { kind: 'footway', label: 'Chemin piéton' },
      { kind: 'steps', label: 'Escalier' },
      { kind: 'bridleway', label: 'Chemin équestre' },
      { kind: 'cycleway', label: 'Piste cyclable' },
    ],
    fields: ['name'],
  },
  roads: {
    label: 'Route',
    shapes: ['line'],
    kinds: [
      { kind: 'primary', label: 'Route principale' },
      { kind: 'secondary', label: 'Route secondaire' },
      { kind: 'tertiary', label: 'Route locale' },
      { kind: 'unclassified', label: 'Petite route' },
      { kind: 'residential', label: 'Rue' },
      { kind: 'service', label: "Voie d'accès / parking" },
    ],
    fields: ['name', 'ref'],
  },
  forest: {
    label: 'Forêt',
    shapes: ['area'],
    kinds: [
      { kind: 'mixed', label: 'Forêt mixte' },
      { kind: 'needleleaved', label: 'Résineux (sapins, pins…)' },
      { kind: 'broadleaved', label: 'Feuillus (hêtres, chênes…)' },
      { kind: 'clearing', label: 'Forêt effacée (coupe, clairière)' },
    ],
    fields: ['name'],
  },
  rock: {
    label: 'Rochers et falaises',
    shapes: ['area', 'line'],
    kinds: [
      { kind: 'bare_rock', label: 'Rocher', shapes: ['area'] },
      { kind: 'scree', label: 'Éboulis', shapes: ['area'] },
      { kind: 'shingle', label: 'Cailloux', shapes: ['area'] },
      { kind: 'cliff', label: 'Falaise', shapes: ['line'] },
    ],
    fields: ['name'],
  },
  water: {
    label: 'Eau',
    shapes: ['area', 'line'],
    kinds: [
      { kind: 'lake', label: 'Lac / retenue', shapes: ['area'] },
      { kind: 'river', label: 'Rivière', shapes: ['line'] },
      { kind: 'stream', label: 'Ruisseau', shapes: ['line'] },
    ],
    fields: ['name'],
  },
  buildings: {
    label: 'Bâtiment',
    shapes: ['area'],
    kinds: [{ kind: 'yes', label: 'Bâtiment' }],
    fields: ['name', 'height', 'note'],
  },
  fun: {
    label: 'Espace ludique (snowpark, luge…)',
    shapes: ['area', 'point'],
    kinds: fromTable(FUN_ZONES),
    fields: ['name', 'note'],
  },
  skiArea: {
    label: 'Domaine skiable et secteurs',
    shapes: ['area'],
    kinds: [
      { kind: 'domain', label: 'Limite du domaine skiable' },
      { kind: 'sector', label: 'Secteur du domaine' },
    ],
    fields: ['name'],
  },
  orienteering: {
    label: "Parcours d'orientation",
    shapes: ['point'],
    kinds: [
      { kind: 'control', label: 'Balise numérotée' },
      { kind: 'start', label: 'Départ' },
      { kind: 'finish', label: 'Arrivée' },
    ],
    fields: ['name', 'note'],
  },
};

/** Calques qui acceptent une forme donnée. */
export function layersForShape(shape: Shape): PlanLayerId[] {
  return (Object.keys(SCHEMA) as PlanLayerId[]).filter((l) => SCHEMA[l].shapes.includes(shape));
}

/** Types proposés pour un calque et une forme. */
export function kindsFor(layer: PlanLayerId, shape: Shape): KindOption[] {
  return SCHEMA[layer].kinds.filter((k) => !k.shapes || k.shapes.includes(shape));
}

/** Libellé d'un type ; si le type vient d'OpenStreetMap et n'est pas listé, on l'affiche tel quel. */
export function kindLabel(layer: PlanLayerId, kind: string): string {
  return SCHEMA[layer].kinds.find((k) => k.kind === kind)?.label ?? kind;
}

export function shapeOf(geometryType: string): Shape {
  if (geometryType === 'Point' || geometryType === 'MultiPoint') return 'point';
  if (geometryType === 'LineString' || geometryType === 'MultiLineString') return 'line';
  return 'area';
}
