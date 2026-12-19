/**
 * Transforme les données brutes d'OpenStreetMap en objets du plan :
 * chaque objet reçoit un calque (`layer`) et une sorte (`kind`)
 * qui servent ensuite à le dessiner et à le ranger dans la légende.
 */
import osmtogeojson from 'osmtogeojson';
import type { Feature, FeatureCollection, Geometry, Point, Position } from 'geojson';
import {
  OTHER_ACTIVITIES,
  type OtherActivity,
  equipmentFromTags,
  hasSnowmaking,
  liftTypeFromOsm,
  pisteDifficultyFromOsm,
  poiCategoryFromTags,
} from './categories';

export type PlanLayerId =
  | 'skiArea'
  | 'forest'
  | 'rock'
  | 'water'
  | 'roads'
  | 'paths'
  | 'buildings'
  | 'pistes'
  | 'activities'
  | 'lifts'
  | 'equipment'
  | 'peaks'
  | 'pois'
  | 'fun'
  | 'orienteering';

export interface PlanProperties {
  layer: PlanLayerId;
  /** Sous-type : couleur de piste, type de remontée, catégorie de service… */
  kind: string;
  /** true si l'objet est une surface (ex. une piste dessinée en zone). */
  area: boolean;
  name?: string;
  ref?: string;
  ele?: string;
  /** Hauteur en mètres (bâtiments, pylônes, canons ; pour une remontée : ses pylônes). */
  height?: number;
  /** Remontée : places par siège ou par cabine. */
  seats?: number;
  /** Piste ou remontée : secteur choisi à la main (sinon calculé). */
  sector?: string;
  /** Couleur propre à l'objet (#rrggbb), par exemple reprise d'un fichier KML. */
  color?: string;
  /** Remarque libre (texte de la pastille d'un espace ludique, description KML…). */
  note?: string;
  /** Parcours d'orientation : numéro de la balise. */
  num?: number;
  /** Parcours d'orientation : nom du parcours. */
  course?: string;
  /** Parcours d'orientation : taille des pastilles (1 = normale). */
  markScale?: number;
  /** Parcours d'orientation : forme des balises (rond ou carré). */
  markShape?: 'circle' | 'square';
  /** Parcours d'orientation : couleur des numéros (#rrggbb). */
  numColor?: string;
  /** Parcours d'orientation : épaisseur du trait qui relie les balises (1 = normale). */
  legWidth?: number;
  /** Parcours d'orientation : trait en pointillés. */
  legDash?: boolean;
  osmId?: string;
  /** true : l'objet n'est pas dessiné sur le plan (il reste dans la liste d'ouverture). */
  offPlan?: boolean;
}

export type PlanFeature = Feature<Geometry, PlanProperties>;
export type PlanCollection = FeatureCollection<Geometry, PlanProperties>;

type Tags = Record<string, string | undefined>;

const ROAD_CLASSES = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'service',
  'living_street',
  'road',
]);
const PATH_CLASSES = new Set(['path', 'footway', 'track', 'bridleway', 'steps', 'cycleway', 'pedestrian']);

function isArea(g: Geometry): boolean {
  return g.type === 'Polygon' || g.type === 'MultiPolygon';
}
function isLine(g: Geometry): boolean {
  return g.type === 'LineString' || g.type === 'MultiLineString';
}

/** Point représentatif d'une géométrie (centre de son rectangle englobant). */
export function representativePoint(g: Geometry): Point {
  if (g.type === 'Point') return g;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const visit = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      const [x, y] = c as Position;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    } else if (Array.isArray(c)) {
      c.forEach(visit);
    }
  };
  if (g.type === 'GeometryCollection') g.geometries.forEach((sub) => visit(representativePoint(sub).coordinates));
  else visit(g.coordinates);
  return { type: 'Point', coordinates: [(minX + maxX) / 2, (minY + maxY) / 2] };
}

/**
 * Hauteur d'un objet en mètres d'après ses étiquettes OpenStreetMap :
 * `height` (ex. « 12 », « 12 m »), sinon le nombre d'étages (`building:levels`).
 */
export function heightFromTags(tags: Tags): number | undefined {
  const h = Number.parseFloat((tags.height ?? '').replace(',', '.'));
  if (Number.isFinite(h) && h > 0 && h < 400) return h;
  const levels = Number.parseFloat(tags['building:levels'] ?? '');
  if (Number.isFinite(levels) && levels > 0 && levels < 100) {
    const roof = Number.parseFloat(tags['roof:levels'] ?? '0') || 0;
    return Math.round((levels + roof) * 3 + 1);
  }
  return undefined;
}

