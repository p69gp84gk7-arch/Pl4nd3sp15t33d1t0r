import { describe, expect, it } from 'vitest';
import { advanceRide, arrival, boardable, cableAt, carriersAt, liftLines, liftSpec } from '../src/game/lifts';
import { challenges, Discovery, discoverable, formatDistance, formatTime, medalFor, newAchievements, parseProgress, pisteKey, statsOf } from '../src/game/progress';
import { downhill, SKI, SNOWBOARD, startSkier, step, type Ground, type Input, type Skier, type Surface } from '../src/game/physics';
import {
  cellSize,
  departures,
  emptyWorld,
  fillPolygon,
  FOREST,
  Frame,
  groundOf,
  heightAt,
  landingSpot,
  PISTE,
  pisteAt,
  playBbox,
  SNOW,
  paintWorld,
  type GameSource,
} from '../src/game/world';

/** Une pente régulière vers le sud : `slope` mètres de descente par mètre. */
function slopeGround(slope: number, surface: Surface = 'piste', size = 5000): Ground {
  return {
    height: (_x, y) => 2000 + y * slope,
    surface: () => surface,
    inside: (x, y) => Math.abs(x) < size && Math.abs(y) < size,
  };
}

const none: Input = { steer: 0, brake: false, push: false };
const south = Math.PI;

function run(s: Skier, ground: Ground, seconds: number, input: Input = none): Skier {
  for (let t = 0; t < seconds; t += 1 / 60) s = step(s, input, 1 / 60, ground);
  return s;
}

describe('jeu : glisse du skieur', () => {
  it('la pente fait descendre, et l’air limite la vitesse', () => {
    const g = slopeGround(0.35);
    const s = run(startSkier(0, 0, south, g), g, 40);
    expect(s.y).toBeLessThan(-300);
    // Vitesse limite raisonnable sur une piste rouge (entre 50 et 110 km/h).
    expect(s.speed * 3.6).toBeGreaterThan(50);
    expect(s.speed * 3.6).toBeLessThan(110);
    expect(s.z).toBeCloseTo(g.height(s.x, s.y), 3);
  });

  it('la poudreuse et la forêt freinent plus que la piste', () => {
    const speed = (surface: Surface) => run(startSkier(0, 0, south, slopeGround(0.3, surface)), slopeGround(0.3, surface), 30).speed;
    const piste = speed('piste');
    const snow = speed('snow');
    const forest = speed('forest');
    expect(snow).toBeLessThan(piste * 0.8);
    expect(forest).toBeLessThan(snow * 0.6);
    expect(forest).toBeGreaterThan(0);
  });

  it('freiner arrête le skieur, et on ne recule pas face à la montée', () => {
    const g = slopeGround(0.15);
    let s = run(startSkier(0, 0, south, g), g, 10);
    expect(s.speed).toBeGreaterThan(5);
    s = run(s, g, 15, { steer: 0, brake: true, push: false });
    expect(s.speed).toBeLessThan(0.5);
    const up = run(startSkier(0, 0, 0, g), g, 5);
    expect(up.speed).toBe(0);
    expect(up.y).toBeCloseTo(0, 5);
  });

  it('tourner change la direction ; pousser fait avancer sur le plat', () => {
    const flat = slopeGround(0);
    const s = run(startSkier(0, 0, 0, flat), flat, 1, { steer: 1, brake: false, push: false });
    expect(s.heading).toBeGreaterThan(2);
    const p = run(startSkier(0, 0, 0, flat), flat, 3, { steer: 0, brake: false, push: true });
    expect(p.y).toBeGreaterThan(4);
    expect(p.speed).toBeGreaterThan(2);
  });

  it('on s’arrête au bord de la zone jouable', () => {
    const g = slopeGround(0.4, 'piste', 200);
    const s = run(startSkier(0, 0, south, g), g, 30);
    expect(s.y).toBeGreaterThan(-200);
    expect(s.speed).toBe(0);
  });

  it('une rupture de pente nette fait décoller, puis on retombe sur la neige', () => {
    // Replat puis falaise douce : le sol plonge brusquement à y < 0.
    const g: Ground = {
      height: (_x, y) => (y > 0 ? 2000 + y * 0.1 : 2000 + y * 0.9),
      surface: () => 'piste',
      inside: () => true,
    };
    let s: Skier = { ...startSkier(0, 60, south, g), speed: 22 };
    let flew = false;
    for (let i = 0; i < 600; i++) {
      s = step(s, none, 1 / 60, g);
      if (s.air) flew = true;
    }
    expect(flew).toBe(true);
    expect(s.air).toBe(false);
    expect(s.z).toBeCloseTo(g.height(s.x, s.y), 3);
  });

  it('la direction de la pente est vers le bas', () => {
    expect(Math.cos(downhill(slopeGround(0.3), 0, 0))).toBeCloseTo(-1, 5);
  });

  it('les réglages des skis sont cohérents', () => {
    expect(SKI.mu.piste).toBeLessThan(SKI.mu.snow);
    expect(SKI.mu.snow).toBeLessThan(SKI.mu.forest);
  });
});

