/**
 * La neige que pousse la lame, dessinée devant elle : elle suit ce qu'il y a dans chaque bande de la
 * lame, monte du côté où elle est tournée, repose sur le sol devant la machine et roule en avançant.
 */
import * as THREE from 'three';
import { carried, reachAhead } from './bladeLoad';
import { bladePatch, packed, PANEL, type Groomer } from './groomer';
import { CELL } from './snowpack';
import type { World } from './world';

/** Points en travers et en long. */
const [NU, NV] = [33, 16];

export class BladeSnow {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private uv: Float32Array;
  private over: Float32Array;

  constructor(
    private w: World,
    mat: THREE.Material,
    private ground: (x: number, y: number) => number,
  ) {
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['lay', 4], ['over', 1]] as const) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(NU * NV * size), size).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let j = 0; j < NV - 1; j++)
      for (let i = 0; i < NU - 1; i++) {
        const a = j * NU + i;
        idx.push(a, a + 1, a + NU, a + 1, a + NU + 1, a + NU);
      }
    g.setIndex(idx);
    const arr = (n: string) => (g.getAttribute(n) as THREE.BufferAttribute).array as Float32Array;
    [this.pos, this.uv, this.over] = [arr('position'), arr('uv'), arr('over')];
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  update(s: Groomer): void {
    const on = s.load > 0.12;
    if (this.mesh.visible !== on) this.mesh.visible = on;
    if (!on) return;
    const p = bladePatch(s);
    const scale = packed(s);
    const long = Math.max(0.6, reachAhead(s.snow, p.half, scale)) + CELL / 2;
    const [sn, c] = [Math.sin(p.dir), Math.cos(p.dir)];
    const { west, north, cell, cols, rows } = this.w;
    const folds = [s.now.left, s.now.right].map((e) => Math.tan(Math.min(0.9, e * PANEL.fold)));
    // La neige roule sur elle-même plus vite que la machine n'avance.
    const roll = s.odo * 1.3;
    for (let j = 0; j < NV; j++)
      for (let i = 0; i < NU; i++) {
        const k = j * NU + i;
        const u = (i / (NU - 1)) * 2 - 1;
        const b = u * p.half;
        // Les oreilles repliées poussent la neige un peu plus en avant.
        const start = (j ? 0.08 : -0.04) + Math.max(0, Math.abs(b) - PANEL.mid) * folds[u < 0 ? 0 : 1] * 0.8;
        // Plus de points contre la lame, là où la pente est forte.
        const a = (Math.max(0, j - 1) / (NV - 2)) ** 1.25 * long;
        // Le premier rang est au pied de la lame : il ferme le tas par derrière.
        let h = j ? carried(s.snow, p.half, a, u * 0.999, scale) : 0;
        // Les mottes roulent devant, moins contre la lame.
        h *= 1 + Math.min(1, 0.35 + a) * ( 0.08 * Math.sin(b * 3.7 + a * 4 - roll * 4) + 0.07 * Math.sin(b * 8.3 - a * 6.5 + roll * 6.5) + 0.05 * Math.sin(b * 15 + a * 11 - roll * 11));
        const [x, y] = [p.x + (a + start) * sn + b * c, p.y + (a + start) * c - b * sn];
        this.pos[k * 3] = x;
        this.pos[k * 3 + 1] = this.ground(x, y) + (h > 0.015 ? h + 0.03 : -0.06);
        this.pos[k * 3 + 2] = -y;
        this.uv[k * 2] = (x - west) / cell / cols;
        this.uv[k * 2 + 1] = (north - y) / cell / rows;
        this.over[k] = h;
      }
    const g = this.mesh.geometry;
    for (const n of ['position', 'uv', 'over']) g.getAttribute(n).needsUpdate = true;
    g.computeVertexNormals();
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
  }
}
