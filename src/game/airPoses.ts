/**
 * Les poses du freestyle, à skis et en snowboard : ce que font les jambes, le buste et les mains
 * dans chaque figure, d'après la façon dont elles sont définies par les skieurs et les
 * snowboardeurs (quelle main, quelle carre, jambes ramassées ou tendues, dos cambré…).
 *
 * `k` (0 à 1) : plus la figure est tenue, plus elle est poussée à fond (le « tweak »).
 *
 * Repères : celui du personnage (X à droite, Y vers le haut, −Z vers l'avant) pour les skis ; celui
 * du buste pour une main libre ; celui du ski (ou de la planche) pour une main qui l'attrape.
 * En snowboard, le pied gauche est devant : la main avant est la gauche, le bord des orteils est à
 * droite (X positif) et celui des talons à gauche.
 */
import type { Grab } from './physics';
import type { Pose } from './skierModel';

/** Une main qui attrape : quel ski (0 gauche, 1 droit ; la planche : 0) et où (m, repère du ski). */
export interface Grip {
  ski: 0 | 1;
  at: [number, number, number];
  /** De quel côté passe le coude (repère du buste). */
  elbow?: [number, number, number];
}

export interface AirPose {
  pose: Partial<Pose>;
  /** Main gauche, main droite. */
  left?: Grip;
  right?: Grip;
}

/** Demi-largeur d'un ski sous le pied, et d'une planche entre les pieds (m). */
const SKI_EDGE = 0.05;
const BOARD_EDGE = 0.125;

/** Le bras libre, tendu sur le côté pour l'équilibre (0 : gauche, 1 : droit). */
const wing = (arm: 0 | 1, out: number, up: number, ahead = 0.05): Partial<Pose> =>
  arm ? { rx: out, ry: up, rz: -ahead } : { lx: -out, ly: up, lz: -ahead };
/** Le bâton de ce bras, qui traîne vers l'arrière. */
const trail = (arm: 0 | 1, out = 0.35, down = 0.25): Partial<Pose> =>
  arm ? { rpx: out, rpy: -down, rpz: 0.9 } : { lpx: -out, lpy: -down, lpz: 0.9 };

