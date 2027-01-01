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
