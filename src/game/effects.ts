/** Ce que les skis et les pas font à la neige : les cristaux et la poudre soulevés, et les traces laissées derrière. */
import * as THREE from 'three';
import type { SkateLeg } from './skate';
import { HAZE } from './sky';

/**
 * La neige soulevée par les skis (virages appuyés, freinages, réceptions) : des petits cristaux qui
 * retombent vite, et un voile de poudre qui gonfle et se dissipe.
 */
export class SnowSpray {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private span: Float32Array;
  /** Taille (m), opacité, et poudre (1) ou cristal (0). */
  private look: Float32Array;
  private soft: Uint8Array;
  private next = 0;

  constructor(private max = 2200) {
    this.pos = new Float32Array(max * 3).fill(-1e5);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.span = new Float32Array(max).fill(1);
    this.look = new Float32Array(max * 3);
    this.soft = new Uint8Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('look', new THREE.BufferAttribute(this.look, 3));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { high: { value: 800 }, lit: { value: 1 } },
      vertexShader: `
        attribute vec3 look;
        varying vec2 vLook;
        uniform float high;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float d = max(0.1, -mv.z);
          float px = look.x * projectionMatrix[1][1] * high * 0.5 / d;
          // Un cristal plus petit qu'un pixel et demi reste visible, mais plus pâle ; rien de collé à l'œil.
          vLook = vec2(look.y * min(1.0, px / 1.5) * smoothstep(0.6, 2.2, d), look.z);
          gl_PointSize = clamp(px, 1.5, high * 0.4);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec2 vLook;
        uniform float lit;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          // Le voile a un contour irrégulier ; un cristal est net.
          float a = atan(p.y, p.x);
          float wisp = 0.82 + 0.18 * sin(a * 3.0 + vLook.y * 40.0) * sin(a * 5.0 + vLook.y * 17.0);
          float puff = smoothstep(wisp, 0.0, r);
          float shape = mix(1.0 - smoothstep(0.55, 1.0, r), puff * puff, step(0.01, vLook.y));
          vec3 col = mix(vec3(0.8, 0.87, 0.97), vec3(1.0), clamp(0.7 - p.y * 0.45, 0.0, 1.0));
          gl_FragColor = vec4(col * lit, shape * vLook.x);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, mat);
    this.points.frustumCulled = false;
    const size = new THREE.Vector2();
    this.points.onBeforeRender = (r) => (mat.uniforms.high.value = r.getDrawingBufferSize(size).y);
  }

  /** La lumière qu'elle reçoit : 1 en plein jour. */
  set light(v: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.lit.value = v;
  }

  /** Lance de la neige depuis (x, y, z), poussée dans la direction (vx, vy) (repère du jeu). */
  emit(n: number, x: number, y: number, z: number, vx: number, vy: number, rise = 1.2): void {
    // Quatre cristaux pour un peu de poudre.
    for (let k = 0; k < n * 5; k++) {
      const puff = k % 5 === 4;
      const i = this.next;
      this.next = (this.next + 1) % this.max;
      const near = puff ? 0.35 : 0.6;
      this.pos.set([x + (Math.random() - 0.5) * near, z + 0.08 + Math.random() * 0.1, -(y + (Math.random() - 0.5) * near)], i * 3);
      const go = 0.3 + Math.random() * 0.8;
      const wide = puff ? 0.8 : 2;
      this.vel.set([vx * go + (Math.random() - 0.5) * wide, (rise + Math.random() * 2.2) * (puff ? 0.55 : 1), -(vy * go + (Math.random() - 0.5) * wide)], i * 3);
      this.soft[i] = puff ? 1 : 0;
      this.life[i] = this.span[i] = puff ? 0.7 + Math.random() * 0.7 : 0.35 + Math.random() * 0.55;
      this.look[i * 3] = puff ? 0.28 + Math.random() * 0.3 : 0.012 + Math.random() ** 3 * 0.034;
      this.look[i * 3 + 2] = puff ? 0.05 + Math.random() : 0;
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.pos[i * 3 + 1] = -1e5;
        continue;
      }
      const puff = this.soft[i] === 1;
      const t = 1 - this.life[i] / this.span[i];
      // Le voile monte peu, freine vite et grossit ; les cristaux retombent.
      this.vel[i * 3 + 1] -= (puff ? 1.4 : 9.81) * dt;
      const slow = Math.max(0, 1 - (puff ? 3.2 : 1.2) * dt);
      for (let a = 0; a < 3; a++) {
        this.vel[i * 3 + a] *= slow;
        this.pos[i * 3 + a] += this.vel[i * 3 + a] * dt;
      }
      if (puff) this.look[i * 3] += dt * 1.1;
      this.look[i * 3 + 1] = puff ? 0.3 * Math.min(1, t * 8) * (1 - t) ** 1.5 : 0.95 * (1 - t * t);
    }
    this.points.geometry.getAttribute('position').needsUpdate = true;
    this.points.geometry.getAttribute('look').needsUpdate = true;
  }
}

/**
 * Les traces laissées dans la neige : deux sillons fins (un par ski), ou une large trace de
 * snowboard, qui s'effacent au bout de quelques centaines de mètres.
 */
export class SkiTracks {
  readonly mesh: THREE.Mesh;
  private pts: { corners: number[]; gap: boolean[] }[] = [];
  /** Points posés depuis le départ : un repère pour revenir en arrière. */
  private made = 0;
  private pos: Float32Array;
  private geo = new THREE.BufferGeometry();
  private lastX = NaN;
  private lastY = NaN;
  private broken = [true, true];

  constructor(private max = 500) {
    // Deux skis × deux bords × points.
    this.pos = new Float32Array(max * 4 * 3);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    // En travers de la trace (0 à 1), et du plus vieux point (0) au plus récent (1).
    const across = new Float32Array(max * 4 * 2);
    for (let i = 0; i < max * 4; i++) across.set([i % 2, Math.floor(i / 4) / max], i * 2);
    this.geo.setAttribute('across', new THREE.BufferAttribute(across, 2));
    this.mesh = new THREE.Mesh(
      this.geo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
        side: THREE.DoubleSide,
        uniforms: { haze: { value: new THREE.Color(HAZE) }, oldest: { value: 1 } },
        vertexShader: `
          attribute vec2 across;
          varying vec2 vAcross;
          varying float vFar;
          void main() {
            vAcross = across;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vFar = -mv.z;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          varying vec2 vAcross;
          varying float vFar;
          uniform float oldest;
          void main() {
            // Un sillon : une paroi à l'ombre, un fond lisse, et la neige rejetée en liseré clair.
            float u = vAcross.x;
            float w = max(fwidth(u) * 0.6, 0.02);
            float groove = smoothstep(0.14 - w, 0.2 + w, u) * (1.0 - smoothstep(0.8 - w, 0.86 + w, u));
            float wall = groove * (1.0 - smoothstep(0.16, 0.46 + w, u));
            float lip = (1.0 - groove) * smoothstep(0.0, 0.08, min(u, 1.0 - u) + w);
            vec3 col = mix(vec3(1.0), mix(vec3(0.72, 0.8, 0.91), vec3(0.5, 0.6, 0.78), wall), groove);
            float a = groove * (0.42 + wall * 0.3) + lip * 0.35;
            a *= smoothstep(0.0, 0.25, vAcross.y) * oldest + (1.0 - oldest);
            gl_FragColor = vec4(col, a * exp(-vFar * 0.0022));
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  /** Oublie toutes les traces (nouveau départ). */
  clear(): void {
    this.pts = [];
    this.broken = [true, true];
    this.lastX = this.lastY = NaN;
    this.geo.setIndex([]);
  }

  /** Où en est la trace, pour y revenir avec `rewind`. */
  get mark(): number {
    return this.made;
  }

  /** Efface ce qui a été tracé depuis ce repère. */
  rewind(mark: number): void {
    if (this.made <= mark) return;
    this.pts.length = Math.max(0, this.pts.length - (this.made - mark));
    this.made = mark;
    this.broken = [true, true];
    this.lastX = this.lastY = NaN;
    this.draw();
  }

  /** Interrompt la trace (saut, arrêt, remontée). */
  lift(): void {
    this.broken = [true, true];
  }

  /**
   * Ajoute un point de trace sous le skieur (direction des skis `heading`), posé sur la neige `ground`. En pas de patineur,
   * `legs` donne la place de chaque ski : les traces s'ouvrent en V, l'une après l'autre. En freinant,
   * la neige est raclée sur une bande plus large (`skid`, m de plus de chaque côté) ; skis en travers
   * (`across`, 0 à 1), les deux sillons n'en font plus qu'un.
   */
  add(ground: (x: number, y: number) => number, x: number, y: number, heading: number, board: boolean, deep = false, legs?: [SkateLeg, SkateLeg], skid = 0, across = 0): void {
    if (Math.hypot(x - this.lastX, y - this.lastY) < (legs ? 0.3 : 0.6)) return;
    this.lastX = x;
    this.lastY = y;
    const [hx, hy] = [Math.cos(heading), -Math.sin(heading)];
    const wide = deep ? 0.045 : 0;
    // Reconstruit la bande : chaque ski a ses deux bords, chacun posé sur la neige.
    const half = 0.185 + skid;
    const lanes = board ? [[-0.17 - skid, 0.17 + skid]] : [[-half, -0.055 + across * (half + 0.055)], [0.055 + across * (half - 0.055), half]];
    const corners = lanes.flatMap(([a, b], i) =>
      [a - wide, b + wide].flatMap((o) => {
        const l = legs?.[i];
        const side = l ? (i ? l.x : -l.x) + (o - (a + b) / 2) : o;
        const [px, py] = [x + hx * side + hy * (l?.z ?? 0), y + hy * side - hx * (l?.z ?? 0)];
        return [px, ground(px, py) + 0.02, -py];
      }),
    );
    this.lanes = lanes.length;
    this.made++;
    this.pts.push({ corners, gap: [0, 1].map((i) => this.broken[i] || !!legs && !legs[i].down) });
    this.broken = [0, 1].map((i) => !!legs && !legs[i].down);
    if (this.pts.length > this.max) this.pts.shift();
    this.draw();
  }
  private lanes = 2;

  /** Reconstruit la bande à partir des points gardés. */
  private draw(): void {
    // Les traces ne pâlissent au bout que lorsque la mémoire est pleine.
    (this.mesh.material as THREE.ShaderMaterial).uniforms.oldest.value = this.pts.length >= this.max ? 1 : 0;
    const idx: number[] = [];
    this.pts.forEach((p, i) => {
      this.pos.set(p.corners, i * 12);
      for (let l = 0; l < this.lanes; l++) {
        const k = (i * 2 + l) * 2;
        if (i > 0 && !p.gap[l]) {
          const q = ((i - 1) * 2 + l) * 2;
          idx.push(q, q + 1, k, k, q + 1, k + 1);
        }
      }
    });
    this.geo.setIndex(idx);
    this.geo.getAttribute('position').needsUpdate = true;
  }
}

/** Les traces de pas : des creux ovales, un par pied posé ; les plus vieux s'effacent. */
export class Footprints {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private geo = new THREE.BufferGeometry();
  private made = 0;

  constructor(private max = 360) {
    this.pos = new Float32Array(max * 12).fill(-1e5);
    const uv = new Float32Array(max * 8);
    const idx: number[] = [];
    for (let i = 0; i < max; i++) {
      uv.set([-1, 1, 1, 1, -1, -1, 1, -1], i * 8);
      idx.push(i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3);
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('at', new THREE.BufferAttribute(uv, 2));
    this.geo.setIndex(idx);
    this.mesh = new THREE.Mesh(
      this.geo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -6,
        side: THREE.DoubleSide,
        vertexShader: `
          attribute vec2 at;
          varying vec2 vAt;
          varying float vFar;
          void main() {
            vAt = at;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vFar = -mv.z;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          varying vec2 vAt;
          varying float vFar;
          void main() {
            // Une semelle : plus large devant, un fond à l'ombre, et un bourrelet de neige clair autour.
            float r = length(vec2(vAt.x / (0.86 + 0.14 * vAt.y), vAt.y));
            float w = fwidth(r) + 0.04;
            float hole = 1.0 - smoothstep(0.74 - w, 0.74 + w, r);
            float rim = (1.0 - hole) * (1.0 - smoothstep(0.8, 1.0, r));
            float wall = hole * smoothstep(-0.2, 0.75, vAt.x * 0.7 + vAt.y * 0.5);
            vec3 col = mix(vec3(0.95, 0.97, 1.0), vec3(0.09, 0.16, 0.32), hole);
            gl_FragColor = vec4(col, (hole * (0.24 + 0.26 * wall) + rim * 0.22) * exp(-vFar * 0.008));
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  clear(): void {
    this.pos.fill(-1e5);
    this.geo.getAttribute('position').needsUpdate = true;
  }

  /** Un pied s'est posé là, pointe vers `heading` : l'empreinte suit la neige `ground`. */
  add(ground: (x: number, y: number) => number, x: number, y: number, heading: number, size = 1): void {
    const [sn, cs] = [Math.sin(heading), Math.cos(heading)];
    const i = this.made++ % this.max;
    [[-1, 1], [1, 1], [-1, -1], [1, -1]].forEach(([a, b], k) => {
      const [r, f] = [a * 0.105 * size, b * 0.215 * size];
      const [px, py] = [x + cs * r + sn * f, y - sn * r + cs * f];
      this.pos.set([px, ground(px, py) + 0.015, -py], (i * 4 + k) * 3);
    });
    this.geo.getAttribute('position').needsUpdate = true;
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
