/** Les programmes de la carte graphique : ciel, relief peint, sapins, traits de crête. */

/** Place un point « dessiné » (mètres) sur l'image : échelle, puis décalage en pixels. */
const PLACE = `
uniform vec2 u_size;
uniform vec3 u_frame; // échelle (pixels par mètre dessiné), décalage x, décalage y
uniform vec2 u_depth; // profondeur la plus proche, étendue
vec4 place(vec2 p, float t, vec2 extra) {
  vec2 px = p * u_frame.x + u_frame.yz + extra;
  float z = clamp((t - u_depth.x) / u_depth.y * 2.0 - 1.0, -1.0, 1.0);
  return vec4(px.x / u_size.x * 2.0 - 1.0, 1.0 - px.y / u_size.y * 2.0, z, 1.0);
}`;

const NOISE = `
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * noise(p); p = mat2(1.62, 1.2, -1.2, 1.62) * p; a *= 0.5; }
  return s;
}
// Arêtes et ravins : les crêtes du bruit.
float ridged(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * (1.0 - abs(2.0 * noise(p) - 1.0)); p = mat2(1.62, 1.2, -1.2, 1.62) * p; a *= 0.5; }
  return s;
}`;

export const VS_GROUND = `
precision highp float;
attribute vec3 a_pos;    // sur l'image (mètres dessinés), profondeur
attribute vec2 a_light;  // lumière, ombre portée
attribute vec4 a_land;   // x, y (m), altitude (m), pente (degrés)
attribute float a_wood;  // forêt
varying vec4 v_a;
varying vec4 v_b;
${PLACE}
void main() {
  v_a = vec4(a_light, a_land.w, a_wood);
  v_b = vec4(a_pos.z, a_land.z, a_land.xy);
  gl_Position = place(a_pos.xy, a_pos.z, vec2(0.0));
}`;

/** v_a = (lumière, ombre, pente, forêt), v_b = (profondeur, altitude, x, y en mètres). */
export const FS_GROUND = `
precision highp float;
varying vec4 v_a;
varying vec4 v_b;
uniform float u_cut;
uniform float u_back;      // 1 pour les montagnes autour
uniform vec2 u_sunDir;     // direction du soleil au sol
uniform float u_haze;
uniform float u_mist;
uniform float u_wild;      // forêts des montagnes autour
uniform float u_floor;     // sous-bois sombre
uniform vec3 u_alt;        // bas et haut de la zone, fond des vallées autour
uniform vec3 u_lit;
uniform vec3 u_mid;
uniform vec3 u_shade;
uniform vec3 u_deep;
uniform vec3 u_rockLit;
uniform vec3 u_rockShade;
uniform vec3 u_treeLit;
uniform vec3 u_treeShade;
uniform vec3 u_hazeCol;
uniform vec3 u_farCol;
${NOISE}
void main() {
  float t = v_b.x;
  if (t < u_cut) discard;
  float slope = v_a.z;
  float alt = v_b.y;
  float hn = (alt - u_alt.x) / (u_alt.y - u_alt.x);
  vec2 w = v_b.zw;
  // Arêtes et combes ajoutées aux grands versants : le relief lointain n'est connu que tous les 60 m.
  float steep = smoothstep(4.0, 26.0, slope);
  vec2 sd = u_sunDir * 26.0;
  float carve = (ridged(w * 0.0021) - ridged((w - sd * 4.0) * 0.0021)) * mix(0.3, 1.5, u_back)
              + (ridged(w * 0.0065 + 9.0) - ridged((w - sd * 1.4) * 0.0065 + 9.0)) * mix(0.25, 0.8, u_back);
  // Au loin le relief connu est adouci : on lui rend du contraste.
  float lam = mix(v_a.x, (v_a.x - 0.5) * 1.35 + 0.47, u_back) + carve * steep;
  // Coups de pinceau : grandes variations douces de la lumière.
  float brush = fbm(w * 0.004) - 0.5;
  float l = lam * (1.0 - 0.9 * v_a.y) + brush * 0.08;
  // Neige : lumière chaude, terminateur net, ombres bleues (aérographe dans les dégradés).
  float sun = smoothstep(0.17, 0.26, l);
  vec3 inShade = mix(u_deep, u_shade, smoothstep(-0.05, 0.17, l + brush * 0.1));
  vec3 inSun = mix(u_mid, u_lit, smoothstep(0.3, 0.85, l));
  vec3 snow = mix(inShade, inSun, sun);
  // Fines traînées dans le sens de la pente (aérographe).
  snow *= 1.0 + (noise(w * 0.05) - 0.5) * 0.035;
  // Rochers : là où c'est trop raide pour la neige.
  float forest = v_a.w;
  // Au loin, seules les grandes parois ressortent : en taches larges, pas en mouchetis.
  float gate = mix(36.0, 39.0, u_back);
  float rock = smoothstep(gate, gate + 7.0, slope + (fbm(w * 0.02) - 0.5) * 8.0 * (1.0 - u_back) + (fbm(w * 0.0035 + 3.0) - 0.5) * 22.0 * u_back) * (1.0 - forest);
  rock *= mix(1.0, 0.75 * smoothstep(1500.0, 2100.0, alt), u_back);
  float strata = smoothstep(0.3, 0.7, fract(hn * 11.0 + fbm(w * 0.012) * 1.4));
  float gully = fbm(w * 0.035 + 3.0);
  vec3 rockc = mix(u_rockShade, u_rockLit, smoothstep(0.12, 0.5, l));
  rockc *= (0.8 + 0.25 * strata) * (0.78 + 0.4 * gully);
  // Vires et couloirs enneigés dans les rochers.
  float ledge = smoothstep(0.58, 0.66, fbm(w * 0.028 + 7.0)) * (1.0 - smoothstep(48.0, 62.0, slope));
  rock *= 1.0 - ledge * 0.9;
  vec3 col = mix(snow, rockc, rock);
  // Sous-bois : la neige entre les sapins est plus sombre.
  col = mix(col, col * vec3(0.66, 0.74, 0.78), forest * u_floor);
  // Montagnes autour : forêts d'après l'altitude et la pente (jusque vers 1 850 m), prés en fond de vallée.
  if (u_back > 0.5 && u_wild > 0.0) {
    float patchy = fbm(w * 0.0011 + 5.0) - 0.47;
    float band = (1.0 - smoothstep(1650.0, 1980.0, alt + patchy * 900.0 + (0.5 - v_a.x) * -260.0)) * smoothstep(5.0, 13.0, slope + patchy * 22.0) * (1.0 - rock);
    float crowns = noise(w * vec2(0.055, 0.04)) * 0.45 + noise(w * 0.13) * 0.25 + noise(w * 0.017 + 4.0) * 0.3;
    float cover = band * smoothstep(0.62 - 0.55 * band, 0.8 - 0.4 * band, crowns + 0.22);
    // Près de la zone, les arbres sont peints un par un : la teinte s'efface.
    cover *= 1.0 - smoothstep(0.05, 0.4, forest);
    vec3 wood = mix(u_treeShade, u_treeLit, clamp(l * 1.15 + (crowns - 0.5) * 1.1, 0.0, 1.0));
    col = mix(col, wood, cover * u_wild);
  }
  // Air bleuté : les plans s'éclaircissent l'un après l'autre jusqu'à l'horizon.
  float far = 1.0 - exp(-0.95 * max(0.0, t - 0.45));
  vec3 air = mix(u_hazeCol, u_farCol, smoothstep(1.2, 4.0, t));
  col = mix(col, air, u_haze * far * 0.95);
  // Brume posée au fond des vallées.
  float low = 1.0 - smoothstep(0.0, 1.0, (alt - u_alt.z + (noise(w * 0.0006) - 0.5) * 500.0) / 1050.0);
  col = mix(col, mix(air, vec3(1.0), 0.45), u_mist * low * smoothstep(0.9, 2.0, t) * 0.9);
  // Grain de la peinture.
  col += (hash(gl_FragCoord.xy) - 0.5) * 0.02;
  gl_FragColor = vec4(col, 1.0);
}`;

