/**
 * Le panneau de réglages de la Perspective, en onglets : la vue, la peinture, les tracés,
 * les textes et la feuille. En haut, les réglages de ce qu'on a touché sur l'aperçu
 * (un nom, un logo, un texte).
 */
import type { LegendEntry } from '../flatten/compose';
import { PAPER_LABELS } from '../flatten/page';
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { SubTabs } from '../ui/subTabs';
import { act, decimal, degrees, Fields, group, percent } from './fields';
import {
  type Backdrop,
  DEFAULT_BACKDROP,
  DEFAULT_FOREST,
  type FontId,
  FONTS,
  type ForestLook,
  type LabelEdit,
  type LineLook,
  TEXT_FAMILIES,
  TEXT_MAX,
  TEXT_MIN,
  type TextFamily,
  type TextStyle,
  TREE_SHAPES,
  type TreeShape,
  WAY_LOOKS,
  type WayLook,
} from './looks';
import { withoutBackground } from './logos';
import type { PanoramaFrame } from './painter';
import {
  BAND_SIDES,
  type BandSide,
  DEFAULT_LEGEND,
  editLegend,
  legendLines,
  type LegendLook,
  type LegendRow,
  newItemId,
  PAGE_DPI,
  type PageItem,
  type PageLook,
  paperSize,
} from './pageItems';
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

/** Ce qui est sélectionné sur la feuille. */
export type Selection = { kind: 'label'; id: string; family: TextFamily; text: string } | { kind: 'item'; id: string } | { kind: 'legend' } | undefined;
export type Corner = 'tl' | 'tr' | 'bl' | 'br' | 'c';

/** Ce que le panneau demande à l'atelier. */
export interface PanelHost {
  s: PanoramaSettings;
  set(patch: Partial<PanoramaSettings>): void;
  zoomTo(z: number): void;
  /** Cadre l'image sur les pistes. */
  zoomToRuns(): void;
  select(sel: Selection): void;
  selection(): Selection;
  frame(): PanoramaFrame;
  plan(): LegendEntry[];
  mapBounds(): [number, number, number, number];
  mapBearing(): number;
  addLogo(): void;
  addText(): void;
  /** Range l'élément sélectionné (ou la légende) dans un coin de la feuille. */
  toCorner(id: string, corner: Corner): void;
  /** Choisit la taille, les colonnes et la place de la légende (dans le bandeau s'il y en a un). */
  placeLegend(): void;
  say(m: string): void;
  pageRatio?: number;
  preset?: Partial<PanoramaSettings>;
}

