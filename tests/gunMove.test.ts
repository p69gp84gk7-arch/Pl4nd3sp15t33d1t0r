import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GunMove, OverView, pointed, rayGround } from '../src/game/gunMove';
import { pitOf } from '../src/game/guns';
import { cellIndex, emptyWorld, Frame, heightAt, PISTE, type Cannon, type World } from '../src/game/world';

/** Une pente régulière vers le nord, une piste au milieu. */
function slope(): World {
  const w = emptyWorld(new Frame(0.56, 42.77), [-300, -300, 300, 300], 5);
  for (let r = 0; r < w.rows; r++)
    for (let c = 0; c < w.cols; c++) {
      const [x, y] = [w.west + (c + 0.5) * w.cell, w.north - (r + 0.5) * w.cell];
      w.h[r * w.cols + c] = 1800 - y * 0.3;
      if (Math.abs(x) < 20) [w.surf[r * w.cols + c], w.piste[r * w.cols + c]] = [PISTE, 1];
    }
  return w;
}
const gun = (x: number, y: number, more: Partial<Cannon> = {}): Cannon => ({ x, y, kind: 'snow_lance', height: 9, name: '1', ...more }) as Cannon;

describe('jeu : déplacer un canon à la souris', () => {
  const w = slope();
  const height = (x: number, y: number) => heightAt(w, x, y);

  it('le rayon du pointeur s’arrête sur la neige, pas dessous ni derrière', () => {
    const from = { x: 0, y: -60, z: height(0, -60) + 40 };
    const len = Math.hypot(60, 50);
    const hit = rayGround(height, from, { x: 0, y: 60 / len, z: -50 / len })!;
    expect(hit.z).toBeCloseTo(height(hit.x, hit.y), 3);
    // Le point est bien sur le rayon.
    expect((hit.z - from.z) / (hit.y - from.y)).toBeCloseTo(-50 / 60, 2);
    expect(rayGround(height, from, { x: 0, y: 0, z: 1 })).toBeUndefined();
  });

  it('le canon va sous la souris, et y reste quand la vue défile', () => {
    const c = gun(25, 0);
    const m = new GunMove(0, c, 0, height, [-300, -300, 300, 300]);
    const cam = new THREE.PerspectiveCamera(50, 1.6, 0.1, 5000);
    m.view.camera(cam, true, 0);
    m.hover([0.3, 0.2]);
    expect(m.update(cam, { go: 0, right: 0, zoom: 0 }, 0.016)).toBe(true);
    const at = pointed(cam, 0.3, 0.2, height)!;
    expect([c.x, c.y]).toEqual([at.x, at.y]);
    // Ce point se dessine bien sous le pointeur.
    const p = new THREE.Vector3(c.x, height(c.x, c.y), -c.y).project(cam);
    expect([p.x, p.y].map((v) => +v.toFixed(2))).toEqual([0.3, 0.2]);
    // Au bord de l'image, la vue avance.
    const was = m.view.x;
    m.hover([0.97, 0]);
    for (let k = 0; k < 30; k++) {
      m.update(cam, { go: 0, right: 0, zoom: 0 }, 0.016);
      m.view.camera(cam, false, 0.016);
    }
    expect(m.view.x).toBeGreaterThan(was + 3);
    // La souris part sur un bouton : le canon ne bouge plus.
    m.hover();
    const kept = [c.x, c.y];
    expect(m.update(cam, { go: 0, right: 0, zoom: 0 }, 0.016)).toBe(false);
    expect([c.x, c.y]).toEqual(kept);
    c.moved = true;
    m.undo();
    expect([c.x, c.y, c.moved, c.dir]).toEqual([25, 0, undefined, undefined]);
  });

  it('au doigt, il va dans le sens du geste, et la vue le suit sans sortir de la carte', () => {
    const c = gun(0, 0);
    const m = new GunMove(0, c, Math.PI / 2, height, [-300, -300, 300, 300]);
    const cam = new THREE.PerspectiveCamera(50, 0.5, 0.1, 5000);
    vi_window(800);
    m.pull(0, -100, cam);
    // On regarde vers l'est : pousser le doigt vers le haut l'envoie à l'est.
    expect(c.x).toBeGreaterThan(4);
    expect(Math.abs(c.y)).toBeLessThan(0.01);
    m.update(cam, { go: 0, right: 0, zoom: 0 }, 0.016);
    expect([m.view.x, m.view.y]).toEqual([c.x, c.y]);
    for (let k = 0; k < 200; k++) m.pull(0, -400, cam);
    expect(c.x).toBe(298);
  });

  it('la vue s’éloigne et se rapproche dans ses limites', () => {
    const v = new OverView(0, 0, 0, 40, height, [20, 100]);
    v.zoom(-9);
    expect(v.dist).toBe(100);
    v.zoom(9);
    expect(v.dist).toBe(20);
    v.slide(10, 5);
    expect([v.x, v.y]).toEqual([5, 10]);
  });

  it('le regard est à côté du canon, de niveau avec lui, et pas du côté de la piste', () => {
    for (const x of [-23, 23]) {
      const c = gun(x, 40);
      const p = pitOf(w, c);
      expect(heightAt(w, p.x, p.y)).toBeCloseTo(heightAt(w, x, 40), 1);
      expect(Math.abs(p.x)).toBeGreaterThan(Math.abs(x) + 1);
      expect(Math.hypot(p.x - c.x, p.y - c.y)).toBeCloseTo(p.off, 6);
      expect(w.surf[cellIndex(w, p.x, p.y)]).not.toBe(PISTE);
      // Il suit le canon, et ne tourne pas avec lui.
      const q = pitOf(w, { ...c, y: -60, dir: 2 });
      expect([q.x - p.x, q.y - p.y].map((v) => +v.toFixed(3))).toEqual([0, -100]);
    }
    // Un ventilateur sur son châssis a besoin de plus de place.
    expect(pitOf(w, gun(23, 0, { kind: 'fan', moved: true } as Partial<Cannon>)).off).toBeGreaterThan(2.4);
  });
});

function vi_window(innerHeight: number): void {
  (globalThis as { window?: unknown }).window ??= { innerHeight };
}
