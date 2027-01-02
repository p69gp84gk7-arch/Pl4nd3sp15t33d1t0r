/**
 * Travailler sur la montagne : ce que partagent le nivoculteur et le pisteur. On va d'un endroit à
 * l'autre en motoneige, à skis, en snowboard ou à pied ; arrêté devant quelque chose, un panneau propose ce
 * qu'on peut y faire, et un geste prend un peu de temps.
 *
 * Chaque métier (snowMode.ts, patrolMode.ts) ajoute ses missions ; l'onglet Jeu (gameView.ts) prête
 * sa scène, sa caméra et ses messages.
 */
import * as THREE from 'three';
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { touching, type Body, type Obstacles, type Push } from './bump';
import type { SnowSpray } from './effects';
import { SNOW_KEYS, type ActId, type Press } from './keys';
import { Labels } from './labels';
import type { ParkGround } from './park';
import { meshHeight } from './scene';
import type { CameraId } from './settings';
import type { SiteView } from './sitePanel';
import { around, startSled, type Sled, type SledGround } from './sled';
import type { SkierModel } from './skierModel';
import type { SledModel } from './sledModel';
import { buildingAt, cellIndex, FOREST, heightAt, PISTE, type World } from './world';

/** Ce que l'onglet Jeu prête à qui travaille sur la montagne. */
export interface FieldHost extends Obstacles {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  spray: SnowSpray;
  env(): THREE.Texture | undefined;
  step(): number;
  parks(): ParkGround;
  cameraId(): CameraId;
  toast(msg: string, big?: boolean): void;
  touch(): boolean;
  /** La trace laissée dans la neige. */
  trail(x: number, y: number, heading: number, on: boolean): void;
  /** À skis ou en snowboard : où en est le skieur (aussi sur une remontée). `air` : pas les mains libres. */
  skier(): { x: number; y: number; z: number; heading: number; speed: number; air: boolean; view: number } | undefined;
  /** Chausse les skis à cet endroit ; sans endroit, déchausse. */
  glide(at?: { x: number; y: number; heading: number }): void;
  /** Passe de la motoneige aux skis, au snowboard, puis de nouveau à la motoneige. */
  swap(): void;
  /** Ce avec quoi on se déplace, en un mot. */
  rideName(): string;
  /** Le personnage du joueur, pour marcher. */
  me(): SkierModel;
}

/** D'où l'on part. */
export interface Start {
  x: number;
  y: number;
  heading?: number;
  label: string;
}

/** En motoneige, la vue est rasante : à hauteur du pilote, la neige file juste dessous. */
const CAMS: Record<CameraId, { label: string; back: number; up: number }> = {
  near: { label: 'Proche', back: 4.8, up: 0.35 },
  normal: { label: 'Normale', back: 6.8, up: 0.6 },
  far: { label: 'Éloignée', back: 13, up: 3 },
  head: { label: 'Yeux du pilote', back: 0, up: 0 },
  side: { label: 'De côté', back: 6.5, up: 2.2 },
};
/** À pied : plus près, à hauteur d'homme. */
const FOOT_CAMS: typeof CAMS = {
  near: { label: 'Proche', back: 3, up: 1.1 },
  normal: { label: 'Normale', back: 4.4, up: 1.7 },
  far: { label: 'Éloignée', back: 10, up: 5.5 },
  head: { label: 'Ses yeux', back: 0, up: 0 },
  side: { label: 'De côté', back: 4, up: 0.9 },
};
/** Un marcheur : il passe partout où il y a la place d'une personne. */
export const WALK_BODY: Body = { round: 0.28, rounds: [0], brush: 0.1 };
export const SLED_BODY: Body = { round: 0.62, rounds: [1.15, -0.2, -1.2], brush: 0.15 };

