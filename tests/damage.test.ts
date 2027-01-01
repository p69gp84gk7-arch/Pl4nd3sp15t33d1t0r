import { describe, expect, it } from 'vitest';
import { makeProject, parseProject } from '../src/editor/project';
import { bladeText } from '../src/game/bladePanel';
import { anchorName, ANGLE, anchorsOf, bladePatch, depot, drive, holdsOf, hook, isGroomed, MACHINE, nearestAnchor, spot, startGroomer, straight, tillerPatch, work, type BladeSet, type Drive, type Groomer, type GroomGround } from '../src/game/groomer';
import { buildParks, moduleLength, ParkGround, placed, traceParks, type Kick } from '../src/game/park';
import { applyEdits, inFront, moduleVolume, nearestModule, onZone, parseEdits, preform, specsOf, whyNot, zoneAt } from '../src/game/parkEdit';
import { radarColor } from '../src/game/snow';
import { FILLED, GroomMap, hollowsOf, layHollow, layPile, pilesOf, SnowPack, SPREAD } from '../src/game/snowpack';
import { emptyWorld, Frame, groomRelief, groundOf, heightAt, paintWorld, setRelief, type GameSource, type World } from '../src/game/world';

const frame = new Frame(0.56, 42.77);
const ll = (x: number, y: number) => frame.toLngLat(x, y);
type Piste = GameSource['pistes'][number];
const piste = (name: string, kind: string, x0: number, y0: number, x1: number, y1: number): Piste => ({ name, kind, areas: [[[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]]] as Piste['areas'], lines: [] });

/** Un domaine en pente vers le sud (`fall` : altitude selon y), avec ces pistes et ces canons. */
function domain(pistes: Piste[], fall: (y: number) => number = (y) => 2000 + y * 0.12, cannons: [number, number, string][] = []): World {
  const src: GameSource = { area: [...ll(-400, -400), ...ll(400, 400)] as [number, number, number, number], pistes, lifts: [], forests: [] };
  const w = emptyWorld(frame, [-400, -400, 400, 400], 4);
  for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = fall(w.north - (r + 0.5) * w.cell);
  paintWorld(w, src);
  const base = (x: number, y: number) => heightAt(w, x, y);
  const lines = traceParks(w, base);
  groomRelief(w);
  setRelief(w, 1);
  w.cannons = cannons.map(([x, y, kind]) => ({ x, y, kind, height: 5 }));
  w.parks = buildParks(lines, base);
  return w;
}

const ground = (w: World, pack: SnowPack): GroomGround => ({
  height: (x, y) => heightAt(w, x, y) + pack.depth(x, y),
  snow: (x, y) => pack.depth(x, y),
  surface: () => 'piste',
  inside: (x, y) => Math.abs(x) < 380 && Math.abs(y) < 380,
  relief: 1,
});

/** Conduit pendant `seconds`, en travaillant la neige. */
function run(s: Groomer, inp: Partial<Drive>, seconds: number, g: GroomGround, pack: SnowPack, map: GroomMap): Groomer {
  for (let t = 0; t < seconds; t += 1 / 60) {
    drive(s, { go: 0, turn: 0, lift: 0, ...inp }, 1 / 60, g);
    work(s, pack, map);
  }
  return s;
}
const south = Math.PI;
const wide = [piste('Large', 'downhill:blue', -80, -350, 80, 350)];

