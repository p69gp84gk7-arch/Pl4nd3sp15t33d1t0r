/**
 * L'atelier de la Perspective : l'image peinte, que l'on manipule directement, et son panneau
 * de réglages. Utilisé par l'onglet « Perspective » et par la fenêtre du Composer.
 *
 * - glisser, molette, deux doigts : la vue suit tout de suite (esquisse légère), puis se
 *   repeint finement dès qu'on s'arrête ;
 * - toucher un nom, un logo, un texte ou la légende : il se sélectionne, se glisse, s'agrandit
 *   et tourne avec ses poignées ;
 * - chaque geste s'annule et se refait.
 */
import type { LegendEntry } from '../flatten/compose';
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { History } from './history';
import { inkOn } from './labels';
import type { LabelEdit } from './looks';
import { TEXT_MAX, TEXT_MIN } from './looks';
import { legendOf } from './legendOf';
import { isImage, readLogo } from './logos';
import { fitLegend, inBox, type ItemBox, legendMeasure, loadLogos, legendLines, legendSize, logosReady, MAX_ITEMS, MAX_LOGOS, newLogo, newText, pageLayout, paperSize } from './pageItems';
import { type PaintRequest, type PanoramaFrame, PanoramaPainter } from './painter';
import { loadRequest, type PanoramaSource, requestKey } from './panoramaDialog';
import { fromTilt, type PanoramaSettings, tiltOf, ZOOM_MAX, ZOOM_MIN } from './projection';
import { type Corner, type Selection, SettingsPanel } from './settingsPanel';

export interface PanoramaEditorOptions {
  /** Format de la page composée (largeur / hauteur utiles), proposé en premier. */
  pageRatio?: number;
  /** Appelé après chaque réglage (pour l'enregistrer). */
  onChange?: (s: PanoramaSettings) => void;
  /** Réglages de départ (en plus des réglages par défaut). */
  preset?: Partial<PanoramaSettings>;
  /** Boutons ajoutés à la fin de l'onglet « Feuille ». */
  exports?: HTMLElement[];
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
  /** Relit le plan (pistes, bâtiments, légende…) et repeint. */
  reload: () => void;
  /** Change des réglages et repeint. */
  set: (patch: Partial<PanoramaSettings>) => void;
  busy: () => boolean;
  /** Appelé quand l'aperçu commence et finit de se peindre. */
  onBusy?: (busy: boolean) => void;
  /** Le peintre et ce qu'il peint, pour sortir l'image finale (l'aperçu attend pendant ce temps). */
  exporting: <T>(work: (painter: PanoramaPainter, r: PaintRequest, ratio: number) => Promise<T>) => Promise<T>;
  /** Arrête les peintures en cours et rend la carte graphique. */
  stop: () => void;
}

/** Attente avant de repeindre finement, une fois le geste fini (ms). */
const SETTLE = 220;
/** Au-delà de ce temps (ms), l'image fine ne suit pas le doigt : on montre l'esquisse pendant le geste. */
const SLOW = 55;

