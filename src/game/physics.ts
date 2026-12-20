/**
 * La glisse du skieur, en calcul pur (sans affichage) : la pente fait avancer, la neige freine
 * (peu sur une piste damée, plus dans la poudreuse, beaucoup dans la forêt), l'air freine aussi,
 * de plus en plus fort avec la vitesse. Dans un virage, la trace suit en partie les skis (on
 * « coupe ») et le reste dérape ; les carres finissent par accrocher. On peut sauter, tourner
 * et faire des saltos en l'air : la réception est jugée (bien reçu, ou chute).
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
  /** Accroche des carres : vitesse à laquelle le dérapage de côté s'éteint (par seconde). */
  grip: Record<Surface, number>;
  /** Part du virage « coupé » (la trace suit les skis) ; le reste dérape. */
  carve: Record<Surface, number>;
  /** Impulsion d'un saut (m/s vers le haut), saut bien armé. */
  pop: number;
}

export const SKI: Gear = {
  mu: { piste: 0.045, snow: 0.08, forest: 0.13 },
  drag: { piste: 0.0042, snow: 0.009, forest: 0.03 },
  turn: 2.5,
  brake: 0.42,
  grip: { piste: 10, snow: 6, forest: 5 },
  carve: { piste: 0.9, snow: 0.75, forest: 0.7 },
  pop: 4.4,
};

/** Le snowboard : un peu moins rapide sur piste, meilleur dans la poudreuse, virages plus larges. */
export const SNOWBOARD: Gear = {
  mu: { piste: 0.05, snow: 0.064, forest: 0.14 },
  drag: { piste: 0.0047, snow: 0.0072, forest: 0.03 },
  turn: 2.1,
  brake: 0.38,
  grip: { piste: 8, snow: 6.5, forest: 5 },
  carve: { piste: 0.85, snow: 0.82, forest: 0.7 },
  pop: 4.8,
};

/** Ce que le joueur demande. */
export interface Input {
  /** -1 = à gauche, 1 = à droite. */
  steer: number;
  brake: boolean;
  /** Accélérer : pousser sur les bâtons (ou pas de patineur) à faible allure, se mettre en boule une fois lancé. */
  push: boolean;
  /** Saut : on se ramasse tant que c'est tenu, on saute en relâchant. */
  jump?: boolean;
}

/** Une figure, jugée à la réception. */
export interface Landing {
  /** Rotation à plat, en degrés (signée, arrondie au demi-tour : 180, 360…). */
  spin: number;
  /** Saltos (signés : positif = avant, négatif = arrière). */
  flips: number;
  /** Temps en l'air (s). */
  air: number;
  /** Bien reçu (skis dans le sens de la marche, sur les pieds). */
  clean: boolean;
  /** Reçu à l'envers (en arrière). */
  switch: boolean;
}

