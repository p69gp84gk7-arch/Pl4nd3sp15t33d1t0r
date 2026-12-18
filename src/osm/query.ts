/**
 * Construit la requête envoyée à l'API « Overpass » d'OpenStreetMap.
 * Elle demande tout ce qui sert à un plan des pistes dans une zone donnée.
 */
export type BBox = [west: number, south: number, east: number, north: number];

export function buildOverpassQuery(bbox: BBox): string {
  const [w, s, e, n] = bbox;
  // Overpass attend l'ordre sud, ouest, nord, est.
  const b = [s, w, n, e].map((v) => v.toFixed(5)).join(',');
  return `[out:json][timeout:120];
(
  nwr["piste:type"](${b});
  way["aerialway"](${b});
  node["aerialway"~"^(station|pylon)$"](${b});
  node["man_made"="snow_cannon"](${b});
  way["barrier"="snow_fence"](${b});
  way["barrier"="fence"]["fence_type"~"net|snow"](${b});
  way["barrier"="fence"]["material"~"net"](${b});
  nwr["landuse"~"^(winter_sports|forest)$"](${b});
  nwr["natural"~"^(wood|bare_rock|scree|shingle|cliff|water|peak|saddle)$"](${b});
  way["waterway"~"^(river|stream)$"](${b});
  way["highway"](${b});
  node["highway"="bus_stop"](${b});
  way["building"](${b});
  nwr["amenity"](${b});
  nwr["tourism"](${b});
  nwr["shop"](${b});
  nwr["emergency"](${b});
  nwr["leisure"~"^(playground|picnic_table)$"](${b});
  nwr["historic"](${b});
);
out body;
>;
out skel qt;`;
}

/** Serveurs Overpass essayés dans l'ordre (si l'un est saturé, on passe au suivant). */
export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
