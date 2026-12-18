import { describe, expect, it } from 'vitest';
import fixture from './fixtures/superbagneres-mini.json';
import { classify, convertOverpass, countByLayer, representativePoint } from '../src/osm/convert';
import { equipmentFromTags, liftTypeFromOsm, pisteDifficultyFromOsm, poiCategoryFromTags } from '../src/osm/categories';

describe('convertOverpass', () => {
  const data = convertOverpass(fixture);
  const find = (layer: string, pred: (p: Record<string, unknown>) => boolean = () => true) =>
    data.features.filter((f) => f.properties.layer === layer && pred(f.properties as never));

  it('range chaque objet dans le bon calque', () => {
    expect(countByLayer(data)).toEqual({
      pistes: 3,
      lifts: 3,
      forest: 2,
      paths: 1,
      buildings: 1,
      pois: 3,
      activities: 1,
      water: 1,
      peaks: 1,
      equipment: 4,
    });
  });

  it('traduit la difficulté des pistes en couleurs françaises', () => {
    const myrtilles = find('pistes', (p) => p.name === 'Les Myrtilles')[0];
    expect(myrtilles.properties.kind).toBe('verte');
    expect(myrtilles.properties.area).toBe(false);
    const zone = find('pistes', (p) => p.kind === 'rouge')[0];
    expect(zone.properties.area).toBe(true);
  });

  it('garde la forêt dessinée en multipolygone (relation)', () => {
    const forests = find('forest');
    expect(forests.map((f) => f.properties.osmId).sort()).toEqual(['relation/300', 'way/104']);
  });

  it('une piste sur une piste forestière apparaît aussi dans les chemins', () => {
    expect(find('pistes', (p) => p.osmId === 'way/106')[0].properties.kind).toBe('bleue');
    expect(find('paths', (p) => p.osmId === 'way/106')).toHaveLength(1);
  });

  it('reconnaît les types de remontées et les gares', () => {
    const kinds = find('lifts').map((f) => f.properties.kind).sort();
    expect(kinds).toEqual(['chair_lift', 'station', 't_bar']);
  });

  it('place un point de service au centre des bâtiments', () => {
    const resto = find('pois', (p) => p.name === 'Restaurant du sommet')[0];
    expect(resto.geometry.type).toBe('Point');
    expect(find('pois').map((f) => f.properties.kind).sort()).toEqual(['restaurant', 'restaurant', 'toilets']);
  });

  it('repère canons à neige, filets, pylônes et pistes enneigées', () => {
    const kinds = find('equipment').map((f) => f.properties.kind).sort();
    expect(kinds).toEqual(['net', 'pylon', 'snow_cannon', 'snowmaking_piste']);
    expect(find('equipment', (p) => p.kind === 'pylon')[0].properties.ref).toBe('7');
    expect(find('equipment', (p) => p.kind === 'snowmaking_piste')[0].properties.name).toBe('Les Myrtilles');
  });

  it("garde l'altitude des sommets", () => {
    expect(find('peaks')[0].properties).toMatchObject({ name: 'Céciré', ele: '2403', kind: 'peak' });
  });
});

describe('catégories', () => {
  it('difficultés', () => {
    expect(pisteDifficultyFromOsm('novice')).toBe('verte');
    expect(pisteDifficultyFromOsm('easy')).toBe('bleue');
    expect(pisteDifficultyFromOsm('intermediate')).toBe('rouge');
    expect(pisteDifficultyFromOsm('advanced')).toBe('noire');
    expect(pisteDifficultyFromOsm('freeride')).toBe('horspiste');
    expect(pisteDifficultyFromOsm(undefined)).toBe('inconnue');
  });

  it('remontées', () => {
    expect(liftTypeFromOsm('t-bar')).toBe('t_bar');
    expect(liftTypeFromOsm('magic_carpet')).toBe('magic_carpet');
    expect(liftTypeFromOsm('inconnu')).toBe('other');
  });

  it('services', () => {
    expect(poiCategoryFromTags({ amenity: 'toilets' })).toBe('toilets');
    expect(poiCategoryFromTags({ shop: 'ski' })).toBe('rental');
    expect(poiCategoryFromTags({ emergency: 'defibrillator' })).toBe('first_aid');
    expect(poiCategoryFromTags({ tourism: 'information', information: 'guidepost' })).toBeNull();
    expect(poiCategoryFromTags({ highway: 'bus_stop' })).toBe('bus');
    expect(poiCategoryFromTags({ amenity: 'bench' })).toBeNull();
  });

  it('équipements', () => {
    expect(equipmentFromTags({ man_made: 'snow_cannon', 'snow_cannon:type': 'lance' }, false)).toBe('snow_lance');
    expect(equipmentFromTags({ barrier: 'fence', fence_type: 'net' }, true)).toBe('net');
    expect(equipmentFromTags({ barrier: 'snow_fence' }, true)).toBe('snow_fence');
    expect(equipmentFromTags({ barrier: 'fence', fence_type: 'barbed_wire' }, true)).toBeNull();
  });

  it('une gare de remontée ne devient pas un service', () => {
    const out = classify({ aerialway: 'station', amenity: 'restaurant' }, { type: 'Point', coordinates: [0, 0] });
    expect(out.map((f) => f.properties.layer)).toEqual(['lifts']);
  });
});

describe('representativePoint', () => {
  it('prend le centre du rectangle englobant', () => {
    const p = representativePoint({
      type: 'Polygon',
      coordinates: [[[0, 0], [2, 0], [2, 4], [0, 4], [0, 0]]],
    });
    expect(p.coordinates).toEqual([1, 2]);
  });
});
