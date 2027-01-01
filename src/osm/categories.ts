/**
 * Les catégories affichées sur le plan, avec leurs libellés en français
 * et leurs couleurs par défaut. Elles servent à la fois à la carte et à la légende.
 */

type Tags = Record<string, string | undefined>;

/** Niveaux de difficulté des pistes alpines (convention française). */
export const PISTE_DIFFICULTIES = {
  verte: { label: 'Verte', color: '#2e9e44' },
  /** Espace débutant : compté comme une piste verte, signalé par une pastille. */
  debutant: { label: 'Espace débutant', color: '#43a047' },
  bleue: { label: 'Bleue', color: '#1f6fd1' },
  rouge: { label: 'Rouge', color: '#d62828' },
  noire: { label: 'Noire', color: '#111111' },
  horspiste: { label: 'Itinéraire / hors-piste', color: '#f08c00' },
  /** Itinéraire de ski de randonnée : tracé en tirets. */
  rando: { label: 'Ski de randonnée', color: '#c2185b' },
  inconnue: { label: 'Couleur inconnue', color: '#8a8a8a' },
} as const;
export type PisteDifficulty = keyof typeof PISTE_DIFFICULTIES;

/**
 * Dans OpenStreetMap, les difficultés suivent une échelle internationale.
 * En France on l'interprète ainsi : novice = verte, easy = bleue,
 * intermediate = rouge, advanced/expert = noire, freeride = hors-piste.
 */
export function pisteDifficultyFromOsm(value: string | undefined): PisteDifficulty {
  switch (value) {
    case 'novice':
      return 'verte';
    case 'easy':
      return 'bleue';
    case 'intermediate':
      return 'rouge';
    case 'advanced':
    case 'expert':
      return 'noire';
    case 'freeride':
    case 'extreme':
      return 'horspiste';
    default:
      return 'inconnue';
  }
}

/** Autres activités de glisse ou de neige (hors ski alpin). */
export const OTHER_ACTIVITIES = {
  nordic: { label: 'Ski de fond', color: '#7b2cbf' },
  skitour: { label: 'Ski de randonnée', color: '#c2185b' },
  hike: { label: 'Raquettes / piéton', color: '#a0522d' },
  sled: { label: 'Luge', color: '#00897b' },
  snow_park: { label: 'Snowpark', color: '#ff6f00' },
  other: { label: 'Autre activité', color: '#5c6bc0' },
} as const;
export type OtherActivity = keyof typeof OTHER_ACTIVITIES;

/**
 * Espaces ludiques : zones (ou points) signalées par une pastille ronde
 * avec un pictogramme, comme sur les plans des pistes des stations.
 */
export const FUN_ZONES = {
  snowpark: { label: 'Snowpark', icon: 'i:rocket', color: '#ff6f00' },
  luge: { label: 'Piste de luge', icon: 'i:sled', color: '#00897b' },
  boardercross: { label: 'Boardercross / skicross', icon: 'i:flag', color: '#e53935' },
  ludique: { label: 'Piste ludique', icon: 'i:sparkles', color: '#8e24aa' },
  kids: { label: 'Espace enfants', icon: 'i:baby', color: '#ec407a' },
  beginner: { label: 'Espace débutants', icon: 'i:sprout', color: '#7cb342' },
  zen: { label: 'Zone lente / zen', icon: 'i:turtle', color: '#43a047' },
  slalom: { label: 'Stade de slalom / chrono', icon: 'i:timer', color: '#3949ab' },
  freeride: { label: 'Espace freeride', icon: 'i:mountain', color: '#6d4c41' },
  airbag: { label: 'Big airbag', icon: 'i:life-buoy', color: '#fb8c00' },
  panorama: { label: 'Point photo / panorama', icon: 'i:camera', color: '#00838f' },
  other: { label: 'Autre espace ludique', icon: 'i:star', color: '#5c6bc0' },
} as const;
export type FunZone = keyof typeof FUN_ZONES;

