/**
 * Le mode « Nivoculteur » : en motoneige, à skis ou en snowboard sur tout le domaine, on répare les canons en panne, on les
 * allume, on les oriente, on les déplace ; à pied dans les salles des machines, on veille sur les
 * pompes et les compresseurs ; et l'ordinateur montre toute l'installation.
 *
 * Ce fichier relie les calculs (snowmaking.ts, faults.ts, guns.ts, sled.ts) aux commandes, au dessin
 * et à l'écran ; l'onglet Jeu (gameView.ts) lui prête sa scène, sa caméra et ses messages.
 */
import * as THREE from 'three';
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { sweep, touching, type Body, type Obstacles } from './bump';
import type { SnowSpray } from './effects';
import { alarmOf, CHECKS, fixesFor, nameOf, Shift, TIMES, type Fault, type Level, type Report } from './faults';
import type { GunModels, Lamp } from './gunModels';
import { driftOf, growPile, headings, heapFor, heapMax, isFan, landing, MOST_HEAPS, pileOfHeap, pisteOf, pisteOn, snowfall, throwOf, TILT, tiltOf, whyNotHere, type Heap } from './guns';
import { mine } from './bindings';
import { key, keyCap } from './keyCaps';
import { SNOW_KEYS, SNOW_TAPS, type ActId, type Press } from './keys';
import { Labels, type Label } from './labels';
import { PackMesh } from './packMesh';
import type { ParkGround } from './park';
import { gunState, machineState, PlantPc } from './plantPc';
import { doorModel, plantDoors, PlantRoom, type PlantDoor } from './plantRoom';
import { Plumes, type Plume } from './plumes';
import { meshHeight, pisteColor, pisteLabel } from './scene';
import type { CameraId } from './settings';
import { compass, SitePanel, windFrom, type SiteAct, type SiteView } from './sitePanel';
import { around, rideSled, SLED, startSled, towed, type Sled, type SledGround } from './sled';
import { SledModel } from './sledModel';
import { reflect } from './sky';
import { bestOpening, clockText, DAY, dayGoals, firstGuns, type Gun, makeNet, type Net, type NewGun, type Opening, progress, quality, replaceGuns, runNet, SPEC, tempAt, type Weather, weatherAt, wetBulb } from './snowmaking';
import { layPile, SnowPack, type Pile } from './snowpack';
import { buildingAt, cellIndex, FOREST, heightAt, PISTE, pisteAt, trueAltitude, type Cannon, type World } from './world';

/** Ce que l'onglet Jeu prête au nivoculteur. */
export interface SnowHost extends Obstacles {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  spray: SnowSpray;
  env(): THREE.Texture | undefined;
  step(): number;
  layer(): THREE.Material;
  parks(): ParkGround;
  cameraId(): CameraId;
  toast(msg: string, big?: boolean): void;
  touch(): boolean;
  /** Les canons dessinés, et vers où chacun souffle (radians) : communs à tous les modes. */
  models(): GunModels;
  aims(): number[];
  /** Un canon a changé : les obstacles, et l'enregistrement si `save`. `skip` : celui qu'on tire. */
  gunsChanged(save: boolean, skip?: number): void;
  /** Le plan vu de dessus, pour la carte de l'ordinateur. */
  plan(): HTMLCanvasElement;
  /** La trace laissée dans la neige. */
  trail(x: number, y: number, heading: number, on: boolean): void;
  /** Le poste est fini. */
  finished(r: Report): void;
  /** À skis ou en snowboard : où en est le skieur (aussi sur une remontée). `air` : pas les mains libres. */
  skier(): { x: number; y: number; z: number; heading: number; speed: number; air: boolean; view: number } | undefined;
  /** Chausse les skis à cet endroit ; sans endroit, déchausse. */
  glide(at?: { x: number; y: number; heading: number }): void;
  /** Passe de la motoneige aux skis, au snowboard, puis de nouveau à la motoneige. */
  swap(): void;
  /** Ce avec quoi on se déplace, en un mot. */
  rideName(): string;
}

const CAMS: Record<CameraId, { label: string; back: number; up: number }> = {
  near: { label: 'Proche', back: 5.2, up: 2.3 },
  normal: { label: 'Normale', back: 7.6, up: 3.4 },
  far: { label: 'Éloignée', back: 15, up: 8 },
  head: { label: 'Yeux du pilote', back: 0, up: 0 },
  side: { label: 'De côté', back: 6.5, up: 2.2 },
};
const BODY: Body = { round: 0.62, rounds: [1.15, -0.2, -1.2], brush: 0.15 };
/** Distance pour s'occuper d'un canon, ou entrer dans une salle (m). */
const REACH = 9;
const DOOR = 8;
/** Vitesse (m/s) à partir de laquelle la motoneige renverse un canon. */
const KNOCK = 2.5;
/** Les tas sont posés pour de vrai quand on en approche (m). */
const LAY = 230;

type Hold = keyof typeof SNOW_KEYS;
const DEG = 180 / Math.PI;
/** Ce qu'il y a à faire quelque part : une panne, ou un canon à régler. */
type Job = Fault | Gun;
const isFault = (j: Job): j is Fault => 'cause' in j;
/** Sous cette part de neige sur la piste, un canon est à tourner. */
const OFF = 0.5;
/** Ce que chaque difficulté demande de neige, pour une journée parfaite (part du possible). */
const ASK: Record<Level, number> = { debutant: 0.62, pro: 0.8 };

interface Day {
  w: World;
  net: Net;
  shift: Shift;
  seed: number;
  min: number;
  weather: Weather;
  pack: SnowPack;
  piles: Pile[];
  /** Le dessin de chaque tas, et ce que chaque canon avait fait la dernière fois qu'on a compté. */
  of: Map<Heap, Pile>;
  counted: number[];
  trend: { min: number; snow: number; wet: number }[];
  over: boolean;
}

const num = (v: number, d = 0) => v.toFixed(d).replace('.', ',').replace(/^-/, '−');
/** « TR8 n° 50 » ; sans numéro sur le plan, un repère : « TR8 (repère 154) ». */
const gunName = (c: Cannon, n: number) => `${SPEC[isFan(c) ? 'tr8' : 'rubis'].label} ${c.num !== undefined ? `n° ${c.num}` : `(repère ${n + 1})`}`;
const pisteNamed = (name: string) => (name === 'Sans nom' ? 'une piste sans nom' : `la piste « ${name} »`);
const lower = (s: string) => s[0].toLowerCase() + s.slice(1);
const upper = (s: string) => s[0].toUpperCase() + s.slice(1);
const meters = (d: number) => (d < 12 ? 'ici' : d < 1000 ? `${Math.round(d / 10) * 10} m` : `${num(d / 1000, 1)} km`);

export class SnowMode {
  active = false;
  /** La motoneige ; à skis, elle ne sert qu'à dire où l'on est. */
  s?: Sled;
  /** À skis ou en snowboard : c'est l'onglet Jeu qui fait glisser, avec les remontées. */
  private gliding = false;
  pointer = false;
  readonly root = el('div', { class: 'groom nivo', hidden: '' });
  private w?: World;
  private day?: Day;
  private level: Level = 'debutant';
  private doors: PlantDoor[] = [];
  private room?: PlantRoom;
  private model?: SledModel;
  private plumes?: Plumes;
  private mesh?: PackMesh;
  private ring?: THREE.Mesh;
  private pole?: THREE.Mesh;
  private entries?: THREE.Group;
  private keys = new Set<string>();
  private held: Partial<Record<Hold, boolean>> = {};
  private start?: { x: number; y: number; heading?: number; label: string };
  private clock = 0;
  private slow = 0;
  private tick = 0;
  private warned = -10;
  private saveAt = Infinity;
  private far = [Infinity, Infinity];
  private lamps: string[] = [];
  private iced = new Set<number>();
  private shown = 0;

  /** Le canon devant soi, le geste en cours, l'orientation ouverte, la liste des réparations ouverte. */
  private gun?: Gun;
  private busy?: { label: string; t: number; span: number; bad?: boolean; hold?: boolean; x: number; y: number; done(): void; /** À chaque image (0 à 1), et si l'on lâche avant la fin. */ during?(k: number): void; quit?(): void };
  private aiming = false;
  private fixing = false;
  private pressed = false;
  private seen: { fault: Fault; text: string; bad: boolean; id: string }[] = [];
  private target?: Job;
  /** Quand on a dit pour la dernière fois que le vent emportait la neige, et combien de canons c'était. */
  private blown = { at: -Infinity, count: 0 };
  /** Le canon tiré, et là où il était. */
  private tow?: { n: number; from: Pick<Cannon, 'x' | 'y' | 'moved' | 'dir'> };

  /** Part du recul de la caméra laissée libre par les murs des gares (1 : tout). */
  private free = 1;
  private camPos = new THREE.Vector3();
  private camHeading = 0;
  /** L'inclinaison que suit la caméra : en douceur, sans les petites secousses de la suspension. */
  private camPitch = 0;
  /** Pendant l'orientation : la caméra se place derrière le canon et le suit doucement. */
  private aimHeading?: number;
  private look = { yaw: 0, lift: 0, held: false, rest: 0 };

  private labels = new Labels();
  private bar = el('div', { class: 'groom-bar', role: 'toolbar', 'aria-label': 'Outils du nivoculteur' });
  private tools: Record<'pc' | 'next' | 'tow' | 'ride', { b: HTMLButtonElement; sub: HTMLElement }>;
  private hint = el('div', { class: 'groom-hint', hidden: '' });
  private rideLabel = el('span', {}, '');
  private guide = el('button', { type: 'button', class: 'nivo-guide', title: 'À faire ensuite (V)' }) as HTMLButtonElement;
  private arrow = el('i', { class: 'nivo-arrow' }, icon('arrow-big-up', 26));
  private guideName = el('b', {});
  private guideText = el('small', {});
  private status = el('p', { class: 'nivo-status' });
  private goals = el('ul', { class: 'nivo-goals' });
  private goalRows: { name: HTMLElement; bar: HTMLElement; part: HTMLElement }[] = [];
  private site = new SitePanel((id, down) => this.act(id, down), (what, deg) => this.turnTo(what, deg));
  readonly pads = el('div', { class: 'game-pads groom-pads' });
  private pc: PlantPc;

