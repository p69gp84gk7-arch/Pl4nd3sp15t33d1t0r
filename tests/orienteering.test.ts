/**
 * Parcours d'orientation : ordre des balises, numéro suivant, renumérotation,
 * tracé, longueur et fiche à imprimer.
 */
import { describe, expect, it } from 'vitest';
import type { PlanFeature, PlanProperties } from '../src/osm/convert';
import {
  COURSE_COLORS,
  courseLegs,
  courseLengths,
  coursesOf,
  courseSequence,
  distance,
  formatDistance,
  freeColor,
  freeName,
  moveTo,
  nextNumber,
  renumber,
  withCourseLegs,
  DEFAULT_STYLE,
  styleOf,
} from '../src/orienteering/course';
import { courseSheetHtml, formatPosition } from '../src/orienteering/sheet';
import { SCHEMA } from '../src/editor/schema';
import { CALQUES } from '../src/map/calques';

let n = 0;
function pt(kind: string, lon: number, lat: number, extra: Partial<PlanProperties> = {}): PlanFeature {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lon, lat] },
    properties: { id: `user:${++n}`, layer: 'orienteering', kind, area: false, ...extra } as PlanProperties,
  };
}

// Un parcours de 3 balises (dans le désordre) avec départ et arrivée, plus un second parcours.
const features: PlanFeature[] = [
  pt('control', 0.552, 42.796, { num: 2, course: 'Bleu', color: '#1565c0', name: 'Pylône 12' }),
  pt('start', 0.55, 42.795, { course: 'Bleu', color: '#1565c0' }),
  pt('control', 0.551, 42.795, { num: 1, course: 'Bleu', color: '#1565c0' }),
  pt('control', 0.553, 42.797, { num: 5, course: 'Bleu', color: '#1565c0' }),
  pt('finish', 0.554, 42.797, { course: 'Bleu', color: '#1565c0' }),
  pt('control', 0.56, 42.8, { num: 1 }),
  // Une piste ne fait pas partie des parcours.
  { type: 'Feature', geometry: { type: 'Point', coordinates: [0.5, 42.7] }, properties: { layer: 'pois', kind: 'info', area: false } },
];

