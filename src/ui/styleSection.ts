/**
 * Section « Style du plan » du panneau : choix du thème graphique et
 * réglage de l'ombrage du relief (couleur des ombres, force, lumière).
 */
import type { PlanMap } from '../map/planMap';
import {
  normalizeShading,
  SHADE_COLORS,
  SHADING_METHODS,
  type ShadingMethod,
  type ShadingSettings,
} from '../map/shading';
import { DEFAULT_THEME_ID, findTheme, THEMES } from '../map/themes';
import type { LegendSettings } from '../map/legend';

/** Réglages de style enregistrés avec le projet. */
export interface StyleSettings {
  theme: string;
  shading: ShadingSettings;
  basemap: string;
  basemapOpacity: number;
  /** Taille des noms (1 = normale). */
  textScale: number;
  /** Taille des pictogrammes et pastilles (1 = normale). */
  iconScale: number;
  /** Légende : taille, nom affiché ou non, élément masqué (absent avant l'étape 6). */
  legend?: LegendSettings;
}

/** Réglages complets d'un thème (tels qu'on les obtient en le choisissant). */
export function themeDefaults(themeId: string): StyleSettings {
  const t = findTheme(themeId);
  return {
    theme: t.id,
    shading: normalizeShading(t.shading),
    basemap: t.basemap,
    basemapOpacity: t.basemapOpacity,
    textScale: 1,
    iconScale: 1,
  };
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

/** Taille enregistrée → nombre raisonnable (1 si absente : anciens projets). */
function clampScale(v: unknown): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : 1;
  return Math.min(2.5, Math.max(0.5, n));
}

const compass = (deg: number): string => {
  const names = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
};

export class StyleSection {
  readonly root: HTMLElement;
  private settings: StyleSettings = themeDefaults(DEFAULT_THEME_ID);
  private themeInputs = new Map<string, HTMLInputElement>();
  private swatches: HTMLButtonElement[] = [];
  private colorInput: HTMLInputElement;
  private strength: HTMLInputElement;
  private strengthOut: HTMLElement;
  private fine: HTMLInputElement;
  private fineOut: HTMLElement;
  private direction: HTMLInputElement;
  private directionOut: HTMLElement;
  private method: HTMLSelectElement;
  private textScale: HTMLInputElement;
  private textScaleOut: HTMLElement;
  private iconScale: HTMLInputElement;
  private iconScaleOut: HTMLElement;
  private applying = false;

  constructor(
    private planMap: PlanMap,
    private onChange: (s: StyleSettings) => void,
  ) {
    // --- Thèmes ---
    const list = el('div', { class: 'theme-list', role: 'radiogroup', 'aria-label': 'Thème graphique' });
    for (const t of THEMES) {
      const input = el('input', { type: 'radio', name: 'theme', value: t.id });
      input.addEventListener('change', () => this.chooseTheme(t.id));
      this.themeInputs.set(t.id, input);
      list.append(
        el('label', { class: 'theme' }, input, el('span', { class: 'theme-text' }, el('strong', {}, t.label), el('small', {}, t.description))),
      );
    }

    // --- Ombrage ---
    const colors = el('div', { class: 'shade-colors' });
    for (const c of SHADE_COLORS) {
      const b = el('button', { type: 'button', class: 'shade-swatch', title: c.label, 'aria-label': `Ombres : ${c.label}` });
      b.style.background = c.color;
      b.dataset.color = c.color;
      b.addEventListener('click', () => this.updateShading({ color: c.color }));
      this.swatches.push(b);
      colors.append(b);
    }
    this.colorInput = el('input', { type: 'color', title: 'Autre couleur', 'aria-label': 'Couleur des ombres (au choix)' });
    this.colorInput.addEventListener('input', () => this.updateShading({ color: this.colorInput.value }));
    colors.append(this.colorInput);

    this.strength = el('input', { type: 'range', min: '0', max: '1', step: '0.05', 'aria-label': 'Force du relief' });
    this.strengthOut = el('output');
    this.strength.addEventListener('input', () => this.updateShading({ strength: Number(this.strength.value) }));
    this.fine = el('input', { type: 'range', min: '0', max: '1', step: '0.05', 'aria-label': 'Détails fins' });
    this.fineOut = el('output');
    this.fine.addEventListener('input', () => this.updateShading({ fine: Number(this.fine.value) }));
    this.direction = el('input', { type: 'range', min: '0', max: '359', step: '5', 'aria-label': 'Lumière venant du' });
    this.directionOut = el('output');
    this.direction.addEventListener('input', () => this.updateShading({ direction: Number(this.direction.value) }));
    this.method = el('select', { 'aria-label': 'Éclairage' });
    for (const m of SHADING_METHODS) this.method.append(el('option', { value: m.id }, m.label));
    this.method.addEventListener('change', () => this.updateShading({ method: this.method.value as ShadingMethod }));

    // --- Taille des informations ---
    this.textScale = el('input', { type: 'range', min: '0.6', max: '2.2', step: '0.05', 'aria-label': 'Taille des noms' });
    this.textScaleOut = el('output');
    this.iconScale = el('input', { type: 'range', min: '0.5', max: '2.5', step: '0.05', 'aria-label': 'Taille des pictogrammes' });
    this.iconScaleOut = el('output');
    const onScale = () => {
      this.settings.textScale = Number(this.textScale.value);
      this.settings.iconScale = Number(this.iconScale.value);
      this.planMap.setInfoScale(this.settings.textScale, this.settings.iconScale);
      this.render();
      this.changed();
    };
    this.textScale.addEventListener('input', onScale);
    this.iconScale.addEventListener('input', onScale);

    const row = (label: string, control: HTMLElement, out?: HTMLElement) =>
      el('label', { class: 'slider view-row' }, el('span', { class: 'view-label' }, label), control, ...(out ? [out] : []));

    this.root = el(
      'section',
      { class: 'style-section' },
      el('h2', {}, 'Style du plan'),
      list,
      el('h3', {}, 'Ombrage du relief'),
      el('p', { class: 'hint' }, 'Couleur des ombres :'),
      colors,
      row('Force', this.strength, this.strengthOut),
      row('Détails fins', this.fine, this.fineOut),
      row('Lumière du', this.direction, this.directionOut),
      el('label', { class: 'select-row' }, el('span', {}, 'Éclairage'), this.method),
      el('h3', {}, 'Taille des informations'),
      row('Noms', this.textScale, this.textScaleOut),
      row('Pictos et pastilles', this.iconScale, this.iconScaleOut),
    );

    // Le fond de carte peut aussi être changé dans la section « Fond de carte ».
    planMap.onBasemapChange((id, opacity) => {
      if (this.applying) return;
      this.settings.basemap = id;
      this.settings.basemapOpacity = opacity;
      this.changed();
    });
    this.render();
  }

