/**
 * Réglages du panorama peint, avec leur aperçu : utilisés par la fenêtre « Panorama peint »
 * du Composer et par l'onglet « Perspective ».
 *
 * - caméra : direction, inclinaison, multi-perspective, zoom, position, format ;
 * - déformation du relief, peinture (soleil, sapins, brume) ;
 * - couleurs (styles préréglés ou couleurs choisies) ;
 * - noms : sommets du fond, secteurs, villages (que l'on peut déplacer au doigt sur l'aperçu).
 */
import { icon } from '../ui/glyphs';
import type { PanoramaFrame, PanoramaLabel } from './painter';
import { renderPanorama, type PanoramaSource } from './panoramaDialog';
import {
  DEFAULT_PANORAMA,
  DIRECTIONS,
  fromTilt,
  PALETTES,
  PANORAMA_WIDTHS,
  type PanoramaColors,
  type PanoramaSettings,
  tiltOf,
  ZOOM_MAX,
  ZOOM_MIN,
} from './projection';

/** Formats d'image proposés (largeur / hauteur) ; « page » est ajouté s'il est connu. */
const FORMATS: [string, number][] = [
  ['Automatique (d’après le relief)', 0],
  ['Feuille A paysage (√2 : 1)', Math.SQRT2],
  ['Feuille A portrait (1 : √2)', 1 / Math.SQRT2],
  ['Panoramique (2 : 1)', 2],
  ['Carré', 1],
];

const COLOR_LABELS: [keyof PanoramaColors, string][] = [
  ['snow', 'Neige au soleil'],
  ['shade', 'Ombres sur la neige'],
  ['forest', 'Forêts'],
  ['rock', 'Rochers'],
  ['sky', 'Ciel'],
];

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...children);
  return e;
}

/** Le curseur de zoom va de 0 à 1 sur une échelle « en puissances » (chaque cran agrandit autant). */
const zoomToSlider = (z: number) => Math.log(z / ZOOM_MIN) / Math.log(ZOOM_MAX / ZOOM_MIN);
const sliderToZoom = (v: number) => ZOOM_MIN * (ZOOM_MAX / ZOOM_MIN) ** v;

const compass = (deg: number) => {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
};

export interface PanoramaEditorOptions {
  /** Format de la page composée (largeur / hauteur utiles), proposé en premier. */
  pageRatio?: number;
  /** Largeur de l'aperçu, en pixels. */
  previewWidth?: number;
  /** Appelé après chaque réglage (pour l'enregistrer). */
  onChange?: (s: PanoramaSettings) => void;
  /** Réglages proposés par le bouton « Réglages d'origine » (en plus des réglages par défaut). */
  preset?: Partial<PanoramaSettings>;
}

export interface PanoramaEditor {
  /** L'aperçu et ses outils (à mettre dans la grande zone). */
  stage: HTMLElement;
  /** Les réglages (à mettre dans le panneau de côté). */
  controls: HTMLElement;
  /** Messages d'avancement. */
  status: HTMLElement;
  say: (m: string) => void;
  /** Les réglages en cours (modifiés sur place). */
  settings: PanoramaSettings;
  /** Repeint l'aperçu. */
  refresh: (delay?: number) => void;
  /** Change des réglages et repeint. */
  set: (patch: Partial<PanoramaSettings>, delay?: number) => void;
  /** Vrai pendant que l'aperçu se peint. */
  busy: () => boolean;
  /** Appelé quand l'aperçu commence et finit de se peindre. */
  onBusy?: (busy: boolean) => void;
  /** Arrête les peintures en cours. */
  stop: () => void;
}

