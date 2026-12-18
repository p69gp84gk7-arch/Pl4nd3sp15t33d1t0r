/**
 * Fenêtre « Mise à plat et impression » : photographie la vue (en 3D ou en 2D),
 * la déforme comme un plan des pistes peint (redresser la perspective, arrondir
 * l'horizon, tirer les points de la grille au doigt), puis l'enregistre en image
 * ou l'imprime sur la taille de papier choisie.
 */
import type { PlanMap } from '../map/planMap';
import { identityGrid, isValidGrid, presetGrid, warpPoint, type WarpGrid } from './warp';

/** Réglages de la mise à plat, enregistrés avec le projet. */
export interface FlatSettings {
  perspective: number;
  curve: number;
  cols: number;
  rows: number;
  /** Déplacements faits à la main, ajoutés à la déformation automatique (un par point). */
  offsets: [number, number][];
  title: string;
  paper: PaperId;
  quality: number;
  /** Caméra au moment de la photo : avec la grille, elle permettra de placer un point GPS sur le plan. */
  camera?: PlanMap['camera'];
}

export type PaperId = 'A4' | 'A3' | 'A2' | 'A1' | 'A0';
/** Dimensions des papiers en millimètres (portrait). */
export const PAPERS: Record<PaperId, [number, number]> = {
  A4: [210, 297],
  A3: [297, 420],
  A2: [420, 594],
  A1: [594, 841],
  A0: [841, 1189],
};

const GRIDS: [number, number][] = [
  [3, 3],
  [4, 3],
  [5, 4],
  [7, 5],
];

export const DEFAULT_FLAT: FlatSettings = {
  perspective: 0.5,
  curve: 0,
  cols: 5,
  rows: 4,
  offsets: [],
  title: '',
  paper: 'A3',
  quality: 2,
};

export function normalizeFlat(s: Partial<FlatSettings> | undefined): FlatSettings {
  const out = { ...DEFAULT_FLAT, ...(s ?? {}) };
  if (!GRIDS.some(([c, r]) => c === out.cols && r === out.rows)) {
    out.cols = DEFAULT_FLAT.cols;
    out.rows = DEFAULT_FLAT.rows;
  }
  if (out.offsets.length !== out.cols * out.rows) out.offsets = [];
  if (!(out.paper in PAPERS)) out.paper = DEFAULT_FLAT.paper;
  out.quality = Math.min(4, Math.max(1, Number(out.quality) || 2));
  return out;
}

/** La grille finale : déformation automatique + déplacements faits à la main. */
export function gridOf(s: FlatSettings): WarpGrid {
  const g = presetGrid(s.cols, s.rows, s.perspective, s.curve);
  if (s.offsets.length === g.points.length) g.points = g.points.map(([x, y], i) => [x + s.offsets[i][0], y + s.offsets[i][1]]);
  return isValidGrid(g) ? g : identityGrid(s.cols, s.rows);
}

// ---------- Dessin WebGL de l'image déformée ----------

