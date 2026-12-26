/**
 * Le panneau de gauche de l'éditeur, en sous-onglets : « Projet » (données et
 * fichiers), « Calques » (fond de carte, filtres et couleurs) ; les autres
 * rubriques (Style, Vue, Bulles) y sont ajoutées par l'application.
 */
import { BASEMAPS } from '../map/basemaps';
import { CALQUES, type Calque, type LegendItem } from '../map/calques';
import type { PlanMap } from '../map/planMap';
import { SIZE_MAX, SIZE_MIN } from '../map/legend';
import type { PlanCollection } from '../osm/convert';
import { ACTIVE_STATIONS } from '../stations';
import { button } from './dom';
import { glyphNode } from './glyphs';
import { SubTabs } from './subTabs';

export interface PanelCallbacks {
  onStation(id: string): void;
  onReload(): void;
  onLoadView(): void;
  onExport(): void;
  onSaveFile(): void;
  onOpenFile(file: File): void;
  onImportFile(file: File): void;
  onResetProject(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else e.setAttribute(k, v);
  }
  e.append(...children);
  return e;
}

function swatch(item: { color?: string; icon?: string; dashed?: boolean }): HTMLElement {
  if (item.icon) {
    const s = el('span', { class: 'swatch icon' }, glyphNode(item.icon, 12));
    s.style.background = item.color ?? '#888';
    return s;
  }
  const s = el('span', { class: item.dashed ? 'swatch dashed' : 'swatch' });
  s.style.setProperty('--c', item.color ?? '#888');
  return s;
}

export class Panel {
  private status: HTMLElement;
  private projectStatus: HTMLElement;
  private viewStatus: HTMLElement;
  private counts = new Map<string, HTMLElement>();
  private legendSync: (() => void)[] = [];
  readonly tabs = new SubTabs('Rubriques de l’éditeur', 'plan-des-pistes:rubrique');