export type Hold = keyof typeof SNOW_KEYS;
export const num = (v: number, d = 0): string => v.toFixed(d).replace('.', ',').replace(/^-/, '−');
export const meters = (d: number): string => (d < 12 ? 'ici' : d < 1000 ? `${Math.round(d / 10) * 10} m` : `${num(d / 1000, 1)} km`);
export const setText = (e: HTMLElement, t: string): void => {
  if (e.textContent !== t) e.textContent = t;
};

/** Un geste en cours. */
interface Busy {
  label: string;
  t: number;
  /** Ce qu'il dure (s). */
  span: number;
  /** Une erreur qu'on répare : on ne peut rien faire d'autre. */
  bad?: boolean;
  /** Il faut garder le bouton appuyé. */
  hold?: boolean;
  x: number;
  y: number;
  done(): void;
  /** À chaque image (0 à 1), et si l'on lâche avant la fin. */
  during?(k: number): void;
  quit?(): void;
}

export abstract class FieldMode<H extends FieldHost = FieldHost> {
  active = false;
  /** La motoneige ; à skis, elle ne sert qu'à dire où l'on est. */
  s?: Sled;
  pointer = false;
  /** À skis ou en snowboard : c'est l'onglet Jeu qui fait glisser, avec les remontées. */
  protected gliding = false;
  protected w?: World;
  protected model?: SledModel;
  protected keys = new Set<string>();
  protected held: Partial<Record<Hold, boolean>> = {};
  protected start?: Start;
  protected clock = 0;
  protected warned = -10;

  protected busy?: Busy;
  protected pressed = false;
  /** Ce que montre le panneau. */
  protected view?: SiteView;

  /** Part du recul de la caméra laissée libre par les murs des gares (1 : tout). */
  private free = 1;
  protected camPos = new THREE.Vector3();
  protected camHeading = 0;
  /** L'inclinaison que suit la caméra : en douceur, sans les petites secousses de la suspension. */
  private camPitch = 0;
  protected look = { yaw: 0, lift: 0, held: false, rest: 0 };

  protected labels = new Labels();
  /** La flèche vers ce qu'il y a à faire. */
  protected guide: HTMLButtonElement;
  protected arrow = el('i', { class: 'nivo-arrow' }, icon('arrow-big-up', 26));
  protected guideName = el('b', {});
  protected guideText = el('small', {});
  readonly pads = el('div', { class: 'game-pads groom-pads' });
  abstract readonly root: HTMLElement;

  constructor(protected host: H) {
    this.guide = el('button', { type: 'button', class: 'nivo-guide', 'data-tip': 'À faire ensuite', 'data-act': 'next' }, this.arrow, el('span', {}, this.guideName, this.guideText)) as HTMLButtonElement;
    this.guide.addEventListener('click', () => {
      this.guide.blur();
      this.nextJob();
    });
    this.buildPads();
  }

  // ---------- Ce que chaque métier ajoute ----------

  abstract enter(at: Start): void;
  abstract leave(): void;
  abstract update(dt: number, paused: boolean): void;
  abstract readout(): { speed: string; alt: string; dot: string; where: string };
  abstract drawMap(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => [number, number], ratio: number): void;
  /** Un geste du panneau ou d'une touche. */
  protected abstract act(id: string, down: boolean): void;
  /** Passe à la mission suivante. */
  protected abstract nextJob(): void;
  /** Les commandes d'un appui : leurs touches d'origine, et ce qu'elles font. */
  protected abstract readonly taps: Readonly<Record<string, ActId | undefined>>;
  protected abstract readonly does: Partial<Record<ActId, () => void>>;
  /** Celles qui servent toujours, même à skis ; les autres seulement devant quelque chose. */
  protected abstract readonly always: readonly string[];
  /** Ce que fait chaque bouton de la manette. */
  protected abstract padActs(): [number, (down: boolean) => void][];

