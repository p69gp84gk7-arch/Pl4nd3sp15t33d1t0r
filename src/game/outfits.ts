/**
 * Les tenues du personnage : la coupe (course, freestyle, doudoune…), la tête, les lunettes, les
 * couleurs, et des personnages tout prêts. Ce fichier ne fait que les décrire ; `skierModel` les coud.
 */

export type Cut = 'classic' | 'freestyle' | 'race' | 'retro' | 'puffy' | 'patrol';
export type Head = 'helmet' | 'beanie' | 'band';
export type Eyes = 'goggles' | 'shades';

export interface SkierLook {
  /** true : snowboard ; false : skis. */
  board: boolean;
  jacket: string;
  pants: string;
  /** Casque, bonnet ou bandeau. */
  helmet: string;
  /** Couleur des skis ou de la planche. */
  skis: string;
  /** Couleur des bandes, motifs et liserés. */
  accent: string;
  cut: Cut;
  head: Head;
  eyes: Eyes;
  /** Teinte de peau (rang dans `SKINS`). */
  skin: number;
  /** Un sac à dos. */
  pack: boolean;
}

export const DEFAULT_LOOK: SkierLook = { board: false, jacket: '#d62828', pants: '#1d2a44', helmet: '#f5f5f5', skis: '#ffb000', accent: '#f5f5f5', cut: 'classic', head: 'helmet', eyes: 'goggles', skin: 1, pack: false };

export const SKINS: { skin: string; hair: string }[] = [
  { skin: '#ecc0a4', hair: '#b98a4e' },
  { skin: '#d9a386', hair: '#4a3222' },
  { skin: '#a86f4c', hair: '#231a15' },
  { skin: '#6e452f', hair: '#17120f' },
];

/** Comment une coupe change les mesures : largeur du buste, des manches, des jambes, plis, et longueur en plus (m). */
export interface Fit {
  label: string;
  bust: number;
  arm: number;
  leg: number;
  /** Largeur du bas des jambes, sur la chaussure. */
  ankle: number;
  folds: number;
  hem: number;
  /** Taille de la capuche (0 : pas de capuche). */
  hood: number;
}
export const CUTS: Record<Cut, Fit> = {
  classic: { label: 'Freeride', bust: 1, arm: 1, leg: 1, ankle: 1, folds: 1, hem: 0, hood: 1 },
  freestyle: { label: 'Freestyle large', bust: 1.13, arm: 1.18, leg: 1.24, ankle: 1.16, folds: 1.7, hem: 0.07, hood: 1.18 },
  race: { label: 'Combinaison de course', bust: 0.9, arm: 0.8, leg: 0.86, ankle: 0.94, folds: 0.15, hem: -0.04, hood: 0 },
  retro: { label: 'Années 80', bust: 1.06, arm: 1.12, leg: 1.04, ankle: 1, folds: 1.3, hem: -0.03, hood: 0 },
  puffy: { label: 'Doudoune', bust: 1.1, arm: 1.16, leg: 0.96, ankle: 1, folds: 0.25, hem: 0.01, hood: 1.05 },
  patrol: { label: 'Pisteur', bust: 1.03, arm: 1.03, leg: 1.03, ankle: 1, folds: 0.9, hem: 0.03, hood: 0.95 },
};
export const HEADS: Record<Head, string> = { helmet: 'Casque', beanie: 'Bonnet', band: 'Bandeau' };
export const EYES: Record<Eyes, string> = { goggles: 'Masque', shades: 'Lunettes' };

export interface Persona {
  id: string;
  name: string;
  look: Omit<SkierLook, 'board' | 'skin'>;
}

/** Des personnages tout prêts ; on garde ses skis ou sa planche, et sa peau. */
export const PERSONAS: Persona[] = [
  { id: 'rouge', name: 'Classique', look: { cut: 'classic', jacket: '#d62828', pants: '#1d2a44', helmet: '#f5f5f5', skis: '#ffb000', accent: '#f5f5f5', head: 'helmet', eyes: 'goggles', pack: false } },
  { id: 'park', name: 'Freestyle', look: { cut: 'freestyle', jacket: '#7b2cbf', pants: '#c9b48a', helmet: '#fcbf49', skis: '#2de2c0', accent: '#fcbf49', head: 'beanie', eyes: 'goggles', pack: false } },
  { id: 'course', name: 'Course', look: { cut: 'race', jacket: '#1f6fd1', pants: '#1f6fd1', helmet: '#1f6fd1', skis: '#d62828', accent: '#f5f5f5', head: 'helmet', eyes: 'goggles', pack: false } },
  { id: 'fluo', name: 'Années 80', look: { cut: 'retro', jacket: '#ff4f9a', pants: '#ff4f9a', helmet: '#2de2c0', skis: '#fff200', accent: '#2de2c0', head: 'band', eyes: 'shades', pack: false } },
  { id: 'doudoune', name: 'Doudoune', look: { cut: 'puffy', jacket: '#2a9d8f', pants: '#2b2b2b', helmet: '#f77f00', skis: '#f5f5f5', accent: '#f77f00', head: 'beanie', eyes: 'shades', pack: false } },
  { id: 'rando', name: 'Hors-piste', look: { cut: 'classic', jacket: '#f77f00', pants: '#4a5548', helmet: '#2b2b2b', skis: '#1f6fd1', accent: '#1d2a44', head: 'helmet', eyes: 'goggles', pack: true } },
  { id: 'nuit', name: 'Tout noir', look: { cut: 'freestyle', jacket: '#2b2b2b', pants: '#2b2b2b', helmet: '#2b2b2b', skis: '#d62828', accent: '#d62828', head: 'helmet', eyes: 'goggles', pack: false } },
  { id: 'pisteur', name: 'Pisteur', look: { cut: 'patrol', jacket: '#d62828', pants: '#22262c', helmet: '#f5f5f5', skis: '#f5f5f5', accent: '#fcbf49', head: 'helmet', eyes: 'goggles', pack: true } },
];

/** L'uniforme des pisteurs : pendant le service, il remplace la tenue choisie. On garde ses skis, ses lunettes et sa peau. */
export function uniform(l: SkierLook): SkierLook {
  const { cut, jacket, pants, helmet, accent, head, pack } = PERSONAS.find((p) => p.id === 'pisteur')!.look;
  return { ...l, cut, jacket, pants, helmet, accent, head, pack };
}

/** Relit une tenue enregistrée ; ce qui manque ou n'est pas valable prend la valeur d'origine. */
export function parseLook(data: unknown): SkierLook {
  const o = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const D = DEFAULT_LOOK;
  const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
  const one = <T extends string>(v: unknown, all: Record<T, unknown>, d: T): T => (typeof v === 'string' && Object.hasOwn(all, v) ? (v as T) : d);
  return {
    board: o.board === true,
    jacket: hex(o.jacket, D.jacket),
    pants: hex(o.pants, D.pants),
    helmet: hex(o.helmet, D.helmet),
    skis: hex(o.skis, D.skis),
    accent: hex(o.accent, D.accent),
    cut: one(o.cut, CUTS, D.cut),
    head: one(o.head, HEADS, D.head),
    eyes: one(o.eyes, EYES, D.eyes),
    skin: typeof o.skin === 'number' && SKINS[o.skin] ? o.skin : D.skin,
    pack: o.pack === true,
  };
}

/** Le personnage tout prêt que cette tenue porte, s'il n'a pas été retouché. */
export const personaOf = (l: SkierLook): Persona | undefined => PERSONAS.find((p) => (Object.keys(p.look) as (keyof Persona['look'])[]).every((k) => p.look[k] === l[k]));
