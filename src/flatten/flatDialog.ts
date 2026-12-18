/**
 * Fenêtre « Composer le plan » : on pose sur une page (portrait ou paysage)
 * une ou plusieurs vues de la carte, par exemple un secteur par versant, chacune
 * photographiée sous son meilleur angle. Chaque vue se déplace, tourne,
 * s'agrandit, se recadre, se déforme et se fond dans ses voisines, comme sur un
 * plan des pistes peint. On enregistre ensuite la page en image ou on l'imprime.
 */
import { dbDelete, dbGet, dbPut } from '../db';
import type { PlanMap } from '../map/planMap';
import { drawPage } from './compose';
import {
  GRIDS,
  newPiece,
  normalizeCompose,
  PAPERS,
  pageAspect,
  pagePixels,
  pageToPiece,
  pieceAt,
  pieceGrid,
  pieceToPage,
  type ComposeSettings,
  type PaperId,
  type Piece,
  type PieceCamera,
} from './page';
import { PieceRenderer } from './pieceRenderer';
import { presetGrid, warpPoint } from './warp';

export type { ComposeSettings } from './page';

/** Un cadrage enregistré que l'on peut photographier directement. */
export interface NamedCamera extends PieceCamera {
  name: string;
}

export interface ComposeOptions {
  /** Préfixe des photos enregistrées dans le navigateur (une par station). */
  storeKey: string;
  /** Cadrages enregistrés dans la section « Vue et ambiance ». */
  cadrages: NamedCamera[];
  /** Appelé avant chaque photo (ex. pour enlever la sélection de l'éditeur). */
  beforeCapture?: () => void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...children);
  return e;
}