describe('orientation : parcours', () => {
  it('range les balises par parcours et par numéro', () => {
    const courses = coursesOf(features);
    expect(courses.map((c) => c.name)).toEqual(['Bleu', 'Parcours 1']);
    const bleu = courses[0];
    expect(bleu.color).toBe('#1565c0');
    expect(bleu.controls.map((c) => c.num)).toEqual([1, 2, 5]);
    expect(bleu.start?.kind).toBe('start');
    expect(bleu.finish?.kind).toBe('finish');
    expect(courseSequence(bleu).map((p) => p.kind)).toEqual(['start', 'control', 'control', 'control', 'finish']);
    // Sans couleur ni nom de parcours : le parcours par défaut, en violet.
    expect(courses[1].color).toBe(COURSE_COLORS[0]);
  });

  it('donne le numéro suivant du bon parcours', () => {
    expect(nextNumber(features, 'Bleu')).toBe(6);
    expect(nextNumber(features, 'Parcours 1')).toBe(2);
    expect(nextNumber(features, 'Vide')).toBe(1);
  });

  it('renumérote sans trou et déplace une balise en décalant les autres', () => {
    const bleu = coursesOf(features)[0];
    const fixed = renumber(bleu);
    // Seule la balise 5 change (devient 3).
    expect([...fixed.values()]).toEqual([3]);
    const last = bleu.controls[2].id;
    const moved = moveTo(bleu, last, 1);
    expect(moved.get(last)).toBe(1);
    expect(moved.get(bleu.controls[0].id)).toBe(2);
    expect(moved.get(bleu.controls[1].id)).toBe(3);
    // Numéro trop grand : à la fin.
    expect(moveTo(bleu, bleu.controls[0].id, 99).get(bleu.controls[0].id)).toBe(3);
  });

  it('relie départ, balises et arrivée par des lignes, et mesure le parcours', () => {
    const legs = courseLegs(features);
    // Bleu : 4 tronçons ; Parcours 1 (une seule balise) : aucun.
    expect(legs).toHaveLength(4);
    expect(legs.every((l) => l.properties.kind === 'leg' && l.properties.color === '#1565c0')).toBe(true);
    const { legs: d, total } = courseLengths(coursesOf(features)[0]);
    expect(d).toHaveLength(4);
    expect(total).toBeCloseTo(
      d.reduce((s, v) => s + v, 0),
      6,
    );
    // 0,001° de longitude à 42,8° N ≈ 81,6 m.
    expect(distance([0.55, 42.795], [0.551, 42.795])).toBeCloseTo(81.6, 0);
    const fc = withCourseLegs({ type: 'FeatureCollection', features });
    expect(fc.features.length).toBe(features.length + 4);
    const none = { type: 'FeatureCollection' as const, features: [features[6]] };
    expect(withCourseLegs(none)).toBe(none);
  });

  it('propose un nom et une couleur libres pour un nouveau parcours', () => {
    expect(freeName(['Parcours 1', 'Parcours 2'])).toBe('Parcours 3');
    expect(freeColor([{ color: COURSE_COLORS[0] }])).toBe(COURSE_COLORS[1]);
  });

  it('écrit les distances et positions lisiblement', () => {
    expect(formatDistance(842)).toBe('840 m');
    expect(formatDistance(2345)).toBe('2,35 km');
    expect(formatPosition([0.55723, 42.79512])).toBe('42.79512° N, 0.55723° E');
  });

  it('prépare la fiche du parcours à imprimer, sans laisser passer de HTML', () => {
    const f = [...features, pt('control', 0.555, 42.798, { num: 6, course: 'Bleu', name: '<b>Cabane</b>' })];
    const html = courseSheetHtml(coursesOf(f)[0], new Date(2026, 11, 19));
    expect(html).toContain('Bleu');
    expect(html).toContain('Pylône 12');
    expect(html).toContain('&lt;b&gt;Cabane&lt;/b&gt;');
    expect(html).not.toContain('<b>Cabane');
    expect(html).toContain('4 balises');
    expect(html).toContain('19 décembre 2026');
  });

  it('est dessinable dans l’éditeur et affiché sur la carte', () => {
    expect(SCHEMA.orienteering.shapes).toEqual(['point']);
    expect(SCHEMA.orienteering.kinds.map((k) => k.kind)).toEqual(['control', 'start', 'finish']);
    const calque = CALQUES.find((c) => c.id === 'orienteering');
    expect(calque?.layers.map((l) => l.id)).toEqual(['orienteering-leg', 'orienteering-leg-dash', 'orienteering-mark']);
    expect(calque?.items?.map((i) => i.kind)).toEqual(['control', 'start', 'finish', 'leg']);
  });

  it('garde l’apparence choisie pour le parcours (taille, forme, numéros, trait)', () => {
    const f = [
      pt('start', 0.55, 42.795, { course: 'Rouge', color: '#d32f2f', markScale: 1.6, markShape: 'square', numColor: '#000000', legWidth: 2, legDash: true }),
      pt('control', 0.551, 42.795, { num: 1, course: 'Rouge', color: '#d32f2f', markScale: 1.6, markShape: 'square', numColor: '#000000', legWidth: 2, legDash: true }),
    ];
    const c = coursesOf(f)[0];
    expect(c.style).toEqual({ markScale: 1.6, markShape: 'square', numColor: '#000000', legWidth: 2, legDash: true });
    const legs = courseLegs(f);
    expect(legs[0].properties.legWidth).toBe(2);
    expect(legs[0].properties.legDash).toBe(true);
    // Sans réglage : l'apparence par défaut ; valeurs farfelues ramenées dans les limites.
    expect(coursesOf(features)[0].style).toEqual(DEFAULT_STYLE);
    expect(styleOf({ markScale: 50, numColor: 'rouge', legWidth: -3 })).toEqual({ ...DEFAULT_STYLE, markScale: 3, legWidth: 0.3 });
  });
});