  get current(): StyleSettings {
    // La légende se règle dans la section « Calques » : on la lit sur la carte.
    return { ...structuredClone(this.settings), legend: this.planMap.legendSettings };
  }

  /** Applique des réglages (ouverture d'un projet ; rien = thème par défaut). */
  apply(settings: Partial<StyleSettings> | undefined): void {
    const base = themeDefaults(settings?.theme ?? DEFAULT_THEME_ID);
    this.settings = {
      ...base,
      ...(settings ?? {}),
      theme: base.theme,
      shading: normalizeShading({ ...base.shading, ...(settings?.shading ?? {}) }),
      textScale: clampScale(settings?.textScale),
      iconScale: clampScale(settings?.iconScale),
    };
    delete this.settings.legend;
    this.push();
    this.planMap.setLegend(settings?.legend);
  }

  private chooseTheme(id: string): void {
    // Changer de thème garde la taille des informations choisie.
    const { textScale, iconScale } = this.settings;
    this.settings = { ...themeDefaults(id), textScale, iconScale };
    this.push();
    this.changed();
  }

  private updateShading(change: Partial<ShadingSettings>): void {
    this.settings.shading = normalizeShading({ ...this.settings.shading, ...change });
    this.planMap.setShading(this.settings.shading);
    this.render();
    this.changed();
  }

  /** Envoie les réglages à la carte. */
  private push(): void {
    this.applying = true;
    try {
      this.planMap.setTheme(this.settings.theme);
      this.planMap.setShading(this.settings.shading);
      this.planMap.setBasemapOpacity(this.settings.basemapOpacity);
      this.planMap.setBasemap(this.settings.basemap);
      this.planMap.setInfoScale(this.settings.textScale, this.settings.iconScale);
    } finally {
      this.applying = false;
    }
    this.render();
  }

  private changed(): void {
    this.onChange(this.current);
  }

  private render(): void {
    const s = this.settings.shading;
    const input = this.themeInputs.get(this.settings.theme);
    if (input) input.checked = true;
    for (const b of this.swatches) b.classList.toggle('active', b.dataset.color === s.color);
    this.colorInput.value = s.color;
    this.strength.value = String(s.strength);
    this.strengthOut.textContent = `${Math.round(s.strength * 100)} %`;
    this.fine.value = String(s.fine);
    this.fineOut.textContent = `${Math.round(s.fine * 100)} %`;
    this.direction.value = String(s.direction);
    this.directionOut.textContent = compass(s.direction);
    this.method.value = s.method;
    this.textScale.value = String(this.settings.textScale);
    this.textScaleOut.textContent = `${Math.round(this.settings.textScale * 100)} %`;
    this.iconScale.value = String(this.settings.iconScale);
    this.iconScaleOut.textContent = `${Math.round(this.settings.iconScale * 100)} %`;
  }
}
