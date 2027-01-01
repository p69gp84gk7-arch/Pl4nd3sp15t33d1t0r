import { describe, expect, it } from 'vitest';
import { carried, COLS, drain, emptyBlade, leave, reachAhead, slideAlong, total } from '../src/game/bladeLoad';
import { ANGLE, bladePatch, BLADE, covers, drive, MACHINE, spot, startGroomer, tillerPatch, work, type Drive, type Groomer, type GroomGround } from '../src/game/groomer';
import { parseSettings } from '../src/game/settings';
import { layPile, SnowPack, type GroomMap, type Pile } from '../src/game/snowpack';
import { deepest, SINK, stance } from '../src/game/stance';

const map = { paint() {}, open() {} } as unknown as GroomMap;
const field = (pack = new SnowPack(), slope = 0): GroomGround => ({
  height: (x, y) => y * slope + pack.depth(x, y),
  snow: (x, y) => pack.depth(x, y),
  surface: () => 'piste',
  inside: () => true,
  relief: 1,
});
/** Un gros tas de ventilateur, et la machine devant, qui le regarde. */
const heap = () => {
  const pack = new SnowPack();
  layPile(pack, { x: 0, y: 0, dir: 0, long: 8.5, wide: 6.2, high: 2.3, volume: 161, cannon: 0 } as Pile);
  return pack;
};
function run(s: Groomer, inp: Partial<Drive>, seconds: number, g: GroomGround, pack?: SnowPack, each?: () => void): Groomer {
  for (let t = 0; t < seconds; t += 1 / 60) {
    drive(s, { go: 0, turn: 0, lift: 0, ...inp }, 1 / 60, g);
    if (pack) work(s, pack, map);
    each?.();
  }
  return s;
}
/** De combien la neige dépasse la machine en un point (m). */
const above = (s: Groomer, g: GroomGround, along: number, right: number, up = 0) => g.height(...spot(s, along, right)) - (s.z + along * Math.tan(s.pitch) + right * Math.tan(s.roll) + up);

describe('dameuse : posée sur la neige', () => {
  it('à plat et en pente, elle suit le sol ; sur une crête, elle repose dessus et bascule', () => {
    const at = (x: number, y: number, heading = 0) => ({ x, y, heading });
    expect(stance(at(3, 4), () => 12)).toMatchObject({ z: expect.closeTo(12, 6), along: expect.closeTo(0, 6), right: expect.closeTo(0, 6) });
    const p = stance(at(0, 0), (x, y) => 5 + 0.3 * y - 0.1 * x);
    expect([p.z, p.along, p.right].map((v) => +v.toFixed(4))).toEqual([5, 0.3, -0.1]);
    // Une arête pointue en travers : avant de la passer, le nez est en l'air ; après, il pique.
    const ridge = (_x: number, y: number) => 1.5 - Math.abs(y) * 0.5;
    const [before, after] = [-0.6, 0.6].map((y) => {
      const q = stance(at(0, y), ridge);
      // La neige ne dépasse pas : mesuré tout de suite, sur les points qu'on vient de relever.
      expect(deepest(q)).toBeLessThanOrEqual(SINK);
      return { ...q };
    });
    expect(before.along).toBeGreaterThan(0.3);
    expect(after.along).toBeLessThan(-0.3);
    // La hauteur moyenne passerait dessous : elle, non.
    expect(before.z).toBeGreaterThan(1.05);
  });

  it('une petite bosse s’écrase ; un bloc sous le ventre ou une seule chenille la soulève', () => {
    const block = (x0: number, h: number) => (x: number, y: number) => (Math.abs(x - x0) < 0.3 && Math.abs(y) < 0.4 ? h : 0);
    const s = { x: 0, y: 0, heading: 0 };
    expect(stance(s, block(0.7, 0.05)).z).toBeLessThan(0.02);
    expect(stance(s, block(0, 0.3)).z).toBeLessThan(0.02);
    expect(stance(s, block(0, 0.8)).z).toBeGreaterThan(0.3);
    const p = stance(s, (x) => (x > 0 ? 0.6 : 0));
    expect(p.right).toBeGreaterThan(0.1);
    expect(deepest(p)).toBeLessThanOrEqual(SINK);
  });

  it('elle passe sur un gros tas sans jamais passer dessous, lame levée comme au travail', () => {
    for (const working of [false, true])
      for (const kmh of [6, 12]) {
        const pack = heap();
        const g = field(pack);
        const s = startGroomer(0.8, -22, 0, g);
        s.working = working;
        let [top, under, tail, nose, quick, was] = [0, -9, -9, -9, 0, 0];
        run(s, { speed: kmh / 3.6 }, 60 / (kmh / 3.6) / 1.35, g, pack, () => {
          top = Math.max(top, s.z);
          for (const a of [-2.1, -1, 0, 1, 2.1]) for (const b of [-2, -0.6, 0.6, 2]) under = Math.max(under, above(s, g, a, b));
          // La fraise et la lame restent sur la neige, à une bosse près.
          if (Math.abs(s.pitch) < 0.35) tail = Math.max(tail, above(s, g, -3.9, 0, s.rear));
          if (!working) nose = Math.max(nose, above(s, g, MACHINE.blade.at - 0.1, 0, s.blade));
          quick = Math.max(quick, Math.abs(s.pitch - was) * 60);
          was = s.pitch;
        });
        expect(s.y).toBeGreaterThan(12);
        expect(top).toBeGreaterThan(working ? 1 : 2);
        expect(under).toBeLessThan(0.22);
        expect(tail).toBeLessThan(0.35);
        if (!working) expect(nose).toBeLessThan(0.15);
        // Elle bascule sans à-coup (rad/s).
        expect(quick).toBeLessThan(1);
        // Revenue à plat, elle repose sur la piste.
        expect(s.z).toBeCloseTo(pack.depth(s.x, s.y), 1);
      }
  });

  it('la neige ne s’éboule pas sous la machine', () => {
    const pack = new SnowPack();
    // Un mur d'un mètre juste à côté des chenilles.
    pack.each({ x: 3.5, y: 0, dir: 0, a0: -5, a1: 5, half: 1.2 }, (i, j) => pack.set(i, j, 1));
    const s = startGroomer(0, 0, 0, field(pack));
    const all = pack.volume();
    pack.settle({ x: 0, y: 0, dir: 0, a0: -6, a1: 6, half: 6 }, 30, covers(s));
    expect(pack.survey(0, 0, 2).high).toBe(0);
    expect(pack.depth(5, 0)).toBeGreaterThan(0.05);
    expect(pack.volume()).toBeCloseTo(all, 2);
  });
});