function skiPose(g: Grab, k: number): AirPose {
  switch (g) {
    case 'mute':
      // La main droite passe devant et prend le ski gauche, devant la fixation ; skis croisés.
      return {
        pose: { hip: 0.46, bend: 1.16, back: 0.14, chest: -0.14, twist: 0.5, look: -0.3, cross: 0.24 + 0.12 * k, liftD: -0.035, pitch: 0.2 + 0.18 * k, ...wing(0, 0.6, 0.46 + 0.14 * k, -0.1), ...trail(0), ...trail(1, 0.1, 0.05) },
        right: { ski: 0, at: [-SKI_EDGE * 0.6, 0.035, -0.33], elbow: [0.7, 0.1, -0.7] },
      };
    case 'japan':
      // Genoux ramassés, talons remontés derrière ; la main droite passe derrière la jambe.
      return {
        pose: { hip: 0.45, bend: 0.7 - 0.08 * k, back: -0.06, chest: 0.6 + 0.06 * k, twist: -0.46, look: 0.45, footZ: 0.18 + 0.06 * k, footY: 0.06, pitch: -0.46 - 0.22 * k, gap: 0.085, ...wing(0, 0.54, 0.58 + 0.12 * k, 0.12), ...trail(0), ...trail(1, 0.5, 0) },
        right: { ski: 1, at: [SKI_EDGE, 0.03, 0.2], elbow: [0.8, -0.2, 0.6] },
      };
    case 'tail':
      // Talons vers les fesses, spatules plantées vers le bas : la main droite prend l'arrière du ski.
      return {
        pose: { hip: 0.74, bend: 0.3 - 0.14 * k, back: -0.06, chest: 0.14, twist: -0.4 - 0.12 * k, look: 0.35, footZ: 0.02, footY: 0.05, pitch: -0.72 - 0.12 * k, scissor: 0.16, gap: 0.13, ...wing(0, 0.52, 0.5, 0.26), ...trail(0), ...trail(1, 0.4, 0.2) },
        right: { ski: 1, at: [SKI_EDGE * 0.8, 0.05, 0.72], elbow: [0.6, -0.1, 0.8] },
      };
    case 'nose':
      // La main droite prend la spatule droite, jambes poussées vers l'arrière.
      return {
        pose: { hip: 0.58, bend: 1.08, back: 0.24, chest: 0.12, twist: -0.12, look: 0, footZ: 0.02, footY: 0.03, pitch: 0.54 + 0.12 * k, scissor: -0.14 * k, ...wing(0, 0.62, 0.36 + 0.1 * k, -0.1), ...trail(0), ...trail(1, 0.25, -0.1) },
        right: { ski: 1, at: [SKI_EDGE * 0.8, 0.075, -0.78], elbow: [0.8, 0, -0.4] },
      };
    case 'truck':
      // Les deux mains sur les deux spatules, jambes tendues devant, comme sur un grand volant.
      return {
        pose: { hip: 0.74 + 0.04 * k, bend: 1.08, back: 0.44, chest: 0, twist: 0, look: 0, nod: 0.16, footZ: -0.2 - 0.06 * k, footY: 0.14, pitch: 0.98 + 0.14 * k, gap: 0.16, ...trail(0, 0.3, -0.2), ...trail(1, 0.3, -0.2) },
        left: { ski: 0, at: [-SKI_EDGE * 0.7, 0.075, -0.8], elbow: [-0.9, 0, -0.2] },
        right: { ski: 1, at: [SKI_EDGE * 0.7, 0.075, -0.8], elbow: [0.9, 0, -0.2] },
      };
    case 'eagle':
      // Le grand écart de côté : bras et jambes ouverts, buste haut.
      return {
        pose: { hip: 1.0, bend: 0.1, back: 0.02, chest: 0, twist: 0, look: 0, nod: 0.08, gap: 0.32 + 0.2 * k, wedge: -0.1 - 0.12 * k, flare: 0.34 + 0.18 * k, pitch: 0.1, ...wing(0, 0.56, 0.5 + 0.1 * k, 0.02), ...wing(1, 0.56, 0.5 + 0.1 * k, 0.02), ...trail(0, 0.7, 0.1), ...trail(1, 0.7, 0.1) },
      };
    case 'daffy':
      // Un grand pas dans le vide : une jambe devant, spatule vers le ciel ; l'autre derrière, spatule vers le bas.
      return {
        pose: { hip: 0.98, bend: 0.1, back: 0, chest: 0, twist: -0.12, look: 0, lead: 0.32 + 0.14 * k, scissor: 0.62 + 0.46 * k, footY: 0.03, gap: 0.1, ...wing(0, 0.54, 0.34, -0.14), ...wing(1, 0.5, 0.48 + 0.1 * k, 0.22), ...trail(0, 0.5, 0.3), ...trail(1, 0.3, 0.5) },
      };
    case 'scratch':
      // Dos cambré, genoux pliés : les skis pendent à la verticale, les talons viennent gratter le dos.
      return {
        pose: { hip: 0.8, bend: -0.12 - 0.14 * k, back: -0.16, chest: 0, twist: 0, look: 0, nod: 0.2, footZ: 0.26 + 0.06 * k, footY: 0.22, pitch: -1.02 - 0.24 * k, gap: 0.1, ...wing(0, 0.46, 0.44, 0.24), ...wing(1, 0.46, 0.44, 0.24), ...trail(0, 0.4, 0.3), ...trail(1, 0.4, 0.3) },
      };
    default:
      // Safety : la main droite prend le bord extérieur du ski droit, sous le pied ; genoux à la poitrine.
      return {
        pose: { hip: 0.45, bend: 1.12 + 0.06 * k, back: 0.12, chest: 0.4 + 0.06 * k, twist: -0.16, look: -0.1, swing: 0.16 * k, pitch: 0.1 + 0.12 * k, gap: 0.09, ...wing(0, 0.6, 0.46 + 0.14 * k, -0.02), ...trail(0), ...trail(1, 0.4, 0) },
        right: { ski: 1, at: [SKI_EDGE, 0.03, 0.02], elbow: [0.9, -0.1, 0.1] },
      };
  }
}

