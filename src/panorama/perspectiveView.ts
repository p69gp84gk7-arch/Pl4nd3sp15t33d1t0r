/**
 * Onglet « Perspective » : un atelier à part pour régler la grande vue peinte de toute la station
 * (angle, multi-perspective, sommets du fond, noms des secteurs et des villages, couleurs)
 * avant la mise en page et l'impression. Le réglage est gardé avec le projet.
 */
import { icon } from '../ui/glyphs';
import { renderPanorama, type PanoramaSource } from './panoramaDialog';
import { createPanoramaEditor, el, type PanoramaEditor } from './panoramaEditor';
import { DEFAULT_PANORAMA, normalizePanorama, PERSPECTIVE_PRESET, type PanoramaSettings } from './projection';

export interface PerspectiveOptions {
  /** Ce que l'on peint (absent tant que la station n'est pas chargée). */
  source: () => PanoramaSource | undefined;
  /** Le réglage a changé (à enregistrer avec le projet). */
  onChange: (s: PanoramaSettings) => void;
  /** « Mettre en page et imprimer » : ouvrir le Composer avec cette vue. */
  onCompose: (s: PanoramaSettings) => void;
  /** Nom de fichier de l'image (sans extension). */
  fileName: () => string;
}

/** Réglages de départ : ceux des plans de la station (regard vers le sud, sommets et noms). */
export const perspectiveDefaults = (): PanoramaSettings => normalizePanorama({ ...DEFAULT_PANORAMA, ...PERSPECTIVE_PRESET });

export class PerspectiveView {
  private settings: PanoramaSettings = perspectiveDefaults();
  private editor?: PanoramaEditor;
  private active = false;
  /** Il faut repeindre l'aperçu la prochaine fois que l'onglet s'affiche. */
  private stale = true;
  private saveTimer: number | undefined;

  constructor(
    private root: HTMLElement,
    private opts: PerspectiveOptions,
  ) {}

  /** Réglages enregistrés dans le projet (ou ceux de départ). */
  apply(saved: PanoramaSettings | undefined): void {
    this.settings = saved ? normalizePanorama(saved) : perspectiveDefaults();
    this.editor?.stop();
    this.editor = undefined;
    this.stale = true;
    if (this.active) this.build();
  }

  /** Les données du plan ont changé (pistes, forêts…) : l'aperçu sera repeint. */
  invalidate(): void {
    this.stale = true;
    if (this.active && this.editor) {
      this.stale = false;
      this.editor.refresh(800);
    }
  }

  setActive(on: boolean): void {
    this.active = on;
    this.root.hidden = !on;
    if (!on) {
      this.editor?.stop();
      return;
    }
    if (!this.editor) this.build();
    else if (this.stale) {
      this.stale = false;
      this.editor.refresh(0);
    }
  }

  private build(): void {
    const src = this.opts.source();
    if (!src) {
      this.root.replaceChildren(el('p', { class: 'persp-wait' }, 'La station se charge…'));
      return;
    }
    const s = this.settings;
    const ed = createPanoramaEditor(src, s, {
      previewWidth: 1400,
      preset: PERSPECTIVE_PRESET,
      onChange: (v) => {
        window.clearTimeout(this.saveTimer);
        this.saveTimer = window.setTimeout(() => this.opts.onChange({ ...v }), 600);
      },
    });
    this.editor = ed;
    const station = el(
      'button',
      { type: 'button', title: 'Regard vers le sud, toute la station, sommets du fond, secteurs et villages, neige claire' },
      icon('mountain-snow'),
      'Comme le plan de la station',
    );
    station.addEventListener('click', () => ed.set({ ...DEFAULT_PANORAMA, ...PERSPECTIVE_PRESET, width: s.width, offsets: {} }, 0));
    const png = el('button', { type: 'button' }, icon('download'), 'Enregistrer l’image (PNG)');
    const compose = el('button', { type: 'button', class: 'primary' }, icon('printer'), 'Mettre en page et imprimer…');
    png.addEventListener('click', async () => {
      ed.stop();
      png.disabled = true;
      try {
        const canvas = await renderPanorama(src, s, ed.say);
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
        if (!blob) throw new Error('image vide');
        const a = el('a', { href: URL.createObjectURL(blob), download: `${this.opts.fileName()}.png` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        ed.say(`Image enregistrée (${canvas.width} × ${canvas.height} pixels).`);
      } catch (err) {
        ed.say(`Image impossible : ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        png.disabled = false;
      }
    });
    compose.addEventListener('click', () => {
      window.clearTimeout(this.saveTimer);
      this.opts.onChange({ ...s });
      this.opts.onCompose({ ...s });
    });
    const side = el(
      'div',
      { class: 'flat-side pano-side persp-side' },
      el('h2', {}, 'Perspective'),
      el(
        'p',
        { class: 'hint' },
        'Réglez ici la grande vue peinte de toute la station : l’angle, les sommets du fond, les noms et les couleurs. Le réglage est gardé avec le projet ; la mise en page le reprend tel quel.',
      ),
      station,
      ed.controls,
      ed.status,
      el('div', { class: 'persp-buttons' }, compose, png),
    );
    this.root.replaceChildren(ed.stage, side);
    this.stale = false;
    ed.refresh(0);
  }
}
