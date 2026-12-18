declare module 'osmtogeojson' {
  import type { FeatureCollection } from 'geojson';
  interface Options {
    flatProperties?: boolean;
  }
  export default function osmtogeojson(data: unknown, options?: Options): FeatureCollection;
}
