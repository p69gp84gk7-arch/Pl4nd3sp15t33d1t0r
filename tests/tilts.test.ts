import { describe, expect, it } from 'vitest';
import { bankAt, bankRelief } from '../src/game/bank';
import { alongLine, axisOf, branchesOf, lengthOf } from '../src/game/course';
import { NO_EDITS, parseMap, type MapEdits, type TiltEdit } from '../src/game/mapEdit';
import { crossAt, type Ring } from '../src/game/rings';
import { dab, editsOf, lay, marksOf, strokesOf, TiltGround, wipe, zoneRing, type Stroke } from '../src/game/tilts';
import { banksOf, emptyWorld, Frame, heightAt, nearestLine, pisteOutline, tiltLines, type GamePiste, type World } from '../src/game/world';

const frame = new Frame(0.56, 42.77);
/** Une piste en Y : un tronc nord-sud de 600 m, et une branche qui part vers l'est à mi-hauteur. */
const FORK: Ring = [[-15, 300], [15, 300], [15, 20], [220, 20], [220, -10], [15, -10], [15, -300], [-15, -300]];
const piste = (ring: Ring, name = 'baby'): GamePiste => {
  const c = ring.map(([x, y]) => frame.toLngLat(x, y));
  return { name, kind: 'bleue', lines: [], areas: [[[...c, c[0]]]] } as unknown as GamePiste;
};
/** Un versant qui descend vers le sud, et un peu vers l'est. */
function hill(): World {
  const w = emptyWorld(frame, [-400, -500, 400, 500], 4);
  for (let r = 0; r < w.rows; r++)
    for (let c = 0; c < w.cols; c++) w.h[r * w.cols + c] = 1800 + (w.north - (r + 0.5) * 4) * 0.25 - (w.west + (c + 0.5) * 4) * 0.05;
  return w;
}
const tilt = (over: Partial<TiltEdit>): TiltEdit => ({ name: 'baby', kind: 'bleue', at: frame.toLngLat(0, 200), dir: 270, tilt: 10, ...over });
const edits = (...tilts: TiltEdit[]): MapEdits => ({ ...NO_EDITS, tilts });

describe('jeu : le dévers de toute une piste', () => {
  it('trouve les branches que l’axe laisse de côté', () => {
    const axis = axisOf([FORK]);
    const limbs = branchesOf([FORK], axis);
    expect(limbs.length).toBe(1);
    expect(lengthOf(limbs[0])).toBeGreaterThan(120);
    // Une piste toute droite n'en a pas.
    const lane: Ring = [[-15, 300], [15, 300], [15, -300], [-15, -300]];
    expect(branchesOf([lane], axisOf([lane]))).toEqual([]);
  });

  it('penche la piste d’un bout à l’autre, et sa branche aussi', () => {
    const w = hill();
    const p = piste(FORK);
    const e = edits(tilt({}));
    const rings = pisteOutline(w, p, e);
    const lines = tiltLines(w, p, e);
    expect(lines.length).toBe(2);
    const banks = banksOf(w, [p], e);
    expect(banks.length).toBe(2);
    for (const b of banks) bankRelief(w, (x, y) => heightAt(w, x, y), b);
    for (const [n, { line, join }] of lines.entries()) {
      const total = lengthOf(line);
      for (let s = 15; s < total - 15; s += 15) {
        // Là où les deux se rejoignent, l'une passe dans l'autre.
        const away = join === undefined ? Infinity : join ? total - s : s;
        const q = alongLine(line, s);
        if (away < 45 || (!n && Math.abs(q.y - 5) < 50)) continue;
        // Vers l'ouest, c'est à droite en descendant vers le sud.
        expect(bankAt((x, y) => heightAt(w, x, y), rings, q.x, q.y, q.dir + Math.PI / 2)).toBeCloseTo(0.1, 1);
      }
    }
  });

  it('une piste et ses morceaux : le dernier réglage l’emporte', () => {
    const w = hill();
    const [whole, part] = [piste(FORK), piste([[-15, 300], [15, 300], [15, 50], [-15, 50]], 'le mur')];
    const mur = tilt({ name: 'le mur', tilt: -5 });
    expect(banksOf(w, [whole, part], edits(mur, tilt({}))).at(-1)!.rings).toEqual(pisteOutline(w, whole, NO_EDITS));
    expect(banksOf(w, [whole, part], edits(tilt({}), mur)).at(-1)!.rings).toEqual(pisteOutline(w, part, NO_EDITS));
  });

  it('au bout de la piste et dans un virage serré, pas de falaise', () => {
    const w = hill();
    // Une épingle : deux bouts droits de 24 m de large, à 40 m l'un de l'autre.
    const turn: Ring = [[-60, 250], [-36, 250], [-36, -60], [40, -60], [40, 250], [64, 250], [64, -84], [-60, -84]];
    const p = piste(turn);
    const e = edits(tilt({ at: frame.toLngLat(-48, 150), tilt: 15 }));
    const before = w.h.slice();
    for (const b of banksOf(w, [p], e)) bankRelief(w, (x, y) => heightAt(w, x, y), b);
    let worst = 0;
    for (let i = 0; i < w.h.length - w.cols - 1; i++) for (const j of [i + 1, i + w.cols]) if ((i + 1) % w.cols) worst = Math.max(worst, Math.abs(w.h[j] - before[j] - w.h[i] + before[i]));
    expect(worst).toBeLessThan(2.5);
  });

  it('une retouche d’avant, mesurée de l’autre côté, penche du même côté qu’avant', () => {
    const w = hill();
    const p = piste(FORK);
    const [a] = banksOf(w, [p], edits(tilt({ dir: 270, tilt: 8 })));
    const [b] = banksOf(w, [p], edits(tilt({ dir: 90, tilt: -8 })));
    expect(a.slope).toBeCloseTo(b.slope, 9);
    expect(Math.cos(a.dir - (270 * Math.PI) / 180)).toBeGreaterThan(0.99);
  });
});