describe('dameuse : fraise libre ou fixe', () => {
  const turn = (free: boolean, way = 1) => {
    const s = startGroomer(0, 0, 0, field());
    s.free = free;
    const path: [number, number][] = [];
    run(s, { speed: 2.5, turn: 0.5 * way }, 7, field(), undefined, () => path.push([s.x, s.y]));
    const p = tillerPatch(s);
    const [x, y] = spot({ x: p.x, y: p.y, heading: p.dir }, (p.a0 + p.a1) / 2);
    return { s, off: Math.min(...path.map(([a, b]) => Math.hypot(a - x, b - y))) };
  };

  it('fixe, elle reste dans l’axe ; libre, elle suit le chemin de la machine', () => {
    const [fixed, free, left] = [turn(false), turn(true), turn(true, -1)];
    expect(fixed.s.swing).toBe(0);
    // En tournant à droite, sa queue reste vers l'intérieur du virage.
    expect(free.s.swing).toBeLessThan(-0.15);
    expect(left.s.swing).toBeCloseTo(-free.s.swing, 5);
    expect(Math.abs(free.s.swing)).toBeLessThanOrEqual(MACHINE.hitch.swing);
    expect(free.off).toBeLessThan(fixed.off * 0.6);
    expect(tillerPatch(free.s).dir).toBeCloseTo(free.s.heading + free.s.swing);
  });

  it('elle se remet droite en ligne droite, quand on la fixe, la lève ou recule', () => {
    const g = field();
    const went = (then: (s: Groomer) => void, inp: Partial<Drive>) => {
      const { s } = turn(true);
      then(s);
      return run(s, inp, 3, g).swing;
    };
    expect(went(() => {}, { speed: 2.5 })).toBeCloseTo(0, 1);
    expect(went((s) => (s.free = false), { speed: 2.5, turn: 0.5 })).toBe(0);
    expect(went((s) => (s.tiller = false), { speed: 2.5, turn: 0.5 })).toBe(0);
    expect(went(() => {}, { speed: -2 })).toBe(0);
  });

  it('le choix est gardé ; au départ, fixe', () => {
    expect(parseSettings(null, false).tiller).toBe('fixed');
    expect(parseSettings('{"tiller":"free"}', true).tiller).toBe('free');
    expect(parseSettings('{"tiller":"perdue"}', true).tiller).toBe('fixed');
  });
});

