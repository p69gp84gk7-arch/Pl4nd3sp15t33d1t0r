/**
 * La glisse du skieur, en calcul pur (sans affichage) : la pente fait avancer, la neige freine
 * (peu sur une piste damée, plus dans la poudreuse, beaucoup dans la forêt), l'air freine aussi,
 * de plus en plus fort avec la vitesse. Les skis suivent la direction choisie (on « carve »).
 *
 * Positions en mètres : x vers l'est, y vers le nord, z l'altitude.
 */

export const G = 9.81;

/** Ce qu'il y a sous les skis. */
export type Surface = 'piste' | 'snow' | 'forest';

/** Réglages d'une glisse (skis, snowboard…). */
export interface Gear {
  /** Frottement de la neige (sans unité) selon le terrain. */
  mu: Record<Surface, number>;
  /** Freinage de l'air et de la neige qui croît avec la vitesse (par mètre). */
  drag: Record<Surface, number>;
  /** Vitesse de virage (radians par seconde) à faible allure. */
  turn: number;
  /** Frottement en plus quand on freine (chasse-neige, dérapage). */
  brake: number;
}

export const SKI: Gear = {
  mu: { piste: 0.05, snow: 0.09, forest: 0.18 },
  drag: { piste: 0.0045, snow: 0.012, forest: 0.05 },
  turn: 2.4,
  brake: 0.38,
};

/** Le snowboard : un peu moins rapide sur piste, meilleur dans la poudreuse, virages plus larges. */
export const SNOWBOARD: Gear = {
  mu: { piste: 0.055, snow: 0.072, forest: 0.2 },
  drag: { piste: 0.005, snow: 0.0095, forest: 0.05 },
  turn: 2.0,
  brake: 0.34,
};

/** Ce que le joueur demande. */
export interface Input {
  /** -1 = à gauche, 1 = à droite. */
  steer: number;
  brake: boolean;
  /** Pousser sur les bâtons à l'arrêt, se mettre en boule (schuss) une fois lancé. */
  push: boolean;
}

export interface Skier {
  x: number;
  y: number;
  z: number;
  /** Direction en radians : 0 = nord, π/2 = est. */
  heading: number;
  /** Vitesse le long de la neige (m/s). */
  speed: number;
  /** Vitesse verticale (m/s), pour les sauts. */
  vz: number;
  /** En l'air (après une bosse). */
  air: boolean;
}

/** Le terrain tel que le voit la glisse. */
export interface Ground {
  height(x: number, y: number): number;
  surface(x: number, y: number): Surface;
  /** Le point est-il dans la zone jouable ? */
  inside(x: number, y: number): boolean;
}

/** Hauteur (m) au-dessus de la neige, un tiers de seconde plus loin, à partir de laquelle on décolle. */
const TAKEOFF = 0.35;
const MAX_SPEED = 45;

export function startSkier(x: number, y: number, heading: number, ground: Ground): Skier {
  return { x, y, z: ground.height(x, y), heading, speed: 0, vz: 0, air: false };
}

/** Direction de la plus grande pente (en descente), en radians (0 = nord). */
export function downhill(ground: Ground, x: number, y: number, d = 4): number {
  const gx = (ground.height(x + d, y) - ground.height(x - d, y)) / (2 * d);
  const gy = (ground.height(x, y + d) - ground.height(x, y - d)) / (2 * d);
  if (Math.abs(gx) + Math.abs(gy) < 1e-6) return 0;
  return Math.atan2(-gx, -gy);
}

/**
 * Avance d'un pas de temps `dt` (secondes). Les grands pas sont découpés pour rester stables.
 */
export function step(s: Skier, input: Input, dt: number, ground: Ground, gear: Gear = SKI): Skier {
  let out = s;
  const n = Math.max(1, Math.ceil(dt / (1 / 120)));
  for (let i = 0; i < n; i++) out = substep(out, input, dt / n, ground, gear);
  return out;
}