describe('jeu : le domaine', () => {
  const frame = new Frame(0.58, 42.76);
  const ll = (x: number, y: number) => frame.toLngLat(x, y);
  const square = (x0: number, y0: number, x1: number, y1: number) => [[ll(x0, y0), ll(x1, y0), ll(x1, y1), ll(x0, y1), ll(x0, y0)]];

  it('repère local : aller-retour en mètres', () => {
    const [lng, lat] = frame.toLngLat(1234.5, -987.25);
    const [x, y] = frame.toLocal(lng, lat);
    expect(x).toBeCloseTo(1234.5, 6);
    expect(y).toBeCloseTo(-987.25, 6);
    // Un dixième de degré de latitude ≈ 11,1 km.
    const [, y1] = frame.toLocal(0.58, 42.86);
    expect(y1 / 1000).toBeGreaterThan(11);
    expect(y1 / 1000).toBeLessThan(11.2);
  });

  it('remplit un polygone (avec trou) et une bande autour d’un tracé', () => {
    const w = emptyWorld(frame, [-100, -100, 100, 100], 4);
    let n = 0;
    fillPolygon(
      w,
      [
        [[-40, -40], [40, -40], [40, 40], [-40, 40]],
        [[-20, -20], [20, -20], [20, 20], [-20, 20]],
      ],
      () => n++,
    );
    // 80 × 80 m moins 40 × 40 m, en cases de 16 m².
    expect(n * 16).toBeGreaterThan(4500);
    expect(n * 16).toBeLessThan(5100);
  });

  it('pistes en zone, pistes en tracé, forêt et remontées', () => {
    const src: GameSource = {
      area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number],
      pistes: [
        { name: 'Les Marmottes', kind: 'bleue', areas: [square(-100, -200, 0, 200)], lines: [] },
        { name: 'Le Lac', kind: 'rouge', areas: [], lines: [[ll(200, 200), ll(200, -200)]] },
        { name: 'Luge', kind: 'fun:luge', areas: [square(-300, -50, -250, 50)], lines: [] },
      ],
      lifts: [{ name: 'Céciré', kind: 'chair_lift', line: [ll(100, -300), ll(100, 300)] }],
      forests: [square(300, -300, 450, 300)],
    };
    const b = playBbox(frame, src, 50);
    expect(b[0]).toBeCloseTo(-350, 0);
    expect(b[3]).toBeCloseTo(350, 0);
    const w = emptyWorld(frame, [-480, -480, 480, 480], cellSize([-480, -480, 480, 480]));
    // Une pente vers le sud.
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2;
    paintWorld(w, src);
    expect(pisteAt(w, -50, 0)?.name).toBe('Les Marmottes');
    expect(pisteAt(w, 210, 0)?.name).toBe('Le Lac');
    expect(pisteAt(w, 230, 0)).toBeUndefined();
    expect(pisteAt(w, -270, 0)?.kind).toBe('fun:luge');
    const g = groundOf(w);
    expect(g.surface(-50, 0)).toBe('piste');
    expect(g.surface(380, 0)).toBe('forest');
    expect(g.surface(-200, 300)).toBe('snow');
    expect(w.surf.includes(PISTE) && w.surf.includes(FOREST) && w.surf.includes(SNOW)).toBe(true);
    expect(heightAt(w, 0, 100)).toBeGreaterThan(heightAt(w, 0, -100));
    const d = departures(w, src);
    // Le haut de la remontée (au nord, plus haut), un peu au-delà de la gare.
    const lift = d.find((x) => x.type === 'lift')!;
    expect(lift.label).toBe('Céciré');
    expect(lift.y).toBeGreaterThan(300);
    // Le haut de chaque piste nommée, mais pas les espaces ludiques.
    expect(d.filter((x) => x.type === 'piste').map((x) => x.label).sort()).toEqual(['Le Lac', 'Les Marmottes']);
    expect(d[0].alt).toBeGreaterThanOrEqual(d[d.length - 1].alt);
  });

  it('taille des cases : 4 m, ou plus grand pour un très grand domaine', () => {
    expect(cellSize([0, 0, 3000, 2000])).toBe(4);
    expect(cellSize([0, 0, 8800, 2000])).toBeCloseTo(8, 5);
  });
});

