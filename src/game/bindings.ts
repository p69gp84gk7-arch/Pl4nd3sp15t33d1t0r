/**
 * Les touches choisies par le joueur, gardées dans l'appareil. Seules les commandes qu'il a changées
 * sont notées ; les autres suivent `ACTS`. Une touche ne sert qu'à une commande par jeu : la donner à
 * une autre fait échanger les deux, et si l'échange est impossible, on dit laquelle n'en a plus.
 *
 * Les jeux, eux, ne connaissent que les touches d'origine : `read` traduit celle qui est appuyée.
 */
import { ACT_IDS, ACTS, tokenOf, type ActId, type Board } from './keys';

const KEY = 'plan-des-pistes:jeu-touches';
const NAMES: Record<string, string> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Space: 'Espace',
  Enter: 'Entrée',
  Backspace: 'Retour arrière',
  PageUp: 'Page ↑',
  PageDown: 'Page ↓',
  Home: 'Début',
  End: 'Fin',
  Insert: 'Inser',
  Delete: 'Suppr',
  ShiftLeft: 'Maj',
  ShiftRight: 'Maj droite',
  NumpadAdd: '+',
  NumpadSubtract: '−',
  NumpadDecimal: '.',
  NumpadMultiply: '*',
  NumpadDivide: '/',
  NumpadEnter: 'Entrée',
  Mouse0: 'Clic gauche',
  Mouse1: 'Clic molette',
  Mouse2: 'Clic droit',
  Mouse3: 'Bouton 4',
  Mouse4: 'Bouton 5',
  WheelUp: 'Molette ↑',
  WheelDown: 'Molette ↓',
};
const where = (id: ActId): Board[] => [...ACTS[id].in, ...(ACTS[id].also ? [ACTS[id].also!] : [])];
/** Deux commandes qui peuvent servir en même temps : elles ne partagent pas de touche. */
export const clash = (a: ActId, b: ActId): boolean => a !== b && where(a).some((x) => where(b).includes(x));
const copy = (id: ActId): string[][] => ACTS[id].keys.map((s) => [...s]);
const same = (a: string[][], b: string[][]): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Pourquoi cette touche ne peut pas servir à cette commande (rien : elle le peut). */
export function refusal(id: ActId, code: string): string | undefined {
  if (ACTS[id].mouse) return /^Mouse\d$/.test(code) ? undefined : 'Cette commande se fait avec un bouton de la souris.';
  if (code === 'Escape') return 'Échap ouvre toujours la pause.';
  if (/^Digit[1-9]$/.test(code)) return 'Les chiffres du haut du clavier servent déjà à choisir une figure ou une ligne.';
  if (/^Shift/.test(code) && ACTS[id].in.includes('damage')) return 'Maj sert déjà au curseur de vitesse de la dameuse.';
  if (!code || /^(Tab|F\d+|Meta|Control|Alt|OS|ContextMenu|CapsLock|NumLock|ScrollLock|PrintScreen|Pause|Unidentified|Fn|Browser|Media|Audio|Launch|Power|Sleep)/.test(code)) return 'Cette touche sert au navigateur ou à l’ordinateur : prenez-en une autre.';
  return undefined;
}

/** Le résultat d'un changement : refusé, ou fait, avec ce qui a bougé ailleurs (`to` : la touche reçue en échange). */
export type Change = { why: string } | { why?: undefined; moved: { id: ActId; to?: string }[] };

export class Bindings {
  private own = new Map<ActId, string[][]>();
  /** Le caractère écrit sur les touches que leur code ne dit pas (« ; », « ù »…). */
  private names: Record<string, string> = {};

  constructor(raw: string | null = null) {
    try {
      const o = JSON.parse(raw ?? '{}') as { keys?: Record<string, unknown>; names?: Record<string, unknown> };
      for (const id of ACT_IDS) {
        const v = o.keys?.[id];
        if (!Array.isArray(v)) continue;
        const slots = v.map((s) => (Array.isArray(s) ? s.filter((c): c is string => typeof c === 'string' && (!refusal(id, c) || ACTS[id].keys.flat().includes(c))) : [])).filter((s) => s.length);
        this.own.set(id, slots);
      }
      for (const [c, t] of Object.entries(o.names ?? {})) if (typeof t === 'string' && t.length <= 3) this.names[c] = t;
    } catch {
      /* choix illisibles : les touches d'origine */
    }
    // Une commande ajoutée depuis ne reprend pas une touche que le joueur a déjà donnée.
    for (const id of ACT_IDS) {
      if (this.own.has(id)) continue;
      const taken = new Set([...this.own].filter(([other]) => clash(id, other)).flatMap(([, slots]) => slots.flat()));
      const left = copy(id)
        .map((s) => s.filter((c) => !taken.has(c)))
        .filter((s) => s.length);
      if (!same(left, copy(id))) this.own.set(id, left);
    }
  }

  /** Les touches d'une commande, case par case ; la première de chaque case est celle qu'on écrit. */
  slots(id: ActId): readonly (readonly string[])[] {
    return this.own.get(id) ?? ACTS[id].keys;
  }

