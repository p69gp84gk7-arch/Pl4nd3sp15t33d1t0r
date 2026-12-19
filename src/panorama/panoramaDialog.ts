/**
 * Fenêtre « Panorama peint » : on règle le regard (direction, vue plongeante devant,
 * rasante au fond), la hauteur du relief, le soleil, les sapins, la brume…, on voit un
 * aperçu, puis on ajoute le panorama à la page du plan composé.
 */
import { icon } from '../ui/glyphs';
import { paintPanorama, type PanoramaScene } from './painter';
import { DEFAULT_PANORAMA, DIRECTIONS, normalizePanorama, PANORAMA_WIDTHS, type PanoramaSettings } from './projection';
import { loadTerrain, type Bbox, type PanoramaTerrain } from './terrain';

/** Ce que l'application fournit au panorama. */
export interface PanoramaSource {
  /** Emprise du domaine (longitudes, latitudes). */
  domain: Bbox;
  /** Zone visible sur la carte, et direction de la vue 3D actuelle. */
  mapBounds(): Bbox;
  mapBearing(): number;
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

const areaOf = (src: PanoramaSource, s: PanoramaSettings): Bbox => (s.area === 'view' && s.bbox ? s.bbox : src.domain);

/** Peint un panorama avec des réglages enregistrés (nouvelle image, même cadrage). */
export async function renderPanorama(src: PanoramaSource, s: PanoramaSettings, say: (m: string) => void, width = s.width): Promise<HTMLCanvasElement> {
  const area = areaOf(src, s);
  const terrain = await terrainFor(area, s.surroundings, say);
  return paintPanorama(terrain, src.scene(area), s, width, say);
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

const compass = (deg: number) => {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
};

/**
 * Ouvre la fenêtre. Renvoie l'image peinte et ses réglages, ou rien si on annule.
 */
export function openPanoramaDialog(src: PanoramaSource, initial?: PanoramaSettings): Promise<{ canvas: HTMLCanvasElement; settings: PanoramaSettings } | undefined> {
  const s: PanoramaSettings = initial ? normalizePanorama(initial) : { ...DEFAULT_PANORAMA, bearing: Math.round(((src.mapBearing() % 360) + 360) % 360) };
  return new Promise((resolve) => {
    const status = el('p', { class: 'pano-status' }, 'Préparation…');
    const say = (m: string) => (status.textContent = m);
    const preview = el('canvas', { class: 'pano-preview' });

    const row = (label: string, ...controls: HTMLElement[]) => el('label', { class: 'flat-row' }, el('span', {}, label), ...controls);
    const range = (min: number, max: number, step: number, label: string) =>
      el('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': label });

    const area = el('select', { 'aria-label': 'Zone peinte' });
    area.append(new Option('Tout le domaine', 'domain'), new Option('La zone visible sur la carte', 'view'));
    const dir = el('select', { 'aria-label': 'Direction du regard' });
    dir.append(new Option('Comme la vue 3D de la carte', 'map'));
    for (const [label, deg] of DIRECTIONS) dir.append(new Option(`On regarde ${label}`, String(deg)));
    dir.append(new Option('Autre (curseur)', 'free'));
    const bearing = range(0, 355, 5, 'Direction du regard (degrés)');
    const bearingOut = el('output');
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
      row('Regard', dir),
      el('label', { class: 'flat-row' }, el('span', {}, 'Direction ', bearingOut), bearing),
      el('h3', {}, 'Déformation'),
      row('Premier plan vu d’en haut', near),
      row('Fond vu de côté (versants redressés)', far),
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
    const stage = el('div', { class: 'flat-stage pano-stage' }, preview);
    const dialog = el('div', { class: 'flat-dialog pano-dialog', role: 'dialog', 'aria-label': 'Panorama peint' }, stage, side);
    document.body.append(dialog);

    // Aperçu : peint en petit après chaque réglage (le dernier demandé gagne).
    let job = 0;
    let timer: number | undefined;
    let busy = false;
    const refresh = (delay = 350) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const me = ++job;
        busy = true;
        add.disabled = true;
        try {
          const cv = await renderPanorama(src, s, say, 1100);
          if (me !== job) return;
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

    area.addEventListener('change', () => set(area.value === 'view' ? { area: 'view', bbox: src.mapBounds() } : { area: 'domain' }, 0));
    dir.addEventListener('change', () => {
      if (dir.value === 'map') set({ bearing: Math.round(((src.mapBearing() % 360) + 360) % 360) }, 0);
      else if (dir.value !== 'free') set({ bearing: Number(dir.value) }, 0);
    });
    bearing.addEventListener('input', () => set({ bearing: Number(bearing.value) }));
    const slide = (input: HTMLInputElement, key: keyof PanoramaSettings) => input.addEventListener('input', () => set({ [key]: Number(input.value) }));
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
    reset.addEventListener('click', () => set({ ...DEFAULT_PANORAMA, area: s.area, bbox: s.bbox, bearing: s.bearing, width: s.width }, 0));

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
