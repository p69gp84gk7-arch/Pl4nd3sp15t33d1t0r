/**
 * Parcours d'orientation : des balises numérotées (pastilles) posées sur le
 * plan des pistes, avec un départ (triangle) et une arrivée (double rond).
 *
 * Chaque objet du calque « orienteering » porte :
 * - `kind` : 'control' (balise), 'start' (départ) ou 'finish' (arrivée) ;
 * - `course` : le nom du parcours (plusieurs parcours possibles sur le même plan) ;
 * - `num` : le numéro de la balise (1, 2, 3…) ;
 * - `color` : la couleur du parcours.
 *
 * Ici, seulement des calculs (sans carte ni page) : ordre des balises,
 * numéro suivant, renumérotation, tracé et longueur du parcours.
 */
import type { Feature, LineString, Position } from 'geojson';
import type { PlanCollection, PlanFeature, PlanProperties } from '../osm/convert';

export type OrientKind = 'control' | 'start' | 'finish';

/** Couleurs proposées pour les parcours (la première : le violet des cartes de course d'orientation). */
export const COURSE_COLORS = ['#b0189a', '#d32f2f', '#1565c0', '#2e7d32', '#ef6c00', '#5e35b1', '#00838f', '#4e342e'];
export const DEFAULT_COURSE = 'Parcours 1';

/** Apparence d'un parcours : taille et forme des pastilles, couleur des numéros, trait. */
export interface CourseStyle {
  markScale: number;
  markShape: 'circle' | 'square';
  numColor: string;
  legWidth: number;
  legDash: boolean;
}
export const DEFAULT_STYLE: CourseStyle = { markScale: 1, markShape: 'circle', numColor: '#ffffff', legWidth: 1, legDash: false };
const STYLE_KEYS = Object.keys(DEFAULT_STYLE) as (keyof CourseStyle)[];