export interface Skier {
  x: number;
  y: number;
  z: number;
  /** Direction des skis en radians : 0 = nord, π/2 = est. */
  heading: number;
  /** Vitesse dans le sens des skis (m/s). */
  speed: number;
  /** Vitesse de côté (dérapage, m/s ; positive vers la droite). */
  side: number;
  /** Vitesse verticale (m/s), pour les sauts. */
  vz: number;
  /** En l'air (après une bosse ou un saut). */
  air: boolean;
  /** Rotation à plat et salto en cours, en l'air (radians). */
  spin: number;
  flip: number;
  /** Temps passé en l'air (s). */
  airTime: number;
  /** Saut armé (0 à 1). */
  charge: number;
  /** Au sol après une chute : secondes avant de se relever. */
  fallen: number;
  /** La réception qui vient d'avoir lieu (à lire puis effacer). */
  landing?: Landing;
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
/** Vitesses de rotation en l'air (radians par seconde). */
export const SPIN_RATE = 7;
export const FLIP_RATE = 5.5;
/** Durée d'une chute (s). */
export const FALL_TIME = 1.4;

export function startSkier(x: number, y: number, heading: number, ground: Ground): Skier {
  return { x, y, z: ground.height(x, y), heading, speed: 0, side: 0, vz: 0, air: false, spin: 0, flip: 0, airTime: 0, charge: 0, fallen: 0 };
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
 * Une réception pendant le pas est gardée dans `landing`.
 */
export function step(s: Skier, input: Input, dt: number, ground: Ground, gear: Gear = SKI): Skier {
  let out = s;
  let landing = s.landing;
  const n = Math.max(1, Math.ceil(dt / (1 / 120)));
  for (let i = 0; i < n; i++) {
    out = substep(out, input, dt / n, ground, gear);
    if (out.landing) landing = out.landing;
  }
  return landing ? { ...out, landing } : out;
}

/**
 * Décolle-t-on ? Oui si, en suivant la trajectoire d'un saut pendant un tiers de seconde,
 * on resterait au-dessus de la neige, et nettement à la fin (une vraie bosse, pas un
 * simple pli du relief).
 */
function takesOff(ground: Ground, x: number, y: number, vx: number, vy: number, z: number, vz: number): boolean {
  let gap = 0;
  for (const t of [0.1, 0.2, 0.33]) {
    const fx = x + vx * t;
    const fy = y + vy * t;
    if (!ground.inside(fx, fy)) return false;
    gap = z + vz * t - 0.5 * G * t * t - ground.height(fx, fy);
    if (gap < 0.02) return false;
  }
  return gap > TAKEOFF;
}

/** Angle ramené entre −π et π. */
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Juge une réception : skis à moins de 50° du sens de la marche (ou de l'envers), salto bouclé à 60° près. */
export function judge(spin: number, flip: number, air: number): Landing {
  const off = Math.abs(wrap(spin));
  const forward = off < (50 * Math.PI) / 180;
  const backward = Math.PI - off < (50 * Math.PI) / 180;
  const flipOk = Math.abs(wrap(flip)) < (60 * Math.PI) / 180;
  return {
    spin: Math.round(spin / Math.PI) * 180,
    flips: Math.round(flip / (2 * Math.PI)),
    air,
    clean: (forward || backward) && flipOk,
    switch: backward && !forward,
  };
}

function substep(s: Skier, input: Input, dt: number, ground: Ground, gear: Gear): Skier {
  const down = s.fallen > 0;
  const steer = down ? 0 : Math.max(-1, Math.min(1, input.steer || 0));
  const brake = !down && input.brake;
  const push = !down && input.push;
  const jump = !down && !!input.jump;
  let { heading, speed, side, vz, spin, flip, airTime, charge, fallen } = s;
  fallen = Math.max(0, fallen - dt);
  const surface = ground.surface(s.x, s.y);

  if (!s.air) {
    const dirX = Math.sin(heading);
    const dirY = Math.cos(heading);
    // Pente du terrain (montée par mètre vers l'est et vers le nord).
    const d = 2;
    const gx = (ground.height(s.x + d, s.y) - ground.height(s.x - d, s.y)) / (2 * d);
    const gy = (ground.height(s.x, s.y + d) - ground.height(s.x, s.y - d)) / (2 * d);
    const p = gx * dirX + gy * dirY; // dans le sens des skis
    const q = gx * dirY - gy * dirX; // vers la droite
    const k = 1 / Math.sqrt(1 + gx * gx + gy * gy);
    // Virage : on tourne plus vite à petite allure ; une part du virage est coupée (la vitesse
    // suit les skis), le reste fait déraper (et freine, par la neige qui accroche).
    if (steer) {
      const turnRate = gear.turn * Math.max(0.45, Math.min(1, 1.15 - speed / 40));
      const dh = steer * turnRate * dt;
      const carve = brake ? 0 : gear.carve[surface];
      const vx = speed * dirX + side * dirY;
      const vy = speed * dirY - side * dirX;
      heading += dh;
      // Vitesse tournée de la part coupée du virage.
      const rot = dh * carve;
      const rx = vx * Math.cos(rot) + vy * Math.sin(rot);
      const ry = -vx * Math.sin(rot) + vy * Math.cos(rot);
      const nX = Math.sin(heading);
      const nY = Math.cos(heading);
      speed = rx * nX + ry * nY;
      side = rx * nY - ry * nX;
    }
    // La pente pousse dans le sens des skis, et de côté (on glisse vers le bas en traversée).
    let acc = -G * p * k;
    side += -G * q * k * dt;
    if (push && !brake && speed < 7) acc += 2.6 * (1 - speed / 7) + 0.4;
    // Saut : armé tant qu'on tient, parti au relâché.
    if (jump) charge = Math.min(1, charge + dt * 2.5);
    const mu = gear.mu[surface] + (brake ? gear.brake : 0) + (down ? 0.6 : 0);
    let drag = gear.drag[surface] + 0.003 * Math.abs(steer);
    if (push && speed > 7 && !brake) drag *= 0.6;
    if (jump) drag *= 1.1;
    const fric = mu * G * k + drag * speed * speed;
    speed += acc * dt;
    if (speed > 0) speed = Math.max(0, speed - fric * dt);
    // Face à la montée, arrêté : on ne glisse pas en arrière (on reste planté).
    else speed = 0;
    // Les carres accrochent : le dérapage s'éteint (plus vite en freinant).
    const grip = gear.grip[surface] * (brake ? 1.6 : 1) + (down ? 4 : 0);
    side *= Math.exp(-grip * dt);
    if (Math.abs(side) < 0.01) side = 0;
  } else {
    // En l'air : seul l'air freine ; les commandes font tourner (vrille) et basculer (salto).
    spin += steer * SPIN_RATE * dt;
    flip += (push ? 1 : 0) * FLIP_RATE * dt - (brake ? 1 : 0) * FLIP_RATE * dt;
    airTime += dt;
    const v = Math.hypot(speed, side);
    const slow = Math.max(0, 1 - gear.drag.piste * v * dt);
    speed *= slow;
    side *= slow;
  }
  speed = Math.min(speed, MAX_SPEED);

  // Avancée horizontale.
  const dirX = Math.sin(heading);
  const dirY = Math.cos(heading);
  const gx = (ground.height(s.x + 2, s.y) - ground.height(s.x - 2, s.y)) / 4;
  const gy = (ground.height(s.x, s.y + 2) - ground.height(s.x, s.y - 2)) / 4;
  const k = s.air ? 1 : 1 / Math.sqrt(1 + (gx * dirX + gy * dirY) ** 2);
  const vx = (speed * dirX + side * dirY) * k;
  const vy = (speed * dirY - side * dirX) * k;
  const nx = s.x + vx * dt;
  const ny = s.y + vy * dt;
  const base = { heading, speed, side, spin, flip, airTime, charge, fallen, landing: undefined };
  if (!ground.inside(nx, ny)) {
    // Bord de la zone jouable : on s'arrête net.
    return { ...s, ...base, speed: 0, side: 0, vz: 0, z: ground.height(s.x, s.y), air: false, spin: 0, flip: 0 };
  }
  const h = ground.height(nx, ny);
  const fly = s.z + vz * dt - 0.5 * G * dt * dt;
  if (s.air) {
    vz -= G * dt;
    if (fly > h) return { ...base, x: nx, y: ny, z: fly, vz, air: true };
    // Réception.
    const landing = judge(spin, flip, airTime);
    const out: Skier = { ...base, x: nx, y: ny, z: h, vz: 0, air: false, spin: 0, flip: 0, airTime: 0, landing };
    if (!landing.clean) {
      out.fallen = FALL_TIME;
      out.speed *= 0.35;
      out.side = 0;
    } else if (landing.switch) {
      // Reçu à l'envers : on pivote pour repartir dans le bon sens, un peu moins vite.
      out.speed *= 0.85;
    }
    return out;
  }
  const newVz = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, (h - s.z) / dt));
  if (!jump && charge > 0) {
    // Saut ! Plus haut si on s'est bien ramassé.
    const up = gear.pop * (0.55 + 0.45 * charge);
    return { ...base, charge: 0, x: nx, y: ny, z: h + 0.05, vz: Math.max(newVz, 0) + up, air: true, spin: 0, flip: 0, airTime: 0 };
  }
  if (speed > 6 && fly > h && takesOff(ground, nx, ny, vx, vy, h, newVz)) {
    // La neige se dérobe (bosse, rupture de pente) : on décolle.
    return { ...base, x: nx, y: ny, z: h, vz: newVz, air: true, spin: 0, flip: 0, airTime: 0 };
  }
  return { ...base, x: nx, y: ny, z: h, vz: newVz, air: false };
}
