/**
 * La neige du jeu : son grain (bosses, vaguelettes du vent, paillettes), et la matière du relief,
 * poudreuse, rocher et neige damée au bord net.
 */
import * as THREE from 'three';
import { SUN_DIR } from './sky';
import { EDGE_MAX, type World } from './world';

let cached: THREE.DataTexture | undefined;

/**
 * Le grain de la neige, qui se répète sans couture : hauteur (R), pente est-ouest et nord-sud
 * (G et B, 0,5 = à plat), paillettes (A).
 */
export function snowDetail(size = 256): THREE.DataTexture {
  if (cached) return cached;
  const h = new Float32Array(size * size);
  let seed = 3;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Bruit doux et périodique, de plus en plus fin.
  const octave = (cells: number) => {
    const grid = Array.from({ length: cells * cells }, rand);
    const at = (i: number, j: number) => grid[((j + cells) % cells) * cells + ((i + cells) % cells)];
    return (x: number, y: number) => {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const i = Math.floor(fx);
      const j = Math.floor(fy);
      const sm = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
      const sx = sm(fx - i);
      const a = at(i, j) + (at(i + 1, j) - at(i, j)) * sx;
      const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx;
      return a + (b - a) * sm(fy - j);
    };
  };
  const o = ([[4, 0.34], [9, 0.26], [19, 0.18], [41, 0.13], [85, 0.09]] as const).map(([n, k]) => [octave(n), k] as const);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = o.reduce((v, [f, k]) => v + f(x, y) * k, 0);
  const data = new Uint8Array(size * size * 4);
  const byte = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 4;
      data[k] = byte((at(x, y) - 0.5) * 1.5 + 0.5);
      data[k + 1] = byte(0.5 - (at(x + 1, y) - at(x - 1, y)) * 5);
      data[k + 2] = byte(0.5 - (at(x, y + 1) - at(x, y - 1)) * 5);
      data[k + 3] = rand() > 0.985 ? 255 : byte(rand() * 0.6);
    }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return (cached = tex);
}

/**
 * Ce que le mode damage change à la neige, partagé par le relief et par la neige à travailler.
 * `work` : 1 en mode damage ; `workMap` : ce qui est damé (R) et là où le relief laisse la place à la
 * neige à travailler (G) ; `reach` : distance (m) jusqu'où elle est dessinée ; `radar` : 1 quand il
 * est allumé, `radarAt` : la machine (x, z), `sweep` : rayon de l'onde qui balaie (m). `night` : 1 la
 * nuit, où les couleurs du radar éclairent d'elles-mêmes.
 */
export interface WorkUniforms {
  work: { value: number };
  workMap: { value: THREE.Texture };
  reach: { value: number };
  radar: { value: number };
  radarAt: { value: THREE.Vector2 };
  sweep: { value: number };
  night: { value: number };
}

export function workUniforms(): WorkUniforms {
  const none = new THREE.DataTexture(new Uint8Array([255, 0]), 1, 1, THREE.RGFormat);
  none.unpackAlignment = 1;
  none.needsUpdate = true;
  return { work: { value: 0 }, workMap: { value: none }, reach: { value: 0 }, radar: { value: 0 }, radarAt: { value: new THREE.Vector2() }, sweep: { value: 0 }, night: { value: 0 } };
}

/** Les couleurs du radar : la neige qui manque (bleu), le plat, et la neige en trop (orange puis rouge) ; en m. */
export const RADAR: [height: number, color: [number, number, number]][] = [
  [-0.6, [22, 48, 160]],
  [-0.25, [38, 118, 226]],
  [-0.08, [140, 196, 250]],
  [0, [226, 233, 238]],
  [0.1, [250, 214, 130]],
  [0.5, [250, 146, 30]],
  [1.2, [220, 50, 25]],
  [2.4, [122, 10, 36]],
];