/** Profondeur codée en couleur (pour savoir ensuite ce qui est caché derrière les crêtes). */
export const FS_DEPTH = `
precision highp float;
varying vec4 v_a;
varying vec4 v_b;
uniform float u_cut;
void main() {
  if (v_b.x < u_cut) discard;
  vec3 enc = fract(gl_FragCoord.z * vec3(1.0, 255.0, 65025.0));
  enc -= enc.yzz * vec3(1.0 / 255.0, 1.0 / 255.0, 0.0);
  gl_FragColor = vec4(enc, 1.0);
}`;

/** Un sapin : un petit dessin répété, posé, agrandi et teinté par arbre. */
export const VS_TREE = `
precision highp float;
attribute vec3 a_shape;  // x (largeurs), y (hauteurs, vers le haut), partie (0 ombre, 1 soleil, 2 à l'ombre, 3 neige)
attribute vec4 a_tree;   // sur l'image (mètres dessinés), profondeur, largeur (m)
attribute vec2 a_vary;   // hauteur / largeur, teinte
uniform float u_side;    // 1 : soleil à gauche ; -1 : à droite
uniform vec2 u_alpha;    // ombre sur la neige, neige sur les branches
uniform float u_haze;
uniform vec3 u_treeLit;
uniform vec3 u_treeShade;
uniform vec3 u_shadow;
uniform vec3 u_lit;
uniform vec3 u_hazeCol;
varying vec4 v_col;
${PLACE}
void main() {
  float wpx = a_tree.w * u_frame.x;
  float hpx = a_shape.z < 0.5 ? wpx : wpx * a_vary.x;
  gl_Position = place(a_tree.xy, a_tree.z - 0.004, vec2(a_shape.x * u_side * wpx, -a_shape.y * hpx));
  vec3 c = a_shape.z < 0.5 ? u_shadow : a_shape.z < 1.5 ? u_treeLit : a_shape.z < 2.5 ? u_treeShade : u_lit;
  float alpha = a_shape.z < 0.5 ? u_alpha.x : a_shape.z > 2.5 ? u_alpha.y : 1.0;
  if (a_shape.z > 0.5 && a_shape.z < 2.5) c *= 0.85 + 0.3 * a_vary.y;
  float hz = u_haze * (1.0 - exp(-0.95 * max(0.0, a_tree.z - 0.45))) * 0.95;
  v_col = vec4(mix(c, u_hazeCol, hz), alpha);
}`;
export const FS_TREE = `
precision mediump float;
varying vec4 v_col;
void main() { gl_FragColor = v_col; }`;