/** Types de remontées mécaniques. `dashed` = remontée « au sol » (téléski…). */
export const LIFT_TYPES = {
  cable_car: { label: 'Téléphérique', dashed: false },
  gondola: { label: 'Télécabine', dashed: false },
  mixed_lift: { label: 'Télémix', dashed: false },
  chair_lift: { label: 'Télésiège', dashed: false },
  drag_lift: { label: 'Téléski', dashed: true },
  t_bar: { label: 'Téléski (perche double)', dashed: true },
  j_bar: { label: 'Téléski (perche J)', dashed: true },
  platter: { label: 'Téléski (perche à disque)', dashed: true },
  rope_tow: { label: 'Fil neige', dashed: true },
  magic_carpet: { label: 'Tapis roulant', dashed: true },
  zip_line: { label: 'Tyrolienne', dashed: false },
  other: { label: 'Autre remontée', dashed: false },
} as const;
export type LiftType = keyof typeof LIFT_TYPES;

/** Familles de remontées, pour ranger les listes (télécabines, télésièges, téléskis…). */
export const LIFT_GROUPS = {
  telecabine: { label: 'Télécabines et téléphériques', short: 'Télécabine', icon: 'i:gondola' },
  telesiege: { label: 'Télésièges', short: 'Télésiège', icon: 'i:chair-lift' },
  teleski: { label: 'Téléskis', short: 'Téléski', icon: 'i:drag-lift' },
  tapis: { label: 'Tapis et fils neige', short: 'Tapis', icon: 'i:carpet' },
  autre: { label: 'Autres remontées', short: 'Remontée', icon: 'i:cable-car' },
} as const;
export type LiftGroup = keyof typeof LIFT_GROUPS;

export function liftGroupOf(kind: string): LiftGroup {
  switch (kind) {
    case 'cable_car':
    case 'gondola':
    case 'mixed_lift':
      return 'telecabine';
    case 'chair_lift':
      return 'telesiege';
    case 'drag_lift':
    case 't_bar':
    case 'j_bar':
    case 'platter':
      return 'teleski';
    case 'rope_tow':
    case 'magic_carpet':
      return 'tapis';
    default:
      return 'autre';
  }
}

export function liftTypeFromOsm(value: string | undefined): LiftType {
  const v = (value ?? '').replace('-', '_');
  return v in LIFT_TYPES ? (v as LiftType) : 'other';
}

/**
 * Équipements du domaine : petits repères utiles au skieur pour se situer.
 * `line` = dessiné comme un trait (filets, barrières), sinon comme un point.
 */
export const EQUIPMENT = {
  snow_cannon: { label: 'Canon à neige', color: '#0288d1', icon: 'i:snowflake', line: false },
  snow_lance: { label: 'Perche à neige', color: '#4fc3f7', icon: 'i:snowflake', line: false },
  snowmaking_piste: { label: 'Piste avec neige de culture', color: '#4fc3f7', line: true },
  net: { label: 'Filet de protection', color: '#e53935', line: true },
  snow_fence: { label: 'Barrière à neige', color: '#fb8c00', line: true },
  pylon: { label: 'Pylône de remontée', color: '#37474f', line: false },
  snow_plant: { label: 'Salle des machines (neige)', color: '#01579b', icon: 'i:cog', line: false },
  transformer: { label: 'Poste de transformation', color: '#f57f17', icon: 'i:zap', line: false },
  winch_anchor: { label: 'Ancrage de treuil', color: '#d84315', icon: 'i:anchor', line: false },
  snow_pipe: { label: 'Réseau neige (canalisation)', color: '#0277bd', line: true },
  power_line: { label: 'Câble électrique', color: '#f9a825', line: true },
  com_line: { label: 'Câble de dialogue (commande)', color: '#7e57c2', line: true },
} as const;
/** Équipements techniques dessinés en ligne continue (réseaux enterrés). */
export const NETWORK_KINDS = ['snow_pipe', 'power_line', 'com_line'] as const;
export type EquipmentKind = keyof typeof EQUIPMENT;

/** Trouve l'équipement de domaine représenté par un objet OpenStreetMap, ou null. */
export function equipmentFromTags(t: Tags, isLine: boolean): EquipmentKind | null {
  if (!isLine) {
    if (t.man_made === 'snow_cannon') {
      const type = t['snow_cannon:type'] ?? t['snowmaking:type'] ?? '';
      return /lance|tower|perche/.test(type) ? 'snow_lance' : 'snow_cannon';
    }
    if (t.aerialway === 'pylon') return 'pylon';
    return null;
  }
  const fenceType = (t.fence_type ?? '') + ' ' + (t.material ?? '');
  if (t.barrier === 'snow_fence' || /snow/.test(fenceType)) return 'snow_fence';
  if (t.barrier === 'fence' && /net/.test(fenceType)) return 'net';
  return null;
}

