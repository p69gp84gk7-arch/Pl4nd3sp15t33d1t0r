import { describe, expect, it } from 'vitest';
import { sweep, touching, type Body, type Obstacles } from '../src/game/bump';
import { RoundIndex, type Round } from '../src/game/collide';
import { liftSolids, pylonRadius } from '../src/game/liftModels';
import { liftLines, type LiftLine } from '../src/game/lifts';
import { layFoot, mergeFeet, pushOut, Solids, type Foot } from '../src/game/solids';
import { emptyWorld, Frame, paintWorld, type GameSource, type World } from '../src/game/world';

const frame = new Frame(0.56, 42.77);
const ll = (x: number, y: number) => frame.toLngLat(x, y);

/** Une pente régulière, avec ces remontées. */
function world(lifts: GameSource['lifts']): World {
  const w = emptyWorld(frame, [-480, -480, 480, 480], 4);
  for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 2000 + (w.north - (r + 0.5) * w.cell) * 0.2;
  paintWorld(w, { area: [...ll(-500, -500), ...ll(500, 500)] as [number, number, number, number], pistes: [], lifts, forests: [] });
  return w;
}
const lift = (kind: string, name = 'Lac') => {
  const w = world([{ name, kind, line: [ll(0, -300), ll(0, 300)] }]);
  const lines = liftLines(w);
  return { w, lines, l: lines[0] as LiftLine };
};
const foot = (x0: number, x1: number, z0: number, z1: number, low = 0, top = 3): Foot => ({ x0, x1, z0, z1, low, top });

describe('jeu : les gares sont en dur', () => {
  it('un mur repousse du côté d’où l’on vient, même tourné', () => {
    // Un mur de 4 m de large et 1 m d'épaisseur, devant une gare tournée vers l'est.
    const b = layFoot(foot(-2, 2, -0.5, 0.5), 100, 50, 2000, Math.PI / 2);
    expect(pushOut(b, 98.8, 50, 0.3)).toBeUndefined();
    const west = pushOut(b, 99.3, 50, 0.5)!;
    expect(west[0]).toBeCloseTo(-0.3, 5);
    expect(west[1]).toBeCloseTo(0, 5);
    // Déjà entré : on ressort par la face la plus proche.
    const inside = pushOut(b, 100.3, 51, 0.5)!;
    expect(inside[0]).toBeCloseTo(0.7, 5);
    expect(b).toMatchObject({ low: 2000, top: 2003 });
  });

  it('les poteaux d’un garde-corps et les vitres d’un mur ne comptent qu’une fois', () => {
    const merged = mergeFeet([foot(-2, 2, 0, 0.2, 0, 1), foot(-1, -0.9, 0.05, 0.15, 0, 1.4), foot(5, 6, 0, 1)]);
    expect(merged).toHaveLength(2);
    expect(merged.find((f) => f.x0 === -2)!.top).toBe(1.4);
  });

  it('on passe par-dessus ce qui est bas, pas à travers ; et la caméra s’arrête devant', () => {
    const wall = layFoot(foot(-2, 2, -0.3, 0.3, 0, 3), 0, 0, 0, 0);
    const hall = layFoot(foot(-5, 5, -5, 5, 0, 6), 0, 0, 0, 0);
    const s = new Solids([wall], [hall]);
    expect(s.push(0, 0.4, 0.3, 1)).toBeDefined();
    expect(s.push(0, 0.4, 0.3, 4)).toBeUndefined();
    expect(s.push(0, 40, 0.3)).toBeUndefined();
    expect([s.inside(4, 4), s.inside(6, 0), s.inside(6, 0, 2)]).toEqual([true, false, true]);
    // De dehors : la vue s'arrête au bord du toit ; par-dessus, elle est libre.
    expect(s.sight(0, 10, 2, 0, 0, 3)).toBeLessThan(0.55);
    expect(s.sight(0, 10, 8, 0, 0, 12)).toBe(1);
    // De dedans, seuls les murs comptent.
    expect(s.sight(0, 2, 2, 0, 4.5, 3)).toBe(1);
  });

  it('chaque gare a ses murs et son emprise ; un tapis roulant n’en a pas', () => {
    for (const kind of ['chair_lift', 'gondola', 'drag_lift']) {
      const { w, lines, l } = lift(kind);
      const s = liftSolids(w, lines);
      expect(s.halls.length).toBeGreaterThan(0);
      expect(s.blocks.length).toBeGreaterThan(0);
      // Tout près d'un bout de la ligne, et assez haut pour arrêter.
      for (const b of s.blocks) {
        expect(Math.min(...[l.pts[0], l.pts[l.pts.length - 1]].map(([x, y]) => Math.hypot(b.x - x, b.y - y)))).toBeLessThan(25);
        expect(b.top - b.low).toBeGreaterThan(0.3);
      }
      // Aucun mur en travers de l'axe de la ligne au milieu de la piste.
      expect(s.push(0, 0, 2)).toBeUndefined();
    }
    const carpet = lift('magic_carpet');
    expect(liftSolids(carpet.w, carpet.lines).blocks).toEqual([]);
  });
});

