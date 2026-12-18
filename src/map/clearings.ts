/**
 * Forêt effacée : les zones « forêt effacée » (coupes, clairières, pistes ouvertes)
 * sont retirées des zones de forêt au moment de l'affichage. Les données
 * d'origine ne changent pas : supprimer la zone d'effacement fait revenir la forêt.
 */
import type { Geometry, MultiPolygon, Polygon, Position } from 'geojson';
import polygonClipping, { type Geom } from 'polygon-clipping';
import type { PlanCollection, PlanFeature } from '../osm/convert';

type BBox = [number, number, number, number];

function bboxOf(g: Polygon | MultiPolygon): BBox {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  const rings: Position[][] = g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();
  for (const ring of rings)
    for (const [x, y] of ring) {
      if (x < w) w = x;
      if (x > e) e = x;
      if (y < s) s = y;
      if (y > n) n = y;
    }
  return [w, s, e, n];
}

const overlaps = (a: BBox, b: BBox): boolean => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

const isPolygonal = (g: Geometry): g is Polygon | MultiPolygon => g.type === 'Polygon' || g.type === 'MultiPolygon';

/** Vrai pour une zone qui efface la forêt. */
export const isClearing = (f: PlanFeature): boolean =>
  f.properties.layer === 'forest' && f.properties.kind === 'clearing' && isPolygonal(f.geometry);

/** Géométries des zones qui effacent la forêt. */
export function clearingGeometries(fc: PlanCollection): (Polygon | MultiPolygon)[] {
  return fc.features.filter(isClearing).map((f) => f.geometry as Polygon | MultiPolygon);
}

/**
 * Renvoie une copie des données où chaque forêt touchée par une zone d'effacement
 * a perdu la partie effacée (les autres objets sont rendus tels quels).
 */
export function applyClearings(fc: PlanCollection): PlanCollection {
  const clearings = clearingGeometries(fc).map((g) => ({ g, box: bboxOf(g) }));
  if (clearings.length === 0) return fc;
  const features: PlanFeature[] = [];
  for (const f of fc.features) {
    const p = f.properties;
    if (p.layer !== 'forest' || p.kind === 'clearing' || !isPolygonal(f.geometry)) {
      features.push(f);
      continue;
    }
    const box = bboxOf(f.geometry);
    const hits = clearings.filter((c) => overlaps(box, c.box));
    if (hits.length === 0) {
      features.push(f);
      continue;
    }
    try {
      const rest = polygonClipping.difference(
        f.geometry.coordinates as Geom,
        ...hits.map((c) => c.g.coordinates as Geom),
      );
      if (rest.length === 0) continue; // forêt entièrement effacée
      const geometry: Polygon | MultiPolygon =
        rest.length === 1 ? { type: 'Polygon', coordinates: rest[0] } : { type: 'MultiPolygon', coordinates: rest };
      features.push({ ...f, geometry });
    } catch {
      // Forme invalide (rare) : on garde la forêt telle quelle plutôt que de la perdre.
      features.push(f);
    }
  }
  return { type: 'FeatureCollection', features };
}