  constructor(private host: SnowHost) {
    const tool = (act: ActId, glyph: IconName, label: string, run: () => void, tip = label) => {
      const sub = el('small', {}, '');
      const b = el('button', { type: 'button', class: 'groom-tool', 'data-tip': tip }, icon(glyph, 22), el('span', {}, label), sub, keyCap(act)) as HTMLButtonElement;
      b.addEventListener('click', () => {
        b.blur();
        run();
      });
      this.bar.append(b);
      return { b, sub };
    };
    this.tools = {
      pc: tool('pc', 'monitor', 'Ordinateur', () => this.togglePc()),
      next: tool('next', 'alert', 'À faire', () => this.nextJob()),
      tow: tool('tow', 'cable', 'Remorque', () => this.toggleTow()),
      ride: tool('swap', 'swap', 'Changer', () => this.host.swap(), 'Motoneige, skis ou snowboard'),
    };
    this.tools.ride.b.querySelector('span')!.replaceWith(this.rideLabel);
    this.guide.append(this.arrow, el('span', {}, this.guideName, this.guideText));
    this.guide.addEventListener('click', () => {
      this.guide.blur();
      this.nextJob();
    });
    this.pc = new PlantPc({
      net: () => this.day!.net,
      shift: () => this.day!.shift,
      weather: () => this.day!.weather,
      minute: () => this.day!.min,
      world: () => this.w!,
      plan: () => host.plan(),
      me: () => this.s!,
      trend: () => this.day!.trend,
      gun: (g, on) => this.power(g, on),
      open: (g, o) => this.setOpening(g, o),
      ahead: (min) => weatherAt(this.day!.seed, min),
      machine: (m, on) => (m.on = on),
      auto: (on) => (this.day!.net.auto = on),
      pressure: (bar) => (this.day!.net.set = bar),
      rearm: (f) => this.rearm(f),
      target: (job) => {
        this.target = job;
        this.togglePc();
      },
      close: () => this.togglePc(),
    });
    this.buildPads();
    this.root.append(this.labels.root, el('div', { class: 'nivo-top' }, this.guide, this.goals, this.status), this.hint, el('div', { class: 'groom-low' }, this.site.root, this.bar), this.pads, this.pc.root);
  }

  // ---------- Début et fin ----------

  /** Les canons du domaine, dans l'ordre : la journée en cours les connaît par leur rang. */
  private known: string[] = [];

  /** Le domaine vient d'être (re)préparé : la journée continue, avec les canons qu'il a maintenant. */
  setWorld(w: World): void {
    // Le domaine est le même objet d'une préparation à l'autre : on compare avec la liste d'avant.
    const was = this.known;
    this.known = w.cannons.map((c, n) => `${c.key ?? n}|${isFan(c)}`);
    this.w = w;
    this.doors = plantDoors(w);
    this.ground.relief = w.relief;
    this.tow = undefined;
    this.gun = undefined;
    this.clearView();
    // Un autre plan : une autre journée.
    if (!this.known.some((k) => was.includes(k))) this.day = undefined;
    if (this.day) {
      const { net, shift } = this.day;
      for (const g of replaceGuns(net, was, this.known, (n) => this.newGun(n))) {
        shift.forget(g);
        if (this.target && (this.target === g || (isFault(this.target) && this.target.gun === g))) this.target = undefined;
      }
      net.guns.forEach((g, n) => (g.name = gunName(w.cannons[n], n)));
      this.day.counted = net.guns.map((g) => g.snow);
      // Même journée, nouveau relief (une autre pente, une autre finesse) : les tas sont reposés.
      Object.assign(this.day, { w, pack: new SnowPack(), piles: [], of: new Map() });
      this.day.net.guns.forEach((g) => {
        this.moved(g);
        this.settle(g);
      });
    }
    if (!this.active) return;
    if (!this.day) this.newDay();
    this.findFallen();
    this.makeView();
    // À skis, l'onglet Jeu a déjà reposé le skieur sur le nouveau relief.
    if (this.s && !(this.gliding && this.host.skier())) this.put(this.s.x, this.s.y, this.s.heading);
  }

  /** Débutant ou Pro, même en cours de journée. */
  set difficulty(level: Level) {
    this.level = level;
    if (!this.day || this.day.shift.level === level) return;
    this.day.shift.level = level;
    this.firstOpenings(this.day);
  }

  /** En Débutant, l'automate règle les canons sur le froid ; en Pro, ils sont réglés pour le froid d'à présent. */
  private firstOpenings(d: Day): void {
    for (const g of d.net.guns) g.open = this.level === 'debutant' ? 0 : (Math.max(1, bestOpening(wetBulb(tempAt(d.weather, g.alt), d.weather.rh))) as Opening);
  }

  /** La journée en cours, s'il y en a une. */
  get summary(): (Report & { min: number; over: boolean; guns: number; all: number }) | undefined {
    const d = this.day;
    return d && { ...d.shift.report(d.net), min: d.min, over: d.over, guns: d.net.guns.filter((g) => g.state === 'run').length, all: d.net.guns.length };
  }

  private newGun(n: number): NewGun {
    const w = this.w!;
    const c = w.cannons[n];
    const aim = this.host.aims()[n];
    return { n, kind: isFan(c) ? 'tr8' : 'rubis', name: gunName(c, n), piste: pisteOf(w, c, aim), alt: trueAltitude(w, heightAt(w, c.x, c.y)), on: false, hit: 0, over: '' };
  }

  private newDay(): void {
    const w = this.w!;
    const real = (d: PlantDoor | undefined) => d && trueAltitude(w, heightAt(w, d.x, d.y));
    const guns = w.cannons.map((_, n) => this.newGun(n));
    const alts = guns.map((g) => g.alt);
    const [low, high] = [Math.min(...alts, 1e5), Math.max(...alts, 0)];
    const one = real(this.doors.find((d) => d.which === 1)) ?? low - 20;
    const two = real(this.doors.find((d) => d.which === 2)) ?? Math.max(one + 100, high - 200);
    const net = makeNet(guns, [one, two]);
    const seed = Math.floor(Math.random() * 1000);
    const weather = weatherAt(seed, 0);
    firstGuns(net, seed, weather, 0.45);
    // L'installation tourne déjà depuis un moment quand on arrive.
    for (let t = 0; t < 30; t += 0.1) runNet(net, weather, 0.1);
    net.snow = net.useful = net.water = 0;
    net.fell = {};
    for (const g of net.guns) g.snow = 0;
    const shift = new Shift(this.level);
    shift.goals = dayGoals(net, seed, ASK[this.level]);
    shift.reach = (m) => this.doors.some((d) => d.which === (m.kind === 'boost' ? 2 : 1));
    this.day = { w, net, shift, seed, min: 0, weather, pack: new SnowPack(), piles: [], of: new Map(), counted: net.guns.map(() => 0), trend: [], over: false };
    this.firstOpenings(this.day);
    this.fallAll();
    this.blown = { at: -Infinity, count: 0 };
    this.target = undefined;
    this.record();
    for (const c of w.cannons) for (const h of c.heaps ?? []) this.pileFor(h, w.cannons.indexOf(c));
  }

  /** Une nouvelle journée : la neige faite jusqu'ici a été étalée, les canons restent à leur place. */
  freshDay(): void {
    this.dropTow();
    if (this.w) for (const c of this.w.cannons) c.heaps = undefined;
    this.day = undefined;
    this.host.gunsChanged(true);
    if (!this.active) return;
    this.clearView();
    this.newDay();
    this.makeView();
  }

  private clearView(): void {
    this.mesh?.dispose();
    this.mesh = undefined;
    this.entries?.removeFromParent();
    this.entries = undefined;
    this.lamps = [];
    this.iced.clear();
  }

