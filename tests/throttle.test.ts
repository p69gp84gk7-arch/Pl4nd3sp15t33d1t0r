import { describe, expect, it } from 'vitest';
import { assist, drive, EAR, flatUnder, holdsOf, MACHINE, startGroomer, straight, work, type Groomer, type GroomGround } from '../src/game/groomer';
import { parseSettings } from '../src/game/settings';
import { layPile, SnowPack, SPREAD, type GroomMap, type Pile } from '../src/game/snowpack';
import { BACKWARD, FORWARD, placeOf, speedAt } from '../src/game/throttle';

/** Une piste qui descend vers le nord (`slope` : m par m), et sa neige à travailler. */
const hill = (slope: number, pack = new SnowPack()): GroomGround => ({ height: (x, y) => y * -slope + pack.depth(x, y), snow: (x, y) => pack.depth(x, y), surface: () => 'piste', inside: () => true, relief: 1 });
const map = { paint() {}, open() {} } as unknown as GroomMap;

/** Conduit au curseur pendant `seconds`. */
function hold(s: Groomer, kmh: number, seconds: number, g: GroomGround): Groomer {
  for (let t = 0; t < seconds; t += 1 / 30) drive(s, { go: 0, turn: 0, lift: 0, speed: kmh / 3.6 }, 1 / 30, g);
  return s;
}

describe('damage : le curseur de vitesse', () => {
  it('va du plus vite en arrière au plus vite en avant, avec un cran pour l’arrêt', () => {
    expect([speedAt(0), speedAt(0.3), speedAt(1)]).toEqual([-BACKWARD, 0, FORWARD]);
    expect([speedAt(-3), speedAt(9)]).toEqual([-BACKWARD, FORWARD]);
    // Près du cran, on s'arrête sans viser.
    expect([speedAt(0.27), speedAt(0.33)]).toEqual([0, 0]);
    let last = -Infinity;
    for (let u = 0; u <= 1; u += 0.01) {
      expect(speedAt(u)).toBeGreaterThanOrEqual(last);
      last = speedAt(u);
    }
    // Chaque vitesse a sa place, et la place rend la même vitesse, au dixième de km/h.
    for (let v = -99; v <= 99; v++) if (Math.abs(v) > 5) expect(speedAt(placeOf(v / 10))).toBe(v / 10);
    for (let v = 10; v <= FORWARD; v += 0.5) expect(speedAt(placeOf(v))).toBe(v);
    // Aux vitesses de travail, un millimètre de curseur (un centième de sa course) change peu la vitesse.
    for (let v = 1; v < 6; v += 0.5) expect(speedAt(placeOf(v) + 0.01) - v).toBeLessThanOrEqual(0.35);
  });

  it('la machine tient la vitesse demandée, à plat, en montée et en descente', () => {
    for (const slope of [0, 0.25, -0.25])
      for (const kmh of [0.8, 3, 7.4, 15, -6]) {
        const g = hill(slope);
        expect(hold(startGroomer(0, 0, 0, g), kmh, 9, g).speed * 3.6).toBeCloseTo(kmh, 1);
      }
    const g = hill(0.1);
    const s = hold(hold(startGroomer(0, 0, 0, g), 12, 6, g), 0, 4, g);
    expect(s.speed).toBeCloseTo(0, 2);
  });

  it('au treuil, elle ne dépasse pas la vitesse du treuil', () => {
    const g = hill(0);
    const s = startGroomer(0, 0, 0, g);
    s.rope = { x: 0, y: -40, z: 40, name: '', out: 40, pull: 0 };
    expect(hold(s, FORWARD, 9, g).speed).toBeLessThan(MACHINE.winch + 0.1);
  });
});