  /** À l'intérieur d'une salle. */
  protected get indoors(): boolean {
    return false;
  }
  private low = 0;
  /** À pied sur la montagne, les skis sur le dos. */
  protected get walking(): boolean {
    return false;
  }
  /** Ce qui empêche de changer de moyen de transport, à part la vitesse ('' : rien). */
  protected blocked(): string {
    return '';
  }
  /** On arrive quelque part d'un coup (départ, haut d'une remontée). */
  protected arrived(_x: number, _y: number): void {}
  /** Avant de chausser les skis. */
  protected beforeMount(_glide: boolean): void {}
  /** La motoneige a touché quelque chose, à cette vitesse (m/s). Renvoie `true` si le métier s'en occupe. */
  protected struck(_t: Push, _hit: number): boolean {
    return false;
  }
  /** La caméra, quand le métier la tient lui-même. */
  protected ownCamera(_snap: boolean, _dt: number): boolean {
    return false;
  }
  /** Quelque chose derrière la machine : la caméra recule. */
  protected get trailing(): boolean {
    return !!this.s?.tow;
  }
  /** S'est-on trop éloigné de ce qu'on faisait ? */
  protected gone(b: Busy): boolean {
    const { x, y } = this.place();
    return Math.hypot(x - b.x, y - b.y) > 3.5;
  }
  /** La scène à dessiner à la place du domaine. */
  get inside(): THREE.Scene | undefined {
    return undefined;
  }
  /** Un écran couvre tout : les touches sont pour lui. */
  get desk(): boolean {
    return false;
  }
  protected deskKey(_e: Press, _down: boolean): boolean {
    return false;
  }
  /** Gauche et droite servent à autre chose qu'à skier. */
  get turning(): boolean {
    return false;
  }
  /** La caméra regarde ailleurs : elle reviendra en douceur derrière le skieur. */
  get away(): boolean {
    return false;
  }
  /** L'épaisseur de neige ajoutée par le métier, sous les skis. */
  heap = (_x: number, _y: number): number => 0;
  /** Enregistre ce qui doit l'être. */
  save(): void {}
  /** Échap ferme d'abord ce qui est ouvert. Renvoie `true` si c'est fait. */
  escape(): boolean {
    return false;
  }
  /** Un cran de molette. Renvoie `true` s'il a servi. */
  turnWheel(_way: number): boolean {
    return false;
  }

  restart(): void {
    if (this.start) this.enter(this.start);
  }

  // ---------- Motoneige, skis ou snowboard ----------

  /** On a les skis ou le snowboard (peut-être posés devant une porte). */
  get glides(): boolean {
    return this.gliding;
  }

  /** On glisse : l'onglet Jeu dessine le skieur et tient la caméra. */
  get skiing(): boolean {
    return this.gliding && !this.indoors && !this.walking;
  }

  /** Prend les skis (ou la motoneige), sur place. */
  mount(glide: boolean): void {
    if (glide === this.gliding) return;
    this.beforeMount(glide);
    this.gliding = glide;
    this.stopBusy();
    this.release();
    // Dans une salle des machines, on les prend en sortant.
    if (this.active && this.s && !this.indoors) this.put(...this.freeSpot(this.s));
  }

  /** Ce qui empêche de changer maintenant ('' : rien). */
  get stuck(): string {
    const why = this.blocked();
    if (why) return why;
    const me = this.skiing ? this.host.skier() : undefined;
    return me?.air || Math.abs(this.s?.speed ?? 0) > 2.5 ? 'Arrêtez-vous pour changer.' : '';
  }

  /** Un geste en cours, ou un écran ouvert : on ne bouge pas. */
  get still(): boolean {
    return this.desk || !!this.busy?.hold || !!this.busy?.bad;
  }

  /** Quelque chose à faire ici : à skis, on s'arrête tout seul, et A ne fait pas sauter. */
  get near(): boolean {
    return !!this.view;
  }

