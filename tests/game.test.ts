import { describe, expect, it } from 'vitest';
import { downhill, SKI, startSkier, step, type Ground, type Input, type Skier, type Surface } from '../src/game/physics';
import {
  cellSize,
  departures,
  emptyWorld,
  fillPolygon,
  FOREST,
  Frame,
  groundOf,
  heightAt,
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
