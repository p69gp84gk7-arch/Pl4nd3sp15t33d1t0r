/**
 * La nuit du mode damage : le ciel, la lune, la brume, les reflets et les lampadaires des gares ; et
 * l'éclairage de la dameuse, qui éclaire pour de vrai la neige devant et derrière elle.
 */
import * as THREE from 'three';
import type { LiftLine } from './lifts';
import { glow } from './parts';
import { HAZE } from './sky';
import { heightAt, type World } from './world';

/** Les lumières du jour et de la nuit : ciel (`top`, `mid`, `haze`), lumière douce, soleil ou lune, brume. */
export const LIGHT = {
  day: { top: '#2f74c4', mid: '#86b8e8', haze: HAZE, above: '#e2eeff', below: '#a3b3cf', soft: 1.6, sun: '#fff2e0', bright: 2.6, fog: 0.000105, spray: 1 },
  night: { top: '#03060f', mid: '#0a142c', haze: '#1a2743', above: '#93a9e0', below: '#2c3a63', soft: 0.26, sun: '#9fb8ff', bright: 0.42, fog: 0.0002, spray: 0.5 },
} as const;
export type LightId = keyof typeof LIGHT;

/** Des lampadaires aux gares et aux bâtiments : la nuit, on sait où l'on est. */
export function streetLamps(w: World, lines: LiftLine[]): THREE.Points {
  const at: [number, number, number][] = [];
  for (const l of lines) {
    const ends = l.cut ? [l.pts[l.pts.length - 1]] : [l.pts[0], l.pts[l.pts.length - 1]];
    for (const [x, y] of ends) at.push([x, y, 6]);
  }
  for (const b of w.buildings) {
    const [x, y] = b.ring[0];
    at.push([x, y, Math.min(5, b.height * 0.7) + 0.5]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at.flatMap(([x, y, up]) => [x, heightAt(w, x, y) + up, -y]), 3));
  const lamps = new THREE.Points(g, new THREE.PointsMaterial({ size: 4.5, map: glow(), color: '#ffd39a', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
  lamps.name = 'lamps';
  lamps.frustumCulled = false;
  return lamps;
}

/** Combien de lumières la machine allume : 1 sur un petit appareil, 2 d'ordinaire, 3 au plus fin. */
export type Beams = 1 | 2 | 3;

/** Le voile de lumière dans l'air froid, devant un projecteur. */
function veil(length: number, wide: number, strength: number): THREE.Mesh {
  const g = new THREE.CylinderGeometry(0.35, wide, length, 28, 1, true).translate(0, -length / 2, 0);
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { strength: { value: strength } },
    vertexShader: `
      varying float vT;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vT = 1.0 - uv.y;
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-p.xyz);
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `
      varying float vT;
      varying vec3 vN;
      varying vec3 vV;
      uniform float strength;
      void main() {
        float a = pow(abs(dot(normalize(vN), normalize(vV))), 2.0) * (1.0 - vT) * (1.0 - vT) * strength;
        gl_FragColor = vec4(vec3(1.0, 0.96, 0.86) * a, a);
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 3;
  return mesh;
}

/**
 * Les projecteurs de la dameuse, posés dans son repère (X à droite, Y vers le haut, −Z devant) : deux
 * rampes devant (une large, une longue), une derrière pour la fraise, et le battement orange du gyrophare.
 */
export class MachineLights {
  readonly root = new THREE.Group();
  private beacon?: THREE.PointLight;
  private made: 0 | Beams = 0;

  /** Allume (ou éteint, avec 0) ; `shadows` : la rampe de devant porte des ombres. */
  set(beams: 0 | Beams, shadows = false): void {
    if (beams === this.made) return;
    this.clear();
    this.made = beams;
    if (!beams) return;
    const spot = (color: string, power: number, from: [number, number, number], to: [number, number, number], angle: number, reach: number) => {
      const l = new THREE.SpotLight(color, power, reach, angle, 0.85, 1.5);
      // `f` : vers l'avant, comme dans groomerModel.ts.
      l.position.set(from[0], from[1], -from[2]);
      l.target.position.set(to[0], to[1], -to[2]);
      this.root.add(l, l.target);
      return l;
    };
    const front = spot('#fff4dc', 260, [0, 2.95, 3.25], [0, 0, 17], beams === 1 ? 0.86 : 1.02, 75);
    if (shadows) {
      front.castShadow = true;
      front.shadow.mapSize.set(1024, 1024);
      front.shadow.camera.near = 0.6;
      front.shadow.bias = -0.0008;
      front.shadow.normalBias = 0.03;
    }
    if (beams > 1) {
      spot('#f2f6ff', 2200, [0, 3.05, 2.3], [0, 0.2, 44], 0.4, 220);
      // Un peu de lumière autour de la machine : ses chenilles et la neige qu'elle vient de travailler.
      const work = new THREE.PointLight('#ffe9c8', 20, 13, 1.6);
      work.position.set(0, 3.9, 1);
      this.root.add(work);
    }
    spot('#ffeecb', 85, [0, 2.75, -1.75], [0, 0, -8.5], 1.02, 34);
    if (beams > 2) {
      this.beacon = new THREE.PointLight('#ff8a1e', 0, 22, 1.6);
      this.beacon.position.set(0, 3.5, 1.2);
      this.root.add(this.beacon);
    }
    for (const s of [-1, 1]) {
      const v = veil(20, 6.5, 0.1);
      v.position.set(s * 0.6, 2.95, -2.1);
      // Le cône pointe vers le bas : on le couche vers l'avant, un peu plongeant.
      v.rotation.set(Math.PI / 2 - 0.13, 0, s * 0.07);
      this.root.add(v);
    }
    // L'éclat des lampes, quand on les voit de face.
    for (const [x, y, f, size, back] of [[-0.6, 2.93, 2.1, 1.5, 0], [0.6, 2.93, 2.1, 1.5, 0], [-0.8, 1.36, 2.6, 0.9, 0], [0.8, 1.36, 2.6, 0.9, 0], [-0.6, 2.35, -1.72, 1.1, 1], [0.6, 2.35, -1.72, 1.1, 1]]) {
      const h = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow(), color: '#fff3d8', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      h.position.set(x, y, -f);
      h.scale.setScalar(size);
      const [eye, here, ahead] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      h.onBeforeRender = (_r, _s, camera) => {
        h.getWorldPosition(here);
        camera.getWorldPosition(eye).sub(here).normalize();
        this.root.getWorldDirection(ahead);
        h.material.opacity = Math.max(0, ahead.dot(eye) * (back ? 1 : -1)) ** 1.4;
      };
      this.root.add(h);
    }
  }

  /** Le gyrophare bat : `beat` de 0 à 1. */
  pulse(beat: number): void {
    if (this.beacon) this.beacon.intensity = beat * 26;
  }

  clear(): void {
    for (const o of [...this.root.children]) {
      this.root.remove(o);
      if (o instanceof THREE.Light) o.dispose();
      if (o instanceof THREE.Mesh) o.geometry.dispose();
      if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) (o.material as THREE.Material).dispose();
    }
    this.beacon = undefined;
    this.made = 0;
  }
}
