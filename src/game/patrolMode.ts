/**
 * Le mode « Pisteur secouriste » : à skis, en snowboard ou en motoneige (fieldMode.ts), on répond aux
 * appels de secours (baliser, faire le bilan, conditionner la victime, l'évacuer en douceur), et le
 * matin, on déclenche les plaques qui menacent les pistes (PIDA) : à la charge, sur la crête, ou de loin,
 * au canon avalancheur (blasterDuty.ts).
 *
 * Ce fichier relie les règles (rescue.ts, pida.ts) aux commandes, au dessin et à l'écran ; l'onglet
 * Jeu (gameView.ts) lui prête sa scène, sa caméra et ses messages.
 */
import * as THREE from 'three';
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { blasterName, blastersOf, reachOf, shotsOf, type Blaster } from './blaster';
import { BlasterDuty } from './blasterDuty';
import type { BlasterModel } from './blasterModel';
import { sweep, touching } from './bump';
import { Footprints } from './effects';
import type { Level } from './faults';
import { FieldMode, meters, num, setText as set, SLED_BODY, WALK_BODY, type FieldHost, type Start } from './fieldMode';
import { mine } from './bindings';
import { key, keyCap } from './keyCaps';
import { PATROL_TAPS, type ActId } from './keys';
import type { Label } from './labels';
import type { CarrierType, LiftLine } from './lifts';
import { DEFAULT_LOOK, uniform, type SkierLook } from './outfits';
import { Barquette, chargeModel, crossedSkis, disposeAll, Helicopter, looseSkis, Patient, PostRack, Powder, SlideMesh, Traineau } from './patrolModels';
import { wrap } from './physics';
import { finished, judgeRound, load, night, oneCrest, sheltered, Slide, startRound, type Night, type Round, type RoundNote } from './pida';
import { assessed, bestWay, CARE_IDS, CARES, casualty, firstAid, HELI_TIME, HELI_WIND, jolt, judge, landingPad, LOOK_IDS, LOOKS, mateTime, missing, nextInjury, parTime, SLEDS, startRescue, WAY_IDS, WAYS, type Care, type Look, type Post, type Rescue, type RescueNote, type Way } from './rescue';
import { meshHeight, pisteColor, pisteLabel } from './scene';
import { compass, SitePanel, windFrom, type SiteAct, type SiteView } from './sitePanel';
import { reflect } from './sky';
import { rideSled, SLED, startSled, towed, type Sled } from './sled';
import { SledModel } from './sledModel';
import type { SkierModel } from './skierModel';
import { landed, walk } from './walk';
import { buildingAt, cellIndex, FOREST, heightAt, pisteAt, trueAltitude, type World } from './world';

export type Mission = 'secours' | 'pida' | 'journee';
/** Comment on fait le PIDA : la charge posée à pied, ou le canon avalancheur. */
export type Means = 'charge' | 'canon';
/** Secours dans une mission. */
export const CALLS = 3;

/** Le bilan d'une mission. */
export interface PatrolDay {
  mission: Mission;
  level: Level;
  rescues: { name: string; piste: string; note: RescueNote }[];
  round?: RoundNote;
  stars: number;
}

/** Ce que l'onglet Jeu prête au pisteur. */
export interface PatrolHost extends FieldHost {
  skier(): (NonNullable<ReturnType<FieldHost['skier']>> & { fell: boolean; riding: boolean }) | undefined;
  /** La remontée qu'on a prise : son genre, et où est le siège (m, et altitude de l'assise). */
  lift(): { type: CarrierType; x: number; y: number; z: number; heading: number } | undefined;
  /** Les remontées du domaine, du bas vers le haut. */
  lines(): readonly LiftLine[];
  /** Le joueur a un snowboard plutôt que des skis. */
  board(): boolean;
  /** Prend la motoneige, ou les skis (ou le snowboard). */
  take(glide: boolean): void;
  /** Assez de place ici pour qu'un client y soit tombé. */
  roomy(x: number, y: number): boolean;
  /** Les canons avalancheurs, tels qu'ils sont dessinés. */
  blasters(): readonly BlasterModel[];
  /** Un personnage de plus, à la taille du joueur. */
  person(look: SkierLook): SkierModel;
  /** Un secours est fini ; puis la mission. */
  rescued(r: Rescue, note: RescueNote, left: number): void;
  finished(d: PatrolDay): void;
}

const REACH = 9;
const POST = 13;
const DEG = 180 / Math.PI;
const MATE: SkierLook = uniform({ ...DEFAULT_LOOK, skis: '#f5f5f5' });
const JACKETS = ['#1f8ac0', '#7b2cbf', '#2a9d8f', '#f08a24', '#e5658f', '#3b6e3a'];
const PANTS = ['#2b2f38', '#39424d', '#5b4a3c', '#1d2a44'];
const HELMETS = ['#f5f5f5', '#2b2b2b', '#fcbf49', '#4d9de0'];
const clock = (t: number): string => `${Math.floor(t / 60)} min ${String(Math.floor(t % 60)).padStart(2, '0')}`;
const list = (c: readonly Care[]): string => c.map((k) => CARES[k].label.toLowerCase()).join(', ');
const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)];

/** Ce qu'on tire : la barquette (à skis) ou le traîneau (motoneige). */
interface Hitch {
  kind: 'barquette' | 'traineau';
  model: Barquette | Traineau;
  x: number;
  y: number;
  heading: number;
  /** Accroché à soi ; sinon posé dans la neige. */
  on: boolean;
  /** Le poste d'où il vient. */
  post?: Post;
}

/** Un collègue qui apporte du matériel. */
interface Mate {
  kind: Hitch['kind'];
  t: number;
  from: [number, number];
  to: [number, number];
  skier?: SkierModel;
  moto?: SledModel;
  hitch: Hitch;
  /** Arrivé : il reste un moment. */
  here: boolean;
}

interface Heli {
  model: Helicopter;
  t: number;
  pad: [number, number];
  /** D'où il arrive, et par où il repart. */
  way: number;
  state: 'come' | 'wait' | 'go';
}

const LANDING = 9;

export class PatrolMode extends FieldMode<PatrolHost> {
  readonly root = el('div', { class: 'groom nivo patrol', hidden: '' });
  private mission: Mission = 'secours';
  private level: Level = 'debutant';
  private posts: Post[] = [];
  private racks: PostRack[] = [];
  private decor = new THREE.Group();
  private powderCloud?: Powder;

  private night: Night = { snow: 30, wind: 8, from: 0 };
  private wind = { speed: 6, from: 0 };

  // Les secours.
  private rescue?: Rescue;
  private patient?: Patient;
  private loose?: THREE.Object3D;
  private cross?: THREE.Object3D;
  private page: 'looks' | 'cares' | 'ways' = 'looks';
  private done: PatrolDay['rescues'] = [];
  private known: string[] = [];
  /** Temps avant le prochain appel (s). */
  private pause = Infinity;
  private hitch?: Hitch;
  private mate?: Mate;
  private heli?: Heli;
  /** Où l'hélicoptère peut se poser, près de la victime. */
  private pad?: [number, number];
  private follower?: SkierModel;
  private steps: { x: number; y: number; h: number }[] = [];
  private felt = { speed: 0, heading: 0, push: 0, side: 0 };
  private seek: 'victim' | 'post' = 'victim';

  // Le PIDA.
  private round?: Round;
  private aimed = 0;
  private charge?: { n: number; mesh: THREE.Object3D; zone: 'none' | 'asked' | 'busy' | 'clear'; t: number };
  private slides: { slide: Slide; mesh: SlideMesh; n: number; told: boolean; piste: string }[] = [];
  /** À pied, les skis sur le dos (au PIDA, on les chausse pour aller d'un point à l'autre) : foulées faites, traces de pas, et ce que font les mains. */
  private afoot = false;
  private pace = 0;
  private prints = new Footprints();
  private gesture: 'probe' | 'stoop' = 'probe';
  private turned = 0;
  /** Skis rechaussés en haut de la crête : il attend, sur ses carres, que le joueur parte. */
  private ready = false;
  /** Au canon avalancheur : lequel, et ce qu'on y fait ; la zone demandée pour le point visé. */
  private means: Means = 'charge';
  private gun?: Blaster;
  private duty?: BlasterDuty;
  private request?: { n: number; zone: 'none' | 'asked' | 'busy' | 'clear'; t: number };
  /** On regarde la coulée descendre. */
  private filming = false;
  private gaze = new THREE.Vector3();

  private bar = el('div', { class: 'groom-bar', role: 'toolbar', 'aria-label': 'Outils du pisteur' });
  private tools: Record<'next' | 'tow' | 'ride', { b: HTMLButtonElement; sub: HTMLElement }>;
  private rideLabel = el('span', {}, '');
  private hint = el('div', { class: 'groom-hint', hidden: '' });
  private status = el('p', { class: 'nivo-status' });
  private goals = el('ul', { class: 'nivo-goals' });
  private rows: { li: HTMLElement; name: HTMLElement; bar: HTMLElement; part: HTMLElement }[] = [];
  private site = new SitePanel((id, down) => this.act(id, down), (what, deg) => this.duty?.slide(what, deg));

  protected readonly taps = PATROL_TAPS;
  protected readonly always = ['KeyV', 'KeyT', 'KeyX'];
  protected readonly does: Partial<Record<ActId, () => void>> = {
    next: () => this.nextJob(),
    tow: () => this.toggleHitch(),
    list: () => this.turnPage(),
    swap: () => this.change(),
  };