describe('jeu : les pylônes sont en dur', () => {
  const pole = (r: number): Round => [0, 0, r, 12];

  it('on ne saute pas par-dessus un pylône, mais bien par-dessus un canon couché', () => {
    const posts = new RoundIndex([[0, 0, 0.5, 12], [20, 0, 0.5, 1.3, 3], [40, 0, 0.1]]);
    expect(posts.hit(0.6, 0, 0.3, 9)).toBeDefined();
    expect(posts.hit(20.6, 0, 0.3, 0)?.[4]).toBe(3);
    expect(posts.hit(20.6, 0, 0.3, 2)).toBeUndefined();
    expect(posts.hit(40.2, 0, 0.3, 2)).toBeDefined();
    expect(posts.hit(40.2, 0, 0.3, 3)).toBeUndefined();
  });

  it('le pylône d’un télésiège est plus gros que celui d’un téléski', () => {
    expect(pylonRadius(lift('chair_lift').l)).toBeGreaterThan(pylonRadius(lift('drag_lift', 'Baby').l));
  });

  it('même à 30 m/s, avec peu d’images, on ne passe pas à travers', () => {
    const posts = new RoundIndex([pole(0.3)]);
    const hits = (x: number, y: number) => !!posts.hit(x, y, 0.3);
    for (let start = 0; start < 2; start += 0.13) {
      const s = { x: 0.1, y: -10 - start };
      let stopped = false;
      for (let i = 0; i < 20 && !stopped; i++) {
        const from = { ...s };
        s.y += 30 / 20;
        stopped = sweep(from, s, hits) || hits(s.x, s.y);
      }
      expect(stopped).toBe(true);
      expect(s.y).toBeLessThan(0.1);
    }
    // Un changement de place n'est pas un déplacement : rien à ramener.
    const far = { x: 0, y: 50 };
    expect(sweep({ x: 0, y: -50 }, far, hits)).toBe(false);
    expect(far.y).toBe(50);
  });

  it('la lame et la fraise butent aussi, avec leur vraie largeur ; on sait quel canon on touche', () => {
    const w = world([]);
    const body: Body = { round: 1.95, rounds: [0], brush: 0.3, sides: [[4.4, 2.3, 0.4]] };
    const around = (posts: Round[]): Obstacles => ({ posts: () => new RoundIndex(posts), trunks: () => new RoundIndex([]), fences: () => [], solids: () => new Solids(), knock: () => {} });
    const s = { x: 0, y: 0, heading: 0 };
    const t = touching(w, around([[2.9, 4.4, 0.5, 12]]), body, s)!;
    expect(t.what).toBe('pylon');
    expect(t.dx).toBeLessThan(0);
    expect(touching(w, around([[3.4, 4.4, 0.5, 12]]), body, s)).toBeUndefined();
    expect(touching(w, around([[0, 2, 0.7, 4.6, 7]]), body, s)).toMatchObject({ what: 'gun', gun: 7 });
  });
});
