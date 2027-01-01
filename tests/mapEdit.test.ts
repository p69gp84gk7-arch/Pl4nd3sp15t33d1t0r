import { describe, expect, it } from 'vitest';
import { makeProject, parseProject } from '../src/editor/project';
import { anchorsOf } from '../src/game/groomer';
import { applyGuns, editsOf } from '../src/game/guns';
import { isEdited, keptMap, newId, NO_EDITS, parseMap, toldMap, type FlatEdit, type MapEdits, type WidthEdit } from '../src/game/mapEdit';
import { areaOf, crossAt, edgesAt, ovalDistance, ovalRing, reshape, type Ring } from '../src/game/rings';
import { buildingAt, cellIndex, emptyWorld, Frame, groomRelief, heightAt, paintWorld, pisteAt, pisteOutline, pisteRings, setRelief, YARD_KIND, type GameSource, type World } from '../src/game/world';

const frame = new Frame(0.56, 42.77);
const ll = (x: number, y: number) => frame.toLngLat(x, y);
const box = (x0: number, y0: number, x1: number, y1: number): Ring => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
type Piste = GameSource['pistes'][number];
const zone = (name: string, kind: string, ...rings: Ring[]): Piste => ({ name, kind, areas: [rings.map((r) => [...r, r[0]].map(([x, y]) => ll(x, y)))], lines: [] });

/** Une piste nord-sud de 40 m de large (x de −20 à 20), un versant à 30 % vers le sud. */
const BABY = zone('baby', 'bleue', box(-20, -300, 20, 300));
const source = (over: Partial<GameSource> = {}): GameSource => ({ area: [...ll(-600, -400), ...ll(600, 400)] as GameSource['area'], pistes: [BABY], lifts: [], forests: [], ...over });
function domain(edits: Partial<MapEdits> = {}, src = source(), cell = 4): World {
  const w = emptyWorld(frame, [-600, -400, 600, 400], cell);
  for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 1800 + (w.north - (r + 0.5) * w.cell) * 0.3;
  paintWorld(w, src, { ...NO_EDITS, ...edits });
  return w;
}
const groomed = (edits: Partial<MapEdits> = {}, src = source()) => {
  const w = domain(edits, src);
  groomRelief(w);
  return w;
};
const on = (w: World, x: number, y: number) => pisteAt(w, x, y)?.name === 'baby';
const widthAt = (w: World, src: GameSource, edits: MapEdits, x: number, y: number) => (crossAt(pisteRings(w, src.pistes[0], edits).polys.flat(), x, y)?.half ?? 0) * 2;
const flat = (x: number, y: number, over: Partial<FlatEdit> = {}): FlatEdit => ({ at: ll(x, y), long: 60, wide: 40, dir: 90, slope: 0, rise: 0, edge: 20, groomed: true, ...over });
const here = (y: number, left: number, right: number, reach = 60): WidthEdit => ({ name: 'baby', kind: 'bleue', at: ll(0, y), dir: 90, half: 20, left, right, reach });