function boardPose(g: Grab, k: number): AirPose {
  switch (g) {
    case 'mute':
      // Main avant, bord des orteils, entre les pieds ; la planche pivote un peu.
      return {
        pose: { hip: 0.42, bend: 1.24, tilt: -0.24, twist: 0.1 - 0.16 * k, look: 0.35, swing: -0.26 * k, pitch: 0.1, ...wing(1, 0.6, 0.52 + 0.14 * k, 0) },
        left: { ski: 0, at: [BOARD_EDGE, 0.025, -0.06], elbow: [-0.7, 0, -0.5] },
      };
    case 'japan':
      // Method : main avant sur le bord des talons, dos cambré, la planche remontée derrière soi.
      return {
        pose: { hip: 0.7, bend: -0.02 - 0.2 * k, tilt: -0.14, twist: 0.05 + 0.2 * k, look: 0.7, nod: 0.12, footX: -0.2 - 0.12 * k, footY: 0.18 + 0.1 * k, roll: -0.66 - 0.34 * k, swing: 0.26 * k, pitch: 0.12, ...wing(1, 0.42, 0.56 + 0.12 * k, 0.24) },
        left: { ski: 0, at: [-BOARD_EDGE, 0.03, -0.14], elbow: [-0.6, -0.3, 0.8] },
      };
    case 'tail':
      // Main arrière au bout de la planche ; la jambe avant se tend.
      return {
        pose: { hip: 0.72, bend: 0.42, tilt: 0.42 + 0.1 * k, twist: -0.1, look: 0.4, footZ: 0.02, pitch: -0.5 - 0.16 * k, ...wing(0, 0.56, 0.5 + 0.1 * k, 0.08) },
        right: { ski: 0, at: [0.04, 0.07, 0.74], elbow: [0.9, 0, 0.1] },
      };
    case 'nose':
      // Main avant sur le nez de la planche ; la jambe arrière se tend.
      return {
        pose: { hip: 0.72, bend: 0.42, tilt: -0.42 - 0.1 * k, twist: 0.1, look: 0.3, pitch: 0.5 + 0.16 * k, ...wing(1, 0.56, 0.5 + 0.1 * k, 0.08) },
        left: { ski: 0, at: [0.04, 0.07, -0.74], elbow: [-0.9, 0, 0.1] },
      };
    case 'stale':
      // Stalefish : main arrière sur le bord des talons, en passant derrière le genou arrière.
      return {
        pose: { hip: 0.41, bend: 0.58, back: 0.02, tilt: 0.52, twist: -0.5 - 0.1 * k, look: 0.8, footX: -0.03, roll: -0.22 - 0.18 * k, pitch: 0.12 * k, ...wing(0, 0.56, 0.52 + 0.14 * k, 0.05) },
        right: { ski: 0, at: [-BOARD_EDGE, 0.03, 0.06], elbow: [0.6, -0.3, 0.8] },
      };
    case 'melon':
      // Main avant sur le bord des talons, entre les pieds, genoux ramassés.
      return {
        pose: { hip: 0.41, bend: 0.64, tilt: -0.54, twist: 0.42, look: 0.4, footX: -0.03, roll: -0.2 - 0.14 * k, swing: 0.14 * k, ...wing(1, 0.58, 0.52 + 0.12 * k, 0.02) },
        left: { ski: 0, at: [-BOARD_EDGE, 0.03, 0.0], elbow: [-0.6, -0.3, 0.8] },
      };
    case 'japanair':
      // Japan air : main avant sur le bord des orteils, au pied avant ; genou avant baissé, planche tirée derrière.
      return {
        pose: { hip: 0.6, bend: 0.34 - 0.08 * k, tilt: -0.42, twist: -0.26 - 0.1 * k, look: 0.75, footX: -0.14 - 0.08 * k, footY: 0.12 + 0.08 * k, roll: -0.44 - 0.28 * k, pitch: 0.34 + 0.12 * k, ...wing(1, 0.44, 0.58 + 0.1 * k, 0.2) },
        left: { ski: 0, at: [BOARD_EDGE, 0.03, -0.2], elbow: [-0.8, -0.1, -0.2] },
      };
    case 'shifty':
      // Sans la main : les jambes tournent la planche en travers, les épaules partent de l'autre côté.
      return {
        pose: { hip: 0.84, bend: 0.22, twist: 0.5 + 0.2 * k, look: 0.3, swing: -0.75 - 0.35 * k, pitch: 0.05, ...wing(0, 0.52, 0.3, 0.1), ...wing(1, 0.52, 0.34, 0.1) },
      };
    default:
      // Indy : main arrière sur le bord des orteils, entre les pieds.
      return {
        pose: { hip: 0.42, bend: 1.24, tilt: 0.24, twist: -0.12, look: 0.45, swing: 0.2 * k, pitch: 0.06, ...wing(0, 0.6, 0.52 + 0.14 * k, 0) },
        right: { ski: 0, at: [BOARD_EDGE, 0.025, 0.08], elbow: [0.7, 0, -0.5] },
      };
  }
}

/** La pose d'une figure tenue en l'air. */
export const airPose = (g: Grab, board: boolean, k: number): AirPose => (board ? boardPose(g, k) : skiPose(g, k));
