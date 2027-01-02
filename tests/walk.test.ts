import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { SkierModel, type Motion } from '../src/game/skierModel';
import { SledModel } from '../src/game/sledModel';
import { landed, paceOn, strideOf, walk, WALK, walkLeg, type Walker } from '../src/game/walk';
import type { SledGround } from '../src/game/sled';

/** Une neige en pente de `k` vers le nord. */
const snow = (k = 0, half = 1e4): SledGround => ({ height: (_x, y) => y * k, surface: () => 'snow', inside: (x, y) => Math.max(Math.abs(x), Math.abs(y)) < half, relief: 1 });
const start = (heading = 0): Walker => ({ x: 0, y: 0, z: 0, heading, speed: 0 });
const DT = 1 / 60;

describe('jeu : marcher, skis sur le dos', () => {
  it('bon pas sur le plat, lent dans le raide, jamais bloqué', () => {
    const flat = paceOn(0, 'piste');
    expect(flat).toBeGreaterThan(2);
    expect(paceOn(0.5, 'piste')).toBeLessThan(flat * 0.7);
    // Une descente raide se descend moins vite que le plat, et plus vite qu'elle ne se monte.
    expect(paceOn(-0.5, 'piste')).toBeLessThan(flat);
    expect(paceOn(-0.5, 'piste')).toBeGreaterThan(paceOn(0.5, 'piste'));
    expect(paceOn(0, 'forest')).toBeLessThan(paceOn(0, 'snow'));
    expect(paceOn(3, 'forest')).toBe(WALK.least);
  });

  it('on avance, on se tourne sur place, on recule doucement, et on s’arrête net', () => {
    const s = start();
    for (let i = 0; i < 180; i++) walk(s, { go: 1, turn: 0 }, DT, snow());
    expect(s.y).toBeGreaterThan(4.5);
    expect(s.x).toBeCloseTo(0);
    const at = s.y;
    for (let i = 0; i < 60; i++) walk(s, { go: 0, turn: 0 }, DT, snow());
    expect([s.speed, s.y - at < 0.5]).toEqual([0, true]);
    // Sur place, les pieds bougent sans que le corps avance.
    const here = s.y;
    let way = 0;
    for (let i = 0; i < 60; i++) way += walk(s, { go: 0, turn: 1 }, DT, snow());
    expect(s.heading).toBeGreaterThan(1.8);
    expect([way > 0.2, s.y]).toEqual([true, here]);
    const b = start();
    for (let i = 0; i < 120; i++) walk(b, { go: -1, turn: 0 }, DT, snow());
    expect(b.speed).toBeCloseTo(-WALK.back, 1);
  });

  it('pas de glissade dans la pente, et on reste sur le domaine', () => {
    const s = start();
    for (let i = 0; i < 120; i++) walk(s, { go: 0, turn: 0 }, DT, snow(1.2));
    expect([s.x, s.y, s.speed]).toEqual([0, 0, 0]);
    for (let i = 0; i < 1200; i++) walk(s, { go: 1, turn: 0 }, DT, snow(0, 6));
    expect(s.y).toBeLessThan(6);
  });

  it('un pied posé reste où il est : il recule sous le corps aussi vite que le corps avance', () => {
    for (const speed of [0.6, 1.5, 2.5]) {
      const long = strideOf(speed);
      for (const side of [0, 1])
        for (let at = 0; at < 1; at += 0.01) {
          const [a, b] = [walkLeg(at, side, long), walkLeg(at + 0.01, side, long)];
          expect(a.y).toBeGreaterThanOrEqual(0);
          if (a.down && b.down) expect(b.z - a.z).toBeCloseTo(0.01 * long, 6);
          // Sans à-coup, même quand il se lève ou se pose.
          expect(Math.hypot(b.z - a.z, b.y - a.y)).toBeLessThan(0.05 * long);
        }
    }
    // Il y a toujours un pied au sol, et ils se posent l'un après l'autre.
    for (let at = 0; at < 1; at += 0.01) expect(walkLeg(at, 0, 1).down || walkLeg(at, 1, 1).down).toBe(true);
    const order: number[] = [];
    for (let i = 0; i < 400; i++) {
      const foot = landed(i * 0.01, (i + 1) * 0.01);
      if (foot !== undefined) order.push(foot);
    }
    expect(order.slice(0, 6)).toEqual([1, 0, 1, 0, 1, 0]);
  });
});

