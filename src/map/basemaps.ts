/**
 * Fonds de carte disponibles sous le plan.
 * « Neutre » n'affiche aucune image : seulement nos calques sur un fond uni,
 * c'est la base des futurs thèmes graphiques.
 */
import type { SourceSpecification } from 'maplibre-gl';

export interface Basemap {
  id: string;
  label: string;
  source?: SourceSpecification;
}

const ignWmts = (layer: string, format: 'image/png' | 'image/jpeg') =>
  'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
  `&LAYER=${layer}&STYLE=normal&TILEMATRIXSET=PM&FORMAT=${encodeURIComponent(format)}` +
  '&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';

const IGN_ATTRIBUTION = '<a href="https://geoservices.ign.fr/" target="_blank">© IGN – Géoplateforme</a>';

export const BASEMAPS: Basemap[] = [
  { id: 'neutral', label: 'Neutre (sans image)' },
  {
    id: 'ign-plan',
    label: 'Plan IGN',
    source: {
      type: 'raster',
      tiles: [ignWmts('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png')],
      tileSize: 256,
      maxzoom: 19,
      attribution: IGN_ATTRIBUTION,
    },
  },
  {
    id: 'ign-photo',
    label: 'Photo aérienne IGN',
    source: {
      type: 'raster',
      tiles: [ignWmts('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg')],
      tileSize: 256,
      maxzoom: 19,
      attribution: IGN_ATTRIBUTION,
    },
  },
  {
    id: 'osm',
    label: 'OpenStreetMap',
    source: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: '<a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap</a>',
    },
  },
];

/** Relief : altitudes mondiales gratuites (tuiles « Terrarium »), pour l'ombrage. */
export const TERRAIN_SOURCE: SourceSpecification = {
  type: 'raster-dem',
  tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
  encoding: 'terrarium',
  tileSize: 256,
  maxzoom: 15,
  attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank">Relief © Mapzen et sources</a>',
};