  protected put(x: number, y: number, heading: number): void {
    this.arrived(x, y);
    this.s = startSled(x, y, heading, this.ground);
    this.camHeading = heading;
    this.look = { yaw: 0, lift: 0, held: false, rest: 0 };
    this.model?.update(this.s, 0);
    if (this.model) this.model.root.visible = !this.gliding && !this.walking;
    this.host.glide(this.skiing ? { x, y, heading } : undefined);
    this.placeCamera(true, 0);
  }

  /** Le skieur a bougé : la motoneige invisible le suit, et tout le reste avec elle. */
  protected follow(s: Sled): void {
    const me = this.host.skier();
    if (!me) return;
    if (Math.hypot(me.x - s.x, me.y - s.y) > 40) this.arrived(me.x, me.y);
    Object.assign(s, { x: me.x, y: me.y, z: me.z, heading: me.heading, speed: me.speed, side: 0, air: me.air });
    this.camHeading = me.view;
  }

  /** Une place libre près d'un point : à plat, loin des obstacles. */
  protected freeSpot(at: { x: number; y: number; heading?: number }): [number, number, number] {
    const w = this.w!;
    let best: [number, number, number] | undefined;
    let least = Infinity;
    for (let r = 0; r <= 40; r += 2.5)
      for (let k = 0; k < Math.max(1, Math.round(r * 1.5)); k++) {
        const a = (k / Math.max(1, Math.round(r * 1.5))) * 2 * Math.PI;
        const [x, y] = [at.x + Math.sin(a) * r, at.y + Math.cos(a) * r];
        const i = cellIndex(w, x, y);
        if (i < 0 || w.surf[i] === FOREST) continue;
        const e = 6;
        const steep = Math.hypot(heightAt(w, x + e, y) - heightAt(w, x - e, y), heightAt(w, x, y + e) - heightAt(w, x, y - e)) / (2 * e) / w.relief;
        const heading = at.heading ?? Math.atan2(heightAt(w, x - e, y) - heightAt(w, x + e, y), heightAt(w, x, y - e) - heightAt(w, x, y + e));
        const cost = r + Math.max(0, steep - 0.25) * 150 + (w.surf[i] === PISTE ? 0 : 6);
        if (cost >= least || touching(w, this.host, SLED_BODY, { x, y, heading }, 0.6)) continue;
        [best, least] = [[x, y, heading], cost];
      }
    return best ?? [at.x, at.y, at.heading ?? 0];
  }

  /** La neige sous la motoneige, comme elle est dessinée. */
  protected ground: SledGround = {
    height: (x, y) => this.host.parks().over(x, y, meshHeight(this.w!, x, y, this.host.step()), this.s?.z ?? -Infinity) + this.heap(x, y),
    surface: (x, y) => {
      const w = this.w!;
      const i = cellIndex(w, x, y);
      const s = i < 0 ? 0 : w.surf[i];
      return s === PISTE ? 'piste' : s === FOREST ? 'forest' : 'snow';
    },
    inside: (x, y) => {
      const w = this.w!;
      const m = w.cell * 4;
      return x > w.west + m && x < w.west + w.cols * w.cell - m && y < w.north - m && y > w.north - w.rows * w.cell + m;
    },
    relief: 1,
  };

  protected bump(s: Sled): void {
    const t = touching(this.w!, this.host, this.walking ? WALK_BODY : SLED_BODY, s);
    if (!t) return;
    const l = Math.hypot(t.dx, t.dy) || 1;
    const k = Math.min(l, 0.6) / l;
    s.x += t.dx * k;
    s.y += t.dy * k;
    const into = -(Math.sin(s.heading) * t.dx + Math.cos(s.heading) * t.dy) / l;
    if (into * s.speed <= 0) return;
    const hit = Math.abs(s.speed) * Math.abs(into);
    if (this.struck(t, hit)) this.warned = this.clock;
    // En frôlant, on glisse le long ; de face, on s'arrête net.
    s.speed *= 1 - Math.min(1, Math.abs(into) ** 2 * 1.25);
    if (hit > 3 && this.clock - this.warned > 4) {
      this.warned = this.clock;
      this.host.toast(t.what === 'tree' ? 'Un sapin !' : t.what === 'house' ? 'Attention au bâtiment !' : t.what === 'fence' ? 'Un filet : contournez-le.' : t.what === 'lift' ? 'Attention à la gare !' : t.what === 'pylon' ? 'Attention au pylône !' : 'Attention à l’obstacle !');
    }
  }

