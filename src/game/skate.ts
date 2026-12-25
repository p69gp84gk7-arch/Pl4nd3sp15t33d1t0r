/**
 * Le pas du patineur, pour avancer sur le plat : skis ouverts en V, on pousse sur une jambe
 * pendant que l'autre glisse, et le corps passe d'un ski sur l'autre. Les deux bâtons poussent
 * ensemble, dans l'axe de la marche, une fois par cycle.
 *
 * Calcul pur : le personnage, ses traces et sa vitesse suivent le même rythme (`Skier.stride`).
 */
import { LEG_DOWN, legPhase, SKATE_MAX } from './physics';

const ease = (t: number) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

/** La place d'un ski à cet instant, par rapport au corps (m, radians). */
export interface SkateLeg {
  /** Écart vers l'extérieur, hauteur au-dessus de la neige, recul. */
  x: number;
  y: number;
  z: number;
  /** Ouverture de la spatule vers l'extérieur, appui sur la carre intérieure, spatule relevée. */
  yaw: number;
  roll: number;
  pitch: number;
  /** Le ski est-il sur la neige ? */
  down: boolean;
}

/** Ouverture des skis (radians) : grand V au démarrage, plus fermé quand on va vite. */
const opening = (speed: number) => 0.34 - 0.15 * Math.min(1, speed / SKATE_MAX);

export function skateLeg(stride: number, side: number, speed: number): SkateLeg {
  const u = legPhase(stride, side);
  const yaw = opening(speed);
  if (u < LEG_DOWN) {
    // Le ski glisse sous le corps, puis pousse vers l'extérieur sur sa carre.
    const t = u / LEG_DOWN;
    return { x: 0.1 + 0.31 * ease(t), y: 0, z: -0.13 + 0.29 * ease(t), yaw, roll: 0.05 + 0.33 * ease(t * 1.1), pitch: 0, down: true };
  }
  // Il revient sous le corps, juste au-dessus de la neige.
  const t = (u - LEG_DOWN) / (1 - LEG_DOWN);
  const up = Math.sin(Math.PI * t) ** 2;
  return { x: 0.41 - 0.31 * ease(t), y: 0.11 * up, z: 0.16 - 0.29 * ease(t), yaw: yaw * (1 - 0.25 * up), roll: 0.38 - 0.33 * ease(t), pitch: -0.07 * up, down: false };
}

/** Le reste du corps : passage d'un ski à l'autre (vers la droite), hauteur, et poussée des bâtons (0 devant, 1 derrière). */
export function skateBody(stride: number): { sway: number; rise: number; poles: number } {
  const a = 2 * Math.PI * (stride - 0.14);
  const t = (stride + 0.98) % 1;
  return { sway: Math.cos(a), rise: -Math.cos(2 * a), poles: t < 0.42 ? ease(t / 0.42) : 1 - ease((t - 0.42) / 0.58) };
}
