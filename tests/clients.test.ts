import { describe, expect, it } from 'vitest';
import { Crowd, lying, REACH, Ways, type Client, type Me } from '../src/game/clients';
import { cellIndex, emptyWorld, Frame, PISTE, type World } from '../src/game/world';

/** Un hasard qui se répète d'un essai à l'autre. */
const dice = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** Une pente vers le sud (25 %) et des pistes peintes au pinceau ; le bas d'une remontée en (0, -380). */
function world(on: (x: number, y: number) => boolean, lifts = true): World {
  const w = emptyWorld(new Frame(0.56, 42.77), [-480, -480, 480, 480], 4);
  w.pistes = [{ name: 'Essai', kind: 'bleue' }, { name: 'Luge', kind: 'fun:luge' }];
  for (let r = 0; r < w.rows; r++)
    for (let c = 0; c < w.cols; c++) {
      const [x, y] = [w.west + (c + 0.5) * w.cell, w.north - (r + 0.5) * w.cell];
      w.h[r * w.cols + c] = 2000 + y * 0.25;
      if (on(x, y)) [w.surf[r * w.cols + c], w.piste[r * w.cols + c]] = [PISTE, 1];
    }
  if (lifts) w.lifts = [{ name: 'Lac', kind: 'chair_lift', pts: [[0, -380], [200, 400]] }];
  return w;
}
const wide = (x: number, y: number) => Math.abs(x) < 30 && y > -390 && y < 400;
const me = (x = 0, y = 0, speed = 0, heading = Math.PI): Me => ({ x, y, speed, heading });
const run = (c: Crowd, s: number, at: Me) => {
  for (let t = 0; t < s; t += 0.05) c.update(0.05, at);
};
const skiing = (c: Crowd) => c.clients.filter((x) => x.on);

describe('jeu : par où descendent les clients', () => {
  it('chaque case de piste mène au bas de la remontée, sans remonter ni quitter la piste', () => {
    // Un virage à angle droit, puis une traversée.
    const w = world((x, y) => (Math.abs(x) < 20 && y > 100 && y < 400) || (x > -20 && x < 200 && y > 60 && y < 110) || (Math.abs(x - 180) < 20 && y > -390 && y < 110));
    w.lifts[0].pts[0] = [180, -380];
    const ways = new Ways(w);
    let [x, y] = [0, 380];
    const first = ways.rest(x, y);
    expect(first).toBeGreaterThan(850);
    for (let k = 0; k < 300 && ways.rest(x, y) > 10; k++) {
      const to = ways.aim(x, y, 8)!;
      expect(w.surf[cellIndex(w, ...to)]).toBe(PISTE);
      expect(ways.rest(...to)).toBeLessThan(ways.rest(x, y));
      [x, y] = to;
    }
    expect(Math.hypot(x - 180, y + 380)).toBeLessThan(25);
  });

  it('sans remontée plus bas, on descend jusqu’au bas de la piste', () => {
    const ways = new Ways(world(wide, false));
    expect(ways.rest(0, 380)).toBeGreaterThan(700);
    expect(ways.rest(0, -386)).toBeLessThan(40);
  });

  it('un creux au milieu de la pente ne détourne pas ceux qui ont un chemin', () => {
    const w = world(wide);
    const hole = cellIndex(w, 0, 0);
    w.h[hole] -= 6;
    const ways = new Ways(w);
    // Juste au-dessus du creux, il reste toute la descente.
    expect(ways.rest(0, 10)).toBeGreaterThan(350);
    const to = ways.aim(0, 30, 60)!;
    expect(to[1]).toBeLessThan(-10);
  });

  it('ni dans les espaces ludiques, ni dans une gare, ni à travers un filet', () => {
    const w = world(wide);
    for (let i = 0; i < w.piste.length; i++) if (w.piste[i] && Math.floor(i / w.cols) % 2 === 0 && i % w.cols < w.cols / 2) w.piste[i] = 2;
    expect(new Ways(w).room(-10, w.north - 100.5 * w.cell)).toBe(0);
    const plain = world(wide);
    expect(new Ways(plain).room(0, 0)).toBeGreaterThan(20);
    expect(new Ways(plain, [{ x: 0, y: 0, r: 12, inside: (x, y) => Math.hypot(x, y) < 12 }]).room(0, 0)).toBe(0);
    plain.fences = [{ kind: 'net', pts: [[-28, 0], [10, 0]] }];
    expect(new Ways(plain).room(0, 0)).toBe(0);
    expect(new Ways(plain).room(20, 0)).toBeGreaterThan(5);
  });
});

