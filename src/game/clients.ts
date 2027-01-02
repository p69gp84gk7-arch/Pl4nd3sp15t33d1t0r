/**
 * Les clients de la station, en calcul pur : ils descendent les pistes en enchaînant leurs virages,
 * chacun à son niveau, jusqu'au bas d'une remontée. Ils évitent les pylônes, s'évitent entre eux et
 * contournent un skieur arrêté. Touchés, ils tombent, glissent un peu, puis se relèvent.
 *
 * On ne fait vivre que ceux qui sont autour du joueur : un client trop loin est remis ailleurs, hors
 * de sa vue.
 *
 * Positions en mètres : x vers l'est, y vers le nord. Directions en radians, 0 = nord.
 */
import { wrap } from './physics';
import { cellCenter, cellIndex, heightAt, inRing, PISTE, type World } from './world';

const NONE = 255;
/** Les huit voisines d'une case (colonne, ligne). */
const AROUND = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;
/** Montée (sans unité) qu'on ne fait pas suivre à un client. */
const CLIMB = 0.06;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/**
 * Par où descendre : pour chaque case de piste, la case suivante vers le bas de la remontée la plus
 * proche (ou, s'il n'y en a pas plus bas, vers le bas de la piste), la distance qui reste, et la
 * place qu'il y a jusqu'au bord.
 */
/** Ce qui est en dur au milieu d'une piste (gare, module d'un snowpark) : son milieu, jusqu'où regarder (m), et ce qu'il couvre. */
export interface Blocked {
  x: number;
  y: number;
  r: number;
  inside: (x: number, y: number) => boolean;
}

export class Ways {
  private next: Uint8Array;
  private left: Uint16Array;
  private side: Uint8Array;

