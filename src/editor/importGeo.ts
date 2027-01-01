/**
 * Import de fichiers de carte : KMZ et KML (Google Earth, Google My Maps…),
 * GPX (traces GPS) et GeoJSON.
 *
 * Chaque objet du fichier devient un objet du plan. Sa catégorie est devinée
 * d'après sa couleur et son nom (une ligne verte devient une piste verte, une
 * ligne nommée « Télésiège… » une remontée…), et peut être imposée à l'import.
 */
import { gpx, kml, kmlWithFolders, type Folder, type Root } from '@tmcw/togeojson';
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
  /** Description de l'objet dans le fichier. */
  description?: string;
  /** Dossiers qui contiennent l'objet (KML), du plus large au plus précis, et nom du document. */
  folders?: string[];
}

// ---------- Lecture des fichiers ----------

type Format = 'kmz' | 'kml' | 'gpx' | 'geojson';

/**
 * Reconnaît le format d'après le contenu (et non le nom) : sur tablette, le fichier
 * reçu peut avoir perdu son extension ou en avoir une autre (.xml, .txt…).
 */
export function detectFormat(bytes: Uint8Array, fileName = ''): Format | null {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return 'kmz'; // « PK » : fichier compressé (zip)
  const head = strFromU8(bytes.subarray(0, 4000)).replace(/^\uFEFF/, '');
  if (/<kml[\s>]/i.test(head)) return 'kml';
  if (/<gpx[\s>]/i.test(head)) return 'gpx';
  if (/^\s*[{[]/.test(head)) return 'geojson';
  const ext = fileName.toLowerCase().split('.').pop();
  return ext === 'kmz' || ext === 'kml' || ext === 'gpx' ? ext : ext === 'geojson' || ext === 'json' ? 'geojson' : null;
}

/** Lit un fichier KMZ, KML, GPX ou GeoJSON et renvoie ses objets. */
export async function readGeoFile(file: File): Promise<ImportedItem[]> {
  return readGeoBytes(new Uint8Array(await file.arrayBuffer()), file.name);
}

export function readGeoBytes(bytes: Uint8Array, fileName = ''): ImportedItem[] {
  const format = detectFormat(bytes, fileName);
  let items: ImportedItem[];
  switch (format) {
    case 'kmz':
      items = itemsFromKml(parseXml(kmlFromKmz(bytes)));
      break;
    case 'kml':
      items = itemsFromKml(parseXml(strFromU8(bytes)));
      break;
    case 'gpx':
      items = itemsFromFeatures(gpx(parseXml(strFromU8(bytes))).features);
      break;
    case 'geojson': {
      let fc: FeatureCollection<Geometry | null>;
      try {
        fc = JSON.parse(strFromU8(bytes)) as FeatureCollection<Geometry | null>;
      } catch {
        throw new Error("Ce fichier n'est pas un GeoJSON lisible.");
      }
      if (fc?.type !== 'FeatureCollection' || !Array.isArray(fc.features)) throw new Error("Ce fichier n'est pas un GeoJSON lisible.");
      items = itemsFromFeatures(fc.features);
      break;
    }
    default:
      throw new Error('Format non reconnu : choisissez un fichier .kmz, .kml, .gpx ou .geojson.');
  }
  items = dedupe(items);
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

/** Objets d'un KML, avec le nom des dossiers qui les contiennent (Google Earth range souvent par secteur). */
export function itemsFromKml(doc: Document): ItemsWithFolders {
  const docName = doc.querySelector?.('Document > name')?.textContent?.trim();
  let root: Root;
  try {
    root = kmlWithFolders(doc);
  } catch {
    return itemsFromFeatures(kml(doc).features, docName ? [docName] : []);
  }
  const out: ImportedItem[] = [];
  const walk = (children: (Folder | Feature<Geometry | null>)[], path: string[]) => {
    for (const c of children) {
      if (c.type === 'folder') walk(c.children, [...path, String(c.meta?.name ?? '').trim()].filter(Boolean));
      else out.push(...itemsFromFeatures([c], path));
    }
  };
  walk(root.children, docName ? [docName] : []);
  return out;
}
type ItemsWithFolders = ImportedItem[];

const drop3d = (c: Position): Position => [c[0], c[1]];

/**
 * Vrai pour une position utilisable. Google Earth laisse parfois un point à
 * « 0, 0 » (au large de l'Afrique) dans un tracé : il faisait dézoomer la carte
 * sur le monde entier après l'import. On l'écarte.
 */
export const isValidPosition = (c: Position): boolean =>
  Number.isFinite(c[0]) &&
  Number.isFinite(c[1]) &&
  Math.abs(c[0]) <= 180 &&
  Math.abs(c[1]) <= 90 &&
  !(Math.abs(c[0]) < 1e-6 && Math.abs(c[1]) < 1e-6);

const clean = (list: Position[]): Position[] => list.filter(isValidPosition).map(drop3d);

/** Découpe les géométries multiples, enlève l'altitude (le plan est en 2D) et les points aberrants. */
export function splitGeometry(g: Geometry | null): { shape: Shape; geometry: Geometry }[] {
  if (!g) return [];
  switch (g.type) {
    case 'Point':
      return isValidPosition(g.coordinates) ? [{ shape: 'point', geometry: { type: 'Point', coordinates: drop3d(g.coordinates) } }] : [];
    case 'MultiPoint':
      return g.coordinates.flatMap((c) => splitGeometry({ type: 'Point', coordinates: c }));
    case 'LineString': {
      const coords = clean(g.coordinates);
      return coords.length >= 2 ? [{ shape: 'line', geometry: { type: 'LineString', coordinates: coords } }] : [];
    }
    case 'MultiLineString':
      return g.coordinates.flatMap((l) => splitGeometry({ type: 'LineString', coordinates: l }));
    case 'Polygon': {
      const rings = g.coordinates.map(clean).filter((r) => r.length >= 4);
      return rings.length && clean(g.coordinates[0]).length >= 4
        ? [{ shape: 'area', geometry: { type: 'Polygon', coordinates: rings } }]
        : [];
    }
    case 'MultiPolygon':
      return g.coordinates.flatMap((p) => splitGeometry({ type: 'Polygon', coordinates: p }));
    case 'GeometryCollection':
      return g.geometries.flatMap(splitGeometry);
  }
}

function colorOf(props: Record<string, unknown>, shape: Shape): string | undefined {
  // Pour un point, la couleur du symbole compte plus que celle (inutilisée) du trait.
  // Pour une zone, c'est la couleur du remplissage (Google Earth met souvent un contour
  // d'une autre couleur, ou invisible) — sauf si la zone n'est pas remplie.
  const filled = props['fill-opacity'] !== 0 && props.fill !== undefined;
  const keys =
    shape === 'point'
      ? ['marker-color', 'icon-color', 'stroke', 'fill']
      : shape === 'area' && filled
        ? ['fill', 'stroke', 'marker-color', 'color']
        : ['stroke', 'fill', 'marker-color', 'color'];
  for (const key of keys) {
    const v = props[key];
    if (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v)) return (v.startsWith('#') ? v : `#${v}`).toLowerCase();
  }
  return undefined;
}

function textOf(v: unknown): string | undefined {
  if (typeof v === 'string') {
    const t = v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    return t || undefined;
  }
  if (v && typeof v === 'object' && 'value' in v) return textOf((v as { value: unknown }).value);
  return undefined;
}

export function itemsFromFeatures(features: Feature<Geometry | null>[], folders: string[] = []): ImportedItem[] {
  const out: ImportedItem[] = [];
  for (const f of features) {
    const props = (f.properties ?? {}) as Record<string, unknown>;
    const name = textOf(props.name);
    const description = textOf(props.description) ?? textOf(props.desc);
    for (const part of splitGeometry(f.geometry)) {
      const color = colorOf(props, part.shape);
      out.push({
        ...part,
        ...(name ? { name } : {}),
        ...(color ? { color } : {}),
        ...(description ? { description } : {}),
        ...(folders.length ? { folders } : {}),
      });
    }
  }
  return out;
}

/** Enlève les objets en double (même forme, même nom, mêmes coordonnées), fréquents dans les KMZ fusionnés. */
export function dedupe(items: ImportedItem[]): ImportedItem[] {
  const seen = new Set<string>();
  return items.filter((it) => {
    const key = `${it.shape}|${it.name ?? ''}|${JSON.stringify((it.geometry as { coordinates: unknown }).coordinates)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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

/**
 * Couleur franche de piste (vert, bleu, rouge vifs, ou noir) : elle l'emporte sur le nom.
 * Un vert sombre et terne (forêt) ou un gris ne compte pas.
 */
export function strongPisteColor(hex: string | undefined): string | undefined {
  const kind = pisteFromColor(hex);
  if (!kind || kind === 'horspiste' || !hex) return undefined;
  const n = Number.parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (kind === 'noire') return max < 40 ? kind : undefined;
  return max - min >= 120 ? kind : undefined;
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

const FUN_WORDS: [RegExp, string][] = [
  [/snow ?park|freestyle|\bpark\b/, 'snowpark'],
  [/boardercross|skicross|border ?cross|\bbx\b/, 'boardercross'],
  [/luge/, 'luge'],
  [/ludique|funslope|fun ?slope/, 'ludique'],
  [/jardin des neiges|enfant|kids|piou/, 'kids'],
  [/debutant/, 'beginner'],
  [/\bzen\b|zone lente|slow/, 'zen'],
  [/slalom|stade|chrono/, 'slalom'],
  [/freeride/, 'freeride'],
  [/airbag/, 'airbag'],
];

const isNumber = (s: string | undefined): boolean => !!s && /^\d+\s*[a-z]?$/i.test(s.trim());

/**
 * Équipements techniques de la neige de culture : canons, salles des machines,
 * transformateurs, réseaux d'eau, câbles électriques et de commande.
 * On s'aide du nom des dossiers du fichier (« canons », « transfo », « dialogue »…).
 */
function technicalTarget(item: ImportedItem): Target | null {
  const n = norm(item.name);
  const all = `${norm(item.folders?.join(' / '))} / ${n}`;
  if (item.shape === 'point') {
    if (/\bsdm\s*\d*\b|salle des machines|usine a neige|pompage/.test(n)) return { layer: 'equipment', kind: 'snow_plant' };
    // « T1 », « T2 »… : dans un fichier de neige de culture, ce sont les transformateurs.
    if (/transfo|poste de transformation|^t\s?\d{1,2}$/.test(n)) return { layer: 'equipment', kind: 'transformer' };
    // Les points où la dameuse accroche son câble, souvent de simples numéros dans un dossier « Ancrages ».
    if (/\bancrages?\b|\bancres?\b|\btreuil\b/.test(all)) return { layer: 'equipment', kind: 'winch_anchor' };
    if (/perche|lance|tour\b/.test(n) && /canon|neige|enneig/.test(all)) return { layer: 'equipment', kind: 'snow_lance' };
    if (/canon|enneig|nivoc/.test(all)) return { layer: 'equipment', kind: 'snow_cannon' };
    if (/transfo/.test(all)) return { layer: 'equipment', kind: 'transformer' };
    return null;
  }
  if (item.shape === 'line') {
    if (/dialogue|fibre|communication|telecommande|\bcom\b/.test(n)) return { layer: 'equipment', kind: 'com_line' };
    if (/transfo|alim|electri|\bhta\b|\bbt\b|\bbp\b|\btri\b/.test(n)) return { layer: 'equipment', kind: 'power_line' };
    if (/reseau|canalisation|conduite|tuyau|eau\b/.test(n)) return { layer: 'equipment', kind: 'snow_pipe' };
    if (/dialogue|fibre|communication|commande/.test(all)) return { layer: 'equipment', kind: 'com_line' };
    if (/transfo|electri|\bhta\b/.test(all)) return { layer: 'equipment', kind: 'power_line' };
    if (/canon|enneig|neige de culture|nivoc|reseau/.test(all)) return { layer: 'equipment', kind: 'snow_pipe' };
  }
  return null;
}

/** Devine où ranger un objet importé, d'après sa forme, son nom, ses dossiers et sa couleur. */
export function guessTarget(item: ImportedItem): Target {
  const n = norm(item.name);
  const tech = technicalTarget(item);
  if (tech) return tech;
  const fun = FUN_WORDS.find(([re]) => re.test(n));
  if (item.shape === 'point') {
    if (/sommet|pic\b|col\b|peak/.test(n)) return { layer: 'peaks', kind: /col\b/.test(n) ? 'saddle' : 'peak' };
    if (/gare|depart|arrivee/.test(n)) return { layer: 'lifts', kind: 'station' };
    if (/filet|pylone/.test(n)) return { layer: 'equipment', kind: /filet/.test(n) ? 'net' : 'pylon' };
    if (fun) return { layer: 'fun', kind: fun[1] };
    const poi = POI_WORDS.find(([re]) => re.test(n));
    return { layer: 'pois', kind: poi ? poi[1] : 'info' };
  }
  if (item.shape === 'area') {
    if (/coupe|clairiere|deboise/.test(n)) return { layer: 'forest', kind: 'clearing' };
    if (fun) return { layer: 'fun', kind: fun[1] };
    if (/raquette/.test(n)) return { layer: 'activities', kind: 'hike' };
    if (/\bfonds?\b|nordique/.test(n)) return { layer: 'activities', kind: 'nordic' };
    // Une zone aux couleurs d'une piste est une piste, même si son nom parle d'un lac ou d'un bois
    // (« bas du lac », « bois des coqs »…).
    const color = strongPisteColor(item.color);
    if (color) return { layer: 'pistes', kind: color };
    if (/foret|bois|sapin/.test(n)) return { layer: 'forest', kind: 'mixed' };
    if (fun) return { layer: 'fun', kind: fun[1] };
    if (/batiment|chalet|hotel|immeuble/.test(n) && !/parking/.test(n)) return { layer: 'buildings', kind: 'yes' };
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
    { value: 'guess', label: 'Deviner (couleur, nom et dossiers : pistes, remontées, réseaux…)' },
    { value: 'pistes', label: 'Pistes (couleur d’après le fichier)' },
    { value: 'equipment:snow_pipe', label: 'Réseau neige (canalisations)' },
    { value: 'equipment:power_line', label: 'Câbles électriques' },
    { value: 'equipment:com_line', label: 'Câbles de dialogue (commande)' },
    { value: 'lifts:chair_lift', label: 'Remontées (télésièges)' },
    { value: 'lifts:drag_lift', label: 'Remontées (téléskis)' },
    { value: 'paths:path', label: 'Chemins et sentiers' },
    { value: 'equipment:net', label: 'Filets de protection' },
    { value: 'activities:other', label: 'Autres activités (fond, raquettes, luge…)' },
    { value: 'skip', label: 'Ne pas importer les lignes' },
  ],
  point: [
    { value: 'guess', label: 'Deviner (nom et dossiers : canons, restaurant, WC…)' },
    { value: 'equipment:snow_cannon', label: 'Canons à neige' },
    { value: 'equipment:snow_lance', label: 'Perches à neige' },
    { value: 'equipment:winch_anchor', label: 'Ancrages de treuil (dameuses)' },
    { value: 'pois:info', label: 'Services (à préciser ensuite)' },
    { value: 'fun:other', label: 'Pastilles d’espaces ludiques' },
    { value: 'peaks:peak', label: 'Sommets' },
    { value: 'skip', label: 'Ne pas importer les points' },
  ],
  area: [
    { value: 'guess', label: 'Deviner (d’après le nom et la couleur)' },
    { value: 'forest:mixed', label: 'Forêt' },
    { value: 'forest:clearing', label: 'Forêt à effacer (coupes)' },
    { value: 'fun:snowpark', label: 'Espaces ludiques (snowpark…)' },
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
    const equipment = t.layer === 'equipment';
    // Un canon s'appelle souvent juste « 318 » : c'est son numéro.
    if (item.name && equipment && isNumber(item.name)) props.ref = item.name.trim();
    else if (item.name) props.name = item.name;
    // Les réseaux gardent la couleur du fichier (souvent une couleur par secteur).
    if (equipment && item.color && item.shape === 'line') props.color = item.color;
    const sector = item.folders?.[item.folders.length - 1];
    const note =
      item.description ?? (equipment && item.shape === 'point' && sector && !/\.km[lz]$|^(canons?|ancrages?)$/i.test(sector) ? `Secteur : ${sector}` : undefined);
    if (note) props.note = note;
    out.push({ type: 'Feature', geometry: item.geometry, properties: props });
  }
  return out;
}
