/**
 * Import de fichiers de carte : KMZ et KML (Google Earth, Google My Maps…),
 * GPX (traces GPS) et GeoJSON.
 *
 * Chaque objet du fichier devient un objet du plan. Sa catégorie est devinée
 * d'après sa couleur et son nom (une ligne verte devient une piste verte, une
 * ligne nommée « Télésiège… » une remontée…), et peut être imposée à l'import.
 */
import { gpx, kml } from '@tmcw/togeojson';
import { unzipSync, strFromU8 } from 'fflate';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import type { PlanLayerId } from '../osm/convert';
import { newUserId, type EditableFeature } from './store';
import type { Shape } from './schema';

/** Objets lus dans un fichier, avant d'être rangés dans le plan. */
export interface ImportedItem {
  shape: Shape;
  geometry: Geometry;
  name?: string;
  /** Couleur du trait ou du symbole dans le fichier (#rrggbb). */
  color?: string;
}

// ---------- Lecture des fichiers ----------

/** Lit un fichier KMZ, KML, GPX ou GeoJSON et renvoie ses objets. */
export async function readGeoFile(file: File): Promise<ImportedItem[]> {
  const name = file.name.toLowerCase();
  let fc: FeatureCollection<Geometry | null>;
  if (name.endsWith('.kmz')) {
    fc = kml(parseXml(kmlFromKmz(new Uint8Array(await file.arrayBuffer()))));
  } else if (name.endsWith('.kml')) {
    fc = kml(parseXml(await file.text()));
  } else if (name.endsWith('.gpx')) {
    fc = gpx(parseXml(await file.text()));
  } else if (name.endsWith('.geojson') || name.endsWith('.json')) {
    fc = JSON.parse(await file.text()) as FeatureCollection<Geometry | null>;
    if (fc?.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new Error("Ce fichier n'est pas un GeoJSON lisible.");
  } else {
    throw new Error('Format non reconnu : choisissez un fichier .kmz, .kml, .gpx ou .geojson.');
  }
  const items = itemsFromFeatures(fc.features);
  if (items.length === 0) throw new Error('Aucun objet (point, ligne ou zone) trouvé dans ce fichier.');
  return items;
}

/** Un KMZ est un dossier compressé (zip) qui contient un fichier KML. */
export function kmlFromKmz(bytes: Uint8Array): string {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error("Ce fichier KMZ est illisible (il n'est pas compressé correctement).");
  }
  const names = Object.keys(files).filter((n) => n.toLowerCase().endsWith('.kml'));
  // Le fichier principal s'appelle en général doc.kml.
  const main = names.find((n) => n.toLowerCase().endsWith('doc.kml')) ?? names[0];
  if (!main) throw new Error('Ce fichier KMZ ne contient pas de carte KML.');
  return strFromU8(files[main]);
}

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Fichier illisible (XML invalide).');
  return doc;
}

const drop3d = (c: Position): Position => [c[0], c[1]];

/** Découpe les géométries multiples et enlève l'altitude (le plan est en 2D). */
export function splitGeometry(g: Geometry | null): { shape: Shape; geometry: Geometry }[] {
  if (!g) return [];
  switch (g.type) {
    case 'Point':
      return [{ shape: 'point', geometry: { type: 'Point', coordinates: drop3d(g.coordinates) } }];
    case 'MultiPoint':
      return g.coordinates.map((c) => ({ shape: 'point' as const, geometry: { type: 'Point', coordinates: drop3d(c) } }));
    case 'LineString':
      return g.coordinates.length >= 2
        ? [{ shape: 'line', geometry: { type: 'LineString', coordinates: g.coordinates.map(drop3d) } }]
        : [];
    case 'MultiLineString':
      return g.coordinates.flatMap((l) => splitGeometry({ type: 'LineString', coordinates: l }));
    case 'Polygon':
      return g.coordinates[0]?.length >= 4
        ? [{ shape: 'area', geometry: { type: 'Polygon', coordinates: g.coordinates.map((r) => r.map(drop3d)) } }]
        : [];
    case 'MultiPolygon':
      return g.coordinates.flatMap((p) => splitGeometry({ type: 'Polygon', coordinates: p }));
    case 'GeometryCollection':
      return g.geometries.flatMap(splitGeometry);
  }
}