const range = (min: number, max: number, step: number, label: string) =>
  el('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });

/** Finesse de l'image enregistrée ou imprimée (points par pouce). */
const OUTPUT_DPI = 150;

/**
 * Ouvre la fenêtre. Renvoie les réglages à enregistrer avec le projet quand on la ferme.
 */
export async function openFlatDialog(planMap: PlanMap, saved: unknown, opts: ComposeOptions): Promise<ComposeSettings> {
  const s = normalizeCompose(saved);
  let renderer: PieceRenderer;
  try {
    renderer = new PieceRenderer();
  } catch (err) {
    alert(err instanceof Error ? err.message : String(err));
    return s;
  }
  const sizes = new Map<string, [number, number]>();
  const previews = new Map<string, { key: string; canvas: HTMLCanvasElement }>();
  const removed = new Set<string>();
  const imageKey = (p: Piece) => `${opts.storeKey}/${p.id}`;

  const wait = el('div', { class: 'flat-wait' }, 'Préparation…');
  const say = (msg: string) => (wait.textContent = msg);

  // ---------- Photos des vues ----------

  /** Photographie la carte, depuis `camera` si donné (puis revient à la vue d'avant). */
  const photograph = async (camera?: PieceCamera): Promise<{ canvas: HTMLCanvasElement; camera: PieceCamera }> => {
    opts.beforeCapture?.();
    const before = planMap.camera;
    if (camera) planMap.showCamera(camera);
    try {
      const canvas = await planMap.captureImage(s.quality, say);
      return { canvas, camera: camera ?? before };
    } finally {
      if (camera) planMap.showCamera(before);
    }
  };

  const useImage = (p: Piece, image: HTMLCanvasElement | ImageBitmap) => {
    renderer.setImage(p.id, image);
    sizes.set(p.id, [image.width, image.height]);
    p.aspect = image.height / image.width;
    previews.delete(p.id);
  };

  const storeImage = (p: Piece, canvas: HTMLCanvasElement) =>
    canvas.toBlob((b) => b && void dbPut('images', imageKey(p), b), 'image/jpeg', 0.92);

  /** Ajoute une vue à partir d'une photo. */
  const addPiece = (name: string, shot: { canvas: HTMLCanvasElement; camera: PieceCamera }) => {
    const p = newPiece(name, shot.canvas.height / shot.canvas.width, pageAspect(s), s.pieces.length, shot.camera);
    useImage(p, shot.canvas);
    storeImage(p, shot.canvas);
    s.pieces.push(p);
    return p;
  };

  document.body.append(wait);
  // Photos enregistrées lors d'une composition précédente.
  for (const p of [...s.pieces]) {
    const blob = await dbGet<Blob>('images', imageKey(p));
    let ok = false;
    if (blob) {
      try {
        useImage(p, await createImageBitmap(blob));
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok && p.camera) {
      say(`Nouvelle photo de « ${p.name} »…`);
      try {
        const shot = await photograph(p.camera);
        useImage(p, shot.canvas);
        storeImage(p, shot.canvas);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) s.pieces.splice(s.pieces.indexOf(p), 1);
  }
  if (s.pieces.length === 0) {
    try {
      addPiece('Vue 1', await photograph());
    } catch {
      wait.remove();
      renderer.dispose();
      alert('Impossible de photographier la vue.');
      return s;
    }
  }
  wait.remove();

  // ---------- Commandes : la page ----------
  const paper = el('select', { 'aria-label': 'Papier' });
  for (const id of Object.keys(PAPERS)) paper.append(new Option(id, id));
  const portrait = el('input', { type: 'radio', name: 'compose-orient', value: 'portrait' });
  const landscape = el('input', { type: 'radio', name: 'compose-orient', value: 'landscape' });
  const background = el('input', { type: 'color', 'aria-label': 'Couleur du fond' });
  const title = el('input', { type: 'text', placeholder: 'Titre en haut de la page (facultatif)' });

  // ---------- Commandes : les vues ----------
  const pieceList = el('div', { class: 'compose-pieces' });
  const addBtn = el('button', { type: 'button' }, '＋ Ajouter une vue (secteur)');
  const addMenu = el('div', { class: 'compose-add', hidden: '' });

  // ---------- Commandes : la vue choisie ----------
  const name = el('input', { type: 'text', 'aria-label': 'Nom de la vue' });
  const size = range(0.1, 2.5, 0.01, 'Taille');
  const rotation = range(-180, 180, 1, 'Rotation');
  const rotationOut = el('output');
  const feather = range(0, 0.3, 0.01, 'Fondu des bords');
  const cropInputs = ['en haut', 'à droite', 'en bas', 'à gauche'].map((t) => ({ t, input: range(0, 0.45, 0.01, `Couper ${t}`) }));
  const persp = range(0, 1, 0.05, 'Redresser la perspective');
  const curve = range(-1, 1, 0.05, 'Arrondir l’horizon');
  const gridSel = el('select', { 'aria-label': 'Points de la grille' });
  for (const [c, r] of GRIDS) gridSel.append(new Option(`${c} × ${r} points`, `${c}x${r}`));
  const deform = el('input', { type: 'checkbox' });
  const flatten = el('button', { type: 'button' }, '↺ Enlever la déformation');
  const front = el('button', { type: 'button', title: 'Passer devant les autres vues' }, '⬆ Devant');
  const back = el('button', { type: 'button', title: 'Passer derrière les autres vues' }, '⬇ Derrière');
  const reshoot = el('button', { type: 'button', title: 'Reprendre la photo avec le même cadrage (après des modifications du plan)' }, '🔄 Nouvelle photo');
  const remove = el('button', { type: 'button' }, '🗑 Retirer');

  const png = el('button', { type: 'button' }, '💾 Image (PNG)');
  const print = el('button', { type: 'button', class: 'primary' }, '🖨 Imprimer…');
  const close = el('button', { type: 'button' }, 'Fermer');

  const row = (label: string, ...controls: HTMLElement[]) => el('label', { class: 'flat-row' }, el('span', {}, label), ...controls);
  const pieceBox = el(
    'div',
    { class: 'compose-piece' },
    row('Nom', name),
    row('Taille', size),
    el('label', { class: 'flat-row' }, el('span', {}, 'Rotation ', rotationOut), rotation),
    row('Fondu des bords', feather),
    el('details', {}, el('summary', {}, 'Recadrer (couper le ciel, un bord…)'), ...cropInputs.map(({ t, input }) => row(`Couper ${t}`, input))),
    el(
      'details',
      {},
      el('summary', {}, 'Déformer comme un plan peint'),
      row('Redresser la perspective', persp),
      row('Arrondir l’horizon', curve),
      row('Grille', gridSel),
      el('label', { class: 'flat-check' }, deform, ' Tirer les points jaunes à la main'),
      flatten,
    ),
    el('div', { class: 'flat-buttons' }, front, back),
    el('div', { class: 'flat-buttons' }, reshoot, remove),
  );

  const side = el(
    'div',
    { class: 'flat-side' },
    el('h2', {}, 'Page'),
    row('Papier', paper),
    el(
      'div',
      { class: 'compose-orient', role: 'radiogroup', 'aria-label': 'Orientation' },
      el('label', {}, portrait, ' ▯ Portrait'),
      el('label', {}, landscape, ' ▭ Paysage'),
    ),
    row('Titre', title),
    row('Fond', background),
    el('h2', {}, 'Vues'),
    el(
      'p',
      { class: 'hint' },
      'Une vue par secteur, chacune sous son meilleur angle. Touchez une vue pour la choisir, faites-la glisser pour la déplacer ; le rond bleu la tourne et l’agrandit (ou deux doigts).',
    ),
    pieceList,
    addBtn,
    addMenu,
    pieceBox,
    el('h2', {}, 'Enregistrer'),
    el('div', { class: 'flat-buttons' }, png, print),
    close,
  );
  const stage = el('div', { class: 'flat-stage' });
  const pageCanvas = el('canvas', { class: 'compose-page' });
  const overlay = el('canvas', { class: 'flat-handles' });
  stage.append(pageCanvas, overlay);
  const dialog = el('div', { class: 'flat-dialog', role: 'dialog', 'aria-label': 'Composer le plan' }, stage, side);
  document.body.append(dialog);

  // ---------- Affichage ----------
  let selected: Piece | undefined = s.pieces[s.pieces.length - 1];
  let view = { w: 0, h: 0, k: 0 };

  /** Image déformée d'une vue, à la taille de l'écran (gardée tant que rien ne change). */
  const previewOf = (p: Piece): HTMLCanvasElement | null => {
    const dpr = window.devicePixelRatio || 1;
    const [iw] = sizes.get(p.id) ?? [0, 0];
    const w = Math.min(iw || 1, 2048, Math.max(64, Math.round((p.width * view.k * dpr) / 64) * 64));
    const h = Math.round(w * p.aspect);
    const key = JSON.stringify([w, h, p.perspective, p.curve, p.cols, p.rows, p.offsets, p.crop, p.feather]);
    const cached = previews.get(p.id);
    if (cached?.key === key) return cached.canvas;
    const canvas = renderer.render(p, w, h);
    if (canvas) previews.set(p.id, { key, canvas });
    return canvas;
  };

  const layout = () => {
    const box = stage.getBoundingClientRect();
    const aspect = pageAspect(s);
    const k = Math.min((box.width - 16) / 1, (box.height - 16) / aspect);
    view = { w: Math.round(k), h: Math.round(k * aspect), k };
    const dpr = window.devicePixelRatio || 1;
    for (const c of [pageCanvas, overlay]) {
      c.style.width = `${view.w}px`;
      c.style.height = `${view.h}px`;
      c.style.left = `${Math.round((box.width - view.w) / 2)}px`;
      c.style.top = `${Math.round((box.height - view.h) / 2)}px`;
      c.width = Math.round(view.w * dpr);
      c.height = Math.round(view.h * dpr);
    }
    redraw();
  };

  const redraw = () => {
    const dpr = window.devicePixelRatio || 1;
    const ctx = pageCanvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPage(ctx, s, { scale: view.k, imageOf: previewOf });
    drawOverlay();
  };

  /** Contour de la vue choisie, rond de rotation, grille de déformation. */
  const drawOverlay = () => {
    const dpr = window.devicePixelRatio || 1;
    const ctx = overlay.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);
    const p = selected;
    if (!p) return;
    const k = view.k;
    const toScreen = (u: number, v: number) => pieceToPage(p, u, v).map((c) => c * k) as [number, number];
    const [top, right, bottom, left] = p.crop;
    const corners = [toScreen(left, top), toScreen(1 - right, top), toScreen(1 - right, 1 - bottom), toScreen(left, 1 - bottom)];
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#1f6fd1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    // Rond de rotation / taille, au coin en bas à droite.
    const [hx, hy] = corners[2];
    ctx.beginPath();
    ctx.arc(hx, hy, 13, 0, Math.PI * 2);
    ctx.fillStyle = '#1f6fd1';
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('↻', hx, hy + 1);
    if (!deform.checked) return;
    const grid = pieceGrid(p);
    ctx.strokeStyle = 'rgba(255, 212, 0, 0.85)';
    ctx.lineWidth = 1.5;
    const line = (f: (t: number) => [number, number]) => {
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const [u, v] = f(i / 40);
        const [x, y] = toScreen(...warpPoint(grid, u, v));
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    };
    for (let r = 0; r < p.rows; r++) line((t) => [t, r / (p.rows - 1)]);
    for (let c = 0; c < p.cols; c++) line((t) => [c / (p.cols - 1), t]);
    for (const [gx, gy] of grid.points) {
      const [x, y] = toScreen(gx, gy);
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd400';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#333';
      ctx.stroke();
    }
  };

  // ---------- Panneau ----------
  const renderList = () => {
    pieceList.replaceChildren(
      ...[...s.pieces].reverse().map((p) => {
        const b = el('button', { type: 'button', class: p === selected ? 'active' : '' }, p.name);
        b.addEventListener('click', () => select(p));
        return b;
      }),
    );
    addMenu.replaceChildren();
    const shoot = el('button', { type: 'button' }, '📸 Régler la carte puis photographier…');
    shoot.addEventListener('click', () => void addFromMap());
    addMenu.append(shoot);
    for (const c of opts.cadrages) {
      const b = el('button', { type: 'button' }, `${c.view3d ? '⛰' : '🗺'} ${c.name}`);
      b.title = 'Photographier ce cadrage enregistré';
      b.addEventListener('click', () => void addFromCamera(c.name, c));
      addMenu.append(b);
    }
    if (opts.cadrages.length === 0) {
      addMenu.append(el('p', { class: 'hint' }, 'Astuce : les cadrages enregistrés (section « Vue et ambiance ») apparaissent ici.'));
    }
  };

  const syncPage = () => {
    paper.value = s.paper;
    portrait.checked = !s.landscape;
    landscape.checked = s.landscape;
    background.value = s.background;
    title.value = s.title;
  };

  const syncPiece = () => {
    pieceBox.hidden = !selected;
    const p = selected;
    if (!p) return;
    name.value = p.name;
    size.value = String(p.width);
    rotation.value = String(Math.round(p.rotation));
    rotationOut.textContent = `${Math.round(p.rotation)}°`;
    feather.value = String(p.feather);
    cropInputs.forEach(({ input }, i) => (input.value = String(p.crop[i])));
    persp.value = String(p.perspective);
    curve.value = String(p.curve);
    gridSel.value = `${p.cols}x${p.rows}`;
  };

  const select = (p: Piece | undefined) => {
    selected = p;
    renderList();
    syncPiece();
    drawOverlay();
  };

  /** Change la vue choisie, puis redessine. */
  const edit = (fn: (p: Piece) => void) => {
    if (!selected) return;
    fn(selected);
    redraw();
  };

  paper.addEventListener('change', () => {
    s.paper = paper.value as PaperId;
    layout();
  });
  const onOrient = () => {
    const before = pageAspect(s);
    s.landscape = landscape.checked;
    // Les vues gardent leur place relative sur la page.
    const k = pageAspect(s) / before;
    for (const p of s.pieces) p.y *= k;
    layout();
  };
  portrait.addEventListener('change', onOrient);
  landscape.addEventListener('change', onOrient);
  background.addEventListener('input', () => {
    s.background = background.value;
    redraw();
  });
  title.addEventListener('input', () => {
    s.title = title.value;
    redraw();
  });
  name.addEventListener('input', () => {
    if (selected) selected.name = name.value || 'Vue';
    renderList();
  });
  size.addEventListener('input', () => edit((p) => (p.width = Number(size.value))));
  rotation.addEventListener('input', () =>
    edit((p) => {
      p.rotation = Number(rotation.value);
      rotationOut.textContent = `${Math.round(p.rotation)}°`;
    }),
  );
  feather.addEventListener('input', () => edit((p) => (p.feather = Number(feather.value))));
  cropInputs.forEach(({ input }, i) => input.addEventListener('input', () => edit((p) => (p.crop[i] = Number(input.value)))));
  persp.addEventListener('input', () => edit((p) => (p.perspective = Number(persp.value))));
  curve.addEventListener('input', () => edit((p) => (p.curve = Number(curve.value))));
  gridSel.addEventListener('change', () =>
    edit((p) => {
      [p.cols, p.rows] = gridSel.value.split('x').map(Number);
      p.offsets = [];
    }),
  );
  deform.addEventListener('change', drawOverlay);
  flatten.addEventListener('click', () => {
    edit((p) => {
      p.perspective = 0;
      p.curve = 0;
      p.offsets = [];
    });
    syncPiece();
  });
  front.addEventListener('click', () => {
    if (!selected) return;
    s.pieces.splice(s.pieces.indexOf(selected), 1);
    s.pieces.push(selected);
    renderList();
    redraw();
  });
  back.addEventListener('click', () => {
    if (!selected) return;
    s.pieces.splice(s.pieces.indexOf(selected), 1);
    s.pieces.unshift(selected);
    renderList();
    redraw();
  });
  remove.addEventListener('click', () => {
    const p = selected;
    if (!p || !confirm(`Retirer la vue « ${p.name} » de la page ?`)) return;
    s.pieces.splice(s.pieces.indexOf(p), 1);
    renderer.drop(p.id);
    previews.delete(p.id);
    removed.add(p.id);
    select(s.pieces[s.pieces.length - 1]);
    redraw();
  });
  reshoot.addEventListener('click', async () => {
    const p = selected;
    if (!p?.camera) return;
    document.body.append(wait);
    try {
      const shot = await photograph(p.camera);
      useImage(p, shot.canvas);
      storeImage(p, shot.canvas);
    } catch {
      alert('Impossible de reprendre la photo.');
    } finally {
      wait.remove();
    }
    redraw();
  });
  addBtn.addEventListener('click', () => (addMenu.hidden = !addMenu.hidden));

  /** Photographie un cadrage enregistré et l'ajoute à la page. */
  const addFromCamera = async (label: string, camera: PieceCamera) => {
    addMenu.hidden = true;
    document.body.append(wait);
    try {
      select(addPiece(label, await photograph(camera)));
    } catch {
      alert('Impossible de photographier ce cadrage.');
    } finally {
      wait.remove();
    }
    redraw();
  };

  /** On cache la fenêtre le temps de régler la carte, puis on photographie. */
  const addFromMap = async () => {
    addMenu.hidden = true;
    dialog.hidden = true;
    const shootBtn = el('button', { type: 'button', class: 'primary' }, '📸 Photographier');
    const cancel = el('button', { type: 'button' }, 'Annuler');
    const bar = el(
      'div',
      { class: 'compose-bar' },
      el('span', {}, 'Réglez la carte sur le secteur (déplacer, tourner, incliner), puis :'),
      shootBtn,
      cancel,
    );
    document.body.append(bar);
    const go = await new Promise<boolean>((resolve) => {
      shootBtn.addEventListener('click', () => resolve(true));
      cancel.addEventListener('click', () => resolve(false));
    });
    bar.remove();
    if (go) {
      document.body.append(wait);
      try {
        select(addPiece(`Vue ${s.pieces.length + 1}`, await photograph()));
      } catch {
        alert('Impossible de photographier la vue.');
      } finally {
        wait.remove();
      }
    }
    dialog.hidden = false;
    layout();
  };

  // ---------- Au doigt ou à la souris ----------
  type Drag =
    | { mode: 'move'; start: [number, number]; from: [number, number] }
    | { mode: 'turn'; dist: number; angle: number; width: number; rotation: number }
    | { mode: 'grid'; index: number }
    | { mode: 'pinch'; dist: number; angle: number; width: number; rotation: number; mid: [number, number]; from: [number, number] };
  let drag: Drag | undefined;
  const pointers = new Map<number, [number, number]>();
  const pagePoint = (e: PointerEvent): [number, number] => {
    const r = overlay.getBoundingClientRect();
    return [(e.clientX - r.left) / view.k, (e.clientY - r.top) / view.k];
  };
  const near = (a: [number, number], b: [number, number], px: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) * view.k < px;

  overlay.addEventListener('pointerdown', (e) => {
    const pt = pagePoint(e);
    pointers.set(e.pointerId, pt);
    overlay.setPointerCapture(e.pointerId);
    e.preventDefault();
    const p = selected;
    if (pointers.size === 2 && p) {
      const [a, b] = [...pointers.values()];
      drag = {
        mode: 'pinch',
        dist: Math.hypot(b[0] - a[0], b[1] - a[1]),
        angle: Math.atan2(b[1] - a[1], b[0] - a[0]),
        width: p.width,
        rotation: p.rotation,
        mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
        from: [p.x, p.y],
      };
      return;
    }
    if (pointers.size > 1) return;
    if (p && deform.checked) {
      const grid = pieceGrid(p);
      const index = grid.points.findIndex(([gx, gy]) => near(pieceToPage(p, gx, gy), pt, 22));
      if (index >= 0) {
        drag = { mode: 'grid', index };
        return;
      }
    }
    if (p && near(pieceToPage(p, 1 - p.crop[1], 1 - p.crop[2]), pt, 24)) {
      drag = {
        mode: 'turn',
        dist: Math.hypot(pt[0] - p.x, pt[1] - p.y),
        angle: Math.atan2(pt[1] - p.y, pt[0] - p.x),
        width: p.width,
        rotation: p.rotation,
      };
      return;
    }
    const i = pieceAt(s.pieces, pt[0], pt[1]);
    const hit = i >= 0 ? s.pieces[i] : undefined;
    if (hit !== selected) select(hit);
    if (hit) drag = { mode: 'move', start: pt, from: [hit.x, hit.y] };
  });

  overlay.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const pt = pagePoint(e);
    pointers.set(e.pointerId, pt);
    const p = selected;
    if (!drag || !p) return;
    if (drag.mode === 'move') {
      p.x = drag.from[0] + pt[0] - drag.start[0];
      p.y = drag.from[1] + pt[1] - drag.start[1];
    } else if (drag.mode === 'turn') {
      const d = Math.hypot(pt[0] - p.x, pt[1] - p.y);
      const a = Math.atan2(pt[1] - p.y, pt[0] - p.x);
      p.width = Math.min(2.5, Math.max(0.1, (drag.width * d) / Math.max(drag.dist, 1e-6)));
      p.rotation = normalizeAngle(drag.rotation + ((a - drag.angle) * 180) / Math.PI);
    } else if (drag.mode === 'pinch') {
      if (pointers.size < 2) return;
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      p.width = Math.min(2.5, Math.max(0.1, (drag.width * d) / Math.max(drag.dist, 1e-6)));
      p.rotation = normalizeAngle(drag.rotation + ((ang - drag.angle) * 180) / Math.PI);
      p.x = drag.from[0] + (a[0] + b[0]) / 2 - drag.mid[0];
      p.y = drag.from[1] + (a[1] + b[1]) / 2 - drag.mid[1];
    } else if (drag.mode === 'grid') {
      const [u, v] = pageToPiece(p, pt[0], pt[1]);
      const base = presetGrid(p.cols, p.rows, p.perspective, p.curve).points[drag.index];
      if (p.offsets.length !== p.cols * p.rows) p.offsets = Array.from({ length: p.cols * p.rows }, () => [0, 0] as [number, number]);
      p.offsets[drag.index] = [u - base[0], v - base[1]];
    }
    redraw();
  });
  const endPointer = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size === 0 && drag) {
      drag = undefined;
      syncPiece();
    }
  };
  overlay.addEventListener('pointerup', endPointer);
  overlay.addEventListener('pointercancel', endPointer);

  // ---------- Image finale ----------
  /** Dessine toute la page en pleine définition. */
  const fullPage = (): HTMLCanvasElement => {
    const [w, h] = pagePixels(s, OUTPUT_DPI);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const full = new Map<string, HTMLCanvasElement | null>();
    const imageOf = (p: Piece) => {
      if (!full.has(p.id)) {
        // Jamais plus fin que la photo elle-même.
        const [iw] = sizes.get(p.id) ?? [1, 1];
        const pw = Math.min(iw, renderer.maxSize, Math.ceil(p.width * w));
        full.set(p.id, renderer.render(p, pw, pw * p.aspect));
      }
      return full.get(p.id);
    };
    drawPage(canvas.getContext('2d')!, s, { scale: w, imageOf });
    return canvas;
  };
  const toBlob = (c: HTMLCanvasElement) =>
    new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Image impossible à créer'))), 'image/png'));

  png.addEventListener('click', async () => {
    const blob = await toBlob(fullPage());
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `plan-compose-${new Date().toISOString().slice(0, 10)}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  print.addEventListener('click', async () => {
    const blob = await toBlob(fullPage());
    printImage(URL.createObjectURL(blob), s.paper, s.landscape, s.title);
  });

  syncPage();
  renderList();
  syncPiece();
  const onResize = () => layout();
  window.addEventListener('resize', onResize);
  requestAnimationFrame(layout);

  return new Promise((resolve) => {
    close.addEventListener('click', () => {
      window.removeEventListener('resize', onResize);
      dialog.remove();
      renderer.dispose();
      for (const id of removed) void dbDelete('images', `${opts.storeKey}/${id}`);
      resolve(s);
    });
  });
}

const normalizeAngle = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** Imprime l'image de la page sur le papier choisi (le navigateur propose aussi « Enregistrer en PDF »). */
export function printImage(url: string, paperId: PaperId, landscape: boolean, alt: string): void {
  const [w, h] = PAPERS[paperId];
  const [pw, ph] = landscape ? [h, w] : [w, h];
  const style = el('style', {}, `@page { size: ${pw}mm ${ph}mm; margin: 5mm; }`);
  const img = el('img', { src: url, alt: alt || 'Plan des pistes' });
  const sheet = el('div', { id: 'print-sheet' }, img);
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