/** La couleur du radar pour une hauteur (m), de 0 à 255. */
export function radarColor(d: number): [number, number, number] {
  let i = 1;
  while (i < RADAR.length - 1 && d > RADAR[i][0]) i++;
  const [[a, p], [b, q]] = [RADAR[i - 1], RADAR[i]];
  const t = Math.max(0, Math.min(1, (d - a) / (b - a)));
  return [0, 1, 2].map((k) => Math.round(p[k] + (q[k] - p[k]) * t)) as [number, number, number];
}

/** La même échelle de couleurs, pour la carte graphique (couleurs en lumière linéaire). */
const radarGlsl = (): string => {
  const col = ([r, g, b]: [number, number, number]) => {
    const c = new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
    return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
  };
  const steps = RADAR.slice(1).map(([h, c], i) => `c = mix(c, ${col(c)}, clamp((d - (${RADAR[i][0].toFixed(3)})) / ${(h - RADAR[i][0]).toFixed(3)}, 0.0, 1.0));`);
  return `vec3 radarColor(float d) { vec3 c = ${col(RADAR[0][1])}; ${steps.join(' ')} return c; }`;
};

/**
 * La matière du relief : l'image du sol naturel (map), et par-dessus la neige damée des pistes, au
 * bord net (edges : distance au bord en mètres) : rainures fines du dameur et passages qui suivent
 * la piste. De près, le grain de la neige accroche la lumière et brille.
 *
 * En mode damage (`work`), les pistes sont celles d'une fin de journée, hachées par les skieurs, sauf
 * là où la dameuse est passée. `layer` : la neige à travailler elle-même (voir packMesh.ts), qui dit
 * en chaque point son état et sa place dans le passage de la machine.
 */