function colorOf(props: Record<string, unknown>): string | undefined {
  for (const key of ['stroke', 'marker-color', 'fill', 'color']) {
    const v = props[key];
    if (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v)) return v.startsWith('#') ? v : `#${v}`;
  }
  return undefined;
}

export function itemsFromFeatures(features: Feature<Geometry | null>[]): ImportedItem[] {
  const out: ImportedItem[] = [];
  for (const f of features) {
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const name = typeof props.name === 'string' && props.name.trim() ? props.name.trim() : undefined;
    const color = colorOf(props);
    for (const part of splitGeometry(f.geometry)) out.push({ ...part, ...(name ? { name } : {}), ...(color ? { color } : {}) });
  }
  return out;
}

// ---------- Catégorie devinée ----------

export interface Target {
  layer: PlanLayerId;
  kind: string;
}

const norm = (s: string | undefined): string =>
  (s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

/** Couleur de piste la plus proche d'une couleur quelconque (ou undefined si trop différente). */
export function pisteFromColor(hex: string | undefined): string | undefined {
  if (!hex) return undefined;
  const n = Number.parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 70) return 'noire';
  if (max - min < 40) return max < 130 ? 'noire' : undefined; // gris : pas une couleur de piste
  if (r >= g && r >= b) return g > 140 && r > 200 ? 'horspiste' : 'rouge'; // orange / jaune → itinéraire
  if (g >= r && g >= b) return 'verte';
  return 'bleue';
}

const LIFT_WORDS: [RegExp, string][] = [
  [/telepherique|cable car/, 'cable_car'],
  [/telecabine|gondola|tcd/, 'gondola'],
  [/telemix/, 'mixed_lift'],
  [/telesiege|tsd|chair|\bts\b/, 'chair_lift'],
  [/teleski|tire-fesses|\btk\b|drag|perche/, 'drag_lift'],
  [/fil neige|rope/, 'rope_tow'],
  [/tapis/, 'magic_carpet'],
];

const POI_WORDS: [RegExp, string][] = [
  [/restaurant|resto|auberge/, 'restaurant'],
  [/\bbar\b|cafe|buvette/, 'bar'],
  [/\bwc\b|toilette/, 'toilets'],
  [/parking/, 'parking'],
  [/secours|poste de secours|first aid/, 'first_aid'],
  [/info|office de tourisme/, 'info'],
  [/forfait|caisse|billet/, 'tickets'],
  [/location|loueur/, 'rental'],
  [/ecole|esf|ess\b/, 'ski_school'],
  [/hotel|refuge|gite|chalet/, 'lodging'],
  [/abri/, 'shelter'],
  [/point de vue|panorama|belvedere/, 'viewpoint'],
  [/pique-nique|picnic/, 'picnic'],
  [/navette|bus/, 'bus'],
  [/chapelle|eglise/, 'worship'],
];

