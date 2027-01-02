import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { aimAt, BLASTER, blasterName, blastersOf, CALM, fly, inReach, likelyBlasters, missBy, reachOf, sayMiss, sees, shotsOf, whyNoBlaster } from '../src/game/blaster';
import { BlasterDuty, type DutyHost } from '../src/game/blasterDuty';
import { NO_EDITS } from '../src/game/mapEdit';
import { judgeRound, load, startRound, type Night } from '../src/game/pida';
import { cellIndex, emptyWorld, FOREST, Frame, heightAt, paintWorld, PISTE, type GameSource, type World } from '../src/game/world';

/** Une crête d'est en ouest à y = 300 : plateau derrière, 38° dessous, puis une pente douce, une piste, et un versant en face (au sud) qui remonte. */
function valley(): World {
  const w = emptyWorld(new Frame(0.56, 42.77), [-800, -800, 800, 600], 5);
  w.pistes = [{ name: 'Sous la crête', kind: 'rouge' }];
  const steep = Math.tan((38 * Math.PI) / 180);
  const low = 2200 - 150 * steep;
  for (let r = 0; r < w.rows; r++)
    for (let c = 0; c < w.cols; c++) {
      const i = r * w.cols + c;
      const y = w.north - (r + 0.5) * w.cell;
      w.h[i] = y > 300 ? 2200 - (y - 300) * 0.05 : y > 150 ? 2200 - (300 - y) * steep : y > -100 ? low - (150 - y) * 0.12 : low - 30 + (-100 - y) * 0.15;
      if (y < 60 && y > 20) [w.surf[i], w.piste[i]] = [PISTE, 1];
    }
  return w;
}
const gun = { x: 0, y: -400 };