describe('contours : mesurer et élargir', () => {
  it('les deux bords dans une direction : derrière, puis devant', () => {
    const [back, front] = edgesAt([box(-20, -300, 20, 300)], 14, 50, Math.PI / 2);
    expect([back, front]).toEqual([expect.closeTo(34, 3), expect.closeTo(6, 3)]);
  });

  it('une piste qui n’a qu’un tracé a elle aussi un contour, qui s’élargit', () => {
    const w = domain();
    const line: Piste = { name: 'trace', kind: 'bleue', areas: [], lines: [[ll(200, -200), ll(200, 200)]] };
    const width = (edits: MapEdits) => crossAt(pisteOutline(w, line, edits), 200, 0)!.half * 2;
    const was = width(NO_EDITS);
    expect(was).toBeGreaterThan(8);
    expect(width({ ...NO_EDITS, widths: [{ name: 'trace', kind: 'bleue', at: ll(200, 0), all: 6 }] }) - was).toBeCloseTo(12, 0);
  });

  it('un point est dans un bâtiment ou à côté, même tout près du mur', () => {
    const w = { buildings: [{ ring: box(0, 0, 10, 20), height: 8 }, { ring: box(30, 0, 40, 10), height: 8 }] } as unknown as World;
    expect(buildingAt(w, 9.9, 19.9)).toBe(w.buildings[0]);
    expect(buildingAt(w, 31, 1)).toBe(w.buildings[1]);
    expect(buildingAt(w, 10.1, 5)).toBeUndefined();
  });

  it('la coupe en travers donne la largeur et le milieu, même si l’on touche près d’un bord', () => {
    const c = crossAt([box(-20, -300, 20, 300)], 14, 50)!;
    expect(c.half * 2).toBeCloseTo(40, 3);
    expect(c.x).toBeCloseTo(0, 3);
    expect(Math.abs(Math.sin(c.dir))).toBeCloseTo(1, 3);
    expect(crossAt([box(-20, -300, 20, 300)], 40, 50)).toBeUndefined();
    // Un trou est un bord.
    expect(crossAt([box(-20, -300, 20, 300), box(0, 0, 10, 100)], 14, 50)!.half * 2).toBeCloseTo(10, 3);
  });

  it('écarter les bords de 5 m partout agrandit la forme d’autant ; les trous rétrécissent', () => {
    const out = reshape({ polys: [[box(-20, -300, 20, 300), box(-8, -50, 8, 50)]] }, () => 5, 5);
    expect(out).toHaveLength(2);
    const areas = out.map(areaOf).sort((a, b) => a - b);
    expect(areas[0]).toBeCloseTo(-(6 * 90), -1.5);
    // Les coins sont arrondis : un peu moins que 50 × 610.
    expect(areas[1]).toBeGreaterThan(50 * 610 - 80);
    expect(areas[1]).toBeLessThan(50 * 610 + 5);
  });

  it('sans changement, la forme reste la même à un mètre près ; trop rétrécie, elle disparaît', () => {
    const same = reshape({ polys: [[box(-20, -300, 20, 300)]] }, () => 0, 1);
    expect(areaOf(same[0])).toBeGreaterThan(40 * 600 - 30);
    expect(reshape({ polys: [[box(-20, -300, 20, 300)]] }, () => -25, 25)).toEqual([]);
  });

  it('deux zones qui se touchent après élargissement n’en font plus qu’une', () => {
    const two = [[box(-40, 0, -5, 100)], [box(5, 0, 40, 100)]];
    expect(reshape({ polys: two }, () => 2, 2)).toHaveLength(2);
    expect(reshape({ polys: two }, () => 7, 7)).toHaveLength(1);
  });

  it('un plat est une forme aux bouts ronds, dans le sens choisi', () => {
    const o = { x: 10, y: 0, long: 60, wide: 40, dir: Math.PI / 2 };
    expect(ovalDistance(o, 10, 0)).toBeCloseTo(-20, 6);
    expect(ovalDistance(o, 45, 0)).toBeCloseTo(5, 6);
    expect(ovalDistance(o, 10, 25)).toBeCloseTo(5, 6);
    for (const [x, y] of ovalRing(o, 3)) expect(ovalDistance(o, x, y)).toBeCloseTo(3, 6);
    // Plus large que long : la même forme, tournée.
    expect(ovalDistance({ ...o, long: 40, wide: 60 }, 10, 35)).toBeCloseTo(5, 6);
  });
});