describe('damage : la neige des canons', () => {
  it('un tas sous chaque canon, sur la piste, toujours le même ; à ski, il n’existe pas', () => {
    const w = domain(wide, undefined, [[-85, 100, 'snow_gun'], [82, 0, 'snow_lance'], [300, 300, 'snow_gun']]);
    const before = groundOf(w).height(-77, 100);
    const piles = pilesOf(w);
    // Le troisième canon est loin de toute piste : rien à étaler.
    expect(piles.map((p) => p.cannon)).toEqual([0, 1]);
    for (const p of piles) {
      expect(p.piste).toBe(1);
      expect(Math.hypot(p.x - w.cannons[p.cannon].x, p.y - w.cannons[p.cannon].y)).toBeLessThan(10);
    }
    // Un ventilateur fait un plus gros tas qu'une perche.
    expect(piles[0].volume).toBeGreaterThan(piles[1].volume * 1.8);
    expect(pilesOf(w)).toEqual(piles);
    const pack = new SnowPack();
    piles.forEach((p) => layPile(pack, p));
    expect(pack.survey(piles[0].x, piles[0].y, 6).high).toBeGreaterThan(1.8);
    expect(Math.abs(pack.volume() - piles[0].volume - piles[1].volume)).toBeLessThan(6);
    expect(groundOf(w).height(piles[0].x, piles[0].y)).toBeCloseTo(heightAt(w, piles[0].x, piles[0].y), 1);
    expect(groundOf(w).height(-77, 100)).toBe(before);
  });

  it('pas de tas contre un bâtiment : la dameuse doit pouvoir passer dessus', () => {
    const at = (walls: [number, number, number, number][]) => {
      const w = domain(wide, undefined, [[0, 0, 'snow_gun']]);
      w.buildings = walls.map(([x0, y0, x1, y1]) => ({ ring: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], height: 6 })) as World['buildings'];
      return pilesOf(w);
    };
    // Sans rien autour, la neige tombe vers le bas de la pente ; un bâtiment là, et elle va à côté.
    const [free] = at([]);
    expect(free.y).toBeLessThan(-7);
    const [p] = at([[-6, -16, 6, -7]]);
    const gap = Math.hypot(Math.max(0, Math.abs(p.x) - 6), Math.max(0, p.y + 7, -16 - p.y));
    expect(gap).toBeGreaterThanOrEqual(7);
    // Pas non plus sur une gare de remontée.
    const w = domain(wide, undefined, [[0, 0, 'snow_gun']]);
    w.lifts = [{ name: 'Baby', kind: 'chair_lift', pts: [[0, -12], [0, -300]] }];
    expect(Math.hypot(pilesOf(w)[0].x, pilesOf(w)[0].y + 12)).toBeGreaterThanOrEqual(15);
    // Entouré de murs, pas de tas du tout.
    expect(at([[-16, -16, 16, -6], [-16, 6, 16, 16], [-16, -6, -6, 6], [6, -6, 16, 6]])).toEqual([]);
  });

  it('la lame étale le tas en quelques passages, sans perdre ni créer de neige', () => {
    const w = domain(wide, undefined, [[-20, 40, 'snow_gun']]);
    const [p] = pilesOf(w);
    const [pack, map] = [new SnowPack(), new GroomMap(w)];
    layPile(pack, p);
    const all = pack.volume();
    const g = ground(w, pack);
    let passes = 0;
    for (; passes < 14 && pack.survey(p.x, p.y, p.wide).high >= SPREAD; passes++) {
      const s = startGroomer(p.x + [0, 3.5, -3.5, 1.8, -1.8, 5, -5][passes % 7], p.y + 24, south, g);
      s.working = true;
      s.tiller = false;
      run(s, { go: 1 }, 18, g, pack, map);
      s.working = false;
      run(s, {}, 1, g, pack, map);
      expect(s.load).toBe(0);
      expect(Math.abs(pack.volume() - all)).toBeLessThan(all * 0.01);
    }
    expect(passes).toBeGreaterThan(2);
    expect(passes).toBeLessThan(14);
  });

  it('des creux à combler, loin des tas : la neige poussée dedans les remplit', () => {
    const w = domain(wide, undefined, [[-85, 100, 'snow_gun']]);
    const piles = pilesOf(w);
    const hollows = hollowsOf(w, piles);
    expect(hollows.length).toBeGreaterThan(3);
    for (const h of hollows) for (const p of piles) expect(Math.hypot(h.x - p.x, h.y - p.y)).toBeGreaterThan(p.wide + h.wide);
    const [pack, map] = [new SnowPack(), new GroomMap(w)];
    const h = hollows[0];
    layHollow(pack, map, h);
    layHollow(pack, map, h);
    const deep = pack.survey(h.x, h.y, h.wide);
    expect(deep.low).toBeLessThan(FILLED);
    expect(deep.low).toBeGreaterThan(-0.7);
    // Une bonne lame de neige déposée au-dessus, puis poussée dans le creux.
    const [x, y] = [h.x - Math.sin(h.dir) * 12, h.y - Math.cos(h.dir) * 12];
    pack.drop({ x, y, dir: h.dir, a0: -2, a1: 2, half: 2.4 }, 14);
    const g = ground(w, pack);
    for (const off of [0, 2.2, -2.2, 1, -1]) {
      const s = startGroomer(h.x - Math.sin(h.dir) * 24 + Math.cos(h.dir) * off, h.y - Math.cos(h.dir) * 24 - Math.sin(h.dir) * off, h.dir, g);
      s.working = true;
      run(s, { go: 1 }, 14, g, pack, map);
    }
    expect(pack.survey(h.x, h.y, h.wide).low).toBeGreaterThan(FILLED);
  });

  it('la fraise dame en marche avant, pas en marche arrière, et la part damée avance', () => {
    const w = domain(wide);
    const [pack, map] = [new SnowPack(), new GroomMap(w)];
    const g = ground(w, pack);
    const s = startGroomer(0, 100, south, g);
    run(s, { go: -1 }, 5, g, pack, map);
    expect(map.part(1)).toBe(0);
    run(s, { go: 1 }, 20, g, pack, map);
    expect(isGroomed(pack, ...spot(s, MACHINE.tiller.from - 3))).toBe(true);
    expect(map.part(1)).toBeGreaterThan(0.005);
    expect(map.area()).toBeGreaterThan(200);
  });
});

