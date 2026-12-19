import { describe, expect, it } from 'vitest';
import { classify, type PlanCollection } from '../src/osm/convert';
import { GHOST, onPlan, withGhosts } from '../src/map/offPlan';
import { PlanStore, type EditableFeature } from '../src/editor/store';
import { kindInfo, trackedByDefault } from '../src/ops/status';
import { CALQUES } from '../src/map/calques';
import { kindsFor } from '../src/editor/schema';

const line = { type: 'LineString' as const, coordinates: [[0.57, 42.76], [0.58, 42.77]] };

describe('ski de randonnée avec les pistes', () => {
  it('OpenStreetMap : piste:type=skitour devient une piste « rando »', () => {
    const [f] = classify({ 'piste:type': 'skitour', name: 'Tour du Céciré' }, line, 'way/1');
    expect(f.properties).toMatchObject({ layer: 'pistes', kind: 'rando', name: 'Tour du Céciré' });
  });

  it('se choisit comme type de piste, plus comme activité', () => {
    expect(kindsFor('pistes', 'line').map((k) => k.kind)).toContain('rando');
    expect(kindsFor('activities', 'line').map((k) => k.kind)).not.toContain('skitour');
    const pistes = CALQUES.find((c) => c.id === 'pistes')!;
    expect(pistes.items?.find((i) => i.kind === 'rando')).toMatchObject({ label: 'Ski de randonnée', dashed: true });
    expect(pistes.layers.some((l) => l.id === 'pistes-rando')).toBe(true);
  });

  it('libellé simple, et pas suivie d’office dans l’ouverture des pistes', () => {
    expect(kindInfo('pistes', 'rando').label).toBe('Ski de randonnée');
    expect(trackedByDefault({ named: true, layer: 'pistes', kind: 'rando' })).toBe(false);
    expect(trackedByDefault({ named: true, layer: 'pistes', kind: 'bleue' })).toBe(true);
  });

  it('anciens projets : le ski de rando rangé dans les activités devient une piste', () => {
    const store = new PlanStore();
    const old = {
      type: 'Feature',
      geometry: line,
      properties: { id: 'user:a', source: 'user', layer: 'activities', kind: 'skitour', area: false },
    } as EditableFeature;
    store.reset([old]);
    expect(store.get('user:a')?.properties).toMatchObject({ layer: 'pistes', kind: 'rando' });
  });
});

describe('piste retirée du plan', () => {
  const fc: PlanCollection = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', geometry: line, properties: { layer: 'pistes', kind: 'bleue', area: false, name: 'Lac' } },
      { type: 'Feature', geometry: line, properties: { layer: 'pistes', kind: 'rouge', area: false, name: 'Arbesquens', offPlan: true } },
    ],
  };

  it('n’est dessinée par aucun calque du plan (seulement en fantôme dans l’éditeur)', () => {
    const g = withGhosts(fc);
    expect(g.features.map((f) => f.properties.layer)).toEqual(['pistes', GHOST]);
    expect(g.features[1].properties.name).toBe('Arbesquens');
    // Rien ne change quand aucune piste n'est retirée.
    const none = { ...fc, features: [fc.features[0]] };
    expect(withGhosts(none)).toBe(none);
  });

  it('ne compte pas dans ce qui est sur le plan (légende, perspective)', () => {
    expect(onPlan(fc).features.map((f) => f.properties.name)).toEqual(['Lac']);
  });
});