describe('jeu : remontées', () => {
  const frame = new Frame(0.58, 42.76);
  const ll = (x: number, y: number) => frame.toLngLat(x, y);
  const world = (lifts: GameSource['lifts']) => {
    const src: GameSource = { area: [...ll(-600, -600), ...ll(600, 600)] as [number, number, number, number], pistes: [], lifts, forests: [] };
    const w = emptyWorld(frame, [-600, -600, 600, 600], 4);
    // Le nord est plus haut.
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2;
    paintWorld(w, src);
    return w;
  };

  it('le câble va du bas vers le haut, même tracé à l’envers', () => {
    const w = world([{ name: 'Céciré', kind: 'chair_lift', line: [ll(0, 400), ll(0, -400)] }]);
    const [l] = liftLines(w);
    expect(l.type).toBe('chair');
    expect(l.pts[0][1]).toBeLessThan(l.pts[l.pts.length - 1][1]);
    expect(l.length).toBeGreaterThan(800);
    // Câble à 11 m au-dessus de la neige.
    expect(l.pts[3][2] - heightAt(w, l.pts[3][0], l.pts[3][1])).toBeCloseTo(11, 1);
    const mid = cableAt(l, l.length / 2);
    expect(mid.y).toBeCloseTo(0, 0);
    expect(Math.cos(mid.heading)).toBeCloseTo(1, 5);
    // À droite en montant vers le nord : à l'est.
    expect(cableAt(l, 100, 2).x).toBeCloseTo(2, 5);
  });

  it('les sièges sont répartis sur la boucle et avancent avec le temps', () => {
    const w = world([{ name: 'Céciré', kind: 'chair_lift', line: [ll(0, -300), ll(0, 300)] }]);
    const [l] = liftLines(w);
    const a = carriersAt(l, 0);
    expect(a.length).toBeGreaterThan(60);
    expect(a.filter((c) => c.up).length).toBeGreaterThan(a.length * 0.4);
    expect(a.filter((c) => !c.up).length).toBeGreaterThan(a.length * 0.4);
    // Côté montant à l'est, côté descendant à l'ouest.
    expect(a.filter((c) => c.up).every((c) => c.x > 0)).toBe(true);
    expect(a.filter((c) => !c.up).every((c) => c.x < 0)).toBe(true);
    const b = carriersAt(l, 1);
    const up0 = a.find((c) => c.up && c.y < 0)!;
    const up1 = b[a.indexOf(up0)];
    expect(up1.y - up0.y).toBeCloseTo(l.speed, 0);
  });

  it('on prend la remontée près de son départ, et on arrive au-delà de la gare du haut', () => {
    const w = world([
      { name: 'Céciré', kind: 'chair_lift', line: [ll(0, -300), ll(0, 300)] },
      { name: 'Baby', kind: 'drag_lift', line: [ll(300, -200), ll(300, 0)] },
    ]);
    const lines = liftLines(w);
    expect(boardable(lines, 5, -290)).toBe(0);
    expect(boardable(lines, 290, -210)).toBe(1);
    expect(boardable(lines, 0, 0)).toBe(-1);
    expect(lines[1].type).toBe('tbar');
    const ride = { lift: 0, s: 0 };
    let t = 0;
    while (!advanceRide(ride, lines[0], 0.5)) t += 0.5;
    // Un trajet de plus de 2 minutes en vrai dure moins d'une demi-minute.
    expect(t).toBeLessThan(30);
    const a = arrival(lines[0]);
    expect(a.y).toBeGreaterThan(320);
    expect(Math.cos(a.heading)).toBeCloseTo(1, 5);
  });

  it('en haut, on est posé sur la piste la plus proche, pas sur la pente d’à côté', () => {
    const frame2 = new Frame(0.58, 42.76);
    const w = emptyWorld(frame2, [-600, -600, 600, 600], 4);
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2;
    const sq = (x0: number, y0: number, x1: number, y1: number) => [[frame2.toLngLat(x0, y0), frame2.toLngLat(x1, y0), frame2.toLngLat(x1, y1), frame2.toLngLat(x0, y1), frame2.toLngLat(x0, y0)]];
    paintWorld(w, {
      area: [...frame2.toLngLat(-600, -600), ...frame2.toLngLat(600, 600)] as [number, number, number, number],
      pistes: [{ name: 'Retour', kind: 'bleue', areas: [sq(30, 250, 60, 290)], lines: [] }],
      lifts: [],
      forests: [],
    });
    const [x, y] = landingSpot(w, [0, 300], [0, 200]);
    expect(pisteAt(w, x, y)?.name).toBe('Retour');
    // Sans piste autour : un peu au-delà de la gare.
    const [x2, y2] = landingSpot(w, [-400, 300], [-400, 200]);
    expect(x2).toBeCloseTo(-400, 5);
    expect(y2).toBeCloseTo(320, 5);
  });

  it('chaque type de remontée a sa façon de tourner', () => {
    expect(liftSpec('gondola').type).toBe('cabin');
    expect(liftSpec('t_bar').type).toBe('tbar');
    expect(liftSpec('magic_carpet').type).toBe('carpet');
    expect(liftSpec('chair_lift').height).toBeGreaterThan(liftSpec('drag_lift').height);
  });
});