/** Devine où ranger un objet importé, d'après sa forme, son nom et sa couleur. */
export function guessTarget(item: ImportedItem): Target {
  const n = norm(item.name);
  if (item.shape === 'point') {
    if (/sommet|pic\b|col\b|peak/.test(n)) return { layer: 'peaks', kind: /col\b/.test(n) ? 'saddle' : 'peak' };
    if (/canon|enneigeur/.test(n)) return { layer: 'equipment', kind: 'snow_cannon' };
    if (/gare|depart|arrivee/.test(n)) return { layer: 'lifts', kind: 'station' };
    const poi = POI_WORDS.find(([re]) => re.test(n));
    return { layer: 'pois', kind: poi ? poi[1] : 'info' };
  }
  if (item.shape === 'area') {
    if (/foret|bois|sapin/.test(n)) return { layer: 'forest', kind: 'mixed' };
    if (/batiment|chalet|hotel|immeuble/.test(n)) return { layer: 'buildings', kind: 'yes' };
    if (/lac|retenue|etang/.test(n)) return { layer: 'water', kind: 'lake' };
    if (/rocher|eboulis|falaise/.test(n)) return { layer: 'rock', kind: 'bare_rock' };
    if (/domaine/.test(n)) return { layer: 'skiArea', kind: 'domain' };
    return { layer: 'pistes', kind: pisteFromColor(item.color) ?? 'inconnue' };
  }
  const lift = LIFT_WORDS.find(([re]) => re.test(n));
  if (lift) return { layer: 'lifts', kind: lift[1] };
  if (/sentier|chemin|randonnee|balade/.test(n)) return { layer: 'paths', kind: 'path' };
  if (/route/.test(n)) return { layer: 'roads', kind: 'unclassified' };
  if (/filet/.test(n)) return { layer: 'equipment', kind: 'net' };
  if (/fond|nordique/.test(n)) return { layer: 'activities', kind: 'nordic' };
  if (/raquette/.test(n)) return { layer: 'activities', kind: 'hike' };
  if (/luge/.test(n)) return { layer: 'activities', kind: 'sled' };
  return { layer: 'pistes', kind: pisteFromColor(item.color) ?? 'inconnue' };
}

/** Choix proposés dans la fenêtre d'import, pour chaque forme. */
export const IMPORT_CHOICES: Record<Shape, { value: string; label: string }[]> = {
  line: [
    { value: 'guess', label: 'Deviner (couleur et nom : pistes, remontées, chemins…)' },
    { value: 'pistes', label: 'Pistes (couleur d’après le fichier)' },
    { value: 'lifts:chair_lift', label: 'Remontées (télésièges)' },
    { value: 'lifts:drag_lift', label: 'Remontées (téléskis)' },
    { value: 'paths:path', label: 'Chemins et sentiers' },
    { value: 'activities:other', label: 'Autres activités (fond, raquettes, luge…)' },
    { value: 'skip', label: 'Ne pas importer les lignes' },
  ],
  point: [
    { value: 'guess', label: 'Deviner (d’après le nom : restaurant, WC, parking…)' },
    { value: 'pois:info', label: 'Services (à préciser ensuite)' },
    { value: 'equipment:snow_cannon', label: 'Canons à neige' },
    { value: 'peaks:peak', label: 'Sommets' },
    { value: 'skip', label: 'Ne pas importer les points' },
  ],
  area: [
    { value: 'guess', label: 'Deviner (d’après le nom et la couleur)' },
    { value: 'forest:mixed', label: 'Forêt' },
    { value: 'pistes', label: 'Pistes en zone (couleur d’après le fichier)' },
    { value: 'skiArea:domain', label: 'Limite du domaine skiable' },
    { value: 'buildings:yes', label: 'Bâtiments' },
    { value: 'skip', label: 'Ne pas importer les zones' },
  ],
};

/** Catégorie d'un objet selon le choix fait dans la fenêtre d'import. */
export function targetFor(item: ImportedItem, choice: string): Target | null {
  if (choice === 'skip') return null;
  if (choice === 'guess') return guessTarget(item);
  if (choice === 'pistes') return { layer: 'pistes', kind: pisteFromColor(item.color) ?? 'inconnue' };
  const [layer, kind] = choice.split(':');
  return { layer: layer as PlanLayerId, kind };
}

/** Transforme les objets importés en objets du plan (dessinés par l'utilisateur). */
export function toPlanFeatures(items: ImportedItem[], choices: Record<Shape, string>): EditableFeature[] {
  const out: EditableFeature[] = [];
  for (const item of items) {
    const t = targetFor(item, choices[item.shape]);
    if (!t) continue;
    const props: EditableFeature['properties'] = {
      id: newUserId(),
      source: 'user',
      layer: t.layer,
      kind: t.kind,
      area: item.shape === 'area',
    };
    if (item.name) props.name = item.name;
    out.push({ type: 'Feature', geometry: item.geometry, properties: props });
  }
  return out;
}