const FORMATS: [string, number][] = [
  ['Automatique (d’après le relief)', 0],
  ['Paysage (comme une feuille A3)', Math.SQRT2],
  ['Portrait (comme une feuille A3)', 1 / Math.SQRT2],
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
const FAMILY_ONE: Record<TextFamily, string> = { title: 'Titre', pistes: 'Piste', lifts: 'Remontée', peaks: 'Sommet', sectors: 'Secteur', places: 'Village' };
/** Couleur montrée quand un texte garde sa couleur d'origine. */
const FAMILY_INK: Record<TextFamily, string> = { title: '#0d3b66', pistes: '#1f6fd1', lifts: '#1b1b1f', peaks: '#2f4668', sectors: '#2f4668', places: '#1d4f9c' };
const fonts = (): [string, string][] => Object.entries(FONTS).map(([k, v]) => [k, v.label]);
const entries = (o: Record<string, string>) => Object.entries(o) as [string, string][];
const compass = (deg: number) => ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const zoomToSlider = (z: number) => Math.log(z / ZOOM_MIN) / Math.log(ZOOM_MAX / ZOOM_MIN);
const sliderToZoom = (v: number) => ZOOM_MIN * (ZOOM_MAX / ZOOM_MIN) ** v;
const size = (min = TEXT_MIN, max = TEXT_MAX) => ({ min, max, step: 0.05, def: 1 });
const part = { min: 0, max: 1, step: 0.05 };

export class SettingsPanel {
  readonly root: HTMLElement;
  readonly tabs = new SubTabs('Réglages de la perspective', 'plan-des-pistes:persp-tab');
  private f = new Fields();
  private inspector = el('div', { class: 'pf-inspector' });
  private picked = new Fields();
  private family: TextFamily = 'pistes';
  private names = el('div', { class: 'pano-names' });
  private force = act('Écrire aussi les noms sans place', 'Les noms qui n’ont pas trouvé de place sont écrits au milieu de leur tracé : glissez-les ensuite, ou réduisez la taille des textes', 'type', () => {});
  private legendRows = el('div', { class: 'pf-legend' });
  private legendGroup!: HTMLDetailsElement;
  private itemList = el('div', { class: 'pf-items' });
  private listed = '';

  constructor(
    private h: PanelHost,
    /** Boutons d'export, à la fin de l'onglet « Feuille ». */
    exports: HTMLElement[] = [],
  ) {
    this.inspector.hidden = true;
    this.root = el('div', { class: 'pano-controls' }, this.inspector, this.tabs.root);
    this.tabs.add({ id: 'view', label: 'Vue', title: 'Caméra, zoom et relief', icon: 'compass' }, ...this.viewTab());
    this.tabs.add({ id: 'paint', label: 'Peinture', title: 'Couleurs, forêt, ciel et montagnes du fond', icon: 'palette' }, ...this.paintTab());
    this.tabs.add({ id: 'lines', label: 'Tracés', title: 'Pistes, remontées, bâtiments, services, routes', icon: 'spline' }, ...this.linesTab());
    this.tabs.add({ id: 'texts', label: 'Textes', title: 'Taille, place et écriture des noms', icon: 'type' }, ...this.textsTab());
    this.tabs.add({ id: 'page', label: 'Feuille', title: 'Papier, légende, logos, textes et impression', icon: 'printer' }, ...this.pageTab(), ...exports);
    // Une seule rubrique visible : celle retenue la dernière fois.
    this.tabs.show(this.tabs.current, false);
  }

  // ---------- Petits raccourcis ----------
  private one<K extends keyof PanoramaSettings>(key: K) {
    return [() => this.h.s[key], (v: PanoramaSettings[K]) => this.h.set({ [key]: v } as Partial<PanoramaSettings>)] as const;
  }
  private forest<K extends keyof ForestLook>(key: K) {
    return [() => this.h.s.forest[key], (v: ForestLook[K]) => this.h.set({ forest: { ...this.h.s.forest, [key]: v } })] as const;
  }
  private back<K extends keyof Backdrop>(key: K) {
    return [() => this.h.s.backdrop[key], (v: Backdrop[K]) => this.h.set({ backdrop: { ...this.h.s.backdrop, [key]: v } })] as const;
  }
  private line<K extends keyof LineLook>(key: K) {
    return [() => this.h.s.lines[key], (v: LineLook[K]) => this.h.set({ lines: { ...this.h.s.lines, [key]: v } })] as const;
  }
  private page<K extends keyof PageLook>(key: K) {
    return [() => this.h.s.page[key], (v: PageLook[K]) => this.h.set({ page: { ...this.h.s.page, [key]: v } })] as const;
  }
  private legend<K extends keyof LegendLook>(key: K) {
    return [() => this.h.s.legend[key], (v: LegendLook[K]) => this.h.set({ legend: { ...this.h.s.legend, [key]: v } })] as const;
  }
  /** Bouton « Réglages d'origine » d'un onglet : annulable comme tout le reste. */
  private reset(keys: (keyof PanoramaSettings)[]): HTMLElement {
    return act('Réglages d’origine', 'Remet tous les réglages de cet onglet comme au départ (vous pourrez annuler)', 'rotate-ccw', () => {
      const from = { ...DEFAULT_PANORAMA, ...(this.h.preset ?? {}) };
      this.h.set(Object.fromEntries(keys.map((k) => [k, from[k]])));
    });
  }

  // ---------- Vue ----------
  private viewTab(): HTMLElement[] {
    const { f, h } = this;
    const { s } = h;
    return [
      el('p', { class: 'hint' }, 'Sur l’image : glissez pour déplacer la vue, molette ou deux doigts pour zoomer. Le bouton « Tourner » change l’angle.'),
      f.pick(
        'Zone peinte',
        () => [
          ['pistes', 'Le domaine skiable (pistes et remontées)'],
          ['domain', 'Toute la station et ses environs'],
          ['view', 'La zone visible sur la carte de l’Éditeur'],
        ],
        () => s.area,
        (v) => h.set(v === 'view' ? { area: 'view', bbox: h.mapBounds() } : { area: v as 'pistes' | 'domain' }),
      ),
      f.pick(
        'On regarde…',
        () => [...DIRECTIONS.map(([l, d]): [string, string] => [String(d), l]), ['map', 'comme la vue 3D de l’Éditeur'], ['free', 'autre (curseur)']],
        () => String(DIRECTIONS.find(([, d]) => d === s.bearing)?.[1] ?? 'free'),
        (v) => {
          if (v !== 'free') h.set({ bearing: v === 'map' ? Math.round(((h.mapBearing() % 360) + 360) % 360) : Number(v) });
        },
      ),
      f.slider('Direction', ...this.one('bearing'), { min: 0, max: 359, step: 1, show: (v) => `${Math.round(v)}° (${compass(v)})` }),
      f.slider('Inclinaison', () => tiltOf(s).tilt, (v) => h.set(fromTilt(v, tiltOf(s).spread)), { min: 18, max: 69, step: 1, show: (v) => `${degrees(v)} ${v < 30 ? '(de face)' : v > 55 ? '(d’en haut)' : ''}` }),
      f.slider('Zoom', () => s.zoom, (v) => h.zoomTo(v), { min: 0, max: 1, step: 0.01, def: 1, to: zoomToSlider, from: sliderToZoom, show: (v) => `× ${decimal(v, 2)}` }),
      el(
        'div',
        { class: 'pf-pair' },
        act('Les pistes en grand', 'Cadre l’image sur les pistes : le mieux pour lire tous les noms', 'scan', () => h.zoomToRuns()),
        act('Toute la zone', 'Zoom et position d’origine : toute la zone dans l’image', 'expand', () => h.set({ zoom: 1, panX: 0, panY: 0 })),
      ),
      group(
        'Relief',
        true,
        f.slider('Premier plan d’en haut, fond de face', () => tiltOf(s).spread, (v) => h.set(fromTilt(tiltOf(s).tilt, v)), { min: 0, max: 60, step: 1, show: degrees }),
        f.slider('Hauteur du relief', ...this.one('exaggeration'), { min: 1, max: 3, step: 0.05, def: 1.6, show: (v) => `× ${decimal(v, 2)}` }),
        f.slider('Sommets rehaussés', ...this.one('peaks'), { ...part, def: 0.45 }),
        f.slider('Fond resserré (profondeur)', ...this.one('converge'), { min: 0, max: 0.5, step: 0.02, def: 0.22 }),
      ),
      this.reset(['bearing', 'near', 'far', 'exaggeration', 'peaks', 'converge', 'zoom', 'panX', 'panY', 'area']),
    ];
  }

  // ---------- Peinture ----------
  private paintTab(): HTMLElement[] {
    const { f, h } = this;
    const { s } = h;
    const treeOnly = el(
      'div',
      { class: 'pf-stack' },
      f.pick('Forme des arbres', () => entries(TREE_SHAPES), () => s.forest.shape, (v) => this.forest('shape')[1](v as TreeShape)),
      f.slider('Taille des arbres', ...this.one('trees'), { min: 0.3, max: 2.5, step: 0.05, def: 1 }),
      f.slider('Nombre d’arbres', ...this.forest('density'), { min: 0.1, max: 2.5, step: 0.05, def: DEFAULT_FOREST.density }),
      f.slider('Mélange petits et grands', ...this.forest('variety'), { ...part, def: DEFAULT_FOREST.variety }),
      f.slider('Neige sur les branches', ...this.one('frost'), { ...part }),
      f.slider('Ombre sur la neige', ...this.forest('shadow'), { ...part, def: DEFAULT_FOREST.shadow }),
      f.slider('Sous-bois sombre', ...this.forest('floor'), { ...part, def: DEFAULT_FOREST.floor }),
      f.slider('Bande dégagée le long des tracés', ...this.forest('clear'), { min: 0, max: 80, step: 2, def: 0, show: (v) => (v ? `${Math.round(v)} m` : 'aucune') }),
      f.slider('Garder les arbres de plus de', ...this.forest('minHeight'), { min: 1, max: 20, step: 1, def: DEFAULT_FOREST.minHeight, show: (v) => `${Math.round(v)} m` }),
    );
    f.on(() => (treeOnly.hidden = !s.forest.on));
    const around = el(
      'div',
      { class: 'pf-stack' },
      f.slider('Hauteur des montagnes du fond', ...this.back('height'), { min: 0.6, max: 2.5, step: 0.05, def: DEFAULT_BACKDROP.height }),
      f.slider('Forêts des montagnes du fond', ...this.back('forest'), { ...part, def: DEFAULT_BACKDROP.forest }),
    );
    f.on(() => (around.hidden = !s.surroundings));
    return [
      f.pick(
        'Style',
        () => [...PALETTES.map((p): [string, string] => [p.id, p.label]), ['perso', 'Mes couleurs']],
        () => s.palette,
        (v) => {
          const p = PALETTES.find((x) => x.id === v);
          h.set(p ? { palette: p.id, colors: { ...p.colors }, frost: p.frost } : { palette: 'perso' });
        },
      ),
      el('div', { class: 'pano-colors' }, ...COLOR_LABELS.map(([k, l]) => f.color(l, () => s.colors[k], (v) => h.set({ palette: 'perso', colors: { ...s.colors, [k]: v } })))),
      f.slider('Soleil', ...this.one('sun'), { min: -150, max: 150, step: 5, def: -60, show: (v) => (Math.abs(v) < 15 ? 'dans le dos' : v < 0 ? 'à gauche' : 'à droite') }),
      group('Forêt', true, f.check('Peindre la forêt', ...this.forest('on')), treeOnly),
      group(
        'Ciel et arrière-plan',
        true,
        f.check('Montagnes autour (au fond et sur les côtés)', ...this.one('surroundings')),
        around,
        f.slider('Brume au loin', ...this.one('haze'), { ...part, def: 0.5 }),
        f.slider('Brume dans les vallées', ...this.back('mist'), { ...part, def: DEFAULT_BACKDROP.mist }),
        f.slider('Nuages', ...this.back('clouds'), { ...part, def: DEFAULT_BACKDROP.clouds, show: (v) => (v < 0.03 ? 'ciel pur' : percent(v)) }),
        f.slider('Traits sur les crêtes', ...this.back('ridges'), { min: 0, max: 1.5, step: 0.05, def: DEFAULT_BACKDROP.ridges }),
      ),
      this.reset(['palette', 'colors', 'frost', 'sun', 'trees', 'haze', 'surroundings', 'forest', 'backdrop']),
    ];
  }

  // ---------- Tracés ----------
  private linesTab(): HTMLElement[] {
    const { f, h } = this;
    const { s } = h;
    const thick = (min = 0.3) => ({ min, max: 4, step: 0.05, def: 1 });
    const block = (label: string, key: 'pistes' | 'lifts' | 'buildings' | 'services' | 'roads', ...more: HTMLElement[]) => {
      const box = el('div', { class: 'pf-stack pf-in' }, ...more);
      f.on(() => (box.hidden = !s[key]));
      return el('div', { class: 'pf-block' }, f.check(label, ...this.one(key)), box);
    };
    return [
      block('Pistes', 'pistes', f.slider('Épaisseur', ...this.line('piste'), thick()), f.slider('Liseré clair autour des traits', ...this.line('casing'), { min: 0, max: 3, step: 0.05, def: 1 })),
      block('Remontées', 'lifts', f.slider('Épaisseur', ...this.line('lift'), thick()), f.check('Pylônes', ...this.line('pylons'))),
      block('Bâtiments en relief', 'buildings', f.slider('Taille', ...this.line('buildings'), { min: 0.5, max: 4, step: 0.05, def: 1 })),
      block('Services (restaurants, parkings, secours…)', 'services', f.slider('Taille des pastilles', ...this.line('icons'), { min: 0.4, max: 3, step: 0.05, def: 1 })),
      block('Routes', 'roads', f.slider('Épaisseur', ...this.line('road'), thick())),
      el('p', { class: 'hint' }, 'Les couleurs des pistes et ce qui est sur le plan se règlent dans l’Éditeur.'),
      this.reset(['pistes', 'lifts', 'buildings', 'services', 'roads', 'lines']),
    ];
  }

  // ---------- Textes ----------
  private text<K extends keyof TextStyle>(key: K) {
    const { h } = this;
    return [
      () => h.s.texts[this.family][key],
      (v: TextStyle[K]) => h.set({ texts: { ...h.s.texts, [this.family]: { ...h.s.texts[this.family], [key]: v } } }),
    ] as const;
  }

  /** La case « afficher » de chaque famille ; les pistes et les remontées en ont une pour deux. */
  private shown(): [() => boolean, (v: boolean) => void] | undefined {
    const { h } = this;
    const key = ({ pistes: 'labels', lifts: 'labels', peaks: 'peakLabels', sectors: 'sectorLabels', places: 'placeLabels' } as const)[this.family as Exclude<TextFamily, 'title'>];
    return key && [() => h.s[key], (v) => h.set({ [key]: v })];
  }

  private textsTab(): HTMLElement[] {
    const { f, h } = this;
    const { s } = h;
    const all = (k: number) =>
      h.set({
        texts: Object.fromEntries(
          TEXT_FAMILIES.map(([id]) => [id, { ...s.texts[id], size: Math.round(Math.min(TEXT_MAX, Math.max(TEXT_MIN, s.texts[id].size * k)) * 100) / 100 }]),
        ) as PanoramaSettings['texts'],
      });
    const smaller = act('A−', 'Tous les textes plus petits', 'type', () => all(1 / 1.1));
    const bigger = act('A+', 'Tous les textes plus grands', 'type', () => all(1.1));
    const title = f.text('Texte du titre (vide : pas de titre)', ...this.one('title'), { placeholder: () => 'ex. Luchon-Superbagnères' });
    const show = f.check('Afficher ces noms', () => this.shown()?.[0]() ?? true, (v) => this.shown()?.[1](v));
    const look = f.pick('Présentation', () => entries(WAY_LOOKS), () => this.text('look')[0](), (v) => this.text('look')[1](v as WayLook));
    const count = f.slider('Nombre de sommets', ...this.one('peakCount'), { min: 1, max: 20, step: 1, def: 8, show: String });
    const style = el(
      'div',
      { class: 'pf-stack' },
      look,
      count,
      f.slider('Taille', () => this.text('size')[0](), (v) => this.text('size')[1](v), size()),
      f.pick('Écriture', fonts, () => this.text('font')[0](), (v) => this.text('font')[1](v as FontId)),
      f.slider('Contour blanc', () => this.text('halo')[0](), (v) => this.text('halo')[1](v), { min: 0, max: 2.5, step: 0.05, def: 1, show: (v) => (v ? percent(v) : 'aucun') }),
      f.color('Couleur', () => this.text('color')[0](), (v) => this.text('color')[1](v), { label: 'couleur d’origine', shown: () => FAMILY_INK[this.family] }),
      f.check('Italique', () => this.text('italic')[0](), (v) => this.text('italic')[1](v)),
    );
    f.on(() => {
      const way = this.family === 'pistes' || this.family === 'lifts';
      title.hidden = this.family !== 'title';
      show.hidden = this.family === 'title';
      look.hidden = !way;
      count.hidden = this.family !== 'peaks';
      style.hidden = !(this.shown()?.[0]() ?? !!s.title.trim());
      this.names.hidden = style.hidden || this.family === 'title';
    });
    const home = act('Remettre à leur place', 'Tous les textes déplacés à la main reprennent leur place', 'rotate-ccw', () => h.set({ offsets: {} }));
    const plain = act('Annuler les retouches', 'Les textes changés un par un reprennent l’aspect de leur famille', 'eraser', () => h.set({ edits: {} }));
    f.on(() => {
      home.disabled = !Object.keys(s.offsets).length;
      plain.disabled = !Object.keys(s.edits).length;
    });
    return [
      el('p', { class: 'hint' }, 'Touchez un nom sur l’image pour le changer tout seul, glissez-le pour le placer. Le nom d’une piste suit son tracé ; lâché loin, il reste à plat.'),
      el('div', { class: 'pf-pair' }, smaller, bigger),
      f.chips(
        'Famille de textes',
        TEXT_FAMILIES,
        () => this.family,
        (v) => {
          this.family = v;
          this.sync();
        },
      ),
      title,
      show,
      style,
      this.names,
      this.force,
      el('div', { class: 'pf-pair' }, home, plain),
      this.reset(['texts', 'peakCount', 'hiddenPeaks', 'hiddenPlaces']),
    ];
  }

  /** La liste des noms de la famille : œil pour cacher, clic pour retoucher. */
  private syncNames(): void {
    const { h, family } = this;
    const { s } = h;
    const fr = h.frame();
    type Row = { id: string; text: string; off: boolean; note?: string; flip: () => void };
    const rows: Row[] = [];
    this.force.hidden = true;
    if (family === 'peaks' || family === 'places') {
      const key = family === 'peaks' ? 'hiddenPeaks' : 'hiddenPlaces';
      const list = family === 'peaks' ? (fr.peaks ?? []).slice(0, 30).map((p) => ({ name: p.name, note: `${p.ele.toLocaleString('fr-FR')} m` })) : (fr.places ?? []).map((name) => ({ name, note: undefined }));
      for (const { name, note } of list) {
        const off = s[key].includes(name);
        rows.push({ id: `${family === 'peaks' ? 'peak' : 'place'}:${name}`, text: name, note, off, flip: () => h.set({ [key]: off ? s[key].filter((n) => n !== name) : [...s[key], name] }) });
      }
    } else {
      const prefix = { pistes: 'way:piste:', lifts: 'way:lift:', sectors: 'sector:', title: 'title' }[family];
      const seen = new Map<string, Row>();
      const flip = (id: string, off: boolean) => () => {
        const { hidden: _h, ...rest } = s.edits[id] ?? {};
        h.set({ edits: { ...s.edits, [id]: off ? rest : { ...rest, hidden: true } } });
      };
      for (const l of fr.labels ?? []) if (l.family === family) seen.set(l.id, { id: l.id, text: l.text, off: false, flip: flip(l.id, false) });
      for (const m of fr.missing ?? [])
        if (m.family === family && !seen.has(m.id))
          // Forcer sa place : comme si on l'avait posé à la main au milieu de son tracé.
          seen.set(m.id, { id: m.id, text: m.text, off: true, note: 'pas de place', flip: () => h.set({ offsets: { ...s.offsets, [m.id]: [0, 0] } }) });
      for (const [id, e] of Object.entries(s.edits)) if (e.hidden && id.startsWith(prefix)) seen.set(id, { id, text: e.text ?? id.slice(prefix.length), off: true, flip: flip(id, true) });
      const lost = (fr.missing ?? []).filter((m) => m.family === family);
      this.force.hidden = lost.length < 2;
      this.force.onclick = () => h.set({ offsets: { ...s.offsets, ...Object.fromEntries(lost.map((m) => [m.id, [0, 0] as [number, number]])) } });
      rows.push(...[...seen.values()].sort((a, b) => Number(a.off) - Number(b.off) || a.text.localeCompare(b.text, 'fr')));
    }
    const key = JSON.stringify([family, rows.map((r) => [r.id, r.text, r.off, r.note])]);
    if (key === this.listed) return;
    this.listed = key;
    this.names.replaceChildren(
      ...(rows.length
        ? rows.map((r) => {
            const eye = el('button', { type: 'button', class: 'pf-mini', title: r.off ? 'Afficher ce nom' : 'Cacher ce nom', 'aria-label': `${r.off ? 'Afficher' : 'Cacher'} ${r.text}` }, icon(r.off ? 'eye-off' : 'eye', 16));
            eye.addEventListener('click', r.flip);
            const name = el('button', { type: 'button', class: 'pf-name', title: 'Changer ce nom' }, r.text, ...(r.note ? [el('small', {}, r.note)] : []));
            name.disabled = r.off;
            name.addEventListener('click', () => h.select({ kind: 'label', id: r.id, family, text: r.text }));
            return el('div', { class: `pf-row${r.off ? ' off' : ''}` }, eye, name);
          })
        : [el('p', { class: 'hint' }, 'Les noms visibles sur l’image apparaîtront ici.')]),
    );
  }

  // ---------- Feuille ----------
  private pageTab(): HTMLElement[] {
    const { f, h } = this;
    const { s } = h;
    const format = f.pick(
      'Format de l’image',
      () => {
        const list = [...(h.pageRatio ? [['Toute la feuille du plan composé', h.pageRatio] as [string, number]] : []), ...FORMATS];
        if (!list.some(([, r]) => Math.abs(r - s.ratio) < 0.005)) list.push([`Autre (${decimal(s.ratio, 2)} : 1)`, s.ratio]);
        return list.map(([l, r]) => [String(r), l]);
      },
      () => String([...(h.pageRatio ? [h.pageRatio] : []), ...FORMATS.map(([, r]) => r)].find((r) => Math.abs(r - s.ratio) < 0.005) ?? s.ratio),
      (v) => h.set({ ratio: Number(v) }),
    );
    const side = f.chips('Sens de la feuille', [['land', 'Paysage'], ['port', 'Portrait']], () => (s.page.landscape ? 'land' : 'port'), (v) => this.page('landscape')[1](v === 'land'));
    f.on(() => {
      format.hidden = !!s.page.paper;
      side.hidden = !s.page.paper;
    });
    /** Une fraction de la largeur, écrite en millimètres si le papier est choisi. */
    const mm = (v: number) => {
      const p = paperSize(s.page);
      return !v ? 'aucune' : p ? `${Math.round(v * p[0])} mm` : percent(v);
    };
    const bandBox = el(
      'div',
      { class: 'pf-stack pf-in' },
      f.slider('Largeur du bandeau', ...this.page('bandSize'), { min: 0.03, max: 0.4, step: 0.005, def: 0.1, show: mm }),
      f.color('Couleur du bandeau', ...this.page('bandColor')),
    );
    f.on(() => (bandBox.hidden = s.page.band === 'none'));
    const papers = Object.entries(PAPER_LABELS).filter(([k]) => k !== 'custom') as [string, string][];

    const legendBox = el(
      'div',
      { class: 'pf-stack' },
      f.text('Titre de la légende', ...this.legend('title')),
      f.slider('Taille', ...this.legend('size'), { min: 0.4, max: 4, step: 0.05, def: 1 }),
      f.slider('Colonnes', ...this.legend('cols'), { min: 0, max: 8, step: 1, def: DEFAULT_LEGEND.cols, show: (v) => (v ? String(v) : 'automatique') }),
      f.pick('Écriture', fonts, () => s.legend.font, (v) => this.legend('font')[1](v as FontId)),
      el('div', { class: 'pano-colors' }, f.color('Texte', ...this.legend('color')), f.color('Fond', ...this.legend('back'))),
      f.slider('Fond visible', ...this.legend('opacity'), { ...part, def: DEFAULT_LEGEND.opacity, show: (v) => (v ? percent(v) : 'sans fond') }),
      f.check('Cadre autour', ...this.legend('frame')),
      this.corners(() => 'legend'),
      act('Placer automatiquement', 'Choisit la taille, les colonnes et la place : dans le bandeau s’il y en a un, sinon dans un coin de l’image', 'scan', () => h.placeLegend()),
      el('p', { class: 'pf-sub' }, 'Lignes : changez le texte ou la couleur, rangez, cachez, ajoutez.'),
      this.legendRows,
      el(
        'div',
        { class: 'pf-pair' },
        ...(
          [
            ['Trait', 'line'],
            ['Tirets', 'dash'],
            ['Point', 'dot'],
            ['Intertitre', 'title'],
          ] as const
        ).map(([label, own]) =>
          act(label, `Ajouter une ligne à la légende : ${label.toLowerCase()}`, 'plus', () => this.rows((r) => [...r, { key: newItemId(), own, label: own === 'title' ? 'Nouvelle rubrique' : 'Nouvelle ligne', color: '#1f6fd1' }])),
        ),
      ),
      act('Lignes d’origine', 'La légende reprend les lignes du plan, dans leur ordre', 'rotate-ccw', () => this.legend('rows')[1]([])),
    );
    f.on(() => (legendBox.hidden = !s.legend.on));
    this.legendGroup = group(
      'Légende',
      true,
      f.check('Afficher la légende', () => s.legend.on, (v) => {
        if (v) h.placeLegend();
        else this.legend('on')[1](false);
        h.select(v ? { kind: 'legend' } : undefined);
      }),
      legendBox,
    );
    return [
      f.pick('Papier', () => [['', 'Pas de papier : l’image seule'], ...papers], () => s.page.paper, (v) => this.page('paper')[1](v as PageLook['paper'])),
      side,
      format,
      group(
        'Marge et bandeau',
        false,
        f.slider('Marge', ...this.page('margin'), { min: 0, max: 0.1, step: 0.0025, def: 0, show: mm }),
        f.color('Couleur du papier', ...this.page('paperColor')),
        f.pick('Bandeau pour la légende et les logos', () => entries(BAND_SIDES), () => s.page.band, (v) => this.page('band')[1](v as BandSide)),
        bandBox,
      ),
      this.legendGroup,
      group(
        'Logos et textes',
        true,
        el('div', { class: 'pf-pair' }, act('Logo…', 'Ajouter un logo (PNG, JPG ou SVG) ; vous pouvez aussi déposer le fichier sur l’image', 'upload', () => h.addLogo()), act('Texte', 'Ajouter un texte libre sur la feuille', 'type', () => h.addText())),
        el('p', { class: 'hint' }, 'Vous pouvez aussi déposer un logo directement sur l’image, puis le glisser et l’agrandir avec ses poignées.'),
        this.itemList,
      ),
      group(
        'Finesse',
        false,
        f.pick('PDF et impression', () => PAGE_DPI.map((d): [string, string] => [String(d), `${d} points par pouce${d === 200 ? ' (conseillé)' : d === 300 ? ' (imprimeur)' : d === 100 ? ' (grand panneau)' : ''}`]), () => String(s.page.dpi), (v) => this.page('dpi')[1](Number(v))),
        f.pick('Image PNG', () => PANORAMA_WIDTHS.map((w): [string, string] => [String(w), `${w} pixels de large${w === 2400 ? ' (conseillé)' : ''}`]), () => String(s.width), (v) => h.set({ width: Number(v) })),
      ),
    ];
  }

  private corners(id: () => string): HTMLElement {
    const row = el('div', { class: 'pf-corners', role: 'group', 'aria-label': 'Ranger dans un coin' });
    for (const [c, title] of [
      ['tl', 'En haut à gauche'],
      ['tr', 'En haut à droite'],
      ['c', 'Au milieu'],
      ['bl', 'En bas à gauche'],
      ['br', 'En bas à droite'],
    ] as const) {
      const b = el('button', { type: 'button', title, 'aria-label': title, 'data-corner': c }, el('i'));
      b.addEventListener('click', () => this.h.toCorner(id(), c));
      row.append(b);
    }
    return el('div', { class: 'flat-row' }, el('span', {}, 'Place sur la feuille'), row);
  }

  private rows(change: (rows: LegendRow[]) => LegendRow[]): void {
    this.h.set({ legend: editLegend(this.h.s.legend, this.h.plan(), change) });
  }

  private syncLegend(): void {
    const { h } = this;
    const lines = legendLines(h.s.legend, h.plan());
    // On ne refait pas la liste pendant qu'on écrit dedans.
    if (this.legendRows.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement && this.legendRows.childElementCount === lines.length) return;
    const patch = (key: string, p: Partial<LegendRow>) => this.rows((rows) => rows.map((r) => (r.key === key ? { ...r, ...p } : r)));
    const move = (key: string, d: number) =>
      this.rows((rows) => {
        const i = rows.findIndex((r) => r.key === key);
        const j = i + d;
        if (i < 0 || j < 0 || j >= rows.length) return rows;
        const out = [...rows];
        [out[i], out[j]] = [out[j], out[i]];
        return out;
      });
    this.legendRows.replaceChildren(
      ...lines.map((l, i) => {
        const mini = (glyph: Parameters<typeof icon>[0], title: string, go: () => void, off = false) => {
          const b = el('button', { type: 'button', class: 'pf-mini', title, 'aria-label': `${title} : ${l.label}` }, icon(glyph, 16));
          b.disabled = off;
          b.addEventListener('click', go);
          return b;
        };
        const label = el('input', { type: 'text', value: l.label, 'aria-label': 'Texte de la ligne', placeholder: l.own ? '' : l.key });
        label.addEventListener('input', () => patch(l.key, { label: label.value }));
        const color = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(l.color ?? '') ? l.color! : '#888888', 'aria-label': `Couleur : ${l.label}` });
        color.disabled = !!l.title;
        color.addEventListener('input', () => patch(l.key, { color: color.value }));
        return el(
          'div',
          { class: `pf-row${l.hidden ? ' off' : ''}` },
          mini(l.hidden ? 'eye-off' : 'eye', l.hidden ? 'Afficher' : 'Cacher', () => patch(l.key, { hidden: !l.hidden })),
          color,
          label,
          mini('chevron-up', 'Monter', () => move(l.key, -1), i === 0),
          mini('chevron-down', 'Descendre', () => move(l.key, 1), i === lines.length - 1),
          ...(l.own ? [mini('trash', 'Supprimer', () => this.rows((rows) => rows.filter((r) => r.key !== l.key)))] : []),
        );
      }),
    );
  }

  private syncItems(): void {
    const { h } = this;
    const sel = h.selection();
    this.itemList.replaceChildren(
      ...h.s.items.map((it) => {
        const b = el('button', { type: 'button', class: `pf-name${sel?.kind === 'item' && sel.id === it.id ? ' on' : ''}` });
        if (it.src) b.append(el('img', { src: it.src, alt: '' }), 'Logo');
        else b.append(icon('type', 16), (it.text ?? '').split('\n')[0].slice(0, 40) || 'Texte');
        b.addEventListener('click', () => h.select({ kind: 'item', id: it.id }));
        return el('div', { class: 'pf-row' }, b);
      }),
    );
  }

  // ---------- Ce qui est sélectionné ----------
  /** Ouvre les réglages de ce qu'on vient de toucher. */
  showSelection(sel: Selection): void {
    this.picked = new Fields();
    const name = sel?.kind === 'label' ? FAMILY_ONE[sel.family] : sel?.kind === 'item' ? (this.item(sel.id)?.kind === 'logo' ? 'Logo' : 'Texte') : '';
    this.inspector.hidden = !name;
    if (sel?.kind === 'legend') {
      this.tabs.show('page');
      this.legendGroup.open = true;
    }
    if (!name || !sel || sel.kind === 'legend') return;
    const close = el('button', { type: 'button', class: 'pf-mini', title: 'Fermer', 'aria-label': 'Fermer' }, icon('x', 16));
    close.addEventListener('click', () => this.h.select(undefined));
    this.inspector.replaceChildren(el('div', { class: 'pf-head' }, el('strong', {}, name), close), ...(sel.kind === 'label' ? this.labelFields(sel) : this.itemFields(sel.id)));
    if (sel.kind === 'label') this.family = sel.family;
    this.root.closest('.flat-side')?.scrollTo({ top: 0 });
  }

  private labelFields(sel: Extract<Selection, { kind: 'label' }>): HTMLElement[] {
    const { h, picked: f } = this;
    const { s } = h;
    const edit = (patch: LabelEdit) => {
      const next = Object.fromEntries(Object.entries({ ...s.edits[sel.id], ...patch }).filter(([, v]) => v !== undefined && v !== ''));
      const { [sel.id]: _old, ...rest } = s.edits;
      h.set({ edits: Object.keys(next).length ? { ...rest, [sel.id]: next } : rest });
    };
    const e = () => s.edits[sel.id] ?? {};
    const original = sel.family === 'title' ? s.title : sel.id.replace(/^(way:piste|way:lift|peak|sector|place):/, sel.family === 'sectors' ? 'Secteur ' : '');
    const text =
      sel.family === 'title'
        ? f.text('Texte', () => s.title, (v) => h.set({ title: v }))
        : f.text('Texte sur le plan', () => e().text ?? original, (v) => edit({ text: v.trim() && v !== original ? v : undefined }), { placeholder: () => original });
    const place = act('À sa place', 'Le texte reprend sa place d’origine', 'rotate-ccw', () => {
      const { [sel.id]: _o, ...rest } = s.offsets;
      h.set({ offsets: rest });
    });
    f.on(() => (place.disabled = !s.offsets[sel.id]));
    return [
      text,
      f.slider('Taille', () => e().size ?? 1, (v) => edit({ size: v === 1 ? undefined : v }), size()),
      f.slider('Rotation', () => e().turn ?? 0, (v) => edit({ turn: v || undefined }), { min: -180, max: 180, step: 1, def: 0, show: degrees }),
      f.color('Couleur', () => e().color ?? '', (v) => edit({ color: v || undefined }), { label: 'couleur de la famille', shown: () => s.texts[sel.family].color || FAMILY_INK[sel.family] }),
      el(
        'div',
        { class: 'pf-pair' },
        place,
        act('Cacher', 'Ne pas écrire ce nom sur le plan', 'eye-off', () => {
          h.select(undefined);
          if (sel.family === 'peaks') h.set({ hiddenPeaks: [...s.hiddenPeaks, original] });
          else if (sel.family === 'places') h.set({ hiddenPlaces: [...s.hiddenPlaces, original] });
          else if (sel.family === 'title') h.set({ title: '' });
          else edit({ hidden: true });
        }),
      ),
    ];
  }

  private item(id: string): PageItem | undefined {
    return this.h.s.items.find((i) => i.id === id);
  }

  private itemFields(id: string): HTMLElement[] {
    const { h, picked: f } = this;
    const it = () => this.item(id) ?? this.h.s.items[0];
    const edit = (patch: Partial<PageItem>) => h.set({ items: h.s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) });
    const logo = it().kind === 'logo';
    const move = (d: number) => {
      const list = [...h.s.items];
      const i = list.findIndex((x) => x.id === id);
      const j = i + d;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      h.set({ items: list });
    };
    const style = (key: 'bold' | 'italic', label: string) => f.check(label, () => it()[key], (v) => edit({ [key]: v }));
    return [
      ...(logo
        ? [f.slider('Largeur', () => it().size, (v) => edit({ size: v }), { min: 0.01, max: 1, step: 0.005, show: percent })]
        : [
            f.text('Texte', () => it().text ?? '', (v) => edit({ text: v }), { lines: 2 }),
            f.slider('Taille', () => it().size, (v) => edit({ size: v }), { min: 0.004, max: 0.15, step: 0.001, def: 0.02, show: (v) => { const p = paperSize(h.s.page); return p ? `${decimal(v * p[0], 1)} mm` : percent(v / 0.02); } }),
            f.pick('Écriture', fonts, () => it().font, (v) => edit({ font: v as FontId })),
            el('div', { class: 'pf-pair' }, style('bold', 'Gras'), style('italic', 'Italique')),
            f.chips('Alignement', [['left', 'Gauche'], ['center', 'Milieu'], ['right', 'Droite']], () => it().align, (v) => edit({ align: v })),
            f.color('Couleur', () => it().color, (v) => edit({ color: v })),
            f.slider('Contour blanc', () => it().halo, (v) => edit({ halo: v }), { min: 0, max: 2.5, step: 0.05, def: 1, show: (v) => (v ? percent(v) : 'aucun') }),
          ]),
      f.color('Fond', () => it().back, (v) => edit({ back: v }), { label: 'sans fond', shown: () => '#ffffff' }),
      f.slider('Rotation', () => it().turn, (v) => edit({ turn: v }), { min: -180, max: 180, step: 1, def: 0, show: degrees }),
      ...(logo
        ? [
            f.slider('Visible à', () => it().opacity, (v) => edit({ opacity: v }), { min: 0.05, max: 1, step: 0.05, def: 1 }),
            act('Enlever le fond uni', 'Rend transparent le carré blanc (ou de couleur) autour du logo', 'eraser', async () => {
              const src = it().src;
              const out = src && (await withoutBackground(src).catch(() => undefined));
              if (out) edit({ src: out.src, aspect: out.aspect });
              else h.say('Ce logo n’a pas de fond uni à enlever.');
            }),
          ]
        : []),
      this.corners(() => id),
      el(
        'div',
        { class: 'pf-pair' },
        act('', 'Passer derrière', 'chevron-down', () => move(-1)),
        act('', 'Passer devant', 'chevron-up', () => move(1)),
        act('', 'Copier', 'copy', () => {
          const c = { ...it(), id: newItemId(), x: it().x + 0.02, y: it().y + 0.02 };
          h.set({ items: [...h.s.items, c] });
          h.select({ kind: 'item', id: c.id });
        }),
        act('', 'Supprimer', 'trash', () => {
          h.select(undefined);
          h.set({ items: h.s.items.filter((i) => i.id !== id) });
        }),
      ),
    ];
  }

  /** Les réglages ont changé (ici, sur l'image, ou par « annuler »). */
  sync(): void {
    this.f.sync();
    if (!this.inspector.hidden) this.picked.sync();
    this.syncNames();
    this.syncLegend();
    this.syncItems();
  }
}