/** Rectangle qui couvre l'image ; v_px : pixel de l'image entière (0, 0 en haut à gauche). */
export const VS_FULL = `
precision highp float;
attribute vec2 a_corner;
uniform vec2 u_size;
uniform vec2 u_origin;
varying vec2 v_px;
varying vec2 v_uv;
void main() {
  v_uv = a_corner;
  v_px = vec2(a_corner.x, 1.0 - a_corner.y) * u_size + u_origin;
  gl_Position = vec4(a_corner * 2.0 - 1.0, 1.0, 1.0);
}`;

/** Ciel à l'aérographe : bleu profond en haut, pâle vers l'horizon, voiles et nuages derrière les crêtes. */
export const FS_SKY = `
precision highp float;
varying vec2 v_px;
uniform vec4 u_sky;     // largeur de l'image, haut du relief, horizon, nuages
uniform float u_side;   // côté du soleil
uniform vec3 u_top;
uniform vec3 u_middle;
uniform vec3 u_low;
${NOISE}
void main() {
  vec2 p = v_px / u_sky.x;
  float y = clamp(v_px.y / u_sky.z, 0.0, 1.0);
  vec3 col = y < 0.5 ? mix(u_top, u_middle, smoothstep(0.0, 0.5, y)) : mix(u_middle, u_low, smoothstep(0.5, 1.0, y));
  // Lumière plus chaude du côté du soleil.
  float glow = smoothstep(1.1, 0.0, distance(p, vec2(u_side > 0.0 ? 0.0 : 1.0, u_sky.z / u_sky.x * 0.55)));
  col = mix(col, vec3(1.0, 0.98, 0.93), glow * 0.3);
  // Voiles étirés par le vent, puis gros nuages doux qui montent derrière les sommets.
  float warp = fbm(p * vec2(3.0, 9.0));
  float veil = smoothstep(0.42, 0.95, fbm(vec2(p.x * 2.6 + warp * 0.9, p.y * 17.0 - p.x * 2.2 + warp * 2.0)));
  col = mix(col, vec3(1.0), veil * u_sky.w * 0.62 * smoothstep(0.0, 0.35, y));
  float lift = (u_sky.y - v_px.y) / u_sky.x;
  vec2 q = vec2(p.x * 5.5, p.y * 11.0);
  float puff = fbm(q + fbm(q * 1.7) * 0.8) + 0.18 - max(0.0, lift) * 6.5;
  float body = smoothstep(0.52, 0.74, puff + (u_sky.w - 0.5) * 0.35) * smoothstep(0.0, 0.25, u_sky.w);
  float lightUp = smoothstep(0.0, 0.16, fbm(q + fbm(q * 1.7) * 0.8) - fbm(q + vec2(u_side * -0.22, -0.3) + fbm(q * 1.7) * 0.8) + 0.08);
  col = mix(col, mix(mix(u_low, u_middle, 0.35), vec3(1.0), 0.45 + 0.55 * lightUp), body * 0.92);
  col += (hash(gl_FragCoord.xy) - 0.5) * 0.012;
  gl_FragColor = vec4(col, 1.0);
}`;

/** Crêtes cernées d'un trait bleu sombre, là où un plan cache le suivant. */
export const FS_RIDGE = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform vec4 u_line;  // couleur, force
uniform vec2 u_depth;
float read(vec2 uv) {
  vec4 c = texture2D(u_tex, clamp(uv, vec2(0.0), vec2(1.0)));
  return c.a < 0.5 ? 2.0 : dot(c.rgb, vec3(1.0, 1.0 / 255.0, 1.0 / 65025.0));
}
void main() {
  float z = read(v_uv);
  if (z >= 1.5) discard;
  float up = read(v_uv + vec2(0.0, u_texel.y));
  float side = max(read(v_uv - vec2(u_texel.x, 0.0)), read(v_uv + vec2(u_texel.x, 0.0)));
  float gap = max(up, side) - z;
  if (gap < 0.012) discard;
  float t = u_depth.x + z * u_depth.y;
  float fade = 1.0 - 0.72 * smoothstep(0.9, 3.2, t);
  float a = up >= 1.5 ? 0.55 : min(0.5, 0.2 + gap * 6.0);
  gl_FragColor = vec4(u_line.rgb, a * u_line.a * fade);
}`;
