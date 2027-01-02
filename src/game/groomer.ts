/**
 * La dameuse à treuil, en calcul pur : une machine de 13,5 t sur chenilles, qui avance, pivote sur
 * place, pousse la neige avec sa lame, la lisse avec sa fraise, et s'aide d'un câble dans les pentes
 * trop raides pour ses chenilles.
 *
 * Les mesures et les forces sont celles de la fiche d'une vraie dameuse de cette taille (520 ch,
 * lame de 4,6 m, fraise de 5,5 m, 19 km/h, treuil de 4,6 t avec 1 000 m de câble utile).
 */
import { drain, emptyBlade, leave, slideAlong, total } from './bladeLoad';
import { G } from './physics';
import { GROOMED, SPREAD, type GroomMap, type Patch, type SnowPack } from './snowpack';
import { deepest, SINK, slopeUnder, stance } from './stance';
import { cellCenter, cellIndex, heightAt, PISTE, type World } from './world';

/** La machine : longueurs et largeurs (m), poids (kg), puissance (W), vitesses (m/s). */
export const MACHINE = {
  mass: 13490,
  power: 382e3 * 0.62,
  /** Vitesse la plus grande en avant, en arrière, et au treuil. */
  fast: 19 / 3.6,
  back: 14 / 3.6,
  winch: 17 / 3.6,
  /** Demi-longueur des chenilles au sol, et demi-écart entre leurs milieux. */
  contact: 2.1,
  gauge: 1.28,
  track: 0.82,
  /** La lame : distance devant le milieu de la machine, demi-largeur, contenance (m³). */
  blade: { at: 4.35, half: 2.3, holds: 14 },
  /** La fraise : du début à la fin de ce qu'elle travaille, derrière le milieu, et demi-largeur. */
  tiller: { from: -4.5, to: -3.3, half: 2.75 },
  /**
   * L'attache de la fraise (derrière le milieu) : libre, elle y pivote et suit la machine comme une
   * remorque. `arm` : de l'attache à la fraise ; `swing` : l'angle où elle bute, avant de toucher les chenilles.
   */
  hitch: { at: -2.35, arm: 1.75, swing: 0.31 },
  /** Un flap : le volet qui prolonge la fraise de chaque côté (largeur, m). */
  flap: 0.6,
  /** Le treuil : traction la plus forte (N), câble utile (m), distance pour l'accrocher (m). */
  rope: { pull: 45e3, length: 1000, reach: 30 },
} as const;

/** Adhérence des chenilles, selon la neige. */
const GRIP = { piste: 0.62, snow: 0.48, forest: 0.4 };
/** Résistance de la neige sous les chenilles (m/s²), et de la fraise. */
const ROLL = 0.9;
const TILL = 0.75;
/** Poids d'un m³ de neige dans la lame (kg), et son frottement. */
const SNOW_MASS = 340;
const SNOW_DRAG = 0.3;

/** Réglage de la lame (m au-dessus de la piste) : le plus bas, le plus haut, et relevée pour rouler. */
export const BLADE = { low: 0, high: 0.8, up: 1.05, usual: 0.15 };
/** Ce que permettent les vérins : la lame descend un peu sous les chenilles, et monte bien au-dessus (m). */
const TRAVEL = { down: -0.7, up: 1.55 };

/**
 * Comment la lame est tournée. `angle` (radians) : positif, la neige part à droite. `bite`, le gavage
 * (−1 à 1) : penchée vers l'avant elle mord, penchée vers l'arrière elle glisse sur la neige.
 * `left`, `right`, les oreilles (0 à 1) : 0 dans l'alignement de la lame, 1 repliées vers l'avant.
 */
export interface BladeSet {
  angle: number;
  bite: number;
  left: number;
  right: number;
}

/** L'orientation la plus grande (25°), et les oreilles au départ : à peine refermées. */
export const ANGLE = 0.436;
export const EAR = 0.4;
export const straight = (): BladeSet => ({ angle: 0, bite: 0, left: EAR, right: EAR });

/** Le panneau du milieu (demi-largeur), une oreille (longueur), et son repli le plus fort (radians). */
export const PANEL = { mid: 1.45, ear: 0.948, fold: 1.13 };
/** De combien le gavage fait descendre le couteau sous le réglage, ou le laisse remonter (m). */
const DIG = 0.14;
const GLIDE = 0.07;
/** Vitesse des vérins : orientation (rad/s), gavage et oreilles (course par seconde). */
const RAM = { lift: 1.3, angle: 0.42, bite: 1.1, ear: 0.9, flap: 1.4, swing: 0.45 };