  /** La neige soulevée par la chenille et les skis, et la trace. */
  protected powder(s: Sled, go: number, dt: number): void {
    const { spray } = this.host;
    const v = Math.abs(s.speed);
    const soft = this.ground.surface(s.x, s.y) !== 'piste';
    const [sn, c] = [Math.sin(s.heading), Math.cos(s.heading)];
    if (!s.air && v > 1.5) {
      const [x, y] = around(s, -1.5, (Math.random() - 0.5) * 0.35);
      if (Math.random() < dt * (soft ? 34 : 12) * (0.35 + v / 14 + (go > 0 ? 0.5 : 0))) spray.emit(soft ? 2 : 1, x, y, s.z, -sn * (2 + v * 0.25), -c * (2 + v * 0.25), soft ? 1.6 : 0.7);
      const cut = Math.abs(s.side) + Math.abs(s.bars) * v * 0.12;
      if (cut > 1.2 && Math.random() < dt * 22) {
        const [a, b] = around(s, 0.9, Math.sign(s.bars) * -0.5);
        spray.emit(1, a, b, s.z, -c * Math.sign(s.bars) * cut, sn * Math.sign(s.bars) * cut, 0.9);
      }
    }
    this.host.trail(...around(s, -1.3), s.heading, !s.air && v > 0.4);
  }

  // ---------- Un geste, et le panneau ----------

  protected place(): { x: number; y: number } {
    return this.s!;
  }

  protected do(label: string, span: number, done: () => void, more: Partial<Pick<Busy, 'bad' | 'hold' | 'during' | 'quit'>> = {}): void {
    const { x, y } = this.place();
    this.busy = { label, span, t: 0, done, x, y, ...more };
  }

  protected stopBusy(): void {
    const b = this.busy;
    this.busy = undefined;
    b?.quit?.();
  }

  /** Le geste en cours avance ; il s'arrête si l'on s'éloigne ou qu'on lâche le bouton. */
  protected work(dt: number): void {
    const b = this.busy;
    if (!b) return;
    if (this.gone(b) || (b.hold && !this.pressed)) return this.stopBusy();
    b.t += dt;
    b.during?.(Math.min(1, b.t / b.span));
    if (b.t < b.span) return;
    this.busy = undefined;
    b.done();
  }

  /** La touche « Agir » : ce qu'il y a de plus utile ici. */
  protected main(down: boolean): void {
    const acts = this.view?.groups.flatMap((g) => g.acts);
    const a = acts?.find((q) => q.id === this.picked) ?? acts?.find((q) => q.primary);
    if (a) this.act(a.id, down);
    else this.pressed = false;
  }

  /** À la manette : la croix choisit dans la liste, A le fait. */
  protected picked = '';
  protected step(by: number): void {
    const acts = this.view?.groups.flatMap((g) => g.acts) ?? [];
    if (acts.length < 2) return;
    const i = acts.findIndex((q) => q.id === this.picked);
    this.picked = acts[i < 0 ? (by > 0 ? 0 : acts.length - 1) : (i + by + acts.length) % acts.length].id;
  }

  private digit(n: number): void {
    const a = this.view?.groups.flatMap((g) => g.acts).find((q) => q.key === String(n));
    if (a) this.act(a.id, true);
  }