describe('carte du jeu : largeur des pistes', () => {
  it('toute la piste s’élargit, et ses jalons suivent', () => {
    const edits: MapEdits = { ...NO_EDITS, widths: [{ name: 'baby', kind: 'bleue', at: ll(0, 0), all: 10 }] };
    const w = domain(edits);
    expect(widthAt(w, source(), edits, 0, 0)).toBeCloseTo(60, 0);
    expect([on(w, 26, 100), on(w, -26, -200), on(w, 36, 100)]).toEqual([true, true, false]);
    expect(Math.max(...w.borders[0].ring.map(([x]) => x))).toBeCloseTo(30, 0);
  });

  it('à un endroit : seul ce bord bouge, et la piste retrouve sa largeur plus loin', () => {
    const edits: MapEdits = { ...NO_EDITS, widths: [here(0, 0, 20)] };
    const w = domain(edits);
    // Le bord droit (est) s'écarte de 20 m, sur 60 m de long.
    expect([on(w, 34, 0), on(w, 34, 24), on(w, -26, 0)]).toEqual([true, true, false]);
    expect(widthAt(w, source(), edits, 0, 0)).toBeCloseTo(60, 0);
    expect(widthAt(w, source(), edits, 0, 120)).toBeCloseTo(40, 0);
  });

  it('on rétrécit aussi, et plusieurs retouches s’ajoutent', () => {
    const edits: MapEdits = { ...NO_EDITS, widths: [{ name: 'baby', kind: 'bleue', at: ll(0, 0), all: 5 }, here(-100, -12, -12)] };
    const w = domain(edits);
    expect(widthAt(w, source(), edits, 0, -100)).toBeCloseTo(26, 0);
    expect(widthAt(w, source(), edits, 0, 150)).toBeCloseTo(50, 0);
  });

  it('les autres pistes ne bougent pas ; sans nom, la piste est celle de l’endroit touché', () => {
    const nameless = [zone('', 'verte', box(-20, -300, 20, 300)), zone('', 'verte', box(200, -300, 240, 300))];
    const w = domain({ widths: [{ name: '', kind: 'verte', at: ll(220, 0), all: 10 }] }, source({ pistes: nameless }));
    expect([!!pisteAt(w, 26, 0), !!pisteAt(w, 246, 0)]).toEqual([false, true]);
  });

  it('un plan qui n’a que des tracés s’élargit aussi', () => {
    const line: Piste = { name: 'baby', kind: 'bleue', areas: [], lines: [[ll(0, 300), ll(0, -300)]] };
    const src = source({ pistes: [line] });
    expect([on(domain({}, src), 10, 0), on(domain({}, src), 24, 0)]).toEqual([true, false]);
    const w = domain({ widths: [{ name: 'baby', kind: 'bleue', at: ll(0, 0), all: 14 }] }, src);
    expect([on(w, 24, 0), on(w, 34, 0)]).toEqual([true, false]);
    expect(w.borders.every((b) => !b.open)).toBe(true);
  });
});