describe('damage : la dameuse', () => {
  it('les flaps élargissent la trace damée, et se replient contre un obstacle', () => {
    const w = domain(wide);
    const track = (flaps: boolean, pinched: [boolean, boolean] = [false, false]) => {
      const [pack, map] = [new SnowPack(), new GroomMap(w)];
      const g = ground(w, pack);
      const s = startGroomer(0, 100, south, g);
      Object.assign(s, { flaps, pinched });
      run(s, { go: 1 }, 12, g, pack, map);
      const [y, half] = [s.y + 12, (x: number) => isGroomed(pack, x, y)];
      let [a, b] = [0, 0];
      while (half(a - 0.25)) a -= 0.25;
      while (half(b + 0.25)) b += 0.25;
      return { s, wide: b - a };
    };
    const [without, with_, left] = [track(false), track(true), track(true, [true, false])];
    expect(without.s.flap).toEqual([0, 0]);
    expect(with_.s.flap).toEqual([1, 1]);
    expect(with_.wide - without.wide).toBeGreaterThan(0.7);
    expect(left.s.flap).toEqual([0, 1]);
    expect(left.wide).toBeLessThan(with_.wide);
    // La fraise relevée, ils se replient aussi.
    with_.s.tiller = false;
    drive(with_.s, { go: 0, turn: 0, lift: 0 }, 2, ground(w, new SnowPack()));
    expect(with_.s.flap).toEqual([0, 0]);
    expect(tillerPatch(with_.s).half).toBeCloseTo(MACHINE.tiller.half);
  });

  it('part du haut du Baby, sinon d’une autre remontée', () => {
    const deps = [{ label: 'Baby', type: 'piste' }, { label: 'Lac', type: 'lift' }, { label: 'Baby', type: 'lift' }];
    expect(depot(deps)).toBe(deps[2]);
    expect(depot(deps.slice(0, 2))).toBe(deps[0]);
    expect(depot(deps.slice(1, 2))).toBe(deps[1]);
    expect(depot([])).toBeUndefined();
  });

  it('sans treuil, elle patine dans le raide ; accrochée à l’ancrage du haut, elle le remonte', () => {
    // Un replat en haut (y > 100), puis une pente à 60 %.
    const w = domain(wide, (y) => (y > 100 ? 2100 + (y - 100) * 0.03 : 2100 + (y - 100) * 0.6));
    const [pack, map] = [new SnowPack(), new GroomMap(w)];
    const g = ground(w, pack);
    const top = nearestAnchor(anchorsOf(w), 0, 120);
    expect(top).toBeDefined();
    expect(heightAt(w, top!.a.x, top!.a.y)).toBeGreaterThan(2090);
    const climb = (rope: boolean) => {
      const s = startGroomer(top!.a.x, top!.a.y - 8, south, g);
      expect(hook(s, { ...top!.a, x: s.x + 200 })).toBe(false);
      if (rope) expect(hook(s, top!.a)).toBe(true);
      run(s, { go: 1 }, 14, g, pack, map);
      const low = s.y;
      if (!rope) s.speed = 0;
      run(s, { go: -1 }, 10, g, pack, map);
      return { up: s.y - low, s };
    };
    const [without, with_] = [climb(false), climb(true)];
    expect(without.up).toBeLessThan(3);
    expect(without.s.slipping).toBe(true);
    expect(with_.up).toBeGreaterThan(20);
    expect(with_.s.rope!.pull).toBeGreaterThan(10000);
    expect(with_.s.rope!.pull).toBeLessThan(46000);
  });

  it('les ancrages du plan remplacent ceux que le relief suggère', () => {
    const steep = (y: number) => (y > 100 ? 2100 + (y - 100) * 0.03 : 2100 + (y - 100) * 0.6);
    const w = domain(wide, steep);
    expect(anchorsOf(w).every((a) => a.serves > 0 && anchorName(a) === 'Ancrage du treuil')).toBe(true);
    const src: GameSource = { area: [...ll(-400, -400), ...ll(400, 400)] as [number, number, number, number], pistes: wide, lifts: [], forests: [], anchors: [{ coord: ll(10, 150), name: '12', note: 'côté bois' }, { coord: ll(-200, 50), name: 'Hount' }, { coord: ll(9000, 0), name: '99' }] };
    paintWorld(w, src);
    const list = anchorsOf(w);
    // Celui qui est loin du domaine n'y est pas.
    expect(list.map(anchorName)).toEqual(['Ancrage 12', 'Hount']);
    expect(list[0]).toMatchObject({ name: 'Large', note: 'côté bois' });
    expect(list[0].z).toBeCloseTo(heightAt(w, 10, 150) + 0.9, 1);
    expect(nearestAnchor(list, 0, 140)!.a).toBe(list[0]);
  });
});