export function createPanoramaEditor(src: PanoramaSource, s: PanoramaSettings, opts: PanoramaEditorOptions = {}): PanoramaEditor {
  const status = el('p', { class: 'pano-status' }, 'Préparation…');
  const say = (m: string) => (status.textContent = m);
  const preview = el('canvas', { class: 'pano-preview' });
  const previewWidth = opts.previewWidth ?? 1100;

  const row = (label: string, ...controls: HTMLElement[]) => el('label', { class: 'flat-row' }, el('span', {}, label), ...controls);
  const range = (min: number, max: number, step: number, label: string) =>
    el('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });
  const check = () => el('input', { type: 'checkbox' });

  const area = el('select', { 'aria-label': 'Zone peinte' });
  area.append(
    new Option('Le domaine skiable (pistes et remontées)', 'pistes'),
    new Option('Toute la station et ses environs', 'domain'),
    new Option('La zone visible sur la carte', 'view'),
  );
  const dir = el('select', { 'aria-label': 'Direction du regard' });
  dir.append(new Option('Comme la vue 3D de la carte', 'map'));
  for (const [label, deg] of DIRECTIONS) dir.append(new Option(`On regarde ${label}`, String(deg)));
  dir.append(new Option('Autre (curseur)', 'free'));
  const bearing = range(0, 359, 1, 'Direction du regard (degrés)');
  const bearingOut = el('output');
  const tilt = range(18, 69, 1, 'Inclinaison de la caméra');
  const tiltOut = el('output');
  const spread = range(0, 60, 1, 'Multi-perspective');
  const spreadOut = el('output');
  const zoom = range(0, 1, 0.01, 'Zoom');
  const zoomOut = el('output');
  const format = el('select', { 'aria-label': 'Format de l’image' });
  if (opts.pageRatio) format.append(new Option('Toute la feuille du plan composé', String(opts.pageRatio)));
  for (const [label, r] of FORMATS) format.append(new Option(label, String(r)));
  const fitAll = el('button', { type: 'button', title: 'Zoom et position d’origine : toute la station dans l’image' }, icon('expand'), 'Toute la station');
  const near = range(30, 88, 1, 'Premier plan vu d’en haut');
  const far = range(6, 50, 1, 'Fond vu de côté');
  const exag = range(1, 3, 0.05, 'Hauteur du relief');
  const peaks = range(0, 1, 0.05, 'Sommets rehaussés');
  const conv = range(0, 0.5, 0.02, 'Fond resserré');
  const sun = range(-150, 150, 5, 'Soleil');
  const trees = range(0.3, 2.5, 0.05, 'Taille des sapins');
  const haze = range(0, 1, 0.05, 'Brume au loin');
  const surroundings = check();
  const pistes = check();
  const lifts = check();
  const labels = check();
  const buildings = check();
  const services = check();
  const roads = check();
  // Titre
  const titleText = el('input', { type: 'text', placeholder: 'ex. Luchon-Superbagnères', 'aria-label': 'Titre' });
  const titleSize = range(0.4, 3, 0.05, 'Taille du titre');
  const titleHome = el('button', { type: 'button', title: 'Le titre revient en haut à gauche' }, icon('rotate-ccw'), 'Titre à sa place');
  // Couleurs
  const palette = el('select', { 'aria-label': 'Style de couleurs' });
  for (const p of PALETTES) palette.append(new Option(p.label, p.id));
  palette.append(new Option('Mes couleurs', 'perso'));
  const colorInputs = new Map<keyof PanoramaColors, HTMLInputElement>();
  const colorRows = COLOR_LABELS.map(([key, label]) => {
    const input = el('input', { type: 'color', 'aria-label': label });
    colorInputs.set(key, input);
    input.addEventListener('input', () => set({ palette: 'perso', colors: { ...s.colors, [key]: input.value } }));
    return el('label', { class: 'pano-color' }, input, el('span', {}, label));
  });
  const frost = range(0, 1, 0.05, 'Givre sur les sapins');
  // Noms
  const peakLabels = check();
  const peakCount = range(1, 20, 1, 'Nombre de sommets nommés');
  const peakCountOut = el('output');
  const peakList = el('div', { class: 'pano-names' });
  const sectorLabels = check();
  const placeLabels = check();
  const placeList = el('div', { class: 'pano-names' });
  const resetNames = el('button', { type: 'button', title: 'Les noms déplacés à la main reprennent leur place' }, icon('rotate-ccw'), 'Noms à leur place');
  const size = el('select', { 'aria-label': 'Taille de l’image' });
  for (const w of PANORAMA_WIDTHS) size.append(new Option(w === 1600 ? '1600 px (rapide)' : w === 2400 ? '2400 px (conseillé)' : '3600 px (très fin, lent)', String(w)));
  const reset = el('button', { type: 'button' }, icon('rotate-ccw'), 'Réglages d’origine');

  /** Sommets et villages vus au dernier aperçu (pour les cocher / décocher). */
  let seenPeaks: { name: string; ele: number }[] = [];
  let seenPlaces: string[] = [];
  const nameList = (box: HTMLElement, items: { name: string; label: string }[], hidden: string[], key: 'hiddenPeaks' | 'hiddenPlaces', empty: string) => {
    box.replaceChildren();
    if (!items.length) {
      box.append(el('p', { class: 'hint' }, empty));
      return;
    }
    for (const it of items) {
      const c = check();
      c.checked = !hidden.includes(it.name);
      c.addEventListener('change', () => {
        const rest = s[key].filter((n) => n !== it.name);
        set({ [key]: c.checked ? rest : [...rest, it.name] }, 0);
      });
      box.append(el('label', { class: 'flat-check' }, c, ' ', it.label));
    }
  };
  const syncNames = () => {
    const shown = seenPeaks.slice(0, 30);
    nameList(
      peakList,
      shown.map((p) => ({ name: p.name, label: `${p.name} (${p.ele.toLocaleString('fr-FR')} m)` })),
      s.hiddenPeaks,
      'hiddenPeaks',
      'Les sommets visibles apparaîtront ici après l’aperçu.',
    );
    nameList(
      placeList,
      seenPlaces.map((n) => ({ name: n, label: n })),
      s.hiddenPlaces,
      'hiddenPlaces',
      'Les villages visibles apparaîtront ici après l’aperçu.',
    );
    peakList.hidden = !s.peakLabels;
    placeList.hidden = !s.placeLabels;
  };

  const sync = () => {
    area.value = s.area;
    const preset = DIRECTIONS.find(([, d]) => d === s.bearing);
    dir.value = preset ? String(preset[1]) : 'free';
    bearing.value = String(s.bearing);
    bearingOut.textContent = `${Math.round(s.bearing)}° (${compass(s.bearing)})`;
    near.value = String(s.near);
    far.value = String(s.far);
    const t = tiltOf(s);
    tilt.value = String(t.tilt);
    tiltOut.textContent = `${Math.round(t.tilt)}°`;
    spread.value = String(t.spread);
    spreadOut.textContent = `${Math.round(t.spread)}°`;
    zoom.value = String(zoomToSlider(s.zoom));
    zoomOut.textContent = `× ${s.zoom.toFixed(s.zoom < 2 ? 2 : 1).replace('.', ',')}`;
    const fmt = [...format.options].find((o) => Math.abs(Number(o.value) - s.ratio) < 0.005);
    if (!fmt) format.append(new Option(`Autre (${s.ratio.toFixed(2)} : 1)`, String(s.ratio)));
    format.value = fmt ? fmt.value : String(s.ratio);
    north.style.transform = `rotate(${-s.bearing}deg)`;
    exag.value = String(s.exaggeration);
    peaks.value = String(s.peaks);
    conv.value = String(s.converge);
    sun.value = String(s.sun);
    trees.value = String(s.trees);
    haze.value = String(s.haze);
    surroundings.checked = s.surroundings;
    pistes.checked = s.pistes;
    lifts.checked = s.lifts;
    labels.checked = s.labels;
    labels.disabled = !s.pistes && !s.lifts;
    buildings.checked = s.buildings;
    services.checked = s.services;
    roads.checked = s.roads;
    if (document.activeElement !== titleText) titleText.value = s.title;
    titleSize.value = String(s.titleSize);
    titleSize.disabled = !s.title.trim();
    titleHome.disabled = !s.offsets.title;
    palette.value = s.palette;
    for (const [k, input] of colorInputs) input.value = s.colors[k];
    frost.value = String(s.frost);
    peakLabels.checked = s.peakLabels;
    peakCount.value = String(s.peakCount);
    peakCountOut.textContent = String(s.peakCount);
    peakCount.disabled = !s.peakLabels;
    sectorLabels.checked = s.sectorLabels;
    placeLabels.checked = s.placeLabels;
    resetNames.disabled = Object.keys(s.offsets).length === 0;
    size.value = String(s.width);
    peakList.hidden = !s.peakLabels;
    placeList.hidden = !s.placeLabels;
  };

  const section = (title: string, open: boolean, ...children: HTMLElement[]) => {
    const d = el('details', { class: 'pano-group' }, el('summary', {}, title), ...children);
    d.open = open;
    return d;
  };
  const controls = el(
    'div',
    { class: 'pano-controls' },
    row('Zone', area),
    section(
      'Caméra',
      true,
      el('p', { class: 'hint' }, 'Sur l’aperçu : glissez pour déplacer la caméra (ou pour la tourner et l’incliner), molette ou deux doigts pour zoomer.'),
      row('Orientation', dir),
      el('label', { class: 'flat-row' }, el('span', {}, 'Direction ', bearingOut), bearing),
      el('label', { class: 'flat-row' }, el('span', {}, 'Inclinaison (0 = de côté, 90 = d’en haut) ', tiltOut), tilt),
      el('label', { class: 'flat-row' }, el('span', {}, 'Multi-perspective (premier plan d’en haut, fond de face) ', spreadOut), spread),
      el('label', { class: 'flat-row' }, el('span', {}, 'Zoom ', zoomOut), zoom),
      row('Format de l’image', format),
      fitAll,
    ),
    section(
      'Relief',
      false,
      el(
        'details',
        { class: 'pano-fine' },
        el('summary', {}, 'Angles du premier plan et du fond'),
        row('Premier plan vu d’en haut', near),
        row('Fond vu de côté (versants redressés)', far),
      ),
      row('Hauteur du relief', exag),
      row('Sommets rehaussés', peaks),
      row('Fond resserré (profondeur)', conv),
      el('label', { class: 'flat-check' }, surroundings, ' Montagnes autour (au fond et sur les côtés)'),
    ),
    section(
      'Couleurs et peinture',
      false,
      row('Style', palette),
      el('div', { class: 'pano-colors' }, ...colorRows),
      row('Givre sur les sapins', frost),
      row('Soleil (de gauche à droite)', sun),
      row('Taille des sapins', trees),
      row('Brume au loin', haze),
    ),
    section(
      'Ce qui est affiché',
      true,
      el('label', { class: 'flat-check' }, pistes, ' Pistes (ski de rando en tirets)'),
      el('label', { class: 'flat-check' }, lifts, ' Remontées (câble, pylônes, gares)'),
      el('label', { class: 'flat-check' }, labels, ' Noms des pistes et remontées, le long des tracés'),
      el('label', { class: 'flat-check' }, buildings, ' Bâtiments en relief'),
      el('label', { class: 'flat-check' }, services, ' Services (restaurants, parkings, secours…)'),
      el('label', { class: 'flat-check' }, roads, ' Routes'),
    ),
    section(
      'Titre',
      false,
      row('Texte (vide = pas de titre)', titleText),
      row('Taille du titre', titleSize),
      el('p', { class: 'hint' }, 'Glissez le titre sur l’aperçu pour le placer où vous voulez.'),
      titleHome,
    ),
    section(
      'Noms et repères',
      true,
      el('label', { class: 'flat-check' }, peakLabels, ' Sommets du fond (nom et altitude)'),
      el('label', { class: 'flat-row' }, el('span', {}, 'Nombre de sommets ', peakCountOut), peakCount),
      peakList,
      el('label', { class: 'flat-check' }, sectorLabels, ' Noms des secteurs'),
      el('label', { class: 'flat-check' }, placeLabels, ' Villages et station (cartouches bleus)'),
      placeList,
      el('p', { class: 'hint' }, 'Un nom mal placé ? Glissez-le sur l’aperçu. Le nom d’une piste ou d’une remontée glisse le long de son tracé ; lâché loin du tracé, il reste à plat à cet endroit.'),
      resetNames,
    ),
    row('Taille de l’image finale', size),
    reset,
  );

  const modeMove = el('button', { type: 'button', class: 'active', title: 'Glisser sur l’aperçu déplace la caméra' }, icon('move'), 'Déplacer');
  const modeTurn = el('button', { type: 'button', title: 'Glisser sur l’aperçu : de gauche à droite tourne la caméra, de haut en bas l’incline' }, icon('rotate-cw'), 'Tourner / incliner');
  const zoomIn = el('button', { type: 'button', class: 'icon-only', title: 'Zoomer', 'aria-label': 'Zoomer' }, icon('plus'));
  const zoomOutBtn = el('button', { type: 'button', class: 'icon-only', title: 'Dézoomer', 'aria-label': 'Dézoomer' }, el('span', { class: 'pano-minus' }, '−'));
  const north = el('span', { class: 'pano-north', title: 'Nord' }, 'N');
  const tools = el('div', { class: 'pano-tools' }, modeMove, modeTurn, zoomOutBtn, zoomIn, el('span', { class: 'pano-compass' }, north));
  const ghost = el('div', { class: 'pano-ghost' });
  ghost.hidden = true;
  const stage = el('div', { class: 'flat-stage pano-stage' }, preview, ghost, tools);

  // Aperçu : peint en petit après chaque réglage (le dernier demandé gagne).
  let job = 0;
  let timer: number | undefined;
  let busy = false;
  /** Cadre du dernier aperçu, par rapport au cadre « toute la station ». */
  let frame: PanoramaFrame = { fx: 1, fy: 1 };
  const setBusy = (b: boolean) => {
    busy = b;
    editor.onBusy?.(b);
  };
  const refresh = (delay = 350) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(async () => {
      const me = ++job;
      setBusy(true);
      try {
        const f: PanoramaFrame = { fx: 1, fy: 1 };
        const cv = await renderPanorama(src, s, say, previewWidth, f);
        if (me !== job) return;
        frame = f;
        preview.style.transform = '';
        shown = { dx: 0, dy: 0, k: 1 };
        preview.width = cv.width;
        preview.height = cv.height;
        preview.getContext('2d')!.drawImage(cv, 0, 0);
        if (f.peaks) seenPeaks = f.peaks;
        if (f.places) seenPlaces = f.places;
        syncNames();
        say('Aperçu prêt. Les réglages se voient ici ; l’image finale sera plus fine.');
      } catch (err) {
        if (me === job) say(`Panorama impossible : ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        if (me === job) setBusy(false);
      }
    }, delay);
  };
  const set = (patch: Partial<PanoramaSettings>, delay?: number) => {
    Object.assign(s, patch);
    sync();
    opts.onChange?.(s);
    refresh(delay);
  };

  area.addEventListener('change', () =>
    set(area.value === 'view' ? { area: 'view', bbox: src.mapBounds() } : { area: area.value as 'pistes' | 'domain' }, 0),
  );
  dir.addEventListener('change', () => {
    if (dir.value === 'map') set({ bearing: Math.round(((src.mapBearing() % 360) + 360) % 360) }, 0);
    else if (dir.value !== 'free') set({ bearing: Number(dir.value) }, 0);
  });
  bearing.addEventListener('input', () => set({ bearing: Number(bearing.value) }));
  const slide = (input: HTMLInputElement, key: keyof PanoramaSettings) => input.addEventListener('input', () => set({ [key]: Number(input.value) }));
  tilt.addEventListener('input', () => set(fromTilt(Number(tilt.value), tiltOf(s).spread)));
  spread.addEventListener('input', () => set(fromTilt(tiltOf(s).tilt, Number(spread.value))));
  zoom.addEventListener('input', () => zoomTo(sliderToZoom(Number(zoom.value))));
  format.addEventListener('change', () => set({ ratio: Number(format.value) }, 0));
  fitAll.addEventListener('click', () => set({ zoom: 1, panX: 0, panY: 0 }, 0));
  zoomIn.addEventListener('click', () => zoomTo(s.zoom * 1.25, undefined, 0));
  zoomOutBtn.addEventListener('click', () => zoomTo(s.zoom / 1.25, undefined, 0));
  let mode: 'move' | 'turn' = 'move';
  const setMode = (m: 'move' | 'turn') => {
    mode = m;
    modeMove.classList.toggle('active', m === 'move');
    modeTurn.classList.toggle('active', m === 'turn');
  };
  modeMove.addEventListener('click', () => setMode('move'));
  modeTurn.addEventListener('click', () => setMode('turn'));
  palette.addEventListener('change', () => {
    const p = PALETTES.find((x) => x.id === palette.value);
    set(p ? { palette: p.id, colors: { ...p.colors }, frost: p.frost } : { palette: 'perso' }, 0);
  });
  peakLabels.addEventListener('change', () => set({ peakLabels: peakLabels.checked }, 0));
  peakCount.addEventListener('input', () => set({ peakCount: Number(peakCount.value) }));
  sectorLabels.addEventListener('change', () => set({ sectorLabels: sectorLabels.checked }, 0));
  placeLabels.addEventListener('change', () => set({ placeLabels: placeLabels.checked }, 0));
  resetNames.addEventListener('click', () => set({ offsets: {} }, 0));

  /**
   * Zoom autour d'un point de l'aperçu (u, v entre 0 et 1 ; le centre par défaut) :
   * ce point reste sous le doigt. L'aperçu est agrandi tout de suite, puis repeint.
   */
  const zoomTo = (z: number, at: [number, number] = [0.5, 0.5], delay?: number) => {
    const z1 = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    const k = s.zoom / z1;
    const du = at[0] - 0.5;
    const dv = at[1] - 0.5;
    showTransform(0, 0, 1 / k, at);
    set({ zoom: z1, panX: clampPan(s.panX + du * frame.fx * (1 - k)), panY: clampPan(s.panY + dv * frame.fy * (1 - k)) }, delay);
    frame = { ...frame, fx: frame.fx * k, fy: frame.fy * k, labels: [] };
  };
  /** Aperçu déplacé ou agrandi en attendant la nouvelle peinture. */
  let shown = { dx: 0, dy: 0, k: 1 };
  const showTransform = (dx: number, dy: number, k: number, at: [number, number] = [0.5, 0.5]) => {
    shown = { dx: shown.dx + dx, dy: shown.dy + dy, k: shown.k * k };
    preview.style.transformOrigin = `${at[0] * 100}% ${at[1] * 100}%`;
    preview.style.transform = `translate(${shown.dx}px, ${shown.dy}px) scale(${shown.k})`;
  };
  const clampPan = (v: number) => Math.min(1, Math.max(-1, v));

  /** Le nom (sommet, secteur, village) sous le doigt, s'il y en a un. */
  const labelAt = (e: { clientX: number; clientY: number }) => {
    if (shown.dx || shown.dy || shown.k !== 1 || !preview.width) return undefined;
    const r = preview.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * preview.width;
    const y = ((e.clientY - r.top) / r.height) * preview.height;
    const pad = 4;
    return [...(frame.labels ?? [])].reverse().find((l) => x >= l.box[0] - pad && x <= l.box[2] + pad && y >= l.box[1] - pad && y <= l.box[3] + pad);
  };
  /** Cadre pointillé qui suit le nom pendant qu'on le déplace. */
  const showGhost = (box: [number, number, number, number], dx: number, dy: number) => {
    const r = preview.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const k = r.width / preview.width;
    Object.assign(ghost.style, {
      left: `${r.left - sr.left + box[0] * k + dx}px`,
      top: `${r.top - sr.top + box[1] * k + dy}px`,
      width: `${(box[2] - box[0]) * k}px`,
      height: `${(box[3] - box[1]) * k}px`,
    });
    ghost.hidden = false;
  };

  // Glisser (souris, un doigt) : déplacer la caméra ou un nom, ou tourner / incliner. Deux doigts : zoomer.
  const pointers = new Map<number, { x: number; y: number }>();
  let drag: { x: number; y: number; s: PanoramaSettings; label?: PanoramaLabel } | undefined;
  let pinch: { d: number; zoom: number } | undefined;
  const rel = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = preview.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  stage.addEventListener('pointermove', (e) => {
    if (pointers.size) return;
    stage.classList.toggle('over-label', !!labelAt(e));
  });
  stage.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('.pano-tools')) return;
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, s: { ...s }, label: labelAt(e) };
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: s.zoom };
      drag = undefined;
      ghost.hidden = true;
    }
    e.preventDefault();
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = preview.getBoundingClientRect();
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = rel({ clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 });
      const want = (pinch.zoom * d) / Math.max(1, pinch.d);
      if (Math.abs(want / s.zoom - 1) > 0.02) zoomTo(want, mid, 600);
      return;
    }
    if (!drag || !r.width) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (drag.label) {
      showGhost(drag.label.box, dx, dy);
      return;
    }
    if (mode === 'move') {
      // L'aperçu suit le doigt ; la caméra va dans l'autre sens.
      preview.style.transformOrigin = '50% 50%';
      preview.style.transform = `translate(${shown.dx + dx}px, ${shown.dy + dy}px) scale(${shown.k})`;
      Object.assign(s, {
        panX: clampPan(drag.s.panX - (dx / r.width) * frame.fx),
        panY: clampPan(drag.s.panY - (dy / r.height) * frame.fy),
      });
    } else {
      const t = tiltOf(drag.s);
      Object.assign(s, {
        bearing: Math.round(((((drag.s.bearing - (dx / r.width) * 180) % 360) + 360) % 360) * 2) / 2,
        ...fromTilt(t.tilt + (dy / r.height) * 60, t.spread),
      });
    }
    sync();
  });
  const release = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size < 2) pinch = undefined;
    if (drag && pointers.size === 0) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      const moved = Math.abs(dx) + Math.abs(dy) > 3;
      const label = drag.label;
      drag = undefined;
      ghost.hidden = true;
      if (!moved) return;
      if (label) {
        // Décalage du nom, compté en largeurs d'image (le même quelle que soit la taille finale).
        const w = preview.getBoundingClientRect().width || 1;
        const old = s.offsets[label.id] ?? label.base ?? [0, 0];
        set({ offsets: { ...s.offsets, [label.id]: [old[0] + dx / w, old[1] + dy / w] } }, 0);
        return;
      }
      if (mode === 'move') shown = { dx: shown.dx + dx, dy: shown.dy + dy, k: shown.k };
      frame = { ...frame, labels: [] };
      opts.onChange?.(s);
      refresh(0);
    }
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoomTo(s.zoom * Math.exp(-e.deltaY * 0.0015), rel(e), 500);
    },
    { passive: false },
  );

  slide(near, 'near');
  slide(far, 'far');
  slide(exag, 'exaggeration');
  slide(peaks, 'peaks');
  slide(conv, 'converge');
  slide(sun, 'sun');
  slide(trees, 'trees');
  slide(haze, 'haze');
  slide(frost, 'frost');
  surroundings.addEventListener('change', () => set({ surroundings: surroundings.checked }, 0));
  pistes.addEventListener('change', () => set({ pistes: pistes.checked }, 0));
  lifts.addEventListener('change', () => set({ lifts: lifts.checked }, 0));
  labels.addEventListener('change', () => set({ labels: labels.checked }, 0));
  buildings.addEventListener('change', () => set({ buildings: buildings.checked }, 0));
  services.addEventListener('change', () => set({ services: services.checked }, 0));
  roads.addEventListener('change', () => set({ roads: roads.checked }, 0));
  titleText.addEventListener('input', () => set({ title: titleText.value }));
  slide(titleSize, 'titleSize');
  titleHome.addEventListener('click', () => {
    const { title: _t, ...rest } = s.offsets;
    set({ offsets: rest }, 0);
  });
  size.addEventListener('change', () => {
    s.width = Number(size.value);
    opts.onChange?.(s);
  });
  reset.addEventListener('click', () =>
    set({ ...DEFAULT_PANORAMA, ...(opts.preset ?? {}), area: opts.preset?.area ?? s.area, bbox: s.bbox, bearing: opts.preset?.bearing ?? s.bearing, width: s.width, ratio: opts.preset?.ratio ?? s.ratio }, 0),
  );

  const editor: PanoramaEditor = {
    stage,
    controls,
    status,
    say,
    settings: s,
    refresh,
    set,
    busy: () => busy,
    stop: () => {
      job++;
      window.clearTimeout(timer);
      if (busy) setBusy(false);
    },
  };
  sync();
  syncNames();
  return editor;
}