describe('carte du jeu : les plats', () => {
  const range = (w: World, x: number, y: number, rx: number, ry: number) => {
    const z: number[] = [];
    for (let a = -rx; a <= rx; a += 3) for (let b = -ry; b <= ry; b += 3) z.push(heightAt(w, x + a, y + b));
    return Math.max(...z) - Math.min(...z);
  };

  it('le versant à 30 % devient plat, à sa hauteur moyenne, et damé', () => {
    const w = groomed({ flats: [flat(300, 0)] });
    expect(range(w, 300, 0, 14, 12)).toBeLessThan(0.05);
    // La neige damée ajoute sa couche ; on a remblayé autant qu'on a creusé.
    expect(Math.abs(heightAt(w, 300, 0) - heightAt(groomed(), 300, 0))).toBeLessThan(1.5);
    expect(pisteAt(w, 300, 0)?.kind).toBe(YARD_KIND);
    // Plus loin que le talus, rien n'a bougé.
    expect(heightAt(w, 300, 60)).toBeCloseTo(heightAt(groomed(), 300, 60), 1);
  });

  it('pente gardée, hauteur et neige non damée', () => {
    const w = groomed({ flats: [flat(300, 0, { slope: 5, rise: 2, groomed: false })] });
    expect((heightAt(w, 300, 10) - heightAt(w, 300, -10)) / 20).toBeCloseTo(0.05, 2);
    expect(Math.abs(heightAt(w, 310, 0) - heightAt(w, 290, 0))).toBeLessThan(0.05);
    expect(heightAt(w, 300, 0) - heightAt(groomed(), 300, 0)).toBeCloseTo(2, 1);
    expect(pisteAt(w, 300, 0)).toBeUndefined();
  });

  it('reste plat une fois les pentes accentuées', () => {
    const w = groomed({ flats: [flat(300, 0)] });
    setRelief(w, 1.2);
    expect(range(w, 300, 0, 14, 12)).toBeLessThan(0.06);
  });

  const lift = { name: 'Record', kind: 'chair_lift', line: [ll(300, -200), ll(300, 200)] };
  it('le plat d’une gare se règle, et reste autour d’elle', () => {
    const src = source({ lifts: [lift] });
    const before = groomed({}, src);
    expect(before.flats.map((f) => [f.lift, f.long, f.edge])).toEqual([['Record:0', 26, 25], ['Record:1', 26, 25]]);
    expect(range(before, 300, 200, 27, 27)).toBeGreaterThan(4);
    const w = groomed({ flats: [flat(0, 0, { long: 80, wide: 80, lift: 'Record:1' })] }, src);
    expect(w.flats.map((f) => [f.lift, f.long])).toEqual([['Record:0', 26], ['Record:1', 80]]);
    expect(range(w, 300, 200, 27, 27)).toBeLessThan(0.05);
  });

  it('une gare posée sur un plat ajouté est à la hauteur de ce plat', () => {
    const w = groomed({ flats: [flat(300, 210, { long: 100, wide: 100 })] }, source({ lifts: [lift] }));
    expect(range(w, 300, 210, 33, 33)).toBeLessThan(0.1);
  });

  it('sans retouche, le domaine est exactement celui d’avant', () => {
    const src = source({ lifts: [lift] });
    const [a, b] = [groomed({}, src), domain({}, src)];
    groomRelief(b);
    expect(a.h).toEqual(b.h);
    expect(a.borders.length).toBe(1 + 2);
  });
});

describe('carte du jeu : canons et ancrages', () => {
  const src = source({
    cannons: [{ coord: ll(30, 0), kind: 'snow_lance', name: '12' }, { coord: ll(-30, 50), kind: 'snow_cannon', name: '57' }],
    anchors: [{ coord: ll(25, 200), name: '3', note: 'mur' }, { coord: ll(-25, 220), name: '4' }],
  });

  it('déplacer, enlever, ajouter', () => {
    const w = domain(
      {
        guns: [{ id: '12', from: ll(30, 0), at: ll(28, -90) }, { id: '57', from: ll(-30, 50), gone: true }, { id: 'jeu-1', at: ll(40, 10), kind: 'snow_cannon', name: '300' }],
        anchors: [{ id: '3', from: ll(25, 200), at: ll(22, 180) }, { id: 'jeu-1', at: ll(0, 280), name: 'Sommet' }],
      },
      src,
    );
    expect(w.cannons.map((c) => [c.key, c.kind, c.num, Math.round(c.x), Math.round(c.y)])).toEqual([['12', 'snow_lance', 12, 28, -90], ['jeu-1', 'snow_cannon', 300, 40, 10]]);
    expect(anchorsOf(w).map((a) => [a.num, Math.round(a.x), Math.round(a.y), a.note])).toEqual([['3', 22, 180, 'mur'], ['4', -25, 220, undefined], ['Sommet', 0, 280, undefined]]);
  });

  it('déplacé ensuite dans l’Éditeur, un canon reprend la place de l’Éditeur', () => {
    const w = domain({ guns: [{ id: '12', from: ll(80, 0), at: ll(28, -90) }, { id: '57', from: ll(0, 0), gone: true }] }, src);
    expect(w.cannons.map((c) => [c.key, Math.round(c.x)])).toEqual([['12', 30], ['57', -30]]);
  });

  it('le nivoculteur déplace et oriente aussi un canon ajouté', () => {
    const edits = { guns: [{ id: 'jeu-1', at: ll(40, 10), kind: 'snow_lance' as const }] };
    const w = domain(edits, src);
    const c = w.cannons[2];
    Object.assign(c, { home: [c.x, c.y], x: 45, y: 20, moved: true, dir: 1 });
    const kept = editsOf(w);
    const again = domain(edits, src);
    applyGuns(again, kept);
    expect([Math.round(again.cannons[2].x), again.cannons[2].moved]).toEqual([45, true]);
  });

  it('sans ancrage sur le plan, ceux que le jeu devine se gardent, et s’effacent devant les vrais', () => {
    const bare = source();
    expect(domain({}, bare).guessAnchors).toBe(true);
    const guessed: MapEdits['anchors'] = [{ id: 'jeu-1', at: ll(0, 100), guess: true }, { id: 'jeu-2', at: ll(0, 200), guess: true, gone: true }, { id: 'jeu-3', at: ll(0, 250), name: '9' }];
    expect(anchorsOf(domain({ anchors: guessed }, bare)).map((a) => Math.round(a.y))).toEqual([100, 250]);
    // Tous enlevés : le jeu n'en devine pas de nouveaux.
    expect(anchorsOf(domain({ anchors: [guessed[1]] }, bare))).toEqual([]);
    expect(anchorsOf(domain({ anchors: guessed }, src)).map((a) => a.num)).toEqual(['3', '4', '9']);
  });
});