  constructor(
    private w: World,
    blocked: Blocked[] = [],
  ) {
    const { cols, rows, cell, h } = w;
    const n = cols * rows;
    const open = new Uint8Array(n);
    const fun = w.pistes.map((p) => p.kind.startsWith('fun:'));
    // Une marge au bord du terrain de jeu.
    for (let r = 3; r < rows - 3; r++)
      for (let c = 3; c < cols - 3; c++) {
        const i = r * cols + c;
        if (w.surf[i] !== PISTE || (w.piste[i] && fun[w.piste[i] - 1])) continue;
        open[i] = 1;
      }
    /** Ferme les cases dont le milieu est dans ce rectangle, si `inside` le dit. */
    const close = (x0: number, y0: number, x1: number, y1: number, inside: (x: number, y: number) => boolean) => {
      const [c0, c1] = [x0, x1].map((x) => clamp(Math.floor((x - w.west) / cell), 0, cols - 1));
      const [r0, r1] = [y1, y0].map((y) => clamp(Math.floor((w.north - y) / cell), 0, rows - 1));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (open[r * cols + c] && inside(...cellCenter(w, c, r))) open[r * cols + c] = 0;
    };
    for (const { ring } of w.buildings) {
      const [xs, ys] = [ring.map((p) => p[0]), ring.map((p) => p[1])];
      close(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), (x, y) => inRing(ring, x, y));
    }
    for (const o of blocked) close(o.x - o.r, o.y - o.r, o.x + o.r, o.y + o.r, o.inside);
    for (const f of w.fences)
      for (let k = 1; k < f.pts.length; k++) {
        const [a, b] = [f.pts[k - 1], f.pts[k]];
        const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell * 0.5)) || 1;
        for (let t = 0; t <= steps; t++) {
          const i = cellIndex(w, a[0] + ((b[0] - a[0]) * t) / steps, a[1] + ((b[1] - a[1]) * t) / steps);
          if (i >= 0) open[i] = 0;
        }
      }

    // Distance au bord, en deux passages.
    const edge = new Float32Array(n);
    const wide = cell * Math.SQRT2;
    /** La voisine d'à côté, puis les trois de la ligne d'avant (`way` : sens du passage). */
    const near = (i: number, way: number) => {
      const row = i - cols * way;
      edge[i] = Math.min(edge[i], edge[i - way] + cell, edge[row] + cell, edge[row - 1] + wide, edge[row + 1] + wide);
    };
    for (let i = 0; i < n; i++) edge[i] = open[i] ? 1e6 : 0;
    for (let i = 0; i < n; i++) if (open[i]) near(i, 1);
    for (let i = n - 1; i >= 0; i--) if (open[i]) near(i, -1);
    this.side = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (open[i]) this.side[i] = Math.min(255, Math.max(1, Math.round((edge[i] - cell / 2) * 4)));

    // Le chemin le plus court vers le bas, sans remonter, et plutôt au milieu de la piste.
    const cost = new Float32Array(n).fill(Infinity);
    const length = new Float32Array(n);
    this.next = new Uint8Array(n).fill(NONE);
    const heap = new Heap();
    const steps = AROUND.map(([dc, dr]) => dr * cols + dc);
    /** Les cases qui ont déjà leur chemin : un petit creux trouvé plus tard ne les détourne pas. */
    const settled = new Uint8Array(n);
    const spread = () => {
      const reached: number[] = [];
      for (let i = heap.pop(cost); i >= 0; i = heap.pop(cost)) {
        reached.push(i);
        for (let d = 0; d < 8; d++) {
          const j = i + steps[d];
          if (!open[j] || settled[j]) continue;
          const len = d % 2 ? wide : cell;
          const climb = (h[i] - h[j]) / len;
          if (climb > CLIMB) continue;
          const c = cost[i] + len * (1 + 3 * Math.max(0, 1 - edge[j] / 14)) * (1 + 12 * Math.max(0, climb));
          if (c >= cost[j] - 1e-3) continue;
          cost[j] = c;
          length[j] = length[i] + len;
          // Depuis `j`, on revient vers `i`.
          this.next[j] = (d + 4) % 8;
          heap.push(j, c);
        }
      }
      for (const i of reached) settled[i] = 1;
    };
    const start = (i: number) => {
      cost[i] = 0;
      heap.push(i, 0);
    };
    for (const l of w.lifts) {
      const [a, b] = [l.pts[0], l.pts[l.pts.length - 1]];
      const low = heightAt(w, ...a) < heightAt(w, ...b) ? a : b;
      const i = this.nearest(open, low[0], low[1], 45);
      if (i >= 0) start(i);
    }
    spread();
    // Ce qui n'arrive à aucune remontée descend jusqu'au bas de sa piste.
    const rest: number[] = [];
    for (let i = 0; i < n; i++) if (open[i] && cost[i] === Infinity) rest.push(i);
    rest.sort((a, b) => h[a] - h[b]);
    for (const i of rest)
      if (cost[i] === Infinity) {
        start(i);
        spread();
      }
    this.left = new Uint16Array(n);
    for (let i = 0; i < n; i++) this.left[i] = open[i] ? Math.min(65535, Math.round(length[i])) : 0;
  }

  /** La case de piste libre la plus proche, à `max` mètres au plus (−1 : aucune). */
  private nearest(open: Uint8Array, x: number, y: number, max: number): number {
    const { cols, rows, cell } = this.w;
    const at = cellIndex(this.w, x, y);
    if (at < 0) return -1;
    const [c0, r0, k] = [at % cols, Math.floor(at / cols), Math.ceil(max / cell)];
    let best = -1;
    let d = Infinity;
    for (let r = Math.max(0, r0 - k); r <= Math.min(rows - 1, r0 + k); r++)
      for (let c = Math.max(0, c0 - k); c <= Math.min(cols - 1, c0 + k); c++) {
        const e = Math.hypot(c - c0, r - r0) * cell;
        if (open[r * cols + c] && e < d && e <= max) [best, d] = [r * cols + c, e];
      }
    return best;
  }

  /** Mètres libres jusqu'au bord de la piste (0 : hors piste, ou contre un obstacle). */
  room(x: number, y: number): number {
    const i = cellIndex(this.w, x, y);
    return i < 0 ? 0 : this.side[i] / 4;
  }

  /** Mètres qu'il reste à descendre. */
  rest(x: number, y: number): number {
    const i = cellIndex(this.w, x, y);
    return i < 0 ? 0 : this.left[i];
  }

  /**
   * Où aller depuis (x, y) en regardant à `ahead` mètres : un point de la piste, décalé du milieu
   * de `lane` (−1 : bord gauche, 1 : bord droit). Rien en bas de la piste, ou hors piste.
   */
  aim(x: number, y: number, ahead: number, lane = 0): [x: number, y: number] | undefined {
    const { w, next } = this;
    let i = cellIndex(w, x, y);
    if (i < 0 || next[i] === NONE) return undefined;
    const n = Math.max(2, Math.round(ahead / w.cell));
    let before = i;
    for (let k = 0; k < n && next[i] !== NONE; k++) {
      if (k <= n - 3) before = i;
      const [dc, dr] = AROUND[next[i]];
      i += dr * w.cols + dc;
    }
    const [tx, ty] = cellCenter(w, i % w.cols, Math.floor(i / w.cols));
    const [bx, by] = cellCenter(w, before % w.cols, Math.floor(before / w.cols));
    const d = Math.hypot(tx - bx, ty - by) || 1;
    // Le décalage demandé, tant qu'il reste sur la piste.
    for (let off = lane * Math.max(0, this.side[i] / 4 - 2); Math.abs(off) > 0.5; off *= 0.5) {
      const [px, py] = [tx + ((ty - by) / d) * off, ty - ((tx - bx) / d) * off];
      if (this.room(px, py) > 1.5) return [px, py];
    }
    return [tx, ty];
  }
}