/** Apparence lue sur un objet (valeurs absentes ou invalides : celles par défaut). */
export function styleOf(p: Partial<PlanProperties>): CourseStyle {
  const num = (v: unknown, d: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
  return {
    markScale: num(p.markScale, 1, 0.4, 3),
    markShape: p.markShape === 'square' ? 'square' : 'circle',
    numColor: typeof p.numColor === 'string' && /^#[0-9a-f]{6}$/i.test(p.numColor) ? p.numColor.toLowerCase() : '#ffffff',
    legWidth: num(p.legWidth, 1, 0.3, 4),
    legDash: p.legDash === true,
  };
}
const hasStyle = (p: Partial<PlanProperties>): boolean => STYLE_KEYS.some((k) => p[k] !== undefined);

/** Un objet du parcours, avec son identifiant et sa position. */
export interface OrientPoint {
  id: string;
  kind: OrientKind;
  num?: number;
  name?: string;
  note?: string;
  color?: string;
  /** Apparence enregistrée sur cet objet (si elle l'est). */
  style?: CourseStyle;
  coord: Position;
}

export interface Course {
  name: string;
  color: string;
  style: CourseStyle;
  start?: OrientPoint;
  finish?: OrientPoint;
  /** Balises dans l'ordre de leur numéro. */
  controls: OrientPoint[];
}

type Props = PlanProperties & { id?: string };

const isOrient = (f: PlanFeature): boolean => f.properties.layer === 'orienteering' && f.geometry.type === 'Point';
export const courseOf = (p: Pick<PlanProperties, 'course'>): string => p.course?.trim() || DEFAULT_COURSE;

/** Range les objets du calque par parcours (dans l'ordre alphabétique des noms). */
export function coursesOf(features: PlanFeature[]): Course[] {
  const map = new Map<string, Course>();
  for (const f of features) {
    if (!isOrient(f)) continue;
    const p = f.properties as Props;
    const name = courseOf(p);
    let c = map.get(name);
    if (!c) {
      c = { name, color: COURSE_COLORS[0], style: { ...DEFAULT_STYLE }, controls: [] };
      map.set(name, c);
    }
    const kind: OrientKind = p.kind === 'start' || p.kind === 'finish' ? p.kind : 'control';
    const pt: OrientPoint = {
      id: String(p.id ?? ''),
      kind,
      coord: (f.geometry as { coordinates: Position }).coordinates,
      ...(p.num !== undefined ? { num: p.num } : {}),
      ...(p.name ? { name: p.name } : {}),
      ...(p.note ? { note: p.note } : {}),
      ...(p.color ? { color: p.color } : {}),
      ...(hasStyle(p) ? { style: styleOf(p) } : {}),
    };
    if (kind === 'start') c.start ??= pt;
    else if (kind === 'finish') c.finish ??= pt;
    else c.controls.push(pt);
  }
  for (const c of map.values()) {
    c.controls.sort(byNumber);
    // Couleur du parcours : celle de la première balise (les autres la suivent normalement).
    const seq = courseSequence(c);
    c.color = seq.find((x) => x.color)?.color ?? COURSE_COLORS[0];
    c.style = seq.find((x) => x.style)?.style ?? { ...DEFAULT_STYLE };
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
}

function byNumber(a: OrientPoint, b: OrientPoint): number {
  return (a.num ?? Infinity) - (b.num ?? Infinity) || a.id.localeCompare(b.id);
}

/** Numéro de la prochaine balise d'un parcours. */
export function nextNumber(features: PlanFeature[], course: string): number {
  let max = 0;
  for (const f of features) {
    if (!isOrient(f) || courseOf(f.properties) !== course || f.properties.kind !== 'control') continue;
    max = Math.max(max, f.properties.num ?? 0);
  }
  return max + 1;
}

/**
 * Numéros 1, 2, 3… sans trou ni doublon, dans l'ordre actuel des balises.
 * Renvoie seulement les balises dont le numéro change.
 */
export function renumber(course: Course): Map<string, number> {
  const out = new Map<string, number>();
  course.controls.forEach((c, i) => {
    if (c.num !== i + 1) out.set(c.id, i + 1);
  });
  return out;
}

/**
 * Donne le numéro `n` à une balise : elle prend cette place dans l'ordre et
 * les suivantes se décalent (insertion). Renvoie les numéros qui changent.
 */
export function moveTo(course: Course, id: string, n: number): Map<string, number> {
  const list = course.controls.filter((c) => c.id !== id);
  const moved = course.controls.find((c) => c.id === id);
  if (!moved) return new Map();
  const at = Math.max(0, Math.min(list.length, Math.round(n) - 1));
  list.splice(at, 0, moved);
  return renumber({ ...course, controls: list });
}

/** Les points du parcours dans l'ordre : départ, balises, arrivée. */
export function courseSequence(course: Course): OrientPoint[] {
  return [...(course.start ? [course.start] : []), ...course.controls, ...(course.finish ? [course.finish] : [])];
}

const R = 6371008.8;
/** Distance à vol d'oiseau entre deux points (mètres). */
export function distance(a: Position, b: Position): number {
  const rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Longueur de chaque tronçon (vers le point suivant) et longueur totale, à vol d'oiseau. */
export function courseLengths(course: Course): { legs: number[]; total: number } {
  const seq = courseSequence(course);
  const legs: number[] = [];
  for (let i = 1; i < seq.length; i++) legs.push(distance(seq[i - 1].coord, seq[i].coord));
  return { legs, total: legs.reduce((s, v) => s + v, 0) };
}

/** Lignes qui relient les points de chaque parcours (affichées sous les pastilles). */
export function courseLegs(features: PlanFeature[]): Feature<LineString, PlanProperties>[] {
  const out: Feature<LineString, PlanProperties>[] = [];
  for (const c of coursesOf(features)) {
    const seq = courseSequence(c);
    for (let i = 1; i < seq.length; i++) {
      out.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: [seq[i - 1].coord, seq[i].coord] },
        properties: {
          layer: 'orienteering',
          kind: 'leg',
          area: false,
          course: c.name,
          color: c.color,
          legWidth: c.style.legWidth,
          legDash: c.style.legDash,
        },
      });
    }
  }
  return out;
}

/** Ajoute les lignes des parcours aux données affichées. */
export function withCourseLegs(fc: PlanCollection): PlanCollection {
  if (!fc.features.some(isOrient)) return fc;
  return { ...fc, features: [...courseLegs(fc.features), ...fc.features] };
}

/** Couleur pour un nouveau parcours : la première pas encore prise. */
export function freeColor(courses: { color: string }[]): string {
  const used = new Set(courses.map((c) => c.color.toLowerCase()));
  return COURSE_COLORS.find((c) => !used.has(c)) ?? COURSE_COLORS[courses.length % COURSE_COLORS.length];
}

/** Nom pour un nouveau parcours : « Parcours 2 », « Parcours 3 »… */
export function freeName(names: string[]): string {
  const taken = new Set(names);
  for (let i = 1; ; i++) if (!taken.has(`Parcours ${i}`)) return `Parcours ${i}`;
}

/** Distance lisible : « 850 m », « 1,25 km ». */
export function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(2).replace('.', ',')} km`;
}
