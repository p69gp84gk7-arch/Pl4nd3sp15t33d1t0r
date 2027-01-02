/** Les touches du jeu en cours, groupées, pour le menu pause : celles que le joueur a choisies. */
import type { Bindings } from './bindings';
import { GRAB_KEYS, type ActId } from './keys';

export type KeyMode = 'ski' | 'groom' | 'groomEasy' | 'sled' | 'snowski' | 'aid' | 'aidski' | 'foot' | 'footski' | 'blaster';

/** Une touche telle qu'on la lit sur le clavier, et ses codes (« Z » : la même commande est sur le W en QWERTY). */
export interface Cap {
  text: string;
  codes: readonly string[];
}
export interface KeyRow {
  what: string;
  /** Les touches ; entre deux listes, « ou ». Aucune liste : la commande n'a plus de touche. */
  caps: Cap[][];
  note?: string;
}
export interface KeyGroup {
  title: string;
  rows: KeyRow[];
}

const cap = (text: string, ...codes: string[]): Cap => ({ text, codes });
const fixed = (what: string, caps: Cap[], note?: string): KeyRow => ({ what, caps: [caps], ...(note ? { note } : {}) });
const NUMBERS = [cap('1', 'Digit1'), cap('à 9', ...GRAB_KEYS.slice(1))];

