/**
 * Fenêtre « Panorama peint » : on règle le regard (direction, vue plongeante devant,
 * rasante au fond), la hauteur du relief, le soleil, les sapins, la brume…, on voit un
 * aperçu, puis on ajoute le panorama à la page du plan composé.
 */
import { icon } from '../ui/glyphs';
import { paintPanorama, type PanoramaFrame, type PanoramaScene } from './painter';
import {
  DEFAULT_PANORAMA,
  DIRECTIONS,
  fromTilt,
  normalizePanorama,
  PANORAMA_WIDTHS,
  type PanoramaSettings,
  tiltOf,
  ZOOM_MAX,
  ZOOM_MIN,
} from './projection';
import { loadTerrain, type Bbox, type PanoramaTerrain } from './terrain';

/** Ce que l'application fournit au panorama. */
export interface PanoramaSource {
  /** Emprise du domaine (longitudes, latitudes). */
  domain: Bbox;
  /** Zone visible sur la carte, et direction de la vue 3D actuelle. */
  mapBounds(): Bbox;
  mapBearing(): number;
  /** Emprise des pistes et remontées (le domaine skiable seul), si elle est connue. */
  skiArea?(): Bbox | undefined;
  /** Pistes, remontées et forêts du plan. */
  scene(area: Bbox): PanoramaScene;
}

const terrains = new Map<string, Promise<PanoramaTerrain>>();

/** Relief d'une zone, téléchargé une seule fois par séance. */
function terrainFor(area: Bbox, surroundings: boolean, say: (m: string) => void): Promise<PanoramaTerrain> {
  const key = `${area.map((v) => v.toFixed(5)).join(',')}|${surroundings}`;
  let p = terrains.get(key);
  if (!p) {
    p = loadTerrain(area, surroundings, say);
    terrains.set(key, p);
    p.catch(() => terrains.delete(key));
  }
  return p;
}

const areaOf = (src: PanoramaSource, s: PanoramaSettings): Bbox =>
  s.area === 'view' && s.bbox ? s.bbox : s.area === 'pistes' ? (src.skiArea?.() ?? src.domain) : src.domain;

/** Peint un panorama avec des réglages enregistrés (nouvelle image, même cadrage). */
export async function renderPanorama(
  src: PanoramaSource,
  s: PanoramaSettings,
  say: (m: string) => void,
  width = s.width,
  frame?: PanoramaFrame,
): Promise<HTMLCanvasElement> {
  const area = areaOf(src, s);
  const terrain = await terrainFor(area, s.surroundings, say);
  return paintPanorama(terrain, src.scene(area), s, width, say, frame);
}