const VS = `
attribute vec2 a_pos;
attribute vec2 a_uv;
varying vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos.x * 2.0 - 1.0, 1.0 - a_pos.y * 2.0, 0.0, 1.0);
}`;
const FS = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_tex;
void main() { gl_FragColor = texture2D(u_tex, v_uv); }`;

class WarpRenderer {
  readonly canvas = document.createElement('canvas');
  private gl: WebGLRenderingContext;
  private program: WebGLProgram;
  private buf: WebGLBuffer;
  private count = 0;

  constructor(image: HTMLCanvasElement) {
    const gl = this.canvas.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: false });
    if (!gl) throw new Error('Votre navigateur ne permet pas la déformation (WebGL indisponible).');
    this.gl = gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    this.program = p;
    this.buf = gl.createBuffer()!;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  }

  /** Maillage fin : chaque petit carré de l'image est déplacé selon la grille. */
  setGrid(grid: WarpGrid): void {
    const N = 48;
    const M = 36;
    const pos: number[][] = [];
    for (let j = 0; j <= M; j++)
      for (let i = 0; i <= N; i++) {
        const u = i / N;
        const v = j / M;
        pos.push([...warpPoint(grid, u, v), u, v]);
      }
    const data: number[] = [];
    const vtx = (i: number, j: number) => data.push(...pos[j * (N + 1) + i]);
    for (let j = 0; j < M; j++)
      for (let i = 0; i < N; i++) {
        vtx(i, j), vtx(i + 1, j), vtx(i, j + 1);
        vtx(i + 1, j), vtx(i + 1, j + 1), vtx(i, j + 1);
      }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    this.count = data.length / 4;
  }

  draw(width: number, height: number, background: string): void {
    const gl = this.gl;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    const n = Number.parseInt(background.slice(1), 16);
    gl.clearColor(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    const aPos = gl.getAttribLocation(this.program, 'a_pos');
    const aUv = gl.getAttribLocation(this.program, 'a_uv');
    gl.enableVertexAttribArray(aPos);
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
  }

  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

// ---------- La fenêtre ----------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...children);
  return e;
}

const ATTRIBUTION = 'Relief et arbres : LiDAR HD © IGN — Données des pistes : © contributeurs OpenStreetMap';

/**
 * Ouvre la fenêtre de mise à plat. Renvoie les réglages à enregistrer
 * quand on la ferme (ou null si la photo de la vue a échoué).
 */
export async function openFlatDialog(planMap: PlanMap, saved: Partial<FlatSettings> | undefined): Promise<FlatSettings | null> {
  let s = normalizeFlat(saved);
  const wait = el('div', { class: 'flat-wait' }, 'Préparation de la vue…');
  document.body.append(wait);
  let image: HTMLCanvasElement;
  try {
    image = await planMap.captureImage(s.quality, (m) => (wait.textContent = m));
  } catch {
    wait.remove();
    alert('Impossible de photographier la vue.');
    return null;
  }
  wait.remove();
  s.camera = planMap.camera;
  const background = '#ffffff';
  let renderer: WarpRenderer;
  try {
    renderer = new WarpRenderer(image);
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
    return null;
  }

  // --- Commandes ---
  const persp = el('input', { type: 'range', min: '0', max: '1', step: '0.05', 'aria-label': 'Redresser la perspective' });
  const curve = el('input', { type: 'range', min: '-1', max: '1', step: '0.05', 'aria-label': 'Arrondir l’horizon' });
  const gridSel = el('select', { 'aria-label': 'Points de la grille' });
  for (const [c, r] of GRIDS) gridSel.append(new Option(`${c} × ${r} points`, `${c}x${r}`));
  const showGrid = el('input', { type: 'checkbox' });
  showGrid.checked = true;
  const title = el('input', { type: 'text', placeholder: 'Titre imprimé en haut (facultatif)' });
  const paper = el('select', { 'aria-label': 'Papier' });
  for (const p of Object.keys(PAPERS)) paper.append(new Option(p, p));
  const reset = el('button', { type: 'button' }, '↺ Remettre à plat');
  const png = el('button', { type: 'button' }, '💾 Image (PNG)');
  const print = el('button', { type: 'button', class: 'primary' }, '🖨 Imprimer…');
  const close = el('button', { type: 'button' }, 'Fermer');
  const info = el(
    'p',
    { class: 'hint' },
    'Tirez les points jaunes pour déformer le plan à la main. Les positions GPS réelles restent connues : la déformation est enregistrée avec le projet.',
  );
  const row = (label: string, control: HTMLElement) => el('label', { class: 'flat-row' }, el('span', {}, label), control);
  const side = el(
    'div',
    { class: 'flat-side' },
    el('h2', {}, 'Mise à plat'),
    row('Redresser la perspective', persp),
    row('Arrondir l’horizon', curve),
    row('Grille', gridSel),
    el('label', { class: 'flat-check' }, showGrid, ' Afficher la grille'),
    reset,
    info,
    el('h2', {}, 'Impression'),
    title,
    row('Papier', paper),
    el('div', { class: 'flat-buttons' }, png, print),
    close,
  );
  const stage = el('div', { class: 'flat-stage' });
  const handles = el('canvas', { class: 'flat-handles' });
  stage.append(renderer.canvas, handles);
  const dialog = el('div', { class: 'flat-dialog', role: 'dialog', 'aria-label': 'Mise à plat et impression' }, stage, side);
  document.body.append(dialog);

  // --- Affichage ---
  let grid = gridOf(s);
  let view = { w: 0, h: 0, x: 0, y: 0 };
  const layout = () => {
    const box = stage.getBoundingClientRect();
    const k = Math.min(box.width / image.width, box.height / image.height);
    view = { w: Math.round(image.width * k), h: Math.round(image.height * k), x: 0, y: 0 };
    view.x = Math.round((box.width - view.w) / 2);
    view.y = Math.round((box.height - view.h) / 2);
    for (const c of [renderer.canvas, handles]) {
      c.style.width = `${view.w}px`;
      c.style.height = `${view.h}px`;
      c.style.left = `${view.x}px`;
      c.style.top = `${view.y}px`;
    }
    const dpr = window.devicePixelRatio || 1;
    handles.width = view.w * dpr;
    handles.height = view.h * dpr;
    redraw();
  };
  const redraw = () => {
    grid = gridOf(s);
    renderer.setGrid(grid);
    const dpr = window.devicePixelRatio || 1;
    renderer.draw(Math.round(view.w * dpr), Math.round(view.h * dpr), background);
    const ctx = handles.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);
    if (!showGrid.checked) return;
    ctx.strokeStyle = 'rgba(255, 212, 0, 0.8)';
    ctx.lineWidth = 1.5;
    // Lignes de la grille, suivant la déformation.
    for (let r = 0; r < s.rows; r++) {
      ctx.beginPath();
      for (let k = 0; k <= 40; k++) {
        const [x, y] = warpPoint(grid, k / 40, r / (s.rows - 1));
        if (k === 0) ctx.moveTo(x * view.w, y * view.h);
        else ctx.lineTo(x * view.w, y * view.h);
      }
      ctx.stroke();
    }
    for (let c = 0; c < s.cols; c++) {
      ctx.beginPath();
      for (let k = 0; k <= 40; k++) {
        const [x, y] = warpPoint(grid, c / (s.cols - 1), k / 40);
        if (k === 0) ctx.moveTo(x * view.w, y * view.h);
        else ctx.lineTo(x * view.w, y * view.h);
      }
      ctx.stroke();
    }
    for (const [x, y] of grid.points) {
      ctx.beginPath();
      ctx.arc(x * view.w, y * view.h, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd400';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#333';
      ctx.stroke();
    }
  };
  const syncControls = () => {
    persp.value = String(s.perspective);
    curve.value = String(s.curve);
    gridSel.value = `${s.cols}x${s.rows}`;
    title.value = s.title;
    paper.value = s.paper;
  };
  syncControls();

  persp.addEventListener('input', () => {
    s.perspective = Number(persp.value);
    redraw();
  });
  curve.addEventListener('input', () => {
    s.curve = Number(curve.value);
    redraw();
  });
  gridSel.addEventListener('change', () => {
    const [c, r] = gridSel.value.split('x').map(Number);
    s = { ...s, cols: c, rows: r, offsets: [] };
    redraw();
  });
  showGrid.addEventListener('change', redraw);
  title.addEventListener('input', () => (s.title = title.value));
  paper.addEventListener('change', () => (s.paper = paper.value as PaperId));
  reset.addEventListener('click', () => {
    s = { ...s, perspective: 0, curve: 0, offsets: [] };
    syncControls();
    redraw();
  });

  // --- Tirer les points au doigt ou à la souris ---
  let drag: { index: number; id: number } | undefined;
  handles.addEventListener('pointerdown', (e) => {
    if (!showGrid.checked) return;
    const r = handles.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    let best = -1;
    let bestD = 28;
    grid.points.forEach(([px, py], i) => {
      const d = Math.hypot(px * view.w - x, py * view.h - y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (best < 0) return;
    drag = { index: best, id: e.pointerId };
    handles.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  handles.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const r = handles.getBoundingClientRect();
    const x = (e.clientX - r.left) / view.w;
    const y = (e.clientY - r.top) / view.h;
    const base = presetGrid(s.cols, s.rows, s.perspective, s.curve).points[drag.index];
    if (s.offsets.length !== s.cols * s.rows) s.offsets = grid.points.map(() => [0, 0]);
    s.offsets[drag.index] = [x - base[0], y - base[1]];
    redraw();
  });
  const endDrag = () => (drag = undefined);
  handles.addEventListener('pointerup', endDrag);
  handles.addEventListener('pointercancel', endDrag);

  // --- Image en pleine définition ---
  const fullImage = (): Promise<Blob> =>
    new Promise((resolve, reject) => {
      renderer.setGrid(grid);
      renderer.draw(image.width, image.height, background);
      renderer.canvas.toBlob((b) => {
        layout(); // on revient à la taille de l'écran
        if (b) resolve(b);
        else reject(new Error('Image impossible à créer'));
      }, 'image/png');
    });

  png.addEventListener('click', async () => {
    const blob = await fullImage();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `plan-a-plat-${new Date().toISOString().slice(0, 10)}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });

  print.addEventListener('click', async () => {
    const blob = await fullImage();
    printImage(URL.createObjectURL(blob), s.title, s.paper, image.width >= image.height);
  });

  const onResize = () => layout();
  window.addEventListener('resize', onResize);
  requestAnimationFrame(layout);

  return new Promise((resolve) => {
    close.addEventListener('click', () => {
      window.removeEventListener('resize', onResize);
      dialog.remove();
      renderer.dispose();
      resolve(s);
    });
  });
}