describe('jeu : le canon avalancheur', () => {
  const w = valley();
  // Loin du bord de la carte.
  const shots = shotsOf(w).filter((s) => Math.abs(s.x) < 700);

  it('la fiche de tir touche le point, par temps calme', () => {
    expect(shots.length).toBeGreaterThan(3);
    for (const s of shots) {
      const a = aimAt(w, gun, s)!;
      expect(a, `point à ${Math.round(s.x)}`).toBeDefined();
      expect(a.bar).toBeGreaterThanOrEqual(BLASTER.bar[0]);
      expect(a.bar).toBeLessThanOrEqual(BLASTER.bar[1]);
      const f = fly(w, gun, a);
      expect(f.lost).toBe(false);
      expect(missBy(gun, s, f).off).toBeLessThan(BLASTER.hit / 2);
      // On a le temps de voir partir la flèche, sans attendre.
      expect(f.t).toBeGreaterThan(2);
      expect(f.t).toBeLessThan(10);
      // Elle finit sur la neige.
      expect(f.z).toBeCloseTo(heightAt(w, f.x, f.y), 3);
    }
  });

  it('le vent la fait dériver du côté où il souffle ; en corrigeant, on touche', () => {
    const s = shots.reduce((a, b) => (Math.abs(a.x) < Math.abs(b.x) ? a : b));
    const a = aimAt(w, gun, s)!;
    // Vent d'ouest : il pousse vers l'est, à droite quand on tire vers le nord.
    const west = { speed: 15, from: -Math.PI / 2 };
    const m = missBy(gun, s, fly(w, gun, a, west));
    expect(m.right).toBeGreaterThan(8);
    const b = aimAt(w, gun, s, west)!;
    expect(b.dir).toBeLessThan(a.dir);
    expect(missBy(gun, s, fly(w, gun, b, west)).off).toBeLessThan(BLASTER.hit / 2);
  });

  it('plus de hausse ou de pression : plus loin ; et l’écart est dit en clair', () => {
    const flat = emptyWorld(new Frame(0.56, 42.77), [-2000, -2000, 2000, 2000], 20);
    const far = (up: number, bar: number) => fly(flat, { x: 0, y: -500 }, { dir: 0, up, bar }).y;
    expect(far(0.3, 12)).toBeGreaterThan(far(0.15, 12));
    expect(far(0.2, 16)).toBeGreaterThan(far(0.2, 8));
    expect(sayMiss(missBy({ x: 0, y: 0 }, { x: 0, y: 500 }, { x: -16, y: 458 }))).toBe('trop court de 40 m, et 15 m trop à gauche');
    expect(sayMiss(missBy({ x: 0, y: 0 }, { x: 0, y: 500 }, { x: 0, y: 530 }))).toBe('trop long de 30 m');
    expect(fly(flat, { x: 0, y: 1900 }, { dir: 0, up: 0.6, bar: 20 }).lost).toBe(true);
  });

  it('la montagne arrête la vue et le tir : derrière la crête, on n’atteint rien', () => {
    const behind = { x: 0, y: 520 };
    for (const s of shots) expect(sees(w, behind, s)).toBe(false);
    expect(inReach(w, behind, shots)).toEqual([]);
    const from = inReach(w, gun, shots);
    expect(from.length).toBeGreaterThan(2);
    expect(from.length).toBeLessThanOrEqual(BLASTER.most);
    // De gauche à droite, vus du canon.
    for (let i = 1; i < from.length; i++) expect(from[i].x).toBeGreaterThan(from[i - 1].x);
  });

  it('sans canon sur la carte, le jeu en propose un : hors piste, pas trop raide, et qui atteint des plaques', () => {
    const [b, ...more] = likelyBlasters(w);
    expect(more).toEqual([]);
    expect(whyNoBlaster(w, b.x, b.y)).toBe('');
    expect(reachOf(w, b).length).toBeGreaterThan(2);
    for (const s of shots) for (const [x, y] of s.path) expect(Math.hypot(x - b.x, y - b.y)).toBeGreaterThan(40);
    expect(blastersOf(w)).toEqual([b]);
    expect(likelyBlasters(emptyWorld(new Frame(0.56, 42.77), [-300, -300, 300, 300], 5))).toEqual([]);
  });

  it('dit pourquoi une place ne va pas', () => {
    expect(whyNoBlaster(w, 0, 40)).toMatch(/piste/);
    expect(whyNoBlaster(w, 0, 200)).toMatch(/raide/);
    expect(whyNoBlaster(w, 5000, 0)).toMatch(/carte/);
    const i = cellIndex(w, 100, -400);
    w.surf[i] = FOREST;
    expect(whyNoBlaster(w, 100, -400)).toMatch(/forêt/);
    w.surf[i] = 0;
  });

  it('ceux de la carte remplacent celui du jeu ; enlevé, il ne revient pas', () => {
    const frame = new Frame(0.56, 42.77);
    const ll = (x: number, y: number) => frame.toLngLat(x, y) as [number, number];
    const src: GameSource = { area: [...ll(-400, -400), ...ll(400, 400)] as [number, number, number, number], pistes: [], lifts: [], forests: [] };
    const make = (blasters: (typeof NO_EDITS)['blasters']) => {
      const o = emptyWorld(frame, [-400, -400, 400, 400], 8);
      paintWorld(o, src, { ...NO_EDITS, blasters });
      return o;
    };
    const o = make([{ id: 'jeu-2', at: ll(50, -60), name: '2', dir: 90 }]);
    const [b] = blastersOf(o);
    expect([b.x, b.y].map(Math.round)).toEqual([50, -60]);
    expect([b.key, blasterName(b), b.aim]).toEqual(['jeu-2', 'Avalancheur 2', Math.PI / 2]);
    expect(blasterName({ name: '' })).toBe('Avalancheur');
    expect(blastersOf(make([{ id: 'jeu-1', at: ll(50, -60), guess: true, gone: true }]))).toEqual([]);
    expect(make([]).guessBlasters).toBe(true);
  });

  it('au canon, une flèche de plus, et deux flèches à côté coûtent une étoile', () => {
    const calm: Night = { snow: 30, wind: 12, from: 0 };
    const list = load(inReach(w, gun, shots), calm);
    const r = startRound(list, calm, true);
    expect(r.charges).toBe(list.filter((s) => s.loaded).length + 2);
    r.state = list.map((s) => (s.loaded ? 'fired' : 'left'));
    expect(judgeRound(r)).toMatchObject({ stars: 3, lost: 0 });
    r.lost = 1;
    expect(judgeRound(r).stars).toBe(3);
    r.lost = 2;
    expect(judgeRound(r).stars).toBe(2);
    expect(judgeRound({ ...startRound(list, calm), state: r.state })).not.toHaveProperty('lost');
  });

  it('sans vent, rien ne dévie', () => {
    const f = fly(w, gun, { dir: 0, up: 0.3, bar: 10 }, CALM);
    expect(Math.abs(f.x)).toBeLessThan(0.01);
  });

  it('tous les points faits, on peut rester au canon : l’image garde le dernier', () => {
    vi.stubGlobal('document', { createElement: () => ({ setAttribute: () => {}, append: () => {}, remove: () => {} }) });
    const camera = new THREE.PerspectiveCamera(50, 1.6);
    const host = { camera, ground: (x: number, y: number) => heightAt(w, x, y), powder: () => ({ puff: () => {} }), toast: () => {}, landed: () => {} } as unknown as DutyHost;
    const list = load(shots, { snow: 40, wind: 40, from: Math.PI });
    for (const level of ['debutant', 'pro'] as const) {
      const duty = new BlasterDuty(host, w, { key: '', name: '', ...gun }, undefined, list, level, CALM);
      duty.manned = true;
      const last = list.length - 1;
      const step = (n: number) => {
        duty.update(1 / 30, n, n >= 0);
        return duty.camera(n, true, 1 / 30);
      };
      expect(step(last)).toBe(true);
      const seen = camera.position.clone();
      // Plus rien à viser : le mode pisteur demande le point « -1 ».
      expect(step(-1)).toBe(true);
      expect(camera.position.distanceTo(seen)).toBeLessThan(0.5);
      expect(duty.sheet(-1)).toBeUndefined();
      duty.dispose();
    }
    vi.unstubAllGlobals();
  });
});