export interface Groomer {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Vitesse le long de la machine (m/s, négative en arrière), glissade vers la droite, et rotation (rad/s). */
  speed: number;
  side: number;
  spin: number;
  /** Inclinaisons : nez en l'air, et côté droit en l'air (radians) ; et leur vitesse (rad/s). */
  pitch: number;
  roll: number;
  tip: number;
  sway: number;
  /** Lame au travail ou relevée ; épaisseur de neige qu'elle doit laisser ; sa hauteur au-dessus des chenilles (m). */
  working: boolean;
  keep: number;
  blade: number;
  /** Hauteur du couteau au-dessus de la piste (m), et de combien il remonte sur la neige qu'il ne peut pas prendre. */
  level: number;
  ride: number;
  /** De combien la lame penche pour rester à plat sur la piste (radians, côté droit en l'air). */
  lean: number;
  /** Neige dans la lame (m³) : en tout, et par bandes de gauche à droite (voir `bladeLoad.ts`). */
  load: number;
  snow: number[];
  /** Comment elle est tournée : ce que le conducteur demande, et où en sont les vérins. */
  set: BladeSet;
  now: BladeSet;
  /** Fraise demandée, et vraiment au travail (baissée et en marche avant). */
  tiller: boolean;
  tilling: boolean;
  /** Fraise libre : elle pivote et suit la machine ; sinon, fixe. Son angle (radians, comme un cap par rapport à la machine). */
  free: boolean;
  swing: number;
  /** La neige sous la fraise, par rapport aux chenilles : sa hauteur (m) et sa pente en travers (radians). */
  rear: number;
  cant: number;
  /** Flaps demandés ; où en est chacun (gauche, droite : 0 replié, 1 sorti) ; et ce qui les empêche de sortir. */
  flaps: boolean;
  flap: [number, number];
  pinched: [boolean, boolean];
  /** Chemin parcouru (m) : fait tourner les chenilles et avancer les traces. */
  odo: number;
  /** Chemin parcouru depuis le dernier coup de lame et de fraise (m). */
  step: number;
  /**
   * Le câble : son ancrage, sa longueur sortie (m) et sa traction (N). S'il contourne un obstacle, il
   * tire depuis là (`via`), et `used` mètres sont déjà pris entre l'ancrage et ce point.
   */
  rope?: { x: number; y: number; z: number; name: string; out: number; pull: number; via?: { x: number; y: number; z: number }; used?: number };
  /** Elle patine ou glisse, faute d'adhérence. */
  slipping: boolean;
  /** Pente sous la machine, dans son axe et en travers (vraie pente, en m par m). */
  slope: number;
  tilt: number;
  /** Un obstacle ou une marche l'arrête. */
  blocked: boolean;
  /** Mode simple : elle s'aide (voir `assist`). */
  easy?: boolean;
}

/**
 * Ce que le conducteur demande : avancer (−1 à 1), tourner (−1 à 1, à droite), monter ou descendre la
 * lame ; et, tant qu'il tient la commande, l'orienter (à droite), la gaver, refermer chaque oreille.
 */
export interface Drive {
  go: number;
  turn: number;
  lift: number;
  angle?: number;
  bite?: number;
  earLeft?: number;
  earRight?: number;
  /** Vitesse à tenir (m/s, négative en arrière), au lieu de `go` : celle du curseur. */
  speed?: number;
}

export interface GroomGround {
  /** Altitude de ce qui porte la machine (neige à travailler et bosses comprises). */
  height(x: number, y: number): number;
  /** L'épaisseur de neige à travailler, comprise dans cette altitude (m). */
  snow(x: number, y: number): number;
  surface(x: number, y: number): 'piste' | 'snow' | 'forest';
  inside(x: number, y: number): boolean;
  /** De combien les pentes du jeu sont accentuées. */
  relief: number;
}

/** Le départ des dameuses : en haut du Baby (à défaut, d'une autre remontée, ou d'une piste). */
export function depot<T extends { label: string; type: string }>(deps: T[]): T | undefined {
  const baby = deps.filter((d) => /\bbaby\b/i.test(d.label));
  return baby.find((d) => d.type === 'lift') ?? baby[0] ?? deps.find((d) => d.type === 'lift') ?? deps[0];
}

export function startGroomer(x: number, y: number, heading: number, g: GroomGround): Groomer {
  const s: Groomer = {
    x,
    y,
    z: g.height(x, y),
    heading,
    speed: 0,
    side: 0,
    spin: 0,
    pitch: 0,
    roll: 0,
    tip: 0,
    sway: 0,
    working: false,
    keep: BLADE.usual,
    blade: BLADE.up,
    level: BLADE.up,
    ride: 0,
    lean: 0,
    load: 0,
    snow: emptyBlade(),
    set: straight(),
    now: straight(),
    tiller: true,
    tilling: false,
    free: false,
    swing: 0,
    rear: 0,
    cant: 0,
    flaps: true,
    flap: [0, 0],
    pinched: [false, false],
    odo: 0,
    step: 0,
    slipping: false,
    slope: 0,
    tilt: 0,
    blocked: false,
  };
  const p = stance(s, g.height);
  Object.assign(s, { z: p.z, pitch: Math.atan(p.along), roll: Math.atan(p.right) });
  lean(s, g);
  tools(s, 1, g);
  return s;
}

