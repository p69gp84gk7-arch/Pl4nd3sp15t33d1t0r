import type { SectorSeed } from './ops/status';

/**
 * Stations préréglées.
 * bbox = [ouest, sud, est, nord] en degrés (longitude, latitude) :
 * c'est la zone dont on télécharge les données.
 */
export interface Station {
  id: string;
  name: string;
  center: [number, number];
  zoom: number;
  bbox: [number, number, number, number];
  /** Domaine géré dans l'onglet « Ouverture des pistes ». */
  ops?: boolean;
  /**
   * Zone du domaine skiable [ouest, sud, est, nord] : seules les pistes qui s'y trouvent
   * sont gérées (pas celles d'une station voisine chargée par « Zone affichée »).
   */
  domain?: [number, number, number, number];
  /** Station proposée dans l'application (les autres sont gardées pour plus tard). */
  active?: boolean;
  /**
   * Secteurs du domaine, dans l'ordre des listes : chacun est formé de quelques remontées
   * (une piste va dans le secteur de la remontée la plus proche). Une zone « Secteur »
   * dessinée sur le plan, ou un secteur choisi dans la fiche d'une piste, passe avant.
   */
  sectors?: SectorSeed[];
  /**
   * Tableur Google Sheet de la station (adresse du script publié) : relié automatiquement,
   * sans rien coller. La lecture est publique (écrans) ; l'écriture demande le mot de passe du script.
   */
  sheetUrl?: string;
  /** La station elle-même (nom et position), pour son cartouche sur la perspective peinte. */
  resort?: { name: string; at: [number, number] };
}

export const STATIONS: Station[] = [
  {
    id: 'superbagneres',
    name: 'Luchon-Superbagnères',
    center: [0.574, 42.758],
    zoom: 13.6,
    bbox: [0.535, 42.73, 0.615, 42.785],
    // Le domaine descend jusqu'à Luchon (télécabine) ; Peyragudes, à l'ouest, en est exclu.
    domain: [0.53, 42.72, 0.625, 42.805],
    ops: true,
    active: true,
    resort: { name: 'Luchon-Superbagnères', at: [0.5779, 42.7686] },
    sheetUrl: 'https://script.google.com/macros/s/AKfycbyuEY1qHLFJAbjbxvbfrrYVjpyS7jS5pf63at98eIFuMmLQiCHW8AWl9AqzrIdUYkA/exec',
    sectors: [
      { name: 'Téchous', lifts: ['Téchous', 'Crabioules'] },
      { name: 'Lac', lifts: ['Lac', 'Arbesquens'] },
      { name: 'Céciré', lifts: ['Céciré Express', 'Hount-Estrete'] },
    ],
  },
  {
    id: 'mourtis',
    name: 'Le Mourtis',
    center: [0.766, 42.909],
    zoom: 13.8,
    bbox: [0.735, 42.89, 0.8, 42.93],
  },
  {
    id: 'bourg-d-oueil',
    name: "Bourg-d'Oueil",
    center: [0.494, 42.86],
    zoom: 14,
    bbox: [0.465, 42.842, 0.53, 42.878],
  },
];

/** Stations proposées : pour l'instant, seulement le domaine Luchon-Superbagnères. */
export const ACTIVE_STATIONS = STATIONS.filter((s) => s.active);

/** Une station proposée (les autres, gardées pour plus tard, ne s'ouvrent pas). */
export function findStation(id: string): Station | undefined {
  return ACTIVE_STATIONS.find((s) => s.id === id);
}

/** Domaines dont on gère l'ouverture des pistes (pour l'instant : Luchon-Superbagnères). */
export const OPS_STATIONS = ACTIVE_STATIONS.filter((s) => s.ops);

/** Tableur relié d'office (celui de la première station qui en a un). */
export const DEFAULT_SHEET_URL = ACTIVE_STATIONS.find((s) => s.sheetUrl)?.sheetUrl;