/** Range un objet OpenStreetMap dans zéro, un ou plusieurs calques du plan. */
export function classify(tags: Tags, geometry: Geometry, osmId?: string): PlanFeature[] {
  const out: PlanFeature[] = [];
  const name = tags.name;
  const add = (layer: PlanLayerId, kind: string, g: Geometry = geometry, extra: Partial<PlanProperties> = {}) => {
    const props: PlanProperties = { layer, kind, area: isArea(g), ...extra };
    if (name && props.name === undefined) props.name = name;
    if (osmId) props.osmId = osmId;
    out.push({ type: 'Feature', geometry: g, properties: props });
  };

  // --- Pistes et autres activités de neige ---
  const pisteType = tags['piste:type'];
  if (pisteType && !(geometry.type === 'Point')) {
    const pisteName = tags['piste:name'] ?? name;
    const ref = tags['piste:ref'] ?? tags.ref;
    const extra: Partial<PlanProperties> = {};
    if (pisteName) extra.name = pisteName;
    if (ref) extra.ref = ref;
    if (pisteType === 'skitour') {
      // Ski de randonnée : rangé avec les pistes (tracé en tirets).
      add('pistes', 'rando', geometry, extra);
    } else if (pisteType === 'downhill') {
      add('pistes', pisteDifficultyFromOsm(tags['piste:difficulty']), geometry, extra);
      if (hasSnowmaking(tags) && isLine(geometry)) add('equipment', 'snowmaking_piste', geometry, extra);
    } else if (pisteType === 'snow_park' || pisteType === 'playground') {
      // Espaces ludiques : zone avec une pastille.
      add('fun', pisteType === 'snow_park' ? 'snowpark' : 'kids', geometry, extra);
    } else {
      const activity: OtherActivity = pisteType in OTHER_ACTIVITIES ? (pisteType as OtherActivity) : 'other';
      add('activities', activity, geometry, extra);
    }
  }

  // --- Remontées mécaniques ---
  const aerialway = tags.aerialway;
  if (aerialway && aerialway !== 'pylon' && aerialway !== 'no') {
    if (aerialway === 'station') add('lifts', 'station', representativePoint(geometry));
    else if (isLine(geometry)) {
      const seats = Number.parseInt(tags['aerialway:occupancy'] ?? '', 10);
      add('lifts', liftTypeFromOsm(aerialway), geometry, seats > 0 && seats < 100 ? { seats } : {});
    }
  }

  // --- Équipements du domaine (canons à neige, filets, pylônes…) ---
  const equipment = equipmentFromTags(tags, isLine(geometry));
  if (equipment) {
    const extra: Partial<PlanProperties> = {};
    if (tags.ref) extra.ref = tags.ref;
    const height = heightFromTags(tags);
    if (height) extra.height = height;
    add('equipment', equipment, geometry, extra);
  }

  // --- Fond de carte : nature et terrain ---
  if (isArea(geometry)) {
    if (tags.landuse === 'winter_sports') add('skiArea', 'domain');
    if (tags.landuse === 'forest' || tags.natural === 'wood') add('forest', tags.leaf_type ?? 'mixed');
    if (tags.natural === 'bare_rock' || tags.natural === 'scree' || tags.natural === 'shingle') add('rock', tags.natural);
    if (tags.natural === 'water') add('water', 'lake');
    if (tags.building && tags.building !== 'no') {
      const height = heightFromTags(tags);
      add('buildings', tags.building, geometry, height ? { height } : {});
    }
  }
  if (isLine(geometry)) {
    if (tags.natural === 'cliff') add('rock', 'cliff');
    if (tags.waterway === 'river' || tags.waterway === 'stream') add('water', tags.waterway);
    const hw = tags.highway;
    if (hw && ROAD_CLASSES.has(hw)) add('roads', hw);
    else if (hw && PATH_CLASSES.has(hw)) add('paths', hw);
  }
  if (geometry.type === 'Point' && (tags.natural === 'peak' || tags.natural === 'saddle')) {
    const extra: Partial<PlanProperties> = {};
    if (tags.ele) extra.ele = tags.ele;
    add('peaks', tags.natural, geometry, extra);
  }

  // --- Services (points d'intérêt) ---
  if (aerialway !== 'station') {
    const poi = poiCategoryFromTags(tags);
    if (poi) add('pois', poi, representativePoint(geometry));
  }

  return out;
}

/** Convertit une réponse Overpass (JSON) en collection d'objets du plan. */
export function convertOverpass(overpassJson: unknown): PlanCollection {
  const raw = osmtogeojson(overpassJson, { flatProperties: true });
  const features: PlanFeature[] = [];
  for (const f of raw.features) {
    if (!f.geometry) continue;
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const tags: Tags = {};
    for (const [k, v] of Object.entries(props)) if (typeof v === 'string') tags[k] = v;
    const osmId = typeof f.id === 'string' ? f.id : (tags.id ?? undefined);
    features.push(...classify(tags, f.geometry, osmId));
  }
  return { type: 'FeatureCollection', features };
}

/** Compte les objets par calque (utile pour la légende et les tests). */
export function countByLayer(fc: PlanCollection): Partial<Record<PlanLayerId, number>> {
  const counts: Partial<Record<PlanLayerId, number>> = {};
  for (const f of fc.features) counts[f.properties.layer] = (counts[f.properties.layer] ?? 0) + 1;
  return counts;
}