describe('jeu : les clients sur les pistes', () => {
  const crowd = (n = 12, off?: ConstructorParameters<typeof Crowd>[3]) => {
    const w = world(wide);
    return { w, ways: new Ways(w), c: new Crowd(w, new Ways(w), n, off, dice(7)) };
  };

  it('au départ il y a du monde autour, pas sur les skis du joueur', () => {
    const { c, ways } = crowd();
    c.fill(me(0, 200));
    expect(skiing(c).length).toBe(12);
    for (const x of skiing(c)) {
      expect(ways.room(x.x, x.y)).toBeGreaterThan(0);
      expect(Math.hypot(x.x, x.y - 200)).toBeGreaterThan(20);
    }
  });

  it('ils descendent en virages, restent sur la piste et ne se rentrent pas dedans', () => {
    const { c, ways } = crowd();
    c.fill(me(0, 100));
    const was = new Map(c.clients.map((x) => [x, x.y]));
    const leans = new Set<number>();
    let close = 0;
    let n = 0;
    for (let t = 0; t < 12; t += 0.05) {
      c.update(0.05, me(0, 100));
      for (const a of skiing(c)) {
        expect(ways.room(a.x, a.y)).toBeGreaterThan(0);
        if (Math.abs(a.lean) > 0.35) leans.add(Math.sign(a.lean));
        for (const b of skiing(c)) if (a !== b) (n++, Math.hypot(a.x - b.x, a.y - b.y) < 0.6 && close++);
      }
    }
    expect(leans.size).toBe(2);
    expect(close / n).toBeLessThan(0.002);
    const down = skiing(c).filter((x) => x.y < was.get(x)! - 15);
    expect(down.length).toBeGreaterThan(6);
  });

  it('trop loin derrière un joueur lancé, ils sont remis devant, hors de sa vue', () => {
    const { c } = crowd(6);
    c.fill(me(0, 390));
    run(c, 1, me(0, 0, 20));
    for (const x of skiing(c)) expect(Math.hypot(x.x, x.y)).toBeLessThan(330);
    expect(skiing(c).filter((x) => x.y > 130)).toHaveLength(0);
  });

  it('un pylône au milieu de la piste est contourné', () => {
    const off = (x: number, y: number, r: number): [number, number] | undefined => {
      const d = Math.hypot(x, y);
      return d < 1 + r ? [((x || 1e-3) / (d || 1e-3)) * (1 + r - d), (y / (d || 1e-3)) * (1 + r - d)] : undefined;
    };
    const { c } = crowd(20, off);
    c.fill(me(0, 100));
    for (let t = 0; t < 15; t += 0.05) {
      c.update(0.05, me(0, 100));
      for (const x of skiing(c)) expect(Math.hypot(x.x, x.y)).toBeGreaterThan(0.99);
    }
  });

  const alone = (): { c: Crowd; one: Client } => {
    const { c } = crowd(1);
    c.fill(me(0, 100));
    const one = c.clients[0];
    Object.assign(one, { x: 0, y: 0, way: Math.PI, heading: Math.PI, speed: 6, state: 0, safe: 0 });
    return { c, one };
  };

  it('on le touche en passant tout près, même lancé ; pas de loin, ni en sautant par-dessus', () => {
    const { c } = alone();
    expect(c.touched({ x: 0.5, y: 2 }, { x: 0.5, y: -2 })).toHaveLength(1);
    expect(c.touched({ x: REACH + 0.1, y: 2 }, { x: REACH + 0.1, y: -2 })).toHaveLength(0);
    expect(c.touched({ x: 0, y: 2 }, { x: 0, y: -2 }, () => 2)).toHaveLength(0);
    // Ramené d'un coup à l'autre bout de la piste, on ne fauche personne.
    expect(c.touched({ x: 0, y: 60 }, { x: 0, y: -60 })).toHaveLength(0);
  });

  it('touché, il tombe une seule fois, glisse hors du passage, se relève et repart', () => {
    const { c, one } = alone();
    c.knock(one, 0, 0.8, 0, -18);
    expect(c.touched({ x: 0, y: 1 }, { x: 0, y: -1 })).toHaveLength(0);
    run(c, 1.2, me(0, 100));
    expect(lying(one)).toBe(1);
    expect(Math.abs(one.x)).toBeGreaterThan(1.2);
    expect(one.y).toBeLessThan(-0.8);
    const there = [one.x, one.y];
    run(c, 1, me(0, 100));
    expect(Math.hypot(one.x - there[0], one.y - there[1])).toBeLessThan(1);
    run(c, 6, me(0, 100));
    expect(lying(one)).toBe(0);
    expect(one.y).toBeLessThan(there[1] - 3);
    expect(c.touched({ x: one.x, y: one.y }, { x: one.x, y: one.y })).toEqual([one]);
  });

  it('un joueur arrêté est contourné', () => {
    const { c, one } = alone();
    Object.assign(one, { lane: 0, pause: 99 });
    let near = Infinity;
    for (let t = 0; t < 6; t += 0.05) {
      c.update(0.05, me(0, -25, 0));
      near = Math.min(near, Math.hypot(one.x, one.y + 25));
    }
    expect(one.y).toBeLessThan(-27);
    expect(near).toBeGreaterThan(0.6);
  });

  it('le film les ramène où ils étaient, debout', () => {
    const { c, one } = alone();
    const shot = c.save();
    c.knock(one, 0, 0.8, 0, -18);
    run(c, 2, me(0, 100));
    c.load(shot);
    expect([one.x, one.y, lying(one), one.on]).toEqual([0, 0, 0, true]);
    // Un film d'une autre foule est ignoré.
    c.load(new Float32Array(3));
    expect(one.on).toBe(true);
  });
});

describe('jeu : les clients autour d’un secours', () => {
  it('ils contournent la victime, sans personne à moins de la distance balisée', () => {
    const w = world(wide);
    const c = new Crowd(w, new Ways(w), 30, () => undefined, dice(11));
    const at = me(0, 200);
    const hurt = { x: 0, y: 40, r: 7 };
    c.fill(at);
    for (const o of c.clients) if (Math.hypot(o.x - hurt.x, o.y - hurt.y) < 15) o.on = false;
    let passed = 0;
    const before = new Map<Client, number>();
    for (let t = 0; t < 60; t += 0.05) {
      c.update(0.05, at, hurt);
      for (const o of skiing(c)) {
        expect(Math.hypot(o.x - hurt.x, o.y - hurt.y)).toBeGreaterThan(hurt.r - 2);
        if ((before.get(o) ?? 0) > hurt.y && o.y <= hurt.y) passed++;
        before.set(o, o.y);
      }
    }
    expect(passed).toBeGreaterThan(5);
  });
});