export function createPanoramaEditor(src: PanoramaSource, s: PanoramaSettings, opts: PanoramaEditorOptions = {}): PanoramaEditor {
  const status = el('p', { class: 'pano-status', role: 'status' }, 'Préparation…');
  const say = (m: string) => (status.textContent = m);
  const preview = el('canvas', { class: 'pano-preview' });
  const painter = new PanoramaPainter();
  const past = new History<PanoramaSettings>();

  // ---------- Barre d'outils ----------
  const tool = (glyph: Parameters<typeof icon>[0], title: string, label = '') => {
    const b = el('button', { type: 'button', title, 'aria-label': title, ...(label ? {} : { class: 'icon-only' }) }, icon(glyph), ...(label ? [el('span', {}, label)] : []));
    return b;
  };
  const modeMove = tool('move', 'Glisser sur l’image déplace la vue', 'Déplacer');
  const modeTurn = tool('rotate-cw', 'Glisser sur l’image : de gauche à droite tourne la vue, de haut en bas l’incline', 'Tourner');
  const zoomIn = tool('plus', 'Zoomer');
  const zoomOut = el('button', { type: 'button', class: 'icon-only', title: 'Dézoomer', 'aria-label': 'Dézoomer' }, el('span', { class: 'pano-minus' }, '−'));
  const undo = tool('undo', 'Annuler (Ctrl + Z)');
  const redo = tool('redo', 'Refaire (Ctrl + Y)');
  const north = el('span', { class: 'pano-north', title: 'Nord' }, 'N');
  const tools = el('div', { class: 'pano-tools' }, modeMove, modeTurn, zoomOut, zoomIn, undo, redo, el('span', { class: 'pano-compass' }, north));
  const sizeGrip = el('span', { class: 'pano-grip size', title: 'Agrandir' });
  const turnGrip = el('span', { class: 'pano-grip turn', title: 'Tourner' });
  const box = el('div', { class: 'pano-sel' }, turnGrip, sizeGrip);
  const guide = el('div', { class: 'pano-guide' });
  box.hidden = guide.hidden = true;
  const stage = el('div', { class: 'flat-stage pano-stage' }, preview, guide, box, tools);

  // ---------- Peinture de l'aperçu ----------
  let request: Omit<PaintRequest, 'S' | 'width'> | undefined;
  let requested = '';
  let loading = false;
  let again = false;
  let raf = 0;
  let settle: number | undefined;
  /** Numéro de la peinture fine en cours : une nouvelle demande abandonne la précédente. */
  let job = 0;
  let stopped = false;
  let exportsRunning = 0;
  let busy = false;
  let frame: PanoramaFrame = { fx: 1, fy: 1 };
  /** Cadre et zoom du dernier dessin, pour suivre le doigt entre deux images. */
  let drawnZoom = s.zoom;
  let drawnPan: [number, number] = [s.panX, s.panY];
  let auto = Math.SQRT2;
  let slow = false;
  let detail = 1;

  const setBusy = (b: boolean) => {
    if (busy === b) return;
    busy = b;
    editor.onBusy?.(b);
  };
  const visible = () => stage.isConnected && stage.clientWidth > 0;
  const wantedRatio = () => {
    const mm = paperSize(s.page);
    const l = pageLayout(s.page, 1000, mm ? mm[0] / mm[1] : s.ratio, auto);
    return l.W / l.H;
  };
  /** La feuille tient dans la place disponible ; l'aperçu a la finesse de l'écran. */
  const fit = (): number => {
    const ratio = wantedRatio();
    const st = getComputedStyle(stage);
    const w = stage.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
    const h = stage.clientHeight - parseFloat(st.paddingTop) - parseFloat(st.paddingBottom);
    const cw = Math.max(60, Math.min(w, h * ratio));
    preview.style.width = `${cw}px`;
    preview.style.height = `${cw / ratio}px`;
    return Math.round(Math.min(1900, Math.max(800, cw * Math.min(2, window.devicePixelRatio || 1))));
  };

  const load = async () => {
    if (loading) {
      // Le plan a changé pendant qu'on le lisait : on le relira juste après.
      again = true;
      return;
    }
    loading = true;
    again = false;
    setBusy(true);
    try {
      const key = requestKey(s);
      const r = await loadRequest(src, s, say);
      request = r;
      // Vide si le plan a changé entre-temps : la prochaine image le relira.
      requested = again ? '' : key;
      if (key !== requestKey(s)) say('Préparation…');
      loading = false;
      paint(false);
    } catch (err) {
      say(`Perspective impossible : ${err instanceof Error ? err.message : String(err)}`);
      setBusy(false);
    } finally {
      loading = false;
    }
  };

  /** Demande une nouvelle image ; `moving` : un geste est en cours, il faut suivre. */
  const paint = (moving: boolean) => {
    if (stopped) return;
    job++;
    window.clearTimeout(settle);
    settle = window.setTimeout(() => void fine(), moving ? SETTLE : 0);
    if (moving && !raf) raf = requestAnimationFrame(quick);
  };

  const shown = (f: PanoramaFrame, { zoom, panX, panY }: PanoramaSettings, ratio: number) => {
    const first = !frame.pic;
    frame = f;
    drawnZoom = zoom;
    drawnPan = [panX, panY];
    if (Math.abs(ratio - auto) > 1e-3) {
      auto = ratio;
      fit();
    }
    if (first) panel.sync();
    placeBox();
  };

  /** L'image qui suit le doigt. */
  const quick = () => {
    raf = 0;
    if (stopped || exportsRunning || !request || !visible() || requested !== requestKey(s)) return;
    const r: PaintRequest = { ...request, S: s, width: fit() };
    const t0 = performance.now();
    // Textes, tracés, logos : le relief déjà peint sert encore.
    const same = painter.unchanged(r);
    const full = same || (!slow && painter.ready(r));
    try {
      const p = painter.prepare(r, !full);
      shown(painter.draw(preview, p, full ? 1 : detail), p.S, p.auto);
    } catch (err) {
      say(`Perspective impossible : ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    // Le temps jusqu'à l'image suivante compte aussi le travail de la carte graphique.
    requestAnimationFrame(() => {
      const ms = performance.now() - t0;
      if (same) return;
      if (full) slow = ms > SLOW;
      else if (ms > SLOW) detail = Math.max(0.35, detail * 0.8);
      else if (ms < 22) detail = Math.min(1, detail * 1.15);
    });
  };

  /** L'image en pleine finesse, étape par étape : un nouveau geste l'interrompt. */
  const fine = async () => {
    if (stopped || exportsRunning || !visible()) return;
    if (requested !== requestKey(s) || !request) {
      void load();
      if (!request) return;
    }
    const me = ++job;
    const alive = () => me === job && !stopped;
    setBusy(true);
    try {
      if (!logosReady(s.items)) await loadLogos(s.items);
      const r: PaintRequest = { ...request!, S: s, width: fit() };
      const p = await painter.prepareSlowly(r, say, alive);
      if (!p || !alive()) return;
      const t0 = performance.now();
      const same = painter.unchanged(r);
      shown(painter.draw(preview, p), p.S, p.auto);
      panel.sync();
      if (!same) requestAnimationFrame(() => (slow = performance.now() - t0 > SLOW * 1.6));
      if (!loading) {
        say('');
        setBusy(false);
      }
    } catch (err) {
      say(`Perspective impossible : ${err instanceof Error ? err.message : String(err)}`);
      setBusy(false);
    }
  };

  // ---------- Réglages ----------
  let changing = '';
  const refreshControls = () => {
    panel.sync();
    north.style.transform = `rotate(${-s.bearing}deg)`;
    undo.disabled = !past.canUndo;
    redo.disabled = !past.canRedo;
  };
  const changed = () => {
    refreshControls();
    opts.onChange?.(s);
  };
  const set = (patch: Partial<PanoramaSettings>) => {
    // Une suite de petits changements du même réglage ne compte que pour une annulation.
    past.push({ ...s }, changing || Object.keys(patch).join());
    Object.assign(s, patch);
    changed();
    paint(true);
  };
  const restore = (v: PanoramaSettings | undefined) => {
    if (!v) return;
    delete s.bbox;
    Object.assign(s, v);
    if (selection?.kind === 'item' && !s.items.some((i) => i.id === (selection as { id: string }).id)) select(undefined);
    changed();
    paint(true);
  };
  const doUndo = () => restore(past.undo({ ...s }));
  const doRedo = () => restore(past.redo({ ...s }));
  undo.addEventListener('click', doUndo);
  redo.addEventListener('click', doRedo);

  const clampPan = (v: number) => Math.min(1, Math.max(-1, v));
  /** Taille du cadre, à jour même si l'image ne l'est pas encore. */
  const frameNow = () => ({ fx: (frame.fx * drawnZoom) / s.zoom, fy: (frame.fy * drawnZoom) / s.zoom });
  /** Zoom autour d'un point de l'image (0 à 1) : ce point reste sous le doigt. */
  const zoomTo = (z: number, at: [number, number] = [0.5, 0.5]) => {
    const z1 = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    const k = s.zoom / z1;
    const f = frameNow();
    set({ zoom: z1, panX: clampPan(s.panX + (at[0] - 0.5) * f.fx * (1 - k)), panY: clampPan(s.panY + (at[1] - 0.5) * f.fy * (1 - k)) });
  };
  /** Cadre serré sur les pistes, avec les montagnes au-dessus : elles prennent toute la largeur de la feuille. */
  const zoomToRuns = () => {
    const b = frame.runs;
    if (!b) return;
    // L'image dessinée peut être en retard d'un geste : on repart de son propre zoom.
    const z1 = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, drawnZoom * Math.min(0.84 / (b[2] - b[0]), 0.62 / (b[3] - b[1]))));
    const k = drawnZoom / z1;
    set({ zoom: z1, panX: clampPan(drawnPan[0] + ((b[0] + b[2]) / 2 - 0.5) * frame.fx), panY: clampPan(drawnPan[1] + ((b[1] + b[3]) / 2 - 0.5 - 0.08 * k) * frame.fy) });
  };
  zoomIn.addEventListener('click', () => zoomTo(s.zoom * 1.25));
  zoomOut.addEventListener('click', () => zoomTo(s.zoom / 1.25));

  // ---------- Sélection ----------
  let selection: Selection;
  const select = (v: Selection) => {
    if (JSON.stringify(v) === JSON.stringify(selection)) return;
    selection = v;
    panel.showSelection(v);
    panel.sync();
    placeBox();
  };
  const boxOf = (v: Selection): ItemBox | undefined => {
    if (!v) return undefined;
    if (v.kind === 'label') return frame.labels?.find((l) => l.id === v.id);
    return frame.items?.find((i) => i.id === (v.kind === 'legend' ? 'legend' : `item:${v.id}`));
  };
  /** Pixels de l'image par pixel de l'écran. */
  const scale = () => preview.width / (preview.getBoundingClientRect().width || 1);
  const placeBox = () => {
    const b = boxOf(selection);
    box.hidden = !b;
    if (!b) return;
    const k = 1 / scale();
    const r = preview.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const pad = 4;
    Object.assign(box.style, {
      left: `${r.left - sr.left + b.box[0] * k - pad}px`,
      top: `${r.top - sr.top + b.box[1] * k - pad}px`,
      width: `${(b.box[2] - b.box[0]) * k + 2 * pad}px`,
      height: `${(b.box[3] - b.box[1]) * k + 2 * pad}px`,
      transform: b.turn ? `rotate(${b.turn}deg)` : '',
    });
    turnGrip.hidden = selection?.kind === 'legend';
  };
  /** Point de l'écran → pixel de la feuille. */
  const toSheet = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = preview.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * preview.width, ((e.clientY - r.top) / r.height) * preview.height];
  };
  /** Point de l'écran → position dans l'image peinte (0 à 1). */
  const toPic = (e: { clientX: number; clientY: number }): [number, number] => {
    const [x, y] = toSheet(e);
    const [px, py, w, h] = frame.pic ?? [0, 0, preview.width, preview.height];
    return [(x - px) / w, (y - py) / h];
  };
  const hit = (e: { clientX: number; clientY: number; pointerType?: string }): Selection => {
    if (!preview.width) return undefined;
    const [x, y] = toSheet(e);
    // Le doigt est moins précis que la souris.
    const pad = (e.pointerType === 'touch' ? 9 : 3) * scale();
    const it = [...(frame.items ?? [])].reverse().find((b) => inBox(b, x, y, pad));
    if (it) return it.id === 'legend' ? { kind: 'legend' } : { kind: 'item', id: it.id.slice(5) };
    const l = [...(frame.labels ?? [])].reverse().find((b) => inBox(b, x, y, pad));
    return l && { kind: 'label', id: l.id, family: l.family, text: l.text };
  };

  /** Change la place, la taille ou la rotation de ce qui est sélectionné, à partir de l'état au début du geste. */
  const editLabel = (id: string, patch: LabelEdit, from: PanoramaSettings) => set({ edits: { ...s.edits, [id]: { ...from.edits[id], ...patch } } });
  const moveBy = (sel: Selection, from: PanoramaSettings, dx: number, dy: number, at0?: [number, number]) => {
    if (!sel) return;
    const W = preview.width;
    if (sel.kind === 'label') {
      const w = frame.pic?.[2] ?? W;
      const o = from.offsets[sel.id] ?? at0 ?? [0, 0];
      set({ offsets: { ...s.offsets, [sel.id]: [o[0] + dx / w, o[1] + dy / w] } });
    } else if (sel.kind === 'legend') set({ legend: { ...s.legend, x: from.legend.x + dx / W, y: from.legend.y + dy / W } });
    else set({ items: s.items.map((i) => (i.id === sel.id ? { ...i, x: from.items.find((o) => o.id === i.id)!.x + dx / W, y: from.items.find((o) => o.id === i.id)!.y + dy / W } : i)) });
  };
  const sizeBy = (sel: Selection, from: PanoramaSettings, b: ItemBox, k: number) => {
    if (!sel) return;
    const W = preview.width;
    const w = (b.box[2] - b.box[0]) / W;
    const h = (b.box[3] - b.box[1]) / W;
    if (sel.kind === 'label') editLabel(sel.id, { size: Math.round(Math.min(TEXT_MAX, Math.max(TEXT_MIN, (from.edits[sel.id]?.size ?? 1) * k)) * 100) / 100 }, from);
    else if (sel.kind === 'legend') {
      const size = Math.min(4, Math.max(0.4, from.legend.size * k));
      // La légende grandit depuis son coin en haut à gauche.
      set({ legend: { ...s.legend, size } });
    } else {
      const it = from.items.find((i) => i.id === sel.id)!;
      const size = Math.min(1.5, Math.max(0.004, it.size * k));
      const kk = size / it.size;
      set({ items: s.items.map((i) => (i.id === sel.id ? { ...i, size, x: it.x + (w * (1 - kk)) / 2, y: it.y + (h * (1 - kk)) / 2 } : i)) });
    }
  };
  const turnTo = (sel: Selection, from: PanoramaSettings, deg: number) => {
    // Rotation « aimantée » sur les angles droits.
    const near = Math.round(deg / 90) * 90;
    let a = Math.abs(deg - near) < 4 ? near : Math.round(deg);
    a = ((((a + 180) % 360) + 360) % 360) - 180;
    if (sel?.kind === 'label') editLabel(sel.id, { turn: a }, from);
    else if (sel?.kind === 'item') set({ items: s.items.map((i) => (i.id === sel.id ? { ...i, turn: a } : i)) });
  };

  /** Range un élément dans un coin (ou au milieu) de la feuille. */
  const toCorner = (id: string, corner: Corner) => {
    const b = boxOf(id === 'legend' ? { kind: 'legend' } : { kind: 'item', id });
    if (!b) return;
    const W = preview.width;
    const gap = Math.max(0.015, s.page.margin + 0.01) * W;
    const [w, h] = [b.box[2] - b.box[0], b.box[3] - b.box[1]];
    const x = corner === 'c' ? (W - w) / 2 : corner.endsWith('l') ? gap : W - w - gap;
    const y = corner === 'c' ? (preview.height - h) / 2 : corner.startsWith('t') ? gap : preview.height - h - gap;
    moveBy(id === 'legend' ? { kind: 'legend' } : { kind: 'item', id }, { ...s }, x - b.box[0], y - b.box[1]);
  };

  /** Taille, colonnes et place de la légende : remplit le bandeau s'il y en a un, sinon un coin de l'image. */
  const placeLegend = () => {
    const ctx = preview.getContext('2d')!;
    const l = pageLayout(s.page, 1000, preview.width / preview.height, auto);
    const lines = legendLines(s.legend, legend()).filter((x) => !x.hidden);
    const measure = legendMeasure(ctx, s.legend.font);
    ctx.save();
    if (l.band) {
      const [x, y, w, h] = l.band.map((v) => v / 1000);
      const gap = Math.min(w, h) * 0.08;
      // Une partie du bandeau reste libre pour les logos.
      const wide = w > h;
      const fit = fitLegend(s.legend, lines, measure, [(wide ? w * 0.68 : w) - 2 * gap, (wide ? h : h * 0.7) - 2 * gap]);
      const dark = inkOn(s.page.bandColor) === '#ffffff';
      set({ legend: { ...s.legend, ...fit, on: true, x: x + gap, y: y + gap, opacity: 0, color: dark ? '#ffffff' : '#1d2a3a' } });
    } else {
      const [x, y, w, h] = l.pic.map((v) => v / 1000);
      const fit = fitLegend(s.legend, lines, measure, [w * 0.32, h * 0.55]);
      const b = legendSize({ ...s.legend, ...fit }, lines, measure);
      set({ legend: { ...s.legend, ...fit, on: true, x: x + 0.015, y: y + h - b.h - 0.015 } });
    }
    ctx.restore();
  };

  // ---------- Logos et textes ----------
  const picker = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml,.svg', multiple: '' });
  const addLogos = async (files: File[], at?: [number, number]) => {
    const pics = files.filter(isImage);
    if (!pics.length) {
      say('Ce fichier n’est pas une image. Un logo peut être en PNG, JPG ou SVG.');
      return;
    }
    let n = 0;
    for (const file of pics) {
      if (s.items.length >= MAX_ITEMS) {
        say(`Au plus ${MAX_ITEMS} logos et textes sur une feuille.`);
        break;
      }
      say(`Lecture de « ${file.name} »…`);
      try {
        const logo = await readLogo(file);
        if (s.items.reduce((t, i) => t + (i.src?.length ?? 0), 0) + logo.src.length > MAX_LOGOS) {
          say('Les logos pèsent trop lourd pour être gardés avec le plan : enlevez-en un, ou choisissez une image plus légère.');
          break;
        }
        // Une taille de départ comparable, que le logo soit en hauteur ou en largeur.
        const w = Math.min(0.2, 0.12 / Math.sqrt(logo.aspect));
        const H = preview.height / (preview.width || 1);
        const [x, y] = at ? [at[0] / preview.width, at[1] / preview.width] : [0.5, H / 2];
        const it = newLogo(logo.src, logo.aspect, x - w / 2 + n * 0.03, y - (w * logo.aspect) / 2 + n * 0.03, w);
        n++;
        await loadLogos([it]);
        set({ items: [...s.items, it] });
        select({ kind: 'item', id: it.id });
        say('');
      } catch (err) {
        say(`« ${file.name} » n’a pas pu être lu : ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  };
  picker.addEventListener('change', () => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    void addLogos(files);
  });
  stage.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    stage.classList.add('dropping');
  });
  stage.addEventListener('dragleave', () => stage.classList.remove('dropping'));
  stage.addEventListener('drop', (e) => {
    stage.classList.remove('dropping');
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    void addLogos([...e.dataTransfer.files], toSheet(e));
  });

  const legend = (): LegendEntry[] => (request ? legendOf(request.scene, s) : []);
  const panel = new SettingsPanel(
    {
      s,
      set,
      zoomTo: (z) => zoomTo(z),
      select,
      selection: () => selection,
      frame: () => frame,
      plan: legend,
      mapBounds: () => src.mapBounds(),
      mapBearing: () => src.mapBearing(),
      addLogo: () => picker.click(),
      addText: () => {
        const it = newText('Votre texte', 0.4, (0.45 * preview.height) / (preview.width || 1));
        set({ items: [...s.items, it] });
        select({ kind: 'item', id: it.id });
      },
      toCorner,
      placeLegend,
      zoomToRuns,
      say,
      pageRatio: opts.pageRatio,
      preset: opts.preset,
    },
    opts.exports,
  );

  // ---------- Gestes ----------
  let mode: 'move' | 'turn' = 'move';
  const setMode = (m: 'move' | 'turn') => {
    mode = m;
    for (const [b, k] of [
      [modeMove, 'move'],
      [modeTurn, 'turn'],
    ] as const) {
      b.classList.toggle('active', m === k);
      b.setAttribute('aria-pressed', String(m === k));
    }
  };
  modeMove.addEventListener('click', () => setMode('move'));
  modeTurn.addEventListener('click', () => setMode('turn'));
  setMode('move');

  type Drag = { x: number; y: number; from: PanoramaSettings; what: 'view' | 'thing' | 'size' | 'turn'; sel?: Selection; base?: [number, number]; box?: ItemBox; moved: boolean };
  const pointers = new Map<number, { x: number; y: number }>();
  let drag: Drag | undefined;
  let pinch: { d: number; zoom: number; mid: [number, number] } | undefined;
  let gesture = 0;

  const middle = () => {
    const [a, b] = [...pointers.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2 };
  };
  const showGuide = (x?: number) => {
    guide.hidden = x === undefined;
    if (x === undefined) return;
    const r = preview.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    Object.assign(guide.style, { left: `${r.left - sr.left + x / scale()}px`, top: `${r.top - sr.top}px`, height: `${r.height}px` });
  };

  stage.addEventListener('pointerdown', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('.pano-tools') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    changing = `geste ${++gesture}`;
    if (pointers.size === 1) {
      const grip = t.closest('.pano-grip');
      const sel = grip ? selection : hit(e);
      const what = grip ? (grip === sizeGrip ? 'size' : 'turn') : sel ? 'thing' : 'view';
      const label = sel?.kind === 'label' ? frame.labels?.find((l) => l.id === sel.id) : undefined;
      drag = { x: e.clientX, y: e.clientY, from: { ...s }, what, sel, base: label?.base, box: boxOf(sel), moved: false };
    } else if (pointers.size === 2) {
      drag = undefined;
      showGuide();
      const m = middle();
      pinch = { d: m.d, zoom: s.zoom, mid: toPic(m) };
    }
    e.preventDefault();
  });

  stage.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) {
      if (!pointers.size) stage.classList.toggle('over-label', !(e.target as HTMLElement).closest('.pano-tools') && !!hit(e));
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      // Deux doigts : le point pincé reste sous les doigts, on zoome et on déplace à la fois.
      const m = middle();
      const [u, v] = toPic(m);
      const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, (pinch.zoom * m.d) / Math.max(1, pinch.d)));
      const f0 = frameNow();
      const k = s.zoom / z;
      const [du, dv] = [pinch.mid[0] - 0.5, pinch.mid[1] - 0.5];
      set({
        zoom: z,
        panX: clampPan(s.panX + f0.fx * (du - (u - 0.5) * k)),
        panY: clampPan(s.panY + f0.fy * (dv - (v - 0.5) * k)),
      });
      pinch.mid = [u, v];
      return;
    }
    if (!drag) return;
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
    if (!drag.moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 8 : 3)) return;
    if (!drag.moved && drag.what === 'thing') select(drag.sel);
    drag.moved = true;
    const k = scale();
    const { from, sel, box: b } = drag;
    if (drag.what === 'thing') {
      let mx = dx * k;
      // Un logo, un texte ou la légende s'aligne sur le milieu de la feuille.
      if (sel?.kind !== 'label' && b) {
        const c = (b.box[0] + b.box[2]) / 2 + mx - preview.width / 2;
        if (Math.abs(c) < 7 * k) mx -= c;
        showGuide(Math.abs(c) < 7 * k ? preview.width / 2 : undefined);
      }
      moveBy(sel, from, mx, dy * k, drag.base);
      return;
    }
    if ((drag.what === 'size' || drag.what === 'turn') && b) {
      const [px, py] = toSheet(e);
      const [qx, qy] = toSheet({ clientX: drag.x, clientY: drag.y });
      // La légende grandit depuis son coin, le reste depuis son milieu.
      const [cx, cy] = sel?.kind === 'legend' ? [b.box[0], b.box[1]] : [(b.box[0] + b.box[2]) / 2, (b.box[1] + b.box[3]) / 2];
      if (drag.what === 'size') sizeBy(sel, from, b, Math.hypot(px - cx, py - cy) / Math.max(1, Math.hypot(qx - cx, qy - cy)));
      else turnTo(sel, from, b.turn + ((Math.atan2(py - cy, px - cx) - Math.atan2(qy - cy, qx - cx)) * 180) / Math.PI);
      return;
    }
    const [, , w, h] = frame.pic ?? [0, 0, preview.width, preview.height];
    const [u, v] = [(dx * k) / w, (dy * k) / h];
    if (mode === 'move') {
      const f = frameNow();
      set({ panX: clampPan(from.panX - u * f.fx), panY: clampPan(from.panY - v * f.fy) });
    } else {
      const t = tiltOf(from);
      set({ bearing: Math.round(((((from.bearing - u * 180) % 360) + 360) % 360) * 2) / 2, ...fromTilt(t.tilt + v * 60, t.spread) });
    }
  });

  const release = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    pinch = undefined;
    showGuide();
    const d = drag;
    drag = undefined;
    if (!pointers.size) changing = '';
    // Un simple appui : on choisit ce qu'il y a dessous (ou rien).
    if (d && !d.moved && e.type === 'pointerup' && (d.what === 'thing' || d.what === 'view')) select(d.sel);
  };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  stage.addEventListener(
    'wheel',
    (e) => {
      if ((e.target as HTMLElement).closest('.pano-tools')) return;
      e.preventDefault();
      zoomTo(s.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.03 : 0.0015)), toPic(e));
    },
    { passive: false },
  );

  // ---------- Clavier ----------
  const onKey = (e: KeyboardEvent) => {
    if (!visible() || stopped) return;
    const t = e.target as HTMLElement;
    if (t.matches?.('input:not([type=range]):not([type=checkbox]):not([type=color]), textarea, select')) return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
      e.preventDefault();
      if (key === 'y' || e.shiftKey) doRedo();
      else doUndo();
      return;
    }
    if (!selection || t.matches?.('input')) return;
    if (key === 'escape') {
      e.stopImmediatePropagation();
      select(undefined);
    } else if (key === 'delete' || key === 'backspace') {
      e.preventDefault();
      const sel = selection;
      select(undefined);
      if (sel.kind === 'item') set({ items: s.items.filter((i) => i.id !== sel.id) });
      else if (sel.kind === 'legend') set({ legend: { ...s.legend, on: false } });
      else if (sel.id === 'title') set({ title: '' });
      else set({ edits: { ...s.edits, [sel.id]: { ...s.edits[sel.id], hidden: true } } });
    } else if (key.startsWith('arrow')) {
      e.preventDefault();
      const d = (e.shiftKey ? 10 : 1) * scale();
      const base = selection.kind === 'label' ? frame.labels?.find((l) => l.id === (selection as { id: string }).id)?.base : undefined;
      moveBy(selection, { ...s }, key === 'arrowleft' ? -d : key === 'arrowright' ? d : 0, key === 'arrowup' ? -d : key === 'arrowdown' ? d : 0, base);
    }
  };
  document.addEventListener('keydown', onKey, true);
  const watch = new ResizeObserver(() => {
    if (!frame.pic || !visible()) return;
    fit();
    placeBox();
    paint(true);
  });
  watch.observe(stage);

  const editor: PanoramaEditor = {
    stage,
    controls: panel.root,
    status,
    say,
    settings: s,
    reload: () => {
      stopped = false;
      requested = '';
      void load();
    },
    set,
    busy: () => busy,
    exporting: async (work) => {
      job++;
      window.clearTimeout(settle);
      exportsRunning++;
      try {
        if (!request || requested !== requestKey(s)) {
          request = await loadRequest(src, s, say);
          requested = requestKey(s);
        }
        await loadLogos(s.items);
        return await work(painter, { ...request, S: { ...s }, width: s.width }, wantedRatio());
      } finally {
        exportsRunning--;
        paint(false);
      }
    },
    stop: () => {
      stopped = true;
      job++;
      window.clearTimeout(settle);
      painter.release();
      setBusy(false);
      if (!stage.isConnected) {
        document.removeEventListener('keydown', onKey, true);
        watch.disconnect();
      }
    },
  };
  refreshControls();
  return editor;
}
