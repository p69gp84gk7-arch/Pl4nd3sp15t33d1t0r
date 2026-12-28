/**
 * Section « Vue et ambiance » du panneau : vue 3D, angle de cadrage,
 * hauteur du relief, hiver / été, et cadrages enregistrés.
 */
import { askText } from './ask';
import { icon } from './glyphs';
import { AMBIANCES, type AmbianceId } from '../map/ambiance';
import type { PlanMap } from '../map/planMap';
import type { ComposeSettings } from '../flatten/page';
import type { LegendEntry } from '../flatten/compose';
import type { SectorBox } from '../flatten/sectorsPreset';
import type { PanoramaSource } from '../panorama/panoramaDialog';
import type { PanoramaSettings } from '../panorama/projection';

/** Un cadrage enregistré : où regarde la caméra. */
export interface Cadrage {
  name: string;
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
  view3d: boolean;
}

/** Réglages de vue enregistrés avec le projet. */
export interface ViewSettings {
  ambiance: AmbianceId;
  view3d: boolean;
  exaggeration: number;
  cadrages: Cadrage[];
  /** La page composée : papier, orientation, vues posées dessus (étape 5 : une seule vue). */
  flat?: ComposeSettings;
  /** La vue réglée dans l'onglet « Perspective ». */
  perspective?: PanoramaSettings;
}

export const DEFAULT_VIEW: ViewSettings = { ambiance: 'winter', view3d: false, exaggeration: 1.3, cadrages: [] };

function slider(min: number, max: number, step: number, value: number, label: string): HTMLInputElement {
  const r = document.createElement('input');
  r.type = 'range';
  r.min = String(min);
  r.max = String(max);
  r.step = String(step);
  r.value = String(value);
  r.setAttribute('aria-label', label);
  return r;
}

function row(label: string, control: HTMLElement, output?: HTMLElement): HTMLElement {
  const l = document.createElement('label');
  l.className = 'slider view-row';
  const span = document.createElement('span');
  span.className = 'view-label';
  span.textContent = label;
  l.append(span, control);
  if (output) l.append(output);
  return l;
}

const compass = (deg: number): string => {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];
  return `${Math.round(deg)}° ${names[Math.round(((deg % 360) + 360) % 360 / 45) % 8]}`;
};

export class ViewSection {
  readonly root: HTMLElement;
  private settings: ViewSettings = structuredClone(DEFAULT_VIEW);
  private check3d: HTMLInputElement;
  private bearing: HTMLInputElement;
  private bearingOut: HTMLElement;
  private pitch: HTMLInputElement;
  private pitchOut: HTMLElement;
  private exag: HTMLInputElement;
  private exagOut: HTMLElement;
  private ambianceInputs = new Map<AmbianceId, HTMLInputElement>();
  private cadrageList: HTMLElement;
  /** Appelé juste avant de photographier la vue (ex. pour enlever la sélection). */
  beforeCapture?: () => void;
  /** Clé des photos de la composition dans le navigateur (une par station). */
  storeKey: () => string = () => 'plan';
  /** Les éléments affichés sur le plan, pour la légende de la page composée. */
  legendEntries: () => LegendEntry[] = () => [];
  /** Secteurs du domaine dessinés sur le plan, et emprise du domaine (« Plan des secteurs »). */
  sectorBoxes: () => SectorBox[] = () => [];
  domainOf: () => SectorBox['bbox'] | undefined = () => undefined;
  /** Relief, pistes et forêts pour le panorama peint. */
  panoramaSource: () => PanoramaSource | undefined = () => undefined;