/** Imprime une image sur une page de la taille choisie (le navigateur propose aussi « Enregistrer en PDF »). */
export function printImage(url: string, title: string, paperId: PaperId, landscape: boolean): void {
  const [w, h] = PAPERS[paperId];
  const [pw, ph] = landscape ? [h, w] : [w, h];
  const style = el('style', {}, `@page { size: ${pw}mm ${ph}mm; margin: 8mm; }`);
  const img = el('img', { src: url, alt: title || 'Plan des pistes' });
  const sheet = el(
    'div',
    { id: 'print-sheet' },
    ...(title ? [el('h1', {}, title)] : []),
    img,
    el('p', { class: 'print-credit' }, `${ATTRIBUTION} — ${new Date().toLocaleDateString('fr-FR')}`),
  );
  document.head.append(style);
  document.body.append(sheet);
  document.body.classList.add('printing');
  const cleanup = () => {
    sheet.remove();
    style.remove();
    document.body.classList.remove('printing');
    URL.revokeObjectURL(url);
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  const go = () => {
    window.print();
    // Certains navigateurs (iPad) n'envoient pas « afterprint » : on nettoie de toute façon.
    setTimeout(() => document.body.classList.contains('printing') && cleanup(), 60000);
  };
  if (img.complete) go();
  else img.addEventListener('load', go, { once: true });
}