export function keyHelp(mode: KeyMode, b: Bindings): KeyGroup[] {
  /** Les touches de commandes qui vont ensemble, case par case : ← et →, puis Q et D. */
  const caps = (...ids: ActId[]): Cap[][] => {
    const most = Math.max(...ids.map((id) => b.slots(id).length));
    return Array.from({ length: most }, (_, i) => {
      const list = ids.flatMap((id) => (b.slots(id)[i] ? [{ text: b.text(b.slots(id)[i][0]), codes: b.slots(id)[i] }] : []));
      const codes = list.flatMap((c) => c.codes);
      return codes.length > 1 && codes.every((c) => c.startsWith('Wheel')) ? [{ text: 'Molette', codes }] : list;
    });
  };
  const row = (what: string, ids: ActId[], note?: string, or: ActId[] = []): KeyRow => ({ what, caps: [...caps(...ids), ...or.flatMap((id) => caps(id))], ...(note ? { note } : {}) });
  const screen = (...more: KeyRow[]): KeyGroup => ({
    title: 'Écran',
    rows: [...more, row('Changer de caméra', ['camera']), row('Repartir du départ', ['restart']), fixed('Pause', [cap('Échap', 'Escape')])],
  });
  const turn = row('Tourner', ['left', 'right']);
  const glide: KeyGroup[] = [
    {
      title: 'Glisser',
      rows: [turn, row('Accélérer', ['go']), row('Freiner', ['back']), row('Sauter', ['jump'], 'tenir pour s’élancer, lâcher pour sauter'), row('Rembobiner', ['rewind'], 'tenir'), row('Prendre une remontée', ['lift'])],
    },
    {
      title: 'En l’air',
      rows: [row('Vrille', ['left', 'right']), row('Salto avant, arrière', ['go', 'back']), row('Attraper les skis', ['grab'], 'avec une direction', ['jump']), fixed('Une figure précise', NUMBERS, 'tenir')],
    },
  ];
  const [up, down] = [caps('go')[0]?.[0], caps('back')[0]?.[0]];
  const slider = [...(up && down ? [[cap('Maj', 'ShiftLeft', 'ShiftRight'), up, down]] : []), ...caps('faster', 'slower')];
  const drive = [row('Avancer', ['go']), row('Reculer', ['back']), turn, { what: 'Curseur de vitesse', caps: slider, note: 'Maj tenue ; il reste où on le met' }];
  const guns = (sled: boolean): KeyGroup => ({
    title: 'Canons et pannes',
    rows: [
      row('Agir', ['act'], 'allumer, relever, réparer, entrer'),
      row('Alarme suivante', ['next']),
      row('Ordinateur', ['pc']),
      row('Orienter le canon', ['aim']),
      row('Le tourner', ['turnLeft', 'turnRight']),
      row('Le relever, le baisser', ['raise', 'lower']),
      ...(sled ? [row('Accrocher, poser', ['tow'], 'remorque')] : []),
      fixed('Choisir dans la liste', NUMBERS),
      row('Déplacer le canon', ['list'], 'puis à la souris'),
      row('Regarder ou réparer', ['list'], 'une panne, en Pro'),
      row('Motoneige, skis, snowboard', ['swap'], 'à l’arrêt'),
    ],
  });
  const pida: KeyGroup = { title: 'PIDA', rows: [row('Agir', ['act'], 'tenir, pour certains gestes'), row('Point suivant', ['next']), fixed('Choisir dans la liste', NUMBERS), row('Chausser, déchausser', ['swap'], 'à l’arrêt')] };
  const blaster: KeyGroup = {
    title: 'Canon avalancheur',
    rows: [row('Tourner', ['left', 'right']), row('Lever, baisser', ['go', 'back'], undefined, ['stop']), row('Tourner tout doucement', ['turnLeft', 'turnRight']), row('Lever, baisser tout doucement', ['raise', 'lower']), row('Quitter le canon', ['list'])],
  };
  const foot: KeyGroup[] = [
    pida,
    { title: 'À pied', rows: [turn, row('Avancer', ['go']), row('Reculer', ['back'], undefined, ['stop'])] },
  ];
  const aid: KeyGroup = {
    title: 'Secours',
    rows: [row('Agir', ['act'], 'tenir, pour certains gestes'), row('Bilan, matériel, évacuation', ['list']), row('Barquette, traîneau', ['tow'], 'prendre, poser'), row('À faire ensuite', ['next']), fixed('Choisir dans la liste', NUMBERS), row('Motoneige, skis, snowboard', ['swap'], 'à l’arrêt')],
  };
  const sled: KeyGroup = { title: 'Motoneige', rows: [turn, row('Gaz', ['go']), row('Freiner, reculer', ['back'], undefined, ['stop'])] };
  if (mode === 'aidski') return [aid, ...glide, screen()];
  if (mode === 'footski') return [pida, ...glide, screen()];
  if (mode === 'blaster') return [pida, blaster, screen(row('Pointer le tube', ['look'], 'tenu, en bougeant la souris'))];
  if (mode === 'foot') return [...foot, screen(row('Tourner la vue', ['look'], 'tenu'))];
  if (mode === 'aid') return [aid, sled, screen(row('Tourner la vue', ['look'], 'tenu'))];
  if (mode === 'ski') return [...glide, screen(row('Carte et point de départ', ['map']))];
  if (mode === 'snowski') return [...glide, guns(false), screen()];
  if (mode === 'sled') return [sled, screen(row('Tourner la vue', ['look'], 'tenu')), guns(true)];
  if (mode === 'groomEasy') return [{ title: 'Dameuse, mode simple', rows: [...drive, row('Damer, ou rouler sans toucher la neige', ['blade']), row('Treuil', ['rope'], 'près d’un poteau orange'), row('Radar', ['radar'])] }, screen(row('Tourner la vue', ['look'], 'tenu'))];
  return [
    {
      title: 'Lame (les chiffres : au pavé numérique)',
      rows: [
        row('Poser, relever', ['blade']),
        row('Monter, baisser', ['up', 'down']),
        row('Tourner à gauche, à droite', ['angleLeft', 'angleRight']),
        row('Gavage : mordre, glisser', ['bite', 'glide']),
        row('Oreille gauche : ouvrir, fermer', ['leftOpen', 'leftShut']),
        row('Oreille droite : ouvrir, fermer', ['rightOpen', 'rightShut']),
        row('Remettre droite', ['straight']),
        row('Dessin et curseurs', ['set']),
      ],
    },
    {
      title: 'Dameuse',
      rows: [...drive, row('Fraise : baisser, relever', ['tiller']), row('Fraise libre ou fixe', ['free']), row('Flaps de fraise', ['flaps']), row('Treuil', ['rope']), row('Radar', ['radar']), row('Snowpark', ['park']), row('Valider une bosse, un box', ['confirm'])],
    },
    screen(row('Tourner la vue', ['look'], 'tenu')),
  ];
}
