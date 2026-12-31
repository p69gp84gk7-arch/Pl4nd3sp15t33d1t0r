import { describe, expect, it } from 'vitest';
import { rideSled, SLED, startSled, towed, type SledGround, type SledInput } from '../src/game/sled';

const plane = (rise = 0, on: 'piste' | 'snow' | 'forest' = 'piste', bump: (y: number) => number = () => 0): SledGround => ({ height: (_x, y) => y * rise + bump(y), surface: () => on, inside: (x, y) => Math.hypot(x, y) < 3000, relief: 1 });
const ride = (g: SledGround, inp: Partial<SledInput>, seconds: number, s = startSled(0, 0, 0, g)) => {
  for (let t = 0; t < seconds; t += 1 / 60) rideSled(s, { go: 0, turn: 0, ...inp }, 1 / 60, g);
  return s;
};

describe('nivoculteur : la motoneige', () => {
  it('file à plus de 80 km/h sur la piste, moins dans la poudreuse et en forêt', () => {
    const v = (['piste', 'snow', 'forest'] as const).map((on) => ride(plane(0, on), { go: 1 }, 25).speed * 3.6);
    expect(v[0]).toBeGreaterThan(80);
    expect(v[0]).toBeLessThan(95);
    expect(v[1]).toBeLessThan(v[0] - 12);
    expect(v[2]).toBeLessThan(32);
  });

  it('monte une piste rouge, tient à l’arrêt en pente, et freine', () => {
    expect(ride(plane(0.35), { go: 1 }, 15).speed).toBeGreaterThan(8);
    const s = ride(plane(0.35), {}, 5);
    expect(Math.abs(s.speed)).toBeLessThan(0.05);
    const f = ride(plane(), { go: 1 }, 15);
    const y = f.y;
    let t = 0;
    while (f.speed > 0.3 && t < 10) {
      rideSled(f, { go: -1, turn: 0 }, 1 / 60, plane());
      t += 1 / 60;
    }
    expect(f.y - y).toBeLessThan(45);
    expect(ride(plane(), { go: -1 }, 5).speed).toBeLessThan(-2);
  });

  it('gaz coupés, elle s’arrête et ne repart pas seule dans la pente', () => {
    for (const rise of [-0.35, -0.2, 0.2, 0.35]) {
      const s = startSled(0, 0, 0, plane(rise));
      s.speed = 1.5;
      ride(plane(rise), {}, 6, s);
      expect(s.speed).toBe(0);
      expect(Math.abs(s.y)).toBeLessThan(1);
    }
    // Lancée, elle continue sur son élan.
    const fast = startSled(0, 0, 0, plane(-0.2));
    fast.speed = 12;
    expect(ride(plane(-0.2), {}, 2, fast).speed).toBeGreaterThan(9);
  });

  it('tourne court à basse vitesse, large à pleine vitesse', () => {
    const radius = (speed: number) => {
      const s = startSled(0, 0, 0, plane());
      s.speed = speed;
      ride(plane(), { turn: 1, go: 0.6 }, 1, s);
      const [h, v] = [s.heading, s.speed];
      ride(plane(), { turn: 1, go: 0.6 }, 0.25, s);
      return v / ((s.heading - h) / 0.25);
    };
    expect(radius(3)).toBeLessThan(6);
    expect(radius(22)).toBeGreaterThan(30);
  });

  it('ne quitte jamais le sol en descente, en dévers, ni quand la pente se casse doucement', () => {
    const fly = (g: SledGround, turn: (t: number) => number, speed = 12) => {
      const s = startSled(0, 0, 0, g);
      s.speed = speed;
      let air = 0;
      let gap = 0;
      for (let t = 0; t < 12; t += 1 / 60) {
        rideSled(s, { go: s.speed < 19 ? 1 : 0, turn: turn(t) }, 1 / 60, g);
        if (s.air) air++;
        gap = Math.max(gap, Math.abs(s.z - g.height(s.x, s.y)));
      }
      return { air, gap };
    };
    const straight = () => 0;
    const weave = (t: number) => Math.sin(t * 1.4) * 0.8;
    // Descentes régulières, en ligne droite et en zigzag.
    for (const rise of [-0.1, -0.25, -0.4]) for (const turn of [straight, weave]) expect(fly(plane(rise), turn).air).toBe(0);
    // En travers de la pente : la machine reste posée sur la neige.
    const across: SledGround = { ...plane(), height: (x) => x * 0.25 };
    for (const turn of [straight, weave]) {
      const { air, gap } = fly(across, turn);
      expect(air).toBe(0);
      expect(gap).toBeLessThan(0.25);
    }
    // Du plat à une pente de 30 %, sur une quarantaine de mètres.
    const roll = plane(0, 'piste', (y) => (y < 60 ? 0 : y < 100 ? -((y - 60) ** 2) * (0.3 / 80) : -6 - (y - 100) * 0.3));
    expect(fly(roll, straight, 17).air).toBe(0);
  });

  it('décolle sur une bosse, et retombe', () => {
    const g = plane(0, 'piste', (y) => (y > 60 && y < 72 ? (y - 60) * 0.35 : 0));
    const s = startSled(0, 0, 0, g);
    let air = 0;
    for (let t = 0; t < 12; t += 1 / 60) {
      rideSled(s, { go: 1, turn: 0 }, 1 / 60, g);
      if (s.air) air += 1 / 60;
    }
    expect(air).toBeGreaterThan(0.4);
    expect(s.air).toBe(false);
    expect(s.z).toBeCloseTo(0, 1);
  });

  it('tire un canon moins vite ; il suit derrière', () => {
    const s = startSled(0, 0, 0, plane());
    s.tow = true;
    ride(plane(), { go: 1 }, 20, s);
    expect(s.speed).toBeLessThanOrEqual(SLED.tow + 0.1);
    ride(plane(), { go: 0.6, turn: 1 }, 1.2, s);
    const [x, y] = towed(s);
    expect(Math.hypot(x - s.x, y - s.y)).toBeLessThan(SLED.hitch + SLED.pole + 0.01);
    expect(Math.abs(s.heading - s.behind)).toBeGreaterThan(0.1);
    ride(plane(), { go: 1 }, 6, s);
    expect(Math.abs(Math.sin(s.heading - s.behind))).toBeLessThan(0.05);
  });
});