  constructor(
    private planMap: PlanMap,
    private onChange: (s: ViewSettings) => void,
  ) {
    const map = planMap.map;
    this.root = document.createElement('section');
    const h2 = document.createElement('h2');
    h2.textContent = 'Vue et ambiance';

    // Vue 3D
    this.check3d = document.createElement('input');
    this.check3d.type = 'checkbox';
    this.check3d.dataset.view = '3d';
    this.check3d.addEventListener('change', () => {
      planMap.setView3D(this.check3d.checked);
      this.settings.view3d = this.check3d.checked;
      this.changed();
    });
    const label3d = document.createElement('label');
    label3d.className = 'calque';
    label3d.append(this.check3d, ' Vue 3D avec le relief (LiDAR IGN)');

    // Orientation et inclinaison de la caméra
    this.bearing = slider(-180, 180, 1, 0, 'Orientation');
    this.bearingOut = document.createElement('output');
    this.bearing.addEventListener('input', () => map.setBearing(Number(this.bearing.value)));
    const north = document.createElement('button');
    north.type = 'button';
    north.className = 'mini';
    north.textContent = 'Nord';
    north.title = 'Remettre le nord en haut';
    north.addEventListener('click', (e) => {
      e.preventDefault();
      map.easeTo({ bearing: 0, freezeElevation: true });
    });

    this.pitch = slider(0, 85, 1, 0, 'Inclinaison');
    this.pitchOut = document.createElement('output');
    this.pitch.addEventListener('input', () => map.setPitch(Number(this.pitch.value)));

    this.exag = slider(1, 3, 0.1, this.settings.exaggeration, 'Hauteur du relief');
    this.exagOut = document.createElement('output');
    this.exag.addEventListener('input', () => {
      const v = Number(this.exag.value);
      planMap.setExaggeration(v);
      this.settings.exaggeration = v;
      this.exagOut.textContent = `×${v.toFixed(1)}`;
    });
    this.exag.addEventListener('change', () => this.changed());

    // Ambiance
    const ambianceBox = document.createElement('div');
    ambianceBox.className = 'radio-list ambiance';
    for (const a of Object.values(AMBIANCES)) {
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'ambiance';
      input.value = a.id;
      input.addEventListener('change', () => {
        planMap.setAmbiance(a.id);
        this.settings.ambiance = a.id;
        this.changed();
      });
      this.ambianceInputs.set(a.id, input);
      const l = document.createElement('label');
      l.append(input, ' ', a.label);
      ambianceBox.append(l);
    }

    // Cadrages enregistrés
    const saveCadrage = document.createElement('button');
    saveCadrage.type = 'button';
    saveCadrage.append(icon('plus'), 'Enregistrer ce cadrage');
    saveCadrage.addEventListener('click', () => this.addCadrage());
    this.cadrageList = document.createElement('div');
    this.cadrageList.className = 'cadrages';
    const h3 = document.createElement('h3');
    h3.textContent = 'Cadrages enregistrés';

    const buttons = document.createElement('div');
    buttons.className = 'buttons';
    buttons.append(saveCadrage);

    // Composer le plan (mise à plat) et l'imprimer
    const h3flat = document.createElement('h3');
    h3flat.textContent = 'Composer le plan et l’imprimer';
    const flatHint = document.createElement('p');
    flatHint.className = 'hint';
    flatHint.textContent =
      'Posez sur une page (portrait ou paysage) une vue par secteur, chacune orientée sous son meilleur angle, puis assemblez-les comme un plan des pistes peint.';
    const flatBtn = document.createElement('button');
    flatBtn.type = 'button';
    flatBtn.className = 'primary wide';
    flatBtn.append(icon('printer'), 'Composer le plan et imprimer…');
    flatBtn.addEventListener('click', async () => {
      flatBtn.disabled = true;
      try {
        await this.openComposer();
      } finally {
        flatBtn.disabled = false;
      }
    });

    this.root.append(
      h2,
      label3d,
      row('Orientation', this.bearing, this.bearingOut),
      north,
      row('Inclinaison', this.pitch, this.pitchOut),
      row('Hauteur du relief', this.exag, this.exagOut),
      ambianceBox,
      h3,
      this.cadrageList,
      buttons,
      h3flat,
      flatHint,
      flatBtn,
    );

    map.on('move', () => this.syncCamera());
    this.syncCamera();
    this.render();
  }

