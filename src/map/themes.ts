/**
 * Thèmes graphiques du plan : chaque thème est un ensemble de réglages
 * (fond, ombrage du relief, forêt, épaisseur des pistes, noms…) appliqué d'un clic.
 * Après avoir choisi un thème, on peut encore régler l'ombrage à la main.
 */
import type { AmbianceId } from './ambiance';
import type { ShadingSettings } from './shading';

export type ForestStyle = 'fill' | 'pattern' | 'none';

export interface Theme {
  id: string;
  label: string;
  description: string;
  /** Fond de carte (voir basemaps.ts) et son opacité. */
  basemap: string;
  basemapOpacity: number;
  /** Ombrage du relief proposé par ce thème. */
  shading: Partial<ShadingSettings>;
  /** Opacité de l'ombrage des arbres LiDAR (vu du ciel). */
  treesShade: number;
  /** Forêt : aplat de couleur, motif de petits sapins dessinés, ou rien. */
  forest: ForestStyle;
  /** Multiplie l'opacité de la forêt. */
  forestOpacity: number;
  /** Multiplie l'épaisseur des pistes. */
  pisteWidth: number;
  /** Liseré autour des pistes (couleur, épaisseur relative). */
  casingColor: string;
  casingWidth: number;
  /** Contour clair autour des noms. */
  labelHalo: string;
  /** Couleur du sol (si différente de l'ambiance hiver / été). */
  ground?: Partial<Record<AmbianceId, string>>;
}

export const THEMES: Theme[] = [
  {
    id: 'classic',
    label: 'Classique',
    description: 'Fond neige, relief ombré en bleu, forêt en aplat.',
    basemap: 'neutral',
    basemapOpacity: 1,
    shading: { color: '#2b4a8b', strength: 0.6, method: 'multidirectional', fine: 0.6 },
    treesShade: 0.85,
    forest: 'fill',
    forestOpacity: 1,
    pisteWidth: 1,
    casingColor: '#ffffff',
    casingWidth: 1,
    labelHalo: '#ffffff',
  },
  {
    id: 'drawn',
    label: 'Dessiné (façon plan peint)',
    description: 'Papier clair, montagnes ombrées en bleu, sapins dessinés.',
    basemap: 'neutral',
    basemapOpacity: 1,
    shading: { color: '#2b4a8b', highlight: '#ffffff', strength: 0.85, method: 'multidirectional', fine: 0.3 },
    treesShade: 0.2,
    forest: 'pattern',
    forestOpacity: 1,
    pisteWidth: 1.25,
    casingColor: '#ffffff',
    casingWidth: 1.2,
    labelHalo: '#ffffff',
    ground: { winter: '#f7f5f0', summer: '#e9eecf' },
  },
  {
    id: 'simple',
    label: 'Simplifié',
    description: 'Très lisible : peu de relief, pistes épaisses, aplats.',
    basemap: 'neutral',
    basemapOpacity: 1,
    shading: { color: '#5a6f99', strength: 0.35, method: 'combined', fine: 0 },
    treesShade: 0,
    forest: 'fill',
    forestOpacity: 1.2,
    pisteWidth: 1.45,
    casingColor: '#ffffff',
    casingWidth: 1.3,
    labelHalo: '#ffffff',
  },
  {
    id: 'realistic',
    label: 'Réaliste',
    description: 'Relief détaillé et naturel, arbres un par un.',
    basemap: 'neutral',
    basemapOpacity: 1,
    shading: { color: '#3b414b', highlight: '#fffaf0', strength: 0.7, method: 'combined', fine: 0.9 },
    treesShade: 0.95,
    forest: 'fill',
    forestOpacity: 0.8,
    pisteWidth: 0.9,
    casingColor: '#ffffff',
    casingWidth: 0.9,
    labelHalo: '#ffffff',
  },
  {
    id: 'photo',
    label: 'Photo aérienne',
    description: 'Photo IGN, pistes et remontées par-dessus.',
    basemap: 'ign-photo',
    basemapOpacity: 1,
    shading: { color: '#2b4a8b', strength: 0.15, method: 'multidirectional', fine: 0 },
    treesShade: 0,
    forest: 'none',
    forestOpacity: 0,
    pisteWidth: 1.15,
    casingColor: '#ffffff',
    casingWidth: 1.1,
    labelHalo: '#ffffff',
  },
  {
    id: 'mixed',
    label: 'Photo + dessin (mixte)',
    description: 'Photo atténuée, relief bleu et sapins dessinés par-dessus.',
    basemap: 'ign-photo',
    basemapOpacity: 0.45,
    shading: { color: '#2b4a8b', strength: 0.6, method: 'multidirectional', fine: 0.3 },
    treesShade: 0.15,
    forest: 'pattern',
    forestOpacity: 0.7,
    pisteWidth: 1.2,
    casingColor: '#ffffff',
    casingWidth: 1.1,
    labelHalo: '#ffffff',
  },
  {
    id: 'contrast',
    label: 'Contraste fort',
    description: 'Pour un affichage en plein soleil ou une impression en noir et blanc.',
    basemap: 'neutral',
    basemapOpacity: 1,
    shading: { color: '#1f232a', strength: 0.9, method: 'igor', fine: 0.8 },
    treesShade: 0.6,
    forest: 'fill',
    forestOpacity: 1,
    pisteWidth: 1.5,
    casingColor: '#ffffff',
    casingWidth: 1.45,
    labelHalo: '#ffffff',
  },
];

export const DEFAULT_THEME_ID = 'classic';

export const findTheme = (id: string | undefined): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0];