  constructor(host: PatrolHost) {
    super(host);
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
      next: tool('next', 'siren', 'À faire', () => this.nextJob()),
      tow: tool('tow', 'sled', 'Matériel', () => this.toggleHitch(), 'Prendre ou poser la barquette, le traîneau'),
      ride: tool('swap', 'swap', 'Changer', () => this.change(), 'Motoneige, skis ou snowboard'),
    };
    this.tools.ride.b.querySelector('span')!.replaceWith(this.rideLabel);
    this.root.append(this.labels.root, el('div', { class: 'nivo-top' }, this.guide, this.goals, this.status), this.hint, el('div', { class: 'groom-low' }, this.site.root, this.bar), this.pads);
  }

  // ---------- Début et fin ----------

  setWorld(w: World): void {
    this.w = w;
    this.ground.relief = w.relief;
    const was = this.posts;
    this.posts = firstAid(w);
    for (const p of this.posts) p.sleds = was.find((q) => Math.hypot(q.x - p.x, q.y - p.y) < 5)?.sleds ?? SLEDS;
    if (this.hitch?.post) this.hitch.post = this.posts.find((p) => Math.hypot(p.x - this.hitch!.post!.x, p.y - this.hitch!.post!.y) < 5);
    // Les pentes ont changé : une tournée en cours repart avec les nouvelles.
    this.shots = undefined;
    this.clearSlides();
    this.gun = this.gun && (blastersOf(w).find((b) => b.key === this.gun!.key) ?? blastersOf(w)[0]);
    if (this.round) this.startPida();
    this.makeDecor();
    if (this.active && this.s && !(this.skiing && this.host.skier())) this.put(this.s.x, this.s.y, this.s.heading);
  }

  private shots?: ReturnType<typeof shotsOf>;
  /** Les points de tir d'une crête, à faire à pied : cherchés une fois, à la première mission. */
  get targets(): ReturnType<typeof shotsOf> {
    return (this.shots ??= this.w ? oneCrest(this.w, shotsOf(this.w)) : []);
  }
  /** Les canons avalancheurs, et ce que chacun atteint. */
  get guns(): { gun: Blaster; reach: number }[] {
    const { w } = this;
    return w ? blastersOf(w).map((gun) => ({ gun, reach: reachOf(w, gun).length })) : [];
  }
  get stations(): readonly Post[] {
    return this.posts;
  }
  /** La mission en cours, s'il y en a une. */
  get current(): Mission | undefined {
    return this.rescue || this.round || this.pause < Infinity ? this.mission : undefined;
  }
  /** Là où un client est à terre : les autres le contournent, de plus loin une fois la piste balisée. */
  get hurt(): { x: number; y: number; r: number } | undefined {
    const r = this.rescue;
    return r && r.stage !== 'move' ? { x: r.x, y: r.y, r: r.signed ? 7 : 2.5 } : undefined;
  }
  /** Les pistes sont ouvertes : il y a du monde. */
  get open(): boolean {
    return !this.round;
  }

  set difficulty(level: Level) {
    this.level = level;
  }

  /** Prépare une nouvelle mission ; `enter` la commence. */
  plan(mission: Mission, means: Means = 'charge', gun?: Blaster): void {
    this.mission = mission;
    this.means = gun ? means : 'charge';
    this.gun = gun;
    this.fresh = true;
  }
  private fresh = true;

  /** D'où part la mission : le canon avalancheur, la crête du premier tir, ou le poste. */
  startOf(mission: Mission, gun?: Blaster): Start | undefined {
    if (mission !== 'secours' && gun) {
      const to = reachOf(this.w!, gun);
      if (!to.length) return undefined;
      const s = to[Math.floor(to.length / 2)];
      const h = Math.atan2(s.x - gun.x, s.y - gun.y);
      return { x: gun.x - Math.sin(h) * 4.2, y: gun.y - Math.cos(h) * 4.2, heading: h, label: 'le canon avalancheur' };
    }
    if (mission !== 'secours') {
      const [s] = this.targets;
      if (!s) return undefined;
      return { x: s.crest[0], y: s.crest[1], heading: s.dir, label: 'la crête' };
    }
    const p = this.posts.find((q) => q.care) ?? this.posts[0];
    return p && this.outside(p);
  }

  /** Devant un poste, à quelques pas du râtelier, tourné vers là où il y a de la place. */
  outside(p: Post): Start {
    const w = this.w!;
    let [best, most] = [0, -Infinity];
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * Math.PI;
      let d = 4;
      const at = () => [p.x + Math.sin(a) * d, p.y + Math.cos(a) * d] as const;
      while (d < 60 && !buildingAt(w, ...at()) && w.surf[cellIndex(w, ...at())] !== FOREST) d += 4;
      // À place égale, vers le bas.
      const score = d + (heightAt(w, p.x, p.y) - heightAt(w, ...at())) * 0.8;
      if (score > most) [best, most] = [a, score];
    }
    return { x: p.x + Math.sin(best) * 11, y: p.y + Math.cos(best) * 11, heading: best, label: p.name };
  }

  private makeDecor(): void {
    for (const r of this.racks) disposeAll(r.root);
    const w = this.w!;
    this.racks = this.posts.map((p) => {
      const rack = new PostRack(4);
      // À quelques pas du panneau du plan, tourné vers le haut de la pente.
      const e = 8;
      const turn = Math.atan2(heightAt(w, p.x + e, p.y) - heightAt(w, p.x - e, p.y), -(heightAt(w, p.x, p.y + e) - heightAt(w, p.x, p.y - e)));
      const [x, y] = [p.x + Math.cos(turn) * 2.4, p.y + Math.sin(turn) * 2.4];
      rack.root.position.set(x, meshHeight(w, x, y, this.host.step()), -y);
      rack.root.rotation.y = turn;
      rack.show(p.sleds);
      reflect(rack.root, this.host.env());
      this.decor.add(rack.root);
      return rack;
    });
  }

  private makeView(): void {
    if (!this.model) {
      this.model = new SledModel(MATE.jacket, true);
      reflect(this.model.root, this.host.env());
    }
    this.powderCloud ??= new Powder(this.host.touch() ? 180 : 420);
  }

  private show(on: boolean): void {
    const { scene } = this.host;
    for (const o of [this.model?.root, this.decor, this.powderCloud?.points, this.prints.mesh]) if (o) on ? scene.add(o) : scene.remove(o);
  }

  enter(at: Start): void {
    if (!this.w) return;
    this.start = at;
    this.makeView();
    if (!this.active) {
      this.active = true;
      this.show(true);
    }
    this.root.hidden = false;
    this.stopBusy();
    if (this.fresh) this.begin();
    // On repart du départ : le matériel qu'on tirait reste là où il est, la victime aussi.
    if (this.hitch?.on && this.rescue?.stage !== 'move') this.hitch.on = false;
    this.put(...this.freeSpot(at));
    if (this.hitch?.on) this.bringHitch();
  }

  private begin(): void {
    this.fresh = false;
    this.clearRescue();
    this.clearSlides();
    this.dropHitch();
    for (const p of this.posts) p.sleds = SLEDS;
    this.done = [];
    this.known = [];
    this.round = undefined;
    this.prints.clear();
    this.walkOn(false);
    this.night = night(Math.random);
    this.wind = { speed: 2 + Math.random() ** 1.5 * 15, from: this.night.from + (Math.random() - 0.5) };
    this.pause = Infinity;
    if (this.mission === 'secours') this.pause = 3;
    else this.startPida();
    this.showRacks();
  }

  private startPida(): void {
    const { gun } = this;
    const targets = this.means === 'canon' && gun ? reachOf(this.w!, gun) : this.targets;
    this.endDuty();
    this.round = targets.length ? startRound(load(targets, this.night), this.night, !!gun) : undefined;
    this.aimed = 0;
    this.dropCharge();
    if (this.round && gun) {
      const { host } = this;
      const at = blastersOf(this.w!).indexOf(gun);
      this.duty = new BlasterDuty(
        { camera: host.camera, ground: (x, y) => this.ground.height(x, y), powder: () => this.powderCloud!, toast: (m, big) => host.toast(m, big), landed: (n, _at, miss) => this.landed(n, miss) },
        this.w!, gun, host.blasters()[at], this.round.shots, this.level, this.wind,
      );
      this.decor.add(this.duty.decor);
      this.root.prepend(this.duty.glasses);
    }
    this.walkOn(!!this.round);
    if (!this.round) this.pause = 3;
  }

  private endDuty(): void {
    this.duty?.dispose();
    this.duty = undefined;
    this.request = undefined;
  }

  /** Se mettre au canon, ou le quitter. */
  private man(on: boolean): void {
    const d = this.duty;
    if (!d || d.manned === on) return;
    d.manned = on;
    d.spying = false;
    this.look = { yaw: 0, lift: 0, held: false, rest: 0 };
    this.namePads();
  }

  /** Au PIDA, on travaille à pied et l'on se déplace à skis ; ensuite, on rechausse. */
  private walkOn(on: boolean): void {
    this.afoot = on;
    this.ready = false;
    this.namePads();
  }
  protected get walking(): boolean {
    return this.afoot;
  }
  get onFoot(): boolean {
    return this.active && this.afoot;
  }
  /** Il est au canon avalancheur. */
  get aiming(): boolean {
    return !!this.duty?.manned;
  }
  /** L'image est prise de ses yeux : on ne le dessine pas. */
  get unseen(): boolean {
    return !!this.duty?.spying;
  }
  /** Le PIDA est en cours : la motoneige reste en bas. */
  get blasting(): boolean {
    return this.active && !!this.round;
  }

  /** « Changer » : au PIDA, chausser ou déchausser sur place ; sinon, skis, snowboard ou motoneige. */
  private change(): void {
    if (this.round) this.boots();
    else this.host.swap();
  }

  /** Chausse les skis, ou les remet sur le dos. */
  private boots(): void {
    const s = this.s;
    if (!s || this.busy || this.filming) return;
    if (this.host.skier()?.riding) return this.host.toast('Attendez d’être en haut de la remontée.');
    if (s.air || Math.abs(s.speed) > 2.5) return this.host.toast('Arrêtez-vous d’abord.');
    const on = this.afoot;
    if (this.duty?.flying) return;
    this.man(false);
    this.gesture = 'stoop';
    this.do(`On ${on ? 'chausse' : 'déchausse'}…`, 0.9, () => {
      this.walkOn(!on);
      this.gliding = true;
      this.put(s.x, s.y, s.heading);
      this.ready = on;
    });
  }

  leave(): void {
    if (!this.active) return;
    this.active = false;
    this.root.hidden = true;
    this.release();
    this.stopBusy();
    this.clearRescue();
    this.dropHitch();
    this.clearSlides();
    this.dropCharge();
    this.endDuty();
    this.round = undefined;
    this.walkOn(false);
    this.pause = Infinity;
    this.fresh = true;
    this.show(false);
  }

  restart(): void {
    // Avec une victime à bord, on ne revient pas au départ : ce serait trop facile.
    if (this.rescue?.stage === 'move') return this.host.toast('Terminez d’abord l’évacuation.');
    super.restart();
  }

  // ---------- Ce que demande fieldMode ----------

  protected blocked(): string {
    if (this.round) return 'Au PIDA, on va à pied ou à skis : la motoneige reste en bas.';
    if (this.host.skier()?.riding) return 'Attendez d’être en haut de la remontée.';
    if (this.rescue?.stage === 'move') return this.rescue.way === 'skis' ? 'La victime vous suit à skis : restez avec elle.' : 'La victime est à bord : allez jusqu’au poste.';
    return this.hitch?.on ? `${this.hitch.kind === 'barquette' ? 'Posez d’abord la barquette' : 'Dételez d’abord le traîneau'}${this.host.touch() ? '' : ` (${key('tow')})`}.` : '';
  }

  protected arrived(): void {
    this.steps = [];
    if (!this.afoot) return;
    this.pace = 0;
    this.host.me().setSeated(false);
    this.host.me().reset();
  }

  override drag(dx: number, dy: number): void {
    if (!this.duty?.manned) return super.drag(dx, dy);
    if (!this.still && !this.filming) this.duty.drag(dx, dy);
  }
  override turnWheel(way: number): boolean {
    if (!this.duty?.manned) return false;
    this.duty.wheel(way);
    return true;
  }
  protected override get pedalNames(): [string, string] {
    return this.duty?.manned ? ['Lever', 'Baisser'] : super.pedalNames;
  }

  protected padActs(): [number, (down: boolean) => void][] {
    return [
      [0, (down) => this.main(down)],
      [2, (down) => down && this.turnPage()],
      [3, (down) => down && this.toggleHitch()],
      [5, (down) => down && this.nextJob()],
      ...[12, 14, 13, 15].map((i): [number, (down: boolean) => void] => [i, (down) => down && this.step(i < 13 || i === 14 ? -1 : 1)]),
    ];
  }

  protected ownCamera(snap: boolean, dt: number): boolean {
    const { camera } = this.host;
    const r = this.rescue;
    if (this.caring && r) {
      if (!this.watched) this.camPos.copy(camera.position);
      // D'en bas et d'un peu de côté : la victime, soi à côté, et qui arrive par le haut.
      const upright = camera.aspect < 0.8;
      const a = this.down - 0.5;
      const far = upright ? 5.4 : 4.6;
      const want = new THREE.Vector3(r.x + Math.sin(a) * far, 0, -(r.y + Math.cos(a) * far));
      want.y = Math.max(heightAt(this.w!, r.x, r.y) + 1.5, this.ground.height(want.x, -want.z) + 1.2) + 0.2;
      const look = new THREE.Vector3(r.x, heightAt(this.w!, r.x, r.y) + 0.75, -r.y);
      // L'hélicoptère arrive : on recule de l'autre côté de la victime, pour voir les deux.
      const h = this.heli;
      if (h && (h.state === 'wait' || h.t < 11)) {
        const [dx, dy] = [h.pad[0] - r.x, h.pad[1] - r.y];
        const d = Math.hypot(dx, dy) || 1;
        // Sur un téléphone debout, de plus loin et de plus haut : le panneau prend le bas de l'image.
        const off = far + (upright ? 17 : 2.4);
        want.set(r.x - (dx / d) * off, 0, -(r.y - (dy / d) * off));
        want.y = Math.max(heightAt(this.w!, r.x, r.y), this.ground.height(want.x, -want.z)) + (upright ? 4.4 : 2.4);
        // Il descend dans l'axe : la victime reste en bas de l'image, la place au-dessus.
        const ahead = Math.min(upright ? 7 : 5, d * 0.35);
        look.x += (dx / d) * ahead;
        look.z -= (dy / d) * ahead;
        look.y += 1.1;
        if (upright) look.y = want.y + Math.tan(Math.atan2(heightAt(this.w!, r.x, r.y) - want.y, off) + 0.15) * (off + ahead);
      }
      const k = 1 - Math.exp(-dt * 3.2);
      if (!this.watched) this.gaze.copy(look).add(camera.position).sub(this.camPos);
      this.camPos.lerp(want, k);
      this.camPos.y = Math.max(this.camPos.y, this.ground.height(this.camPos.x, -this.camPos.z) + 0.9);
      this.gaze.lerp(look, k);
      this.watched = true;
      camera.fov += (50 - camera.fov) * (snap ? 1 : k);
      // Le panneau est à droite (en bas sur un téléphone) : la victime se décale de l'autre côté.
      const [ox, oy] = upright ? [0, 0.27] : camera.aspect > 1.2 && window.innerWidth >= 900 ? [0.17 * camera.aspect, 0] : [0, 0.17];
      camera.setViewOffset(camera.aspect, 1, ox, oy, camera.aspect, 1);
      camera.updateProjectionMatrix();
      camera.position.copy(this.camPos);
      camera.lookAt(this.gaze);
      return true;
    }
    this.watched = false;
    const f = this.slides[this.slides.length - 1];
    if (!this.filming || !f) {
      if (!this.duty?.camera(this.aimed, snap, dt)) return false;
      this.camHeading = this.duty.aim.dir;
      return true;
    }
    if (snap) this.camPos.copy(camera.position);
    // La caméra suit la coulée d'en haut, un peu en arrière.
    const { slide } = f;
    const back = slide.at(Math.max(0, slide.front - 62));
    const front = slide.at(Math.min(slide.length, slide.front + 8));
    const over = slide.front < 62 ? 20 + (62 - slide.front) * 0.25 : 20;
    const out = Math.max(0, 62 - slide.front) * 0.7;
    const want = new THREE.Vector3(back.x - Math.sin(back.dir) * out, 0, -(back.y - Math.cos(back.dir) * out));
    want.y = this.ground.height(want.x, -want.z) + over;
    if (this.duty) {
      // Tirée de loin, on la voit venir d'en face.
      const a = Math.atan2(this.duty.gun.x - front.x, this.duty.gun.y - front.y) + 0.45;
      want.set(front.x + Math.sin(a) * 110, 0, -(front.y + Math.cos(a) * 110));
      want.y = Math.max(this.ground.height(front.x, front.y) + 30, this.ground.height(want.x, -want.z) + 10);
    }
    this.camPos.lerp(want, 1 - Math.exp(-dt * 1.7));
    this.camPos.y = Math.max(this.camPos.y, this.ground.height(this.camPos.x, -this.camPos.z) + 3);
    const look = new THREE.Vector3(front.x, this.ground.height(front.x, front.y), -front.y);
    if (!this.gaze.lengthSq()) this.gaze.copy(look);
    this.gaze.lerp(look, 1 - Math.exp(-dt * 4));
    if (Math.abs(camera.fov - 56) > 0.05 || camera.view?.enabled) {
      camera.fov = 56;
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
    camera.position.copy(this.camPos);
    camera.lookAt(this.gaze);
    return true;
  }
  /** La caméra n'est pas derrière le joueur : il ne la reprend qu'après. */
  get away(): boolean {
    return this.filming || this.caring;
  }
  /** On s'occupe de la victime : la caméra la montre. */
  private get caring(): boolean {
    return this.rescue?.stage === 'care' && !!this.view;
  }
  private watched = false;

  /** La remontée refuse-t-elle ce qu'on tire ? */
  refuses(type: CarrierType): string {
    if (!this.hitch?.on) return '';
    return type === 'chair' || type === 'cabin' ? '' : 'La barquette ne monte pas au téléski : prenez un télésiège, ou posez-la.';
  }

  // ---------- La barquette et le traîneau ----------

  private postHere(): Post | undefined {
    const s = this.s!;
    return this.posts.find((p) => Math.hypot(p.x - s.x, p.y - s.y) < POST);
  }

  private showRacks(): void {
    this.racks.forEach((r, i) => r.show(this.posts[i].sleds));
  }

  private makeHitch(kind: Hitch['kind'], post?: Post): Hitch {
    const model = kind === 'barquette' ? new Barquette() : new Traineau();
    reflect(model.root, this.host.env());
    this.decor.add(model.root);
    return { kind, model, x: 0, y: 0, heading: 0, on: false, ...(post ? { post } : {}) };
  }

  private attach(h: Hitch): void {
    const s = this.s!;
    this.hitch = h;
    h.on = true;
    h.heading = s.heading;
    s.tow = h.kind === 'traineau';
    s.behind = s.heading;
    this.bringHitch();
  }

  /** Juste derrière soi. */
  private bringHitch(): void {
    const [s, h] = [this.s!, this.hitch!];
    h.heading = s.heading;
    s.tow = h.kind === 'traineau';
    s.behind = s.heading;
    this.drawHitch(0);
  }

  private dropHitch(): void {
    const h = this.hitch;
    this.hitch = undefined;
    if (this.s) this.s.tow = false;
    if (!h) return;
    h.model.load();
    disposeAll(h.model.root);
    if (h.post) h.post.sleds++;
    this.showRacks();
  }

  /** Prendre, poser, raccrocher au poste. */
  private toggleHitch(): void {
    const s = this.s;
    if (!s || this.busy) return;
    if (this.host.skier()?.riding) return;
    const h = this.hitch;
    const post = this.postHere();
    if (h?.on) {
      if (this.rescue?.stage === 'move') return this.host.toast('La victime est à bord : allez jusqu’au poste.');
      if (Math.abs(s.speed) > 1.5) return this.host.toast('Arrêtez-vous d’abord.');
      if (post) {
        if (h.kind === 'barquette') h.post = post;
        this.dropHitch();
        return this.host.toast(h.kind === 'barquette' ? `Barquette rangée au ${lowerPost(post)}.` : 'Traîneau rangé au poste.');
      }
      h.on = false;
      s.tow = false;
      return this.host.toast(h.kind === 'barquette' ? 'Barquette posée en travers de la pente.' : 'Traîneau dételé.');
    }
    if (h && Math.hypot(h.x - s.x, h.y - s.y) < 8) {
      if ((h.kind === 'barquette') !== this.gliding) this.host.take(h.kind === 'barquette');
      return this.attach(h);
    }
    if (!post) return this.host.toast(h ? `Approchez-vous ${h.kind === 'barquette' ? 'de la barquette' : 'du traîneau'} pour le prendre.` : 'Le matériel se prend dans un poste de secours.');
    if (Math.abs(s.speed) > 1.5) return this.host.toast('Arrêtez-vous d’abord.');
    if (this.gliding && !post.sleds) return this.host.toast('Plus de barquette ici : elles sont restées en bas. Rapportez-en une par le télésiège.');
    // Ce qui est resté sur la montagne est ramassé par un collègue.
    if (h) this.dropHitch();
    if (this.gliding) {
      post.sleds--;
      this.showRacks();
      this.attach(this.makeHitch('barquette', post));
      this.host.toast('Barquette prise. Elle monte sur les télésièges et dans les télécabines, pas au téléski.');
    } else {
      this.attach(this.makeHitch('traineau'));
      this.host.toast('Traîneau attelé.');
    }
  }

  /** Le matériel suit : derrière soi dans la neige, accroché au dossier du télésiège. */
  private drawHitch(dt: number): void {
    const [s, h] = [this.s!, this.hitch];
    if (!h) return;
    const { root } = h.model;
    const lift = h.on ? this.host.lift() : undefined;
    root.visible = lift?.type !== 'cabin';
    if (lift) {
      // En travers, derrière le dossier.
      const [sn, cs] = [Math.sin(lift.heading), Math.cos(lift.heading)];
      root.position.set(lift.x - sn * 0.62, lift.z + 0.12, -(lift.y - cs * 0.62));
      root.rotation.set(0, -(lift.heading + Math.PI / 2), 0, 'YXZ');
      [h.x, h.y, h.heading] = [s.x, s.y, s.heading];
      return;
    }
    if (h.on) {
      if (h.kind === 'traineau') {
        [h.x, h.y] = towed(s);
        h.heading = s.behind;
      } else {
        const { pole } = Barquette;
        const swing = wrap(s.heading - h.heading);
        h.heading += Math.max(-0.2, Math.min(0.2, (Math.sin(swing) * Math.abs(s.speed) * dt) / pole));
        const fold = wrap(s.heading - h.heading);
        if (Math.abs(fold) > 1.1) h.heading = s.heading - Math.sign(fold) * 1.1;
        [h.x, h.y] = [s.x - Math.sin(h.heading) * pole, s.y - Math.cos(h.heading) * pole];
      }
    }
    this.lay(root, h.x, h.y, h.heading, 0.9, 0.3);
  }

  /** Pose un objet sur la neige, dans le sens de la pente. */
  private lay(o: THREE.Object3D, x: number, y: number, heading: number, half = 0.8, wide = 0.3, lift = 0): void {
    const [sn, c] = [Math.sin(heading), Math.cos(heading)];
    const g = this.ground.height;
    const [f, b] = [g(x + sn * half, y + c * half), g(x - sn * half, y - c * half)];
    const [r, l] = [g(x + c * wide, y - sn * wide), g(x - c * wide, y + sn * wide)];
    o.position.set(x, Math.max(g(x, y), (f + b) / 2) + lift, -y);
    o.rotation.set(Math.atan2(f - b, 2 * half), -heading, Math.atan2(r - l, 2 * wide), 'YXZ');
  }

  // ---------- Les secours ----------

  private clearRescue(): void {
    this.rescue = undefined;
    for (const o of [this.patient?.root, this.loose, this.cross]) if (o) disposeAll(o);
    this.patient = this.loose = this.cross = undefined;
    this.clearMate();
    if (this.heli) disposeAll(this.heli.model.root);
    this.heli = undefined;
    if (this.follower) {
      this.follower.root.removeFromParent();
      this.follower.ground.removeFromParent();
      this.follower.dispose();
      this.follower = undefined;
    }
    this.page = 'looks';
  }

  private clearMate(): void {
    const m = this.mate;
    this.mate = undefined;
    if (!m) return;
    if (m.skier) {
      m.skier.root.removeFromParent();
      m.skier.ground.removeFromParent();
      m.skier.dispose();
    }
    if (m.moto) {
      m.moto.root.removeFromParent();
      m.moto.dispose();
    }
    if (m.hitch !== this.hitch) disposeAll(m.hitch.model.root);
  }

  /** La radio appelle. */
  private call(): void {
    if (this.done.length >= CALLS) return this.end();
    const [w, s] = [this.w!, this.s!];
    this.pause = Infinity;
    const at = casualty(w, s, Math.random, (x, y) => this.host.roomy(x, y));
    if (!at) {
      this.host.toast('Tout est calme sur les pistes.');
      this.pause = 20;
      return;
    }
    const injury = nextInjury(this.known, Math.random, this.level);
    this.known.push(injury.id);
    const r = (this.rescue = startRescue(injury, at, parTime(w, s, at)));
    this.pad = landingPad(w, r.x, r.y);
    const colors = { jacket: pick(JACKETS), pants: pick(PANTS), helmet: pick(HELMETS) };
    this.patient = new Patient(injury.lies, colors);
    this.victimLook = { ...MATE, cut: 'classic', pack: false, ...colors, accent: '#f5f5f5', skis: pick(JACKETS) };
    const e = 8;
    const down = Math.atan2(heightAt(w, r.x - e, r.y) - heightAt(w, r.x + e, r.y), heightAt(w, r.x, r.y - e) - heightAt(w, r.x, r.y + e));
    this.down = down;
    // Allongée en travers de la pente ; assise, face au bas.
    this.decor.add(this.patient.root);
    this.lay(this.patient.root, r.x, r.y, injury.lies ? down + Math.PI / 2 : down, 0.8, 0.3);
    this.loose = looseSkis(this.victimLook.skis);
    this.decor.add(this.loose);
    this.lay(this.loose, r.x, r.y, down + Math.PI / 2, 0.8, 0.6);
    this.page = 'looks';
    this.seek = 'victim';
    this.host.toast(`Radio : « ${injury.call}. Piste ${at.piste || 'sans nom'}. »`, true);
  }
  private down = 0;
  private victimLook: SkierLook = MATE;

  /** On pose la barquette, et l'on s'installe à côté de la victime, au-dessus d'elle. */
  private settle(): void {
    const r = this.rescue!;
    if (!this.gliding || this.host.skier()?.riding) return;
    if (this.hitch?.on) this.hitch.on = false;
    const [sn, cs] = [Math.sin(this.down), Math.cos(this.down)];
    this.put(r.x - sn * 1.25 - cs * 0.5, r.y - cs * 1.25 + sn * 0.5, this.down - Math.PI / 2);
  }

  /** Un matelas coquille, de l'oxygène : ils voyagent avec la barquette, le traîneau ou l'hélicoptère. */
  private get kit(): boolean {
    const r = this.rescue;
    return !!r && ((!!this.hitch && Math.hypot(this.hitch.x - r.x, this.hitch.y - r.y) < 16) || this.heli?.state === 'wait');
  }
  private hitchHere(kind: Hitch['kind']): boolean {
    const [h, r] = [this.hitch, this.rescue];
    return !!h && !!r && h.kind === kind && Math.hypot(h.x - r.x, h.y - r.y) < 16;
  }

  private turnPage(): void {
    if (this.duty?.manned) return this.duty.flying ? undefined : this.man(false);
    const r = this.rescue;
    if (!r || r.stage !== 'care' || !r.signed || !this.view) return;
    this.page = this.page === 'looks' ? 'cares' : this.page === 'cares' ? 'ways' : this.level === 'pro' ? 'looks' : 'cares';
  }

  /** Par radio : un collègue descend avec le matériel, du poste le plus proche. */
  private order(kind: Hitch['kind']): void {
    const r = this.rescue;
    if (!r || this.mate) return;
    const from = this.posts.filter((p) => kind === 'traineau' || p.sleds > 0).sort((a, b) => Math.hypot(a.x - r.x, a.y - r.y) - Math.hypot(b.x - r.x, b.y - r.y))[0];
    const wait = mateTime(from ? Math.hypot(from.x - r.x, from.y - r.y) : 900);
    if (kind === 'barquette' && from) from.sleds--;
    this.showRacks();
    const hitch = this.makeHitch(kind, kind === 'barquette' ? from : undefined);
    hitch.model.root.visible = false;
    // Il arrive par le haut, et s'arrête à côté de la victime.
    const [sn, cs] = [Math.sin(this.down), Math.cos(this.down)];
    const to: [number, number] = [r.x - sn * 2.2 + cs * 3.2, r.y - cs * 2.2 - sn * 3.2];
    this.mate = { kind, t: wait, from: [to[0] - sn * 75, to[1] - cs * 75], to, hitch, here: false };
    this.host.toast(`Radio : « Reçu, ${kind === 'barquette' ? 'une barquette' : 'le traîneau'} part ${from ? `du ${lowerPost(from)}` : 'de la station'}. »`);
  }

  private callHeli(): void {
    if (this.wind.speed > HELI_WIND) return this.host.toast(`Radio : « Vent à ${num(this.wind.speed * 3.6)} km/h, l’hélicoptère ne peut pas voler. »`);
    const { pad } = this;
    if (!pad) return this.host.toast('Trop raide ou trop encombré : l’hélicoptère n’a pas de place pour se poser.');
    const model = new Helicopter();
    reflect(model.root, this.host.env());
    model.root.visible = false;
    this.decor.add(model.root);
    this.heli = { model, t: HELI_TIME, pad, way: Math.atan2(pad[0] - this.rescue!.x, pad[1] - this.rescue!.y), state: 'come' };
    this.host.toast('Radio : « Hélicoptère en route. Gardez la zone dégagée. »');
  }

  /** La victime est installée : on part. */
  private board(way: Way): void {
    const r = this.rescue!;
    r.way = way;
    if (this.loose) disposeAll(this.loose);
    this.loose = undefined;
    if (way === 'helico') {
      this.heli!.state = 'go';
      this.heli!.t = 0;
      this.patient!.root.visible = false;
      return this.close();
    }
    r.stage = 'move';
    this.page = 'looks';
    this.felt = { speed: 0, heading: this.s!.heading, push: 0, side: 0 };
    if (way === 'skis') {
      if (!this.gliding) this.host.take(true);
      this.patient!.root.visible = false;
      this.follower = this.host.person(this.victimLook);
      this.follower.reset();
      this.decor.add(this.follower.root, this.follower.ground);
      this.steps = [{ x: r.x, y: r.y, h: this.s!.heading }];
    } else {
      const h = this.hitch!;
      const glide = way === 'barquette';
      const at = this.mate?.moto && !glide ? this.mate : undefined;
      if (glide !== this.gliding) this.host.take(glide);
      this.patient?.lay(r.cares);
      h.model.load(this.patient);
      if (at) this.clearMate();
      this.attach(h);
    }
    if (this.cross) disposeAll(this.cross);
    this.cross = undefined;
    this.host.toast(way === 'skis' ? `Il vous suit. Pas plus de ${WAYS.skis.limit} km/h.` : `En route pour le poste, en douceur : pas plus de ${WAYS[way].limit} km/h.`);
  }

  /** La victime est remise au médecin (ou à l'hélicoptère). */
  private close(): void {
    const r = this.rescue!;
    r.stage = 'done';
    const note = judge(r);
    this.done.push({ name: r.injury.name, piste: r.piste, note });
    this.hitch?.model.load();
    const left = CALLS - this.done.length;
    const { heli } = this;
    this.heli = undefined;
    this.clearRescue();
    this.leaving = heli;
    // Après le dernier, le bilan de la mission vient tout seul.
    this.pause = left > 0 ? 6 : 0.5;
    this.host.rescued(r, note, left);
  }
  /** L'hélicoptère qui s'en va, son secours fini. */
  private leaving?: Heli;

  /** La mission est finie : son bilan. */
  end(): void {
    const round = this.round && judgeRound(this.round);
    const all = [...this.done.map((d) => d.note.stars as number), ...(this.pidaNote ? [this.pidaNote.stars as number] : round ? [round.stars as number] : [])];
    const day: PatrolDay = { mission: this.mission, level: this.level, rescues: this.done, ...(this.pidaNote ?? round ? { round: this.pidaNote ?? round } : {}), stars: all.length ? Math.round(all.reduce((a, b) => a + b, 0) / all.length) : 0 };
    this.round = undefined;
    this.pause = Infinity;
    this.fresh = true;
    this.pidaNote = undefined;
    this.host.finished(day);
  }
  private pidaNote?: RoundNote;

  // ---------- Le PIDA ----------

  private dropCharge(): void {
    if (this.charge) disposeAll(this.charge.mesh);
    this.charge = undefined;
  }

  private clearSlides(): void {
    for (const s of this.slides) disposeAll(s.mesh.root);
    this.slides = [];
    this.filming = false;
    this.powderCloud?.clear();
  }

  /** Le point de tir devant soi : sur la crête, ou dans la pente juste dessous. */
  private shotHere(): number {
    const [r, s] = [this.round, this.s!];
    if (!r) return -1;
    let [best, least] = [-1, 15];
    r.shots.forEach((q, n) => {
      const d = Math.min(Math.hypot(q.crest[0] - s.x, q.crest[1] - s.y), Math.hypot(q.x - s.x, q.y - s.y));
      if (d < least && (r.state[n] === 'todo' || r.state[n] === 'seen')) [best, least] = [n, d];
    });
    return best;
  }

  private settleShot(n: number, state: 'fired' | 'left'): void {
    const r = this.round!;
    r.state[n] = state;
    const next = r.state.findIndex((k, i) => i > n && (k === 'todo' || k === 'seen'));
    this.aimed = next >= 0 ? next : r.state.findIndex((k) => k === 'todo' || k === 'seen');
  }

  private fire(): void {
    const { n } = this.charge!;
    this.dropCharge();
    this.round!.charges--;
    this.blast(n);
  }

  /** La flèche du canon avalancheur est tombée. */
  private landed(n: number, miss: string): void {
    const r = this.round!;
    if (!miss) return this.blast(n);
    r.lost++;
    this.host.toast(`À côté : ${miss}. ${r.charges ? `Encore ${r.charges} flèche${r.charges > 1 ? 's' : ''}.` : 'Plus de flèche : la tournée s’arrête là.'}`);
    if (!r.charges) this.noMore();
  }

  /** Plus de flèche : ce qui reste est laissé. */
  private noMore(): void {
    const r = this.round!;
    r.state.forEach((k, n) => (k === 'todo' || k === 'seen') && this.settleShot(n, 'left'));
  }

  /** La charge (ou la flèche) saute sur ce point : la plaque part, s'il y en a une. */
  private blast(n: number): void {
    const r = this.round!;
    const shot = r.shots[n];
    this.request = undefined;
    this.settleShot(n, 'fired');
    const z = this.ground.height(shot.x, shot.y);
    this.host.spray.emit(90, shot.x, shot.y, z, Math.sin(shot.dir) * 3, Math.cos(shot.dir) * 3, 7);
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * 6.28;
      const v = 2 + Math.random() * 7;
      this.powderCloud!.puff(shot.x, shot.y, z + 1, Math.sin(a) * v, Math.cos(a) * v, 2 + Math.random() * 9, 2 + Math.random() * 2, 2.6);
    }
    if (!shot.loaded) {
      this.host.toast(`Rien ne part : la neige tenait. Une ${r.gun ? 'flèche' : 'charge'} pour rien.`);
      if (r.gun && !r.charges) this.noMore();
      return;
    }
    const slide = new Slide(this.w!, shot.path, shot.cm, this.host.touch() ? 180 : 420);
    const mesh = new SlideMesh(slide, (x, y) => this.ground.height(x, y));
    this.decor.add(mesh.root);
    this.slides.push({ slide, mesh, n, told: false, piste: r.shots[n].piste });
    this.filming = true;
    this.gaze.set(0, 0, 0);
    this.camPos.copy(this.host.camera.position);
    this.host.toast('Ça part !', true);
    if (r.gun && !r.charges) this.noMore();
  }

  private slideOn(dt: number): void {
    for (const q of this.slides) {
      const { slide } = q;
      if (!slide.still) {
        slide.update(dt);
        // Le nuage monte au front, d'autant plus gros qu'elle va vite.
        if (slide.front < slide.length && Math.random() < dt * (this.host.touch() ? 20 : 55)) {
          const f = slide.at(Math.max(0, slide.front - Math.random() * 16));
          const off = (Math.random() * 2 - 1) * slide.half;
          const [x, y] = [f.x + Math.cos(f.dir) * off, f.y - Math.sin(f.dir) * off];
          const v = slide.speed * (0.35 + Math.random() * 0.4);
          this.powderCloud!.puff(x, y, this.ground.height(x, y) + 1, Math.sin(f.dir) * v, Math.cos(f.dir) * v, 1 + Math.random() * slide.speed * 0.16, 2.2 + slide.speed * 0.14, 4.5);
        }
      } else if (!q.told) {
        q.told = true;
        this.filming = false;
        const end = slide.path[slide.path.length - 1];
        const on = pisteAt(this.w!, end[0], end[1]);
        this.host.toast(`Coulée de ${Math.round(slide.length / 10) * 10} m, arrêtée ${on ? `sur la piste ${on.name || 'sans nom'} : la dameuse passera` : `au-dessus de la piste ${q.piste}`}. Pente sûre.`);
      }
      q.mesh.update();
    }
    this.powderCloud!.update(dt);
  }

  // ---------- Les gestes ----------

  protected nextJob(): void {
    const r = this.round;
    if (r) {
      if (this.duty?.flying || this.busy) return;
      const left = r.shots.map((_, n) => n).filter((n) => r.state[n] === 'todo' || r.state[n] === 'seen');
      if (left.length) this.aimed = left[(left.indexOf(this.aimed) + 1) % left.length];
      return;
    }
    if (!this.rescue) return this.host.toast('Pas d’appel pour l’instant. La radio vous préviendra.');
    if (this.rescue.stage !== 'move') this.seek = this.seek === 'victim' ? 'post' : 'victim';
  }

  protected act(id: string, down: boolean): void {
    this.pressed = down;
    if (!down || this.busy) return;
    const [what, arg] = id.split(':');
    const r = this.rescue;
    const hold = { hold: true };
    const run: Record<string, () => void> = {
      tow: () => this.toggleHitch(),
      boots: () => this.boots(),
      page: () => (this.page = arg as typeof this.page),
      sign: () =>
        r &&
        this.do('On plante les skis en croix…', 1.6, () => {
          r.signed = true;
          this.cross = crossedSkis();
          this.decor.add(this.cross);
          const [x, y] = [r.x - Math.sin(this.down) * 5.5, r.y - Math.cos(this.down) * 5.5];
          this.lay(this.cross, x, y, this.down);
          this.cross.rotation.set(0, -this.down, 0);
          this.settle();
        }, hold),
      look: () => {
        if (!r) return;
        if (this.level === 'debutant')
          return this.do('Bilan en cours…', 2.4, () => {
            r.seen = [...LOOK_IDS];
            this.page = 'cares';
          }, hold);
        const k = arg as Look;
        if (!r.seen.includes(k)) this.do(`${LOOKS[k].label}…`, 1.3, () => r.seen.push(k));
      },
      care: () => {
        const c = arg as Care;
        if (!r) return;
        if (r.cares.includes(c)) {
          r.cares = r.cares.filter((q) => q !== c);
          return this.patient!.wear(r.cares);
        }
        if (CARES[c].sled && !this.kit) return this.host.toast(`${CARES[c].label} : il voyage avec la barquette ou le traîneau. Demandez-en un par radio.`);
        this.do(`${CARES[c].label}…`, c === 'matelas' ? 2.2 : 1.4, () => {
          r.cares.push(c);
          this.patient!.wear(r.cares);
        });
      },
      order: () => this.order(arg as Hitch['kind']),
      way: () => r && this.evacuate(arg as Way),
      hand: () => r && this.do('On remet la victime au médecin…', 1.6, () => this.close(), hold),
      // Le PIDA.
      probe: () => {
        const n = +arg;
        this.gesture = 'probe';
        this.do('On observe et on sonde…', 1.8, () => {
          this.round!.state[n] = 'seen';
          this.aimed = n;
        }, hold);
      },
      leave: () => {
        const shot = this.round!.shots[+arg];
        this.settleShot(+arg, 'left');
        this.request = undefined;
        this.host.toast(this.level === 'debutant' && shot.loaded ? 'Une plaque reste en place au-dessus de la piste !' : 'Point laissé : vous jugez que la neige tient.');
      },
      place: () => {
        const n = +arg;
        const shot = this.round!.shots[n];
        if (this.round!.charges <= 0) return this.host.toast('Plus de charge.');
        this.gesture = 'stoop';
        this.do('On pose la charge sur la pente…', 2.2, () => {
          const mesh = chargeModel();
          mesh.position.set(shot.x, this.ground.height(shot.x, shot.y), -shot.y);
          this.decor.add(mesh);
          this.charge = { n, mesh, zone: 'none', t: 0 };
          this.round!.state[n] = 'placed';
        }, hold);
      },
      zone: () => {
        if (this.duty) this.request ??= { n: this.aimed, zone: 'none', t: 0 };
        const c = this.charge ?? this.request;
        if (!c || c.zone !== 'none') return;
        Object.assign(c, { zone: 'asked', t: 2.5 + Math.random() * 2 });
        this.host.toast(`Radio : « ${this.duty ? 'Avalancheur' : 'Sommet'}, je demande la zone. »`);
      },
      fire: () => this.charge?.zone === 'clear' && this.fire(),
      // Au canon avalancheur.
      spy: () => {
        const [n, d] = [+arg, this.duty!];
        this.man(true);
        d.spying = true;
        this.do('On observe aux jumelles…', 2, () => {
          d.spying = false;
          this.round!.state[n] = 'seen';
          d.rough(n);
        }, { hold: true, quit: () => (d.spying = false) });
      },
      shoot: () => {
        if (this.request?.zone !== 'clear' || !this.round!.charges || this.duty!.flying) return;
        this.round!.charges--;
        this.duty!.fire(this.aimed);
      },
      bar: () => this.duty!.press(+arg),
      man: () => this.man(arg === 'on'),
    };
    run[what]?.();
  }

  /** Évacuer : installer la victime si le moyen est là, sinon le demander. */
  /** Les moyens possibles : pas d'hélicoptère sans place, ni par grand vent (sauf s'il est déjà là). */
  private get ways(): Way[] {
    return WAY_IDS.filter((k) => k !== 'helico' || !!this.heli || (!!this.pad && this.wind.speed <= HELI_WIND));
  }

  private evacuate(way: Way): void {
    const r = this.rescue!;
    const i = r.injury;
    if (!i.ways[way]) return this.host.toast(i.why[way] ?? 'Impossible ainsi.');
    const gone = missing(r);
    const ready = way === 'skis' || (way === 'helico' ? this.heli?.state === 'wait' : this.hitchHere(way));
    if (!ready) {
      if (way === 'helico') return this.heli ? undefined : this.callHeli();
      return this.mate ? undefined : this.order(way);
    }
    if (this.level === 'debutant' && gone.length) {
      this.page = 'cares';
      return this.host.toast(`Avant de partir, il manque : ${list(gone)}.`);
    }
    r.can = this.ways;
    const say: Record<Way, string> = { skis: 'On l’aide à rechausser…', barquette: 'On l’installe dans la barquette…', traineau: 'On l’installe sur le traîneau…', helico: 'On le porte jusqu’à l’hélicoptère…' };
    this.do(say[way], 2.6, () => this.board(way));
  }

  /** La charge est posée et l'on est trop près : on s'éloigne sans s'arrêter tout seul. */
  private fleeing = false;
  override get near(): boolean {
    return !!this.view && !this.fleeing;
  }

  /** Tant qu'on ne pousse pas : on reste sur place quand on travaille ; avec une victime, on retient sa vitesse, skis en travers, sans à-coup. */
  hold(before: { speed: number }, s: { speed: number; air: boolean }, dt: number): void {
    const r = this.rescue;
    if (s.air) return;
    if (this.filming || this.busy || this.ready || (this.near && Math.abs(s.speed) < 1.5)) s.speed = 0;
    else if (this.caring) s.speed = Math.max(0, s.speed - 6 * dt);
    if (r?.stage !== 'move') return;
    const calm = (WAYS[r.way!].limit - 5) / 3.6;
    if (s.speed > calm) s.speed = Math.max(s.speed - 4 * (s.speed - calm) * dt, before.speed - 3.4 * dt, calm);
  }

  // ---------- À chaque image ----------

  update(dt: number, paused: boolean): void {
    const [s, w] = [this.s, this.w];
    if (!s || !w || !this.model) return;
    if (!paused) {
      this.clock += dt;
      if (this.skiing) this.follow(s);
      const inp = this.input(dt);
      const { still } = this;
      if (this.on('go') && still) this.stopBusy();
      const { duty } = this;
      if (duty?.manned) {
        // Au canon : les mêmes commandes pointent le tube, et il tourne avec lui.
        if (!still) duty.steer(inp.turn, inp.go, { turn: inp.dir, up: inp.tilt }, dt);
        Object.assign(s, duty.stand, { speed: 0 });
        s.z = this.ground.height(s.x, s.y);
        if (this.request && this.request.n !== this.aimed) this.request = undefined;
      } else if (this.afoot) this.march(s, still ? { go: 0, turn: 0 } : inp, dt);
      else if (!this.gliding) {
        const [go, turn] = still ? [0, 0] : [inp.go, inp.turn];
        const from = { x: s.x, y: s.y };
        rideSled(s, { go, turn }, dt, this.ground);
        sweep(from, s, (x, y) => !!touching(w, this.host, SLED_BODY, { x, y, heading: s.heading }), 0.5);
        this.bump(s);
        this.powder(s, go, dt);
      }
      if (Math.abs(s.speed) > 0.8) this.ready = false;
      if (this.filming && (Math.abs(s.speed) > 1 || (!this.skiing && (inp.go || inp.turn)))) this.filming = false;
      this.work(dt);
      duty?.update(dt, this.aimed, this.round?.state[this.aimed] === 'seen' && !this.filming);
      this.passTime(dt, s);
    }
    if (this.afoot) this.drawWalker(s, paused ? 0 : dt);
    else if (!this.gliding) this.model.update(s, paused ? 0 : dt);
    this.drawHitch(paused ? 0 : dt);
    this.drawMate(paused ? 0 : dt);
    this.drawHeli(paused ? 0 : dt);
    this.drawFollower(s, paused ? 0 : dt);
    this.slideOn(paused ? 0 : dt);
    if (!paused) this.placeCamera(false, dt);
    this.drawHud(s, w);
    this.drawLabels(s, w, paused);
  }

  /** Un pas après l'autre, et leurs traces dans la neige. */
  private march(s: Sled, inp: { go: number; turn: number }, dt: number): void {
    const { ground, host } = this;
    const from = { x: s.x, y: s.y };
    const way = walk(s, inp, dt, ground);
    const body = host.me();
    sweep(from, s, (x, y) => !!touching(this.w!, host, WALK_BODY, { x, y, heading: s.heading }), 0.3);
    this.bump(s);
    s.z = ground.height(s.x, s.y);
    this.turned += (Math.max(-1, Math.min(1, inp.turn)) - this.turned) * (1 - Math.exp(-dt * 6));
    // La pente devant soi, pour la caméra.
    const [sn, cs] = [Math.sin(s.heading), Math.cos(s.heading)];
    const rise = (ground.height(s.x + sn * 2.5, s.y + cs * 2.5) - ground.height(s.x - sn * 2.5, s.y - cs * 2.5)) / 5;
    s.pitch += (Math.atan(rise) * 0.7 - s.pitch) * (1 - Math.exp(-dt * 3));
    const was = this.pace;
    this.pace += body.paces(way, s.speed);
    const foot = landed(was, this.pace);
    if (foot === undefined) return;
    const { ahead, out, size } = body.footfall(s.speed);
    const r = foot ? out : -out;
    const [x, y] = [s.x + sn * ahead + cs * r, s.y + cs * ahead - sn * r];
    this.prints.add(ground.height, x, y, s.heading + (foot ? 0.14 : -0.14), size);
    if (ground.surface(x, y) !== 'piste') host.spray.emit(1, x, y, ground.height(x, y), sn * 0.5, cs * 0.5, 0.1);
  }

  private drawWalker(s: Sled, dt: number): void {
    const { height, surface } = this.ground;
    const e = 1.5;
    const [gx, gy] = [(height(s.x + e, s.y) - height(s.x - e, s.y)) / (2 * e), (height(s.x, s.y + e) - height(s.x, s.y - e)) / (2 * e)];
    this.host.me().update(
      {
        x: s.x, y: s.y, z: s.z, heading: s.heading, ground: height, speed: s.speed, steer: this.turned,
        toFall: wrap(Math.atan2(-gx, -gy) - s.heading), steep: Math.hypot(gx, gy), sink: surface(s.x, s.y) === 'piste' ? 0.01 : 0.07,
        turnG: 0, air: false, spin: 0, flip: 0, fakie: false, charge: 0, brake: false, push: false, fallen: 0,
        walk: { at: ((this.pace % 1) + 1) % 1, busy: this.busy ? this.gesture : undefined },
      },
      dt,
    );
  }

  private passTime(dt: number, s: Sled): void {
    const r = this.rescue;
    if (this.pause < Infinity && !this.round && (this.pause -= dt) <= 0) this.call();
    if (r) {
      r.t += dt;
      if (r.stage === 'call' && Math.hypot(r.x - s.x, r.y - s.y) < REACH && Math.abs(s.speed) < 2.2 && !this.host.skier()?.riding) {
        r.stage = 'care';
        r.reached = r.t;
      }
      if (r.stage === 'move') this.feel(r, s, dt);
    }
    const c = this.charge ?? this.request;
    if (c && (c.zone === 'asked' || c.zone === 'busy') && (c.t -= dt) <= 0) {
      if (c.zone === 'asked' && Math.random() < 0.28) {
        Object.assign(c, { zone: 'busy', t: 4 + Math.random() * 3 });
        this.host.toast(`Radio : « Attendez, ${pick(['une dameuse redescend', 'deux randonneurs passent dessous', 'un collègue est encore en bas'])}. »`);
      } else {
        c.zone = 'clear';
        this.host.toast('Radio : « Zone vide, tir autorisé. »');
      }
    }
    if (this.round) {
      this.round.t += dt;
      if (finished(this.round) && !this.duty?.flying && this.slides.every((q) => q.slide.still)) {
        this.pidaNote = judgeRound(this.round);
        if (this.mission === 'pida') return this.end();
        this.round = undefined;
        this.pause = 7;
        const { afoot } = this;
        this.endDuty();
        if (afoot) {
          this.walkOn(false);
          // Il a ses skis sur le dos : il les chausse, même si le joueur préfère la motoneige.
          if (this.gliding) this.put(...this.freeSpot(s));
          else this.mount(true);
          this.ready = true;
        }
        this.host.toast(`Domaine sécurisé : les pistes ouvrent${afoot ? ', et vous rechaussez' : ''}. Rejoignez un poste, la radio peut appeler.`, true);
      }
    }
  }

  /** Ce que ressent la victime pendant la descente. */
  private feel(r: Rescue, s: Sled, dt: number): void {
    const me = this.host.skier();
    const f = this.felt;
    const speed = Math.abs(s.speed);
    if (me?.riding || dt <= 0) {
      Object.assign(f, { speed, heading: s.heading, push: 0, side: 0 });
      return;
    }
    const k = 1 - Math.exp(-dt * 6);
    f.push += ((speed - f.speed) / dt - f.push) * k;
    f.side += ((wrap(s.heading - f.heading) / dt) * speed - f.side) * k;
    f.speed = speed;
    f.heading = s.heading;
    const why = jolt(r, { speed, push: f.push, side: f.side, air: s.air && !me?.fell, fallen: !!me?.fell }, dt);
    if (why && this.clock - this.warned > 3.5) {
      this.warned = this.clock;
      this.host.toast(why);
    }
  }

  /** Le collègue : il descend droit sur la victime, puis attend à côté. */
  private drawMate(dt: number): void {
    const m = this.mate;
    if (!m) return;
    const SPAN = 7;
    if (!m.here) m.t -= dt;
    const u = Math.max(0, Math.min(1, 1 - m.t / SPAN));
    if (m.t > SPAN) return;
    const go = 1 - (1 - u) ** 2;
    const [x, y] = [m.from[0] + (m.to[0] - m.from[0]) * go, m.from[1] + (m.to[1] - m.from[1]) * go];
    const turn = Math.sin(u * 16) * 0.5 * (1 - u);
    const heading = this.down + (m.kind === 'barquette' ? turn * 0.6 : 0) + u ** 6 * 1.2;
    const speed = (2 * (1 - u) * 75) / SPAN;
    if (m.kind === 'barquette') {
      if (!m.skier) {
        m.skier = this.host.person(MATE);
        this.decor.add(m.skier.root, m.skier.ground);
      }
      m.skier.update({ x, y, z: 0, heading, ground: this.ground.height, speed, turnG: turn, toFall: -turn, steep: 0.25, air: false, spin: 0, flip: 0, fakie: false, charge: 0, brake: u > 0.7 && u < 1, push: false, fallen: 0, sink: 0 }, dt);
    } else {
      if (!m.moto) {
        m.moto = new SledModel(MATE.jacket, true);
        reflect(m.moto.root, this.host.env());
        this.decor.add(m.moto.root);
      }
      const q = startSled(x, y, heading, this.ground);
      q.speed = speed;
      q.odo = go * 75;
      m.moto.update(q, dt);
    }
    if (m.hitch !== this.hitch) {
      const back = m.kind === 'barquette' ? Barquette.pole : SLED.hitch + SLED.pole;
      const h = this.down + (heading - this.down) * 0.5;
      Object.assign(m.hitch, { x: x - Math.sin(h) * back, y: y - Math.cos(h) * back, heading: h });
      m.hitch.model.root.visible = true;
      this.lay(m.hitch.model.root, m.hitch.x, m.hitch.y, h, 0.9, 0.3);
    }
    if (!m.here && m.t <= 0) {
      m.here = true;
      // Le matériel est là : il remplace celui qui était resté ailleurs.
      if (this.hitch && this.hitch !== m.hitch) this.dropHitch();
      this.hitch = m.hitch;
      this.host.toast(m.kind === 'barquette' ? 'Votre collègue est là, avec la barquette, le matelas et l’oxygène.' : 'Le traîneau est là, avec le matelas et l’oxygène.');
    }
    // Une fois la victime partie, il reste ranger, puis disparaît dès qu'on est loin.
    if (m.here && this.rescue?.stage === 'move' && Math.hypot(m.to[0] - this.s!.x, m.to[1] - this.s!.y) > 70) this.clearMate();
  }

  private drawHeli(dt: number): void {
    const gone = this.leaving;
    for (const h of [this.heli, gone]) {
      if (!h) continue;
      if (h.state === 'come') {
        h.t -= dt;
        if (h.t <= 0) {
          h.state = 'wait';
          h.t = 0;
          this.host.toast('L’hélicoptère est posé : installez la victime.');
        }
      } else h.t += dt;
      // u : 1 au sol, 0 au loin.
      const u = h.state === 'come' ? Math.max(0, 1 - h.t / LANDING) : h.state === 'wait' ? 1 : Math.max(0, 1 - h.t / LANDING);
      const { root } = h.model;
      root.visible = h.state !== 'come' || h.t < LANDING;
      const far = (1 - u) ** 1.6 * 420;
      const way = h.state === 'go' ? h.way + 0.5 : h.way;
      const [x, y] = [h.pad[0] + Math.sin(way) * far, h.pad[1] + Math.cos(way) * far];
      const floor = this.ground.height(h.pad[0], h.pad[1]);
      const high = (1 - u) ** 1.15 * 95;
      root.position.set(x, Math.max(floor, u > 0.98 ? floor : this.ground.height(x, y)) + high, -y);
      // En arrivant il freine, cabré ; en partant il pique.
      root.rotation.set(h.state === 'go' ? -0.22 * Math.min(1, h.t) * (1 - u) : 0.16 * Math.min(1, (1 - u) * 3), -(h.state === 'go' ? way : way + Math.PI), 0, 'YXZ');
      h.model.update(dt, h.state === 'wait' ? 0.75 : 1);
      // Le souffle soulève la neige.
      if (dt && high < 26 && Math.random() < dt * 34 * (1 - high / 26)) {
        const a = Math.random() * 6.28;
        const v = 5 + Math.random() * 6;
        const [px, py] = [h.pad[0] + Math.sin(a) * 4, h.pad[1] + Math.cos(a) * 4];
        this.powderCloud!.puff(px, py, this.ground.height(px, py) + 0.4, Math.sin(a) * v, Math.cos(a) * v, 0.5, 1.3, 1.9);
      }
      if (h === gone && h.t > LANDING) {
        disposeAll(root);
        this.leaving = undefined;
      }
    }
  }

  /** À skis derrière vous : il passe là où vous êtes passé. */
  private drawFollower(s: Sled, dt: number): void {
    const f = this.follower;
    if (!f) return;
    const lift = this.host.lift();
    f.setSeated(lift?.type === 'chair');
    f.root.visible = f.ground.visible = lift?.type !== 'cabin';
    const pose = { speed: 0, turnG: 0, toFall: 0, steep: 0.2, air: false, spin: 0, flip: 0, fakie: false, charge: 0, brake: false, push: false, fallen: 0, sink: 0 };
    if (lift) {
      const [x, y] = [lift.x + Math.cos(lift.heading) * 0.62, lift.y - Math.sin(lift.heading) * 0.62];
      f.update({ x, y, z: lift.z, heading: lift.heading, ground: this.ground.height, ...pose, ...(lift.type === 'chair' ? { seat: lift.z } : { tow: lift.type === 'tbar' }) }, dt);
      this.steps = [{ x, y, h: lift.heading }];
      return;
    }
    const last = this.steps[this.steps.length - 1];
    if (!last || Math.hypot(last.x - s.x, last.y - s.y) > 0.5) this.steps.push({ x: s.x, y: s.y, h: s.heading });
    // À quelques mètres derrière, sur la même trace.
    while (this.steps.length > 12) this.steps.shift();
    const [a, b] = [this.steps[0], this.steps[Math.min(1, this.steps.length - 1)]];
    const at = (this.trailAt ??= { x: a.x, y: a.y, h: a.h });
    const k = 1 - Math.exp(-dt * 5);
    const was = at.h;
    at.x += (a.x - at.x) * k;
    at.y += (a.y - at.y) * k;
    at.h += wrap((this.steps.length > 1 ? Math.atan2(b.x - a.x, b.y - a.y) : a.h) - at.h) * (1 - Math.exp(-dt * 4));
    const v = Math.abs(s.speed);
    const turn = dt > 0 ? (wrap(at.h - was) / dt) * v : 0;
    f.update({ x: at.x, y: at.y, z: 0, heading: at.h, ground: this.ground.height, ...pose, speed: v, turnG: Math.max(-0.7, Math.min(0.7, turn / 9.81)), brake: v < 4 && v > 0.4 }, dt);
  }
  private trailAt?: { x: number; y: number; h: number };

  // ---------- L'écran ----------

  readout(): { speed: string; alt: string; dot: string; where: string } {
    const [s, w] = [this.s!, this.w!];
    const p = pisteAt(w, s.x, s.y);
    const i = cellIndex(w, s.x, s.y);
    return {
      speed: num(Math.abs(s.speed) * 3.6),
      alt: `${Math.round(trueAltitude(w, s.z))} m`,
      dot: p ? pisteColor(p.kind) : '',
      where: p ? p.name || pisteLabel(p.kind) : i >= 0 && w.surf[i] === FOREST ? 'Forêt' : 'Hors-piste',
    };
  }

  /** Le panneau : la victime, le poste ou le point de tir devant soi. */
  private panel(s: Sled, w: World): SiteView | undefined {
    if (this.host.skier()?.riding || (this.skiing && s.air)) return undefined;
    const b = this.busy;
    const busy = b && { label: b.label, part: b.t / b.span, bad: b.bad, long: !b.hold && b.span > 2 };
    const slow = Math.abs(s.speed) < 2.4;
    const r = this.rescue;
    if (r?.stage === 'care' && slow && Math.hypot(r.x - s.x, r.y - s.y) < REACH + 3) return { ...this.careView(r), ...(busy ? { busy } : {}) };
    if (r?.stage === 'move' && slow) {
      const p = this.postHere();
      if (p?.care) return { title: p.name, state: { text: 'médecin', cls: 'run' }, busy, groups: [{ acts: [{ id: 'hand', label: 'Remettre la victime (rester appuyé)', glyph: 'heart-pulse', key: mine.cap('act'), primary: true, hold: true }] }] };
      return undefined;
    }
    const shot = this.shotView(s, w);
    if (shot) return { ...shot, ...(busy ? { busy } : {}) };
    if (!slow || Math.abs(s.speed) > 1.5 || this.round) return undefined;
    const post = this.postHere();
    const h = this.hitch;
    const act = (label: string): SiteAct => ({ id: 'tow', label, glyph: 'sled', key: mine.cap('act'), primary: true });
    if (post) {
      const left = `${post.sleds} barquette${post.sleds > 1 ? 's' : ''}`;
      const label = h?.on ? (h.kind === 'barquette' ? 'Ranger la barquette' : 'Ranger le traîneau') : this.gliding ? (post.sleds ? 'Prendre une barquette' : '') : 'Atteler le traîneau';
      return { title: post.name, state: { text: post.sleds ? left : 'plus de barquette', cls: post.sleds ? 'run' : 'wait' }, groups: label ? [{ acts: [act(label)] }] : [] };
    }
    if (h && !h.on && Math.hypot(h.x - s.x, h.y - s.y) < 6) return { title: h.kind === 'barquette' ? 'La barquette' : 'Le traîneau', state: { text: 'posé ici', cls: 'wait' }, groups: [{ acts: [act(h.kind === 'barquette' ? 'Prendre la barquette' : 'Atteler le traîneau')] }] };
    return undefined;
  }

  private careView(r: Rescue): SiteView {
    const pro = this.level === 'pro';
    const known = pro ? assessed(r) : r.seen.length > 0;
    const title = known ? r.injury.name : 'La victime';
    const state = { text: !r.signed ? 'à baliser' : !r.seen.length ? 'à examiner' : ['', 'état stable', 'à surveiller', 'urgence'][known ? r.injury.urgent : 1], cls: !r.signed || (known && r.injury.urgent === 3) ? 'fault' : 'wait' };
    if (!r.signed) return { title, state, text: 'D’abord, protéger : deux skis en croix, plus haut, pour que les skieurs s’écartent.', groups: [{ acts: [{ id: 'sign', label: 'Baliser (rester appuyé)', glyph: 'x', key: mine.cap('act'), primary: true, hold: true }] }] };
    const to = (page: typeof this.page, label: string, glyph: IconName, primary = false): SiteAct => ({ id: `page:${page}`, label, glyph, key: mine.cap('list'), primary });
    const seen = pro ? r.seen.map((k) => ({ text: r.injury.signs[k] ?? LOOKS[k].fine, bad: !!r.injury.signs[k] })) : Object.values(r.injury.signs).map((text) => ({ text, bad: true }));
    if (this.page === 'looks') {
      if (!pro && !r.seen.length) return { title, state, text: 'Parlez-lui, regardez sa respiration, cherchez ce qui fait mal.', groups: [{ acts: [{ id: 'look', label: 'Faire le bilan (rester appuyé)', glyph: 'stethoscope', key: mine.cap('act'), primary: true, hold: true }] }] };
      return {
        title,
        state,
        seen,
        groups: [
          { title: 'Le bilan', cls: 'looks', acts: LOOK_IDS.map((k, i) => ({ id: `look:${k}`, label: LOOKS[k].label, glyph: 'eye', key: String(i + 1), done: r.seen.includes(k) })) },
          { acts: [to('cares', 'Conditionner…', 'bandage', known)] },
        ],
      };
    }
    if (this.page === 'cares') {
      const gone = missing(r);
      const first = gone.find((c) => this.kit || !CARES[c].sled);
      const acts: SiteAct[] = CARE_IDS.map((c, i) => ({ id: `care:${c}`, label: CARES[c].label, glyph: CARES[c].glyph, key: String(i + 1), done: r.cares.includes(c), primary: !pro && c === first }));
      const m = this.mate && !this.mate.here ? this.mate : undefined;
      const waits = !this.kit && !m;
      // En Débutant, on ne demande par radio que ce qui convient.
      const best = bestWay(r.injury, ['barquette', 'traineau']);
      return {
        title,
        state,
        text: m ? `${m.kind === 'barquette' ? 'La barquette' : 'Le traîneau'} arrive dans ${Math.ceil(m.t)} s.` : !pro && gone.length ? `Il faut : ${list(gone)}.` : this.kit ? undefined : 'Le matelas coquille et l’oxygène viennent avec la barquette ou le traîneau.',
        seen,
        groups: [
          { title: 'Le matériel', cls: 'cares', acts },
          ...(waits ? [{ title: 'Par radio', acts: (['barquette', 'traineau'] as const).map((k): SiteAct => ({ id: `order:${k}`, label: k === 'barquette' ? 'Une barquette' : 'Le traîneau', glyph: 'radio', primary: !pro && !first && gone.length > 0 && k === best })) }] : []),
          { acts: [to('ways', 'Évacuer…', 'ambulance', !gone.length && !pro)] },
        ],
      };
    }
    const fly = this.heli;
    const mate = this.mate && !this.mate.here ? this.mate : undefined;
    const best = bestWay(r.injury, this.ways);
    const says = (k: Way): string => {
      if (k === 'skis') return WAYS.skis.label;
      if (k === 'helico') return fly?.state === 'wait' ? 'Porter à l’hélicoptère' : fly ? `Hélicoptère : ${Math.ceil(fly.t)}\u00a0s` : 'Appeler l’hélicoptère';
      if (this.hitchHere(k)) return k === 'barquette' ? 'Installer dans la barquette' : 'Installer sur le traîneau';
      return mate?.kind === k ? `${WAYS[k].label} : ${Math.ceil(mate.t)}\u00a0s` : `Demander ${k === 'barquette' ? 'une barquette' : 'le traîneau'}`;
    };
    const glyphs: Record<Way, IconName> = { skis: 'mountain-snow', barquette: 'sled', traineau: 'tractor', helico: 'helicopter' };
    return {
      title,
      state,
      text: `Vent ${num(this.wind.speed * 3.6)} km/h. ${fly ? '' : this.wind.speed > HELI_WIND ? 'Trop fort pour l’hélicoptère. ' : !this.pad ? 'Pas de place ici pour l’hélicoptère. ' : ''}La barquette se tire à skis, le traîneau en motoneige.`,
      groups: [
        { title: 'Comment l’évacuer ?', cls: 'ways', acts: WAY_IDS.map((k, i) => ({ id: `way:${k}`, label: says(k), glyph: glyphs[k], key: String(i + 1), primary: !pro && k === best })) },
        { acts: [{ id: 'page:cares', label: 'Revenir au matériel', glyph: 'bandage', key: mine.cap('list') }] },
      ],
    };
  }

  /** Un point de tir : observer, décider, poser, s'éloigner, demander la zone, tirer. */
  private shotView(s: Sled, w: World): SiteView | undefined {
    const r = this.round;
    this.fleeing = false;
    if (!r || this.filming) return undefined;
    if (this.duty) return this.gunView(s, this.duty);
    const c = this.charge;
    if (c) {
      const shot = r.shots[c.n];
      const d = Math.hypot(shot.x - s.x, shot.y - s.y);
      if (d > 220) return undefined;
      const risk = sheltered(w, shot, s.x, s.y);
      this.fleeing = !!risk;
      const zone: SiteAct = { id: 'zone', label: c.zone === 'none' ? 'Demander la zone (radio)' : c.zone === 'clear' ? 'Zone vide' : 'La radio vérifie…', glyph: 'radio', done: c.zone === 'clear', primary: c.zone === 'none', key: c.zone === 'none' ? mine.cap('act') : undefined };
      const ok = c.zone === 'clear' && !risk;
      return {
        title: `Point ${c.n + 1}`,
        state: { text: 'charge posée', cls: 'fault' },
        text: risk === 'below' ? 'Vous êtes sur le chemin de la coulée : remontez sur la crête.' : risk ? `Éloignez-vous sur la crête : encore ${Math.max(1, Math.ceil(30 - d))} m.` : c.zone === 'clear' ? 'Vous êtes à l’abri.' : 'À l’abri. Personne ne doit être dessous.',
        groups: [{ acts: [zone, ...(ok ? [{ id: 'fire', label: 'Déclencher', glyph: 'zap' as IconName, key: mine.cap('act'), primary: true }] : [])] }],
      };
    }
    if (Math.abs(s.speed) > 2.4) return undefined;
    const n = this.shotHere();
    if (n < 0) return undefined;
    const shot = r.shots[n];
    const title = `Point ${n + 1} sur ${r.shots.length}`;
    if (!this.afoot) return { title, state: { text: r.state[n] === 'todo' ? 'à observer' : 'à juger', cls: 'wait' }, text: 'On observe et l’on pose la charge à pied.', groups: [{ acts: [{ id: 'boots', label: this.host.board() ? 'Enlever le snowboard' : 'Déchausser', glyph: 'footprints', key: mine.cap('act'), primary: true }] }] };
    if (r.state[n] === 'todo') return { title, state: { text: 'à observer', cls: 'wait' }, text: `Au-dessus de la piste ${shot.piste}.`, groups: [{ acts: [{ id: `probe:${n}`, label: 'Observer et sonder (rester appuyé)', glyph: 'eye', key: mine.cap('act'), primary: true, hold: true }] }] };
    const pro = this.level === 'pro';
    const facts = `${shot.deg}°, vers ${toward(shot.dir)}. ${shot.cm} cm de neige soufflée.`;
    return {
      title,
      state: pro ? { text: 'à vous de juger', cls: 'wait' } : shot.loaded ? { text: 'plaque', cls: 'fault' } : { text: 'ça tient', cls: 'run' },
      text: pro ? facts : `${facts} ${shot.loaded ? 'Une plaque menace la piste : à déclencher.' : 'La neige tient : rien à tirer.'}`,
      groups: [
        {
          acts: [
            { id: `place:${n}`, label: 'Poser la charge (rester appuyé)', glyph: 'zap', key: pro ? '1' : shot.loaded ? mine.cap('act') : '1', primary: !pro && shot.loaded, hold: true },
            { id: `leave:${n}`, label: 'Laisser : ça tient', glyph: 'check', key: pro ? '2' : shot.loaded ? '2' : mine.cap('act'), primary: !pro && !shot.loaded },
          ],
        },
      ],
    };
  }

  /** Au canon avalancheur : observer aux jumelles, pointer le tube, demander la zone, tirer. */
  private gunView(s: Sled, d: BlasterDuty): SiteView | undefined {
    const r = this.round!;
    const n = this.aimed;
    const shot = r.shots[n];
    if (!shot || d.flying || finished(r) || (!d.manned && (!d.near(s) || Math.abs(s.speed) > 2.4))) return undefined;
    const title = d.manned ? `Point ${n + 1} sur ${r.shots.length}` : blasterName(d.gun);
    const act = mine.cap('act');
    if (!this.afoot) return { title, state: { text: 'prêt', cls: 'run' }, text: 'On tire à pied, debout derrière le tube.', groups: [{ acts: [{ id: 'boots', label: this.host.board() ? 'Enlever le snowboard' : 'Déchausser', glyph: 'footprints', key: act, primary: true }] }] };
    const quit: SiteAct[] = d.manned ? [{ id: 'man:off', label: 'Quitter le canon', glyph: 'footprints', key: mine.cap('list') }] : [];
    if (r.state[n] === 'todo') return { title, state: { text: 'à observer', cls: 'wait' }, text: `Au-dessus de la piste ${shot.piste}.`, groups: [{ acts: [{ id: `spy:${n}`, label: 'Observer aux jumelles (rester appuyé)', glyph: 'binoculars', key: act, primary: true, hold: true }, ...quit] }] };
    if (!d.manned) return { title, state: { text: 'prêt', cls: 'run' }, groups: [{ acts: [{ id: 'man:on', label: 'Reprendre le tir', glyph: 'crosshair', key: act, primary: true }] }] };
    const pro = this.level === 'pro';
    const facts = `${shot.deg}°, vers ${toward(shot.dir)}. ${shot.cm} cm de neige soufflée.`;
    const zone = this.request?.zone ?? 'none';
    const aim = pro || shot.loaded ? d.aimView(n) : undefined;
    const ready = zone === 'clear';
    const acts: SiteAct[] = [
      ready
        ? { id: 'shoot', label: 'Tirer', glyph: 'zap', key: pro || aim?.lands.good ? act : undefined, primary: pro || !!aim?.lands.good }
        : { id: 'zone', label: zone === 'none' ? 'Demander la zone (radio)' : 'La radio vérifie…', glyph: 'radio', key: zone === 'none' && (pro || shot.loaded) ? act : zone === 'none' ? '1' : undefined, primary: zone === 'none' && (pro || shot.loaded) },
      { id: `leave:${n}`, label: 'Laisser : ça tient', glyph: 'check', key: !pro && !shot.loaded ? act : '2', primary: !pro && !shot.loaded },
      ...quit,
    ];
    return {
      title,
      state: pro ? { text: 'à vous de juger', cls: 'wait' } : shot.loaded ? { text: 'plaque', cls: 'fault' } : { text: 'ça tient', cls: 'run' },
      text: pro || !shot.loaded ? `${facts}${pro ? '' : ' La neige tient : rien à tirer.'}` : 'Une plaque menace la piste.',
      ...(aim ? { aim } : {}),
      groups: [
        ...(pro ? [{ title: `Pression : ${d.aim.bar} bars`, acts: [{ id: 'bar:-1', label: 'Moins', glyph: 'minus' as IconName, key: '3' }, { id: 'bar:1', label: 'Plus', glyph: 'plus' as IconName, key: '4' }] }] : []),
        { acts },
      ],
    };
  }

  /** Pour monter jusque-là à skis : la remontée à prendre, si c'est plus haut et qu'il y en a une. */
  private climb(x: number, y: number): LiftLine | undefined {
    const [w, s] = [this.w!, this.s!];
    const [me, to] = [heightAt(w, s.x, s.y), heightAt(w, x, y)];
    if (!this.gliding || this.host.skier()?.riding || (to - me) / w.relief < 25) return undefined;
    let [best, least] = [undefined as LiftLine | undefined, Infinity];
    for (const l of this.host.lines()) {
      if (this.refuses(l.type)) continue;
      const [a, b] = [l.pts[0], l.pts[l.pts.length - 1]];
      const [low, top] = [heightAt(w, a[0], a[1]), heightAt(w, b[0], b[1])];
      // On y va en descendant, et elle arrive assez haut pour redescendre jusqu'au but.
      if (top < to - 8 || low > me + 12) continue;
      const cost = Math.hypot(a[0] - s.x, a[1] - s.y) + Math.hypot(b[0] - x, b[1] - y) * 1.3 + (me - low);
      if (cost < least) [best, least] = [l, cost];
    }
    return best;
  }
  /** La remontée conseillée : cherchée de temps en temps seulement. */
  private via?: { key: string; at: number; line?: LiftLine };
  private byLift<T extends { x: number; y: number; name: string; text: string; cls: string }>(g: T): T {
    const k = `${g.x.toFixed(0)}:${g.y.toFixed(0)}:${this.gliding}:${!!this.hitch?.on}`;
    if (this.via?.key !== k || this.clock - this.via.at > 1.5) this.via = { key: k, at: this.clock, line: this.climb(g.x, g.y) };
    const l = this.via.line;
    if (!l) return g;
    const [x, y] = l.pts[0];
    const d = Math.hypot(x - this.s!.x, y - this.s!.y);
    return { ...g, x, y, name: `Monter par ${l.name || 'la remontée'}`, text: `puis ${g.name.charAt(0).toLowerCase()}${g.name.slice(1)} · ${meters(d)}` };
  }

  /** Où aller : la victime, le poste, ou le point de tir ; s'il faut monter, la remontée d'abord. */
  private goal(): { x: number; y: number; name: string; text: string; cls: string } | undefined {
    const g = this.target();
    return g && !this.afoot && this.rescue?.stage !== 'care' ? this.byLift(g) : g;
  }
  private target(): { x: number; y: number; name: string; text: string; cls: string } | undefined {
    const s = this.s!;
    const r = this.rescue;
    const away = (x: number, y: number) => meters(Math.hypot(x - s.x, y - s.y));
    if (this.round) {
      const shot = this.round.shots[this.aimed];
      if (!shot || this.charge || this.filming) return undefined;
      const d = this.duty;
      if (d && !d.manned) return { x: d.gun.x, y: d.gun.y, name: blasterName(d.gun), text: `le PIDA se tire de là · ${away(d.gun.x, d.gun.y)}`, cls: 'tune' };
      if (d) return { x: shot.x, y: shot.y, name: `Point ${this.aimed + 1} sur ${this.round.shots.length}`, text: `au-dessus de ${shot.piste} · ${away(shot.x, shot.y)}`, cls: 'tune' };
      return { x: shot.crest[0], y: shot.crest[1], name: `Point ${this.aimed + 1} sur ${this.round.shots.length}`, text: `au-dessus de ${shot.piste} · ${away(...shot.crest)}`, cls: 'tune' };
    }
    if (!r) return undefined;
    const near = (ok: (p: Post) => boolean) => this.posts.filter(ok).sort((a, b) => Math.hypot(a.x - s.x, a.y - s.y) - Math.hypot(b.x - s.x, b.y - s.y))[0];
    if (r.stage === 'move') {
      const p = near((q) => q.care) ?? this.posts[0];
      return p && { x: p.x, y: p.y, name: p.name, text: `remettre la victime · ${away(p.x, p.y)}`, cls: 'tune' };
    }
    if (this.seek === 'post') {
      const p = near((q) => q.sleds > 0 || !this.gliding);
      if (p) return { x: p.x, y: p.y, name: p.name, text: `${this.gliding ? 'une barquette' : 'le traîneau'} · ${away(p.x, p.y)}`, cls: 'tune' };
    }
    return { x: r.x, y: r.y, name: `Secours : piste ${r.piste || 'sans nom'}`, text: `${r.stage === 'call' ? clock(r.t) : 'sur place'} · ${away(r.x, r.y)}`, cls: '' };
  }

  private drawHud(s: Sled, w: World): void {
    this.view = this.panel(s, w);
    if (this.picked && !this.view?.groups.some((g) => g.acts.some((q) => q.id === this.picked))) this.picked = '';
    this.site.show(this.view, this.picked);
    const r = this.rescue;
    this.root.classList.toggle('at-fault', (r?.stage === 'care' || !!this.duty?.manned) && !!this.view);
    this.root.classList.toggle('gliding', this.skiing);
    const { next, tow, ride } = this.tools;
    const left = this.round ? this.round.state.filter((k) => k === 'todo' || k === 'seen').length : 0;
    set(next.sub, this.round ? `${left} point${left > 1 ? 's' : ''}` : r ? (r.stage === 'move' ? 'au poste' : this.seek === 'victim' ? 'la victime' : 'le poste') : 'rien');
    next.b.classList.toggle('alarm', !!r && r.stage !== 'move');
    const h = this.hitch;
    set(tow.sub, h?.on ? (this.postHere() ? 'ranger' : 'poser') : 'prendre');
    tow.b.classList.toggle('on', !!h?.on);
    tow.b.classList.toggle('dim', !h && !this.postHere());
    tow.b.hidden = !!this.round;
    set(this.rideLabel, this.round ? (this.afoot ? 'Chausser' : 'Déchausser') : this.host.rideName());
    set(ride.sub, this.round ? (this.host.board() ? 'le snowboard' : 'les skis') : 'changer');
    ride.b.hidden = r?.stage === 'move' || !!h?.on || !!this.duty?.manned;
    const g = this.goal();
    this.point(g, g?.name, g?.text, g?.cls);
    this.drawGoals(r);
    set(this.status, this.round ? `Cette nuit : ${this.night.snow} cm, vent ${num(this.night.wind * 3.6)} km/h ${windFrom(this.night.from)}${this.duty ? `. En ce moment : vent ${num(this.wind.speed * 3.6)} km/h ${windFrom(this.wind.from)}` : ''}` : `Vent ${num(this.wind.speed * 3.6)} km/h ${windFrom(this.wind.from)}`);
    const say = this.advice(s, w);
    set(this.hint, say);
    if (this.hint.hidden === !!say) this.hint.hidden = !say;
  }

  private drawGoals(r: Rescue | undefined): void {
    const rows: { name: string; part: string; k: number; bad?: boolean }[] = [];
    if (this.round) {
      const all = this.round.shots.length;
      const did = this.round.state.filter((k) => k === 'fired' || k === 'left').length;
      rows.push({ name: 'Points faits', part: `${did} sur ${all}`, k: did / all }, { name: this.round.gun ? 'Flèches' : 'Charges', part: String(this.round.charges - (this.charge ? 1 : 0)), k: (this.round.charges - (this.charge ? 1 : 0)) / Math.max(1, this.round.shots.filter((s) => s.loaded).length + (this.round.gun ? 2 : 1)) });
    } else if (this.pause < Infinity || r) {
      rows.push({ name: 'Secours', part: `${this.done.length + (r ? 1 : 0)} sur ${CALLS}`, k: this.done.length / CALLS });
      if (r?.stage === 'call') rows.push({ name: 'Arriver avant', part: clock(Math.max(0, r.par - r.t)), k: Math.max(0, 1 - r.t / r.par), bad: r.t > r.par });
      if (r?.stage === 'move') rows.push({ name: 'Confort', part: `${Math.round(r.comfort * 100)} %`, k: r.comfort, bad: r.comfort < 0.6 });
    }
    this.goals.hidden = !rows.length;
    while (this.rows.length < rows.length) {
      const q = { name: el('span', {}), bar: el('i', {}), part: el('b', {}) };
      const li = el('li', {}, q.name, q.part, el('div', {}, q.bar));
      this.goals.append(li);
      this.rows.push({ li, ...q });
    }
    this.rows.forEach((q, i) => {
      const v = rows[i];
      q.li.hidden = !v;
      if (!v) return;
      set(q.name, v.name);
      set(q.part, v.part);
      q.bar.style.width = `${(v.k * 100).toFixed(1)}%`;
      q.bar.classList.toggle('bad', !!v.bad);
      q.bar.classList.toggle('done', v.k >= 1 && !v.bad);
    });
  }

  private advice(s: Sled, w: World): string {
    if (this.view) return '';
    if (this.busy) return this.busy.label;
    if (this.filming) return 'Avancez pour reprendre la main.';
    if (this.ready) return `${this.host.rideName()} aux pieds : avancez pour descendre.`;
    const r = this.rescue;
    const fast = Math.abs(s.speed) * 3.6;
    if (this.round) {
      if (!this.round.shots[this.aimed] || this.charge || this.duty?.manned) return '';
      if (Math.abs(s.speed) >= 0.3) return '';
      const how = this.host.touch() || !mine.cap('swap') ? '' : ` (${key('swap')})`;
      return this.afoot ? `Suivez la flèche, à pied ou à skis${how}.` : this.via?.line ? 'Le point est plus haut : descendez jusqu’à la remontée.' : `Suivez la flèche. Si ça monte, déchaussez${how}.`;
    }
    if (!r) return this.pause < Infinity ? 'À l’écoute de la radio…' : '';
    if (r.stage === 'move') return fast > WAYS[r.way!].limit ? `Trop vite : ${WAYS[r.way!].limit} km/h au plus.` : this.via?.line && Math.abs(s.speed) < 1 && !this.host.skier()?.riding ? 'Le poste est plus haut : descendez jusqu’à la remontée.' : '';
    const d = Math.hypot(r.x - s.x, r.y - s.y);
    if (d < 40) return Math.abs(s.speed) > 2 ? 'Vous y êtes presque : arrêtez-vous tout près.' : 'Approchez-vous encore.';
    if (Math.abs(s.speed) >= 1) return '';
    if (this.gliding && (heightAt(w, r.x, r.y) - s.z) / w.relief > 25) return this.via?.line ? 'La victime est plus haut : prenez la remontée, ou la motoneige.' : 'La victime est plus haut : prenez la motoneige.';
    return this.hitch?.on || this.postHere() ? '' : 'Suivez la flèche. Sur place, une barquette se demande par radio.';
  }

  private drawLabels(s: Sled, w: World, paused: boolean): void {
    const out: Label[] = [];
    const { camera } = this.host;
    if (paused || this.filming) return this.labels.draw(out, camera);
    const far = (x: number, y: number) => Math.hypot(x - s.x, y - s.y);
    const r = this.rescue;
    if (r && r.stage !== 'move' && !this.caring) out.push({ x: r.x, y: r.y, z: heightAt(w, r.x, r.y) + 1.8, d: 0, text: r.stage === 'call' ? 'Blessé' : 'La victime', small: meters(far(r.x, r.y)), cls: 'fault' });
    for (const p of this.posts) {
      const d = far(p.x, p.y);
      if (d < 260 || (r?.stage === 'move' && p.care)) out.push({ x: p.x, y: p.y, z: heightAt(w, p.x, p.y) + 3.8, d: Math.min(d, 200), text: p.name, small: meters(d), cls: 'anchor' });
    }
    this.round?.shots.forEach((q, n) => {
      const k = this.round!.state[n];
      const gun = !!this.duty?.manned;
      const d = gun ? (n === this.aimed ? 20 : 200) : far(...q.crest);
      // Le point où il se tient est déjà dans le panneau : son nom lui cacherait le dos.
      if (d < 700 && d > 6) out.push({ x: q.x, y: q.y, z: heightAt(w, q.x, q.y) + 2.2, d: n === this.aimed ? 0 : d * 0.5, text: `Point ${n + 1}`, small: k === 'fired' ? 'tiré' : k === 'left' ? 'laissé' : k === 'placed' ? 'charge posée' : meters(gun ? far(q.x, q.y) : d), cls: k === 'fired' || k === 'left' ? 'module' : k === 'placed' ? 'fault' : 'over' });
    });
    const h = this.hitch;
    if (h && !h.on && !(r?.stage === 'care')) out.push({ x: h.x, y: h.y, z: heightAt(w, h.x, h.y) + 1.4, d: far(h.x, h.y), text: h.kind === 'barquette' ? 'Barquette' : 'Traîneau', small: meters(far(h.x, h.y)), cls: 'module' });
    this.labels.draw(out, camera, 520);
  }

  drawMap(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => [number, number], ratio: number): void {
    const w = this.w;
    if (!w) return;
    const dot = (x: number, y: number, r: number, color: string) => {
      const [px, py] = to(x, y);
      ctx.beginPath();
      ctx.arc(px, py, r * ratio, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = ratio;
      ctx.stroke();
    };
    for (const p of this.posts) {
      const [px, py] = to(p.x, p.y);
      const a = 5 * ratio;
      ctx.fillStyle = '#0b8a53';
      ctx.fillRect(px - a, py - a, 2 * a, 2 * a);
      ctx.fillStyle = '#fff';
      ctx.fillRect(px - a * 0.66, py - a * 0.2, a * 1.32, a * 0.4);
      ctx.fillRect(px - a * 0.2, py - a * 0.66, a * 0.4, a * 1.32);
    }
    this.round?.shots.forEach((q, n) => {
      const k = this.round!.state[n];
      dot(q.x, q.y, n === this.aimed ? 4.4 : 3.2, k === 'fired' ? '#1f86e8' : k === 'left' ? '#26c165' : k === 'placed' ? '#ff2a1a' : '#ff7a1a');
    });
    const d = this.duty;
    if (d) {
      // Le canon, et là où pointe le tube.
      const a = d.aim.dir;
      ctx.beginPath();
      ctx.moveTo(...to(d.gun.x, d.gun.y));
      ctx.lineTo(...to(d.gun.x + Math.sin(a) * 1600, d.gun.y + Math.cos(a) * 1600));
      ctx.strokeStyle = 'rgba(232, 100, 27, 0.75)';
      ctx.lineWidth = 1.4 * ratio;
      ctx.stroke();
      dot(d.gun.x, d.gun.y, 4, '#e8641b');
    }
    const r = this.rescue;
    if (r && r.stage !== 'move') dot(r.x, r.y, 4.4, this.clock % 1 < 0.6 ? '#ff2a1a' : '#8e130b');
    const g = this.goal();
    if (!g || !this.s || d?.manned) return;
    ctx.beginPath();
    ctx.moveTo(...to(this.s.x, this.s.y));
    ctx.lineTo(...to(g.x, g.y));
    ctx.setLineDash([4 * ratio, 3 * ratio]);
    ctx.strokeStyle = g.cls ? '#0b6b45' : '#d3200f';
    ctx.lineWidth = 1.6 * ratio;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  /** Pour les essais. */
  debug() {
    return { s: this.s, rescue: this.rescue, round: this.round, charge: this.charge, slides: this.slides, hitch: this.hitch, mate: this.mate, heli: this.heli, posts: this.posts, view: this.view, page: this.page, done: this.done, pause: this.pause, aimed: this.aimed, filming: this.filming, wind: this.wind, duty: this.duty, request: this.request };
  }
}

const lowerPost = (p: Post): string => (/^poste/i.test(p.name) ? `p${p.name.slice(1)}` : /^cabinet/i.test(p.name) ? `c${p.name.slice(1)}` : p.name);
/** « vers le nord », « vers l'est ». */
const toward = (rad: number): string => {
  const p = compass(rad * DEG);
  return /^[eo]/.test(p) ? `l’${p}` : `le ${p}`;
};
