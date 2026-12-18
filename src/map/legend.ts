/**
 * Réglages de la légende, élément par élément : taille de l'icône (et de son nom),
 * nom ou numéro affiché ou masqué, élément affiché ou masqué.
 * Les clés sont de la forme « calque/type », par exemple « equipment/snow_cannon ».
 */

/** Réglages de la légende enregistrés avec le projet. */
export interface LegendSettings {
  /** Taille de chaque élément (1 = normale), seulement pour ceux qui ont été changés. */
  sizes: Record<string, number>;
  /** Éléments dont le nom (ou le numéro) est masqué. */
  noLabels: string[];
  /** Éléments masqués sur la carte. */
  hidden: string[];
  /** Calques cochés (true) ou décochés (false) dans le panneau, pour les retrouver au retour. */
  calques?: Record<string, boolean>;
  /** Intensité des calques d'images (ombrage, photo…). */
  intensities?: Record<string, number>;
}

export const EMPTY_LEGEND: LegendSettings = { sizes: {}, noLabels: [], hidden: [] };

export const legendKey = (calque: string, kind: string) => `${calque}/${kind}`;

export const SIZE_MIN = 0.3;
export const SIZE_MAX = 3;

/** Remet en forme des réglages lus dans un projet (valeurs absentes ou abîmées ignorées). */
export function normalizeLegend(raw: unknown): LegendSettings {
  const r = (raw ?? {}) as Partial<LegendSettings>;
  const sizes: Record<string, number> = {};
  if (r.sizes && typeof r.sizes === 'object') {
    for (const [k, v] of Object.entries(r.sizes)) {
      if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v - 1) > 0.001) {
        sizes[k] = Math.min(SIZE_MAX, Math.max(SIZE_MIN, v));
      }
    }
  }
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);
  const out: LegendSettings = { sizes, noLabels: list(r.noLabels), hidden: list(r.hidden) };
  if (r.calques && typeof r.calques === 'object') {
    const c: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(r.calques)) if (typeof v === 'boolean') c[k] = v;
    out.calques = c;
  }
  if (r.intensities && typeof r.intensities === 'object') {
    const c: Record<string, number> = {};
    for (const [k, v] of Object.entries(r.intensities)) if (typeof v === 'number' && Number.isFinite(v)) c[k] = Math.min(1, Math.max(0, v));
    out.intensities = c;
  }
  return out;
}

/**
 * Applique `fn` aux valeurs d'une propriété de style. Si la valeur dépend du zoom
 * (« interpolate » ou « step » au premier niveau), MapLibre exige que ce zoom reste
 * au premier niveau : on transforme donc chaque palier au lieu de l'ensemble.
 */
export function mapOutputs(value: unknown, fn: (v: unknown) => unknown): unknown {
  if (Array.isArray(value)) {
    if (value[0] === 'interpolate') return value.map((v, i) => (i >= 4 && i % 2 === 0 ? fn(v) : v));
    if (value[0] === 'step') return value.map((v, i) => (i === 2 || (i > 2 && i % 2 === 0) ? fn(v) : v));
  }
  return fn(value);
}

/**
 * Facteur de taille d'un calque : un simple nombre si tous ses éléments ont la même
 * taille, sinon une expression qui choisit le facteur d'après le type de l'objet.
 */
export function sizeFactor(calque: string, sizes: Record<string, number>, global: number): number | unknown[] {
  const prefix = `${calque}/`;
  const own = Object.entries(sizes).filter(([k]) => k.startsWith(prefix));
  if (own.length === 0) return global;
  const match: unknown[] = ['match', ['get', 'kind']];
  for (const [k, v] of own) match.push(k.slice(prefix.length), round(v * global));
  match.push(global);
  return match;
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Multiplie une taille (nombre ou expression selon le zoom) par un facteur. */
export function scaleBy(value: unknown, k: number | unknown[]): unknown {
  return mapOutputs(value, (v) => {
    if (typeof k === 'number') {
      if (k === 1) return v;
      if (typeof v === 'number') return round(v * k);
      return ['*', v, k];
    }
    // Facteur qui dépend du type d'objet : chaque choix est multiplié par la taille de base.
    // ['match', ['get', 'kind'], type1, facteur1, type2, facteur2…, facteur par défaut]
    if (typeof v === 'number') {
      return k.map((x, i) => (i >= 3 && (i % 2 === 1 || i === k.length - 1) && typeof x === 'number' ? round(x * v) : x));
    }
    return ['*', v, k];
  });
}

/** Le texte d'un calque, vide pour les types dont le nom est masqué. */
export function labelField(base: unknown, calque: string, noLabels: string[]): unknown {
  const prefix = `${calque}/`;
  const kinds = noLabels.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
  if (kinds.length === 0) return base;
  return mapOutputs(base, (v) => ['case', ['in', ['get', 'kind'], ['literal', kinds]], '', v]);
}
