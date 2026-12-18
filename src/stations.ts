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
}

export const STATIONS: Station[] = [
  {
    id: 'superbagneres',
    name: 'Superbagnères',
    center: [0.574, 42.758],
    zoom: 13.6,
    bbox: [0.535, 42.73, 0.615, 42.785],
    ops: true,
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

export function findStation(id: string): Station | undefined {
  return STATIONS.find((s) => s.id === id);
}

/** Domaines dont on gère l'ouverture des pistes (pour l'instant : Superbagnères). */
export const OPS_STATIONS = STATIONS.filter((s) => s.ops);