/** Un point de la machine (en avant, à droite, en m) dans le repère du jeu. */
export function spot(s: { x: number; y: number; heading: number }, along: number, right = 0): [number, number] {
  const [sn, c] = [Math.sin(s.heading), Math.cos(s.heading)];
  return [s.x + along * sn + right * c, s.y + along * c - right * sn];
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** L'adhérence des chenilles, là où elles sont. */
const gripOf = (s: Groomer, g: GroomGround): number => GRIP[g.surface(s.x, s.y)] * (s.easy ? EASY.grip : 1);

/**
 * La pente qui retient ou entraîne la machine. Sur un tas, les barrettes mordent dans la neige meuble :
 * elle y monte mieux que sur une piste aussi raide.
 */
const HEAP = 0.4;
function lean(s: Groomer, g: GroomGround): void {
  const under = slopeUnder(s, (x, y) => g.height(x, y) - g.snow(x, y));
  s.slope = (under.along + (Math.tan(s.pitch) - under.along) * HEAP) / g.relief;
  s.tilt = (under.right + (Math.tan(s.roll) - under.right) * HEAP) / g.relief;
}

/** Une marche plus haute que cela devant les chenilles, en dur, arrête la machine (m). */
const STEP_UP = 0.95;

/** Avance la machine de `dt` secondes (sans toucher à la neige : voir `work`). */
export function drive(s: Groomer, inp: Drive, dt: number, g: GroomGround): void {
  for (let left = dt; left > 1e-6; left -= 1 / 60) driveStep(s, inp, Math.min(left, 1 / 60), g);
}

function driveStep(s: Groomer, inp: Drive, dt: number, g: GroomGround): void {
  // La lame monte et descend ; sa hauteur de travail se règle.
  if (inp.lift) {
    s.keep = clamp(s.keep + inp.lift * 0.32 * dt, BLADE.low, BLADE.high);
    if (inp.lift < 0) s.working = true;
  }
  const { set, now } = s;
  if (inp.angle) set.angle = clamp(set.angle + inp.angle * RAM.angle * dt, -ANGLE, ANGLE);
  if (inp.bite) set.bite = clamp(set.bite + inp.bite * RAM.bite * dt, -1, 1);
  if (inp.earLeft) set.left = clamp(set.left + inp.earLeft * RAM.ear * dt, 0, 1);
  if (inp.earRight) set.right = clamp(set.right + inp.earRight * RAM.ear * dt, 0, 1);
  for (const [k, v] of [['angle', RAM.angle], ['bite', RAM.bite], ['left', RAM.ear], ['right', RAM.ear]] as const) now[k] += clamp(set[k] - now[k], -v * dt, v * dt);

  // Les flaps sortent avec la fraise, et se replient quand elle se lève ou qu'un obstacle les touche.
  const out = s.flaps && s.tiller && s.speed > -0.05;
  for (const i of [0, 1] as const) s.flap[i] = clamp(s.flap[i] + (out && !s.pinched[i] ? RAM.flap : -RAM.flap * 2) * dt, 0, 1);

  // Les forces, dans l'axe de la machine et vers sa droite, par kilo.
  const n = 1 / Math.hypot(1, s.slope, s.tilt);
  const grip = gripOf(s, g) * G * n;
  const back = (inp.speed ?? inp.go) < 0;
  const top = s.rope ? MACHINE.winch : back ? MACHINE.back : MACHINE.fast;
  const go = inp.speed === undefined ? inp.go : clamp(inp.speed / top, -1, 1);
  let along = -G * s.slope * n;
  let right = -G * s.tilt * n;
  if (s.rope) {
    const from = s.rope.via ?? s.rope;
    const [dx, dy, dz] = [from.x - s.x, from.y - s.y, (from.z - s.z) / g.relief];
    const d = Math.hypot(dx, dy, dz) || 1;
    s.rope.out = (s.rope.used ?? 0) + Math.hypot(dx, dy);
    const [sn, c] = [Math.sin(s.heading), Math.cos(s.heading)];
    const ua = (dx * sn + dy * c) / d;
    const ub = (dx * c - dy * sn) / d;
    // Le treuil tire de lui-même juste ce qu'il faut pour porter la machine, et l'aide à monter.
    const hold = -(along * ua + right * ub) + (go * ua > 0 ? 1.1 : 0.1);
    const pull = clamp(hold, 0.12, MACHINE.rope.pull / MACHINE.mass);
    s.rope.pull = pull * MACHINE.mass;
    along += pull * ua;
    right += pull * ub;
  }

  // Ce que les chenilles peuvent encore donner dans l'axe, une fois la machine tenue en travers.
  const sideways = Math.min(Math.abs(right), grip);
  const hold = Math.sqrt(Math.max(0, grip * grip - sideways * sideways));
  const push = ((s.load * SNOW_MASS * G) / MACHINE.mass) * (s.easy ? EASY.weight : 1);
  // Gavée, la lame s'accroche à la neige : il faut pousser plus fort.
  const gorge = Math.max(0, now.bite);
  const drag = ROLL + (s.tilling ? TILL : 0) + (s.speed > 0 ? push * SNOW_DRAG * (1 + 0.35 * gorge) + (pushing(s) ? 0.35 * gorge : 0) : 0) + 0.02 * s.speed * s.speed;
  // De travers, la neige qui file d'un côté repousse la machine de l'autre.
  if (s.speed > 0.1) right -= push * 0.3 * Math.sin(now.angle);
  if (s.speed > 0) along -= push * s.slope;
  const want = go * top;
  const wish = clamp((want - s.speed) / 0.35, -3.2, 1.7);
  const against = Math.abs(s.speed) > 0.05 ? Math.sign(s.speed) * drag : 0;
  let force = wish - along + against;
  // La puissance du moteur borne la poussée ; les chenilles, l'adhérence.
  const most = Math.min(hold, MACHINE.power / MACHINE.mass / Math.max(0.6, Math.abs(s.speed)));
  if (force * s.speed >= 0 || Math.abs(s.speed) < 0.1) force = clamp(force, -most, most);
  else force = clamp(force, -hold, hold);
  const acc = force + along - against;
  const before = s.speed;
  s.speed += acc * dt;
  // À l'arrêt, la machine reste où elle est tant que ses chenilles la tiennent.
  if (!go && Math.abs(along) <= hold && before * s.speed <= 0) s.speed = 0;
  // En travers : elle ne glisse que si la pente est plus forte que ses crampons.
  const over = Math.abs(right) - grip * 0.92;
  if (over > 0) s.side += Math.sign(right) * over * dt;
  else s.side -= clamp(s.side, -4 * dt, 4 * dt);
  s.side = clamp(s.side, -5, 5);
  s.speed = clamp(s.speed, -9, 9);
  s.slipping = Math.abs(along) > hold + 0.02 || over > 0.02 || (go !== 0 && go * s.speed < 0.3 && hold < drag + 0.05 - go * along);

  // Pivoter : sur place, une chenille avance et l'autre recule.
  const rate = 0.72 - 0.4 * Math.min(1, Math.abs(s.speed) / MACHINE.fast);
  s.spin += clamp(inp.turn * rate - s.spin, -2.2 * dt, 2.2 * dt);
  s.heading += s.spin * dt;

  const [nx, ny] = spot(s, s.speed * dt, s.side * dt);
  s.blocked = false;
  // Une marche nette (la lèvre d'un kick prise à l'envers) arrête la machine.
  const dir = Math.sign(s.speed);
  const front = dir * (MACHINE.contact + 0.45);
  const hard = (x: number, y: number) => g.height(x, y) - g.snow(x, y);
  const wall = dir !== 0 && [-1, 1].some((k) => hard(...spot({ x: nx, y: ny, heading: s.heading }, front, k * MACHINE.gauge)) - hard(...spot(s, front - dir * 0.8, k * MACHINE.gauge)) > STEP_UP);
  const from = s.rope?.via ?? s.rope;
  const rope = s.rope && from && (s.rope.used ?? 0) + Math.hypot(nx - from.x, ny - from.y);
  if (wall || !g.inside(nx, ny) || (rope && rope > MACHINE.rope.length && rope > s.rope!.out)) {
    s.speed = s.side = 0;
    s.blocked = true;
  } else {
    s.x = nx;
    s.y = ny;
    s.odo += s.speed * dt;
    s.step += s.speed * dt;
    // Elle avance dans son propre plan.
    s.z += (Math.tan(s.pitch) * s.speed + Math.tan(s.roll) * s.side) * dt;
  }

  // Le châssis se pose sur la neige, et bascule sans à-coup : 13 tonnes ont de l'élan.
  const p = stance(s, g.height);
  s.z += (p.z - s.z) * (1 - Math.exp(-dt * 14));
  s.tip += (TIPPING * TIPPING * (Math.atan(p.along) - s.pitch) - 2 * TIPPING * s.tip) * dt;
  s.sway += (TIPPING * TIPPING * (Math.atan(p.right) - s.roll) - 2 * TIPPING * s.sway) * dt;
  s.tip = clamp(s.tip, -SWING, SWING);
  s.sway = clamp(s.sway, -SWING, SWING);
  s.pitch += s.tip * dt;
  s.roll += s.sway * dt;
  // Jamais sous la neige : ce qui dépasse encore la soulève.
  const deep = deepest({ z: s.z, along: Math.tan(s.pitch), right: Math.tan(s.roll) });
  if (deep > SINK) s.z += deep - SINK;
  lean(s, g);
  trail(s, dt);
  tools(s, dt, g);
}

/** Vivacité du basculement (rad/s). */
const TIPPING = 7;
/** Le plus vite qu'elle bascule, en passant un sommet (rad/s). */
const SWING = 0.8;

/**
 * La fraise libre : tenue par l'attache, elle est tirée comme une remorque et passe là où la machine
 * vient de passer. Fixe, relevée ou en marche arrière, elle revient dans l'axe.
 */
function trail(s: Groomer, dt: number): void {
  const { at, arm, swing } = MACHINE.hitch;
  if (s.free && s.tiller && s.speed > -0.05) {
    const pull = (-s.speed * Math.sin(s.swing) + (s.side + at * s.spin) * Math.cos(s.swing)) / arm;
    s.swing = clamp(s.swing + (pull - s.spin) * dt, -swing, swing);
  } else s.swing -= clamp(s.swing, -RAM.swing * dt, RAM.swing * dt);
}

/** La lame et la fraise, par rapport à la neige : les vérins les tiennent à leur hauteur quand la machine monte ou bascule. */
function tools(s: Groomer, dt: number, g: GroomGround): void {
  const [along, right] = [Math.tan(s.pitch), Math.tan(s.roll)];
  const [bx, by] = spot(s, MACHINE.blade.at);
  const plane = s.z + along * MACHINE.blade.at;
  const hard = (x: number, y: number) => g.height(x, y) - g.snow(x, y);
  const base = hard(bx, by);
  if (s.working) {
    // Au travail, elle vise une hauteur au-dessus de la piste, même si la machine cabre.
    const to = s.keep - DIG * Math.max(0, s.now.bite) + GLIDE * Math.max(0, -s.now.bite) + s.ride;
    const rate = (RAM.lift + Math.abs(s.speed) * DROP) * dt;
    s.level += clamp(to - s.level, -rate, rate);
    s.blade = clamp(s.level + base - plane, TRAVEL.down, TRAVEL.up);
  } else {
    // Relevée, elle passe au-dessus de ce qui est devant, tant que les vérins le permettent.
    let top = -Infinity;
    for (const k of [-1.7, 0, 1.7]) for (const a of [0, 0.7]) top = Math.max(top, g.height(...spot(s, MACHINE.blade.at + a, k)) - plane - along * a - right * k);
    s.blade += clamp(clamp(top + 0.15, BLADE.up, TRAVEL.up) - s.blade, -RAM.lift * dt, RAM.lift * dt);
    s.ride = 0;
  }
  s.level = s.blade + plane - base;
  // À plat sur la piste, tant que son vérin le permet.
  const flat = (hard(...spot(s, MACHINE.blade.at, 1.8)) - hard(...spot(s, MACHINE.blade.at, -1.8))) / 3.6;
  s.lean = clamp(Math.atan(flat) - s.roll, -0.2, 0.2);
  // La fraise flotte sur la neige derrière la machine.
  const { at, arm } = MACHINE.hitch;
  const [hx, hy] = spot(s, at);
  const tail = { x: hx, y: hy, heading: s.heading + s.swing };
  const [sn, c] = [Math.sin(s.swing), Math.cos(s.swing)];
  const under = [-2.4, -1.2, 0, 1.2, 2.4].map((k) => g.height(...spot(tail, -arm, k)) - s.z - along * (at - arm * c - k * sn) - right * (k * c - arm * sn));
  const mean = under.reduce((t, h) => t + h, 0) / 5;
  const cross = (2 * (under[4] - under[0]) + under[3] - under[1]) / 12;
  const over = Math.max(...under.map((h, i) => h - mean - cross * (i - 2) * 1.2));
  const ease = 1 - Math.exp(-dt * 12);
  s.rear += (clamp(mean + Math.max(0, over - SINK), -0.5, 0.75) - s.rear) * ease;
  s.cant += (clamp(Math.atan(cross), -0.22, 0.22) - s.cant) * ease;
}

/**
 * Mode simple, plus facile qu'en vrai : les chenilles tiennent mieux (on se passe du treuil presque
 * partout), la neige poussée pèse moins, la lame en garde davantage et la tasse (`pack` : la part de
 * volume qui reste). `keep` : l'épaisseur laissée, lame vide, et lame pleine (m).
 */
const EASY = { grip: 1.7, weight: 0.4, holds: 2.2, pack: 0.45, keep: [0.12, 0.36] };
/** Un tas est étalé sous cette épaisseur de neige (m) ; le mode simple est moins exigeant. */
export const flatUnder = (s: Groomer): number => (s.easy ? 0.65 : SPREAD);

/**
 * Mode simple : la machine s'occupe de la lame et de la fraise. `on` : on dame ; sinon on roule, tout
 * relevé. Plus la lame est chargée, plus elle laisse une couche épaisse : le tas s'étale tout seul.
 */
export function assist(s: Groomer, on: boolean): void {
  s.easy = true;
  s.set = { angle: 0, bite: 0, left: 0.7, right: 0.7 };
  s.flaps = s.free = true;
  s.tiller = on;
  s.working = on && s.speed > -0.1;
  const full = clamp((s.load / holdsOf(s.now, s.easy) - 0.35) / 0.55, 0, 1);
  s.keep = EASY.keep[0] + (EASY.keep[1] - EASY.keep[0]) * full;
}

/** La lame est descendue pour pousser la neige. */
export const pushing = (s: Groomer): boolean => s.working;

/** Longueur (m) entre deux coups de lame et de fraise. */
const BITE = 0.25;

/** Demi-largeur de la lame d'un côté (m) : ouverte, l'oreille l'élargit. */
export const reachOf = (ear: number): number => PANEL.mid + PANEL.ear * Math.cos(ear * PANEL.fold);
/** Ce que la lame peut garder devant elle (m³) : plus avec les oreilles refermées, ou penchée en arrière. */
export const holdsOf = (b: BladeSet, easy = false): number => MACHINE.blade.holds * (easy ? EASY.holds : 1) * (0.8 + 0.25 * (b.left + b.right)) * (1 + 0.15 * Math.max(0, -b.bite));
/** Un point de la lame : `k` m à droite de son milieu et `a` m devant elle, une fois orientée. */
function onBlade(s: Groomer, a: number, k: number): [number, number] {
  const [x, y] = spot(s, MACHINE.blade.at);
  return spot({ x, y, heading: s.heading + s.now.angle }, a, k);
}

/** Là où la lame touche la neige. */
export function bladePatch(s: Groomer): Patch {
  const [l, r] = [reachOf(s.now.left), reachOf(s.now.right)];
  const [x, y] = onBlade(s, 0, (r - l) / 2);
  return { x, y, dir: s.heading + s.now.angle, a0: -0.3, a1: 0.4, half: (l + r) / 2 };
}

/**
 * La part de la neige qui s'échappe d'un côté (`k` : −1 à gauche, 1 à droite) à chaque coup de lame.
 * Droite et oreilles fermées, elle garde tout ; orientée, elle la jette en cordon du côté qui recule.
 */
function leak(b: BladeSet, k: number): number {
  const ear = k < 0 ? b.left : b.right;
  return 0.02 * Math.max(0, 1 - ear / EAR) + 0.24 * Math.max(0, k * Math.sin(b.angle)) * (1 - 0.95 * ear);
}
/** Ce que la fraise travaille, un peu plus large du côté où le flap est sorti ; libre, elle pivote sur son attache. */
export function tillerPatch(s: Groomer): Patch {
  const { from, to, half } = MACHINE.tiller;
  const { at } = MACHINE.hitch;
  const [l, r] = s.flap.map((v) => (v > 0.85 ? MACHINE.flap : 0));
  const [hx, hy] = spot(s, at);
  const dir = s.heading + s.swing;
  const [x, y] = spot({ x: hx, y: hy, heading: dir }, -at, (r - l) / 2);
  return { x, y, dir, a0: from, a1: to, half: half + (l + r) / 2 };
}

/** La neige que porte la lame, prise comme volume : en mode simple, elle est tassée. */
export const packed = (s: Groomer): number => (s.easy ? EASY.holds : 1);

/** Laisse devant la lame une partie de ce qu'elle porte (m³). */
function unload(s: Groomer, v: number, pack: SnowPack): void {
  leave(s.snow, v, { ...bladePatch(s) }, pack);
  s.load = total(s.snow);
  if (s.load < 0.02) {
    s.load = 0;
    s.snow.fill(0);
  }
}

/** La machine couvre ce point : la neige ne s'y éboule pas. */
export function covers(s: { x: number; y: number; heading: number }): (x: number, y: number) => boolean {
  const [sn, c] = [Math.sin(s.heading), Math.cos(s.heading)];
  return (x, y) => {
    const [dx, dy] = [x - s.x, y - s.y];
    return Math.abs(dx * sn + dy * c) < 2.7 && Math.abs(dx * c - dy * sn) < 2.15;
  };
}

/** Trop pleine, la lame remonte sur la neige qu'elle ne peut plus prendre : de tant de mètres par mètre, et redescend. */
const CLIMB = 0.55;
const DROP = 0.8;
/** Part de la contenance où elle commence à remonter ; la couche qu'elle écarte quand même sur les côtés, et la tranche la plus haute qu'elle pousse (m). */
const FULL = 0.7;
const LAYER = 0.45;
const SLICE = 1.3;

/** Ce que la machine vient de faire à la neige (pour la poudre soulevée). */
export interface Work {
  /** Neige prise ou poussée, et mètres fraisés. */
  pushed: number;
  tilled: number;
}

/** Lame relevée, au pied d'un tas trop haut pour elle : elle en rabote le dessus et le pousse en avant. */
function shave(s: Groomer, at: Groomer, pack: SnowPack): number {
  const p = { ...bladePatch(at), a0: 0, a1: 0.5 };
  if (pack.over(p, s.level) < 0.01) return 0;
  const top = emptyBlade();
  pack.scrape(p, s.level, top);
  const v = total(top);
  pack.drop({ ...p, a0: 0.5, a1: 2.2 }, v);
  return v;
}

/** Travaille la neige sur le chemin parcouru depuis la dernière fois. */
export function work(s: Groomer, pack: SnowPack, map: GroomMap): Work {
  const out: Work = { pushed: 0, tilled: 0 };
  s.tilling = s.tiller && s.speed > 0.15;
  if (s.load > 0) {
    // En reculant, la neige reste où elle est ; lame qui se lève, elle coule dessous peu à peu.
    const held = s.speed < -0.05 ? 0 : s.working ? Infinity : holdsOf(s.now, s.easy) * clamp(1 - (s.blade - 0.2) / (BLADE.up - 0.3), 0, 1);
    if (s.load > held) unload(s, s.load - held, pack);
  }
  while (Math.abs(s.step) >= BITE) {
    const dir = Math.sign(s.step);
    s.step -= dir * BITE;
    // Les morceaux de chemin en retard : la machine y était un peu avant.
    const [x, y] = spot(s, -s.step);
    const at = { ...s, x, y };
    if (dir > 0 && pushing(s)) {
      const had = s.load;
      const p = bladePatch(at);
      const b = s.now;
      const room = holdsOf(b, s.easy);
      // Presque pleine, ou devant une tranche trop haute : elle remonte dessus au lieu de passer au travers.
      const ahead: Patch = { ...p, a0: 0.1, a1: 0.9 };
      const want = s.level - s.ride;
      const thick = pack.over(ahead, want);
      const full = clamp((had / room - FULL) / (1 - FULL), 0, 1);
      const rise = Math.max((thick - LAYER) * full, thick - SLICE);
      s.ride = Math.max(0, s.ride + clamp(rise - s.ride, -DROP * BITE, CLIMB * BITE));
      // Penchée en arrière, elle ne prend qu'un peu de neige à chaque coup, et passe sur le reste.
      pack.scrape(p, s.level, s.snow, b.bite < 0 ? 0.45 + 0.37 * b.bite : Infinity, s.easy ? EASY.pack : 1);
      const lean = Math.sin(b.angle) / Math.sin(ANGLE);
      slideAlong(s.snow, lean);
      const load = total(s.snow);
      out.pushed += Math.abs(load - had);
      // Ce qui s'échappe sur les côtés : en cordon du côté de l'orientation ; trop pleine, elle déborde.
      const extra = Math.max(0, load - room);
      let gone = 0;
      for (const k of [-1, 1]) {
        const v = (load - extra) * leak(b, k) + (extra * (1 + 0.9 * k * lean)) / 2;
        if (v <= 1e-6) continue;
        const [cx, cy] = onBlade(at, 0.2, k * (reachOf(k < 0 ? b.left : b.right) + 0.6));
        const off = drain(s.snow, k, v);
        pack.drop({ x: cx, y: cy, dir: p.dir, a0: -0.55, a1: 0.65, half: 0.6 }, off);
        gone += off;
      }
      s.load = total(s.snow);
      // Le mur coupé par la lame s'éboule, et les cordons aussi.
      pack.settle({ ...p, a0: p.a0 - (gone > 0.05 ? 1.4 : 0.5), a1: p.a1 + 2, half: p.half + 1.8 }, 1);
    } else if (dir > 0) out.pushed += shave(s, at, pack);
    for (const k of [-1, 1]) {
      const [cx, cy] = spot(at, 0, k * MACHINE.gauge);
      const p: Patch = { x: cx, y: cy, dir: s.heading, a0: -MACHINE.contact - 0.2, a1: -MACHINE.contact + 0.5, half: MACHINE.track };
      // Par mètre de travers depuis le milieu de la machine : les deux chenilles ont leur place.
      pack.press(p, s.odo);
      if (!s.tilling) map.paint(p, false);
    }
    if (dir > 0 && s.tilling) {
      const p = tillerPatch(at);
      const wide = p.half / MACHINE.tiller.half;
      const [low, high] = pack.till(p, s.odo, wide > 1 ? 0.9 / wide : 1);
      out.tilled += BITE;
      // Une bosse ou un creux sous la fraise : ce n'est pas encore plat.
      map.paint(p, high - low < 0.4 && low > -0.2 && high < 0.7);
    }
  }
  return out;
}

/** La neige sous ce point est-elle damée de frais ? */
export const isGroomed = (pack: SnowPack, x: number, y: number): boolean => pack.stateAt(x, y) === GROOMED;

// ---------- Les ancrages du treuil ----------

export interface Anchor {
  x: number;
  y: number;
  /** Altitude de l'anneau (m). */
  z: number;
  /** La piste où il est. */
  name: string;
  /** Surface raide qu'il dessert (m²) ; 0 pour un ancrage du plan. */
  serves: number;
  /** Un ancrage du plan : son numéro, et la remarque notée avec lui. */
  num?: string;
  note?: string;
}

/** Une pente est « forte » à partir de là (vraie pente, m par m). */
export const STEEP = 0.36;

/** Son nom : « Ancrage 12 », ou « Ancrage du treuil » quand il n'a pas de numéro. */
export const anchorName = (a: Anchor): string => (!a.num ? 'Ancrage du treuil' : /^\d/.test(a.num) ? `Ancrage ${a.num}` : a.num);

/** La piste où se trouve un point, ou la plus proche à moins de 40 m. */
function pisteNear(w: World, x: number, y: number): string {
  for (let d = 0; d <= 40; d += 5)
    for (let k = 0; k < (d ? 12 : 1); k++) {
      const i = cellIndex(w, x + Math.sin((k * Math.PI) / 6) * d, y + Math.cos((k * Math.PI) / 6) * d);
      if (i >= 0 && w.surf[i] === PISTE && w.piste[i]) return w.pistes[w.piste[i] - 1].name;
    }
  return '';
}

/** Les vrais ancrages, placés sur le plan dans l'Éditeur ; à défaut, ceux que le relief suggère. */
export const anchorsOf = (w: World): Anchor[] =>
  !w.guessAnchors ? w.anchors.map(({ x, y, num, note }) => ({ x, y, z: heightAt(w, x, y) + 0.9, name: pisteNear(w, x, y), serves: 0, ...(num ? { num } : {}), ...(note ? { note } : {}) })) : likelyAnchors(w);

/**
 * Sans ancrage sur le plan : au-dessus de chaque passage raide d'une piste, là où la pente se calme. De chaque
 * case trop raide, on remonte la pente jusqu'au replat ; les arrivées proches font un ancrage.
 */
function likelyAnchors(w: World): Anchor[] {
  const { cols, rows, cell } = w;
  const e = Math.max(1, Math.round(8 / cell));
  const slope = (c: number, r: number): [number, number, number] => {
    const at = (i: number, j: number) => w.h[clamp(j, 0, rows - 1) * cols + clamp(i, 0, cols - 1)];
    const gx = (at(c + e, r) - at(c - e, r)) / (2 * e * cell * w.relief);
    const gy = (at(c, r - e) - at(c, r + e)) / (2 * e * cell * w.relief);
    return [gx, gy, Math.hypot(gx, gy)];
  };
  const on = (c: number, r: number) => c > 0 && r > 0 && c < cols - 1 && r < rows - 1 && w.piste[r * cols + c] > 0 && w.surf[r * cols + c] === PISTE;
  const ends: { x: number; y: number; n: number; piste: number }[] = [];
  const near = 45;
  const every = Math.max(1, Math.round(10 / cell));
  for (let r = every; r < rows - every; r += every)
    for (let c = every; c < cols - every; c += every) {
      if (!on(c, r)) continue;
      if (slope(c, r)[2] < STEEP) continue;
      let [fc, fr] = [c, r];
      let calm = 0;
      let last: [number, number] = [c, r];
      for (let k = 0; k < 120; k++) {
        const [gx, gy, g] = slope(Math.round(fc), Math.round(fr));
        if (g < 0.24) {
          if (++calm > 2) break;
        } else calm = 0;
        const step = (6 / cell) / Math.max(g, 1e-4);
        const [nc, nr] = [fc + gx * step, fr - gy * step];
        if (!on(Math.round(nc), Math.round(nr))) break;
        [fc, fr] = [nc, nr];
        last = [Math.round(fc), Math.round(fr)];
        if (g < 0.02) break;
      }
      const [x, y] = cellCenter(w, last[0], last[1]);
      const had = ends.find((o) => Math.hypot(o.x - x, o.y - y) < near);
      if (had) {
        had.x += (x - had.x) / (had.n + 1);
        had.y += (y - had.y) / (had.n + 1);
        had.n++;
      } else ends.push({ x, y, n: 1, piste: w.piste[last[1] * cols + last[0]] });
    }
  const area = (every * cell) ** 2;
  const out: Anchor[] = [];
  for (const o of ends.sort((a, b) => b.n - a.n)) {
    if (o.n * area < 900 || out.some((a) => Math.hypot(a.x - o.x, a.y - o.y) < 60)) continue;
    out.push({ x: o.x, y: o.y, z: heightAt(w, o.x, o.y) + 0.9, name: w.pistes[o.piste - 1]?.name ?? '', serves: o.n * area });
  }
  return out;
}

/** L'ancrage le plus proche, et sa distance (m). */
export function nearestAnchor(list: Anchor[], x: number, y: number): { a: Anchor; d: number } | undefined {
  let best: { a: Anchor; d: number } | undefined;
  for (const a of list) {
    const d = Math.hypot(a.x - x, a.y - y);
    if (!best || d < best.d) best = { a, d };
  }
  return best;
}

/** Accroche le câble (à 30 m au plus de l'ancrage, machine arrêtée). */
export function hook(s: Groomer, a: Anchor): boolean {
  const d = Math.hypot(a.x - s.x, a.y - s.y);
  if (d > MACHINE.rope.reach || Math.abs(s.speed) > 1) return false;
  s.rope = { x: a.x, y: a.y, z: a.z, name: a.name, out: d, pull: 0 };
  return true;
}

/** Les chenilles suffisent-elles à tenir ici sans câble ? */
export function holds(s: Groomer, g: GroomGround): boolean {
  const n = 1 / Math.hypot(1, s.slope, s.tilt);
  return Math.hypot(s.slope, s.tilt) * n * G < gripOf(s, g) * G * n * 0.92;
}
