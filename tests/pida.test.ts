import { describe, expect, it } from 'vitest';
import { findShots, finished, judgeRound, load, oneCrest, runout, SHELTER, sheltered, Slide, startRound, type Night, type Shot } from '../src/game/pida';
import { cellIndex, emptyWorld, Frame, heightAt, PISTE, type World } from '../src/game/world';

const dice = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** Une crête d'est en ouest à y = 300 : plateau derrière, 38° dessous sur 150 m, puis une pente douce et une piste. */
function ridge(piste = true): World {
  const w = emptyWorld(new Frame(0.56, 42.77), [-600, -600, 600, 600], 4);
  w.pistes = [{ name: 'Sous la crête', kind: 'rouge' }];
  const steep = Math.tan((38 * Math.PI) / 180);
  for (let r = 0; r < w.rows; r++)
    for (let c = 0; c < w.cols; c++) {
      const i = r * w.cols + c;
      const y = w.north - (r + 0.5) * w.cell;
      w.h[i] = y > 300 ? 2200 - (y - 300) * 0.05 : y > 150 ? 2200 - (300 - y) * steep : 2200 - 150 * steep - (150 - y) * 0.12;
      if (piste && y < 60 && y > 20) [w.surf[i], w.piste[i]] = [PISTE, 1];
    }
  return w;
}
const calm: Night = { snow: 30, wind: 12, from: 0 };

describe('jeu : les points de tir', () => {
  const w = ridge();
  const shots = findShots(w);
  it('sous la crête, dans la pente raide, au-dessus d’une piste', () => {
    expect(shots.length).toBeGreaterThan(3);
    for (const s of shots) {
      expect(s.deg).toBeGreaterThanOrEqual(30);
      expect(s.y).toBeLessThan(300);
      expect(s.y).toBeGreaterThan(150);
      // La crête est au-dessus, tout près, et l'on tire vers le bas (le sud).
      expect(s.crest[1]).toBeGreaterThan(285);
      expect(Math.hypot(s.crest[0] - s.x, s.crest[1] - s.y)).toBeLessThan(80);
      expect(Math.cos(s.dir)).toBeLessThan(-0.95);
      expect(s.piste).toBe('Sous la crête');
    }
    for (const a of shots) for (const b of shots) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(130);
  });
  it('à pied, on reste sur une crête : la plus haute qui a de quoi faire', () => {
    // Le point le plus haut est seul, loin : il est pour une autre équipe.
    const at = (x: number, y: number) => ({ x, y, crest: [x, y] as [number, number] });
    const line = [at(-500, 320), at(-340, 320), at(-150, 320)];
    const far = [at(400, 302), at(560, 302)];
    const walk = oneCrest(w, [...far, line[1], line[0], line[2]]);
    expect(walk).toHaveLength(3);
    for (const s of line) expect(walk).toContain(s);
    for (let i = 1; i < walk.length; i++) expect(Math.hypot(walk[i].x - walk[i - 1].x, walk[i].y - walk[i - 1].y)).toBeLessThan(240);
    // Aucune crête à trois points : celle qui en a le plus. Et jamais plus de points que demandé.
    expect(oneCrest(w, [line[0], ...far])).toHaveLength(2);
    expect(oneCrest(w, shots, 2)).toHaveLength(2);
    expect(oneCrest(w, [])).toEqual([]);
  });
  it('rien à tirer si aucune piste n’est menacée', () => expect(findShots(ridge(false))).toEqual([]));

  it('la coulée descend et s’arrête après la rupture de pente', () => {
    const path = runout(w, 0, 260);
    const end = path[path.length - 1];
    expect(end[1]).toBeLessThan(140);
    expect(end[1]).toBeGreaterThan(-80);
    for (let i = 1; i < path.length; i++) expect(heightAt(w, ...path[i])).toBeLessThanOrEqual(heightAt(w, ...path[i - 1]) + 1.5);
  });

  it('le vent charge les pentes sous le vent', () => {
    // Du nord, il passe la crête et dépose au sud ; du sud, il décape.
    const north = load(shots, calm);
    const south = load(shots, { ...calm, from: Math.PI });
    expect(north[0].cm).toBeGreaterThan(south[0].cm * 2);
    expect(north.filter((s) => s.loaded).length).toBeGreaterThan(south.filter((s) => s.loaded).length);
    // Toujours au moins une plaque, et un point qui tient.
    for (const list of [north, south]) expect([list.some((s) => s.loaded), list.some((s) => !s.loaded)]).toEqual([true, true]);
  });
});

describe('jeu : tirer', () => {
  const w = ridge();
  const s = load(findShots(w), calm).find((q) => Math.abs(q.x) < 200)!;
  it('à l’abri : assez loin sur la crête, jamais dessous', () => {
    expect(sheltered(w, s, ...s.crest)).toBe(Math.hypot(s.crest[0] - s.x, s.crest[1] - s.y) < SHELTER ? 'close' : '');
    expect(sheltered(w, s, s.x, s.y)).toBe('close');
    expect(sheltered(w, s, s.x, s.y - 60)).toBe('below');
    expect(sheltered(w, s, s.x + 60, 310)).toBe('');
  });

  it('la coulée accélère, puis tout s’arrête sur son chemin', () => {
    const slide = new Slide(w, s.path, 50, 80, dice(5));
    let top = 0;
    let t = 0;
    for (; t < 90 && !slide.still; t += 0.05) {
      slide.update(0.05);
      top = Math.max(top, slide.speed);
      for (const l of slide.lumps.slice(0, 6)) expect(Number.isFinite(slide.lump(l).x)).toBe(true);
    }
    expect(slide.still).toBe(true);
    expect(t).toBeLessThan(45);
    expect(top).toBeGreaterThan(12);
    for (const l of slide.lumps) {
      const at = slide.lump(l);
      expect(at.moving).toBe(0);
      expect(cellIndex(w, at.x, at.y)).toBeGreaterThanOrEqual(0);
    }
  });

  it('la note : tout tirer ne vaut pas mieux que bien juger', () => {
    const list = (...on: boolean[]): Shot[] => on.map((loaded) => ({ ...s, loaded }));
    const round = startRound(list(true, true, false), calm);
    expect([round.charges, finished(round)]).toEqual([3, false]);
    round.state = ['fired', 'fired', 'left'];
    expect([finished(round), judgeRound(round).stars]).toEqual([true, 3]);
    round.state = ['fired', 'fired', 'fired'];
    expect([judgeRound(round).wasted, judgeRound(round).stars]).toEqual([1, 2]);
    round.state = ['fired', 'left', 'left'];
    expect([judgeRound(round).missed, judgeRound(round).stars]).toEqual([1, 1]);
    // Le temps compte la marche : d'un point loin du suivant, on a plus de temps.
    const there: Shot = { ...s, crest: [s.crest[0] + 160, s.crest[1]] };
    expect(startRound([s, there], calm).par - startRound([s, s], calm).par).toBeCloseTo(100);
    round.state = ['fired', 'fired', 'left'];
    round.t = round.par + 1;
    expect(judgeRound(round).stars).toBe(2);
  });
});
