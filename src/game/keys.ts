/**
 * Toutes les touches du jeu, mode par mode, et leur liste telle que le menu pause l'affiche. Les
 * deux vivent ensemble (et sont comparées par les essais) : ce qui est écrit est ce qui marche.
 *
 * Les codes disent la place de la touche, pas sa lettre : « KeyW » est le Z d'un clavier AZERTY.
 */
import { BLADE_KEYS, BLADE_PAD, FLAPS_KEY, FREE_KEY, PAD_BLADE, PAD_FLAPS, PAD_FREE, PAD_STRAIGHT, padCode, STRAIGHT_KEY, type BladeKey } from './bladePanel';

/** À skis ou en snowboard. */
export const SKI_KEYS = {
  left: ['ArrowLeft', 'KeyA', 'KeyQ'],
  right: ['ArrowRight', 'KeyD'],
  brake: ['ArrowDown', 'KeyS'],
  push: ['ArrowUp', 'KeyW', 'KeyZ'],
  jump: ['Space'],
  grab: ['KeyG'],
  back: ['Backspace', 'KeyB'],
};
/** Touches directes des figures (1 à 9, dans l'ordre de SKI_GRABS ou de BOARD_GRABS). */
export const GRAB_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9'];

/** À la dameuse : ce qu'on tient. */
export const GROOM_KEYS = {
  left: ['ArrowLeft', 'KeyA', 'KeyQ'],
  right: ['ArrowRight', 'KeyD'],
  go: ['ArrowUp', 'KeyW', 'KeyZ'],
  back: ['ArrowDown', 'KeyS'],
  // La lame : le pavé numérique, ou les lettres (bladePanel.ts).
  ...(Object.fromEntries((Object.keys(BLADE_KEYS) as BladeKey[]).map((k) => [k, [padCode(BLADE_PAD[k]), `Key${BLADE_KEYS[k]}`]])) as Record<BladeKey, string[]>),
};
GROOM_KEYS.up.push('PageUp');
GROOM_KEYS.down.push('PageDown');

/** À la dameuse : les touches d'un appui, et l'outil de chacune. */
export const GROOM_TAPS = {
  Space: 'blade',
  [padCode(PAD_BLADE)]: 'blade',
  [padCode(PAD_STRAIGHT)]: 'straight',
  [`Key${STRAIGHT_KEY}`]: 'straight',
  [padCode(PAD_FLAPS)]: 'flaps',
  [`Key${FLAPS_KEY}`]: 'flaps',
  [padCode(PAD_FREE)]: 'free',
  [`Key${FREE_KEY}`]: 'free',
  KeyG: 'set',
  KeyF: 'tiller',
  KeyT: 'rope',
  KeyV: 'radar',
  KeyP: 'park',
  Enter: 'confirm',
  NumpadEnter: 'confirm',
} as const;

/** Mode simple : les seuls outils qui restent à la main. */
export const EASY_TOOLS: (typeof GROOM_TAPS)[keyof typeof GROOM_TAPS][] = ['blade', 'rope', 'radar'];

/** Le nivoculteur : ce qu'on tient (les quatre premières conduisent la motoneige, ou font marcher dans une salle). */
export const SNOW_KEYS = {
  left: ['ArrowLeft', 'KeyA', 'KeyQ'],
  right: ['ArrowRight', 'KeyD'],
  go: ['ArrowUp', 'KeyW', 'KeyZ'],
  back: ['ArrowDown', 'KeyS', 'Space'],
  turnLeft: ['KeyB'],
  turnRight: ['KeyN'],
  raise: ['KeyI'],
  lower: ['KeyK'],
  act: ['KeyE', 'Enter'],
};
export const SNOW_TAPS = { KeyP: 'pc', KeyV: 'next', KeyT: 'tow', KeyO: 'aim', KeyF: 'list', KeyX: 'swap' } as const;

// ---------- La liste du menu pause ----------

export type KeyMode = 'ski' | 'groom' | 'groomEasy' | 'sled' | 'snowski';

/** Une touche telle qu'on la lit sur le clavier, et ses codes (« Q » : la même touche est un A en QWERTY). */
export interface Cap {
  text: string;
  codes: string[];
}
export interface KeyRow {
  what: string;
  /** Les touches ; entre deux listes, « ou ». */
  caps: Cap[][];
  note?: string;
}
export interface KeyGroup {
  title: string;
  rows: KeyRow[];
}

const cap = (text: string, ...codes: string[]): Cap => ({ text, codes });
const LEFT = [cap('←', 'ArrowLeft'), cap('→', 'ArrowRight')];
const QD = [cap('Q', 'KeyA', 'KeyQ'), cap('D', 'KeyD')];
const UP = [cap('↑', 'ArrowUp')];
const Z = [cap('Z', 'KeyW', 'KeyZ')];
const DOWN = [cap('↓', 'ArrowDown')];
const S = [cap('S', 'KeyS')];
const SPACE = cap('Espace', 'Space');
const letter = (c: string) => cap(c, `Key${c}`);
const row = (what: string, caps: Cap[][], note?: string): KeyRow => ({ what, caps, ...(note ? { note } : {}) });
/** Deux mouvements contraires de la lame : au pavé, et en lettres. */
const blade = (what: string, a: BladeKey, b: BladeKey, note?: string): KeyRow =>
  row(what, [[a, b].map((k) => cap(BLADE_PAD[k], padCode(BLADE_PAD[k]))), [a, b].map((k) => letter(BLADE_KEYS[k]))], note);