describe('jeu : le dévers au pinceau', () => {
  const s = (from: number, to: number, tilt: number, line = 0): Stroke => ({ line, from, to, tilt });

  it('un trait prend la place des autres, sans jamais les superposer', () => {
    expect(lay([s(0, 200, 5)], s(80, 120, -3))).toEqual([s(0, 80, 5), s(120, 200, 5), s(80, 120, -3)]);
    // Le même dévers : un seul trait.
    expect(lay([s(0, 100, 5)], s(90, 180, 5))).toEqual([s(0, 180, 5)]);
    // Sur une autre ligne, rien ne bouge.
    expect(lay([s(0, 100, 5, 1)], s(0, 100, 2))).toEqual([s(0, 100, 5, 1), s(0, 100, 2)]);
  });

  it('la gomme coupe un trait ; il n’en reste pas de miettes', () => {
    expect(wipe([s(0, 200, 5)], 0, 50, 100)).toEqual([s(0, 50, 5), s(100, 200, 5)]);
    expect(wipe([s(0, 60, 5)], 0, 5, 55)).toEqual([]);
  });

  it('le pinceau s’arrête au bout de la piste', () => {
    const line: Ring = [[0, 0], [0, 100]];
    expect(dab(line, 5, 40)).toEqual([0, 25]);
    expect(dab(line, 95, 40)).toEqual([75, 100]);
  });

  it('les traits se gardent, se relisent, et penchent la neige où l’on a peint', () => {
    const w = hill();
    const p = piste(FORK);
    const lines = tiltLines(w, p, NO_EDITS);
    const list = [s(100, 220, 12), s(300, 420, -6), s(60, 140, 4, 1)];
    const made = editsOf(frame, p, lines, list);
    const read = parseMap(JSON.parse(JSON.stringify({ tilts: made }))).tilts;
    const { strokes, rest } = strokesOf(frame, lines, read);
    expect(rest).toEqual([]);
    strokes.forEach((o, k) => {
      expect([o.line, o.tilt]).toEqual([list[k].line, list[k].tilt]);
      expect(Math.abs(o.from - list[k].from) + Math.abs(o.to - list[k].to)).toBeLessThan(3);
    });
    const rings = pisteOutline(w, p, NO_EDITS);
    const ground = new TiltGround(w, w.h.slice(), [-120, -400, 320, 400]);
    const lean = (x: number, y: number) => ground.lean(rings, x, y, nearestLine(lines, x, y)!.right);
    const before = lean(0, 140);
    ground.lay(banksOf(w, [p], edits(...read)));
    const at = (n: number, d: number) => alongLine(lines[n].line, d);
    expect(lean(at(0, 160).x, at(0, 160).y)).toBeCloseTo(0.12, 1);
    expect(lean(at(0, 360).x, at(0, 360).y)).toBeCloseTo(-0.06, 1);
    // Entre les deux, le terrain d'avant.
    expect(lean(at(0, 560).x, at(0, 560).y)).toBeCloseTo(before, 1);
    // On enlève tout : le terrain revient exactement.
    ground.lay([]);
    expect(lean(0, 140)).toBe(before);
  });

  it('montre le dévers tout le long, et ce que couvre le pinceau', () => {
    const w = hill();
    const p = piste(FORK);
    const rings = pisteOutline(w, p, NO_EDITS);
    const lines = tiltLines(w, p, NO_EDITS);
    const ground = new TiltGround(w, w.h.slice(), [-120, -400, 320, 400]);
    const marks = marksOf(ground, rings, lines, 60);
    expect(marks.length).toBeGreaterThan(10);
    // La neige descend vers l'est : à gauche de celui qui descend vers le sud.
    for (const m of marks.slice(0, 3)) expect(m.lean).toBeCloseTo(-0.05, 2);
    const ring = zoneRing(rings, lines[0].line, 100, 140);
    expect(crossAt([ring], alongLine(lines[0].line, 120).x, alongLine(lines[0].line, 120).y)).toBeTruthy();
    expect(crossAt([ring], alongLine(lines[0].line, 180).x, alongLine(lines[0].line, 180).y)).toBeUndefined();
  });
});
