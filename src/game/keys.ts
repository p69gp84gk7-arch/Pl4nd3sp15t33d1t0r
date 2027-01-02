/**
 * Toutes les commandes du jeu au clavier et à la souris : ce qu'elles font, dans quels jeux, et leurs
 * touches d'origine. Chaque joueur peut en changer (`bindings.ts`) ; la liste du menu pause
 * (`keyHelp`) suit ses choix. Le tout vit ensemble, et est comparé par les essais : ce qui est écrit
 * est ce qui marche.
 *
 * Une lettre est celle écrite sur la touche, quel que soit le clavier (voir `codeOf`).
 */

/** Les jeux, chacun avec ses commandes. À skis, le nivoculteur et le pisteur ont aussi celles du ski. */
export type Board = 'ski' | 'damage' | 'nivoculteur' | 'pisteur';
const ALL: Board[] = ['ski', 'damage', 'nivoculteur', 'pisteur'];

export interface Act {
  /** Ce que fait la commande, pour la fenêtre des réglages. */
  name: string;
  in: readonly Board[];
  /**
   * Ses touches d'origine, de la plus naturelle à la moins. Dans une même case, des touches
   * équivalentes : « Z » est aussi le W d'un clavier américain.
   */
  keys: readonly (readonly string[])[];
  /** Un jeu de plus où sa touche est prise : au nivoculteur, on peut aussi être à skis. */
  also?: Board;
  /** On la tient ; sinon, un appui suffit. */
  hold?: true;
  /** Un bouton de la souris, et rien d'autre. */
  mouse?: true;
}

/** Le pavé numérique d'abord, puis la lettre (ou la molette) : toute la lame d'une main. */
const blade = (name: string, ...keys: string[]): Act => ({ name, in: ['damage'], keys: keys.map((k) => [k]), hold: true });
const groom = (name: string, ...keys: string[]): Act => ({ name, in: ['damage'], keys: keys.map((k) => [k]) });
/** Ce qui ne sert que devant un canon peut partager une touche du ski ; le reste (`also`), non. */
const snow = (name: string, ...keys: string[]): Act => ({ name, in: ['nivoculteur'], keys: keys.map((k) => [k]) });
/** Les commandes que le pisteur a aussi : les mêmes touches pour les deux métiers. */
const field = (name: string, ...keys: string[]): Act => ({ ...snow(name, ...keys), in: ['nivoculteur', 'pisteur'] });
const also = 'ski' as const;

const acts = {
  left: { name: 'Tourner à gauche', in: ALL, keys: [['ArrowLeft'], ['KeyQ', 'KeyA']], hold: true },
  right: { name: 'Tourner à droite', in: ALL, keys: [['ArrowRight'], ['KeyD']], hold: true },
  go: { name: 'Avancer, accélérer', in: ALL, keys: [['ArrowUp'], ['KeyZ', 'KeyW']], hold: true },
  back: { name: 'Freiner, reculer', in: ALL, keys: [['ArrowDown'], ['KeyS']], hold: true },
  camera: { name: 'Changer de caméra', in: ALL, keys: [['KeyC']] },
  restart: { name: 'Repartir du départ', in: ALL, keys: [['KeyR']] },

  jump: { name: 'Sauter ; en l’air, une figure', in: ['ski'], keys: [['Space']], hold: true },
  grab: { name: 'Attraper les skis, en l’air', in: ['ski'], keys: [['KeyG']], hold: true },
  rewind: { name: 'Rembobiner', in: ['ski'], keys: [['KeyB'], ['Backspace']], hold: true },
  lift: { name: 'Prendre une remontée', in: ['ski'], keys: [['KeyE'], ['Enter']] },
  map: { name: 'Carte et point de départ', in: ['ski'], keys: [['KeyM']] },

  blade: groom('Lame : poser, relever', 'Numpad0', 'Space'),
  up: blade('Lame : monter', 'Numpad8', 'KeyU', 'PageUp', 'WheelUp'),
  down: blade('Lame : baisser', 'Numpad2', 'KeyJ', 'PageDown', 'WheelDown'),
  angleLeft: blade('Lame : tourner à gauche', 'Numpad4', 'KeyB'),
  angleRight: blade('Lame : tourner à droite', 'Numpad6', 'KeyN'),
  bite: blade('Gavage : mordre', 'NumpadAdd', 'KeyI'),
  glide: blade('Gavage : glisser', 'NumpadSubtract', 'KeyK'),
  leftOpen: blade('Oreille gauche : ouvrir', 'Numpad7', 'KeyY'),
  leftShut: blade('Oreille gauche : fermer', 'Numpad1', 'KeyH'),
  rightOpen: blade('Oreille droite : ouvrir', 'Numpad9', 'KeyO'),
  rightShut: blade('Oreille droite : fermer', 'Numpad3', 'KeyL'),
  straight: groom('Lame : remettre droite', 'Numpad5', 'KeyX'),
  set: groom('Lame : dessin et curseurs', 'KeyG'),
  tiller: groom('Fraise : baisser, relever', 'KeyF'),
  free: groom('Fraise libre ou fixe', 'NumpadMultiply', 'KeyM'),
  flaps: groom('Flaps de fraise', 'NumpadDecimal', 'KeyE'),
  rope: groom('Treuil', 'KeyT'),
  radar: groom('Radar', 'KeyV'),
  park: groom('Snowpark', 'KeyP'),
  confirm: { name: 'Valider une bosse, un box', in: ['damage'], keys: [['Enter', 'NumpadEnter']] },
  faster: groom('Curseur de vitesse : plus vite'),
  slower: groom('Curseur de vitesse : moins vite'),

  act: { name: 'Agir : allumer, réparer, soigner, entrer', in: ['nivoculteur', 'pisteur'], keys: [['KeyE'], ['Enter']], hold: true },
  next: { ...field('À faire ensuite', 'KeyV'), also },
  pc: { ...snow('Ordinateur', 'KeyP'), also },
  aim: snow('Orienter le canon', 'KeyO'),
  turnLeft: { ...snow('Canon : tourner à gauche', 'KeyB', 'WheelUp'), hold: true },
  turnRight: { ...snow('Canon : tourner à droite', 'KeyN', 'WheelDown'), hold: true },
  raise: { ...snow('Canon : relever', 'KeyI'), hold: true },
  lower: { ...snow('Canon : baisser', 'KeyK'), hold: true },
  tow: { ...field('Remorque, barquette : prendre, poser', 'KeyT'), also },
  list: field('Panneau : l’autre liste', 'KeyF'),
  swap: { ...field('Motoneige, skis, snowboard', 'KeyX'), also },
  stop: { ...field('Motoneige : freiner', 'Space'), hold: true },

  look: { name: 'Tourner la vue (tenu)', in: ['damage', 'nivoculteur', 'pisteur'], keys: [['Mouse0']], hold: true, mouse: true },
} satisfies Record<string, Act>;
export type ActId = keyof typeof acts;
export const ACTS: Readonly<Record<ActId, Act>> = acts;
export const ACT_IDS = Object.keys(ACTS) as ActId[];

