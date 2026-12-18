/**
 * Modifications point par point d'un tracé (fonctions pures, testées),
 * utilisées par la palette d'outils qui s'ouvre quand on touche un point.
 */
import type { LineString, Polygon, Position } from 'geojson';

export type EditableGeometry = LineString | Polygon;

/** Les points modifiables (pour une zone, sans le point de fermeture répété). */
export function vertices(g: EditableGeometry): Position[] {
  return g.type === 'LineString' ? g.coordinates : g.coordinates[0].slice(0, -1);
}

function rebuild(g: EditableGeometry, pts: Position[]): EditableGeometry {
  if (g.type === 'LineString') return { type: 'LineString', coordinates: pts };
  return { type: 'Polygon', coordinates: [[...pts, pts[0]]] };
}

/** Nombre minimum de points : 2 pour une ligne, 3 pour une zone. */
export const minVertices = (g: EditableGeometry): number => (g.type === 'LineString' ? 2 : 3);

export function canDelete(g: EditableGeometry): boolean {
  return vertices(g).length > minVertices(g);
}

export function deleteVertex(g: EditableGeometry, i: number): EditableGeometry {
  const pts = vertices(g);
  if (pts.length <= minVertices(g)) return g;
  return rebuild(
    g,
    pts.filter((_, k) => k !== i),
  );
}

/**
 * Ajoute un point au milieu du segment qui suit le point `i`
 * (ou qui le précède, pour le dernier point d'une ligne). Renvoie la forme et l'indice du nouveau point.
 */
export function insertAfter(g: EditableGeometry, i: number): { geometry: EditableGeometry; index: number } {
  const pts = vertices(g);
  const last = pts.length - 1;
  const lineEnd = g.type === 'LineString' && i === last;
  const a = lineEnd ? pts[i - 1] : pts[i];
  const b = lineEnd ? pts[i] : pts[(i + 1) % pts.length];
  const mid: Position = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const at = lineEnd ? i : i + 1;
  const next = [...pts.slice(0, at), mid, ...pts.slice(at)];
  return { geometry: rebuild(g, next), index: at };
}

/** Prolonge une ligne par un nouveau point au début ou à la fin. */
export function extendLine(g: LineString, end: 'start' | 'end', p: Position): LineString {
  return {
    type: 'LineString',
    coordinates: end === 'start' ? [p, ...g.coordinates] : [...g.coordinates, p],
  };
}

/** Coupe une ligne en deux à un point intérieur (le point est gardé dans les deux morceaux). */
export function splitLine(g: LineString, i: number): [LineString, LineString] | null {
  const c = g.coordinates;
  if (i <= 0 || i >= c.length - 1) return null;
  return [
    { type: 'LineString', coordinates: c.slice(0, i + 1) },
    { type: 'LineString', coordinates: c.slice(i) },
  ];
}

/** Indice du point le plus proche d'une position à l'écran, s'il est à moins de `radius` pixels. */
export function nearestVertex(screen: { x: number; y: number }[], x: number, y: number, radius: number): number | undefined {
  let best: number | undefined;
  let bestD = radius;
  screen.forEach((p, i) => {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}