/** Une file de cases, la moins coûteuse d'abord. */
class Heap {
  private cells: number[] = [];
  private keys: number[] = [];

  push(cell: number, key: number): void {
    const { cells, keys } = this;
    let i = cells.length;
    while (i) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      cells[i] = cells[up];
      keys[i] = keys[up];
      i = up;
    }
    cells[i] = cell;
    keys[i] = key;
  }

  /** La case suivante (−1 : plus rien) ; celles qu'on a atteintes mieux entre-temps sont sautées. */
  pop(cost: Float32Array): number {
    const { cells, keys } = this;
    while (cells.length) {
      const [cell, key] = [cells[0], keys[0]];
      const [c, k] = [cells.pop()!, keys.pop()!];
      const n = cells.length;
      if (n) {
        let i = 0;
        for (;;) {
          let j = 2 * i + 1;
          if (j >= n) break;
          if (j + 1 < n && keys[j + 1] < keys[j]) j++;
          if (keys[j] >= k) break;
          cells[i] = cells[j];
          keys[i] = keys[j];
          i = j;
        }
        cells[i] = c;
        keys[i] = k;
      }
      if (key <= cost[cell] + 1e-3) return cell;
    }
    return -1;
  }
}

/** Ce que rapporte un client touché, avant la série. */
export const CLIENT_POINTS = 100;

/** Les niveaux : allure (m/s), ampleur des virages (radians), leur durée (s), et part de chasse-neige. */
const LEVELS = [
  { pace: 5, swing: 0.72, period: 4.4, wedge: 0.85 },
  { pace: 8.5, swing: 0.5, period: 3.4, wedge: 0.1 },
  { pace: 13, swing: 0.32, period: 2.9, wedge: 0 },
] as const;

const JACKETS = ['#1f6fd1', '#e0392b', '#f2b705', '#2a9d5c', '#7b3fa0', '#e87722', '#14a3a8', '#d9488b', '#26324a', '#f1f3f5', '#8fbf3a', '#5c6b7a'];
const PANTS = ['#1d2430', '#3a4250', '#e9ecef', '#274b7a', '#6b5a45', '#7a1f2b', '#2f4f3f'];
const HELMETS = ['#f5f5f5', '#1b1e23', '#c9ced5', '#d62828', '#1f6fd1', '#3f4650'];
const SKIS = ['#ffb000', '#14a3a8', '#e0392b', '#f5f5f5', '#8a5cd1', '#39b54a', '#1b1e23'];