  /** La flèche vers `at` : son nom, et ce qui reste à faire. Rien : elle se cache. */
  protected point(at: { x: number; y: number } | undefined, name = '', text = '', cls = ''): void {
    if (this.guide.hidden === !!at) this.guide.hidden = !at;
    if (!at) return;
    const me = this.s!;
    const view = this.camHeading + (this.indoors ? 0 : this.look.yaw);
    this.arrow.style.transform = `rotate(${(Math.atan2(at.x - me.x, at.y - me.y) - view).toFixed(3)}rad)`;
    this.arrow.hidden = this.indoors;
    const want = `nivo-guide ${cls}`.trim();
    if (this.guide.className !== want) this.guide.className = want;
    setText(this.guideName, name);
    setText(this.guideText, text);
  }

  // ---------- Les commandes ----------

  key(e: Press, down: boolean): boolean {
    if (this.desk) return this.deskKey(e, down);
    const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
    if (this.skiing && !this.skiKey(e.code)) {
      // Cette touche sert aussi à skier : on la laisse passer, en retenant qu'elle est tenue.
      if (down && [...SNOW_KEYS.left, ...SNOW_KEYS.right].includes(e.code)) this.keys.add(e.code);
      else this.keys.delete(e.code);
      if (SNOW_KEYS.act.includes(e.code) && !down) this.main(false);
      return false;
    }
    if (Object.values(SNOW_KEYS).some((k) => k.includes(e.code))) {
      if (SNOW_KEYS.act.includes(e.code) && !e.repeat) this.main(down);
      if (down) this.keys.add(e.code);
      else this.keys.delete(e.code);
      return true;
    }
    if (!down) return false;
    const tap = this.taps[e.code];
    const run = digit ? () => this.digit(+digit[1]) : tap && this.does[tap];
    if (!run) return false;
    if (!e.repeat) run();
    return true;
  }

  /** À skis : la touche est-elle pour le métier (sinon, elle fait skier) ? */
  private skiKey(code: string): boolean {
    if (this.always.includes(code)) return true;
    if (SNOW_KEYS.act.includes(code) || this.taps[code]) return !!this.view;
    if ([...SNOW_KEYS.turnLeft, ...SNOW_KEYS.turnRight, ...SNOW_KEYS.raise, ...SNOW_KEYS.lower].includes(code)) return this.turning;
    const n = /^(?:Digit|Numpad)([0-9])$/.exec(code)?.[1];
    return !!n && !!this.view?.groups.some((g) => g.acts.some((a) => a.key === n));
  }

  release(): void {
    this.keys.clear();
    this.held = {};
    this.pressed = false;
  }

  drag(dx: number, dy: number): void {
    if (this.skiing && !this.turning) return;
    this.look.held = true;
    this.look.yaw += dx * (this.indoors ? -0.004 : 0.007);
    this.look.lift = Math.max(-0.5, Math.min(1, this.look.lift + dy * 0.004 * (this.indoors ? -1 : 1)));
  }

  drop(): void {
    this.look.held = false;
    this.look.rest = 0;
  }

  protected on(k: Hold): boolean {
    return !!this.held[k] || SNOW_KEYS[k].some((c) => this.keys.has(c));
  }