describe('damage : refaire un snowpark', () => {
  const made = () => domain([piste('Snowpark', 'fun:snowpark', -45, -200, 45, 200)], (y) => 2000 + y * 0.27);
  const base = (w: World) => (x: number, y: number) => heightAt(w, x, y);
  const kickOf = (w: World, size: string) => w.parks[0].modules.find((m): m is Kick => m.type === 'kick' && m.size === size)!;

  it('une bosse cassée rend sa neige', () => {
    const w = made();
    const k = kickOf(w, 'M');
    const pack = new SnowPack();
    const v = pack.crumble(k);
    expect(Math.abs(v - moduleVolume(k))).toBeLessThan(v * 0.05);
    expect(Math.abs(pack.volume() - v)).toBeLessThan(v * 0.03);
  });

  it('les outils ne servent que dans la zone, et une préforme demande de la place', () => {
    const w = made();
    const [park] = w.parks;
    expect(zoneAt(w, 0, 0)).toBe(park);
    expect(zoneAt(w, 200, 0)).toBeUndefined();
    const k = kickOf(w, 'M');
    const [x, y] = placed(k, -8, 0);
    const m = inFront({ type: 'kick', size: 'M' }, { x, y, heading: k.dir }, park, base(w));
    expect(whyNot(w, park, m)).toContain('trop près');
    park.modules = park.modules.filter((o) => o !== k);
    expect(whyNot(w, park, m, park.modules.filter((o) => o.type === 'kick'))).toBe('');
    const far = inFront({ type: 'kick', size: 'S' }, { x: 90, y: 0, heading: Math.PI / 2 }, park, base(w));
    expect(whyNot(w, park, far)).toContain('hors de la zone');
  });

  it('la préforme compte la neige apportée, et la machine doit s’écarter', () => {
    const w = made();
    const [park] = w.parks;
    const needs = (['S', 'M', 'L'] as const).map((size) => preform(park, kickOf(w, size)).need);
    expect(needs[0]).toBeGreaterThan(10);
    expect(needs[1]).toBeGreaterThan(needs[0]);
    expect(needs[2]).toBeGreaterThan(needs[1]);
    const k = kickOf(w, 'S');
    const p = preform(park, k);
    const pack = new SnowPack();
    expect(pack.volumeIn(p.zone)).toBe(0);
    pack.drop({ x: k.x, y: k.y, dir: k.dir, a0: 0, a1: k.ramp, half: 1.5 }, p.need);
    expect(pack.volumeIn(p.zone)).toBeGreaterThan(p.need * 0.97);
    const [x, y] = placed(k, 0, 0);
    expect(onZone(p.zone, { x, y, heading: k.dir })).toBe(true);
    const [fx, fy] = placed(k, -12, 0);
    expect(onZone(p.zone, { x: fx, y: fy, heading: k.dir })).toBe(false);
    // Une fois formée, la bosse prend la neige de la préforme.
    pack.take(p.zone, p.need);
    expect(pack.volumeIn(p.zone)).toBeLessThan(p.need * 0.05);
  });

  it('les changements sont enregistrés avec le projet, relus, et skiables', () => {
    const w = made();
    const [park] = w.parks;
    const gone = kickOf(w, 'L');
    const box = park.modules.find((m) => m.type === 'box')!;
    const near = nearestModule(park, box.x, box.y, 'box', 4)!;
    expect(near).toBe(box);
    park.modules = park.modules.filter((m) => m !== gone);
    const kept = parseProject(JSON.stringify(makeProject('s', { features: [], deletedOsm: [] }, undefined, undefined, { snowparks: { [park.name]: specsOf(frame, park) } })));
    const edits = parseEdits(kept.snowparks);
    const fresh = made();
    const [again] = applyEdits(fresh, fresh.parks, edits, base(fresh));
    expect(again.modules.map((m) => m.type)).toEqual(park.modules.map((m) => m.type));
    for (const [i, m] of again.modules.entries()) {
      expect(Math.hypot(m.x - park.modules[i].x, m.y - park.modules[i].y)).toBeLessThan(0.1);
      expect(moduleLength(m)).toBeCloseTo(moduleLength(park.modules[i]), 1);
    }
    // La bosse enlevée ne porte plus le skieur ; les autres, si.
    const under = (parks: World['parks'], k: Kick) => {
      const [x, y] = placed(k, k.ramp * 0.9, 0);
      return new ParkGround(parks, base(fresh)).over(x, y, heightAt(fresh, x, y), Infinity) - heightAt(fresh, x, y);
    };
    expect(under([again], gone)).toBeLessThan(0.05);
    expect(under([again], kickOf(w, 'M'))).toBeGreaterThan(0.8);
    // Rien d'enregistré, ou illisible : les snowparks d'origine.
    expect(applyEdits(fresh, fresh.parks, parseEdits('{'), base(fresh))).toEqual(fresh.parks);
    expect(parseEdits({ A: [{ type: 'kick', size: 'XXL', at: [0, 0], dir: 0 }, null, { type: 'box' }], B: 3 })).toEqual({ A: [] });
    expect(makeProject('s', { features: [], deletedOsm: [] }, undefined, undefined, { snowparks: {} })).not.toHaveProperty('snowparks');
  });
});