  /** La commande de cette touche dans ce jeu, et dans laquelle de ses cases elle est. */
  owner(board: Board, code: string): { id: ActId; slot: number } | undefined {
    for (const id of ACT_IDS) {
      if (!ACTS[id].in.includes(board)) continue;
      const slot = this.slots(id).findIndex((s) => s.includes(code));
      if (slot >= 0) return { id, slot };
    }
    return undefined;
  }

  /** La touche telle que le jeu la connaît. Vide : elle servait à une commande qui en a changé. */
  read(board: Board, code: string): string {
    const id = this.owner(board, code)?.id;
    if (id) return ACTS[id].keys.some((s) => s.includes(code)) ? code : tokenOf(id);
    return ACT_IDS.some((x) => ACTS[x].in.includes(board) && ACTS[x].keys.some((s) => s.includes(code))) ? '' : code;
  }

  /** Ce qui est écrit sur une touche ; `long` : en précisant le pavé numérique. */
  text(code: string, long = false): string {
    const t = NAMES[code] ?? this.names[code] ?? code.replace(/^(Key|Digit|Numpad|Char)/, '');
    return long && code.startsWith('Numpad') ? `${t} du pavé` : t;
  }

  /** La touche à écrire sur un bouton : celle du pavé numérique, ou l'autre. Vide s'il n'y en a pas. */
  cap(id: ActId, pad = false): string {
    const list = this.slots(id).map((s) => s[0]);
    const code = list.find((c) => c.startsWith('Numpad') === pad) ?? list[0];
    // « Retour arrière » cacherait le dessin du bouton.
    return code === 'Backspace' ? 'Retour' : code ? this.text(code) : '';
  }

  /** Toutes ses touches, pour une phrase : « 0 du pavé ou Espace ». */
  say(id: ActId): string {
    return this.slots(id)
      .map((s) => this.text(s[0], true))
      .join(' ou ');
  }

  /** Donne une touche à une commande, dans une de ses cases (ou une de plus). */
  set(id: ActId, slot: number, code: string, name?: string): Change {
    const why = refusal(id, code);
    if (why) return { why };
    const mine = this.slots(id).map((s) => [...s]);
    const old = mine[slot]?.[0] === code ? undefined : mine[slot];
    const twin = mine.findIndex((s, i) => i !== slot && s.includes(code));
    if (twin >= 0) mine[twin] = mine[twin][0] === code ? (old ?? []) : mine[twin].filter((c) => c !== code);
    if (old || !mine[slot]) mine[slot] = [code];
    this.write(id, mine);
    if (name && !NAMES[code] && !/^(Key|Digit|Numpad|Char)/.test(code)) this.names[code] = name;
    const moved: { id: ActId; to?: string }[] = [];
    for (const other of ACT_IDS) {
      if (!clash(id, other)) continue;
      const theirs = this.slots(other).map((s) => [...s]);
      const j = theirs.findIndex((s) => s.includes(code));
      if (j < 0) continue;
      if (theirs[j][0] !== code) {
        // Une touche équivalente, jamais écrite (le W du clavier américain) : elle part sans bruit.
        theirs[j] = theirs[j].filter((c) => c !== code);
        this.write(other, theirs);
        continue;
      }
      theirs[j] = [];
      this.write(other, theirs);
      const give = old && !this.slots(id).some((s) => s[0] === old[0]) && old.every((c) => !refusal(other, c) && !this.busy(other, c)) ? old : undefined;
      if (give) {
        theirs[j] = [...give];
        this.write(other, theirs);
      }
      moved.push({ id: other, ...(give ? { to: give[0] } : {}) });
    }
    return { moved };
  }

  /** Une commande du même jeu (ou elle-même) se sert-elle déjà de cette touche ? */
  private busy(id: ActId, code: string): boolean {
    return ACT_IDS.some((x) => (x === id || clash(x, id)) && this.slots(x).some((s) => s.includes(code)));
  }

  private write(id: ActId, slots: string[][]): void {
    const full = slots.filter((s) => s.length);
    if (same(full, copy(id))) this.own.delete(id);
    else this.own.set(id, full);
  }

  /** Les commandes qui n'ont plus de touche, alors qu'elles en avaient une. */
  missing(): ActId[] {
    return ACT_IDS.filter((id) => ACTS[id].keys.length && !this.slots(id).length);
  }

  /** Le joueur a-t-il changé quelque chose (à l'une de ces commandes) ? */
  changed(...ids: ActId[]): boolean {
    return ids.length ? ids.some((id) => this.own.has(id)) : this.own.size > 0;
  }

  reset(): void {
    this.own.clear();
    this.names = {};
  }

  /** Pour l'enregistrer, et pour revenir en arrière. */
  save(): string {
    return JSON.stringify({ keys: Object.fromEntries(this.own), names: this.names });
  }
  restore(raw: string): void {
    const b = new Bindings(raw);
    this.own = b.own;
    this.names = b.names;
  }
}

const store = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);
/** Les touches de ce joueur. */
export const mine = new Bindings(store()?.getItem(KEY) ?? null);
export function saveKeys(): void {
  if (mine.changed()) store()?.setItem(KEY, mine.save());
  else store()?.removeItem(KEY);
}