/** Vrai si la piste est équipée de neige de culture. */
export function hasSnowmaking(t: Tags): boolean {
  const v = t['piste:snowmaking'] ?? t.snowmaking;
  return v !== undefined && v !== 'no';
}

/** Points d'intérêt (services). `icon` est un pictogramme dessiné dans un rond. */
export const POI_CATEGORIES = {
  restaurant: { label: 'Restaurant', icon: 'i:utensils', color: '#c0392b' },
  bar: { label: 'Bar / café', icon: 'i:coffee', color: '#a0522d' },
  toilets: { label: 'Toilettes', icon: 'WC', color: '#1565c0' },
  parking: { label: 'Parking', icon: 'P', color: '#1e5aa8' },
  first_aid: { label: 'Secours', icon: 'i:cross', color: '#d32f2f' },
  health: { label: 'Santé / pharmacie', icon: 'i:pill', color: '#2e7d32' },
  info: { label: 'Information', icon: 'i', color: '#00838f' },
  tickets: { label: 'Forfaits / caisses', icon: '€', color: '#6a1b9a' },
  rental: { label: 'Location de matériel', icon: 'i:store', color: '#ef6c00' },
  ski_school: { label: 'École de ski', icon: 'ESF', color: '#c62828' },
  lodging: { label: 'Hébergement / refuge', icon: 'i:house', color: '#5d4037' },
  shelter: { label: 'Abri', icon: 'i:tent', color: '#6d4c41' },
  viewpoint: { label: 'Point de vue', icon: 'i:binoculars', color: '#00695c' },
  picnic: { label: 'Aire de pique-nique', icon: 'i:sandwich', color: '#558b2f' },
  drinking_water: { label: "Point d'eau", icon: 'i:droplet', color: '#0277bd' },
  bus: { label: 'Arrêt de bus / navette', icon: 'i:bus', color: '#283593' },
  shop: { label: 'Commerce', icon: 'i:shopping-cart', color: '#ad1457' },
  playground: { label: 'Aire de jeux', icon: 'i:ferris-wheel', color: '#f9a825' },
  worship: { label: 'Chapelle / église', icon: 'i:church', color: '#455a64' },
  attraction: { label: 'Curiosité / patrimoine', icon: 'i:landmark', color: '#bf360c' },
} as const;
export type PoiCategory = keyof typeof POI_CATEGORIES;

/** Trouve la catégorie de service d'un objet OpenStreetMap, ou null. */
export function poiCategoryFromTags(t: Tags): PoiCategory | null {
  const a = t.amenity;
  const tour = t.tourism;
  const shop = t.shop;
  if (a === 'restaurant' || a === 'fast_food' || a === 'food_court') return 'restaurant';
  if (a === 'cafe' || a === 'bar' || a === 'pub') return 'bar';
  if (a === 'toilets') return 'toilets';
  if (a === 'parking') return 'parking';
  if (t.emergency && t.emergency !== 'no' && t.emergency !== 'fire_hydrant') return 'first_aid';
  if (a === 'first_aid' || a === 'clinic' || a === 'hospital') return 'first_aid';
  if (a === 'pharmacy' || a === 'doctors') return 'health';
  if (tour === 'information' && t.information !== 'guidepost' && t.information !== 'route_marker') return 'info';
  if (shop === 'ticket' || a === 'ticket_office' || a === 'ticket_validator') return 'tickets';
  if (shop === 'ski' || shop === 'sports' || shop === 'rental' || a === 'ski_rental') return 'rental';
  if (a === 'ski_school') return 'ski_school';
  if (
    tour &&
    ['hotel', 'chalet', 'guest_house', 'apartment', 'hostel', 'alpine_hut', 'wilderness_hut', 'camp_site'].includes(tour)
  )
    return 'lodging';
  if (a === 'shelter') return 'shelter';
  if (tour === 'viewpoint') return 'viewpoint';
  if (tour === 'picnic_site' || t.leisure === 'picnic_table') return 'picnic';
  if (a === 'drinking_water') return 'drinking_water';
  if (t.highway === 'bus_stop' || a === 'bus_station') return 'bus';
  if (shop && shop !== 'no' && shop !== 'vacant') return 'shop';
  if (t.leisure === 'playground') return 'playground';
  if (a === 'place_of_worship') return 'worship';
  if (tour === 'attraction' || tour === 'museum' || (t.historic && t.historic !== 'no' && t.historic !== 'boundary_stone'))
    return 'attraction';
  return null;
}