  private padWas: Record<number, boolean> = {};
  protected input(dt: number): { go: number; turn: number; dir: number; tilt: number } {
    const one = (a: Hold, b: Hold) => (this.on(a) ? 1 : 0) - (this.on(b) ? 1 : 0);
    const out = { go: one('go', 'back'), turn: one('right', 'left'), dir: one('turnRight', 'turnLeft'), tilt: one('raise', 'lower') };
    const g = [...(navigator.getGamepads?.() ?? [])].find((x) => x?.connected);
    if (!g) return out;
    const v = (i: number) => g.buttons[i]?.value ?? 0;
    const x = g.axes[0] ?? 0;
    if (Math.abs(x) > 0.12) out.turn = x;
    if (this.indoors && Math.abs(g.axes[1] ?? 0) > 0.2) out.go = -g.axes[1];
    if (v(7) > 0.05 || v(6) > 0.05) out.go = v(7) - v(6);
    if (v(14) || v(15)) out.dir = v(15) ? 1 : -1;
    if (v(12) || v(13)) out.tilt = v(12) ? 1 : -1;
    for (const [i, run] of this.padActs()) {
      const p = v(i) > 0.5;
      // À skis, A, X, Y et la croix ne servent au métier que devant quelque chose ; en l'air, tout sert aux figures.
      const mine = !this.skiing || (!this.s?.air && (!!this.view || i === 4 || i === 5));
      if (p !== !!this.padWas[i] && (mine || !p)) run(p && mine);
      this.padWas[i] = p;
    }
    const [lx, ly] = [g.axes[2] ?? 0, g.axes[3] ?? 0];
    if (Math.hypot(lx, ly) > 0.2) this.drag(lx * dt * 320, ly * dt * 260);
    else if (this.look.held && !this.pointer) this.drop();
    return out;
  }

  /** Ce que font les deux pédales. */
  protected get pedalNames(): [string, string] {
    return this.walking ? ['Avancer', 'Reculer'] : ['Gaz', 'Frein'];
  }
  /** Les pédales, sous le pouce droit : la machine, ou les jambes. */
  private pedals: Partial<Record<Hold, HTMLElement>> = {};
  protected namePads(): void {
    const [go, back] = this.pedalNames;
    setText(this.pedals.go!, go);
    setText(this.pedals.back!, back);
  }

