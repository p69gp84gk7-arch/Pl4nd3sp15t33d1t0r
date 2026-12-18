/**
 * Les catégories affichées sur le plan, avec leurs libellés en français
 * et leurs couleurs par défaut. Elles servent à la fois à la carte et à la légende.
 */

/** Niveaux de difficulté des pistes alpines (convention française). */
export const PISTE_DIFFICULTIES = {
  verte: { label: 'Verte', color: '#2e9e44' },
  bleue: { label: 'Bleue', color: '#1f6fd1' },
  rouge: { label: 'Rouge', color: '#d62828' },
  noire: { label: 'Noire', color: '#111111' },
  horspiste: { label: 'Itinéraire / hors-piste', color: '#f08c00' },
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

export function liftTypeFromOsm(value: string | undefined): LiftType {
  const v = (value ?? '').replace('-', '_');
  return v in LIFT_TYPES ? (v as LiftType) : 'other';
}

/** Points d'intérêt (services). `icon` est un pictogramme dessiné dans un rond. */
export const POI_CATEGORIES = {
  restaurant: { label: 'Restaurant', icon: '🍴', color: '#c0392b' },
  bar: { label: 'Bar / café', icon: '☕', color: '#a0522d' },
  toilets: { label: 'Toilettes', icon: 'WC', color: '#1565c0' },
  parking: { label: 'Parking', icon: 'P', color: '#1e5aa8' },
  first_aid: { label: 'Secours', icon: '✚', color: '#d32f2f' },
  health: { label: 'Santé / pharmacie', icon: '⚕', color: '#2e7d32' },
  info: { label: 'Information', icon: 'i', color: '#00838f' },
  tickets: { label: 'Forfaits / caisses', icon: '€', color: '#6a1b9a' },
  rental: { label: 'Location de matériel', icon: '⛷', color: '#ef6c00' },
  ski_school: { label: 'École de ski', icon: 'ESF', color: '#c62828' },
  lodging: { label: 'Hébergement / refuge', icon: '⌂', color: '#5d4037' },
  shelter: { label: 'Abri', icon: '⛺', color: '#6d4c41' },
  viewpoint: { label: 'Point de vue', icon: '👁', color: '#00695c' },
  picnic: { label: 'Aire de pique-nique', icon: '🧺', color: '#558b2f' },
  drinking_water: { label: "Point d'eau", icon: '💧', color: '#0277bd' },
  bus: { label: 'Arrêt de bus / navette', icon: '🚌', color: '#283593' },
  shop: { label: 'Commerce', icon: '🛒', color: '#ad1457' },
  playground: { label: 'Aire de jeux', icon: '🛝', color: '#f9a825' },
  worship: { label: 'Chapelle / église', icon: '✝', color: '#455a64' },
  attraction: { label: 'Curiosité / patrimoine', icon: '★', color: '#bf360c' },
} as const;
export type PoiCategory = keyof typeof POI_CATEGORIES;

type Tags = Record<string, string | undefined>;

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