/** Une touche appuyée ou relâchée, telle que les jeux la reçoivent. */
export interface Press {
  /** Une des touches d'origine de la commande, ou `tokenOf` ; la touche elle-même si elle n'en a pas. */
  code: string;
  /** La touche vraiment appuyée. */
  raw?: string;
  repeat: boolean;
  shiftKey: boolean;
}

/** Le nom que le jeu donne à une commande : sa première touche d'origine. */
export const tokenOf = (id: ActId): string => ACTS[id].keys[0]?.[0] ?? `Act:${id}`;
const all = (...ids: ActId[]): string[] => ids.flatMap((id) => (ACTS[id].keys.length ? ACTS[id].keys.flat() : [tokenOf(id)]));
const each = <T extends ActId>(...ids: T[]) => Object.fromEntries(ids.map((id) => [id, all(id)])) as Record<T, string[]>;
/** Les touches d'un appui, et la commande de chacune. */
const taps = <T extends ActId>(...ids: T[]): Record<string, T | undefined> => Object.fromEntries(ids.flatMap((id) => all(id).map((k) => [k, id])));

/**
 * La touche, d'après la lettre écrite dessus. Le navigateur donne la place de la touche sur un clavier
 * américain : sans cela, le M d'un clavier français serait pris pour un point-virgule, et sa virgule
 * pour un M.
 */
export function codeOf(e: Pick<KeyboardEvent, 'code' | 'key'>): string {
  if (/^[a-z]$/i.test(e.key)) return `Key${e.key.toUpperCase()}`;
  if (/^Key[A-Z]$/.test(e.code) && /^[!-@[-`{-~]$/.test(e.key)) return `Char${e.key}`;
  return e.code;
}

/** À skis ou en snowboard. */
export const SKI_KEYS = { left: all('left'), right: all('right'), brake: all('back'), push: all('go'), jump: all('jump'), grab: all('grab'), back: all('rewind') };
/** Touches directes des figures (1 à 9, dans l'ordre de SKI_GRABS ou de BOARD_GRABS). */
export const GRAB_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9'];

/** Les mouvements de la lame que l'on tient. */
export const BLADE_ACTS = ['up', 'down', 'angleLeft', 'angleRight', 'bite', 'glide', 'leftOpen', 'leftShut', 'rightOpen', 'rightShut'] as const;
export type BladeKey = (typeof BLADE_ACTS)[number];

/** À la dameuse : ce qu'on tient. */
export const GROOM_KEYS = each('left', 'right', 'go', 'back', ...BLADE_ACTS);
/** À la dameuse : les touches d'un appui, et l'outil de chacune. */
export const GROOM_TAPS = taps('blade', 'straight', 'flaps', 'free', 'set', 'tiller', 'rope', 'radar', 'park', 'confirm', 'faster', 'slower');
/** Mode simple : les seuls outils qui restent à la main. */
export const EASY_TOOLS: ActId[] = ['blade', 'rope', 'radar', 'faster', 'slower'];

/** Le nivoculteur : ce qu'on tient (les quatre premières conduisent la motoneige, ou font marcher dans une salle). */
export const SNOW_KEYS = { ...each('left', 'right', 'go', 'turnLeft', 'turnRight', 'raise', 'lower', 'act'), back: all('back', 'stop') };
export const SNOW_TAPS = taps('pc', 'next', 'tow', 'aim', 'list', 'swap');
/** Le pisteur : il tient les mêmes commandes que le nivoculteur. */
export const PATROL_TAPS = taps('next', 'tow', 'list', 'swap');