describe('jeu : découverte, défis, exploits', () => {
  it('une piste est découverte après une centaine de mètres', () => {
    const d = new Discovery(new Set(['bleue|lac']));
    expect(d.add('bleue|lac', 500)).toBeUndefined();
    expect(d.add('', 500)).toBeUndefined();
    expect(d.add('rouge|record', 50)).toBeUndefined();
    expect(d.add('rouge|record', 40)).toBe('rouge|record');
    expect(d.add('rouge|record', 40)).toBeUndefined();
    expect(pisteKey({ name: 'Les Marmottes', kind: 'bleue' })).toBe(pisteKey({ name: 'les marmottes', kind: 'bleue' }));
    expect(pisteKey({ name: '', kind: 'bleue' })).toBe('');
  });

  it('les pistes à découvrir : nommées, une fois, sans les espaces ludiques', () => {
    const list = discoverable([
      { name: 'Lac', kind: 'bleue' },
      { name: 'lac', kind: 'bleue' },
      { name: '', kind: 'rouge' },
      { name: 'Luge', kind: 'fun:luge' },
      { name: 'Record', kind: 'rouge' },
    ]);
    expect(list.map((x) => x.name)).toEqual(['Lac', 'Record']);
  });

  it('défis : du haut en bas des pistes assez longues, médailles selon le temps', () => {
    const frame = new Frame(0.58, 42.76);
    const ll = (x: number, y: number) => frame.toLngLat(x, y);
    const w = emptyWorld(frame, [-600, -600, 600, 600], 4);
    for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 - r * 2;
    const src: GameSource = {
      area: [...ll(-600, -600), ...ll(600, 600)] as [number, number, number, number],
      pistes: [
        { name: 'Longue', kind: 'rouge', areas: [], lines: [[ll(0, 400), ll(0, -400)]] },
        { name: 'Courte', kind: 'verte', areas: [], lines: [[ll(200, 10), ll(200, -10)]] },
      ],
      lifts: [],
      forests: [],
    };
    paintWorld(w, src);
    const list = challenges(w, src);
    expect(list.map((c) => c.name)).toEqual(['Longue']);
    const c = list[0];
    expect(c.start[1]).toBeGreaterThan(c.finish[1]);
    expect(c.drop).toBeGreaterThan(300);
    expect(c.medals[0]).toBeLessThan(c.medals[1]);
    expect(c.medals[1]).toBeLessThan(c.medals[2]);
    expect(medalFor(c.medals[0] - 1, c)).toBe('or');
    expect(medalFor(c.medals[2], c)).toBe('bronze');
    expect(medalFor(c.medals[2] + 1, c)).toBe('');
  });

  it('exploits et enregistrement', () => {
    const p = parseProgress(JSON.stringify({ found: ['verte|a', 'bleue|b', 'rouge|c', 'noire|d', 42], best: { x: 12, y: -1 }, distance: 12000, maxSpeed: 25, maxAir: 1.2 }));
    expect(p.found).toEqual(['verte|a', 'bleue|b', 'rouge|c', 'noire|d']);
    expect(p.best).toEqual({ x: 12 });
    const all = ['verte|a', 'bleue|b', 'rouge|c', 'noire|d'].map((key) => ({ key, kind: key.split('|')[0] }));
    const fresh = newAchievements(p, statsOf(p, all, []));
    expect(fresh).toEqual(expect.arrayContaining(['first', 'colors', 'half', 'all', 'speed', 'air', 'ten-km']));
    expect(fresh).not.toContain('ten');
    expect(newAchievements(p, statsOf(p, all, []))).toEqual([]);
    expect(parseProgress('pas du json').found).toEqual([]);
  });

  it('le snowboard va moins vite sur piste mais mieux dans la poudreuse', () => {
    const g = (surface: Surface) => slopeGround(0.3, surface);
    const v = (surface: Surface, gear = SKI) => {
      let s = startSkier(0, 0, south, g(surface));
      for (let t = 0; t < 30; t += 1 / 60) s = step(s, none, 1 / 60, g(surface), gear);
      return s.speed;
    };
    expect(v('piste', SNOWBOARD)).toBeLessThan(v('piste'));
    expect(v('snow', SNOWBOARD)).toBeGreaterThan(v('snow'));
  });

  it('temps et distances lisibles', () => {
    expect(formatTime(42.66)).toBe('42,7 s');
    expect(formatTime(65.3)).toBe('1:05,3');
    expect(formatDistance(850.2)).toBe('850 m');
    expect(formatDistance(2400)).toBe('2,4 km');
  });
});
