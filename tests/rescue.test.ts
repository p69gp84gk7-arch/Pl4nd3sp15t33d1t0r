import { describe, expect, it } from 'vitest';
import { bestWay, CARE_IDS, casualty, firstAid, INJURIES, jolt, judge, landingPad, LOOK_IDS, missing, nextInjury, parTime, startRescue, useless, WAY_IDS, WAYS, type Motion, type Rescue } from '../src/game/rescue';
import { cellIndex, emptyWorld, FOREST, Frame, heightAt, PISTE, type World } from '../src/game/world';

const dice = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const house = (x: number, y: number) => ({ ring: [[x, y], [x + 8, y], [x + 8, y + 8], [x, y + 8]] as [number, number][], height: 6, name: '', kind: 'yes' });

/** Une pente douce vers le sud, une piste large au milieu, la station en bas, et une remontée. */
function hill(): World {
  const w = emptyWorld(new Frame(0.56, 42.77), [-800, -800, 800, 800], 4);
  w.pistes = [{ name: 'Essai', kind: 'bleue' }, { name: 'Luge', kind: 'fun:luge' }];
  for (let r = 0; r < w.rows; r++)
    for (let c = 0; c < w.cols; c++) {
      const i = r * w.cols + c;
      const [x, y] = [w.west + (c + 0.5) * w.cell, w.north - (r + 0.5) * w.cell];
      w.h[i] = 1800 + Math.max(0, y + 600) * 0.2;
      if (Math.abs(x) < 40) [w.surf[i], w.piste[i]] = [PISTE, y > 500 ? 2 : 1];
      else if (x < -200) w.surf[i] = FOREST;
    }
  w.lifts = [{ name: 'Crête', kind: 'chair_lift', pts: [[80, -600], [80, 600]] }];
  w.buildings = [house(30, -680), house(60, -690), house(90, -700)] as World['buildings'];
  return w;
}
const rescue = (id: string): Rescue => startRescue(INJURIES.find((i) => i.id === id)!, { x: 0, y: 0, piste: 'Essai' }, 60);
const calm: Motion = { speed: 6, push: 0, side: 1, air: false, fallen: false };

describe('jeu : les blessures', () => {
  it('chacune a de quoi être comprise, soignée et évacuée', () => {
    expect(new Set(INJURIES.map((i) => i.id)).size).toBe(INJURIES.length);
    for (const i of INJURIES) {
      expect(Object.keys(i.signs).length, i.id).toBeGreaterThan(0);
      expect(i.needs.length, i.id).toBeGreaterThan(0);
      expect(i.needs.filter((c) => i.fine.includes(c)), i.id).toEqual([]);
      expect(i.ways[bestWay(i)], i.id).toBe(1);
      // Sans hélicoptère (trop de vent), il reste toujours une évacuation correcte ; et un mauvais choix s'explique.
      expect(i.ways[bestWay(i, ['skis', 'barquette', 'traineau'])], i.id).toBeGreaterThanOrEqual(0.5);
      for (const k of WAY_IDS) if (i.ways[k] < 0.95) expect(i.why[k] || i.ways[k] > 0, `${i.id}, ${k}`).toBeTruthy();
      for (const k of WAY_IDS) if (!i.ways[k]) expect(i.why[k], `${i.id}, ${k}`).toBeTruthy();
    }
  });

  it('on ne retombe pas tout de suite sur la même', () => {
    const rnd = dice(7);
    const seen: string[] = [];
    for (let k = 0; k < 60; k++) {
      const { id } = nextInjury(seen, rnd, 'debutant');
      expect(seen.slice(-5)).not.toContain(id);
      seen.push(id);
    }
    expect(new Set(seen).size).toBe(INJURIES.length);
  });
});

describe('jeu : la note d’un secours', () => {
  it('tout bien fait vaut trois étoiles', () => {
    const r = rescue('tibia');
    Object.assign(r, { reached: 50, signed: true, seen: [...LOOK_IDS], cares: ['attelle', 'couverture'], way: 'barquette' });
    const note = judge(r);
    expect([note.total, note.stars]).toEqual([100, 3]);
    expect(note.lines.every((l) => !l.note)).toBe(true);
  });

  it('ce qui manque et ce qui ne sert à rien coûtent, et se disent', () => {
    const r = rescue('dos');
    Object.assign(r, { reached: 50, signed: false, seen: ['mal'], cares: ['collier', 'echarpe'], way: 'traineau' });
    expect([missing(r), useless(r)]).toEqual([['matelas'], ['echarpe']]);
    const note = judge(r);
    const line = (label: string) => note.lines.find((l) => l.label === label)!;
    expect(line('Balisage').got).toBe(0);
    expect(line('Matériel').note).toContain('matelas coquille');
    expect(line('Évacuation').note).toContain('barquette');
    expect(note.stars).toBeLessThan(3);
    // Tout poser sur la victime n'est pas un bon calcul.
    const all = rescue('enfant');
    Object.assign(all, { reached: 50, signed: true, seen: [...LOOK_IDS], cares: [...CARE_IDS], way: 'skis' });
    expect(judge(all).lines.find((l) => l.label === 'Matériel')!.got).toBe(0);
  });

  it('sans hélicoptère possible, le meilleur des autres moyens vaut tous les points', () => {
    const way = (can?: ('barquette' | 'traineau' | 'skis')[]) => judge(Object.assign(rescue('femur'), { way: 'traineau' as const, can })).lines.find((l) => l.label === 'Évacuation')!.got;
    expect(way()).toBeLessThan(15);
    expect(way(['skis', 'barquette', 'traineau'])).toBe(rescue('femur').injury.ways.traineau >= rescue('femur').injury.ways.barquette ? 15 : way());
  });

  it('arriver tard coûte plus cher pour un blessé grave', () => {
    const late = (id: string) => judge(Object.assign(rescue(id), { reached: 90 })).lines[0].got;
    expect(late('femur')).toBeLessThan(late('genou'));
  });
});