describe('jeu : le pisteur à pied', () => {
  const look = { board: false, jacket: '#d62828', pants: '#1d2a44', helmet: '#f5f5f5', skis: '#ffb000', pack: true };
  const still: Motion = { x: 0, y: 0, z: 0, heading: 0, ground: () => 0, speed: 0, turnG: 0, toFall: 0, steep: 0, air: false, spin: 0, flip: 0, fakie: false, charge: 0, brake: false, push: false, fallen: 0, sink: 0, walk: { at: 0 } };
  const inner = (k: SkierModel) => k as unknown as { skis: THREE.Group[]; boots: THREE.Group[]; hood: THREE.Group };
  /** Il marche vers le nord pendant `n` images, et `see` le regarde à chacune. */
  const stroll = (k: SkierModel, speed: number, slope: number, n: number, see: (i: number, at: number) => void, m: Partial<Motion> = {}, from = 0) => {
    let at = from;
    for (let i = 0; i < n; i++) {
      at += k.paces(speed * DT, speed);
      const y = (i + 1) * speed * DT;
      k.update({ ...still, y, z: y * slope, speed, ground: (_x, q) => q * slope, toFall: slope > 0 ? Math.PI : 0, steep: Math.abs(slope), ...m, walk: { ...m.walk, at: at % 1 } }, DT);
      k.root.updateMatrixWorld(true);
      see(i, at);
    }
    return at;
  };

  it('les pieds sont sur la neige, au plat comme dans la pente, et ne glissent pas', () => {
    for (const slope of [0, 0.5, -0.5]) {
      const k = new SkierModel(look, 1);
      const was: (THREE.Vector3 | undefined)[] = [undefined, undefined];
      // À plat sur la neige : ni l'arrivée sur le talon, ni le départ sur la pointe.
      const flat = (at: number, j: number) => Math.abs(walkLeg(at, j, 1).pitch) < 1e-3 && walkLeg(at, j, 1).down;
      let [low, high, slid] = [Infinity, 0, 0];
      stroll(k, 1.4, slope, 240, (i, at) => {
        if (i < 90) return;
        const feet = inner(k).boots.map((b) => b.getWorldPosition(new THREE.Vector3()));
        // Hauteur de la cheville au-dessus de la neige, là où est le pied.
        const up = feet.map((f) => f.y + f.z * slope);
        low = Math.min(low, ...up);
        high = Math.max(high, Math.min(...up));
        feet.forEach((f, j) => {
          if (was[j] && flat(at, j)) slid = Math.max(slid, was[j]!.distanceTo(f));
          was[j] = flat(at, j) ? f : undefined;
        });
      });
      expect(low, `pente ${slope}`).toBeGreaterThan(0.05);
      expect(high, `pente ${slope}`).toBeLessThan(0.2);
      // Le pied qui porte ne bouge presque pas d'une image à l'autre (le corps avance de 2,3 cm).
      expect(slid, `pente ${slope}`).toBeLessThan(0.012);
    }
  });

  it('les skis sont sur le dos, spatules en haut ; le snowboard aussi', () => {
    for (const board of [false, true]) {
      const k = new SkierModel({ ...look, board }, 1);
      stroll(k, 1.4, 0, 120, () => {
        const { skis, hood } = inner(k);
        const neck = hood.getWorldPosition(new THREE.Vector3());
        for (const s of board ? skis.slice(0, 1) : skis) {
          const box = new THREE.Box3().setFromObject(s, true);
          // Derrière lui (il va vers −Z), au-dessus de sa tête, et sans traîner dans la neige.
          expect(s.getWorldPosition(new THREE.Vector3()).z).toBeGreaterThan(neck.z + 0.1);
          expect(box.max.y).toBeGreaterThan(neck.y + 0.3);
          expect(box.min.y).toBeGreaterThan(0.1);
          const tip = new THREE.Vector3(0, 0, -1).transformDirection(s.matrixWorld);
          expect(tip.y).toBeGreaterThan(0.85);
        }
      });
    }
  });

  it('il bouge sans à-coup, du pas à l’arrêt, et pour sonder ou se baisser', () => {
    const k = new SkierModel(look, 1);
    const seen: THREE.Vector3[] = [];
    const head = () => seen.push(k.eyes(new THREE.Vector3()).sub(k.root.position));
    let at = stroll(k, 1.4, 0, 150, head);
    for (const busy of [undefined, 'probe', 'stoop', undefined] as const) at = stroll(k, 0, 0, 60, head, { walk: { at, busy } }, at);
    const speeds = seen.slice(1).map((p, i) => p.distanceTo(seen[i]) * 60);
    expect(Math.max(...speeds.slice(5))).toBeLessThan(4);
  });

  it('à motoneige aussi, il a son sac à dos', () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ createRadialGradient: () => ({ addColorStop: () => {} }), fillRect: () => {} }) }) });
    const size = (pack: boolean) => {
      const { man } = new SledModel('#d62828', pack) as unknown as { man: THREE.Mesh };
      return new THREE.Box3().setFromObject(man, true).max.z;
    };
    expect(size(true)).toBeGreaterThan(size(false) + 0.02);
    vi.unstubAllGlobals();
  });
});
