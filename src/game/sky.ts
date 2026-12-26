/**
 * Le ciel du jeu : un dégradé d'altitude, le soleil et son halo, des nuages d'étirement, et au
 * loin trois plans de montagnes enneigées dans la brume (le relief chargé s'arrête au domaine).
 * Tout est calculé dans une seule sphère qui suit la caméra : presque rien à dessiner.
 */
import * as THREE from 'three';

/** Direction du soleil (vers le soleil), repère three.js : soleil d'hiver, au sud-ouest. */
export const SUN_DIR = new THREE.Vector3(-0.55, 0.56, 0.6).normalize();
/** Couleur de la brume à l'horizon (celle du brouillard lointain aussi). */
export const HAZE = '#d3e2f1';

export function makeSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      sun: { value: SUN_DIR },
      top: { value: new THREE.Color('#2f74c4') },
      mid: { value: new THREE.Color('#86b8e8') },
      haze: { value: new THREE.Color(HAZE) },
      /** Montagnes peintes : seulement si le vrai relief alentour n'a pas pu être chargé. */
      painted: { value: 1 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 sun, top, mid, haze;
      uniform float painted;
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) { return noise(p) * 0.5 + noise(p * 2.1 + 7.3) * 0.27 + noise(p * 4.3 + 3.1) * 0.15 + noise(p * 8.9) * 0.08; }
      // Bruit en crêtes le long de l'horizon (sur un cercle : pas de couture).
      float ridge(vec2 c, float f, float seed) {
        float h = 0.0, a = 0.55;
        vec2 p = c * f + seed;
        for (int i = 0; i < 5; i++) { h += a * (1.0 - abs(noise(p) * 2.0 - 1.0)); p = p * 2.13 + 11.7; a *= 0.48; }
        return h;
      }
      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        float up = clamp(y, 0.0, 1.0);
        vec3 col = mix(haze, mid, smoothstep(0.0, 0.28, up));
        col = mix(col, top, smoothstep(0.15, 0.95, up));
        // Le soleil : disque, éclat et grand halo chaud.
        float s = max(dot(d, sun), 0.0);
        col += vec3(1.0, 0.86, 0.62) * (pow(s, 9.0) * 0.16 + pow(s, 90.0) * 0.3 + pow(s, 900.0) * 0.7) + vec3(1.0, 0.97, 0.9) * smoothstep(0.99982, 0.99993, s) * 2.0;
        // Nuages fins, étirés par le vent, plus denses vers l'horizon.
        if (y > 0.02) {
          vec2 p = d.xz / (y + 0.12);
          float c = fbm(vec2(p.x * 0.55 + p.y * 0.2, p.y * 1.5) + 4.0);
          float cloud = smoothstep(0.52, 0.86, c) * smoothstep(0.02, 0.2, y) * 0.75;
          col = mix(col, vec3(1.0, 0.995, 0.985), cloud);
        }
        // Trois plans de montagnes, du plus lointain (presque dans la brume) au plus proche.
        vec2 c = normalize(d.xz);
        if (painted > 0.5 && y < 0.14) for (int i = 0; i < 3; i++) {
          float k = float(i);
          float n = ridge(c, 2.6 + k * 1.7, 3.7 + k * 19.0);
          float crest = -0.012 + n * (0.115 - k * 0.022) - 0.012 * k;
          float inside = smoothstep(0.0, 0.0022, crest - y);
          if (inside > 0.0) {
            float deep = (crest - y) / 0.09;
            // Versants au soleil ou à l'ombre, couloirs et rochers qui percent.
            float e = 0.02;
            float side = ridge(normalize(c + vec2(-c.y, c.x) * e), 2.6 + k * 1.7, 3.7 + k * 19.0) - n;
            float a = atan(c.y, c.x);
            float relief = noise(vec2(a * 46.0 + y * 90.0, y * 110.0 - a * 20.0)) * 0.6 + noise(vec2(a * 110.0 - y * 160.0, y * 190.0)) * 0.4;
            float light = clamp(0.6 + side * 6.0 * exp(-deep * 3.0) + (relief - 0.5) * 1.1, 0.0, 1.0);
            vec3 snow = mix(vec3(0.52, 0.64, 0.83), vec3(0.98, 0.98, 0.99), light);
            snow = mix(snow, vec3(0.36, 0.43, 0.55), smoothstep(0.56, 0.72, relief) * 0.5);
            // Plus bas, la brume des vallées.
            float mist = 0.5 - k * 0.15 + smoothstep(0.25, 1.05, deep) * 0.85;
            col = mix(col, mix(snow, haze, clamp(mist, 0.0, 1.0)), inside);
          }
        }
        // Bien plus bas que l'horizon : la brume qui remplit les vallées.
        col = mix(col, haze, smoothstep(-0.03, -0.17, y) * 0.85);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(24000, 48, 32), mat);
  // Dessiné après le reste : la carte graphique ne calcule que le ciel vraiment visible.
  sky.renderOrder = 1;
  sky.frustumCulled = false;
  return sky;
}

/** Ce que reflètent le masque, le casque et les vitres : le ciel au-dessus, la neige en dessous. */
export function skyReflection(renderer: THREE.WebGLRenderer): THREE.Texture {
  const scene = new THREE.Scene();
  const sky = makeSky();
  sky.scale.setScalar(1 / 2400);
  const snow = new THREE.Mesh(new THREE.SphereGeometry(9, 24, 8, 0, Math.PI * 2, Math.PI * 0.51, Math.PI * 0.49), new THREE.MeshBasicMaterial({ color: '#c3cfdf', side: THREE.BackSide }));
  scene.add(sky, snow);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(scene, 0.01, 0.1, 100).texture;
  pmrem.dispose();
  for (const m of [sky, snow]) {
    m.geometry.dispose();
    (m.material as THREE.Material).dispose();
  }
  return env;
}

/** Donne ces reflets aux matières brillantes d'un objet. */
export function reflect(root: THREE.Object3D, env: THREE.Texture | undefined): void {
  if (!env) return;
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material;
    if (mat instanceof THREE.MeshStandardMaterial) mat.envMap = env;
  });
}