/** Ce que porte un client, pour toute la partie. */
export interface Outfit {
  board: boolean;
  jacket: string;
  pants: string;
  helmet: string;
  skis: string;
  /** Sa taille par rapport à celle du joueur. */
  size: number;
}

/** Debout sur ses skis, arrêté au bord, ou à terre. */
const SKIING = 0;
const RESTING = 1;
const DOWN = 2;

export interface Client {
  readonly outfit: Outfit;
  readonly level: (typeof LEVELS)[number];
  /** Il est sur la montagne. */
  on: boolean;
  x: number;
  y: number;
  /** Vers où il va (sans ses virages), et où pointent ses skis. */
  way: number;
  heading: number;
  speed: number;
  /** Où il en est de ses virages, et son inclinaison (−1 : à gauche, 1 : à droite). */
  phase: number;
  lean: number;
  /** Sa place sur la largeur de la piste (−1 à 1). */
  lane: number;
  state: number;
  /** Temps passé dans cet état, et avant la prochaine pause (s). */
  t: number;
  pause: number;
  /** À terre : sa glissade (m/s) et sa vrille (rad/s). Debout : temps avant d'être de nouveau touchable. */
  vx: number;
  vy: number;
  spin: number;
  safe: number;
  /** Écart pris pour éviter quelqu'un (radians). */
  dodge: number;
}

/** Ce qui est gardé à chaque instant du film, client par client. */
const KEPT = ['x', 'y', 'way', 'heading', 'speed', 'phase', 'lean', 'lane', 'state', 't', 'pause', 'vx', 'vy', 'spin', 'safe', 'dodge'] as const;

/** Temps à terre après la glissade, et pour se relever (s). */
const LIE = 2.6;
const RISE = 1.1;

/** À quel point il est couché (0 : debout, 1 : dans la neige). */
export function lying(c: Client): number {
  if (c.state !== DOWN) return 0;
  const u = c.t < LIE ? clamp(c.t / 0.28, 0, 1) : 1 - clamp((c.t - LIE) / RISE, 0, 1);
  return u * u * (3 - 2 * u);
}

/** Part de chasse-neige dans sa posture (0 à 1). */
export const wedging = (c: Client): number => (c.outfit.board ? 0 : c.state === SKIING ? c.level.wedge * clamp(c.speed / 2, 0, 1) * (1 - Math.abs(c.lean) * 0.4) : 0);

/** Un point qui avance : le joueur. */
export interface Me {
  x: number;
  y: number;
  heading: number;
  speed: number;
}

/** De combien repousser un corps posé là hors des pylônes, des canons et des gares. */
export type PushOff = (x: number, y: number, r: number) => [dx: number, dy: number] | undefined;

/** Au-delà, un client est remis ailleurs (m) ; derrière un joueur lancé, plus tôt. */
const FAR = 320;
const BEHIND = 130;
/** Rayon de contact : deux corps, leurs bras et leurs skis (m). */
export const REACH = 0.95;

export class Crowd {
  readonly clients: Client[] = [];
  private retry = 0;

