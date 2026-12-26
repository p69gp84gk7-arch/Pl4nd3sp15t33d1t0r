import { describe, expect, it } from 'vitest';
import { duplicate } from '../src/editor/editor';
import { toolForKey } from '../src/editor/shortcuts';
import { TOOLS } from '../src/editor/editor';
import type { EditableFeature } from '../src/editor/store';
import { greeting, openingText } from '../src/ui/home';
import { searchIndex, searchPlan } from '../src/ui/planSearch';

const feature = (id: string, layer: string, kind: string, props: Record<string, unknown> = {}, geometry?: unknown): EditableFeature =>
  ({
    type: 'Feature',
    id,
    geometry: geometry ?? { type: 'Point', coordinates: [0.55, 42.75] },
    properties: { id, layer, kind, source: 'osm', ...props },
  }) as unknown as EditableFeature;
const line = { type: 'LineString', coordinates: [[0.55, 42.75, 1800], [0.56, 42.76, 1900]] };

describe('Accueil', () => {
  it('salue selon l’heure, avec le prénom quand on le connaît', () => {
    expect(greeting('Marie', new Date(2026, 0, 10, 9))).toContain('Marie');
    expect(greeting('', new Date(2026, 0, 10, 9))).toMatch(/^Bonjour/);
    expect(greeting('', new Date(2026, 0, 10, 20))).toMatch(/^Bonsoir/);
  });
  it('résume les ouvertures', () => {
    expect(openingText({ open: 12, all: 36 }, { open: 1, all: 13 })).toBe('Ouvertes : 12 pistes sur 36 · 1 remontée sur 13');
    expect(openingText({ open: 0, all: 0 }, { open: 0, all: 0 })).toBe('');
  });
});

describe('Recherche sur le plan', () => {
  const index = searchIndex([
    feature('a', 'pistes', 'bleue', { name: 'Hount-Estrète' }, line),
    feature('b', 'pistes', 'bleue', { name: 'Hount-Estrète' }, line),
    feature('c', 'lifts', 'chair_lift', { name: 'Hount Estrete' }, line),
    feature('d', 'equipment', 'snow_lance', { ref: '5' }),
    feature('e', 'equipment', 'snow_cannon', { ref: '57' }),
    feature('f', 'equipment', 'snow_lance', { ref: '157' }),
    feature('g', 'pois', 'parking'),
    feature('h', 'forest', 'mixed'),
  ]);
  const ids = (q: string) => searchPlan(index, q).map((h) => h.ids.join('+'));
  it('ne tient pas compte des accents, majuscules et tirets, et réunit les tronçons', () => {
    expect(ids('HOUNT estr')).toEqual(['a+b', 'c']);
    expect(ids('télésiège hount')).toEqual(['c']);
  });
  it('trouve un canon par son numéro exact', () => {
    expect(ids('canon 57')).toEqual(['e']);
    expect(ids('canon 5')).toEqual(['d', 'e']);
    expect(ids('perche 157')).toEqual(['f']);
  });
  it('trouve un service sans nom, mais pas une forêt anonyme', () => {
    expect(ids('parking')).toEqual(['g']);
    expect(ids('forêt')).toEqual([]);
  });
  it('ne propose rien tant que rien n’est tapé, ou si rien ne correspond', () => {
    expect(ids('  ')).toEqual([]);
    expect(ids('zzz')).toEqual([]);
  });
});

describe('Raccourcis et copie', () => {
  it('donne une touche différente à chaque outil de la barre', () => {
    const keys = TOOLS.flatMap((t) => t.key ?? []);
    expect(new Set(keys).size).toBe(keys.length);
    expect(TOOLS.filter((t) => !t.parent && !t.key).map((t) => t.id)).toEqual([]);
    expect(toolForKey('p')).toBe('piste');
    expect(toolForKey('?')).toBeUndefined();
  });
  it('copie un objet à côté, sans son numéro ni son lien OpenStreetMap', () => {
    const f = feature('x', 'equipment', 'net', { ref: '12', osmId: 'way/1', height: 3 }, line);
    const c = duplicate(f, 'y');
    expect(c.properties).toMatchObject({ id: 'y', source: 'user', kind: 'net', height: 3 });
    expect(c.properties.ref).toBeUndefined();
    expect((c.properties as unknown as Record<string, unknown>).osmId).toBeUndefined();
    const g = c.geometry as { coordinates: number[][] };
    expect(g.coordinates[0][0]).toBeGreaterThan(0.55);
    expect(g.coordinates[0][2]).toBe(1800);
    expect((f.geometry as { coordinates: number[][] }).coordinates[0][0]).toBe(0.55);
  });
});
