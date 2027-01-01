/**
 * Qui est connecté sur cet appareil, et à quoi il a droit. L'admin a tout ; les autres
 * utilisateurs, seulement les parties cochées par l'admin (le script du tableur le vérifie
 * aussi à chaque demande : ici, on ne fait que montrer ou cacher).
 *
 * Chacun a son espace sur l'appareil (sorties, plan, progrès du jeu) : si deux personnes
 * utilisent la même tablette, l'une ne voit pas les sorties de l'autre.
 */
export const PARTS = {
  editor: { label: 'Éditeur et Perspective', hint: 'Modifier le plan des pistes', icon: 'pencil' },
  ops: { label: 'Ouverture des pistes', hint: 'Ouvrir et fermer les pistes, écrans', icon: 'circle-check' },
  tracker: { label: 'Traqueur', hint: 'Enregistrer ses sorties et voir ses statistiques', icon: 'locate' },
  game: { label: 'Jeu', hint: 'Skier sur le domaine en 3D', icon: 'gamepad' },
} as const;
export type Part = keyof typeof PARTS;
export const PART_IDS = Object.keys(PARTS) as Part[];

/**
 * Les profils : des accès tout prêts, pour ne pas cocher les parties une à une. Seuls les accès sont
 * enregistrés ; le profil s'en déduit, donc les comptes d'avant en ont un aussi.
 */
export const PROFILES = {
  admin: { label: 'Admin', hint: 'Toute l’application, et la carte du jeu', icon: 'key', rights: ['editor', 'ops', 'tracker', 'game'] },
  plan: { label: 'Cartographe', hint: 'Dessine le plan : Éditeur et Perspective', icon: 'pencil', rights: ['editor'] },
  pisteur: { label: 'Pisteur', hint: 'Ouvre et ferme les pistes, enregistre ses sorties', icon: 'circle-check', rights: ['ops', 'tracker'] },
  skieur: { label: 'Skieur', hint: 'Enregistre ses sorties et joue', icon: 'mountain-snow', rights: ['tracker', 'game'] },
  joueur: { label: 'Joueur', hint: 'Joue, sans changer la carte du jeu', icon: 'gamepad', rights: ['game'] },
} as const satisfies Record<string, { label: string; hint: string; icon: string; rights: readonly Part[] }>;
export type Profile = keyof typeof PROFILES;
export const PROFILE_IDS = Object.keys(PROFILES) as Profile[];
/** Des accès qui ne sont ceux d'aucun profil. */
export const CUSTOM = { label: 'Sur mesure', hint: 'Choisir les parties une à une', icon: 'sliders' } as const;

/** Le profil qui donne exactement ces accès, s'il y en a un. */
export const profileOf = (rights: readonly Part[]): Profile | undefined =>
  PROFILE_IDS.find((id) => PART_IDS.every((p) => rights.includes(p) === (PROFILES[id].rights as readonly Part[]).includes(p)));

/** Son nom (« Joueur »), ou « Sur mesure ». */
export const profileName = (rights: readonly Part[]): string => {
  const id = profileOf(rights);
  return id ? PROFILES[id].label : CUSTOM.label;
};

export interface Session {
  id: string;
  /** Prénom ou nom affiché (utilisateurs créés par l'admin). */
  name?: string;
  /** Les parties ouvertes. Absent : c'est l'admin, il a tout. */
  rights?: Part[];
  /** Le script du tableur est ancien : seul le mot de passe a été vérifié. */
  legacy?: boolean;
}

export const SESSION_KEY = 'plan-des-pistes:admin';

export function readSession(): Session | undefined {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null;
    return s && typeof s.id === 'string' ? s : undefined;
  } catch {
    return undefined;
  }
}

export const isAdmin = (s = readSession()): boolean => !!s && !s.rights;

/** La personne connectée a-t-elle droit à cette partie ? */
export const can = (part: Part, s = readSession()): boolean => !!s && (!s.rights || s.rights.includes(part));

/** A-t-elle accès à toute l'application (l'admin, ou toutes les parties cochées) ? */
export const canAll = (s = readSession()): boolean => PART_IDS.every((part) => can(part, s));

/** Nom d'une mémoire propre à l'utilisateur (celle de l'admin garde son nom d'origine). */
export function userKey(key: string): string {
  const s = readSession();
  return s?.rights ? `${key}@${s.id}` : key;
}