  constructor(
    private w: World,
    private ways: Ways,
    count: number,
    private off: PushOff = () => undefined,
    private rnd: () => number = Math.random,
  ) {
    const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)];
    for (let i = 0; i < count; i++) {
      const u = rnd();
      this.clients.push({
        // Un snowboardeur sur quatre ; un tiers de débutants.
        outfit: { board: i % 4 === 3, jacket: pick(JACKETS), pants: pick(PANTS), helmet: pick(HELMETS), skis: pick(SKIS), size: 0.92 + rnd() * 0.14 },
        level: LEVELS[u < 0.33 ? 0 : u < 0.78 ? 1 : 2],
        on: false,
        x: 0, y: 0, way: 0, heading: 0, speed: 0, phase: 0, lean: 0, lane: 0, state: SKIING, t: 0, pause: 0, vx: 0, vy: 0, spin: 0, safe: 0, dodge: 0,
      });
    }
  }

  /** Nouveau départ : du monde tout autour, tout de suite. */
  fill(me: Me): void {
    for (const c of this.clients) c.on = false;
    for (const c of this.clients) this.place(c, me, true);
  }

  private hurt?: { x: number; y: number; r: number };

  /** Combien de clients à moins de `d` mètres. */
  around(me: { x: number; y: number }, d: number): number {
    return this.clients.filter((c) => c.on && Math.hypot(c.x - me.x, c.y - me.y) < d).length;
  }

  /** Pose un client sur une piste autour du joueur ; `first` : n'importe où, sinon hors de sa vue ou au loin. */
  private place(c: Client, me: Me, first = false): boolean {
    const { ways, rnd, hurt } = this;
    for (let k = 0; k < 24; k++) {
      // Plutôt devant : c'est là qu'on les rattrape.
      const turn = rnd() < 0.72 ? (rnd() - 0.5) * 2.2 : (rnd() - 0.5) * 2 * Math.PI;
      const hidden = Math.abs(turn) > 2;
      const d = first ? 24 + rnd() * 210 : hidden ? 45 + rnd() * 70 : 140 + rnd() * 120;
      const [x, y] = [me.x + Math.sin(me.heading + turn) * d, me.y + Math.cos(me.heading + turn) * d];
      if (ways.room(x, y) < 3 || ways.rest(x, y) < 70 || (hurt && Math.hypot(hurt.x - x, hurt.y - y) < hurt.r + 20)) continue;
      if (this.off(x, y, 1) || this.clients.some((o) => o !== c && o.on && Math.hypot(o.x - x, o.y - y) < 7)) continue;
      const to = ways.aim(x, y, 14);
      if (!to) continue;
      const way = Math.atan2(to[0] - x, to[1] - y);
      const resting = first && rnd() < 0.15;
      Object.assign(c, {
        on: true, x, y, way, heading: way, speed: resting ? 0 : c.level.pace * 0.7, phase: rnd() * 6.28, lean: 0, lane: (rnd() - 0.5) * 1.7,
        state: resting ? RESTING : SKIING, t: 0, pause: 20 + rnd() * 50, vx: 0, vy: 0, spin: 0, safe: 0, dodge: 0,
      });
      return true;
    }
    return false;
  }

  /** `hurt` : quelqu'un est à terre là ; on le contourne à cette distance. */
  update(dt: number, me: Me, hurt?: { x: number; y: number; r: number }): void {
    if (!(dt > 0)) return;
    this.hurt = hurt;
    this.retry -= dt;
    const again = this.retry <= 0;
    if (again) this.retry = 0.4;
    for (const c of this.clients) {
      if (c.on) {
        const [dx, dy] = [c.x - me.x, c.y - me.y];
        const d = Math.hypot(dx, dy);
        const ahead = dx * Math.sin(me.heading) + dy * Math.cos(me.heading);
        if (d > FAR || (ahead < 0 && d > BEHIND && me.speed > 6)) c.on = false;
      }
      if (!c.on && (!again || !this.place(c, me))) continue;
      if (c.state === DOWN) this.slide(c, dt);
      else this.ski(c, me, dt);
    }
  }

  private ski(c: Client, me: Me, dt: number): void {
    const { w, ways, rnd } = this;
    c.t += dt;
    c.safe = Math.max(0, c.safe - dt);
    const to = ways.aim(c.x, c.y, 11 + c.speed * 0.9, c.lane);
    // En bas : il s'arrête, et il sera remis ailleurs dès qu'on ne le regarde plus.
    const done = ways.rest(c.x, c.y) < 14;
    if (done && Math.hypot(c.x - me.x, c.y - me.y) > 70) {
      c.on = false;
      return;
    }
    if (c.state === SKIING && (c.pause -= dt) < 0) [c.state, c.t, c.pause] = [RESTING, 0, 4 + rnd() * 7];
    else if (c.state === RESTING && c.t > c.pause) [c.state, c.t, c.pause, c.lane] = [SKIING, 0, 25 + rnd() * 50, (rnd() - 0.5) * 1.7];
    const stop = done || c.state === RESTING;
    if (to) c.way += wrap(Math.atan2(to[0] - c.x, to[1] - c.y) - c.way) * (1 - Math.exp(-dt * 2.6));

    // Quelqu'un devant : on s'écarte, et on ralentit si on est tout près.
    const [sn, cs] = [Math.sin(c.way), Math.cos(c.way)];
    let [dodge, slow] = [0, 1];
    const avoid = (x: number, y: number, v: number, wide = 2) => {
      const [dx, dy] = [x - c.x, y - c.y];
      const ahead = dx * sn + dy * cs;
      const right = dx * cs - dy * sn;
      if (ahead < 0.2 || ahead > 4 + c.speed * 1.1 || Math.abs(right) > wide) return;
      dodge = (right > 0 ? -1 : 1) * (wide > 2 ? 0.9 : 0.55);
      if (ahead < 4) slow = Math.min(slow, clamp((v + 1) / Math.max(1, c.speed), 0.35, 1));
    };
    for (const o of this.clients) if (o !== c && o.on) avoid(o.x, o.y, o.state === DOWN ? 0 : o.speed);
    // Le joueur arrêté est contourné ; lancé, c'est à lui de les rattraper.
    if (me.speed < 2) avoid(me.x, me.y, me.speed);
    const { hurt } = this;
    if (hurt) avoid(hurt.x, hurt.y, 1, hurt.r + 1);
    c.dodge += (dodge - c.dodge) * (1 - Math.exp(-dt * 3));

    // La pente dans le sens de la marche règle l'allure.
    const fall = (heightAt(w, c.x, c.y) - heightAt(w, c.x + sn * 8, c.y + cs * 8)) / 8;
    const want = stop ? 0 : Math.max(2.2, c.level.pace * clamp(0.4 + fall * 3, 0.45, 1.2)) * slow;
    c.speed += clamp(want - c.speed, -dt * 3.6, dt * 2);

    // Ses virages, plus petits sur le plat et sur un chemin étroit ; à l'arrêt, skis en travers.
    const room = ways.room(c.x, c.y);
    c.phase += (dt * 2 * Math.PI) / c.level.period;
    const swing = c.level.swing * clamp(fall / 0.12, 0.12, 1) * clamp(room / 9, 0.25, 1) * clamp(c.speed / 3, 0, 1);
    const across = stop ? clamp(1 - c.speed / 3, 0, 1) * (c.lane < 0 ? -1.25 : 1.25) : 0;
    const turn = clamp(wrap(c.way + swing * Math.sin(c.phase) + c.dodge + across - c.heading), -2.6 * dt, 2.6 * dt);
    c.heading += turn;
    c.lean += (clamp(((turn / dt) * c.speed) / 7.5, -1, 1) - c.lean) * (1 - Math.exp(-dt * 7));
    // Arrêté en travers, il ne glisse plus que dans le sens de la descente.
    const go = stop ? c.way : c.heading;
    this.move(c, Math.sin(go) * c.speed * dt, Math.cos(go) * c.speed * dt);
    // Personne ne passe sur la victime.
    const near = hurt ? Math.hypot(c.x - hurt.x, c.y - hurt.y) : Infinity;
    if (hurt && near < hurt.r) this.move(c, ((c.x - hurt.x) / (near || 1)) * (hurt.r - near) * Math.min(1, dt * 5), ((c.y - hurt.y) / (near || 1)) * (hurt.r - near) * Math.min(1, dt * 5));
  }

  /** À terre : il glisse en tournant, puis se relève. */
  private slide(c: Client, dt: number): void {
    const v = Math.hypot(c.vx, c.vy);
    const k = v > 0 ? Math.max(0, v - 5.5 * dt) / v : 0;
    c.vx *= k;
    c.vy *= k;
    c.spin *= Math.exp(-dt * 1.6);
    if (v > 0.2) c.heading += c.spin * dt;
    this.move(c, c.vx * dt, c.vy * dt);
    c.t += dt;
    if (c.t < LIE + RISE) return;
    Object.assign(c, { state: SKIING, t: 0, speed: 0.5, vx: 0, vy: 0, spin: 0, lean: 0, safe: 1.2, way: c.heading, pause: 20 + this.rnd() * 40 });
  }

  /** Avance, sans rien traverser ni quitter la piste. */
  private move(c: Client, dx: number, dy: number): void {
    const { ways } = this;
    const here = ways.room(c.x, c.y);
    if (ways.room(c.x + dx, c.y + dy) <= 0 && here > 0) {
      // Au bord : il le longe.
      if (ways.room(c.x + dx, c.y) > 0) dy = 0;
      else if (ways.room(c.x, c.y + dy) > 0) dx = 0;
      else dx = dy = 0;
      c.vx *= 0.5;
      c.vy *= 0.5;
    }
    c.x += dx;
    c.y += dy;
    const out = this.off(c.x, c.y, 0.4);
    if (out) {
      c.x += out[0];
      c.y += out[1];
    }
  }

  /**
   * Les clients touchés par le joueur, allé de `a` à `b` pendant cette image. `clear` : à quelle
   * hauteur il passe au-dessus d'un point (m) ; un saut assez haut ne touche personne.
   */
  touched(a: { x: number; y: number }, b: { x: number; y: number }, clear: (x: number, y: number) => number = () => 0): Client[] {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const l = dx * dx + dy * dy;
    return this.clients.filter((c) => {
      if (!c.on || c.state === DOWN || c.safe > 0) return false;
      // Le point du chemin le plus proche de lui (un vrai déplacement, pas un changement de place).
      const t = l > 1e-9 && l < 64 ? clamp(((c.x - a.x) * dx + (c.y - a.y) * dy) / l, 0, 1) : 1;
      return Math.hypot(a.x + dx * t - c.x, a.y + dy * t - c.y) < REACH && clear(c.x, c.y) < 1.45;
    });
  }

  /** Fait tomber ce client, touché par un joueur qui passe en (x, y) à la vitesse (vx, vy). */
  knock(c: Client, x: number, y: number, vx: number, vy: number): void {
    let [nx, ny] = [c.x - x, c.y - y];
    const d = Math.hypot(nx, ny);
    const v = Math.hypot(vx, vy);
    // En plein dans l'axe, il part sur le côté : on ne lui repasse pas dessus.
    const side = vx * ny - vy * nx >= 0 ? 1 : -1;
    if (d < 1e-3) [nx, ny] = [0, 0];
    else [nx, ny] = [nx / d, ny / d];
    if (v > 0.1) [nx, ny] = [nx * 0.4 - (vy / v) * side, ny * 0.4 + (vx / v) * side];
    const out = 1.2 + v * 0.16;
    const keep = Math.min(0.45, 6 / Math.max(v, 1));
    Object.assign(c, {
      state: DOWN, t: 0, speed: 0, lean: 0, dodge: 0,
      vx: vx * keep + nx * out,
      vy: vy * keep + ny * out,
      spin: -side * (1.5 + Math.min(4, v * 0.25)),
    });
  }

  /** Où en est tout le monde, pour le film. */
  save(): Float32Array {
    const k = KEPT.length + 1;
    const out = new Float32Array(this.clients.length * k);
    this.clients.forEach((c, i) => {
      out[i * k] = c.on ? 1 : 0;
      KEPT.forEach((key, j) => (out[i * k + 1 + j] = c[key]));
    });
    return out;
  }

  load(shot: Float32Array): void {
    const k = KEPT.length + 1;
    if (shot.length !== this.clients.length * k) return;
    this.clients.forEach((c, i) => {
      c.on = shot[i * k] > 0;
      KEPT.forEach((key, j) => (c[key] = shot[i * k + 1 + j]));
    });
  }
}
