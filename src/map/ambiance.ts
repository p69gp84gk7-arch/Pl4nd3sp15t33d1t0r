/**
 * Ambiances : l'apparence du terrain en hiver (enneigé) ou en été.
 * Chaque ambiance change les couleurs du sol, de la forêt, des rochers,
 * de l'eau, du ciel et des arbres 3D.
 */
import type { SkySpecification } from 'maplibre-gl';

export type AmbianceId = 'winter' | 'summer';

export interface Ambiance {
  id: AmbianceId;
  label: string;
  /** Couleur du sol nu (fond de carte « neutre »). */
  ground: string;
  forest: string;
  forestOpacity: number;
  forestOutline: string;
  rock: string;
  water: string;
  stream: string;
  sky: SkySpecification;
}

export const AMBIANCES: Record<AmbianceId, Ambiance> = {
  winter: {
    id: 'winter',
    label: 'Hiver (enneigé)',
    ground: '#f4f6f9',
    forest: '#5f8467',
    forestOpacity: 0.55,
    forestOutline: '#4a6b52',
    rock: '#d3d8de',
    water: '#c4dced',
    stream: '#8fbfe0',
    sky: {
      'sky-color': '#6fa6e0',
      'horizon-color': '#e6eef7',
      'fog-color': '#f1f4f8',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.75,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 12, 0.6, 15, 0.2],
    },
  },
  summer: {
    id: 'summer',
    label: 'Été',
    ground: '#dfe8c4',
    forest: '#4c7a3a',
    forestOpacity: 0.75,
    forestOutline: '#36592a',
    rock: '#cbbca3',
    water: '#7cc0ec',
    stream: '#4a9fdc',
    sky: {
      'sky-color': '#4d93e3',
      'horizon-color': '#d6e8f7',
      'fog-color': '#e7eee0',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.75,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 12, 0.6, 15, 0.2],
    },
  },
};