describe('damage : radar', () => {
  it('bleu dans les creux, orange puis rouge sur les tas, presque blanc sur le plat', () => {
    const [low, flat, some, high] = [-0.4, 0, 0.5, 2].map(radarColor);
    expect(low[2]).toBeGreaterThan(low[0] + 100);
    expect(Math.min(...flat)).toBeGreaterThan(215);
    expect(some[0]).toBeGreaterThan(some[2] + 100);
    expect(some[1]).toBeGreaterThan(high[1]);
    expect(high[0]).toBeGreaterThan(high[1] + 90);
  });
});

describe('damage : orienter la lame, la gaver, régler ses oreilles', () => {
  const flat = () => domain(wide, () => 2000);
  /** Pousse 40 m dans une couche de neige épaisse de `deep`, avec cette lame. */
  const push = (set: Partial<BladeSet>, deep = 0.35, blade = 0.15) => {
    const w = flat();
    const [pack, map] = [new SnowPack(), new GroomMap(w)];
    pack.each({ x: 0, y: 66, dir: south, a0: 0, a1: 60, half: 12 }, (i, j) => pack.set(i, j, deep));
    const all = pack.volume();
    const g = ground(w, pack);
    const s = startGroomer(0, 72, south, g);
    s.set = { ...straight(), ...set };
    s.now = { ...s.set };
    Object.assign(s, { working: true, tiller: false, keep: blade, blade });
    let most = 0;
    for (let t = 0; t < 40 && s.y > 25; t += 1 / 60) {
      run(s, { go: 1 }, 1 / 60, g, pack, map);
      most = Math.max(most, s.load);
    }
    // En allant au sud, la droite du conducteur est à l'ouest (x négatif).
    const side = (k: number) => {
      let v = 0;
      for (let y = 32; y < 52; y += 1) v += pack.depth(-k * 3.6, y) - deep;
      return v;
    };
    expect(Math.abs(pack.volume() + s.load - all)).toBeLessThan(all * 0.01);
    return { s, pack, most, right: side(1), left: side(-1), under: pack.survey(0, 42, 1).high };
  };

  it('les vérins prennent leur temps et s’arrêtent en butée ; à droite, la droite recule', () => {
    const g = ground(flat(), new SnowPack());
    const s = startGroomer(0, 0, 0, g);
    drive(s, { go: 0, turn: 0, lift: 0, angle: 1 }, 0.1, g);
    expect(s.now.angle).toBeGreaterThan(0);
    expect(s.now.angle).toBeLessThan(ANGLE / 4);
    for (let t = 0; t < 3; t += 0.05) drive(s, { go: 0, turn: 0, lift: 0, angle: 1, bite: -1, earLeft: 1, earRight: 1 }, 0.05, g);
    expect(s.now).toEqual({ angle: ANGLE, bite: -1, left: 1, right: 1 });
    expect(bladePatch(s).dir).toBeCloseTo(ANGLE);
    expect(bladeText(s.set)).toBe('25° droite');
    expect(bladeText(straight())).toBe('droite');
  });

  it('orientée à droite, la neige file en cordon à droite ; à gauche, à gauche', () => {
    const [mid, r, l] = [push({}), push({ angle: ANGLE }), push({ angle: -ANGLE })];
    expect(r.right).toBeGreaterThan(r.left + 3);
    expect(l.left).toBeGreaterThan(l.right + 3);
    expect(Math.abs(mid.right - mid.left)).toBeLessThan(1.5);
    // Elle se vide en marchant : elle garde bien moins de neige que droite.
    expect(r.most).toBeLessThan(mid.most * 0.7);
  });

  it('oreilles fermées, elle garde plus de neige ; ouvertes, elle est plus large et en laisse filer', () => {
    const [shut, open] = [push({ left: 1, right: 1 }), push({ left: 0, right: 0 })];
    expect(shut.most).toBeGreaterThan(open.most * 1.25);
    expect(open.left + open.right).toBeGreaterThan(shut.left + shut.right);
    expect(bladePatch(open.s).half).toBeGreaterThan(bladePatch(shut.s).half + 0.4);
    expect(holdsOf(straight())).toBeCloseTo(MACHINE.blade.holds);
    // Orientée, l'oreille du bon côté refermée retient le cordon.
    expect(push({ angle: ANGLE, right: 1 }).right).toBeLessThan(push({ angle: ANGLE, right: 0 }).right * 0.6);
  });

  it('gavée devant, elle descend plus bas ; derrière, elle glisse et laisse de la neige', () => {
    const [front, mid, back] = [push({ bite: 1 }), push({}), push({ bite: -1 })];
    expect(front.under).toBeLessThan(mid.under - 0.08);
    expect(back.under).toBeGreaterThan(mid.under + 0.04);
    expect(holdsOf({ ...straight(), bite: -1 })).toBeGreaterThan(holdsOf(straight()));
  });
});