  constructor(
    root: HTMLElement,
    private planMap: PlanMap,
    stationId: string,
    cb: PanelCallbacks,
  ) {
    // --- Station ---
    // Une seule station pour l'instant : le choix n'apparaît que s'il y en a plusieurs.
    const select = el('select', { id: 'station-select' });
    for (const s of ACTIVE_STATIONS) select.append(el('option', { value: s.id }, s.name));
    select.value = stationId;
    select.hidden = ACTIVE_STATIONS.length < 2;
    select.addEventListener('change', () => cb.onStation(select.value));

    const reload = button('Retélécharger', 'Ignorer la mémoire et retélécharger les données OpenStreetMap', cb.onReload, '', 'refresh');
    const loadView = button('Zone affichée', 'Charger les données de la zone affichée à l’écran', cb.onLoadView, '', 'scan');
    const exportBtn = button('Exporter', 'Enregistrer les données au format GeoJSON', cb.onExport, '', 'download');

    this.status = el('p', { class: 'status', role: 'status' }, '');
    this.viewStatus = el('p', { class: 'status' }, '');

    const stationSection = el(
      'section',
      {},
      el('h2', {}, 'Données de la carte'),
      select,
      this.status,
      this.viewStatus,
      el(
        'details',
        { class: 'more' },
        el('summary', {}, 'Mettre à jour ou exporter…'),
        el('p', { class: 'hint' }, 'Vos modifications sont gardées quand on retélécharge les données d’OpenStreetMap.'),
        el('div', { class: 'buttons' }, reload, loadView, exportBtn),
      ),
    );

    // --- Projet ---
    const saveBtn = button('Copie fichier', 'Garder une copie du projet dans un fichier (l’enregistrement normal est automatique)', cb.onSaveFile, '', 'save');
    const fileInput = el('input', { type: 'file', accept: '.json,application/json', hidden: '' });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (file) cb.onOpenFile(file);
      fileInput.value = '';
    });
    const openBtn = button('Ouvrir', 'Ouvrir une copie enregistrée dans un fichier', () => fileInput.click(), '', 'folder-open');
    // Pas de filtre « accept » : sur iPad, les fichiers .kml / .kmz seraient grisés
    // (le système ne connaît pas ces formats). Le format est reconnu d'après le contenu.
    const importInput = el('input', { type: 'file', hidden: '', 'data-import': '' });
    importInput.addEventListener('change', () => {
      const file = importInput.files?.[0];
      if (file) cb.onImportFile(file);
      importInput.value = '';
    });
    const importBtn = button(
      'Importer KMZ…',
      'Ajouter au plan les objets d’un fichier KMZ, KML (Google Earth), GPX ou GeoJSON',
      () => importInput.click(),
      '',
      'upload',
    );
    const resetBtn = button('Repartir de zéro', 'Effacer les modifications et repartir des données OpenStreetMap', cb.onResetProject, '', 'rotate-ccw');
    this.projectStatus = el('p', { class: 'status saved' }, 'Vos modifications s’enregistrent toutes seules.');
    const projectSection = el(
      'section',
      {},
      el('h2', {}, 'Projet'),
      this.projectStatus,
      el('div', { class: 'buttons wrap' }, importBtn, saveBtn, openBtn),
      fileInput,
      importInput,
      el('details', { class: 'more' }, el('summary', {}, 'Tout recommencer…'), el('p', { class: 'hint' }, 'Efface toutes les modifications du plan et repart des données d’OpenStreetMap.'), el('div', { class: 'buttons' }, resetBtn)),
    );

    // --- Fond de carte ---
    const basemapList = el('div', { class: 'radio-list' });
    for (const b of BASEMAPS) {
      const input = el('input', { type: 'radio', name: 'basemap', value: b.id });
      if (b.id === 'neutral') input.checked = true;
      input.addEventListener('change', () => planMap.setBasemap(b.id));
      basemapList.append(el('label', {}, input, ' ', b.label));
    }
    const opacity = el('input', { type: 'range', min: '0', max: '1', step: '0.05', value: '1' });
    opacity.addEventListener('input', () => planMap.setBasemapOpacity(Number(opacity.value)));
    // Un thème peut changer le fond de carte : on met les boutons à jour.
    planMap.onBasemapChange((id, value) => {
      const radio = basemapList.querySelector<HTMLInputElement>(`input[value="${id}"]`);
      if (radio) radio.checked = true;
      opacity.value = String(value);
    });
    const basemapSection = el(
      'section',
      {},
      el('h2', {}, 'Fond de carte'),
      basemapList,
      el('label', { class: 'slider' }, 'Transparence du fond ', opacity),
    );

    // --- Calques ---
    const calqueSection = el('section', {}, el('h2', {}, 'Calques'));
    const groups = [...new Set(CALQUES.map((c) => c.group))];
    for (const g of groups) {
      calqueSection.append(el('h3', {}, g));
      for (const c of CALQUES.filter((x) => x.group === g)) calqueSection.append(this.calqueRow(c));
    }

    this.tabs.add({ id: 'projet', label: 'Projet', title: 'Données, enregistrement et import de fichiers', icon: 'folder-open' }, projectSection, stationSection);
    this.tabs.add({ id: 'calques', label: 'Calques', title: 'Fond de carte, calques, filtres et couleurs', icon: 'layers' }, basemapSection, calqueSection);
    root.append(this.tabs.root);

    // La légende a changé (réglage, ouverture d'un projet) : on met les boutons à jour.
    planMap.onLegendChange(() => this.legendSync.forEach((fn) => fn()));

    // Si un calque est affiché par l'éditeur, on coche sa case.
    planMap.onVisibilityChange((id, on) => {
      const box = root.querySelector<HTMLInputElement>(`input[data-calque="${id}"]:not([data-kind])`);
      if (box) box.checked = on;
    });
  }

  private calqueRow(c: Calque): HTMLElement {
    const check = el('input', { type: 'checkbox', 'data-calque': c.id });
    check.checked = this.planMap.isVisible(c.id);
    check.addEventListener('change', () => this.planMap.setVisible(c.id, check.checked));
    const count = el('span', { class: 'count' });
    this.counts.set(c.id, count);
    const head = el('label', { class: 'calque' }, check, swatch({ color: c.swatch }), el('span', { class: 'name' }, c.label), count);

    if (c.intensity !== undefined) {
      const range = el('input', {
        type: 'range',
        min: '0',
        max: '1',
        step: '0.05',
        value: String(c.intensity),
        'aria-label': `Intensité : ${c.label}`,
      });
      range.addEventListener('input', () => this.planMap.setIntensity(c.id, Number(range.value)));
      this.planMap.onIntensityChange((id, value) => {
        if (id === c.id) range.value = String(value);
      });
      return el('div', { class: 'calque-row' }, head, el('label', { class: 'slider item-slider' }, 'Intensité', range));
    }
    if (!c.items) return el('div', { class: 'calque-row' }, head);

    head.querySelector('.swatch')?.remove();
    const details = el('details', {}, el('summary', {}, 'Détail'));
    for (const item of c.items) details.append(this.itemRow(c, item));
    return el('div', { class: 'calque-row' }, head, details);
  }

  private itemRow(c: Calque, item: LegendItem): HTMLElement {
    const check = el('input', { type: 'checkbox', 'data-calque': c.id, 'data-kind': item.kind });
    check.checked = this.planMap.isKindVisible(c.id, item.kind);
    check.addEventListener('change', () => this.planMap.setKindVisible(c.id, item.kind, check.checked));
    const count = el('span', { class: 'count' });
    this.counts.set(`${c.id}/${item.kind}`, count);
    const label = el('label', { class: 'item' }, check, swatch(item), el('span', { class: 'name' }, item.label), count);

    const symbols = c.layers.filter((l) => l.type === 'symbol');
    const hasText = symbols.some((l) => 'layout' in l && l.layout && 'text-field' in l.layout);
    if (symbols.length === 0) {
      this.legendSync.push(() => (check.checked = this.planMap.isKindVisible(c.id, item.kind)));
      return label;
    }

    // Nom (ou numéro) affiché ou masqué : par exemple les numéros des canons.
    const nameBtn = button('', 'Afficher ou masquer le nom (ou le numéro)', () => {}, 'item-btn', 'tag');
    nameBtn.addEventListener('click', () => {
      this.planMap.setKindLabelVisible(c.id, item.kind, !this.planMap.isKindLabelVisible(c.id, item.kind));
    });
    if (!hasText) nameBtn.hidden = true;

    // Taille de l'icône et du nom de cet élément.
    const sizeBtn = button('', 'Taille de l’icône et du nom', () => {}, 'item-btn', 'move-vertical');
    const range = el('input', {
      type: 'range',
      min: String(SIZE_MIN),
      max: String(SIZE_MAX),
      step: '0.05',
      'aria-label': `Taille : ${item.label}`,
    });
    const out = el('output');
    const resetBtn = button('', 'Taille normale', () => {}, 'item-btn', 'rotate-ccw');
    const sizeRow = el('div', { class: 'item-size', hidden: '' }, el('span', {}, 'Taille'), range, out, resetBtn);
    sizeBtn.addEventListener('click', () => {
      sizeRow.hidden = !sizeRow.hidden;
      sizeBtn.setAttribute('aria-expanded', String(!sizeRow.hidden));
    });
    range.addEventListener('input', () => this.planMap.setKindSize(c.id, item.kind, Number(range.value)));
    resetBtn.addEventListener('click', () => this.planMap.setKindSize(c.id, item.kind, 1));

    const sync = () => {
      check.checked = this.planMap.isKindVisible(c.id, item.kind);
      const shown = this.planMap.isKindLabelVisible(c.id, item.kind);
      nameBtn.classList.toggle('off', !shown);
      nameBtn.setAttribute('aria-pressed', String(shown));
      nameBtn.title = shown ? 'Nom affiché — toucher pour le masquer' : 'Nom masqué — toucher pour l’afficher';
      const size = this.planMap.kindSize(c.id, item.kind);
      range.value = String(size);
      out.textContent = `${Math.round(size * 100)} %`;
      sizeBtn.classList.toggle('changed', Math.abs(size - 1) > 0.001);
    };
    sync();
    this.legendSync.push(sync);
    return el('div', { class: 'item-row' }, el('div', { class: 'item-line' }, label, nameBtn, sizeBtn), sizeRow);
  }

  /** Message lié à la vue (chargement des arbres 3D…), affiché sous la station. */
  setViewStatus(msg: string): void {
    this.viewStatus.textContent = msg;
  }

  setProjectStatus(msg: string): void {
    this.projectStatus.textContent = msg;
  }

  setStatus(msg: string, kind: 'info' | 'error' = 'info'): void {
    this.status.textContent = msg;
    this.status.classList.toggle('error', kind === 'error');
  }

  /** Affiche le nombre d'objets trouvés pour chaque calque et sous-catégorie. */
  updateCounts(data: PlanCollection): void {
    const n = new Map<string, number>();
    for (const f of data.features) {
      const { layer, kind } = f.properties;
      n.set(layer, (n.get(layer) ?? 0) + 1);
      n.set(`${layer}/${kind}`, (n.get(`${layer}/${kind}`) ?? 0) + 1);
    }
    for (const [key, span] of this.counts) {
      const v = n.get(key);
      span.textContent = v ? String(v) : '';
      span.closest('label')?.classList.toggle('empty', !v && key.includes('/'));
    }
  }
}
