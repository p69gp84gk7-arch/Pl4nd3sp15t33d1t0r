/**
 * La neige que soufflent les canons : des volutes et des cristaux calculés par la carte graphique,
 * qui suivent le jet jusqu'à l'endroit où la neige tombe. Seuls les canons les plus proches de la
 * caméra ont leur panache.
 */
import * as THREE from 'three';

export interface Plume {
  /** Sortie du canon et direction du jet (repère three.js), puis là où la neige tombe. */
  from: THREE.Vector3;
  to: THREE.Vector3;
  aim: THREE.Vector3;
  fan: boolean;
  /** Force du jet (0 à 1), et part d'eau liquide (0 : de la vraie neige ; 1 : il crache de l'eau). */
  power: number;
  water: number;
}

export class Plumes {
  readonly points: THREE.Points;
  private from: THREE.Vector4[];
  private to: THREE.Vector4[];
  private aim: THREE.Vector4[];
  private mat: THREE.ShaderMaterial;

  constructor(
    readonly slots: number,
    each: number,
  ) {
    const n = slots * each;
    const seed = new Float32Array(n * 4);
    const slot = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      seed.set([Math.random(), Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random()], i * 4);
      slot.set([i % slots, i % 7 < 2 ? 1 : 0], i * 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    g.setAttribute('slot', new THREE.BufferAttribute(slot, 2));
    const list = () => Array.from({ length: slots }, () => new THREE.Vector4());
    [this.from, this.to, this.aim] = [list(), list(), list()];
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { high: { value: 800 }, time: { value: 0 }, wind: { value: new THREE.Vector2() }, from: { value: this.from }, to: { value: this.to }, aim: { value: this.aim } },
      vertexShader: `
        attribute vec4 seed;
        attribute vec2 slot;
        uniform float high, time;
        uniform vec2 wind;
        uniform vec4 from[${slots}], to[${slots}], aim[${slots}];
        varying vec4 vLook;
        void main() {
          int k = int(slot.x + 0.5);
          vec4 a = from[k], b = to[k], d = aim[k];
          float fan = d.w, power = a.w, water = b.w, fine = slot.y;
          float u = fract(seed.x + time / mix(3.4, 5.2, fan) * (0.85 + 0.3 * seed.w));
          vec3 flat_ = vec3(b.x - a.x, 0.0, b.z - a.z);
          float far = max(1.0, length(flat_));
          // Le jet part vite, ralentit, monte un peu puis retombe jusqu'au tas.
          float s = (1.0 - exp(-1.5 * u)) / (1.0 - exp(-1.5));
          float rise = max(0.0, d.y) * far * 0.62 * (1.0 - water * 0.4);
          vec3 p = a.xyz + flat_ * s;
          p.y = mix(a.y, b.y, u * u) + rise * 4.0 * s * (1.0 - s);
          vec3 side = vec3(-flat_.z, 0.0, flat_.x) / far;
          float wide = mix(0.12, 0.42, fan) + (mix(1.7, 3.4, fan) - water * 0.8) * pow(s, 0.8);
          p += side * seed.y * wide * (0.55 + 0.45 * seed.w);
          p += flat_ / far * seed.z * wide * 0.7 * s;
          p.y += seed.z * wide * 0.5 * (1.0 - u * 0.7);
          p.xz += wind * u * u * mix(1.6, 2.6, fan) * (1.0 - water * 0.7);
          p.y += sin(time * 1.7 + seed.w * 40.0) * 0.12 * u;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = max(0.1, -mv.z);
          float size = mix(mix(0.45, 0.95, fan) + mix(1.9, 3.4, fan) * s * (1.0 - water * 0.55), 0.06 + 0.07 * seed.w, fine);
          float px = size * projectionMatrix[1][1] * high * 0.5 / dist;
          float show = step(slot.x + 0.5, ${slots}.0) * step(0.01, power);
          float fade = smoothstep(0.0, 0.05, u) * (1.0 - smoothstep(0.7, 1.0, u));
          float thick = mix(mix(mix(0.62, 0.8, fan), 0.26, s), mix(1.0, 0.8, water) * min(1.0, px / 1.4), fine);
          vLook = vec4(thick * fade * (0.35 + 0.65 * power) * smoothstep(0.8, 3.5, dist), fine, water, seed.w);
          gl_PointSize = show * clamp(px, 1.3, high * 0.5);
          gl_Position = show > 0.5 ? projectionMatrix * mv : vec4(0.0, 0.0, 2.0, 1.0);
        }`,
      fragmentShader: `
        varying vec4 vLook;
        void main() {
          vec2 p = gl_PointCoord * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          // Une volute molle, un peu irrégulière, ou un cristal bien net.
          float curl = sin(p.x * 4.2 + vLook.w * 40.0) * sin(p.y * 3.7 - vLook.w * 23.0);
          float puff = exp(-r * r * 2.8) * (1.0 - smoothstep(0.6, 1.0, r)) * (0.85 + 0.4 * curl);
          float shape = mix(puff, 1.0 - smoothstep(0.4, 1.0, r), vLook.y);
          vec3 snow = mix(vec3(0.79, 0.86, 0.96), vec3(1.0), clamp(0.72 - p.y * 0.45, 0.0, 1.0));
          vec3 col = mix(snow, vec3(0.62, 0.74, 0.86), vLook.z * 0.75);
          gl_FragColor = vec4(col, shape * vLook.x);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    const size = new THREE.Vector2();
    this.points.onBeforeRender = (r) => (this.mat.uniforms.high.value = r.getDrawingBufferSize(size).y);
  }

  /** Les panaches du moment, les plus proches d'abord. */
  show(list: Plume[]): void {
    for (let k = 0; k < this.slots; k++) {
      const q = list[k];
      if (!q) {
        this.from[k].w = 0;
        continue;
      }
      this.from[k].set(q.from.x, q.from.y, q.from.z, q.power);
      this.to[k].set(q.to.x, q.to.y, q.to.z, q.water);
      this.aim[k].set(q.aim.x, q.aim.y, q.aim.z, q.fan ? 1 : 0);
    }
  }

  /** `wind` : vent (m/s), et d'où il vient (radians). */
  update(dt: number, wind: number, from: number): void {
    this.mat.uniforms.time.value = (this.mat.uniforms.time.value + dt) % 3600;
    // D'où il vient : la neige part à l'opposé.
    this.mat.uniforms.wind.value.set(-Math.sin(from) * wind, Math.cos(from) * wind);
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.mat.dispose();
  }
}