/**
 * Décolle-t-on ? Oui si, en suivant la trajectoire d'un saut pendant un tiers de seconde,
 * on resterait au-dessus de la neige, et nettement à la fin (une vraie bosse, pas un
 * simple pli du relief).
 */
function takesOff(ground: Ground, x: number, y: number, heading: number, horiz: number, z: number, vz: number): boolean {
  const sx = Math.sin(heading) * horiz;
  const sy = Math.cos(heading) * horiz;
  let gap = 0;
  for (const t of [0.1, 0.2, 0.33]) {
    const fx = x + sx * t;
    const fy = y + sy * t;
    if (!ground.inside(fx, fy)) return false;
    gap = z + vz * t - 0.5 * G * t * t - ground.height(fx, fy);
    if (gap < 0.02) return false;
  }
  return gap > TAKEOFF;
}

function substep(s: Skier, input: Input, dt: number, ground: Ground, gear: Gear): Skier {
  const steer = Math.max(-1, Math.min(1, input.steer || 0));
  let { heading, speed, vz } = s;
  const dirX = Math.sin(heading);
  const dirY = Math.cos(heading);
  const surface = ground.surface(s.x, s.y);
  // Pente dans le sens de la marche : montée (positive) ou descente (négative) par mètre.
  const d = 2;
  const p = (ground.height(s.x + dirX * d, s.y + dirY * d) - ground.height(s.x - dirX * d, s.y - dirY * d)) / (2 * d);
  const k = 1 / Math.sqrt(1 + p * p);

  if (!s.air) {
    // On tourne plus vite à petite allure.
    const turnRate = gear.turn * Math.max(0.45, Math.min(1, 1.15 - speed / 40));
    heading += steer * turnRate * dt;
    const mu = gear.mu[surface] + (input.brake ? gear.brake : 0);
    let drag = gear.drag[surface] + 0.004 * Math.abs(steer);
    if (input.push && speed > 5 && !input.brake) drag *= 0.7;
    let acc = -G * p * k;
    if (input.push && speed < 5 && !input.brake) acc += 2;
    // Le frottement freine sans jamais faire reculer.
    const fric = mu * G * k + drag * speed * speed;
    speed += acc * dt;
    if (speed > 0) speed = Math.max(0, speed - fric * dt);
    else {
      // Face à la montée, arrêté : on ne glisse pas en arrière (on reste planté).
      speed = 0;
    }
  } else {
    // En l'air : seul l'air freine, et on ne tourne presque pas.
    heading += steer * 0.4 * dt;
    speed = Math.max(0, speed - gear.drag.piste * speed * speed * dt);
  }
  speed = Math.min(speed, MAX_SPEED);

  // Avancée horizontale (la vitesse le long de la neige est plus grande que sur la carte).
  const horiz = s.air ? speed : speed * k;
  const nx = s.x + Math.sin(heading) * horiz * dt;
  const ny = s.y + Math.cos(heading) * horiz * dt;
  if (!ground.inside(nx, ny)) {
    // Bord de la zone jouable : on s'arrête net.
    return { ...s, heading, speed: 0, vz: 0, z: ground.height(s.x, s.y), air: false };
  }
  const h = ground.height(nx, ny);
  const fly = s.z + vz * dt - 0.5 * G * dt * dt;
  if (s.air) {
    vz -= G * dt;
    if (fly <= h) return { x: nx, y: ny, z: h, heading, speed, vz: 0, air: false };
    return { x: nx, y: ny, z: fly, heading, speed, vz, air: true };
  }
  const newVz = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, (h - s.z) / dt));
  if (speed > 6 && fly > h && takesOff(ground, nx, ny, heading, horiz, h, newVz)) {
    // La neige se dérobe (bosse, rupture de pente) : on décolle.
    return { x: nx, y: ny, z: h, heading, speed, vz: newVz, air: true };
  }
  return { x: nx, y: ny, z: h, heading, speed, vz: newVz, air: false };
}