describe('dameuse : la neige dans la lame', () => {
  it('elle est prise là où elle est, puis s’étale ; orientée, elle glisse du côté qui recule', () => {
    const pack = new SnowPack();
    // De la neige seulement à gauche de la machine.
    pack.each({ x: -1.5, y: 8, dir: 0, a0: 0, a1: 3, half: 0.8 }, (i, j) => pack.set(i, j, 0.5));
    const g = field(pack);
    const s = startGroomer(0, 0, 0, g);
    s.working = true;
    run(s, { speed: 2 }, 4.2, g, pack);
    const left = total(s.snow.slice(0, 4));
    expect(s.load).toBeGreaterThan(0.6);
    expect(left).toBeGreaterThan(s.load * 0.6);

    const snow = emptyBlade().fill(1);
    for (let n = 0; n < 12; n++) slideAlong(snow, 1);
    expect(total(snow)).toBeCloseTo(COLS, 9);
    expect(snow[COLS - 1]).toBeGreaterThan(snow[0] * 3);
    // Ce qui part par un bout vient d'abord de ce bout.
    const [l, r] = [snow[0], snow[COLS - 1]];
    expect(drain(snow, 1, 1)).toBeCloseTo(1);
    expect(snow[0]).toBe(l);
    expect(snow[COLS - 1]).toBeLessThan(r);
    expect(drain(snow, -1, 99)).toBeCloseTo(COLS - 1, 6);
    expect(total(snow)).toBeCloseTo(0, 9);
  });

  it('plus elle est pleine, plus le tas est haut et long, sans dépasser la lame ; les bouts s’arrondissent', () => {
    const [some, lots] = [0.3, 1.6].map((v) => emptyBlade().fill(v));
    expect(carried(lots, 2.3, 0, 0)).toBeGreaterThan(carried(some, 2.3, 0, 0));
    expect(carried(lots, 2.3, 0, 0)).toBeLessThan(1.35);
    expect(reachAhead(lots, 2.3)).toBeGreaterThan(reachAhead(some, 2.3) * 1.5);
    expect(carried(lots, 2.3, 1, 0.95)).toBeLessThan(carried(lots, 2.3, 1, 0) * 0.5);
    expect(carried(lots, 2.3, reachAhead(lots, 2.3) + 0.1, 0)).toBe(0);
  });

  it('quand la lame se lève, la neige coule peu à peu et reste devant, sans se perdre', () => {
    const pack = new SnowPack();
    const g = field(pack);
    const s = startGroomer(0, 0, 0, g);
    s.working = true;
    run(s, {}, 1, g, pack);
    s.snow = emptyBlade().fill(8 / COLS);
    s.load = 8;
    s.working = false;
    const seen: number[] = [];
    run(s, {}, 1.2, g, pack, () => seen.push(s.load));
    expect(s.load).toBe(0);
    // Pas d'un coup : plusieurs images avec une partie seulement.
    expect(seen.filter((v) => v > 0.5 && v < 7.5).length).toBeGreaterThan(8);
    expect(pack.volume()).toBeCloseTo(8, 1);
    expect(pack.survey(...spot(s, MACHINE.blade.at + 1.5), 2.5).high).toBeGreaterThan(0.7);
    expect(pack.survey(0, 0, 2).high).toBeLessThan(0.05);
    expect(s.blade).toBeGreaterThanOrEqual(BLADE.up);
    // Reculer la laisse aussi sur place.
    const back = new SnowPack();
    const snow = emptyBlade().fill(4 / COLS);
    leave(snow, 4, bladePatch(s), back);
    expect([back.volume(), total(snow)].map((v) => +v.toFixed(3))).toEqual([4, 0]);
  });

  it('trop pleine, la lame remonte sur le tas au lieu de passer au travers', () => {
    const pack = heap();
    const all = pack.volume();
    const g = field(pack);
    const s = startGroomer(0, -20, 0, g);
    s.working = true;
    let [high, most] = [0, 0];
    run(s, { speed: 2.5 }, 11, g, pack, () => {
      high = Math.max(high, s.level);
      most = Math.max(most, s.load);
    });
    expect(high).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(MACHINE.blade.holds + 0.01);
    expect(Math.abs(pack.volume() + s.load - all)).toBeLessThan(all * 0.01);
  });

  it('orientée, la neige repousse la lame vers le bon côté', () => {
    const pack = new SnowPack();
    pack.each({ x: 0, y: 6, dir: 0, a0: 0, a1: 30, half: 6 }, (i, j) => pack.set(i, j, 0.4));
    const g = field(pack);
    const s = startGroomer(0, 0, 0, g);
    s.set.angle = s.now.angle = ANGLE;
    s.set.right = s.now.right = 1;
    s.working = true;
    run(s, { speed: 2.5 }, 6, g, pack);
    expect(total(s.snow.slice(5))).toBeGreaterThan(total(s.snow.slice(0, 4)) * 1.3);
  });
});
