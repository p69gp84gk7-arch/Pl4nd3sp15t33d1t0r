/**
 * Onglet « Perspective » : l'atelier de la grande vue peinte de toute la station, jusqu'à la
 * feuille imprimée (légende, logos, textes, PDF). Le réglage est gardé avec le projet.
 */
import { PAPER_LABELS } from '../flatten/page';
import { printImage } from '../flatten/printImage';
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { printWidth, saveBlob, sheetMm, sheetPdf, sheetPng } from './exportSheet';
import type { PanoramaSource } from './panoramaDialog';
import { createPanoramaEditor, type PanoramaEditor } from './panoramaEditor';
import { DEFAULT_PANORAMA, normalizePanorama, PERSPECTIVE_PRESET, type PanoramaSettings } from './projection';

export interface PerspectiveOptions {
  /** Ce que l'on peint (absent tant que la station n'est pas chargée). */
  source: () => PanoramaSource | undefined;
  /** Le réglage a changé (à enregistrer avec le projet). */
  onChange: (s: PanoramaSettings) => void;
  /** « Assembler plusieurs vues » : ouvrir le Composer avec cette vue. */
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
  private saveTimer: number | undefined;
  private reloadTimer: number | undefined;

  constructor(
    private root: HTMLElement,
    private opts: PerspectiveOptions,
  ) {}

  /** Réglages enregistrés dans le projet (ou ceux de départ). */
  apply(saved: PanoramaSettings | undefined): void {
    this.settings = saved ? normalizePanorama(saved) : perspectiveDefaults();
    this.root.replaceChildren();
    this.editor?.stop();
    this.editor = undefined;
    if (this.active) this.build();
  }

  /** Les données du plan ont changé (pistes, forêts…) : l'aperçu sera repeint. */
  invalidate(): void {
    if (!this.active) return;
    window.clearTimeout(this.reloadTimer);
    this.reloadTimer = window.setTimeout(
      () => {
        if (!this.active) return;
        if (this.editor) this.editor.reload();
        else this.build();
      },
      // La station vient de finir de se charger : on peint tout de suite.
      this.editor ? 800 : 0,
    );
  }

  setActive(on: boolean): void {
    this.active = on;
    this.root.hidden = !on;
    if (!on) {
      this.flush();
      this.editor?.stop();
      return;
    }
    if (!this.editor) this.build();
    else this.editor.reload();
  }

  /** Enregistre tout de suite un réglage encore en attente. */
  private flush(): void {
    if (this.saveTimer === undefined) return;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    this.opts.onChange({ ...this.settings });
  }

  private build(): void {
    const src = this.opts.source();
    if (!src) {
      this.root.replaceChildren(el('p', { class: 'persp-wait' }, 'La station se charge…'));
      return;
    }
    const s = this.settings;
    const compose = el(
      'button',
      { type: 'button', title: 'Pose cette feuille dans « Composer le plan », pour y ajouter des vues de secteurs ou des encarts' },
      icon('layers'),
      'Assembler avec d’autres vues…',
    );
    const ed = createPanoramaEditor(src, s, {
      preset: PERSPECTIVE_PRESET,
      exports: [compose],
      onChange: () => {
        window.clearTimeout(this.saveTimer);
        this.saveTimer = window.setTimeout(() => this.flush(), 600);
      },
    });
    this.editor = ed;
    const pdf = el('button', { type: 'button', class: 'primary', title: 'PDF à la taille exacte du papier, prêt pour l’imprimeur' }, icon('file-text'), 'PDF');
    const print = el('button', { type: 'button', title: 'Imprimer directement' }, icon('printer'), 'Imprimer');
    const png = el('button', { type: 'button', title: 'Enregistrer l’image (PNG)' }, icon('image-down'), 'Image');
    const buttons = [pdf, print, png];
    /** Lance une sortie : un seul travail à la fois, l'aperçu reprend ensuite. */
    const run = (b: HTMLButtonElement, work: () => Promise<string>) =>
      b.addEventListener('click', async () => {
        for (const x of buttons) x.disabled = true;
        ed.stage.classList.add('exporting');
        let done: string;
        try {
          done = await work();
        } catch (err) {
          done = `Impossible : ${err instanceof Error ? err.message : String(err)}`;
        }
        for (const x of buttons) x.disabled = false;
        ed.stage.classList.remove('exporting');
        // Après le dernier message de l'aperçu.
        setTimeout(() => ed.say(done), 900);
      });
    const cm = (v: number) => (v / 10).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
    run(pdf, () =>
      ed.exporting(async (painter, r, ratio) => {
        const mm = sheetMm(r.S, ratio);
        const blob = await sheetPdf(painter, r, ratio, ed.say);
        saveBlob(blob, `${this.opts.fileName()}${r.S.page.paper ? `-${r.S.page.paper}` : ''}.pdf`);
        const paper = r.S.page.paper ? (PAPER_LABELS[r.S.page.paper] ?? '').split(' (')[0] : 'sans papier choisi';
        return `PDF enregistré : ${cm(mm[0])} × ${cm(mm[1])} cm (${paper}), ${(blob.size / 1e6).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo.`;
      }),
    );
    run(print, () =>
      ed.exporting(async (painter, r, ratio) => {
        const mm = sheetMm(r.S, ratio);
        const out = await sheetPng(painter, { ...r, width: printWidth(mm, r.S.page.dpi) }, ed.say);
        printImage(URL.createObjectURL(out.blob), mm, r.S.title, 0);
        return 'Dans la fenêtre d’impression, choisissez le même papier et l’échelle « 100 % ».';
      }),
    );
    run(png, () =>
      ed.exporting(async (painter, r) => {
        const out = await sheetPng(painter, r, ed.say);
        saveBlob(out.blob, `${this.opts.fileName()}.png`);
        return `Image enregistrée (${out.width} × ${out.height} pixels).`;
      }),
    );
    compose.addEventListener('click', () => {
      this.flush();
      this.opts.onChange({ ...s });
      this.opts.onCompose({ ...s });
    });
    const side = el(
      'div',
      { class: 'flat-side pano-side persp-side' },
      ed.controls,
      el('div', { class: 'persp-buttons' }, ed.status, el('div', { class: 'flat-buttons' }, ...buttons)),
    );
    this.root.replaceChildren(ed.stage, side);
    ed.reload();
  }
}