const screen = (...more: KeyRow[]): KeyGroup => ({
  title: 'Écran',
  rows: [...more, row('Changer de caméra', [[letter('C')]]), row('Repartir du départ', [[letter('R')]]), row('Pause', [[cap('Échap', 'Escape')]])],
});
const TURN = row('Tourner', [LEFT, QD]);
const GLIDE: KeyGroup[] = [
  {
    title: 'Glisser',
    rows: [TURN, row('Accélérer', [UP, Z]), row('Freiner', [DOWN, S]), row('Sauter', [[SPACE]], 'tenir pour s’élancer, lâcher pour sauter'), row('Rembobiner', [[letter('B')], [cap('Retour arrière', 'Backspace')]], 'tenir'), row('Prendre une remontée', [[letter('E')], [cap('Entrée', 'Enter')]])],
  },
  {
    title: 'En l’air',
    rows: [row('Vrille', [LEFT, QD]), row('Salto avant, arrière', [[...UP, ...DOWN], [...Z, ...S]]), row('Attraper les skis', [[letter('G')], [SPACE]], 'avec une direction'), row('Une figure précise', [[cap('1', 'Digit1'), cap('à 9', ...GRAB_KEYS.slice(1))]], 'tenir')],
  },
];
const ENTER = cap('Entrée', 'Enter', 'NumpadEnter');
const MAJ = cap('Maj', 'ShiftLeft', 'ShiftRight');
const DRIVE = [row('Avancer', [UP, Z]), row('Reculer', [DOWN, S]), TURN, row('Curseur de vitesse', [[MAJ, ...UP, ...DOWN]], 'Maj tenue ; il reste où on le met')];
const SPACE_OR_0 = [[cap(PAD_BLADE, padCode(PAD_BLADE))], [SPACE]];

const guns = (sled: boolean): KeyGroup => ({
  title: 'Canons et pannes',
  rows: [
    row('Agir', [[letter('E')], [cap('Entrée', 'Enter')]], 'allumer, relever, réparer, entrer'),
    row('Alarme suivante', [[letter('V')]]),
    row('Ordinateur', [[letter('P')]]),
    row('Orienter le canon', [[letter('O')]]),
    row('Le tourner', [[letter('B'), letter('N')]], 'ou la molette'),
    row('Le relever, le baisser', [[letter('I'), letter('K')]]),
    ...(sled ? [row('Accrocher, poser', [[letter('T')]], 'remorque')] : []),
    row('Choisir dans la liste', [[cap('1', 'Digit1', 'Numpad1'), cap('à 9', 'Digit9', 'Numpad9')]]),
    row('Regarder ou réparer', [[letter('F')]], 'en Pro'),
    row('Motoneige, skis, snowboard', [[letter('X')]], 'à l’arrêt'),
  ],
});

/** Les touches du mode en cours, groupées, pour le menu pause. */
export function keyHelp(mode: KeyMode): KeyGroup[] {
  if (mode === 'ski') return [...GLIDE, screen(row('Carte et point de départ', [[letter('M')]]))];
  if (mode === 'snowski') return [...GLIDE, guns(false), screen()];
  if (mode === 'sled') return [{ title: 'Motoneige', rows: [TURN, row('Gaz', [UP, Z]), row('Freiner, reculer', [DOWN, S, [SPACE]])] }, screen(), guns(true)];
  if (mode === 'groomEasy') return [{ title: 'Dameuse, mode simple', rows: [...DRIVE, row('Damer, ou rouler sans toucher la neige', SPACE_OR_0), row('Treuil', [[letter('T')]], 'près d’un poteau orange'), row('Radar', [[letter('V')]])] }, screen()];
  return [
    {
      title: 'Lame : pavé numérique, ou lettres',
      rows: [
        row('Poser, relever', SPACE_OR_0),
        { ...blade('Monter, baisser', 'up', 'down', 'ou la molette'), caps: [...blade('', 'up', 'down').caps, [cap('Page ↑', 'PageUp'), cap('Page ↓', 'PageDown')]] },
        blade('Tourner à gauche, à droite', 'angleLeft', 'angleRight'),
        blade('Gavage : mordre, glisser', 'bite', 'glide'),
        blade('Oreille gauche : ouvrir, fermer', 'leftOpen', 'leftShut'),
        blade('Oreille droite : ouvrir, fermer', 'rightOpen', 'rightShut'),
        row('Remettre droite', [[cap(PAD_STRAIGHT, padCode(PAD_STRAIGHT))], [letter(STRAIGHT_KEY)]]),
        row('Dessin et curseurs', [[letter('G')]]),
      ],
    },
    {
      title: 'Dameuse',
      rows: [
        ...DRIVE,
        row('Fraise : baisser, relever', [[letter('F')]]),
        row('Fraise libre ou fixe', [[cap(PAD_FREE, padCode(PAD_FREE))], [letter(FREE_KEY)]]),
        row('Flaps de fraise', [[cap(PAD_FLAPS, padCode(PAD_FLAPS))], [letter(FLAPS_KEY)]]),
        row('Treuil', [[letter('T')]]),
        row('Radar', [[letter('V')]]),
        row('Snowpark', [[letter('P')]]),
        row('Valider une bosse, un box', [[ENTER]]),
      ],
    },
    screen(),
  ];
}