describe('carte du jeu : enregistrement', () => {
  const edits: MapEdits = {
    flats: [flat(300, 0), flat(0, 0, { lift: 'Record:1' })],
    widths: [here(0, 0, 20), { name: 'baby', kind: 'bleue', at: ll(0, 0), all: 5 }],
    guns: [{ id: '12', from: ll(30, 0), at: ll(28, -90) }, { id: '57', from: ll(-30, 50), gone: true }, { id: 'jeu-1', at: ll(40, 10), kind: 'snow_cannon', name: '300' }],
    anchors: [{ id: 'jeu-1', at: ll(0, 280), guess: true }, { id: 'jeu-2', at: ll(0, 290), guess: true, gone: true }],
  };

  it('voyage avec le projet, et se relit tel quel', () => {
    const project = makeProject('s', { features: [], deletedOsm: [] }, undefined, undefined, { gameMap: keptMap(edits) });
    expect(parseMap(parseProject(JSON.stringify(project)).gameMap)).toEqual(edits);
    expect(makeProject('s', { features: [], deletedOsm: [] }, undefined, undefined, { gameMap: keptMap(NO_EDITS) })).not.toHaveProperty('gameMap');
  });

  it('ce qui est illisible ou démesuré est laissé de côté', () => {
    for (const bad of [null, 3, 'x', [], { flats: 2, widths: {}, guns: [null, { id: 4 }, { id: 'a' }, { id: 'a', gone: true }], anchors: [{ at: [1, 2] }] }]) expect(parseMap(bad)).toEqual(NO_EDITS);
    const [f] = parseMap({ flats: [{ at: [0.5, 42], long: 9e9, wide: -3 }] }).flats;
    expect([f.long, f.wide, f.edge, f.groomed]).toEqual([300, 10, 20, true]);
    expect(parseMap({ flats: [{ at: [0.5, NaN], long: 20, wide: 20 }] }).flats).toEqual([]);
  });

  it('dit en clair ce qui est retouché', () => {
    expect(toldMap(edits)).toBe('2 plats, 2 largeurs de piste, 3 canons et 1 ancrage');
    expect([toldMap(NO_EDITS), isEdited(NO_EDITS), isEdited(edits)]).toEqual(['', false, true]);
    expect(newId(edits.guns)).toBe('jeu-2');
  });

  it('une case hors du domaine ne casse rien', () => {
    const w = groomed({ flats: [flat(590, 390, { long: 300, wide: 300 }), flat(5000, 0)], guns: [{ id: 'jeu-1', at: ll(5000, 0) }] });
    expect(w.flats).toHaveLength(1);
    expect(w.cannons).toEqual([]);
    expect(Number.isFinite(w.h[cellIndex(w, 580, 380)])).toBe(true);
  });
});
