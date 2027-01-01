/** Les réglages du jeu (menu pause), gardés dans l'appareil. */

/** Les caméras : distance derrière le skieur et hauteur (m) ; `head` : dans ses yeux ; `side` : de côté. */
export const CAMERAS = {
  near: { label: 'Proche', back: 4.4, up: 1.9 },
  normal: { label: 'Normale', back: 7.2, up: 2.8 },
  far: { label: 'Éloignée', back: 13, up: 5.4 },
  head: { label: 'Yeux du skieur', back: 0, up: 1.5 },
  side: { label: 'De côté', back: 0, up: 1.6 },
} as const;
export type CameraId = keyof typeof CAMERAS;

/**
 * Finesse du dessin. `step` : pas du relief près du skieur (cases) ; `reach` : distance (en
 * largeurs de morceau) jusqu'où il reste fin ; `area` : demi-largeur de la zone des ombres (m).
 */
export const QUALITIES = {
  light: { label: 'Légère', ratio: 1.25, step: 2, reach: 1.2, trees: 12000, treeShadow: false, shadow: 1024, area: 40, poles: 4000, clients: 14 },
  normal: { label: 'Normale', ratio: 1.75, step: 1, reach: 1.5, trees: 20000, treeShadow: true, shadow: 2048, area: 50, poles: 5000, clients: 22 },
  fine: { label: 'Fine', ratio: 2, step: 1, reach: 3, trees: 50000, treeShadow: true, shadow: 4096, area: 80, poles: 9000, clients: 30 },
} as const;
export type QualityId = keyof typeof QUALITIES;

export const SLOPES = {
  real: { label: 'Réelles', relief: 1 },
  steep: { label: 'Un peu plus raides', relief: 1.2 },
  extreme: { label: 'Très raides', relief: 1.4 },
} as const;
export type SlopeId = keyof typeof SLOPES;

/** Vivacité des virages : vitesse à laquelle le skieur répond à la commande. */
export const TURNS = {
  soft: { label: 'Doux', rate: 3 },
  normal: { label: 'Normaux', rate: 5 },
  quick: { label: 'Vifs', rate: 9 },
} as const;
export type TurnId = keyof typeof TURNS;

/** Taille du skieur : `scale` agrandit tout le personnage (1,85 m à l'échelle 1). */
export const SIZES = {
  small: { label: 'Petit', scale: 0.82 },
  normal: { label: 'Moyen', scale: 0.92 },
  tall: { label: 'Grand', scale: 1 },
} as const;
export type SizeId = keyof typeof SIZES;

/** Les clients sur les pistes, à ski : part du nombre que permet la finesse (`QUALITIES`). */
export const CROWDS = {
  none: { label: 'Aucun', share: 0 },
  some: { label: 'Quelques-uns', share: 0.5 },
  many: { label: 'Beaucoup', share: 1 },
} as const;
export type CrowdId = keyof typeof CROWDS;

/** Conduire la dameuse : en mode simple, la lame et la fraise se règlent seules. */
export const DRIVES = {
  simple: { label: 'Simple', what: 'Vous conduisez : direction et vitesse. La lame et la fraise se règlent toutes seules, et la machine patine beaucoup moins.' },
  full: { label: 'Complet', what: 'Comme en vrai : lame, gavage, oreilles, fraise, flaps et treuil se règlent un par un. Les snowparks se refont aussi.' },
} as const;
export type DriveId = keyof typeof DRIVES;

/** La fraise de la dameuse, en conduite complète (en mode simple, elle est toujours libre). */
export const TILLERS = {
  fixed: { label: 'Fixe', what: 'La fraise reste dans l’axe de la machine.' },
  free: { label: 'Libre', what: 'La fraise pivote sur son attache et suit la machine dans les virages, comme une remorque.' },
} as const;
export type TillerId = keyof typeof TILLERS;

/** À la souris, de combien la vue tourne (dameuse, motoneige). */
export const MICE = {
  slow: { label: 'Lente', rate: 0.5 },
  normal: { label: 'Normale', rate: 1 },
  fast: { label: 'Rapide', rate: 1.8 },
} as const;
export type MouseId = keyof typeof MICE;

export interface GameSettings {
  camera: CameraId;
  size: SizeId;
  quality: QualityId;
  slopes: SlopeId;
  turns: TurnId;
  clients: CrowdId;
  /** Petit plan des pistes à l'écran. */
  map: boolean;
  /** Le damage se fait de nuit, phares allumés. */
  night: boolean;
  /** La conduite de la dameuse. */
  drive: DriveId;
  tiller: TillerId;
  mouse: MouseId;
  /** La souris lève la vue au lieu de la baisser. */
  flip: boolean;
}

const KEY = 'plan-des-pistes:jeu-reglages';

/** Relit des réglages enregistrés ; ce qui manque ou n'existe plus reprend sa valeur de départ. */
export function parseSettings(raw: string | null, touch: boolean): GameSettings {
  const out: GameSettings = { camera: 'normal', size: 'small', quality: touch ? 'normal' : 'fine', slopes: 'steep', turns: 'normal', clients: 'many', map: true, night: true, drive: 'full', tiller: 'fixed', mouse: 'normal', flip: false };
  try {
    const o = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    const pick = <T extends string>(v: unknown, list: Record<T, unknown>, d: T): T => (typeof v === 'string' && Object.hasOwn(list, v) ? (v as T) : d);
    out.camera = pick(o.camera, CAMERAS, out.camera);
    out.size = pick(o.size, SIZES, out.size);
    out.quality = pick(o.quality, QUALITIES, out.quality);
    out.slopes = pick(o.slopes, SLOPES, out.slopes);
    out.turns = pick(o.turns, TURNS, out.turns);
    out.clients = pick(o.clients, CROWDS, out.clients);
    out.drive = pick(o.drive, DRIVES, out.drive);
    out.tiller = pick(o.tiller, TILLERS, out.tiller);
    out.mouse = pick(o.mouse, MICE, out.mouse);
    if (typeof o.map === 'boolean') out.map = o.map;
    if (typeof o.night === 'boolean') out.night = o.night;
    if (typeof o.flip === 'boolean') out.flip = o.flip;
  } catch {
    /* réglages illisibles : ceux de départ */
  }
  return out;
}

export const loadSettings = (touch: boolean): GameSettings => parseSettings(localStorage.getItem(KEY), touch);
export const saveSettings = (s: GameSettings): void => localStorage.setItem(KEY, JSON.stringify(s));