export function snowMaterial(map: THREE.Texture, edges: THREE.Texture, w: World, work: WorkUniforms = workUniforms(), layer = false): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ map });
  if (layer) {
    mat.defines = { WORK_LAYER: '' };
    Object.assign(mat, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  } else mat.addEventListener('dispose', () => edges.dispose());
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      detailMap: { value: snowDetail() },
      edgeMap: { value: edges },
      sunDir: { value: SUN_DIR },
      grid: { value: new THREE.Vector3(1 / w.cols, 1 / w.rows, w.cell) },
      ...work,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSnowPos;
        varying vec3 vSnowNormal;
        #ifdef WORK_LAYER
          // État (damée, tassée), place en travers et en long du passage (m), et neige en trop (m).
          attribute vec4 lay;
          attribute float over;
          varying highp vec4 vLay;
          varying float vOver;
        #endif`)
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSnowNormal = normalize(mat3(modelMatrix) * objectNormal);\n#ifdef WORK_LAYER\nvLay = lay;\nvOver = over;\n#endif');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D detailMap;
        uniform highp sampler2D edgeMap;
        uniform vec3 sunDir;
        uniform vec3 grid;
        varying vec3 vSnowPos;
        varying vec3 vSnowNormal;
        uniform float work;
        uniform sampler2D workMap;
        uniform float reach;
        uniform float radar;
        uniform vec2 radarAt;
        uniform float sweep;
        uniform float night;
        #ifdef WORK_LAYER
          varying highp vec4 vLay;
          varying float vOver;
        #endif
        vec2 snowTilt = vec2(0.0);
        float snowGlint = 0.0;
        ${radarGlsl()}`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float dist = length(vSnowPos - cameraPosition);
          vec4 broad = texture2D(detailMap, vSnowPos.xz / 57.0);
          vec4 mid = texture2D(detailMap, vSnowPos.xz / 13.0);
          // Tout près, un grain fin étiré par le vent.
          vec4 fine = texture2D(detailMap, vec2(vSnowPos.x * 0.9 + vSnowPos.z * 0.42, vSnowPos.z * 0.9 - vSnowPos.x * 0.42) * vec2(0.55, 0.24));
          float g = broad.r * 0.55 + mid.r * 0.45;
          // Distance au bord de la piste (m) : positive sur la neige damée. Le bord est un peu
          // irrégulier, comme laissé par la lame.
          float d = texture2D(edgeMap, vMapUv).r;
          float rim = d + (mid.r - 0.5) * 0.7;
          float soft = max(0.12, fwidth(d) * 0.75);
          float groomed = smoothstep(-soft, soft, rim);
          // Mode damage : ce que la dameuse a déjà fait, et là où le relief s'ouvre.
          vec2 job = texture2D(workMap, vMapUv).rg;
          #ifdef WORK_LAYER
            groomed = 1.0;
            float fresh = vLay.x;
            float pressed = vLay.y * (1.0 - vLay.x);
          #else
            if (work > 0.5 && job.g > 0.5 && dist < reach) discard;
            float fresh = 1.0;
            float pressed = 0.0;
            if (work > 0.5) fresh = smoothstep(0.35, 0.65, job.r);
          #endif
          float worn = groomed * (1.0 - fresh);
          float near = 1.0 - smoothstep(90.0, 700.0, dist);
          float close = 1.0 - smoothstep(14.0, 60.0, dist);
          // Hors piste : neige ventée, bleutée dans les creux, qui se lisse au loin.
          vec3 powder = diffuseColor.rgb * mix(vec3(0.95, 0.97, 1.0), vec3(0.89, 0.93, 0.99) * (0.9 + g * 0.15), 0.45 + near * 0.55);
          snowTilt = ((broad.gb - 0.5) * 0.5 + (mid.gb - 0.5) * 0.42 * near + (fine.gb - 0.5) * 0.36 * close) * (1.0 - groomed);
          // Le rocher perce la neige par plaques nettes, avec ses fissures et la neige des replats.
          float bare = 1.0 - smoothstep(0.28, 0.72, diffuseColor.r);
          vec4 crag = texture2D(detailMap, vec2(vSnowPos.x + vSnowPos.z, vSnowPos.y * 2.2) / 14.0);
          vec4 chip = texture2D(detailMap, vec2(vSnowPos.x - vSnowPos.z, vSnowPos.y * 3.0) / 3.7);
          float rock = smoothstep(0.44, 0.56, bare * 0.95 + (g - 0.5) * 0.9 + (crag.r - 0.5) * 0.7 + (chip.r - 0.5) * 0.35);
          rock *= smoothstep(0.1, 0.3, bare);
          vec3 stone = mix(vec3(0.3, 0.29, 0.29), vec3(0.56, 0.53, 0.49), crag.r) * (0.62 + chip.r * 0.7);
          stone = mix(stone, vec3(0.86, 0.9, 0.96), smoothstep(0.62, 0.74, chip.r + (vSnowNormal.y - 0.62) * 0.6) * 0.8);
          powder = mix(mix(powder, vec3(0.82, 0.87, 0.94) * (0.9 + mid.r * 0.14), smoothstep(0.1, 0.6, bare)), stone, rock);
          snowTilt += (crag.gb - 0.5) * 1.6 * rock * (1.0 - groomed) * near;
          // Damée : des passages de 5 m le long de la piste, un sur deux un peu plus clair (la
          // fraise couche la neige dans un sens puis dans l'autre), un cordon entre deux, et les
          // rainures tous les 14 cm tant que l'œil peut les séparer. Au milieu des très grandes
          // pistes (loin de tout bord), les passages suivent la pente.
          vec2 fall = vSnowNormal.xz / max(length(vSnowNormal.xz), 1e-4);
          float far = step(${(EDGE_MAX - 6).toFixed(1)}, d);
          float across = mix(d, dot(vSnowPos.xz, vec2(-fall.y, fall.x)), far);
          #ifdef WORK_LAYER
            across = vLay.z;
            // Vers où croît la place en travers : c'est la direction des rainures.
            vec3 px = dFdx(vSnowPos);
            vec3 py = dFdy(vSnowPos);
            float det = px.x * py.z - py.x * px.z;
            vec2 lay = vec2(dFdx(across) * py.z - dFdy(across) * px.z, dFdy(across) * px.x - dFdx(across) * py.x) / (abs(det) < 1e-9 ? 1e-9 : det);
          #endif
          float ridges = 0.0;
          float seen = 0.0;
          float side = 0.5;
          float cordon = 0.0;
          if (groomed > 0.01 && dist < 170.0) {
            vec2 e = grid.xy;
            vec2 way = vec2(texture2D(edgeMap, vMapUv + vec2(e.x, 0.0)).r - texture2D(edgeMap, vMapUv - vec2(e.x, 0.0)).r, texture2D(edgeMap, vMapUv + vec2(0.0, e.y)).r - texture2D(edgeMap, vMapUv - vec2(0.0, e.y)).r) / (2.0 * grid.z);
            // Là où deux passages se rejoignent, les rainures s'effacent (pas de ronds dans la neige).
            float clean = mix(smoothstep(0.55, 0.9, length(way)), 1.0, far);
            way = mix(way, vec2(-fall.y, fall.x), far);
            #ifdef WORK_LAYER
              // Entre deux passages, la place en travers saute d'un bord à l'autre : pas de rainures là.
              clean = smoothstep(0.55, 0.8, length(lay)) * (1.0 - smoothstep(1.3, 2.2, length(lay)));
              way = lay / max(length(lay), 1e-4);
            #endif
            clean *= fresh;
            float grain = fwidth(across) / 0.14;
            float sharp = (1.0 - smoothstep(0.18, 0.55, grain)) * clean;
            float phase = across * 6.2832 / 0.14;
            ridges = sin(phase) * sharp;
            float lane = across / 5.0;
            float blur = fwidth(lane);
            seen = (1.0 - smoothstep(0.15, 0.5, blur)) * (1.0 - smoothstep(60.0, 170.0, dist)) * clean;
            side = smoothstep(-0.04 - blur, 0.04 + blur, sin(lane * 3.14159));
            cordon = 1.0 - smoothstep(0.02, 0.05 + blur, abs(fract(lane + 0.5) - 0.5));
            #ifdef WORK_LAYER
              // Le bord d'un passage : un petit cordon ; et chaque passage couche la neige à sa façon.
              cordon = smoothstep(2.5, 2.72, abs(across)) * clean;
              side = 0.5;
              seen = (1.0 - smoothstep(60.0, 170.0, dist)) * fresh;
            #endif
            snowTilt -= way * cos(phase) * 0.34 * sharp * groomed;
          }
          vec3 flat_ = vec3(0.985, 0.99, 1.0) * (0.965 + g * 0.06);
          flat_ *= 1.0 + ridges * 0.05 + (side - 0.5) * 0.05 * seen - cordon * 0.07 * seen;
          snowTilt += (fine.gb - 0.5) * 0.16 * close * groomed;
          // Pas encore damée : une neige hachée, grise dans les creux, et les traces des skieurs qui serpentent.
          if (worn > 0.01) {
            float chop = mid.r * 0.6 + fine.r * 0.4;
            float drift = dot(vSnowPos.xz, vec2(-fall.y, fall.x)) + (broad.r - 0.5) * 26.0 + (mid.r - 0.5) * 5.0;
            float line_ = abs(fract(drift / 1.7) - 0.5) * 2.0;
            float trace = (1.0 - smoothstep(0.05, 0.16 + fwidth(drift) * 1.5, line_)) * (1.0 - smoothstep(30.0, 140.0, dist)) * step(fwidth(drift), 0.8);
            vec3 tired = vec3(0.90, 0.93, 0.975) * (0.86 + chop * 0.22) - vec3(0.10, 0.075, 0.045) * trace;
            #ifdef WORK_LAYER
              // Un tas de neige de culture : bien blanc, en gros grains. Ou les barrettes des chenilles.
              vec3 heap = vec3(0.93, 0.96, 1.0) * (0.93 + chop * 0.13);
              float bars = fract(vLay.w / 0.165);
              float seenBars = (1.0 - smoothstep(0.25, 0.6, fwidth(vLay.w / 0.165))) * step(length(lay), 1.6);
              float groove = smoothstep(0.55, 0.7, bars) * (1.0 - smoothstep(0.85, 1.0, bars)) * seenBars;
              vec3 packed = vec3(0.955, 0.97, 0.995) * (0.94 + chop * 0.08) * (1.0 - groove * 0.2);
              tired = mix(heap, packed, clamp(pressed / max(worn, 0.01), 0.0, 1.0));
              worn *= 0.8;
            #endif
            flat_ = mix(flat_, tired, worn);
            snowTilt += ((mid.gb - 0.5) * 0.55 * near + (fine.gb - 0.5) * 0.85 * close) * worn;
          }
          // À l'ombre, la lumière est diffuse : le grain s'y voit à peine.
          snowTilt *= 0.25 + 0.75 * smoothstep(0.05, 0.4, dot(normalize(vSnowNormal), sunDir));
          diffuseColor.rgb = mix(powder, flat_, groomed);
          // Le petit bourrelet au bord, visible de près seulement.
          float edge = 1.0 - smoothstep(0.0, 0.9 + soft, abs(rim + 0.3));
          #ifdef WORK_LAYER
            edge = 0.0;
          #endif
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.78, 0.84, 0.94), edge * 0.7 * (1.0 - smoothstep(40.0, 220.0, dist)));
          // Versants au soleil un peu dorés, versants à l'ombre plus bleus : le relief se lit de loin.
          float lit = clamp(dot(normalize(vSnowNormal), sunDir) * 1.3 - 0.1, 0.0, 1.0);
          diffuseColor.rgb *= mix(vec3(0.86, 0.935, 1.06), vec3(1.02, 1.0, 0.975), lit);
          // Le radar : la neige en trop en orange et rouge, celle qui manque en bleu, des courbes tous les
          // 25 cm, et l'onde qui part de la machine.
          if (radar > 0.01) {
            float far_ = distance(vSnowPos.xz, radarAt);
            float seen_ = radar * (1.0 - smoothstep(reach * 0.8, reach, far_));
            float extra = 0.0;
            float lines = 0.0;
            #ifdef WORK_LAYER
              extra = vOver;
              float level = vOver / 0.25;
              float thin = fwidth(level);
              lines = (1.0 - smoothstep(0.06, 0.06 + thin * 1.5, abs(fract(level + 0.5) - 0.5))) * (1.0 - smoothstep(0.3, 0.7, thin)) * step(0.18, abs(vOver));
            #endif
            vec3 shade = diffuseColor.rgb * 0.35 + 0.62;
            vec3 tone = radarColor(extra) * shade;
            tone = mix(tone, tone * 0.45, lines * 0.7);
            float force = seen_ * (extra == 0.0 ? 0.35 * groomed : mix(0.45, 0.92, smoothstep(0.04, 0.14, abs(extra))));
            diffuseColor.rgb = mix(diffuseColor.rgb, tone, force);
            float ring = (1.0 - smoothstep(0.0, 2.2, abs(far_ - sweep))) * seen_ * (1.0 - sweep / max(reach, 1.0));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.62, 0.72), ring * 0.5);
            // La nuit, le radar se voit aussi hors des phares.
            totalEmissiveRadiance += night * (tone * force * (extra == 0.0 ? 0.12 : 0.34) + vec3(0.02, 0.24, 0.28) * ring);
          }
          // Paillettes : chaque cristal ne brille que sous un certain angle.
          vec2 cell = vSnowPos.xz * 1.35 + floor(cameraPosition.xz * 2.0) * 0.137;
          snowGlint = smoothstep(0.82, 0.98, texture2D(detailMap, cell).a) * (1.0 - smoothstep(3.0, 26.0, dist)) * (1.0 - rock) * lit;
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = normalize(normal + (viewMatrix * vec4(snowTilt.x, 0.0, snowTilt.y, 0.0)).xyz);`,
      )
      .replace('#include <opaque_fragment>', 'outgoingLight += vec3(0.75) * snowGlint * reflectedLight.directDiffuse;\n#include <opaque_fragment>');
  };
  return mat;
}