  /** Ouvre « Composer le plan » ; avec `addPerspective`, la vue de l'onglet Perspective y est posée tout de suite. */
  async openComposer(addPerspective = false): Promise<void> {
    // La mise en page n'est téléchargée qu'au moment de s'en servir.
    const { openFlatDialog } = await import('../flatten/flatDialog');
    this.beforeCapture?.();
    const result = await openFlatDialog(this.planMap, this.settings.flat, {
      storeKey: this.storeKey(),
      cadrages: this.settings.cadrages,
      beforeCapture: () => this.beforeCapture?.(),
      legend: () => this.legendEntries(),
      sectors: () => this.sectorBoxes(),
      domain: this.domainOf(),
      panorama: this.panoramaSource(),
      perspective: this.settings.perspective,
      addPerspective,
      onChange: (now) => {
        this.settings.flat = now;
        this.changed();
      },
    });
    this.settings.flat = result;
    this.changed();
  }

  /** La vue de l'onglet « Perspective » (absente tant qu'on ne l'a pas réglée). */
  get perspective(): PanoramaSettings | undefined {
    return this.settings.perspective ? structuredClone(this.settings.perspective) : undefined;
  }

  set perspective(p: PanoramaSettings | undefined) {
    this.settings.perspective = p ? structuredClone(p) : undefined;
    this.changed();
  }

  /** Recopie l'angle de la caméra dans les curseurs (quand on tourne la carte à la main). */
  private syncCamera(): void {
    const map = this.planMap.map;
    const b = map.getBearing();
    const p = map.getPitch();
    this.bearing.value = String(Math.round(b));
    this.bearingOut.textContent = compass(b < 0 ? b + 360 : b);
    this.pitch.value = String(Math.round(p));
    this.pitchOut.textContent = `${Math.round(p)}°`;
  }

  /** Applique des réglages (ouverture d'un projet). */
  apply(settings: Partial<ViewSettings> | undefined): void {
    this.settings = { ...structuredClone(DEFAULT_VIEW), ...structuredClone(settings ?? {}) };
    this.planMap.setAmbiance(this.settings.ambiance);
    this.planMap.setExaggeration(this.settings.exaggeration);
    this.planMap.setView3D(this.settings.view3d, false);
    this.render();
  }

  get current(): ViewSettings {
    return structuredClone(this.settings);
  }

  private changed(): void {
    this.onChange(this.current);
  }

  private render(): void {
    this.check3d.checked = this.settings.view3d;
    this.exag.value = String(this.settings.exaggeration);
    this.exagOut.textContent = `×${this.settings.exaggeration.toFixed(1)}`;
    this.ambianceInputs.get(this.settings.ambiance)!.checked = true;
    this.cadrageList.replaceChildren();
    if (this.settings.cadrages.length === 0) {
      const p = document.createElement('p');
      p.className = 'status';
      p.textContent = 'Réglez la vue, puis enregistrez-la pour la retrouver (et plus tard l’imprimer).';
      this.cadrageList.append(p);
    }
    this.settings.cadrages.forEach((c, i) => {
      const line = document.createElement('div');
      line.className = 'cadrage';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'cadrage-go';
      go.append(icon(c.view3d ? 'mountain' : 'map'), c.name);
      go.title = 'Aller à ce cadrage';
      go.addEventListener('click', () => this.goTo(c));
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'mini';
      del.append(icon('x'));
      del.title = 'Supprimer ce cadrage';
      del.setAttribute('aria-label', del.title);
      del.addEventListener('click', () => {
        this.settings.cadrages.splice(i, 1);
        this.render();
        this.changed();
      });
      line.append(go, del);
      this.cadrageList.append(line);
    });
  }

  private async addCadrage(): Promise<void> {
    const map = this.planMap.map;
    const name = (await askText('Nom de ce cadrage', `Vue ${this.settings.cadrages.length + 1}`))?.trim();
    if (!name) return;
    const c = map.getCenter();
    this.settings.cadrages.push({
      name,
      center: [c.lng, c.lat],
      zoom: map.getZoom(),
      bearing: map.getBearing(),
      pitch: map.getPitch(),
      view3d: this.planMap.is3D,
    });
    this.render();
    this.changed();
  }

  private goTo(c: Cadrage): void {
    if (c.view3d !== this.planMap.is3D) {
      this.planMap.setView3D(c.view3d, false);
      this.settings.view3d = c.view3d;
      this.check3d.checked = c.view3d;
    }
    this.planMap.map.flyTo({ center: c.center, zoom: c.zoom, bearing: c.bearing, pitch: c.pitch, duration: 1500, freezeElevation: true });
  }
}