  private buildPads(): void {
    const pad = (key: Hold, label: string, glyph: IconName, cls: string) => {
      const text = (this.pedals[key] = el('span', {}, label));
      const b = el('button', { type: 'button', class: `game-pad ${cls}` }, icon(glyph, 30), text);
      const set = (on: boolean) => (e: Event) => {
        e.preventDefault();
        this.held[key] = on;
        b.classList.toggle('on', on);
      };
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture?.(e.pointerId);
        set(true)(e);
      });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, set(false));
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      return b;
    };
    this.pads.append(
      el('div', { class: 'game-pad-group' }, pad('left', 'Gauche', 'chevron-left', 'left'), pad('right', 'Droite', 'chevron-right', 'right')),
      el('div', { class: 'game-pad-group' }, pad('back', 'Frein', 'chevron-down', 'brake'), pad('go', 'Gaz', 'chevrons-up', 'push')),
    );
  }

  // ---------- La vue ----------

  get focus(): THREE.Vector3 {
    return (this.walking ? this.host.me() : this.model!).root.position;
  }

  cameraLabel(id: CameraId): string {
    return (this.walking ? FOOT_CAMS : CAMS)[id].label;
  }

  placeCamera(snap: boolean, dt = 0): void {
    const s = this.s;
    if (!s || !this.model || this.ownCamera(snap, dt) || this.skiing) return;
    const { camera } = this.host;
    const l = this.look;
    const id = this.host.cameraId();
    const { walking } = this;
    const cam = (walking ? FOOT_CAMS : CAMS)[id];
    this.model.inside = id === 'head';
    if (!l.held && (l.yaw || l.lift)) {
      l.rest += dt;
      if (l.rest > 1.2 && Math.abs(s.speed) > 1) {
        const k = Math.exp(-dt * 2);
        l.yaw = Math.atan2(Math.sin(l.yaw), Math.cos(l.yaw)) * k;
        l.lift *= k;
      }
    }
    const v = Math.max(0, s.speed);
    const fov = id === 'head' ? 74 : 56 + Math.min(12, v * 0.45);
    if (Math.abs(camera.fov - fov) > 0.05 || camera.view?.enabled) {
      camera.fov = snap ? fov : camera.fov + (fov - camera.fov) * Math.min(1, dt * 4 + 0.02);
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
    if (id === 'head' && walking) {
      const h = s.heading + l.yaw;
      this.host.me().eyes(camera.position);
      // Un peu devant le visage : ni le masque, ni les spatules dans l'image.
      camera.position.add(new THREE.Vector3(Math.sin(h) * 0.16, 0.02, -Math.cos(h) * 0.16));
      const to = new THREE.Vector3(Math.sin(h) * 10, -1.4 + l.lift * 8 + Math.tan(s.pitch) * 4, -Math.cos(h) * 10);
      camera.lookAt(to.add(camera.position));
      this.camPos.copy(camera.position);
      this.camHeading = s.heading;
      return;
    }
    if (id === 'head') {
      this.model.root.updateMatrixWorld(true);
      this.model.eye(camera.position);
      const to = new THREE.Vector3(Math.sin(l.yaw) * 12, -1.6 + l.lift * 8, -Math.cos(l.yaw) * 12).applyQuaternion(this.model.root.quaternion);
      camera.lookAt(to.add(camera.position));
      this.camPos.copy(camera.position);
      return;
    }
    // À pied, le panneau du bas ne doit pas cacher ses jambes : on regarde plus bas, il remonte dans l'image.
    const sunk = walking && this.view ? 1 : 0;
    this.low = snap ? sunk : this.low + (sunk - this.low) * (1 - Math.exp(-dt * 4));
    const high = walking ? 0.85 - 0.2 * cam.back * this.low : 1;
    const turn = Math.atan2(Math.sin(s.heading - this.camHeading), Math.cos(s.heading - this.camHeading));
    this.camHeading += snap ? turn : turn * (1 - Math.exp(-dt * 3.4));
    this.camPitch += snap ? s.pitch - this.camPitch : (s.pitch - this.camPitch) * (1 - Math.exp(-dt * 3));
    const h = this.camHeading + l.yaw + (id === 'side' ? -1.35 : 0);
    const tilt = Math.max(0.04, Math.atan2(cam.up, cam.back) + l.lift);
    const upright = camera.aspect < 0.8;
    // Avec quelque chose derrière, on recule pour le voir.
    const { trailing } = this;
    const away = Math.hypot(cam.back, cam.up) * (upright ? 1.3 : 1) * (trailing ? 1.75 : 1);
    const slope = id === 'side' ? 0 : -Math.sin(this.camPitch) * Math.cos(l.yaw) * 0.6;
    const want = new THREE.Vector3(s.x - Math.sin(h) * away * Math.cos(tilt), s.z + high + away * (Math.sin(tilt) + slope), -(s.y - Math.cos(h) * away * Math.cos(tilt)));
    // Un talus derrière la machine : la caméra se lève avant de le toucher, sans à-coup.
    want.y = Math.max(want.y, this.ground.height(want.x, -want.z) + (walking ? 1.2 : 0.8));
    if (snap) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * (l.held ? 16 : 9 + v * 0.35)));
    const w = this.w!;
    const house = buildingAt(w, this.camPos.x, -this.camPos.z);
    const floor = this.ground.height(this.camPos.x, -this.camPos.z) + (house ? house.height + 2 : walking ? 0.9 : 0.65);
    if (this.camPos.y < floor) this.camPos.y = floor;
    // Un mur de gare entre la machine et la caméra : elle passe devant.
    const free = this.host.solids().sight(s.x, s.y, s.z + 2, this.camPos.x, -this.camPos.z, this.camPos.y);
    this.free = snap ? free : this.free + (free - this.free) * (1 - Math.exp(-dt * (free < this.free ? 14 : 3)));
    camera.position.set(s.x, s.z + 2, -s.y).lerp(this.camPos, this.free);
    const f = id === 'side' ? 0.3 : (trailing ? -3 : 2.6) * Math.cos(l.yaw);
    camera.lookAt(s.x + Math.sin(this.camHeading) * f, s.z + (trailing ? -0.9 : 0.95) - (upright ? 1.4 : 0) + Math.sin(this.camPitch) * f, -(s.y + Math.cos(this.camHeading) * f));
  }
}