describe('jeu : la descente de la victime', () => {
  const ride = (m: Partial<Motion>, s = 1, id = 'dos') => {
    const r = Object.assign(rescue(id), { way: 'barquette' as const });
    let why = '';
    for (let t = 0; t < s; t += 0.05) why = jolt(r, { ...calm, ...m }, 0.05) || why;
    return { comfort: r.comfort, why };
  };
  it('en douceur, elle ne sent rien', () => {
    expect(ride({}, 60)).toEqual({ comfort: 1, why: '' });
    expect(ride({ push: -3, side: 4 }, 10).comfort).toBe(1);
  });
  it('vitesse, freinage, virage serré, saut et chute la secouent', () => {
    const fast = WAYS.barquette.limit / 3.6 + 4;
    for (const [m, text] of [[{ speed: fast }, 'vite'], [{ push: -8 }, 'Freinez'], [{ side: 9 }, 'Virages'], [{ air: true }, 'bosses'], [{ fallen: true }, 'secouée']] as const) {
      const { comfort, why } = ride(m);
      expect(comfort).toBeLessThan(0.99);
      expect(comfort).toBeGreaterThan(0.4);
      expect(why).toContain(text);
    }
    // Un blessé grave souffre davantage.
    expect(ride({ air: true }, 1, 'femur').comfort).toBeLessThan(ride({ air: true }, 1, 'genou').comfort);
  });
});

describe('jeu : les postes de secours', () => {
  it('ceux du plan d’abord, à leur place et sous leur nom', () => {
    const w = hill();
    w.signs = [{ label: 'Secours', x: 20, y: 500, kind: 'first_aid' }, { label: 'Téchous', x: 20, y: -500, kind: 'first_aid' }, { label: 'Ralentir', x: 0, y: 0, kind: 'slow' }].map((s) => ({ ...s, color: '#0b8a53' }));
    const posts = firstAid(w);
    expect(posts.map((p) => [p.x, p.y, p.name]).slice(0, 2)).toEqual([[20, 500, 'Poste de secours'], [20, -500, 'Téchous']]);
    // On remet toujours les victimes près des bâtiments.
    expect(posts.filter((p) => p.care).every((p) => Math.hypot(p.x - 60, p.y + 690) < 220)).toBe(true);
    expect(posts.some((p) => p.care)).toBe(true);
  });
  it('sans poste sur le plan : en haut de la remontée, et un cabinet en bas', () => {
    const posts = firstAid(hill());
    expect(posts.map((p) => p.care)).toEqual([false, true]);
    expect(posts[0].y).toBeGreaterThan(560);
    expect(posts[0].name).toContain('Crête');
  });
});

describe('jeu : l’appel', () => {
  it('la victime est sur une vraie piste, à bonne distance', () => {
    const w = hill();
    const rnd = dice(3);
    for (let k = 0; k < 30; k++) {
      const at = casualty(w, { x: 20, y: 450 }, rnd, (x) => x > -30)!;
      expect(w.surf[cellIndex(w, at.x, at.y)]).toBe(PISTE);
      expect([at.piste, at.x > -30]).toEqual(['Essai', true]);
      expect(Math.hypot(at.x - 20, at.y - 450)).toBeGreaterThan(160);
      // Plutôt plus bas que soi.
      expect(heightAt(w, at.x, at.y)).toBeLessThan(heightAt(w, 20, 450) + 20);
    }
    expect(casualty(w, { x: 0, y: 0 }, rnd, () => false)).toBeUndefined();
  });
  it('il faut plus de temps pour monter', () => {
    const w = hill();
    expect(parTime(w, { x: 0, y: -400 }, { x: 0, y: 400 })).toBeGreaterThan(parTime(w, { x: 0, y: 400 }, { x: 0, y: -400 }));
  });
  it('l’hélicoptère se pose loin des câbles, des arbres et des murs', () => {
    const w = hill();
    const [x, y] = landingPad(w, 70, 0)!;
    expect(Math.abs(x - 80)).toBeGreaterThanOrEqual(24);
    expect(w.surf[cellIndex(w, x, y)]).not.toBe(FOREST);
    // Au milieu de la forêt, pas de place.
    expect(landingPad(w, -500, 0)).toBeUndefined();
  });
});