  private makeView(): void {
    const { host } = this;
    const [w, d] = [this.w!, this.day!];
    if (!this.model) {
      this.model = new SledModel();
      reflect(this.model.root, host.env());
      this.pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 8).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#8f979f', roughness: 0.5, metalness: 0.4 }));
      this.ring = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#26c165', transparent: true, opacity: 0.85, depthWrite: false, depthTest: false, side: THREE.DoubleSide, toneMapped: false }));
      this.ring.renderOrder = 4;
    }
    this.plumes ??= host.touch() || host.step() > 1 ? new Plumes(18, 70) : new Plumes(36, 126);
    const reach = host.touch() || host.step() > 1 ? 120 : 180;
    this.mesh = new PackMesh(d.pack, d.piles, w, host.layer(), (x, y) => meshHeight(w, x, y, host.step()), reach, Math.max(1, w.cannons.length * MOST_HEAPS));
    this.entries = new THREE.Group();
    this.entries.add(...this.doors.map((q) => doorModel(q, (x, y) => meshHeight(w, x, y, host.step()))));
    reflect(this.entries, host.env());
    this.far = [Infinity, Infinity];
    this.show(this.active);
  }

  private show(on: boolean): void {
    const { scene } = this.host;
    for (const o of [this.model?.root, this.mesh?.group, this.plumes?.points, this.ring, this.pole, this.entries]) if (o) on ? scene.add(o) : scene.remove(o);
  }

  enter(at: { x: number; y: number; heading?: number; label: string }): void {
    if (!this.w) return;
    this.start = at;
    this.leaveRoom();
    this.dropTow();
    if (!this.active) {
      this.active = true;
      if (!this.day) this.newDay();
      if (!this.mesh) this.makeView();
      else this.show(true);
    }
    this.root.hidden = false;
    const [x, y, heading] = this.freeSpot(at);
    this.put(x, y, heading);
    this.stopBusy();
    this.aiming = this.fixing = false;
    this.findFallen();
  }

  /** Les canons couchés pendant les autres modes deviennent des missions. */
  private findFallen(): void {
    const d = this.day!;
    for (const g of d.net.guns) if (this.w!.cannons[g.n].down !== undefined && !g.fault?.down) d.shift.topple(g);
  }

  private stopBusy(): void {
    const b = this.busy;
    this.busy = undefined;
    b?.quit?.();
  }

  leave(): void {
    if (!this.active) return;
    this.active = false;
    this.dropTow();
    this.leaveRoom();
    this.pc.hide();
    this.root.hidden = true;
    this.release();
    this.stopBusy();
    this.show(false);
    // Dans les autres modes, les canons sont là, mais à l'arrêt.
    const models = this.host.models();
    this.w?.cannons.forEach((_, n) => models.lamp(n, 'off'));
    for (const n of this.iced) models.ice(n, false);
    this.lamps = [];
    this.iced.clear();
    this.save();
  }

  restart(): void {
    if (this.start) this.enter(this.start);
  }

  /** Enregistre les canons (leur place, leur orientation, leurs tas). */
  save(): void {
    this.saveAt = Infinity;
    this.host.gunsChanged(true, this.tow?.n);
  }

  private put(x: number, y: number, heading: number): void {
    this.layAround(x, y);
    this.s = startSled(x, y, heading, this.ground);
    this.camHeading = heading;
    this.aimHeading = undefined;
    this.look = { yaw: 0, lift: 0, held: false, rest: 0 };
    this.model?.update(this.s, 0);
    if (this.model) this.model.root.visible = !this.gliding;
    this.mesh?.sync(x, y, 999);
    this.host.glide(this.gliding ? { x, y, heading } : undefined);
    this.placeCamera(true, 0);
  }

  // ---------- Motoneige, skis ou snowboard ----------

  /** On a les skis ou le snowboard (peut-être posés devant la porte d'une salle). */
  get glides(): boolean {
    return this.gliding;
  }

  /** On glisse : l'onglet Jeu dessine le skieur et tient la caméra. */
  get skiing(): boolean {
    return this.gliding && !this.room;
  }

  /** Prend les skis (ou la motoneige), sur place. */
  mount(glide: boolean): void {
    if (glide === this.gliding) return;
    this.gliding = glide;
    this.aiming = this.fixing = false;
    this.stopBusy();
    this.release();
    if (glide) this.dropTow();
    // Dans une salle des machines, on les prend en sortant.
    if (this.active && this.s && !this.room) this.put(...this.freeSpot(this.s));
  }

  /** Ce qui empêche de changer maintenant ('' : rien). */
  get stuck(): string {
    if (this.room) return 'Sortez d’abord de la salle des machines.';
    if (this.tow) return 'Posez d’abord le canon.';
    const me = this.skiing ? this.host.skier() : undefined;
    return me?.air || Math.abs(this.s?.speed ?? 0) > 2.5 ? 'Arrêtez-vous pour changer.' : '';
  }

  /** L'ordinateur est ouvert. */
  get desk(): boolean {
    return this.pc.open;
  }
  /** Un geste en cours, ou l'ordinateur ouvert : on ne bouge pas. */
  get still(): boolean {
    return this.pc.open || !!this.busy?.hold || !!this.busy?.bad;
  }

  /** Quelque chose à faire ici : à skis, on s'arrête tout seul, et A ne fait pas sauter. */
  get near(): boolean {
    return !!this.view;
  }

  /** Gauche et droite tournent le canon, pas les skis. */
  get turning(): boolean {
    return this.aiming && !!this.gun;
  }

  /** L'épaisseur de neige des tas, sous les skis. */
  heap = (x: number, y: number): number => this.day?.pack.depth(x, y) ?? 0;

  /** Le skieur a bougé : la motoneige invisible le suit, et tout le reste avec elle. */
  private follow(s: Sled): void {
    const me = this.host.skier();
    if (!me) return;
    if (Math.hypot(me.x - s.x, me.y - s.y) > 40) {
      // Arrivé en haut d'une remontée : la neige y est posée tout de suite.
      this.layAround(me.x, me.y);
      this.mesh?.sync(me.x, me.y, 999);
    }
    Object.assign(s, { x: me.x, y: me.y, z: me.z, heading: me.heading, speed: me.speed, side: 0, air: me.air });
    this.camHeading = me.view;
  }

  /** Une place libre près d'un point : à plat, loin des obstacles. */
  private freeSpot(at: { x: number; y: number; heading?: number }): [number, number, number] {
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
        if (cost >= least || touching(w, this.host, BODY, { x, y, heading }, 0.6)) continue;
        [best, least] = [[x, y, heading], cost];
      }
    return best ?? [at.x, at.y, at.heading ?? 0];
  }

  // ---------- Le sol et la neige ----------

  private ground: SledGround = {
    height: (x, y) => this.host.parks().over(x, y, meshHeight(this.w!, x, y, this.host.step()), this.s?.z ?? -Infinity) + (this.day?.pack.depth(x, y) ?? 0),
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

  private pileFor(h: Heap, n: number): Pile {
    const d = this.day!;
    let p = d.of.get(h);
    if (!p) {
      p = pileOfHeap(h, isFan(this.w!.cannons[n]), n, pisteOn(this.w!, h.x, h.y));
      d.of.set(h, p);
      d.piles.push(p);
    }
    return p;
  }

  private settle(g: Gun): void {
    for (const h of this.w!.cannons[g.n].heaps ?? []) this.pileFor(h, g.n);
  }

  private layAround(x: number, y: number): void {
    const d = this.day!;
    for (const p of d.piles) if (!p.laid && Math.hypot(p.x - x, p.y - y) < LAY) layPile(d.pack, p);
  }

  /** La neige faite depuis la dernière fois s'ajoute aux tas. */
  private grow(): void {
    const [d, w] = [this.day!, this.w!];
    const aims = this.host.aims();
    for (const g of d.net.guns) {
      const made = g.snow - d.counted[g.n];
      if (made < 0.4) continue;
      d.counted[g.n] = g.snow;
      const c = w.cannons[g.n];
      const at = landing(w, c, aims[g.n], d.weather);
      const before = c.heaps?.slice();
      const h = heapFor(c, at.x, at.y, aims[g.n]);
      const p = this.pileFor(h, g.n);
      // Un vieux tas oublié (le canon en a trop) quitte aussi la neige.
      for (const o of before ?? []) if (!c.heaps!.includes(o)) this.forget(o, isFan(c));
      h.volume = Math.min(heapMax(isFan(c)), h.volume + made);
      if (h.volume > p.volume + 0.2) growPile(d.pack, p, isFan(c), h.volume);
    }
    this.far = [Infinity, Infinity];
  }

  private forget(h: Heap, fan: boolean): void {
    const d = this.day!;
    const p = d.of.get(h);
    if (!p) return;
    growPile(d.pack, p, fan, 0.02);
    d.of.delete(h);
    d.piles.splice(d.piles.indexOf(p), 1);
  }

  // ---------- Les canons ----------

  private power(g: Gun, on: boolean): void {
    if (this.tow?.n === g.n) return this.host.toast('Posez d’abord ce canon.');
    g.on = on;
  }

  /** Règle l'ouverture d'un canon : 1, 2 ou 3, ou 0 pour la laisser à l'automate. */
  private setOpening(g: Gun, open: Opening): void {
    g.open = open;
  }

  /** Où tombe la neige de ce canon, avec le vent d'à présent. */
  private fall(g: Gun): ReturnType<typeof snowfall> {
    const w = this.w!;
    const at = snowfall(w, w.cannons[g.n], this.host.aims()[g.n], this.day!.weather);
    g.hit = at.hit;
    g.over = at.piste ? w.pistes[at.piste - 1].name || 'Sans nom' : '';
    return at;
  }
  private fallAll(): void {
    for (const g of this.day!.net.guns) this.fall(g);
  }

  /** Ce qui ne va pas avec le réglage de ce canon ; rien s'il souffle bien. */
  private wrong(g: Gun): string {
    if (g.fault || !g.on || g.state !== 'run') return '';
    if (g.hit < OFF) return 'sa neige tombe à côté de la piste';
    const q = quality(g.slush);
    return q === 'good' ? '' : q === 'damp' ? 'neige humide, trop ouvert' : 'il fait de la glace, trop ouvert';
  }

  /** Tout ce qu'il y a à faire : les pannes, puis les canons mal réglés, du plus proche au plus loin. */
  private jobs(): Job[] {
    const [d, w, s] = [this.day!, this.w!, this.s!];
    const far = (g: Gun) => Math.hypot(w.cannons[g.n].x - s.x, w.cannons[g.n].y - s.y);
    return [...d.shift.open, ...d.net.guns.filter((g) => this.wrong(g)).sort((a, b) => far(a) - far(b))];
  }

  /** Tourne ou incline le canon devant soi. */
  private turnTo(what: 'dir' | 'tilt', deg: number): void {
    const g = this.gun;
    if (!g) return;
    const c = this.w!.cannons[g.n];
    const t = TILT[g.kind];
    if (what === 'dir') this.host.aims()[g.n] = c.dir = deg / DEG;
    else c.tilt = Math.max(t.min, Math.min(t.max, deg / DEG));
    this.moved(g);
    this.saveAt = this.clock + 1.5;
  }

  /** Remet le canon à sa place dans le décor, et regarde où tombe sa neige. */
  private moved(g: Gun): void {
    const w = this.w!;
    const c = w.cannons[g.n];
    const dir = this.host.aims()[g.n];
    this.host.models().set(g.n, { x: c.x, y: c.y, z: heightAt(w, c.x, c.y) - 0.1, dir, tilt: tiltOf(c), mobile: !!c.moved });
    if (this.iced.has(g.n)) this.host.models().ice(g.n, true);
    this.fall(g);
    g.piste = pisteOf(w, c, dir);
    g.alt = trueAltitude(w, heightAt(w, c.x, c.y));
    g.zone = g.alt > this.day!.net.alt[1] - 40 ? 2 : 1;
  }

  private toggleTow(): void {
    const s = this.s;
    if (!s || this.room || this.busy) return;
    if (this.gliding) return this.host.toast(`Un canon se tire en motoneige${this.host.touch() ? '' : ' (X pour la prendre)'}.`);
    if (this.tow) return this.setDown();
    const g = this.gun;
    if (!g) return this.host.toast('Approchez-vous d’un canon pour l’accrocher.');
    if (g.fault) return this.host.toast('Il est en panne : réparez-le avant de le déplacer.');
    const c = this.w!.cannons[g.n];
    this.tow = { n: g.n, from: { x: c.x, y: c.y, moved: c.moved, dir: c.dir } };
    g.on = false;
    c.moved = true;
    s.tow = true;
    s.behind = s.heading;
    this.aiming = false;
    this.gun = undefined;
    this.host.gunsChanged(false, g.n);
    this.host.toast(`${g.name} accroché : posez-le au bord d’une piste.`);
  }

  private setDown(): void {
    const [s, w, t] = [this.s!, this.w!, this.tow!];
    if (Math.abs(s.speed) > 1.5) return this.host.toast('Arrêtez-vous pour poser le canon.');
    const [x, y] = towed(s);
    const why = whyNotHere(w, t.n, x, y);
    if (why) return this.host.toast(`Impossible ici : ${why}.`);
    const c = w.cannons[t.n];
    [c.x, c.y] = [x, y];
    // Il se tourne tout seul vers la piste ; on peut ensuite le régler.
    c.dir = undefined;
    const aims = this.host.aims();
    c.dir = aims[t.n] = headings(w)[t.n];
    this.tow = undefined;
    s.tow = false;
    const g = this.day!.net.guns[t.n];
    this.moved(g);
    this.host.gunsChanged(true);
    this.gun = g;
    this.aiming = true;
    this.host.toast(`${g.name} posé${g.hit >= OFF ? ` : il enneige ${pisteNamed(g.over)}` : ''}. Orientez-le, puis allumez-le.`);
  }

  /** On s'en va avec un canon accroché : il retourne là où il était. */
  private dropTow(): void {
    const t = this.tow;
    if (!t || !this.day) return;
    this.tow = undefined;
    if (this.s) this.s.tow = false;
    Object.assign(this.w!.cannons[t.n], t.from);
    this.moved(this.day.net.guns[t.n]);
    this.host.gunsChanged(false);
  }

  // ---------- Les pannes ----------

  private rearm(f: Fault): void {
    const { shift } = this.day!;
    if (shift.rearm(f)) this.fixed(f, `${nameOf(f)} réarmé : il repart.`);
    else this.host.toast(`${nameOf(f)} : le réarmement ne change rien, il faut aller voir.`);
  }

  private fixed(f: Fault, msg: string): void {
    const { shift } = this.day!;
    if (this.target === f) this.target = undefined;
    this.seen = this.seen.filter((q) => q.fault !== f);
    this.fixing = false;
    const left = shift.open.length;
    this.host.toast(`${msg}${left ? ` Encore ${left} panne${left > 1 ? 's' : ''}.` : ''}`);
  }

  /** Le canon est de nouveau debout ; reste à réparer ce que la chute a cassé. */
  private raised(g: Gun, f: Fault): void {
    f.down = false;
    this.w!.cannons[g.n].down = undefined;
    this.moved(g);
    this.host.gunsChanged(true, this.tow?.n);
    this.host.toast(`${g.name} est debout. ${this.day!.shift.level === 'pro' ? 'Reste à trouver ce qui a cassé.' : `${f.cause.name} : il faut ${lower(f.cause.fix)}.`}`);
  }

  private nextJob(): void {
    const list = this.jobs();
    if (!list.length) return this.host.toast('Rien à réparer ni à régler : tout tourne.');
    this.target = list[(this.target ? list.indexOf(this.target) + 1 : 0) % list.length];
  }

  /** Où aller : au canon, ou à la porte de la salle des machines. */
  private spotOf(f: Job): { x: number; y: number } {
    if (!isFault(f)) return this.w!.cannons[f.n];
    if (f.gun) return this.w!.cannons[f.gun.n];
    return this.doors.find((d) => d.which === (f.machine!.kind === 'boost' ? 2 : 1)) ?? this.s!;
  }

  /** La panne de ce qu'on a devant soi. */
  private get here(): Fault | undefined {
    return this.room ? this.room.near()?.machine?.fault : this.gun?.fault;
  }

  private do(label: string, span: number, done: () => void, more: Partial<Pick<NonNullable<SnowMode['busy']>, 'bad' | 'hold' | 'during' | 'quit'>> = {}): void {
    const { x, y } = this.place();
    this.busy = { label, span, t: 0, done, x, y, ...more };
  }

  /** Un geste du panneau. */
  private act(id: string, down: boolean): void {
    if (id === 'fix' || id === 'raise') this.pressed = down;
    if (!down) return;
    if (this.busy) return;
    const [d, g, f] = [this.day!, this.gun, this.here];
    const [what, arg] = id.split(':');
    const spot = this.room?.near();
    const run: Record<string, () => void> = {
      power: () => g && this.power(g, !g.on),
      aim: () => (this.aiming = !!g && !g.fault && !this.aiming),
      open: () => g && !g.fault && this.setOpening(g, +arg as Opening),
      tow: () => this.toggleTow(),
      enter: () => this.enterRoom(+arg as 1 | 2),
      exit: () => this.leaveRoom(),
      pc: () => this.togglePc(),
      machine: () => spot?.machine && (spot.machine.on = !spot.machine.on),
      fix: () => f && this.do(`${f.cause.fix}…`, TIMES.hold, () => (d.shift.repair(f, f.cause.id), this.fixed(f, `${nameOf(f)} réparé !`)), { hold: true }),
      raise: () => g && f && this.do('On le relève…', TIMES.lift, () => this.raised(g, f), { hold: true, during: (k) => this.host.models().raise(g.n, k), quit: () => this.host.models().fall(g.n) }),
      list: () => (this.fixing = !this.fixing),
      look: () => {
        const c = f && CHECKS[f.cause.on].find((q) => q.id === arg);
        if (!f || !c) return;
        this.do(`${c.label}…`, TIMES.look, () => {
          const text = d.shift.look(f, c);
          this.seen = [...this.seen.filter((q) => q.fault === f && q.id !== c.id), { fault: f, id: c.id, text, bad: text !== c.fine }];
        });
      },
      repair: () => {
        const c = f && fixesFor(f).find((q) => q.id === arg);
        if (!f || !c) return;
        this.do(`${c.fix}…`, TIMES.repair, () => {
          if (d.shift.repair(f, c.id)) return this.fixed(f, `${f.cause.name} : réparé !`);
          this.do('Ce n’était pas ça : on remonte tout…', TIMES.wrong, () => (this.fixing = false), { bad: true });
        });
      },
    };
    run[what]?.();
  }

  // ---------- Les salles des machines et l'ordinateur ----------

  private enterRoom(which: 1 | 2): void {
    this.room = new PlantRoom(which, this.day!.net, this.host.env());
    this.look = { yaw: 0, lift: 0, held: false, rest: 0 };
    this.root.classList.add('indoors');
    this.release();
  }

  private leaveRoom(): void {
    if (!this.room) return;
    this.room.dispose();
    this.room = undefined;
    this.root.classList.remove('indoors');
    this.look = { yaw: 0, lift: 0, held: false, rest: 0 };
    this.release();
    // On a pu changer d'avis à l'intérieur.
    if (this.active && this.s && this.gliding !== !!this.host.skier()) this.put(...this.freeSpot(this.s));
    this.placeCamera(true, 0);
  }

  /** La scène à dessiner à la place du domaine, à l'intérieur. */
  get inside(): THREE.Scene | undefined {
    return this.room?.scene;
  }

  private togglePc(): void {
    if (this.pc.open) return this.pc.hide();
    if (!this.day) return;
    this.release();
    if (this.gun) this.pc.pick(this.gun);
    this.pc.show(this.day.shift.open.length ? 'alarmes' : 'vue');
  }

  /** Échap ferme d'abord l'ordinateur. Renvoie `true` si c'est fait. */
  escape(): boolean {
    if (!this.pc.open) return false;
    this.pc.hide();
    return true;
  }

  // ---------- Les commandes ----------

  key(e: Press, down: boolean): boolean {
    const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
    if (this.pc.open) {
      if (down && e.code === 'KeyP' && !e.repeat) this.togglePc();
      return e.code === 'KeyP';
    }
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
    const does = {
      pc: () => this.togglePc(),
      next: () => this.nextJob(),
      tow: () => this.toggleTow(),
      aim: () => this.act('aim', true),
      list: () => this.act('list', true),
      swap: () => this.host.swap(),
    };
    const tap = SNOW_TAPS[e.code];
    const run = digit ? () => this.digit(+digit[1]) : tap && does[tap];
    if (!run) return false;
    if (!e.repeat) run();
    return true;
  }

  /** À skis : la touche est-elle pour les canons (sinon, elle fait skier) ? */
  private skiKey(code: string): boolean {
    if (['KeyP', 'KeyV', 'KeyT', 'KeyX'].includes(code)) return true;
    if (SNOW_KEYS.act.includes(code) || code === 'KeyO' || code === 'KeyF') return !!this.view;
    if ([...SNOW_KEYS.turnLeft, ...SNOW_KEYS.turnRight, ...SNOW_KEYS.raise, ...SNOW_KEYS.lower].includes(code)) return this.turning;
    const n = /^(?:Digit|Numpad)([0-9])$/.exec(code)?.[1];
    return !!n && !!this.view?.groups.some((g) => g.acts.some((a) => a.key === n));
  }

  /** La touche « Agir » : ce qu'il y a de plus utile ici. */
  private main(down: boolean): void {
    const acts = this.view?.groups.flatMap((g) => g.acts);
    const a = acts?.find((q) => q.id === this.picked) ?? acts?.find((q) => q.primary);
    if (a) this.act(a.id, down);
    else this.pressed = false;
  }

  /** À la manette, en Pro : la croix choisit quoi regarder ou réparer, A le fait. */
  private picked = '';
  private step(by: number): void {
    const acts = this.view?.state.cls === 'fault' ? this.view.groups.flatMap((g) => g.acts) : [];
    if (acts.length < 2) return;
    const i = acts.findIndex((q) => q.id === this.picked);
    this.picked = acts[i < 0 ? (by > 0 ? 0 : acts.length - 1) : (i + by + acts.length) % acts.length].id;
  }

  private digit(n: number): void {
    const a = this.view?.groups.flatMap((g) => g.acts).find((q) => q.key === String(n));
    if (a) this.act(a.id, true);
  }

  release(): void {
    this.keys.clear();
    this.held = {};
    this.pressed = false;
  }

  /** Un cran de molette tourne le canon qu'on oriente (1 : vers la droite). Renvoie `true` s'il a servi. */
  turnWheel(way: number): boolean {
    if (!this.aiming || !this.gun) return false;
    this.turnTo('dir', this.host.aims()[this.gun.n] * DEG + way * 4);
    return true;
  }

  drag(dx: number, dy: number): void {
    if (this.skiing && !this.turning) return;
    this.look.held = true;
    this.look.yaw += dx * (this.room ? -0.004 : 0.007);
    this.look.lift = Math.max(-0.5, Math.min(1, this.look.lift + dy * 0.004 * (this.room ? -1 : 1)));
  }

  drop(): void {
    this.look.held = false;
    this.look.rest = 0;
  }

  private on(k: Hold): boolean {
    return !!this.held[k] || SNOW_KEYS[k].some((c) => this.keys.has(c));
  }

  private padWas: Record<number, boolean> = {};
  private input(dt: number): { go: number; turn: number; dir: number; tilt: number } {
    const one = (a: Hold, b: Hold) => (this.on(a) ? 1 : 0) - (this.on(b) ? 1 : 0);
    const out = { go: one('go', 'back'), turn: one('right', 'left'), dir: one('turnRight', 'turnLeft'), tilt: one('raise', 'lower') };
    const g = [...(navigator.getGamepads?.() ?? [])].find((x) => x?.connected);
    if (!g) return out;
    const v = (i: number) => g.buttons[i]?.value ?? 0;
    const x = g.axes[0] ?? 0;
    if (Math.abs(x) > 0.12) out.turn = x;
    if (this.room && Math.abs(g.axes[1] ?? 0) > 0.2) out.go = -g.axes[1];
    if (v(7) > 0.05 || v(6) > 0.05) out.go = v(7) - v(6);
    if (v(14) || v(15)) out.dir = v(15) ? 1 : -1;
    if (v(12) || v(13)) out.tilt = v(12) ? 1 : -1;
    const once: [number, (down: boolean) => void][] = [
      [0, (down) => this.main(down)],
      [2, (down) => down && this.act('aim', true)],
      [3, (down) => down && this.toggleTow()],
      [4, (down) => down && this.togglePc()],
      [5, (down) => down && this.nextJob()],
      [12, (down) => down && this.step(-1)],
      [14, (down) => down && this.step(-1)],
      [13, (down) => down && this.step(1)],
      [15, (down) => down && this.step(1)],
    ];
    for (const [i, run] of once) {
      const p = v(i) > 0.5;
      // À skis, A, X, Y et la croix ne servent aux canons que devant l'un d'eux ; en l'air, tout sert aux figures.
      const mine = !this.skiing || (!this.s?.air && (!!this.view || i === 4 || i === 5));
      if (p !== !!this.padWas[i] && (mine || !p)) run(p && mine);
      this.padWas[i] = p;
    }
    const [lx, ly] = [g.axes[2] ?? 0, g.axes[3] ?? 0];
    if (Math.hypot(lx, ly) > 0.2) this.drag(lx * dt * 320, ly * dt * 260);
    else if (this.look.held && !this.pointer) this.drop();
    return out;
  }

  private buildPads(): void {
    const pad = (key: Hold, label: string, glyph: IconName, cls: string) => {
      const b = el('button', { type: 'button', class: `game-pad ${cls}`, 'aria-label': label }, icon(glyph, 30), el('span', {}, label));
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

  // ---------- À chaque image ----------

  private place(): { x: number; y: number } {
    return this.room ? this.room.walker : this.s!;
  }

  update(dt: number, paused: boolean): void {
    const [s, w, d] = [this.s, this.w, this.day];
    if (!s || !w || !d || !this.model || !this.mesh) return;
    if (!paused) {
      this.clock += dt;
      if (this.skiing) this.follow(s);
      const inp = this.input(dt);
      const { still } = this;
      // Canon à orienter, machine arrêtée : gauche et droite tournent le canon.
      if (this.turning && !inp.go && Math.abs(s.speed) < 0.4) [inp.dir, inp.turn] = [inp.dir || inp.turn, 0];
      const [go, turn] = still ? [0, 0] : [inp.go, inp.turn];
      if (this.room) {
        // Regarder autour de soi avec le doigt tourne aussi la marche.
        if (this.look.yaw && !this.look.held) {
          this.room.walker.heading += this.look.yaw;
          this.look.yaw = 0;
        }
        this.room.walk(go, turn, dt);
      } else {
        if (this.on('go') && still && !this.pc.open) this.stopBusy();
        if (!this.gliding) {
          const from = { x: s.x, y: s.y };
          rideSled(s, { go, turn }, dt, this.ground);
          // Lancée, elle ne passe pas à travers un pylône entre deux images.
          sweep(from, s, (x, y) => !!touching(w, this.host, BODY, { x, y, heading: s.heading }), 0.5);
          this.bump(s);
          this.powder(s, go, dt);
        }
        this.leaks(s, dt);
        if (this.turning && (inp.dir || inp.tilt)) {
          const g = this.gun!;
          if (inp.dir) this.turnTo('dir', (this.host.aims()[g.n] + inp.dir * dt * 0.7) * DEG);
          if (inp.tilt) this.turnTo('tilt', (tiltOf(w.cannons[g.n]) + inp.tilt * dt * 0.35) * DEG);
        }
      }
      this.work(dt);
      this.passTime(dt);
    }
    this.room?.update(paused ? 0 : dt);
    if (!this.room) {
      if (!this.gliding) this.model.update(s, paused ? 0 : dt);
      this.drawTow(s, w);
      this.drawRing(s, w);
      this.mesh.sync(this.host.camera.position.x, -this.host.camera.position.z, 4);
      this.plumes!.update(paused ? 0 : dt, d.weather.wind, d.weather.from);
    }
    this.root.classList.toggle('pc-open', this.pc.open);
    if (!paused) {
      this.placeCamera(false, dt);
      this.pc.update(dt);
    }
    this.drawHud(s, d);
    this.drawLabels(s, d, paused);
  }

  /** L'installation, les pannes, la neige qui s'entasse. */
  private passTime(dt: number): void {
    const [s, w, d] = [this.s!, this.w!, this.day!];
    d.min += (dt * DAY.speed) / 60;
    d.weather = weatherAt(d.seed, d.min);
    runNet(d.net, d.weather, dt);
    // À skis, un canon plus haut est plus « loin » : il faut prendre une remontée.
    const up = (g: Gun) => (this.gliding ? Math.max(0, g.alt - trueAltitude(w, s.z)) * 2.5 : 0);
    const f = d.shift.tick(dt, d.net, (g) => Math.hypot(w.cannons[g.n].x - s.x, w.cannons[g.n].y - s.y) + up(g));
    if (f) {
      this.target ??= f;
      if (f.down && w.cannons[f.gun!.n].down === undefined) {
        // Une dameuse l'a accroché en passant sur la piste : il est tombé vers l'extérieur.
        this.host.knock(f.gun!.n, this.host.aims()[f.gun!.n] + Math.PI + (Math.random() - 0.5), this.tow?.n);
        this.host.toast(`Alarme : ${nameOf(f)} renversé par une dameuse !`);
      } else this.host.toast(`Alarme : ${nameOf(f)}, ${alarmOf(f, d.shift.level).toLowerCase()}.`);
    }
    if (this.target && (isFault(this.target) ? !d.shift.open.includes(this.target) : !this.wrong(this.target) && this.gun !== this.target)) this.target = undefined;
    this.target ??= d.shift.open[0];
    const last = d.trend[d.trend.length - 1];
    if (!last || d.min - last.min >= 5) this.record();
    this.tick += dt;
    if (this.tick > 0.25) {
      this.tick = 0;
      this.signs(d);
      this.nearGun(s, w, d);
    }
    this.slow += dt;
    if (this.slow > 1.6) {
      this.slow = 0;
      this.fallAll();
      this.windy(d);
      this.grow();
      this.layAround(s.x, s.y);
    }
    const { camera } = this.host;
    if (!this.room && Math.hypot(camera.position.x - this.far[0], -camera.position.z - this.far[1]) > 15) {
      this.far = [camera.position.x, -camera.position.z];
      this.mesh!.far(...(this.far as [number, number]), false);
    }
    if (this.clock > this.saveAt) this.save();
    if (d.min >= DAY.minutes && !d.over) {
      d.over = true;
      this.pc.hide();
      this.save();
      this.host.finished(d.shift.report(d.net));
    }
  }

  /** Le vent a tourné : il emporte la neige de plus en plus de canons. On le dit, pas trop souvent. */
  private windy(d: Day): void {
    const count = d.net.guns.filter((g) => g.state === 'run' && g.hit < OFF).length;
    if (count < this.blown.count) this.blown.count = count;
    if (count >= this.blown.count + 3 && this.clock - this.blown.at > 60) {
      this.blown = { at: this.clock, count };
      this.host.toast(`Vent de ${num(d.weather.wind * 3.6)} km/h : la neige de ${count} canons tombe à côté des pistes. Allez les tourner.`);
    }
  }

  private record(): void {
    const d = this.day!;
    d.trend.push({ min: d.min, snow: d.net.guns.reduce((a, g) => a + g.rate, 0), wet: wetBulb(tempAt(d.weather, 1650), d.weather.rh) });
  }

  /** Le canon à portée : celui qu'on dépanne d'abord, sinon le plus proche. */
  private nearGun(s: Sled, w: World, d: Day): void {
    if (this.room || this.tow || (this.gliding && s.air)) return void (this.gun = undefined);
    if (this.busy) return;
    let best: Gun | undefined;
    let least = Infinity;
    for (const g of d.net.guns) {
      const c = w.cannons[g.n];
      const dist = Math.hypot(c.x - s.x, c.y - s.y);
      if (dist > REACH + (g === this.gun ? 1.5 : 0)) continue;
      const cost = dist - (g.fault ? 6 : 0) - (g === this.gun ? 1.5 : 0);
      if (cost < least) [best, least] = [g, cost];
    }
    if (best && Math.abs(s.speed) > (this.gun === best ? 4 : 2.2)) best = undefined;
    if (best === this.gun) return;
    this.gun = best;
    this.aiming = this.fixing = false;
  }

  /** Voyants, glace, et panaches des canons les plus proches. */
  private signs(d: Day): void {
    const [w, models] = [this.w!, this.host.models()];
    const beat = this.clock % 1 < 0.55;
    const { camera } = this.host;
    const blowing: { g: Gun; d: number }[] = [];
    for (const g of d.net.guns) {
      const look = g.fault?.cause.look;
      const lamp: Lamp = g.fault ? (look === 'dark' ? 'dark' : 'fault') : g.state === 'run' ? 'run' : g.on ? 'wait' : 'off';
      const key = lamp === 'fault' ? `fault${beat}` : lamp;
      if (this.lamps[g.n] !== key) {
        this.lamps[g.n] = key;
        models.lamp(g.n, lamp, lamp !== 'fault' || beat);
      }
      const ice = look === 'ice';
      if (ice !== this.iced.has(g.n)) {
        models.ice(g.n, ice);
        if (ice) this.iced.add(g.n);
        else this.iced.delete(g.n);
      }
      if (g.flow > 0.3 && this.tow?.n !== g.n) blowing.push({ g, d: Math.hypot(w.cannons[g.n].x - camera.position.x, w.cannons[g.n].y + camera.position.z) });
    }
    blowing.sort((a, b) => a.d - b.d);
    const aims = this.host.aims();
    // Le jet d'un ventilateur est long : deux panaches pour les plus proches.
    const jets = [...blowing.slice(0, 5).filter(({ g }) => g.kind === 'tr8'), ...blowing].slice(0, this.plumes!.slots);
    this.shown = jets.length;
    this.plumes!.show(
      jets.map(({ g }): Plume => {
        const [from, aim] = [new THREE.Vector3(), new THREE.Vector3()];
        models.muzzle(g.n, from, aim);
        const at = landing(w, w.cannons[g.n], aims[g.n], d.weather);
        const effect = g.fault?.cause.effect;
        return { from, aim, to: new THREE.Vector3(at.x, this.ground.height(at.x, at.y) + 0.1, -at.y), fan: g.kind === 'tr8', power: Math.max(0.3, Math.min(1, g.flow / (g.kind === 'tr8' ? 18 : 11))) * (effect === 'half' ? 0.55 : 1), water: effect === 'water' ? 1 : Math.min(0.9, g.slush) };
      }),
    );
  }

  /** Le geste en cours avance ; il s'arrête si l'on s'éloigne ou qu'on lâche le bouton. */
  private work(dt: number): void {
    const b = this.busy;
    if (!b) return;
    const { x, y } = this.place();
    const gone = Math.hypot(x - b.x, y - b.y) > (this.room ? 1.2 : 3.5) || (!this.room && !this.gun);
    if (gone || (b.hold && !this.pressed)) return this.stopBusy();
    b.t += dt;
    b.during?.(Math.min(1, b.t / b.span));
    if (b.t < b.span) return;
    this.busy = undefined;
    b.done();
  }

  private bump(s: Sled): void {
    const t = touching(this.w!, this.host, BODY, s);
    if (!t) return;
    const l = Math.hypot(t.dx, t.dy) || 1;
    const k = Math.min(l, 0.6) / l;
    s.x += t.dx * k;
    s.y += t.dy * k;
    const into = -(Math.sin(s.heading) * t.dx + Math.cos(s.heading) * t.dy) / l;
    if (into * s.speed <= 0) return;
    const hit = Math.abs(s.speed) * Math.abs(into);
    const gun = t.gun === undefined || t.gun === this.tow?.n ? undefined : this.day!.net.guns[t.gun];
    if (gun && hit > KNOCK && this.w!.cannons[gun.n].down === undefined) {
      // Il tombe du côté opposé à la machine.
      this.host.knock(gun.n, Math.atan2(-t.dx, -t.dy), this.tow?.n);
      const f = this.day!.shift.topple(gun);
      this.target ??= f;
      this.aiming = false;
      this.warned = this.clock;
      this.host.toast(`${gun.name} renversé ! Relevez-le, puis réparez ce qui a cassé.`);
    }
    // En frôlant, on glisse le long ; de face, on s'arrête net.
    s.speed *= 1 - Math.min(1, Math.abs(into) ** 2 * 1.25);
    if (hit > 3 && this.clock - this.warned > 4) {
      this.warned = this.clock;
      this.host.toast(t.what === 'tree' ? 'Un sapin !' : t.what === 'house' ? 'Attention au bâtiment !' : t.what === 'fence' ? 'Un filet : contournez-le.' : t.what === 'lift' ? 'Attention à la gare !' : t.what === 'pylon' ? 'Attention au pylône !' : 'Attention à l’obstacle !');
    }
  }

  /** La neige soulevée par la chenille et les skis, et la trace. */
  private powder(s: Sled, go: number, dt: number): void {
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

  /** L'eau qui gicle des flexibles percés. */
  private leaks(s: Sled, dt: number): void {
    for (const f of this.day!.shift.open) {
      if (f.cause.look !== 'leak' || !f.gun) continue;
      const g = this.w!.cannons[f.gun.n];
      if (Math.hypot(g.x - s.x, g.y - s.y) < 90 && Math.random() < dt * 26) this.host.spray.emit(1, g.x + 0.6, g.y + 0.1, this.ground.height(g.x, g.y) + 0.15, 1.6, 0.8, 2.6);
    }
  }

  private drawTow(s: Sled, w: World): void {
    const pole = this.pole!;
    pole.visible = !!this.tow;
    if (!this.tow) return;
    const [x, y] = towed(s);
    const z = this.ground.height(x, y);
    const [hx, hy] = around(s, -SLED.hitch);
    const [fx, fy] = [x + Math.sin(s.behind) * 1.2, y + Math.cos(s.behind) * 1.2];
    const [bx, by] = [x - Math.sin(s.behind) * 1.2, y - Math.cos(s.behind) * 1.2];
    const pitch = Math.atan2(this.ground.height(fx, fy) - this.ground.height(bx, by), 2.4);
    const pose = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, -s.behind, 0, 'YXZ')).setPosition(x, z, -y);
    const fan = isFan(w.cannons[this.tow.n]);
    // La perche voyage couchée vers l'arrière ; le ventilateur, fût à plat.
    this.host.models().set(this.tow.n, { x, y, z, dir: fan ? 0 : Math.PI, tilt: fan ? 0 : 1.36, pose, mobile: true });
    const [a, b] = [new THREE.Vector3(hx, s.z + 0.48, -hy), new THREE.Vector3(fx, this.ground.height(fx, fy) + (fan ? 0.45 : 0.35), -fy)];
    pole.position.copy(a).add(b).multiplyScalar(0.5);
    pole.scale.set(1, 1, a.distanceTo(b));
    pole.lookAt(b);
  }

  /** Le rond au sol : là où tombera la neige, ou là où l'on peut poser le canon. */
  private drawRing(s: Sled, w: World): void {
    const ring = this.ring!;
    const g = this.aiming ? this.gun : undefined;
    ring.visible = !!g || !!this.tow;
    if (!ring.visible) return;
    let [x, y] = [0, 0];
    let good = false;
    if (g) {
      const c = w.cannons[g.n];
      const at = this.fall(g);
      [x, y, good] = [at.x, at.y, at.hit >= OFF];
      ring.scale.setScalar(isFan(c) ? 5 : 3.2);
    } else {
      [x, y] = towed(s);
      good = !whyNotHere(w, this.tow!.n, x, y);
      ring.scale.setScalar(2.1);
    }
    const e = 2;
    const up = new THREE.Vector3(this.ground.height(x - e, y) - this.ground.height(x + e, y), 2 * e, this.ground.height(x, y + e) - this.ground.height(x, y - e)).normalize();
    ring.position.set(x, this.ground.height(x, y) + 0.25, -y);
    ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
    (ring.material as THREE.MeshBasicMaterial).color.set(good ? '#22c064' : '#ff7a1a');
  }

  // ---------- La vue ----------

  get focus(): THREE.Vector3 {
    return this.model!.root.position;
  }

  cameraLabel(id: CameraId): string {
    return CAMS[id].label;
  }

  placeCamera(snap: boolean, dt = 0): void {
    const s = this.s;
    if (!s || !this.model) return;
    const { camera } = this.host;
    if (this.room) return this.room.camera(camera, this.look);
    const l = this.look;
    const g = this.aiming ? this.gun : undefined;
    if (g) return this.aimCamera(g, snap, dt);
    this.aimHeading = undefined;
    if (this.gliding) return;
    const id = this.host.cameraId();
    const cam = CAMS[id];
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
    if (id === 'head') {
      this.model.root.updateMatrixWorld(true);
      this.model.eye(camera.position);
      const to = new THREE.Vector3(Math.sin(l.yaw) * 12, -1.6 + l.lift * 8, -Math.cos(l.yaw) * 12).applyQuaternion(this.model.root.quaternion);
      camera.lookAt(to.add(camera.position));
      this.camPos.copy(camera.position);
      return;
    }
    const turn = Math.atan2(Math.sin(s.heading - this.camHeading), Math.cos(s.heading - this.camHeading));
    this.camHeading += snap ? turn : turn * (1 - Math.exp(-dt * 3.4));
    this.camPitch += snap ? s.pitch - this.camPitch : (s.pitch - this.camPitch) * (1 - Math.exp(-dt * 3));
    const h = this.camHeading + l.yaw + (id === 'side' ? -1.35 : 0);
    const tilt = Math.max(0.04, Math.atan2(cam.up, cam.back) + l.lift);
    const upright = camera.aspect < 0.8;
    // Avec un canon derrière, on recule pour le voir.
    const away = Math.hypot(cam.back, cam.up) * (upright ? 1.3 : 1) * (this.tow ? 1.75 : 1);
    const slope = id === 'side' ? 0 : -Math.sin(this.camPitch) * Math.cos(l.yaw) * 0.6;
    const want = new THREE.Vector3(s.x - Math.sin(h) * away * Math.cos(tilt), s.z + 1 + away * (Math.sin(tilt) + slope), -(s.y - Math.cos(h) * away * Math.cos(tilt)));
    // Un talus derrière la machine : la caméra se lève avant de le toucher, sans à-coup.
    want.y = Math.max(want.y, this.ground.height(want.x, -want.z) + 1.7);
    if (snap) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * (l.held ? 16 : 9 + v * 0.35)));
    const w = this.w!;
    const house = buildingAt(w, this.camPos.x, -this.camPos.z);
    const floor = this.ground.height(this.camPos.x, -this.camPos.z) + (house ? house.height + 2 : 0.9);
    if (this.camPos.y < floor) this.camPos.y = floor;
    // Un mur de gare entre la machine et la caméra : elle passe devant.
    const free = this.host.solids().sight(s.x, s.y, s.z + 2, this.camPos.x, -this.camPos.z, this.camPos.y);
    this.free = snap ? free : this.free + (free - this.free) * (1 - Math.exp(-dt * (free < this.free ? 14 : 3)));
    camera.position.set(s.x, s.z + 2, -s.y).lerp(this.camPos, this.free);
    const f = id === 'side' ? 0.3 : (this.tow ? -3 : 2.6) * Math.cos(l.yaw);
    camera.lookAt(s.x + Math.sin(this.camHeading) * f, s.z + (this.tow ? -0.9 : 0.95) - (upright ? 1.4 : 0) + Math.sin(this.camPitch) * f, -(s.y + Math.cos(this.camHeading) * f));
  }

  /** Derrière le canon qu'on oriente : on voit son jet, et le rond où tombe la neige. */
  private aimCamera(g: Gun, snap: boolean, dt: number): void {
    const { camera } = this.host;
    const [w, l] = [this.w!, this.look];
    const c = w.cannons[g.n];
    const dir = this.host.aims()[g.n];
    this.model!.inside = false;
    if (this.aimHeading === undefined && this.gliding) this.camPos.copy(camera.position);
    this.aimHeading ??= dir;
    this.aimHeading += Math.atan2(Math.sin(dir - this.aimHeading), Math.cos(dir - this.aimHeading)) * (1 - Math.exp(-dt * 0.9));
    const h = this.aimHeading + l.yaw;
    const far = throwOf(c);
    const upright = camera.aspect < 0.8;
    const away = (far * 0.95 + 9) * (upright ? 1.25 : 1);
    const tilt = Math.max(0.1, 0.5 + l.lift);
    const [x, y] = [c.x + Math.sin(dir) * far * 0.4, c.y + Math.cos(dir) * far * 0.4];
    const z = heightAt(w, x, y) + 1.5;
    const want = new THREE.Vector3(x - Math.sin(h) * away * Math.cos(tilt), z + away * Math.sin(tilt), -(y - Math.cos(h) * away * Math.cos(tilt)));
    if (snap) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * 4));
    this.camPos.y = Math.max(this.camPos.y, this.ground.height(this.camPos.x, -this.camPos.z) + 1.2);
    if (Math.abs(camera.fov - 56) > 0.05 || camera.view?.enabled) {
      camera.fov = 56;
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
    camera.position.copy(this.camPos);
    // Le panneau couvre le bas de l'image : on regarde un peu plus bas.
    camera.lookAt(x, z - away * (upright ? 0.24 : 0.14), -y);
  }

  // ---------- L'écran ----------

  readout(): { speed: string; alt: string; dot: string; where: string } {
    const [s, w, d] = [this.s!, this.w!, this.day!];
    const p = pisteAt(w, s.x, s.y);
    const i = cellIndex(w, s.x, s.y);
    const wet = wetBulb(tempAt(d.weather, trueAltitude(w, s.z)), d.weather.rh);
    return {
      speed: num(this.room ? 0 : Math.abs(s.speed) * 3.6),
      alt: `${clockText(d.min)} · ${num(wet, 1)} °C humide`,
      dot: this.room ? '' : p ? pisteColor(p.kind) : '',
      where: this.room ? `Salle des machines ${this.room.which}` : p ? p.name || pisteLabel(p.kind) : i >= 0 && w.surf[i] === FOREST ? 'Forêt' : 'Hors-piste',
    };
  }

  /** Ce que montre le panneau : le canon, la machine, la porte ou l'ordinateur devant soi. */
  private view?: SiteView;
  private site_(s: Sled, d: Day): SiteView | undefined {
    if (this.pc.open) return undefined;
    const b = this.busy;
    const busy = b && { label: b.label, part: b.t / b.span, bad: b.bad, long: !b.hold && b.span > 2 };
    if (this.room) {
      const at = this.room.near();
      if (!at) return undefined;
      if (at.kind === 'door') return { title: 'La porte', state: { text: 'dehors', cls: 'off' }, groups: [{ acts: [{ id: 'exit', label: 'Sortir', glyph: 'door', key: mine.cap('act'), primary: true }] }] };
      if (at.kind === 'pc') return { title: 'L’ordinateur', state: { text: 'allumé', cls: 'run' }, groups: [{ acts: [{ id: 'pc', label: 'S’asseoir et l’ouvrir', glyph: 'monitor', key: mine.cap('act'), primary: true }] }] };
      const m = at.machine!;
      if (m.fault) return this.repairView(m.fault, d.shift, busy);
      return { title: nameOf({ machine: m }), state: machineState(m), text: d.net.auto ? 'L’automate la commande : il la remettra comme il faut.' : undefined, groups: [{ acts: [{ id: 'machine', label: m.on ? 'Arrêter' : 'Démarrer', glyph: 'power', key: mine.cap('act'), primary: true, on: m.on }] }] };
    }
    if (this.tow) {
      if (Math.abs(s.speed) > 1.5) return undefined;
      const g = d.net.guns[this.tow.n];
      const [x, y] = towed(s);
      const why = whyNotHere(this.w!, this.tow.n, x, y);
      return { title: g.name, state: { text: 'sur remorque', cls: 'wait' }, text: why ? `Impossible de le poser ici : ${why}.` : `Il enneigera ${pisteNamed(pisteOf(this.w!, { ...this.w!.cannons[this.tow.n], x, y }, 0))}.`, groups: [{ acts: [{ id: 'tow', label: 'Poser le canon ici', glyph: 'arrow-down-to-line', key: mine.cap('tow'), primary: !why }] }] };
    }
    // Le plus proche l'emporte : le canon, ou la porte de la salle des machines.
    const door = this.doorHere(s);
    const near = this.gun;
    const byDoor = !!door && !!near && Math.hypot(door.x - s.x, door.y - s.y) < Math.hypot(this.w!.cannons[near.n].x - s.x, this.w!.cannons[near.n].y - s.y) * (near.fault ? 0.5 : 1);
    const g = byDoor ? undefined : near;
    if (g?.fault) return this.repairView(g.fault, d.shift, busy);
    if (g) {
      const c = this.w!.cannons[g.n];
      const dir = this.host.aims()[g.n];
      const t = TILT[g.kind];
      return {
        title: g.name,
        state: gunState(g),
        text: this.aiming ? undefined : this.gunText(g, d),
        aim: this.aiming ? { dir: dir * DEG, tilt: tiltOf(c) * DEG, min: Math.round(t.min * DEG), max: Math.round(t.max * DEG), lands: this.landsText(g, c, d) } : undefined,
        groups: [
          {
            acts: [
              { id: 'power', label: g.on ? 'Arrêter' : 'Allumer', glyph: 'power', key: mine.cap('act'), primary: true, on: g.on },
              { id: 'aim', label: 'Orienter', glyph: 'compass', key: mine.cap('aim'), on: this.aiming },
              ...(this.gliding ? [] : [{ id: 'tow', label: 'Déplacer', glyph: 'cable' as IconName, key: mine.cap('tow') }]),
            ],
          },
          ...(this.aiming ? [] : [{ title: this.openTitle(g, d), cls: 'open', acts: this.openings(g, d) }]),
        ],
      };
    }
    if (door) return { title: door.name, state: { text: 'ouverte', cls: 'run' }, text: door.which === 1 ? 'Cinq pompes, cinq compresseurs et l’ordinateur.' : 'Deux pompes, pour les canons du haut.', groups: [{ acts: [{ id: `enter:${door.which}`, label: 'Entrer', glyph: 'door', key: mine.cap('act'), primary: true }] }] };
    return undefined;
  }

  /** Le canon devant soi : ce qu'il fait, et le froid qu'il fait. */
  private gunText(g: Gun, d: Day): string {
    const wrong = this.wrong(g);
    if (wrong) return `${upper(wrong)}. ${g.hit >= OFF ? 'Réduisez l’ouverture.' : driftOf(this.w!.cannons[g.n], d.weather.wind) > 3 ? `Le vent (${num(d.weather.wind * 3.6)} km/h) la pousse : orientez-le.` : 'Orientez-le.'}`;
    return g.state === 'run' ? `${num(g.rate)} m³ de neige par heure sur ${pisteNamed(g.over || g.piste)} · ${num(g.snow)} m³ faits` : `${num(g.wet, 1)} °C humide · ${num(g.press)} bar`;
  }

  private landsText(g: Gun, c: Cannon, d: Day): { text: string; good: boolean } {
    const push = driftOf(c, d.weather.wind);
    const wind = push > 1 ? ` Le vent ${windFrom(d.weather.from)} la pousse de ${num(push)} m.` : '';
    const good = g.hit >= OFF;
    return { text: `${good ? `${num(g.hit * 100)} % de la neige tombe sur ${pisteNamed(g.over)}.` : g.hit ? `Seulement ${num(g.hit * 100)} % de la neige tombe sur la piste.` : 'La neige tombe à côté de la piste.'}${wind}`, good };
  }

  /** L'ouverture : ce que le froid permet, et le choix. */
  private openTitle(g: Gun, d: Day): string {
    const best = bestOpening(g.wet);
    const what = g.kind === 'rubis' ? (best > 1 ? 'couronnes' : 'couronne') : 'de débit';
    return `${num(g.wet, 1)} °C humide : ${best ? (d.shift.level === 'pro' ? 'quelle ouverture ?' : `${best} ${what} au plus`) : 'trop doux pour faire de la neige'}`;
  }
  private openings(g: Gun, d: Day): SiteAct[] {
    const names = g.kind === 'rubis' ? ['1 couronne', '2 couronnes', '3 couronnes'] : ['Petit', 'Moyen', 'Grand'];
    const list: SiteAct[] = names.map((label, i) => ({ id: `open:${i + 1}`, label, glyph: 'droplet', key: String(i + 1), on: g.open === i + 1 }));
    return d.shift.level === 'pro' ? list : [{ id: 'open:0', label: 'Auto', glyph: 'cog', key: '0', on: !g.open }, ...list];
  }

  private doorHere(s: Sled): PlantDoor | undefined {
    return Math.abs(s.speed) < 2.5 && !(this.gliding && s.air) ? this.doors.find((q) => Math.hypot(q.x - s.x, q.y - s.y) < DOOR) : undefined;
  }

  private repairView(f: Fault, shift: Shift, busy: SiteView['busy']): SiteView {
    if (f.down) return { title: nameOf(f), state: { text: 'renversé', cls: 'fault' }, text: 'Une machine l’a couché. Relevez-le, puis réparez ce qui a cassé.', busy, groups: [{ acts: [{ id: 'raise', label: 'Relever le canon (rester appuyé)', glyph: 'arrow-big-up', key: mine.cap('act'), primary: true, hold: true }] }] };
    const state = { text: 'en panne', cls: 'fault' };
    if (shift.level === 'debutant') {
      const sign = Object.values(f.cause.signs)[0];
      return { title: nameOf(f), state, text: `${f.cause.name}. ${sign}`, busy, groups: [{ acts: [{ id: 'fix', label: `${f.cause.fix} (rester appuyé)`, glyph: 'wrench', key: mine.cap('act'), primary: true, hold: true }] }] };
    }
    const seen = this.seen.filter((q) => q.fault === f);
    const looks = CHECKS[f.cause.on].map((c, i) => ({ id: `look:${c.id}`, label: c.label, glyph: 'eye' as IconName, key: this.fixing ? undefined : String(i + 1), done: seen.some((q) => q.id === c.id) }));
    const fixes = fixesFor(f).map((c, i) => ({ id: `repair:${c.id}`, label: c.fix, glyph: 'wrench' as IconName, key: String(i + 1) }));
    return {
      title: nameOf(f),
      state,
      text: `Alarme : ${f.cause.alarm.toLowerCase()}.`,
      seen: seen.map(({ text, bad }) => ({ text, bad })),
      busy,
      groups: this.fixing
        ? [{ title: 'Que réparer ? Une erreur fait perdre du temps.', cls: 'fixes', acts: [...fixes, { id: 'list', label: 'Regarder encore', glyph: 'eye', key: mine.cap('list'), on: true }] }]
        : [{ title: 'Que regarder ?', cls: 'looks', acts: looks }, { acts: [{ id: 'list', label: 'Réparer…', glyph: 'hammer', key: mine.cap('list'), primary: seen.some((q) => q.bad) }] }],
    };
  }

  private drawHud(s: Sled, d: Day): void {
    this.view = this.site_(s, d);
    if (this.picked && !this.view?.groups.some((g) => g.acts.some((q) => q.id === this.picked))) this.picked = '';
    this.site.show(this.view, this.picked);
    // Devant une panne, le panneau prend la place : la flèche et le petit plan ne servent plus.
    this.root.classList.toggle('at-fault', this.view?.state.cls === 'fault');
    const set = (e: HTMLElement, t: string) => {
      if (e.textContent !== t) e.textContent = t;
    };
    const { open } = d.shift;
    const jobs = this.jobs();
    const { pc, next, tow, ride } = this.tools;
    const run = d.net.guns.filter((g) => g.state === 'run').length;
    set(pc.sub, `${run} canons`);
    set(next.sub, open.length ? `${open.length} panne${open.length > 1 ? 's' : ''}${jobs.length > open.length ? ` · ${jobs.length - open.length}` : ''}` : jobs.length ? `${jobs.length} à régler` : 'rien');
    next.b.classList.toggle('alarm', !!open.length);
    set(tow.sub, this.tow ? 'poser' : this.gun && !this.gun.fault ? 'accrocher' : '—');
    tow.b.classList.toggle('on', !!this.tow);
    tow.b.classList.toggle('dim', !this.tow && !this.gun);
    tow.b.hidden = !!this.room || this.gliding;
    ride.b.hidden = !!this.room || !!this.tow;
    set(this.rideLabel, this.host.rideName());
    set(ride.sub, 'changer');
    this.root.classList.toggle('gliding', this.skiing);

    // La flèche vers la panne choisie.
    const t = this.target;
    const showGuide = !!t && !this.pc.open;
    if (this.guide.hidden === showGuide) this.guide.hidden = !showGuide;
    if (t && showGuide) {
      const at = this.spotOf(t);
      const me = this.s!;
      const dist = Math.hypot(at.x - me.x, at.y - me.y);
      const view = this.camHeading + (this.room ? 0 : this.look.yaw);
      const broken = isFault(t);
      const inRoom = this.room && broken && t.machine && this.room.which === (t.machine.kind === 'boost' ? 2 : 1);
      this.arrow.style.transform = `rotate(${(Math.atan2(at.x - me.x, at.y - me.y) - view).toFixed(3)}rad)`;
      this.arrow.hidden = !!this.room;
      this.guide.classList.toggle('tune', !broken);
      const at_ = jobs.indexOf(t);
      set(this.guideName, `${broken ? nameOf(t) : t.name}${jobs.length > 1 && at_ >= 0 ? ` (${at_ + 1} sur ${jobs.length})` : ''}`);
      set(this.guideText, `${broken ? alarmOf(t, d.shift.level) : upper(this.wrong(t) || 'bien réglé')} · ${inRoom ? 'ici' : this.room ? 'dehors' : meters(dist)}`);
    }
    this.drawGoals(d, set);
    set(this.status, `Vent ${num(d.weather.wind * 3.6)} km/h ${windFrom(d.weather.from)} · ${d.shift.times.length} réparée${d.shift.times.length > 1 ? 's' : ''}`);

    const say = this.advice(s, d);
    set(this.hint, say);
    if (this.hint.hidden === !!say) this.hint.hidden = !say;
  }

  /** Les pistes à enneiger aujourd'hui, et où en est chacune. */
  private drawGoals(d: Day, set: (e: HTMLElement, t: string) => void): void {
    const { goals } = d.shift;
    if (this.goalRows.length !== goals.length) {
      this.goalRows = goals.map(() => ({ name: el('span', {}), bar: el('i', {}), part: el('b', {}) }));
      this.goals.replaceChildren(...this.goalRows.map((r) => el('li', {}, r.name, r.part, el('div', {}, r.bar))));
    }
    goals.forEach((g, i) => {
      const k = progress(d.net, g);
      const r = this.goalRows[i];
      set(r.name, g.piste);
      set(r.part, k >= 1 ? 'fait' : `${Math.floor(k * 100)} %`);
      r.bar.style.width = `${(k * 100).toFixed(1)}%`;
      r.bar.classList.toggle('done', k >= 1);
    });
  }

  private advice(s: Sled, d: Day): string {
    if (this.view || this.pc.open) return '';
    const t = this.host.touch();
    if (this.room) return this.clock < 0 ? '' : 'Approchez-vous d’une machine, de l’ordinateur ou de la porte.';
    if (this.tow) return Math.abs(s.speed) > 1.5 ? 'Arrêtez-vous au bord d’une piste pour poser le canon.' : '';
    const at = this.target && this.spotOf(this.target);
    if (at && Math.hypot(at.x - s.x, at.y - s.y) < 40) return Math.abs(s.speed) > 2 ? 'Vous y êtes presque : arrêtez-vous tout près.' : 'Approchez-vous encore.';
    if (this.target) {
      if (Math.abs(s.speed) >= 1) return '';
      const higher = this.gliding && at ? heightAt(this.w!, at.x, at.y) - s.z > 40 * this.w!.relief : false;
      return higher ? `${isFault(this.target) ? 'La panne' : 'Ce canon'} est plus haut : prenez une remontée, ou la motoneige.` : `Suivez la flèche jusqu’${isFault(this.target) ? 'à la panne' : 'au canon à régler'}.`;
    }
    const idle = d.shift.goals.find((g) => progress(d.net, g) < 1 && !d.net.guns.some((q) => q.piste === g.piste && q.on));
    if (idle && d.min < 60) return `À enneiger aujourd’hui : « ${idle.piste} ». Allumez ses canons depuis l’ordinateur (${t ? 'bouton Ordinateur' : key('pc')}).`;
    if (this.jobs().length) return `Des canons sont mal réglés : ${t ? 'touchez « À faire »' : key('next')} pour y aller.`;
    if (d.net.guns.some((g) => g.on && g.state === 'wait')) return `Des canons attendent : regardez l’ordinateur (${t ? 'bouton Ordinateur' : key('pc')}).`;
    return '';
  }

  private drawLabels(s: Sled, d: Day, paused: boolean): void {
    const list: Label[] = [];
    const { camera } = this.host;
    if (paused || this.pc.open) return this.labels.draw(list, camera);
    if (this.room) {
      const me = this.room.walker;
      for (const q of this.room.spots) {
        const dist = Math.hypot(q.x - me.x, q.y - me.y);
        if (q.machine) list.push({ x: q.x, y: q.y, z: q.up, d: dist, text: nameOf({ machine: q.machine }).replace(/ de la salle \d/, ''), small: machineState(q.machine).text, cls: q.machine.fault ? 'fault' : 'module' });
        else if (dist < 9) list.push({ x: q.x, y: q.y, z: q.up, d: dist, text: q.kind === 'pc' ? 'Ordinateur' : 'Sortie', cls: 'module' });
      }
      return this.labels.draw(list, camera, 60);
    }
    const w = this.w!;
    for (const f of d.shift.open) {
      if (!f.gun) continue;
      const c = w.cannons[f.gun.n];
      const dist = Math.hypot(c.x - s.x, c.y - s.y);
      if (f === this.target || dist < 400) list.push({ x: c.x, y: c.y, z: heightAt(w, c.x, c.y) + (isFan(c) ? 5.4 : Math.min(12, c.height) + 1.4), d: f === this.target ? 0 : dist, text: f.gun.name, small: meters(dist), cls: 'fault' });
    }
    for (const q of this.doors) {
      const dist = Math.hypot(q.x - s.x, q.y - s.y);
      if (dist < 160) list.push({ x: q.x, y: q.y, z: heightAt(w, q.x, q.y) + 3.6, d: dist, text: q.name, small: meters(dist), cls: 'anchor' });
    }
    for (const g of d.net.guns) {
      if (g === this.gun || !this.wrong(g)) continue;
      const c = w.cannons[g.n];
      const dist = Math.hypot(c.x - s.x, c.y - s.y);
      if (g === this.target || dist < 130) list.push({ x: c.x, y: c.y, z: heightAt(w, c.x, c.y) + (isFan(c) ? 5.4 : Math.min(12, c.height) + 1.4), d: g === this.target ? 0 : dist, text: g.name, small: `${g.hit < OFF ? 'à tourner' : 'trop ouvert'} · ${meters(dist)}`, cls: 'over' });
    }
    const g = this.gun;
    if (g && !g.fault) {
      const c = w.cannons[g.n];
      list.push({ x: c.x, y: c.y, z: heightAt(w, c.x, c.y) + (isFan(c) ? 5.2 : 3), d: 1, text: g.name, small: gunState(g).text, cls: 'module' });
    }
    this.labels.draw(list, camera, 520);
  }

  /** Les canons, les salles et la panne choisie, sur le petit plan. */
  drawMap(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => [number, number], ratio: number): void {
    const [d, w] = [this.day, this.w];
    if (!d || !w) return;
    const dot = (x: number, y: number, r: number, color: string, ring = '') => {
      const [px, py] = to(x, y);
      if (px < -5 || py < -5 || px > ctx.canvas.width + 5 || py > ctx.canvas.height + 5) return;
      ctx.beginPath();
      ctx.arc(px, py, r * ratio, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      if (!ring) return;
      ctx.strokeStyle = ring;
      ctx.lineWidth = ratio;
      ctx.stroke();
    };
    for (const g of d.net.guns) {
      if (g.fault || this.tow?.n === g.n) continue;
      const c = w.cannons[g.n];
      dot(c.x, c.y, g.kind === 'tr8' ? 2.6 : 1.9, this.wrong(g) ? '#ff7a1a' : g.state === 'run' ? '#1f86e8' : g.on ? '#f5a524' : '#7d8894', g.kind === 'tr8' ? '#fff' : '');
    }
    for (const q of this.doors) {
      const [px, py] = to(q.x, q.y);
      ctx.fillStyle = '#0b4f86';
      ctx.fillRect(px - 4 * ratio, py - 4 * ratio, 8 * ratio, 8 * ratio);
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = ratio;
      ctx.strokeRect(px - 4 * ratio, py - 4 * ratio, 8 * ratio, 8 * ratio);
    }
    const beat = this.clock % 1 < 0.6;
    for (const f of d.shift.open) {
      const at = this.spotOf(f);
      dot(at.x, at.y, f === this.target ? 4.6 : 3.6, beat ? '#ff2a1a' : '#8e130b', '#fff');
    }
    if (!this.target || !this.s) return;
    const at = this.spotOf(this.target);
    ctx.beginPath();
    ctx.moveTo(...to(this.s.x, this.s.y));
    ctx.lineTo(...to(at.x, at.y));
    ctx.setLineDash([4 * ratio, 3 * ratio]);
    ctx.strokeStyle = isFault(this.target) ? '#d3200f' : '#d9660b';
    ctx.lineWidth = 1.6 * ratio;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Pour les essais. */
  debug() {
    return { s: this.s, day: this.day, gun: this.gun, target: this.target, tow: this.tow, room: this.room, doors: this.doors, busy: this.busy, view: this.view, shown: this.shown, pc: this.pc, clock: this.clock, dir: this.gun && compass(this.host.aims()[this.gun.n] * DEG) };
  }
}
