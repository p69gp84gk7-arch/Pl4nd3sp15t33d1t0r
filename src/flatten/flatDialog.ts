/**
 * Fenêtre « Composer le plan » : on pose sur une page (portrait ou paysage)
 * une ou plusieurs vues de la carte, par exemple un secteur par versant, chacune
 * photographiée sous son meilleur angle. Chaque vue se déplace, tourne,
 * s'agrandit, se recadre, se déforme et se fond dans ses voisines, comme sur un
 * plan des pistes peint. On enregistre ensuite la page en image ou on l'imprime.
 */
import { dbDelete, dbGet, dbPut } from '../db';
import { drawGlyph, icon } from '../ui/glyphs';
import type { PlanMap } from '../map/planMap';
import { drawPage, titleHit, type LegendEntry } from './compose';
import { CALQUES, type CalqueId } from '../map/calques';
import { buildPdf, MM_TO_PT, pdfPixels, safeDpi, tiles, type PdfImage } from './pdf';
import {
  CUSTOM_MAX,
  CUSTOM_MIN,
  DEFAULT_FRAME,
  GRIDS,
  LEGEND_PLACES,
  newInset,
  newPiece,
  normalizeCompose,
  PAPER_LABELS,
  pageAspect,
  pageMillimetres,
  pagePixels,
  pageToPiece,
  pieceAt,
  pieceGrid,
  pieceToPage,
  type ComposeSettings,
  type LegendPlace,
  type PaperId,
  type Piece,
  type PieceCamera,
} from './page';
import { PieceRenderer } from './pieceRenderer';
import { LngLat } from 'maplibre-gl';
import { presetGrid, warpPoint } from './warp';
import { orderAcross, panoramaLayout, type SectorBox, splitDomain, viewBox } from './sectorsPreset';
import { openPanoramaDialog, renderPanorama, type PanoramaSource } from '../panorama/panoramaDialog';
import type { PanoramaSettings } from '../panorama/projection';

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
  /** Les éléments affichés sur le plan, pour la légende de la page. */
  legend?: () => LegendEntry[];
  /** Secteurs dessinés sur le plan, et emprise du domaine (pour « Plan des secteurs »). */
  sectors?: () => SectorBox[];
  domain?: SectorBox['bbox'] | undefined;
  /** Relief, pistes et forêts pour peindre un panorama (absent : pas de panorama). */
  panorama?: PanoramaSource;
  /** La vue réglée dans l'onglet « Perspective », proposée telle quelle. */
  perspective?: PanoramaSettings;
  /** Poser tout de suite la perspective sur la page (bouton « Mettre en page » de l'onglet). */
  addPerspective?: boolean;
  /** Appelé (au plus une fois par seconde) quand la composition change, pour l'enregistrer sans attendre la fermeture. */
  onChange?: (s: ComposeSettings) => void;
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

  /** Ajoute une vue (ou un encart) à partir d'une photo. */
  const addPiece = (name: string, shot: { canvas: HTMLCanvasElement; camera?: PieceCamera }, inset = false) => {
    const make = inset ? newInset : newPiece;
    const p = make(name, shot.canvas.height / shot.canvas.width, pageAspect(s), s.pieces.length, shot.camera);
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
    if (!ok && p.panorama && opts.panorama) {
      say(`Nouveau panorama « ${p.name} »…`);
      try {
        const canvas = await renderPanorama(opts.panorama, p.panorama, say);
        useImage(p, canvas);
        storeImage(p, canvas);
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
  // Page vide : on commence par une photo de la carte (sauf si l'on vient poser la perspective).
  if (s.pieces.length === 0 && !(opts.addPerspective && opts.perspective && opts.panorama)) {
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
  const row = (label: string, ...controls: HTMLElement[]) => el('label', { class: 'flat-row' }, el('span', {}, label), ...controls);
  const paper = el('select', { 'aria-label': 'Papier' });
  for (const [id, label] of Object.entries(PAPER_LABELS)) paper.append(new Option(label, id));
  const customW = el('input', { type: 'number', min: String(CUSTOM_MIN), max: String(CUSTOM_MAX), step: '10', 'aria-label': 'Largeur en millimètres' });
  const customH = el('input', { type: 'number', min: String(CUSTOM_MIN), max: String(CUSTOM_MAX), step: '10', 'aria-label': 'Hauteur en millimètres' });
  const customRow = el('div', { class: 'compose-custom' }, customW, el('span', {}, '×'), customH, el('span', {}, 'mm'));
  const legendPlace = el('select', { 'aria-label': 'Légende' });
  for (const [id, label] of Object.entries(LEGEND_PLACES)) legendPlace.append(new Option(label, id));
  const legendScale = range(0.5, 3, 0.05, 'Taille de la légende');
  const portrait = el('input', { type: 'radio', name: 'compose-orient', value: 'portrait' });
  const landscape = el('input', { type: 'radio', name: 'compose-orient', value: 'landscape' });
  const background = el('input', { type: 'color', 'aria-label': 'Couleur du fond' });
  const title = el('input', { type: 'text', placeholder: 'Titre en haut de la page (facultatif)' });
  const titleSize = range(0.4, 3, 0.05, 'Taille du titre');
  const titleHome = el('button', { type: 'button', title: 'Le titre revient en haut, au milieu' }, icon('rotate-ccw'), 'Titre en haut au milieu');
  const legendList = el('div', { class: 'compose-legend-list' });
  // Ce qui est dessiné sur le plan (les mêmes cases que « Calques » dans l'éditeur).
  const shownList = el('div', { class: 'compose-shown' });
  const reshootAll = el(
    'button',
    { type: 'button', title: 'Reprendre toutes les photos (et repeindre les panoramas) avec ce qui est coché' },
    icon('camera'),
    'Mettre à jour toutes les vues',
  );

  // ---------- Commandes : les vues ----------
  const pieceList = el('div', { class: 'compose-pieces' });
  const addBtn = el('button', { type: 'button' }, '＋ Ajouter une vue (secteur)');
  const addInsetBtn = el('button', { type: 'button' }, '＋ Ajouter un encart (zoom)');
  /** Ce que le menu d'ajout va créer : une vue ordinaire ou un encart. */
  let adding: 'view' | 'inset' = 'view';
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
  const flatten = el('button', { type: 'button' }, icon('rotate-ccw'), 'Enlever la déformation');
  const front = el('button', { type: 'button', title: 'Passer devant les autres vues' }, icon('arrow-up-to-line'), 'Devant');
  const back = el('button', { type: 'button', title: 'Passer derrière les autres vues' }, icon('arrow-down-to-line'), 'Derrière');
  const reshoot = el('button', { type: 'button', title: 'Reprendre la photo avec le même cadrage (après des modifications du plan)' }, icon('camera'), 'Nouvelle photo');
  const remove = el('button', { type: 'button' }, icon('trash'), 'Retirer');
  const panoEdit = el('button', { type: 'button', title: 'Changer le regard, le relief, le soleil… de ce panorama' }, icon('mountain-snow'), 'Régler le panorama…');
  const framed = el('input', { type: 'checkbox' });
  const frameShape = el('select', { 'aria-label': 'Forme de l’encart' });
  for (const [id, label] of [
    ['round', 'Coins arrondis'],
    ['rect', 'Rectangle'],
    ['circle', 'Rond (médaillon)'],
  ])
    frameShape.append(new Option(label, id));
  const frameColor = el('input', { type: 'color', 'aria-label': 'Couleur du cadre' });
  const frameWidth = range(0, 0.012, 0.0005, 'Épaisseur du cadre');
  const frameLabel = el('input', { type: 'text', placeholder: 'Étiquette (ex. Front de neige)' });
  const frameBox = el('div', { class: 'compose-frame' }, row('Forme', frameShape), row('Couleur', frameColor), row('Épaisseur', frameWidth), row('Étiquette', frameLabel));
  const frameDetails = el(
    'details',
    { class: 'compose-frame-details' },
    el('summary', {}, 'Encart (cadre, forme, étiquette)'),
    el('label', { class: 'flat-check' }, framed, ' Encadrer cette vue (encart)'),
    frameBox,
  );

  const quality = el('select', { 'aria-label': 'Finesse des photos' });
  for (const [v, label] of [
    ['1', 'Normale (rapide)'],
    ['2', 'Fine'],
    ['3', 'Très fine (lent)'],
    ['4', 'Maximale (très lent)'],
  ])
    quality.append(new Option(label, v));
  const dpi = el('select', { 'aria-label': 'Finesse du PDF' });
  for (const [v, label] of [
    ['72', '72 ppp — brouillon, panneau vu de loin'],
    ['100', '100 ppp — grand panneau'],
    ['150', '150 ppp — affiche (conseillé)'],
    ['200', '200 ppp — fin'],
    ['300', '300 ppp — imprimerie'],
  ])
    dpi.append(new Option(label, v));
  const pdfInfo = el('p', { class: 'hint' });
  const pdf = el('button', { type: 'button', class: 'primary' }, icon('file-text'), 'PDF haute définition');
  const png = el('button', { type: 'button' }, icon('image-down'), 'Image (PNG)');
  const print = el('button', { type: 'button' }, icon('printer'), 'Imprimer…');
  const close = el('button', { type: 'button' }, 'Fermer');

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
    frameDetails,
    el('div', { class: 'flat-buttons' }, front, back),
    el('div', { class: 'flat-buttons' }, panoEdit),
    el('div', { class: 'flat-buttons' }, reshoot, remove),
  );

  const side = el(
    'div',
    { class: 'flat-side' },
    el('h2', {}, 'Page'),
    row('Papier', paper),
    customRow,
    el(
      'div',
      { class: 'compose-orient', role: 'radiogroup', 'aria-label': 'Orientation' },
      el('label', {}, portrait, icon('rect-v'), 'Portrait'),
      el('label', {}, landscape, icon('rect-h'), 'Paysage'),
    ),
    row('Titre', title),
    row('Taille du titre', titleSize),
    el('p', { class: 'hint' }, 'Glissez le titre sur la page pour le placer où vous voulez.'),
    titleHome,
    row('Fond', background),
    row('Légende', legendPlace),
    row('Taille de la légende', legendScale),
    el('details', { class: 'compose-legend' }, el('summary', {}, 'Lignes de la légende'), legendList),
    el(
      'details',
      { class: 'compose-shown-box' },
      el('summary', {}, 'Ce qui est affiché sur le plan'),
      el('p', { class: 'hint' }, 'Les vues gardent leur photo : après un changement, « Mettre à jour toutes les vues ». Une vue en perspective suit ses propres choix (onglet Perspective, « Ce qui est affiché »).'),
      shownList,
      reshootAll,
    ),
    el('h2', {}, 'Vues'),
    el(
      'p',
      { class: 'hint' },
      'Une vue par secteur, chacune sous son meilleur angle. Touchez une vue pour la choisir, faites-la glisser pour la déplacer ; le rond bleu la tourne et l’agrandit (ou deux doigts).',
    ),
    pieceList,
    el('div', { class: 'flat-buttons' }, addBtn, addInsetBtn),
    addMenu,
    row('Finesse des prochaines photos', quality),
    pieceBox,
    el('h2', {}, 'Enregistrer'),
    row('Finesse du PDF', dpi),
    pdfInfo,
    pdf,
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
  let legendEntries = opts.legend?.() ?? [];
  /** Une case par ligne de la légende (décochée : la ligne n'est pas écrite). */
  const renderLegendList = () => {
    legendList.replaceChildren();
    if (!legendEntries.length) {
      legendList.append(el('p', { class: 'hint' }, 'Rien à mettre dans la légende pour l’instant.'));
      return;
    }
    for (const e of legendEntries) {
      const c = el('input', { type: 'checkbox' });
      c.checked = !s.legendHidden.includes(e.label);
      c.addEventListener('change', () => {
        s.legendHidden = c.checked ? s.legendHidden.filter((l) => l !== e.label) : [...s.legendHidden, e.label];
        redraw();
      });
      const sw = el('i', { class: 'compose-swatch' });
      sw.style.background = e.color ?? '#888';
      if (e.dashed) sw.classList.add('dashed');
      legendList.append(el('label', { class: 'flat-check' }, c, sw, ' ', e.label));
    }
  };
  const SHOWN: CalqueId[] = ['pistes', 'activities', 'lifts', 'labels', 'equipment', 'fun', 'pois', 'orienteering', 'skiArea', 'buildings', 'forest', 'rock', 'water', 'roads', 'paths', 'peaks'];
  const renderShownList = () => {
    shownList.replaceChildren();
    for (const id of SHOWN) {
      const c = CALQUES.find((x) => x.id === id);
      if (!c) continue;
      const box = el('input', { type: 'checkbox' });
      box.checked = planMap.isVisible(id);
      box.addEventListener('change', () => {
        planMap.setVisible(id, box.checked);
        legendEntries = opts.legend?.() ?? [];
        renderLegendList();
        redraw();
      });
      shownList.append(el('label', { class: 'flat-check' }, box, ' ', c.label));
    }
  };
  renderLegendList();
  renderShownList();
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

  // Chaque changement de la page est enregistré sans attendre la fermeture de la fenêtre.
  let lastSent = JSON.stringify(s);
  let notifyTimer: number | undefined;
  const notify = () => {
    if (!opts.onChange) return;
    window.clearTimeout(notifyTimer);
    notifyTimer = window.setTimeout(() => {
      const now = JSON.stringify(s);
      if (now === lastSent) return;
      lastSent = now;
      opts.onChange?.(JSON.parse(now) as ComposeSettings);
    }, 1000);
  };

  const redraw = () => {
    notify();
    const dpr = window.devicePixelRatio || 1;
    const ctx = pageCanvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawPage(ctx, s, { scale: view.k, imageOf: previewOf, legend: legendEntries });
    drawOverlay();
  };

  /** Contour de la vue choisie, rond de rotation, grille de déformation. */
  const drawOverlay = () => {
    notify();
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
    drawGlyph(ctx, 'i:rotate-cw', hx, hy, 15, '#fff', 2.6);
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
        const b = el('button', { type: 'button', class: p === selected ? 'active' : '' }, ...(p.frame ? [icon('search')] : []), p.name);
        b.addEventListener('click', () => select(p));
        return b;
      }),
    );
    addMenu.replaceChildren();
    const shoot = el('button', { type: 'button' }, icon('camera'), 'Régler la carte puis photographier…');
    shoot.addEventListener('click', () => void addFromMap());
    addMenu.append(shoot);
    if (adding !== 'inset' && (opts.sectors || opts.domain)) {
      const preset = el('button', { type: 'button' }, icon('frame'), 'Plan des secteurs (tous côte à côte)…');
      preset.title = 'Une vue 3D par secteur, posées côte à côte en éventail, comme le plan des pistes peint';
      preset.addEventListener('click', () => void addSectorsPlan());
      addMenu.append(preset);
    }
    if (adding !== 'inset' && opts.panorama && opts.perspective) {
      const persp = el('button', { type: 'button' }, icon('mountain-snow'), 'La perspective (onglet « Perspective »)');
      persp.title = 'Le panorama réglé dans l’onglet Perspective (angle, sommets, noms, couleurs), tel quel';
      persp.addEventListener('click', () => void addPerspective());
      addMenu.append(persp);
    }
    if (adding !== 'inset' && opts.panorama) {
      const pano = el('button', { type: 'button' }, icon('mountain-snow'), 'Panorama peint (carte alpine à la gouache)…');
      pano.title = 'Le relief repeint comme un plan des pistes à l’ancienne : premier plan vu d’en haut, sommets redressés, neige, ombres bleues, sapins';
      pano.addEventListener('click', () => void addPanorama());
      addMenu.append(pano);
    }
    for (const c of opts.cadrages) {
      const b = el('button', { type: 'button' }, icon(c.view3d ? 'mountain' : 'map'), c.name);
      b.title = 'Photographier ce cadrage enregistré';
      b.addEventListener('click', () => void addFromCamera(c.name, c, adding === 'inset'));
      addMenu.append(b);
    }
    if (opts.cadrages.length === 0) {
      addMenu.append(el('p', { class: 'hint' }, 'Astuce : les cadrages enregistrés (section « Vue et ambiance ») apparaissent ici.'));
    }
  };

  const syncPage = () => {
    paper.value = s.paper;
    customRow.hidden = s.paper !== 'custom';
    [customW.value, customH.value] = pageMillimetres(s).map(String);
    portrait.checked = !s.landscape;
    landscape.checked = s.landscape;
    background.value = s.background;
    title.value = s.title;
    titleSize.value = String(s.titleSize);
    titleHome.disabled = !s.titleAt;
    legendPlace.value = s.legend;
    legendScale.value = String(s.legendScale);
    quality.value = String(Math.round(s.quality));
    dpi.value = String(s.dpi);
    renderPdfInfo();
  };

  /** Taille du PDF annoncée avant de le fabriquer. */
  const renderPdfInfo = () => {
    const mm = pageMillimetres(s);
    const d = safeDpi(mm, s.dpi);
    const [w, h] = pdfPixels(mm, d);
    const mp = (w * h) / 1e6;
    const cm = mm.map((v) => (v / 10).toLocaleString('fr-FR', { maximumFractionDigits: 1 })).join(' × ');
    pdfInfo.textContent =
      `Page de ${cm} cm, ${w} × ${h} pixels (${Math.round(mp)} millions)` +
      (d < s.dpi ? ` : finesse réduite à ${d} ppp pour rester raisonnable.` : '.') +
      (mp > 120 ? ' Gros fichier : comptez une à plusieurs minutes.' : '');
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
    framed.checked = !!p.frame;
    frameBox.hidden = !p.frame;
    const f = p.frame ?? DEFAULT_FRAME;
    frameShape.value = f.shape;
    frameColor.value = f.color;
    frameWidth.value = String(f.width);
    frameLabel.value = f.label;
    panoEdit.parentElement!.hidden = !(p.panorama && opts.panorama);
    reshoot.title = p.panorama ? 'Repeindre le panorama avec les mêmes réglages (après des modifications du plan)' : 'Reprendre la photo avec le même cadrage (après des modifications du plan)';
  };

  const select = (p: Piece | undefined) => {
    // Pour un encart, ses réglages (forme, étiquette) sont montrés d'office.
    if (p !== selected) frameDetails.open = !!p?.frame;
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

  /** La page change de forme : les vues gardent leur place relative. */
  const reshape = (change: () => void) => {
    const before = pageAspect(s);
    change();
    const k = pageAspect(s) / before;
    for (const p of s.pieces) p.y *= k;
    syncPage();
    layout();
  };
  paper.addEventListener('change', () =>
    reshape(() => {
      // Le format sur mesure part du format affiché jusqu'ici.
      if (paper.value === 'custom' && s.paper !== 'custom') s.custom = pageMillimetres(s);
      s.paper = paper.value as PaperId;
    }),
  );
  const onCustom = () => {
    const clamp = (v: string) => Math.round(Math.min(CUSTOM_MAX, Math.max(CUSTOM_MIN, Number(v) || CUSTOM_MIN)));
    reshape(() => {
      const w = clamp(customW.value);
      const h = clamp(customH.value);
      s.custom = [w, h];
      s.landscape = w >= h;
    });
  };
  customW.addEventListener('change', onCustom);
  customH.addEventListener('change', onCustom);
  legendPlace.addEventListener('change', () => {
    s.legend = legendPlace.value as LegendPlace;
    redraw();
  });
  legendScale.addEventListener('input', () => {
    s.legendScale = Number(legendScale.value);
    redraw();
  });
  quality.addEventListener('change', () => (s.quality = Number(quality.value)));
  dpi.addEventListener('change', () => {
    s.dpi = Number(dpi.value);
    renderPdfInfo();
  });
  framed.addEventListener('change', () => {
    edit((p) => {
      if (framed.checked) {
        p.frame = { ...DEFAULT_FRAME, label: p.name };
        p.feather = 0;
      } else delete p.frame;
    });
    syncPiece();
    renderList();
  });
  frameShape.addEventListener('change', () => edit((p) => p.frame && (p.frame.shape = frameShape.value as typeof p.frame.shape)));
  frameColor.addEventListener('input', () => edit((p) => p.frame && (p.frame.color = frameColor.value)));
  frameWidth.addEventListener('input', () => edit((p) => p.frame && (p.frame.width = Number(frameWidth.value))));
  frameLabel.addEventListener('input', () => edit((p) => p.frame && (p.frame.label = frameLabel.value)));
  const onOrient = () => reshape(() => (s.landscape = landscape.checked));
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
  titleSize.addEventListener('input', () => {
    s.titleSize = Number(titleSize.value);
    redraw();
  });
  titleHome.addEventListener('click', () => {
    delete s.titleAt;
    titleHome.disabled = true;
    redraw();
  });
  reshootAll.addEventListener('click', async () => {
    document.body.append(wait);
    try {
      for (const p of s.pieces) {
        if (!p.camera && !(p.panorama && opts.panorama)) continue;
        say(`Mise à jour : ${p.name}…`);
        const canvas = p.panorama && opts.panorama ? await renderPanorama(opts.panorama, p.panorama, say) : (await photograph(p.camera)).canvas;
        useImage(p, canvas);
        storeImage(p, canvas);
      }
    } catch {
      alert('Impossible de mettre à jour toutes les vues.');
    } finally {
      wait.remove();
    }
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
    if (!p?.camera && !(p?.panorama && opts.panorama)) return;
    document.body.append(wait);
    try {
      const canvas = p.panorama && opts.panorama ? await renderPanorama(opts.panorama, p.panorama, say) : (await photograph(p.camera)).canvas;
      useImage(p, canvas);
      storeImage(p, canvas);
    } catch {
      alert('Impossible de reprendre la photo.');
    } finally {
      wait.remove();
    }
    redraw();
  });
  const toggleMenu = (kind: 'view' | 'inset') => {
    addMenu.hidden = !addMenu.hidden && adding === kind;
    adding = kind;
    addMenu.dataset.kind = kind;
  };
  addBtn.addEventListener('click', () => toggleMenu('view'));
  addInsetBtn.addEventListener('click', () => toggleMenu('inset'));

  /** Panorama peint : réglé dans sa propre fenêtre, puis posé sur la page (ou à la place de l'ancien). */
  const addPanorama = async (piece?: Piece) => {
    if (!opts.panorama) return;
    addMenu.hidden = true;
    dialog.hidden = true;
    try {
      // Format « toute la feuille » : celui de la page, un peu moins haut pour laisser la place au titre.
      const result = await openPanoramaDialog(opts.panorama, piece?.panorama, 1 / (pageAspect(s) * 0.92));
      if (!result) return;
      if (piece) {
        const oldAspect = piece.aspect;
        useImage(piece, result.canvas);
        storeImage(piece, result.canvas);
        piece.panorama = result.settings;
        // La largeur reste ; la hauteur suit la nouvelle image.
        if (Math.abs(piece.aspect - oldAspect) > 0.01) piece.offsets = [];
        select(piece);
      } else placePanorama(result.canvas, result.settings);
    } finally {
      dialog.hidden = false;
      layout();
    }
  };
  /** Pose un panorama peint sur la page (au milieu, la feuille entière si son format est fixé). */
  const placePanorama = (canvas: HTMLCanvasElement, settings: PanoramaSettings, name?: string) => {
    const p = addPiece(name ?? `Panorama ${s.pieces.filter((x) => x.panorama).length + 1}`, { canvas });
    p.panorama = settings;
    // L'image est déjà « déformée » comme un plan peint : on n'en rajoute pas.
    p.perspective = 0;
    p.curve = 0;
    p.feather = 0;
    p.x = 0.5;
    p.y = pageAspect(s) / 2;
    // Toute la station sur une seule feuille : le panorama remplit la page.
    if (settings.ratio > 0) {
      p.width = Math.min(0.98, (0.92 * pageAspect(s)) / Math.max(0.1, p.aspect));
      p.y = pageAspect(s) * 0.53;
    }
    if (!s.title) {
      s.title = 'Plan des pistes';
      title.value = s.title;
    }
    select(p);
  };
  /** La vue de l'onglet « Perspective », peinte en grand et posée sur la page. */
  const addPerspective = async () => {
    if (!opts.panorama || !opts.perspective) return;
    addMenu.hidden = true;
    document.body.append(wait);
    try {
      const settings = { ...opts.perspective };
      const canvas = await renderPanorama(opts.panorama, settings, say);
      placePanorama(canvas, settings, 'Perspective');
    } catch (err) {
      alert(`Perspective impossible : ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      wait.remove();
      layout();
    }
  };
  panoEdit.addEventListener('click', () => selected?.panorama && void addPanorama(selected));

  /** Photographie un cadrage enregistré et l'ajoute à la page. */
  const addFromCamera = async (label: string, camera: PieceCamera, inset = false) => {
    addMenu.hidden = true;
    document.body.append(wait);
    try {
      select(addPiece(label, await photograph(camera), inset));
    } catch {
      alert('Impossible de photographier ce cadrage.');
    } finally {
      wait.remove();
    }
    redraw();
  };

  /**
   * « Plan des secteurs » : chaque secteur photographié en vue 3D inclinée, depuis la même
   * direction, puis les vues posées côte à côte sur une page en paysage (à ajuster ensuite).
   */
  const addSectorsPlan = async () => {
    addMenu.hidden = true;
    const answer = prompt(
      'Vers où regarde-t-on le domaine ? N, NE, E, SE, S, SO, O ou NO.\n(« S » : on regarde vers le sud, les sommets au fond, comme sur beaucoup de plans des pistes des Pyrénées.)',
      'S',
    );
    if (answer === null) return;
    const dirs: Record<string, number> = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SO: 225, SW: 225, O: 270, W: 270, NO: 315, NW: 315 };
    const bearing = dirs[answer.trim().toUpperCase()] ?? 180;
    const drawn = opts.sectors?.() ?? [];
    const sectors = drawn.length >= 2 ? orderAcross(drawn, bearing) : opts.domain ? splitDomain(opts.domain, 3, bearing) : drawn;
    if (!sectors.length) return;
    if (s.pieces.length && !confirm(`Remplacer les ${s.pieces.length} vue(s) de la page par ${sectors.length} vues, une par secteur ?`)) return;
    for (const p of s.pieces) removed.add(p.id);
    s.pieces.splice(0);
    s.landscape = true;
    document.body.append(wait);
    const map = planMap.map;
    const pitch = 58;
    try {
      for (const sec of sectors) {
        say(`Photo du secteur « ${sec.name} »…`);
        const b = viewBox(sec.bbox, bearing);
        const cam = map.cameraForBounds(
          [
            [b[0], b[1]],
            [b[2], b[3]],
          ],
          { bearing, padding: 20 },
        );
        const center = cam?.center ? LngLat.convert(cam.center) : undefined;
        if (!center || cam?.zoom === undefined) continue;
        // Vue inclinée : on recule un peu pour garder tout le secteur dans l'image.
        const camera: PieceCamera = { center: [center.lng, center.lat], zoom: cam.zoom - 0.15, bearing, pitch, view3d: true };
        addPiece(sec.name, await photograph(camera));
      }
      panoramaLayout(s.pieces, pageAspect(s));
      if (!s.title) s.title = 'Plan des pistes';
    } catch {
      alert('Impossible de photographier les secteurs.');
    } finally {
      wait.remove();
    }
    syncPage();
    select(s.pieces[0]);
    layout();
  };

  /** On cache la fenêtre le temps de régler la carte, puis on photographie. */
  const addFromMap = async () => {
    const inset = adding === 'inset';
    addMenu.hidden = true;
    dialog.hidden = true;
    const shootBtn = el('button', { type: 'button', class: 'primary' }, icon('camera'), 'Photographier');
    const cancel = el('button', { type: 'button' }, 'Annuler');
    const bar = el(
      'div',
      { class: 'compose-bar' },
      el(
        'span',
        {},
        inset
          ? 'Zoomez sur l’endroit à montrer en encart (front de neige, snowpark…), puis :'
          : 'Réglez la carte sur le secteur (déplacer, tourner, incliner), puis :',
      ),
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
        const label = inset ? `Encart ${s.pieces.filter((p) => p.frame).length + 1}` : `Vue ${s.pieces.length + 1}`;
        select(addPiece(label, await photograph(), inset));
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
    | { mode: 'pinch'; dist: number; angle: number; width: number; rotation: number; mid: [number, number]; from: [number, number] }
    | { mode: 'title'; start: [number, number]; from: [number, number] };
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
    // Le titre se déplace au doigt (il passe devant les vues).
    if (!(p && deform.checked) && titleHit(pageCanvas.getContext('2d')!, s, pt[0], pt[1])) {
      const aspect = pageAspect(s);
      drag = { mode: 'title', start: pt, from: s.titleAt ?? [0.5, aspect * 0.025] };
      return;
    }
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
    if (drag?.mode === 'title') {
      s.titleAt = [drag.from[0] + pt[0] - drag.start[0], drag.from[1] + pt[1] - drag.start[1]];
      titleHome.disabled = false;
      redraw();
      return;
    }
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
      const wasTitle = drag.mode === 'title';
      drag = undefined;
      if (!wasTitle) syncPiece();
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
    drawPage(canvas.getContext('2d')!, s, { scale: w, imageOf, legend: legendEntries });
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
    printImage(URL.createObjectURL(blob), pageMillimetres(s), s.title);
  });

  // ---------- PDF haute définition ----------
  pdf.addEventListener('click', async () => {
    document.body.append(wait);
    try {
      const blob = await makePdf((msg) => say(msg));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const fmt = s.paper === 'custom' ? `${pageMillimetres(s).join('x')}mm` : s.paper;
      a.download = `plan-des-pistes-${fmt}-${new Date().toISOString().slice(0, 10)}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    } catch (err) {
      alert(`Le PDF n’a pas pu être fabriqué : ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      wait.remove();
    }
  });

  /**
   * Dessine la page morceau par morceau à la finesse choisie, compresse chaque
   * morceau en JPEG et assemble le PDF.
   */
  const makePdf = async (progress: (msg: string) => void): Promise<Blob> => {
    const mm = pageMillimetres(s);
    const d = safeDpi(mm, s.dpi);
    const [W, H] = pdfPixels(mm, d);
    // Les vues en pleine définition (jamais plus fines que leur photo).
    const full = new Map<string, HTMLCanvasElement | null>();
    const imageOf = (p: Piece) => {
      if (!full.has(p.id)) {
        const [iw] = sizes.get(p.id) ?? [1, 1];
        const pw = Math.min(iw, renderer.maxSize, Math.ceil(p.width * W));
        full.set(p.id, renderer.render(p, pw, pw * p.aspect));
      }
      return full.get(p.id);
    };
    const parts = tiles(W, H);
    const tile = document.createElement('canvas');
    const ctx = tile.getContext('2d')!;
    const images: PdfImage[] = [];
    const ptW = mm[0] * MM_TO_PT;
    const ptH = mm[1] * MM_TO_PT;
    const date = new Date();
    for (const [i, t] of parts.entries()) {
      progress(`PDF : morceau ${i + 1} sur ${parts.length}…`);
      // Laisse l'écran respirer entre deux morceaux.
      await new Promise((r) => setTimeout(r, 0));
      // Un pixel de plus à droite et en bas : pas de fine ligne blanche entre deux morceaux.
      const tw = Math.min(t.w + 1, W - t.x);
      const th = Math.min(t.h + 1, H - t.y);
      tile.width = tw;
      tile.height = th;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawPage(ctx, s, { scale: W, offsetX: t.x, offsetY: t.y, imageOf, legend: legendEntries, date });
      const blob = await new Promise<Blob>((resolve, reject) =>
        tile.toBlob((b) => (b ? resolve(b) : reject(new Error('mémoire insuffisante'))), 'image/jpeg', 0.9),
      );
      images.push({
        jpeg: new Uint8Array(await blob.arrayBuffer()),
        width: tw,
        height: th,
        x: (t.x / W) * ptW,
        y: (t.y / H) * ptH,
        w: (tw / W) * ptW,
        h: (th / H) * ptH,
      });
    }
    progress('PDF : assemblage…');
    await new Promise((r) => setTimeout(r, 0));
    const bytes = buildPdf(ptW, ptH, images, { title: s.title || 'Plan des pistes', date });
    return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' });
  };

  syncPage();
  renderList();
  syncPiece();
  const onResize = () => layout();
  window.addEventListener('resize', onResize);
  requestAnimationFrame(layout);
  if (opts.addPerspective) void addPerspective();

  return new Promise((resolve) => {
    close.addEventListener('click', () => {
      window.removeEventListener('resize', onResize);
      dialog.remove();
      renderer.dispose();
      for (const id of removed) void dbDelete('images', `${opts.storeKey}/${id}`);
      window.clearTimeout(notifyTimer);
      resolve(s);
    });
  });
}

const normalizeAngle = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** Imprime l'image de la page sur le papier choisi (le navigateur propose aussi « Enregistrer en PDF »). */
export function printImage(url: string, mm: [number, number], alt: string): void {
  const [pw, ph] = mm;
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