/** Formats d'image proposés (largeur / hauteur) ; « page » est ajouté par la fenêtre s'il est connu. */
const FORMATS: [string, number][] = [
  ['Automatique (d’après le relief)', 0],
  ['Feuille A paysage (√2 : 1)', Math.SQRT2],
  ['Feuille A portrait (1 : √2)', 1 / Math.SQRT2],
  ['Panoramique (2 : 1)', 2],
  ['Carré', 1],
];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]) {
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

/**
 * Ouvre la fenêtre. Renvoie l'image peinte et ses réglages, ou rien si on annule.
 */
export function openPanoramaDialog(
  src: PanoramaSource,
  initial?: PanoramaSettings,
  /** Format de la page composée (largeur / hauteur utiles), pour remplir toute la feuille. */
  pageRatio?: number,
): Promise<{ canvas: HTMLCanvasElement; settings: PanoramaSettings } | undefined> {
  const s: PanoramaSettings = initial
    ? normalizePanorama(initial)
    : { ...DEFAULT_PANORAMA, bearing: Math.round(((src.mapBearing() % 360) + 360) % 360), ...(pageRatio ? { ratio: pageRatio } : {}) };
  return new Promise((resolve) => {
    const status = el('p', { class: 'pano-status' }, 'Préparation…');
    const say = (m: string) => (status.textContent = m);
    const preview = el('canvas', { class: 'pano-preview' });

    const row = (label: string, ...controls: HTMLElement[]) => el('label', { class: 'flat-row' }, el('span', {}, label), ...controls);
    const range = (min: number, max: number, step: number, label: string) =>
      el('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });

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
    const bearing = range(0, 355, 5, 'Direction du regard (degrés)');
    const bearingOut = el('output');
    const tilt = range(18, 69, 1, 'Inclinaison de la caméra');
    const tiltOut = el('output');
    const spread = range(0, 60, 1, 'Multi-perspective');
    const spreadOut = el('output');
    const zoom = range(0, 1, 0.01, 'Zoom');
    const zoomOut = el('output');
    const format = el('select', { 'aria-label': 'Format de l’image' });
    if (pageRatio) format.append(new Option('Toute la feuille du plan composé', String(pageRatio)));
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
    const surroundings = el('input', { type: 'checkbox' });
    const pistes = el('input', { type: 'checkbox' });
    const labels = el('input', { type: 'checkbox' });
    const size = el('select', { 'aria-label': 'Taille de l’image' });
    for (const w of PANORAMA_WIDTHS) size.append(new Option(w === 1600 ? '1600 px (rapide)' : w === 2400 ? '2400 px (conseillé)' : '3600 px (très fin, lent)', String(w)));
    const reset = el('button', { type: 'button' }, icon('rotate-ccw'), 'Réglages d’origine');
    const add = el('button', { type: 'button', class: 'primary' }, icon('check'), initial ? 'Remplacer sur la page' : 'Ajouter à la page');
    const cancel = el('button', { type: 'button' }, 'Annuler');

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
      labels.checked = s.labels;
      labels.disabled = !s.pistes;
      size.value = String(s.width);
    };

    const side = el(
      'div',
      { class: 'flat-side pano-side' },
      el('h2', {}, 'Panorama peint'),
      el(
        'p',
        { class: 'hint' },
        'Le relief est repeint comme une carte alpine classique à la gouache : premier plan vu d’en haut, sommets du fond redressés vers vous.',
      ),
      row('Zone', area),
      el('h3', {}, 'Caméra'),
      el(
        'p',
        { class: 'hint' },
        'Sur l’aperçu : glissez pour déplacer la caméra (ou pour la tourner et l’incliner), molette ou deux doigts pour zoomer.',
      ),
      row('Orientation', dir),
      el('label', { class: 'flat-row' }, el('span', {}, 'Direction ', bearingOut), bearing),
      el('label', { class: 'flat-row' }, el('span', {}, 'Inclinaison (0 = de côté, 90 = d’en haut) ', tiltOut), tilt),
      el('label', { class: 'flat-row' }, el('span', {}, 'Multi-perspective (premier plan d’en haut, fond de face) ', spreadOut), spread),
      el('label', { class: 'flat-row' }, el('span', {}, 'Zoom ', zoomOut), zoom),
      row('Format de l’image', format),
      fitAll,
      el('h3', {}, 'Déformation'),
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
      el('h3', {}, 'Peinture'),
      row('Soleil (de gauche à droite)', sun),
      row('Taille des sapins', trees),
      row('Brume au loin', haze),
      el('label', { class: 'flat-check' }, surroundings, ' Montagnes autour (au fond et sur les côtés)'),
      el('label', { class: 'flat-check' }, pistes, ' Pistes et remontées'),
      el('label', { class: 'flat-check' }, labels, ' Leurs noms'),
      row('Taille de l’image', size),
      reset,
      status,
      el('div', { class: 'flat-buttons' }, add, cancel),
    );
    const modeMove = el('button', { type: 'button', class: 'active', title: 'Glisser sur l’aperçu déplace la caméra' }, icon('move'), 'Déplacer');
    const modeTurn = el('button', { type: 'button', title: 'Glisser sur l’aperçu : de gauche à droite tourne la caméra, de haut en bas l’incline' }, icon('rotate-cw'), 'Tourner / incliner');
    const zoomIn = el('button', { type: 'button', class: 'icon-only', title: 'Zoomer', 'aria-label': 'Zoomer' }, icon('plus'));
    const zoomOutBtn = el('button', { type: 'button', class: 'icon-only', title: 'Dézoomer', 'aria-label': 'Dézoomer' }, el('span', { class: 'pano-minus' }, '−'));
    const north = el('span', { class: 'pano-north', title: 'Nord' }, 'N');
    const tools = el('div', { class: 'pano-tools' }, modeMove, modeTurn, zoomOutBtn, zoomIn, el('span', { class: 'pano-compass' }, north));
    const stage = el('div', { class: 'flat-stage pano-stage' }, preview, tools);
    const dialog = el('div', { class: 'flat-dialog pano-dialog', role: 'dialog', 'aria-label': 'Panorama peint' }, stage, side);
    document.body.append(dialog);

    // Aperçu : peint en petit après chaque réglage (le dernier demandé gagne).
    let job = 0;
    let timer: number | undefined;
    let busy = false;
    /** Cadre du dernier aperçu, par rapport au cadre « toute la station ». */
    let frame: PanoramaFrame = { fx: 1, fy: 1 };
    const refresh = (delay = 350) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const me = ++job;
        busy = true;
        add.disabled = true;
        try {
          const f: PanoramaFrame = { fx: 1, fy: 1 };
          const cv = await renderPanorama(src, s, say, 1100, f);
          if (me !== job) return;
          frame = f;
          preview.style.transform = '';
          shown = { dx: 0, dy: 0, k: 1 };
          preview.width = cv.width;
          preview.height = cv.height;
          preview.getContext('2d')!.drawImage(cv, 0, 0);
          say('Aperçu prêt. Les réglages se voient ici ; l’image ajoutée à la page sera plus fine.');
        } catch (err) {
          if (me === job) say(`Panorama impossible : ${err instanceof Error ? err.message : String(err)}`);
        } finally {
          if (me === job) {
            busy = false;
            add.disabled = false;
          }
        }
      }, delay);
    };
    const set = (patch: Partial<PanoramaSettings>, delay?: number) => {
      Object.assign(s, patch);
      sync();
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
      frame = { fx: frame.fx * k, fy: frame.fy * k };
    };
    /** Aperçu déplacé ou agrandi en attendant la nouvelle peinture. */
    let shown = { dx: 0, dy: 0, k: 1 };
    const showTransform = (dx: number, dy: number, k: number, at: [number, number] = [0.5, 0.5]) => {
      shown = { dx: shown.dx + dx, dy: shown.dy + dy, k: shown.k * k };
      preview.style.transformOrigin = `${at[0] * 100}% ${at[1] * 100}%`;
      preview.style.transform = `translate(${shown.dx}px, ${shown.dy}px) scale(${shown.k})`;
    };
    const clampPan = (v: number) => Math.min(1, Math.max(-1, v));

    // Glisser (souris, un doigt) : déplacer ou tourner / incliner. Deux doigts : zoomer.
    const pointers = new Map<number, { x: number; y: number }>();
    let drag: { x: number; y: number; s: PanoramaSettings } | undefined;
    let pinch: { d: number; zoom: number } | undefined;
    const rel = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = preview.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
    };
    stage.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.pano-tools')) return;
      stage.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, s: { ...s } };
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: s.zoom };
        drag = undefined;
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
        const moved = Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 3;
        if (moved && mode === 'move') shown = { dx: shown.dx + e.clientX - drag.x, dy: shown.dy + e.clientY - drag.y, k: shown.k };
        drag = undefined;
        if (moved) refresh(0);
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
    surroundings.addEventListener('change', () => set({ surroundings: surroundings.checked }, 0));
    pistes.addEventListener('change', () => set({ pistes: pistes.checked }, 0));
    labels.addEventListener('change', () => set({ labels: labels.checked }, 0));
    size.addEventListener('change', () => {
      s.width = Number(size.value);
    });
    reset.addEventListener('click', () =>
      set({ ...DEFAULT_PANORAMA, area: s.area, bbox: s.bbox, bearing: s.bearing, width: s.width, ratio: s.ratio }, 0),
    );

    const close = (result?: { canvas: HTMLCanvasElement; settings: PanoramaSettings }) => {
      job++;
      window.clearTimeout(timer);
      dialog.remove();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) close();
    };
    document.addEventListener('keydown', onKey);
    cancel.addEventListener('click', () => close());
    add.addEventListener('click', async () => {
      job++;
      add.disabled = true;
      busy = true;
      try {
        const canvas = await renderPanorama(src, s, say);
        close({ canvas, settings: { ...s } });
      } catch (err) {
        say(`Panorama impossible : ${err instanceof Error ? err.message : String(err)}`);
        add.disabled = false;
        busy = false;
      }
    });

    sync();
    refresh(0);
  });
}
