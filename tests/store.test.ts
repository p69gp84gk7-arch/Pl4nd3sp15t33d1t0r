import { describe, expect, it } from 'vitest';
import fixture from './fixtures/superbagneres-mini.json';
import { convertOverpass } from '../src/osm/convert';
import { PlanStore, withOsmIds, type EditableFeature } from '../src/editor/store';
import { makeProject, parseProject } from '../src/editor/project';
import { kindsFor, layersForShape, SCHEMA, shapeOf } from '../src/editor/schema';

const osm = () => withOsmIds(convertOverpass(fixture));
const userPiste = (id = 'user:1'): EditableFeature => ({
  type: 'Feature',
  geometry: { type: 'LineString', coordinates: [[0.57, 42.76], [0.58, 42.75]] },
  properties: { id, layer: 'pistes', kind: 'bleue', area: false, source: 'user' },
});

describe('withOsmIds', () => {
  it('donne des identifiants uniques et stables', () => {
    const a = osm().map((f) => f.properties.id);
    expect(new Set(a).size).toBe(a.length);
    expect(osm().map((f) => f.properties.id)).toEqual(a);
    expect(a).toContain('osm:way/100:pistes');
  });
});

describe('PlanStore', () => {
  it('ajoute, modifie, supprime, annule et rétablit', () => {
    const s = new PlanStore();
    s.reset(osm());
    const n = s.size;
    s.add(userPiste());
    expect(s.size).toBe(n + 1);
    s.update('user:1', { properties: { kind: 'noire', name: 'La Noire' } });
    expect(s.get('user:1')?.properties).toMatchObject({ kind: 'noire', name: 'La Noire' });
    s.remove('user:1');
    expect(s.get('user:1')).toBeUndefined();

    s.undo();
    expect(s.get('user:1')?.properties.kind).toBe('noire');
    s.undo();
    expect(s.get('user:1')?.properties.kind).toBe('bleue');
    s.undo();
    expect(s.size).toBe(n);
    expect(s.canUndo()).toBe(false);
    s.redo();
    s.redo();
    expect(s.get('user:1')?.properties.name).toBe('La Noire');
    // Une nouvelle modification efface ce qu'on pouvait rétablir.
    s.update('user:1', { properties: { name: 'Autre' } });
    expect(s.canRedo()).toBe(false);
  });

  it("n'ajoute rien à l'historique si rien ne change", () => {
    const s = new PlanStore();
    s.reset([userPiste()]);
    s.update('user:1', { properties: { name: 'A' } });
    s.update('user:1', { properties: { name: 'A' } });
    s.undo();
    expect(s.get('user:1')?.properties.name).toBeUndefined();
  });

  it('marque comme modifié un objet OpenStreetMap', () => {
    const s = new PlanStore();
    s.reset(osm());
    s.update('osm:way/100:pistes', { properties: { kind: 'rouge' } });
    expect(s.get('osm:way/100:pistes')?.properties.edited).toBe(true);
  });

  it('ne renvoie que des copies (pas de modification par erreur)', () => {
    const s = new PlanStore();
    s.reset([userPiste()]);
    const f = s.get('user:1')!;
    f.properties.name = 'piratage';
    expect(s.get('user:1')?.properties.name).toBeUndefined();
  });

  it('garde le travail quand on retélécharge OpenStreetMap', () => {
    const s = new PlanStore();
    s.reset(osm());
    s.add(userPiste());
    s.update('osm:way/100:pistes', { properties: { name: 'Renommée' } });
    s.remove('osm:node/33:pois');
    s.mergeOsm(osm());
    expect(s.get('user:1')).toBeDefined();
    expect(s.get('osm:way/100:pistes')?.properties.name).toBe('Renommée');
    expect(s.get('osm:node/33:pois')).toBeUndefined();
    expect(s.size).toBe(osm().length);
  });

  it('un objet supprimé puis restauré par « annuler » peut revenir au retéléchargement', () => {
    const s = new PlanStore();
    s.reset(osm());
    s.remove('osm:node/33:pois');
    s.undo();
    s.mergeOsm(osm());
    expect(s.get('osm:node/33:pois')).toBeDefined();
  });

  it('toCollection peut cacher un objet (pendant la modification de sa forme)', () => {
    const s = new PlanStore();
    s.reset([userPiste('user:1'), userPiste('user:2')]);
    expect(s.toCollection(new Set(['user:1'])).features).toHaveLength(1);
  });

  it('prévient les abonnés à chaque changement', () => {
    const s = new PlanStore();
    let calls = 0;
    s.onChange(() => calls++);
    s.add(userPiste());
    s.undo();
    s.redo();
    expect(calls).toBe(3);
  });
});

describe('projet', () => {
  it("s'enregistre et se relit", () => {
    const s = new PlanStore();
    s.reset(osm());
    s.remove('osm:node/33:pois');
    const text = JSON.stringify(makeProject('superbagneres', s.serialize()));
    const p = parseProject(text);
    expect(p.stationId).toBe('superbagneres');
    expect(p.deletedOsm).toEqual(['osm:node/33:pois']);
    expect(p.features).toHaveLength(s.size);
  });

  it('refuse un fichier qui n’est pas un projet', () => {
    expect(() => parseProject('pas du json')).toThrow(/JSON/);
    expect(() => parseProject('{"type":"FeatureCollection"}')).toThrow(/pas un projet/);
    expect(() => parseProject(JSON.stringify({ format: 'plan-des-pistes-editor', version: 99 }))).toThrow(/plus récente/);
  });
});

describe('schéma', () => {
  it('propose les bons calques selon la forme', () => {
    expect(layersForShape('point')).toEqual(expect.arrayContaining(['pois', 'peaks', 'equipment', 'lifts']));
    expect(layersForShape('point')).not.toContain('pistes');
    expect(layersForShape('area')).toContain('forest');
  });

  it('propose les bons types', () => {
    expect(kindsFor('lifts', 'point').map((k) => k.kind)).toEqual(['station']);
    expect(kindsFor('equipment', 'line').map((k) => k.kind)).toEqual(['snowmaking_piste', 'net', 'snow_fence', 'snow_pipe', 'power_line', 'com_line']);
    expect(kindsFor('pistes', 'line')[0].kind).toBe('verte');
  });

  it('chaque calque a au moins un type par forme permise', () => {
    for (const [layer, def] of Object.entries(SCHEMA)) {
      for (const shape of def.shapes) expect(kindsFor(layer as never, shape).length, `${layer}/${shape}`).toBeGreaterThan(0);
    }
  });

  it('reconnaît la forme', () => {
    expect(shapeOf('MultiPolygon')).toBe('area');
    expect(shapeOf('LineString')).toBe('line');
  });
});