describe('damage : le mode simple', () => {
  /** Combien de passages, d'un côté puis de l'autre, pour étaler le tas d'un gros ventilateur. */
  function passes(easy: boolean, slope: number): number {
    const pack = new SnowPack();
    const g = hill(slope, pack);
    layPile(pack, { x: 0, y: 0, dir: 0, long: 9.8, wide: 7.1, high: 2.94, volume: 270, cannon: 0 } as Pile);
    for (let n = 1; n <= 8; n++) {
      const up = n % 2 === 0;
      const s = startGroomer([0, 3, -3, 1.5, -1.5][(n - 1) % 5], up ? 30 : -30, up ? Math.PI : 0, g);
      s.working = true;
      for (let t = 0; t < 40 && (up ? s.y > -32 : s.y < 32); t += 1 / 30) {
        if (easy) assist(s, true);
        drive(s, { go: 0, turn: 0, lift: 0, speed: 12 / 3.6 }, 1 / 30, g);
        work(s, pack, map);
      }
      if (pack.survey(0, 0, 7.1).high < flatUnder(s)) return n;
    }
    return Infinity;
  }

  it('un gros tas est étalé en trois ou quatre passages, même en pente ; il en faut bien plus en mode complet', () => {
    expect(passes(true, 0.12)).toBeLessThanOrEqual(4);
    expect(passes(true, 0.4)).toBeLessThanOrEqual(4);
    expect(passes(false, 0.12)).toBeGreaterThan(8);
  });

  it('la neige au pied d’un canon, où la lame n’entre pas, n’empêche pas un tas d’être étalé', () => {
    const pack = new SnowPack();
    layPile(pack, { x: 0, y: 0, dir: 0, long: 4, wide: 4, high: 1.5, volume: 30, cannon: 0 } as Pile);
    expect(pack.survey(0, 0, 4).high).toBeGreaterThan(1.3);
    expect(pack.survey(0, 0, 4, () => true).high).toBe(0);
    expect(pack.survey(0, 0, 4, (x, y) => Math.hypot(x, y) < 2).high).toBeLessThan(1.3);
    expect(pack.survey(0, 0, 4, () => true).over).toBeCloseTo(pack.survey(0, 0, 4).over);
  });

  it('elle monte sans treuil une pente où le mode complet patine', () => {
    const climb = (easy: boolean) => {
      const g = hill(-0.6);
      const s = startGroomer(0, 0, 0, g);
      for (let t = 0; t < 8; t += 1 / 30) {
        if (easy) assist(s, true);
        drive(s, { go: 1, turn: 0, lift: 0 }, 1 / 30, g);
      }
      return s;
    };
    expect(climb(true).speed).toBeGreaterThan(2);
    expect(climb(false).speed).toBeLessThan(0.5);
  });

  it('la lame et la fraise se règlent seules, et se relèvent quand on roule', () => {
    const g = hill(0);
    const s = startGroomer(0, 0, 0, g);
    s.set = { angle: 0.4, bite: -1, left: 0, right: 1 };
    assist(s, true);
    expect([s.working, s.tiller, s.flaps, s.set.angle, s.set.bite]).toEqual([true, true, true, 0, 0]);
    // Plus la lame est pleine, plus elle laisse de neige derrière elle.
    const empty = s.keep;
    s.load = holdsOf(s.now, true);
    assist(s, true);
    expect(s.keep).toBeGreaterThan(empty + 0.15);
    expect(s.keep).toBeLessThan(flatUnder(s));
    // En marche arrière elle lève la lame ; à l'arrêt du travail, la fraise aussi.
    s.speed = -2;
    assist(s, true);
    expect([s.working, s.tiller]).toEqual([false, true]);
    assist(s, false);
    expect([s.working, s.tiller]).toEqual([false, false]);
  });

  it('le mode complet n’a pas changé', () => {
    const s = startGroomer(0, 0, 0, hill(0));
    expect(s.easy).toBeFalsy();
    expect(flatUnder(s)).toBe(SPREAD);
    expect(holdsOf(straight())).toBeCloseTo(MACHINE.blade.holds);
    expect(s.set.left).toBe(EAR);
  });

  it('le choix est gardé ; au départ, le mode complet', () => {
    expect(parseSettings(null, true).drive).toBe('full');
    expect(parseSettings('{"drive":"simple"}', false).drive).toBe('simple');
    expect(parseSettings('{"drive":"fusée"}', false).drive).toBe('full');
  });
});
