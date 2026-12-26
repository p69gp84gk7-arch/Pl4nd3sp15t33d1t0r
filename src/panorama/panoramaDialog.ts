/**
 * Fenêtre « Panorama peint » : on règle le regard (direction, vue plongeante devant,
 * rasante au fond), la hauteur du relief, le soleil, les sapins, la brume, les couleurs,
 * les noms…, on voit un aperçu, puis on ajoute le panorama à la page du plan composé.
 */
import { icon } from '../ui/glyphs';
import { loadLandmarks } from './landmarks';
import { loadLogos } from './pageItems';
import { paintPanorama, type PaintRequest, type PanoramaScene } from './painter';
import { el } from '../ui/dom';
import { createPanoramaEditor } from './panoramaEditor';
import { DEFAULT_PANORAMA, normalizePanorama, type PanoramaSettings } from './projection';
import { loadTerrain, surroundingsBox, toLngLatBbox, type Bbox, type PanoramaTerrain } from './terrain';

/** Ce que l'application fournit au panorama. */
export interface PanoramaSource {
  /** Emprise du domaine (longitudes, latitudes). */
  domain: Bbox;
  /** Zone visible sur la carte, et direction de la vue 3D actuelle. */
  mapBounds(): Bbox;
  mapBearing(): number;
  /** Emprise des pistes et remontées (le domaine skiable seul), si elle est connue. */
  skiArea?(): Bbox | undefined;
  /** Pistes, remontées, forêts, secteurs et station du plan. */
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

/** Les réglages qui demandent de relire le relief ou le plan. */
export const requestKey = (s: PanoramaSettings): string => JSON.stringify([s.area, s.area === 'view' ? s.bbox : 0, s.surroundings, s.peakLabels || s.placeLabels]);

/** Relief, sommets et villages, puis ce qu'il y a sur le plan : tout pour peindre avec ces réglages. */
export async function loadRequest(src: PanoramaSource, s: PanoramaSettings, say: (m: string) => void, width = s.width): Promise<PaintRequest> {
  const area = areaOf(src, s);
  const [terrain, landmarks] = await Promise.all([
    terrainFor(area, s.surroundings, say),
    // Sommets et villages : lus une fois dans OpenStreetMap (sans connexion, il n'y en a simplement pas).
    s.peakLabels || s.placeLabels ? loadLandmarks(toLngLatBbox(surroundingsBox(area))) : undefined,
    loadLogos(s.items),
  ]);
  const scene = src.scene(area);
  if (landmarks) scene.landmarks = landmarks;
  return { terrain, scene, S: s, width };
}

/** Peint un panorama avec des réglages enregistrés (nouvelle image, même cadrage). */
export async function renderPanorama(src: PanoramaSource, s: PanoramaSettings, say: (m: string) => void, width = s.width): Promise<HTMLCanvasElement> {
  return paintPanorama({ ...(await loadRequest(src, s, say, width)), bare: true }, say);
}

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
    const ed = createPanoramaEditor(src, s, { pageRatio });
    const add = el('button', { type: 'button', class: 'primary' }, icon('check'), initial ? 'Remplacer sur la page' : 'Ajouter à la page');
    const cancel = el('button', { type: 'button' }, 'Annuler');
    ed.onBusy = (b) => (add.disabled = b);
    const side = el(
      'div',
      { class: 'flat-side pano-side' },
      el('h2', {}, 'Panorama peint'),
      el(
        'p',
        { class: 'hint' },
        'Le relief est repeint comme une carte alpine classique à la gouache : premier plan vu d’en haut, sommets du fond redressés vers vous.',
      ),
      ed.controls,
      ed.status,
      el('div', { class: 'flat-buttons' }, add, cancel),
    );
    const dialog = el('div', { class: 'flat-dialog pano-dialog', role: 'dialog', 'aria-label': 'Panorama peint' }, ed.stage, side);
    document.body.append(dialog);

    const close = (result?: { canvas: HTMLCanvasElement; settings: PanoramaSettings }) => {
      dialog.remove();
      ed.stop();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !ed.busy()) close();
    };
    document.addEventListener('keydown', onKey);
    cancel.addEventListener('click', () => close());
    add.addEventListener('click', async () => {
      add.disabled = true;
      try {
        const canvas = await ed.exporting(async (painter, r) => painter.whole((await painter.prepareSlowly({ ...r, bare: true }, ed.say))!, ed.say));
        close({ canvas, settings: { ...s } });
      } catch (err) {
        ed.say(`Panorama impossible : ${err instanceof Error ? err.message : String(err)}`);
        add.disabled = false;
      }
    });
    ed.reload();
  });
}
