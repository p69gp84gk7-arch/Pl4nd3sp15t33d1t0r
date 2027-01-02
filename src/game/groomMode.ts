/**
 * Le mode « Damage » : au volant de la dameuse à treuil. On étale les tas des canons, on comble les
 * creux, on fraise les pistes, et on refait les snowparks.
 *
 * Ce fichier relie les calculs (groomer.ts, snowpack.ts, parkEdit.ts) aux commandes, au dessin et à
 * l'écran ; l'onglet Jeu (gameView.ts) lui prête sa scène, sa caméra et ses messages.
 */
import * as THREE from 'three';
import { el } from '../ui/dom';
import { icon, type IconName } from '../ui/glyphs';
import { BladeSnow } from './bladeSnow';
import { BladePanel, bladeText } from './bladePanel';
import { touching, type Body, type Obstacles, type Push } from './bump';
import { RoundIndex, type Round } from './collide';
import type { SnowSpray } from './effects';
import { anchorName, anchorsOf, assist, BLADE, covers, drive, EAR, flatUnder, holds, holdsOf, hook, MACHINE, nearestAnchor, pushing, spot, startGroomer, straight, work, type Anchor, type Drive, type Groomer, type GroomGround } from './groomer';
import { GroomerModel } from './groomerModel';
import { key, keyCap, refreshCaps } from './keyCaps';
import { ACTS, BLADE_ACTS, EASY_TOOLS, GROOM_KEYS, GROOM_TAPS, type ActId, type Press } from './keys';
import { Labels, type Label } from './labels';
import type { Beams } from './night';
import { painted } from './liftModels';
import { PackMesh, refreshWork, workTexture } from './packMesh';
import { local, moduleSnow, placed, setModules, type Box, type Kick, type Park, type ParkGround, type ParkModule } from './park';
import { inFront, moduleVolume, nearestModule, onZone, preform, whyNot, zoneAt, type Plan, type Preform } from './parkEdit';
import { gatePosts, snowPaint, snowShape } from './parkModels';
import { meshHeight, pisteColor, pisteLabel } from './scene';
import type { CameraId } from './settings';
import { reflect } from './sky';
import { RADAR, radarColor, type WorkUniforms } from './snow';
import type { Solids } from './solids';
import { Throttle } from './throttle';
import { FILLED, GroomMap, hollowsOf, layHollow, layPile, pilesOf, SnowPack, type Hollow, type Pile } from './snowpack';
import { hangRope, leadRope, pathLength, ropePath, type Bend, type Point as RopePoint, type RopeWorld } from './winchRope';
import { buildingAt, cellIndex, FOREST, heightAt, PISTE, pisteAt, trueAltitude, type World } from './world';

/** Ce que l'onglet Jeu prête au mode damage. */
export interface GroomHost extends Obstacles {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  spray: SnowSpray;
  work: WorkUniforms;
  env(): THREE.Texture | undefined;
  /** Pas du relief dessiné près de la caméra (cases), et matière de la neige à travailler. */
  step(): number;
  layer(): THREE.Material;
  /** Retient le choix de la fraise, libre ou fixe. */
  keepTiller(free: boolean): void;
  parks(): ParkGround;
  cameraId(): CameraId;
  toast(msg: string, big?: boolean): void;
  /** Les snowparks ont changé : les redessiner et, si `save`, les enregistrer. */
  parksChanged(save: boolean): void;
  /** Un geste vient de changer l'état des boutons (pour les écrans tactiles). */
  touch(): boolean;
}

/** Où chaque caméra se place : derrière la machine et au-dessus (m). */
const CAMS: Record<CameraId, { label: string; back: number; up: number }> = {
  near: { label: 'Proche', back: 11.5, up: 5 },
  normal: { label: 'Normale', back: 16, up: 7.5 },
  far: { label: 'Éloignée', back: 30, up: 17 },
  head: { label: 'Cabine', back: 0, up: 0 },
  side: { label: 'De côté', back: 13, up: 3.6 },
};

const PARK_CAM = { label: '', back: 15, up: 17 };

/** Les tas et les creux sont posés pour de vrai quand la machine en approche (m). */
const LAY = 260;
/** Rayon des ronds qui font le tour de la machine, et leur place le long d'elle (m). */
const SIDE = 0.4;
const ends = (along: number, half: number) => [-1, 1].map((k) => [along, k * (half - SIDE), SIDE] as const);
/** Un point de la fraise (m), quand elle a pivoté de `swing` sur son attache. */
const swung = (swing: number, along: number, right: number): readonly [number, number] => {
  const { at } = MACHINE.hitch;
  const [s, c] = [Math.sin(swing), Math.cos(swing)];
  return [at + (along - at) * c - right * s, (along - at) * s + right * c];
};
const TAIL = -3.9;
/** La machine ; les bouts de la lame et de la fraise dépassent, et n'accrochent que ce qui est en dur. */
const bodyOf = (swing: number): Body => ({
  round: 1.95,
  rounds: [3.1, 1, -1, -2.9],
  brush: 0.3,
  sides: [...ends(4.4, MACHINE.blade.half), ...ends(TAIL, MACHINE.tiller.half).map(([a, b, r]) => [...swung(swing, a, b), r] as const)],
});
const BODY = bodyOf(0);
/** Un flap déplié, du côté `k` : le petit rond qui dit s'il touche quelque chose. */
const flapOf = (k: number, swing: number): Body => ({ round: 0, rounds: [], brush: 0, sides: [[...swung(swing, TAIL, k * (MACHINE.tiller.half + 0.35)), 0.35]] });
/**
 * Le bout de la lame : là où il n'entre pas (au pied d'un canon, contre un mur), la neige peut rester.
 * En mode simple (le second), pas besoin de s'approcher autant.
 */
const TIP: Body[] = [1.6, 3].map((r) => ({ round: 0, rounds: [], brush: 0, sides: [[0, 0, r]] }));
/** Vitesse (m/s) à partir de laquelle la dameuse renverse un canon. */
const KNOCK = 0.5;

type Hold = keyof typeof GROOM_KEYS;

/** Une nuit de damage : tout ce qui a été fait à la neige. */
interface Night {
  key: string;
  w: World;
  pack: SnowPack;
  map: GroomMap;
  piles: Pile[];
  hollows: Hollow[];
  /** Pistes déjà félicitées. */
  told: Set<number>;
}

/** Une bosse en construction : la préforme, puis la bosse qui sort de terre (`t` : 0 à 1). */
interface Build {
  p: Preform;
  mesh: THREE.Group;
  t: number;
  snow?: THREE.Mesh;
  /** Neige apportée (m³). */
  have: number;
}

const num = (v: number, digits = 0) => v.toFixed(digits).replace('.', ',').replace(/^-/, '−');
const signed = (v: number, digits = 0) => (v > 0 ? '+' : '') + num(v, digits);
/** Une hauteur, en cm sous un mètre, en m au-delà. */
const tall = (v: number) => (Math.abs(v) < 0.995 ? `${signed(Math.round(v * 100))} cm` : `${signed(v, 1)} m`);

export class GroomMode {
  active = false;
  s?: Groomer;
  /** Au volant : la barre d'outils, les étiquettes, et les boutons tactiles. */
  readonly root = el('div', { class: 'groom basher', hidden: '' });
  private w?: World;
  private night?: Night;
  private anchors: Anchor[] = [];
  private anchorsFor?: World;
  private model?: GroomerModel;
  private mesh?: PackMesh;
  private pushed?: BladeSnow;
  private tex?: THREE.DataTexture;
  private posts3d?: THREE.InstancedMesh;
  private rope = new Rope();
  /** Les appuis du câble, son tracé vu de dessus, et d'où il partait à l'image d'avant. */
  private bends: Bend[] = [];
  private ropeLine: RopePoint[] = [];
  private ropeWas?: RopePoint;
  private ropeTold = -Infinity;
  /** Les coins des murs, où le câble peut buter. */
  private corners = new RoundIndex([]);
  private cornersFor?: Solids;
  /** Les mâts des portiques des snowparks, repliés la nuit : ils n'arrêtent pas la machine. */
  private gates: [number, number][] = [];
  /** Depuis combien de temps les chenilles patinent (s). */
  private slipped = 0;
  private keys = new Set<string>();
  private held: Partial<Record<Hold, boolean>> = {};
  private wheel = 0;
  /** Le curseur de vitesse ; une touche ou une gâchette passe devant tant qu'on la tient. */
  private throttle = new Throttle();
  /** Mode simple : la lame et la fraise se règlent seules ; `atWork` : on dame, ou l'on roule. */
  private easy = false;
  /** Fraise libre, en mode complet (en mode simple, elle l'est toujours). */
  private loose = false;
  private atWork = true;
  /** Le treuil demandé en roulant : il s'accroche, ou se décroche, dès l'arrêt (temps qui reste, s). */
  private ropeSoon = 0;
  /** Depuis combien de temps un obstacle arrête la machine (s). */
  private stuck = 0;
  private radar = false;
  private glowing = 0;
  private clock = 0;
  private slow = 0;
  private far = [Infinity, Infinity];
  private warned = -10;
  private start?: { x: number; y: number; heading?: number; label: string };

  // Snowpark.
  private tools = false;
  private park?: Park;
  private plan?: Plan;
  /** Le box pris, et là où il était. */
  private taken?: { box: Box; park: Park };
  private ghost?: { m: ParkModule; mesh: THREE.Group; why: string };
  private ghostAge = 1;
  private build?: Build;

  // Caméra : un doigt (ou la souris) la fait tourner autour de la machine.
  /** Part du recul de la caméra laissée libre par les murs des gares (1 : tout). */
  private free = 1;
  private camPos = new THREE.Vector3();
  private camHeading = 0;
  private look = { yaw: 0, lift: 0, held: false, rest: 0 };

  private bar = el('div', { class: 'groom-bar', role: 'toolbar', 'aria-label': 'Outils de la dameuse' });
  private buttons: Record<'work' | 'blade' | 'set' | 'tiller' | 'rope' | 'radar' | 'park', { b: HTMLButtonElement; sub: HTMLElement }>;
  private bladePanel = new BladePanel(
    (key, v) => {
      if (!this.s) return;
      if (key === 'keep') [this.s.keep, this.s.working] = [v, true];
      else this.s.set[key] = v;
    },
    (key, on) => (this.held[key] = on),
    () => this.straighten(),
    () => this.toggleFlaps(),
    () => this.toggleFree(),
  );
  private gauge = el('i');
  private hint = el('div', { class: 'groom-hint', hidden: '' });
  private panel = el('div', { class: 'groom-panel', hidden: '' });
  private panelKey = '';
  private legend = el('div', { class: 'groom-legend', hidden: '' });
  private ahead = el('b', {}, '');
  private left = el('span', { class: 'groom-left' }, '');
  private labels = new Labels();
  readonly pads = el('div', { class: 'game-pads groom-pads' });
  /** Ce qui est damé, sur le petit plan. */
  private mapLayer?: HTMLCanvasElement;

  constructor(private host: GroomHost) {
    const tool = (act: ActId, glyph: IconName, label: string, run: () => void) => {
      const sub = el('small', {}, '');
      const b = el('button', { type: 'button', class: 'groom-tool', 'data-tip': label }, icon(glyph, 22), el('span', {}, label), sub, keyCap(act)) as HTMLButtonElement;
      b.addEventListener('click', () => {
        // Le bouton ne garde pas le clavier : Espace doit rester la lame.
        b.blur();
        run();
      });
      this.bar.append(b);
      return { b, sub };
    };
    this.buttons = {
      work: tool('blade', 'tractor', 'Damer', () => this.toggleBlade()),
      blade: tool('blade', 'shovel', 'Lame', () => this.toggleBlade()),
      set: tool('set', 'sliders', 'Réglages', () => this.toggleSet()),
      tiller: tool('tiller', 'fan', 'Fraise', () => this.toggleTiller()),
      rope: tool('rope', 'cable', 'Treuil', () => this.toggleRope()),
      radar: tool('radar', 'radar', 'Radar', () => this.toggleRadar()),
      park: tool('park', 'hammer', 'Snowpark', () => this.toggleTools()),
    };
    this.buttons.blade.b.append(el('i', { class: 'groom-load' }, this.gauge));
    this.buttons.work.b.hidden = true;
    this.legend.append(...legendOf(), el('p', {}, el('span', {}, 'Devant la lame '), this.ahead), el('p', {}, this.left));
    this.buildPads();
    this.root.append(this.labels.root, this.legend, this.hint, el('div', { class: 'groom-low' }, this.panel, this.bladePanel.root, this.bar), this.pads, this.throttle.root);
  }

  /** Mode simple, ou complet. On peut en changer en pleine nuit : la neige ne bouge pas. */
  get simple(): boolean {
    return this.easy;
  }
  set simple(on: boolean) {
    if (on === this.easy) return;
    this.easy = on;
    this.root.classList.toggle('easy', on);
    const { work, blade, set, tiller, rope, park } = this.buttons;
    work.b.hidden = !on;
    for (const t of [blade, set, tiller, park]) t.b.hidden = on;
    rope.b.hidden = false;
    this.bladePanel.open = false;
    this.bladePanel.root.hidden = on;
    if (on && this.tools) this.toggleTools();
    this.atWork = true;
    const s = this.s;
    if (!s || on) return;
    Object.assign(s, { easy: false, set: straight(), keep: BLADE.usual, working: false, free: this.loose });
  }

  /** Fraise libre : elle pivote et suit la machine ; sinon, elle reste dans l'axe. */
  get freeTiller(): boolean {
    return this.loose;
  }
  set freeTiller(on: boolean) {
    this.loose = on;
    if (this.s && !this.easy) this.s.free = on;
  }

  // ---------- Début et fin ----------

  /** L'éclairage de la machine : rien le jour ; la nuit, plus ou moins de projecteurs selon l'appareil. */
  private beams: [0 | Beams, boolean] = [0, false];
  light(beams: 0 | Beams, shadows: boolean): void {
    this.beams = [beams, shadows];
    this.model?.lights.set(beams, shadows);
  }

  /** Le domaine vient d'être (re)préparé : la nuit en cours continue si les pistes n'ont pas changé. */
  setWorld(w: World): void {
    this.w = w;
    this.ground = this.groundFor(w);
    this.gates = w.parks.flatMap(gatePosts);
    this.anchorsFor = undefined;
    this.dropGhost();
    this.taken = undefined;
    this.plan = undefined;
    this.park = undefined;
    if (this.night && (this.night.w !== w || this.night.key !== nightKey(w))) this.forget();
    this.clearView();
    if (!this.active) return;
    if (!this.night) this.newNight();
    this.makeView();
    if (this.s) this.place(this.s.x, this.s.y, this.s.heading);
  }

  private forget(): void {
    this.night = undefined;
    this.build = undefined;
  }

  /** Tout ce que le mode a mis dans la scène. */
  private clearView(): void {
    this.pushed?.dispose();
    this.pushed = undefined;
    this.mesh?.dispose();
    this.mesh = undefined;
    this.tex?.dispose();
    this.tex = undefined;
    if (this.posts3d) {
      this.posts3d.removeFromParent();
      this.posts3d.geometry.dispose();
      (this.posts3d.material as THREE.Material).dispose();
      this.posts3d = undefined;
    }
    if (this.build) disposeAll(this.build.mesh);
    this.mapLayer = undefined;
  }

  private newNight(): void {
    const w = this.w!;
    const piles = pilesOf(w);
    this.night = { key: nightKey(w), w, pack: new SnowPack(), map: new GroomMap(w), piles, hollows: hollowsOf(w, piles), told: new Set() };
  }

  /** La neige à travailler, sa carte et les ancrages, dans la scène. */
  private makeView(): void {
    const [w, n] = [this.w!, this.night!];
    const { host } = this;
    if (this.anchorsFor !== w) {
      this.anchors = anchorsOf(w);
      this.anchorsFor = w;
    }
    if (!this.model) {
      this.model = new GroomerModel();
      this.model.lights.set(...this.beams);
      reflect(this.model.root, host.env());
    }
    this.tex = workTexture(n.map);
    host.work.workMap.value = this.tex;
    const reach = host.touch() || host.step() > 1 ? 130 : 190;
    const snow = host.layer();
    this.mesh = new PackMesh(n.pack, n.piles, w, snow, (x, y) => meshHeight(w, x, y, host.step()), reach);
    this.pushed = new BladeSnow(w, snow, (x, y) => this.ground.height(x, y));
    host.work.reach.value = reach - 5;
    this.posts3d = anchorPosts(this.anchors, (x, y) => meshHeight(w, x, y, host.step()));
    this.far = [Infinity, Infinity];
    this.mapLayer = document.createElement('canvas');
    this.mapLayer.width = w.cols;
    this.mapLayer.height = w.rows;
    const ctx = this.mapLayer.getContext('2d');
    if (ctx) {
      ctx.fillStyle = DONE;
      for (let r = 0; r < w.rows; r++) for (let c = 0; c < w.cols; c++) if (n.map.data[(r * 2 * n.map.cols + c * 2) * 2]) ctx.fillRect(c, r, 1, 1);
    }
    if (this.build) this.build.mesh = this.shapeOf(this.build.p.module);
    this.show(this.active);
  }

  private show(on: boolean): void {
    const { scene, work } = this.host;
    for (const o of [this.model?.root, this.mesh?.group, this.pushed?.mesh, this.posts3d, this.rope.mesh, this.build?.mesh]) if (o) on ? scene.add(o) : scene.remove(o);
    if (this.ghost) on ? scene.add(this.ghost.mesh) : scene.remove(this.ghost.mesh);
    work.work.value = on ? 1 : 0;
    if (!on) work.radar.value = this.glowing = 0;
  }

  /** Au volant, là-haut. */
  enter(at: { x: number; y: number; heading?: number; label: string }): void {
    if (!this.w) return;
    this.start = at;
    if (!this.active) {
      this.active = true;
      // Le nivoculteur a bougé ses canons, ou produit de la neige : c'est une nouvelle nuit de damage.
      if (this.night && this.night.key !== nightKey(this.w)) {
        this.clearView();
        this.forget();
      }
      if (!this.night) this.newNight();
      if (!this.mesh) this.makeView();
      else this.show(true);
    }
    this.root.hidden = false;
    const [x, y, heading] = this.freeSpot(at);
    this.place(x, y, heading);
    this.s!.rope = undefined;
  }

  leave(): void {
    if (!this.active) return;
    this.putBack();
    this.choose(undefined);
    this.active = false;
    this.root.hidden = true;
    this.keys.clear();
    this.held = {};
    this.show(false);
  }

  /** Repart du point de départ. */
  restart(): void {
    if (this.start) this.enter(this.start);
  }

  /** Une nouvelle nuit : les canons ont soufflé, les skieurs ont creusé. */
  freshNight(): void {
    if (this.build) this.host.scene.remove(this.build.mesh);
    this.forget();
    if (!this.active) return;
    this.clearView();
    this.newNight();
    this.makeView();
    this.restart();
  }

  private place(x: number, y: number, heading: number): void {
    const had = this.s;
    this.layAround(x, y);
    this.s = Object.assign(startGroomer(x, y, heading, this.ground), had && { keep: had.keep, tiller: had.tiller, flaps: had.flaps, set: had.set, now: had.now }, { free: this.easy || this.loose });
    this.throttle.set(0);
    this.ropeSoon = this.stuck = 0;
    this.camHeading = heading;
    this.look = { yaw: 0, lift: 0, held: false, rest: 0 };
    this.model?.update(this.s, 0);
    this.mesh?.sync(x, y, 999);
    this.placeCamera(true, 0);
  }

  /** Une place où poser la machine, près d'un point : à plat, loin des obstacles et des tas. */
  private freeSpot(at: { x: number; y: number; heading?: number }): [number, number, number] {
    const w = this.w!;
    const fall = (x: number, y: number) => Math.atan2(heightAt(w, x - 8, y) - heightAt(w, x + 8, y), heightAt(w, x, y - 8) - heightAt(w, x, y + 8));
    let best: [number, number, number] | undefined;
    let least = Infinity;
    for (let r = 0; r <= 60; r += 4)
      for (let k = 0; k < Math.max(1, Math.round(r * 1.2)); k++) {
        const a = (k / Math.max(1, Math.round(r * 1.2))) * 2 * Math.PI;
        const [x, y] = [at.x + Math.sin(a) * r, at.y + Math.cos(a) * r];
        const i = cellIndex(w, x, y);
        if (i < 0 || w.surf[i] === FOREST) continue;
        const heading = at.heading ?? fall(x, y);
        const steep = Math.hypot(heightAt(w, x + 8, y) - heightAt(w, x - 8, y), heightAt(w, x, y + 8) - heightAt(w, x, y - 8)) / 16 / w.relief;
        const pile = this.night!.piles.some((p) => Math.hypot(p.x - x, p.y - y) < p.long + 6);
        const cost = r + Math.max(0, steep - 0.2) * 200 + (w.surf[i] === PISTE ? 0 : 25) + (pile ? 30 : 0);
        if (cost >= least || this.touching({ x, y, heading }, 0.8)) continue;
        // De la place devant : on ne part pas le nez contre la gare.
        const ahead = [5, 10, 15, 20, 25].findIndex((d) => this.touching({ x: x + Math.sin(heading) * d, y: y + Math.cos(heading) * d, heading }, 0.4));
        const all = cost + (ahead < 0 ? 0 : (5 - ahead) * 6);
        if (all < least) [best, least] = [[x, y, heading], all];
      }
    return best ?? [at.x, at.y, at.heading ?? fall(at.x, at.y)];
  }

  // ---------- Le sol et les obstacles ----------

  /** Tout ce qui porte la machine : le relief dessiné, les bosses, et la neige à travailler. */
  private ground!: GroomGround;
  private groundFor(w: World): GroomGround {
    const m = w.cell * 4;
    return {
      height: (x, y) => this.host.parks().over(x, y, meshHeight(w, x, y, this.host.step()), -Infinity) + (this.night?.pack.depth(x, y) ?? 0),
      snow: (x, y) => this.night?.pack.depth(x, y) ?? 0,
      surface: (x, y) => {
        const i = cellIndex(w, x, y);
        const s = i < 0 ? 0 : w.surf[i];
        return s === PISTE ? 'piste' : s === FOREST ? 'forest' : 'snow';
      },
      inside: (x, y) => x > w.west + m && x < w.west + w.cols * w.cell - m && y < w.north - m && y > w.north - w.rows * w.cell + m,
      relief: w.relief,
    };
  }

  /** Ce que la machine touche ici : de combien la repousser, et quoi (les box des snowparks en plus). */
  private touching(s: { x: number; y: number; heading: number; swing?: number }, room = 0): Push | undefined {
    const w = this.w!;
    return touching(w, this.host, s.swing ? bodyOf(s.swing) : BODY, s, room, (x, y) => this.gates.some(([a, b]) => a === x && b === y), (x, y, R, push) => {
      for (const p of w.parks)
        for (const m of p.modules) {
          if (m.type !== 'box' || Math.hypot(m.x - x, m.y - y) > 22) continue;
          const [u, v] = local(m, x, y);
          const [cu, cv] = [Math.max(m.ramp, Math.min(m.ramp + m.len, u)), Math.max(-m.half, Math.min(m.half, v))];
          const d = Math.hypot(u - cu, v - cv);
          if (d >= R) continue;
          const [ex, ey] = placed(m, cu + ((u - cu) / (d || 1)) * R, cv + ((d ? v - cv : 1) / (d || 1)) * R);
          push(ex - x, ey - y, 'box');
        }
    });
  }

  /** Un obstacle arrête la machine, ou la fait glisser le long. */
  private bump(s: Groomer): void {
    // Un flap qui touche un pylône ou un mur se replie tout seul.
    if (s.flaps && s.tiller) for (const i of [0, 1] as const) s.pinched[i] = !!touching(this.w!, this.host, flapOf(i ? 1 : -1, s.swing), s, s.pinched[i] ? 0.25 : 0);
    const t = this.touching(s);
    if (!t) return;
    const l = Math.hypot(t.dx, t.dy) || 1;
    const k = Math.min(l, 0.5) / l;
    s.x += t.dx * k;
    s.y += t.dy * k;
    const into = -(Math.sin(s.heading) * t.dx + Math.cos(s.heading) * t.dy) / l;
    if (into * s.speed <= 0) return;
    const hit = Math.abs(s.speed) * Math.abs(into);
    const gun = t.gun === undefined ? undefined : this.w!.cannons[t.gun];
    if (gun && hit > KNOCK && gun.down === undefined) {
      // Il tombe du côté opposé à la machine.
      this.host.knock(t.gun!, Math.atan2(-t.dx, -t.dy));
      this.warned = this.clock;
      this.host.toast(`Canon ${gun.num !== undefined ? `n° ${gun.num} ` : ''}renversé, et cassé ! Au nivoculteur de le relever.`);
    }
    s.speed *= 1 - Math.min(1, Math.abs(into) * 1.2);
    s.blocked = true;
    if (hit > 0.7) this.warn(BUMPS[t.what] ?? 'Obstacle !');
  }

  /** Un message, sans le répéter à chaque instant. */
  private warn(msg: string): void {
    if (this.clock - this.warned < 5) return;
    this.warned = this.clock;
    this.host.toast(msg);
  }

  /** Pose pour de vrai les tas et les creux proches. */
  private layAround(x: number, y: number): void {
    const n = this.night!;
    for (const p of n.piles) if (!p.laid && Math.hypot(p.x - x, p.y - y) < LAY) layPile(n.pack, p);
    for (const h of n.hollows) if (!h.laid && Math.hypot(h.x - x, h.y - y) < LAY) layHollow(n.pack, n.map, h);
  }

  // ---------- Les commandes ----------

  /** Une touche du clavier ; renvoie `true` si elle sert à la dameuse. */
  key(e: Press, down: boolean): boolean {
    // Majuscule tenue, les flèches poussent le curseur de vitesse.
    const way = e.shiftKey && down ? (GROOM_KEYS.go.includes(e.code) ? 1 : GROOM_KEYS.back.includes(e.code) ? -1 : 0) : 0;
    if (way) {
      this.keys.delete(e.code);
      this.throttle.nudge(way);
      return true;
    }
    const known = Object.values(GROOM_KEYS).some((k) => k.includes(e.code));
    // L'écran montre les touches dont on se sert : le pavé, ou les autres.
    const raw = e.raw ?? e.code;
    if (raw.startsWith('Numpad')) this.bladePanel.keypad = true;
    else if (HAND.has(e.code) && !/^(Mouse|Wheel|Page)/.test(raw)) this.bladePanel.keypad = false;
    if (known) {
      if (down && this.easy && !DRIVING.has(e.code)) this.itself();
      else if (down) this.keys.add(e.code);
      else this.keys.delete(e.code);
      return true;
    }
    if (!down) return e.code === 'Space';
    const does = {
      blade: () => this.toggleBlade(),
      straight: () => this.straighten(),
      flaps: () => this.toggleFlaps(),
      free: () => this.toggleFree(),
      set: () => this.toggleSet(),
      tiller: () => this.toggleTiller(),
      rope: () => this.toggleRope(),
      radar: () => this.toggleRadar(),
      park: () => this.toggleTools(),
      confirm: () => this.confirm(),
      faster: () => this.throttle.nudge(1),
      slower: () => this.throttle.nudge(-1),
    };
    const digit = /^Digit([1-5])$/.exec(e.code);
    const tap = GROOM_TAPS[e.code];
    if (!digit && !tap) return false;
    if (e.repeat && tap !== 'faster' && tap !== 'slower') return true;
    if (this.easy && (digit || !EASY_TAPS.has(tap!))) this.itself();
    else if (digit) this.panelAct(Number(digit[1]) - 1);
    else does[tap!]();
    return true;
  }

  /** Une commande du mode complet, demandée en mode simple. */
  private itself(): void {
    this.warn('Mode simple : la machine s’occupe de la lame et de la fraise. Pour tout régler vous-même : menu pause, Conduite, Complet.');
  }

  release(): void {
    this.keys.clear();
    this.held = {};
  }

  /** Un cran de molette règle la hauteur de la lame (1 : vers le bas). Renvoie `true` s'il a servi. */
  turnWheel(way: number): boolean {
    if (this.easy) return false;
    this.wheel = Math.max(-0.4, Math.min(0.4, this.wheel - way * 0.12));
    return true;
  }

  drag(dx: number, dy: number): void {
    this.look.held = true;
    this.look.yaw += dx * 0.007;
    this.look.lift = Math.max(-0.35, Math.min(1, this.look.lift + dy * 0.004));
  }

  drop(): void {
    this.look.held = false;
    this.look.rest = 0;
  }

  private on(k: Hold): boolean {
    return !!this.held[k] || GROOM_KEYS[k].some((c) => this.keys.has(c));
  }

  private padWas: Record<number, boolean> = {};
  private input(dt: number): Drive {
    const one = (a: Hold, b: Hold) => (this.on(a) ? 1 : 0) - (this.on(b) ? 1 : 0);
    const out: Drive = { go: one('go', 'back'), turn: one('right', 'left'), lift: one('up', 'down'), angle: one('angleRight', 'angleLeft'), bite: one('bite', 'glide'), earLeft: one('leftShut', 'leftOpen'), earRight: one('rightShut', 'rightOpen') };
    if (this.wheel) {
      // Un cran de molette : la lame bouge pendant un court instant.
      out.lift ||= Math.sign(this.wheel);
      this.wheel -= Math.sign(this.wheel) * Math.min(Math.abs(this.wheel), dt);
    }
    const g = [...(navigator.getGamepads?.() ?? [])].find((x) => x?.connected);
    if (g) {
      const v = (i: number) => g.buttons[i]?.value ?? 0;
      const x = g.axes[0] ?? 0;
      if (Math.abs(x) > 0.15) out.turn = x;
      if (v(7) > 0.05 || v(6) > 0.05) out.go = v(7) - v(6);
      if (v(12) || v(13)) out.lift = v(12) ? 1 : -1;
      if (v(14) || v(15)) out.angle = v(15) ? 1 : -1;
      const once: [number, () => void][] = [
        [0, () => (this.plan || this.taken ? this.confirm() : this.toggleBlade())],
        [2, () => this.toggleTiller()],
        [3, () => this.toggleRope()],
        [4, () => this.toggleRadar()],
        [5, () => this.toggleTools()],
        [10, () => this.flipEars()],
        [11, () => this.nextBite()],
      ];
      for (const [i, run] of once) {
        const p = v(i) > 0.5;
        if (p && !this.padWas[i]) this.easy && ![0, 3, 4].includes(i) ? this.itself() : run();
        this.padWas[i] = p;
      }
      // Le stick droit fait le tour de la machine.
      const [lx, ly] = [g.axes[2] ?? 0, g.axes[3] ?? 0];
      if (Math.hypot(lx, ly) > 0.2) this.drag(lx * dt * 320, ly * dt * 260);
      else if (this.look.held && !this.pointer) this.drop();
    }
    if (this.easy) Object.assign(out, { lift: 0, angle: 0, bite: 0, earLeft: 0, earRight: 0 });
    // Le curseur tient la vitesse ; freiner (ou repartir dans l'autre sens) le ramène à l'arrêt.
    const { kmh } = this.throttle;
    if (out.go * kmh < 0) this.throttle.set(0);
    else if (!out.go && kmh) out.speed = kmh / 3.6;
    return out;
  }
  /** Un doigt ou la souris tient la vue. */
  pointer = false;
  /** Le sens demandé au dernier instant (positif : en avant). */
  private want = 0;

  private toggleBlade(): void {
    if (this.easy) {
      this.atWork = !this.atWork;
      this.host.toast(this.atWork ? 'Au travail : lame et fraise baissées.' : 'Lame et fraise relevées : on roule sans toucher la neige.');
    } else if (this.s) this.s.working = !this.s.working;
  }

  /** La lame droite, sans gavage, ses oreilles à peine refermées. */
  private straighten(): void {
    if (this.s) this.s.set = straight();
  }

  /** Le panneau de réglage de la lame ; celui du snowpark lui laisse la place. */
  private toggleSet(): void {
    if (!this.bladePanel.open && this.tools) this.toggleTools();
    this.bladePanel.open = !this.bladePanel.open;
  }

  /** À la manette, d'un appui : oreilles fermées ou ouvertes ; gavage neutre, devant, derrière. */
  private flipEars(): void {
    const b = this.s?.set;
    if (!b) return;
    b.left = b.right = (b.left + b.right) / 2 > EAR ? 0 : 1;
    this.host.toast(b.left ? 'Oreilles fermées : la lame garde sa neige.' : 'Oreilles ouvertes : la lame est plus large.');
  }

  private nextBite(): void {
    const b = this.s?.set;
    if (!b) return;
    b.bite = Math.abs(b.bite) < 0.5 ? 1 : b.bite > 0 ? -1 : 0;
    this.host.toast(b.bite ? (b.bite > 0 ? 'Gavage devant : la lame mord.' : 'Gavage derrière : la lame glisse sur la neige.') : 'Gavage neutre.');
  }

  private toggleTiller(): void {
    if (!this.s) return;
    this.s.tiller = !this.s.tiller;
  }

  /** Les flaps : deux volets qui prolongent la fraise et effacent le cordon qu'elle laisse. */
  private toggleFlaps(): void {
    const s = this.s;
    if (!s) return;
    s.flaps = !s.flaps;
    this.host.toast(s.flaps ? (s.tiller ? 'Flaps sortis : le passage de fraise est plus large, sans cordon.' : 'Flaps prêts : ils sortiront avec la fraise.') : 'Flaps repliés.');
  }

  /** Fraise libre (elle suit la machine) ou fixe (dans l'axe). */
  private toggleFree(): void {
    this.freeTiller = !this.loose;
    this.host.keepTiller(this.loose);
    this.host.toast(this.loose ? 'Fraise libre : elle pivote et suit la machine dans les virages.' : 'Fraise fixe : elle reste dans l’axe de la machine.');
  }

  toggleRadar(): void {
    this.radar = !this.radar;
    this.far = [Infinity, Infinity];
  }

  private toggleRope(): void {
    const s = this.s;
    if (!s) return;
    const at = s.rope ? undefined : nearestAnchor(this.anchors, s.x, s.y);
    // En roulant au curseur : la machine s'arrête d'abord.
    if (Math.abs(s.speed) > 1 && this.throttle.kmh && (s.rope || (at && at.d <= MACHINE.rope.reach))) {
      this.throttle.set(0);
      this.ropeSoon = 4;
      return;
    }
    this.ropeSoon = 0;
    if (s.rope) {
      if (Math.abs(s.speed) > 1) return this.host.toast('Arrêtez la machine pour décrocher le treuil.');
      if (!holds(s, this.ground)) return this.host.toast('Trop raide pour décrocher ici : la machine partirait. Remontez là où la pente se calme.');
      s.rope = undefined;
      this.host.toast('Treuil décroché.');
      return;
    }
    const near = nearestAnchor(this.anchors, s.x, s.y);
    if (!near || near.d > MACHINE.rope.reach) return this.host.toast(near && near.d < 1500 ? `L’ancrage le plus proche est à ${Math.round(near.d)} m : approchez-vous à moins de ${MACHINE.rope.reach} m.` : 'Pas d’ancrage par ici.');
    if (!hook(s, near.a)) return this.host.toast('Arrêtez la machine pour accrocher le treuil.');
    this.host.toast(`Treuil accroché${near.a.num ? ` : ${anchorName(near.a).toLowerCase()}` : ''}${near.a.name ? ` (${near.a.name})` : ''}, ${MACHINE.rope.length} m de câble.`);
  }

  private buildPads(): void {
    const pad = (key: Hold, label: string, glyph: IconName, cls: string) => {
      const b = el('button', { type: 'button', class: `game-pad ${cls}`, 'aria-label': label }, icon(glyph, cls === 'lift' ? 24 : 30), el('span', {}, label));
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
      el('div', { class: 'game-pad-mid' }, pad('up', 'Lame +', 'chevron-up', 'lift'), pad('down', 'Lame −', 'chevron-down', 'lift')),
    );
  }

  // ---------- Le snowpark ----------

  private toggleTools(): void {
    if (this.tools) {
      this.putBack();
      this.choose(undefined);
      this.tools = false;
      return;
    }
    if (!this.park) return this.host.toast('Les outils du snowpark s’activent dans la zone d’un snowpark (en orange sur le petit plan).');
    this.tools = true;
    this.bladePanel.open = false;
  }

  /** Ce que le panneau propose en ce moment ; les touches 1 à 5 suivent le même ordre. */
  private acts(): { label: string; glyph: IconName; run(): void; off?: string; primary?: boolean }[] {
    const s = this.s!;
    const park = this.park;
    if (!park) return [];
    if (this.plan || this.taken) {
      const ok = !!this.ghost && !this.ghost.why;
      return [
        { label: this.taken ? 'Poser le box ici' : 'Poser la préforme ici', glyph: 'check', run: () => this.settleGhost(), off: ok ? undefined : this.ghost?.why || '…', primary: true },
        { label: 'Annuler', glyph: 'x', run: () => (this.putBack(), this.choose(undefined)) },
      ];
    }
    const [bx, by] = spot(s, MACHINE.blade.at);
    const kick = nearestModule(park, bx, by, 'kick', 7);
    const box = nearestModule(park, bx, by, 'box', 7);
    // Sur un téléphone, le panneau tient sur une ligne.
    const short = this.root.clientWidth < 480;
    const out: ReturnType<GroomMode['acts']> = [
      { label: short ? `Casser${kick ? ` ${kick.size}` : ''}` : kick ? `Casser la bosse ${kick.size}` : 'Casser une bosse', glyph: 'hammer', run: () => this.smash(), off: kick ? undefined : 'approchez la lame d’une bosse' },
    ];
    if (this.build) out.push({ label: 'Enlever la préforme', glyph: 'trash', run: () => this.dropBuild(), off: this.build.t > 0 ? 'la bosse se forme' : undefined });
    else for (const size of ['S', 'M', 'L'] as const) out.push({ label: `Bosse ${size}`, glyph: 'plus', run: () => this.choose({ type: 'kick', size }) });
    out.push({ label: short ? 'Prendre' : 'Prendre le box', glyph: 'package', run: () => this.pick(), off: box ? undefined : 'approchez la lame d’un box' });
    return out;
  }

  private panelAct(i: number): void {
    if (!this.tools) return;
    const a = this.acts()[i];
    if (!a) return;
    if (a.off) this.host.toast(a.off.charAt(0).toUpperCase() + a.off.slice(1) + '.');
    else a.run();
  }

  private confirm(): void {
    if (this.plan || this.taken) this.panelAct(0);
  }

  /** Une bosse redevient de la neige à pousser. */
  private smash(): void {
    const [s, park] = [this.s!, this.park!];
    const k = nearestModule(park, ...spot(s, MACHINE.blade.at), 'kick', 7);
    if (!k) return;
    setModules(park, park.modules.filter((m) => m !== k));
    const v = this.night!.pack.crumble(k);
    this.host.parksChanged(true);
    for (let i = 0; i < 9; i++) {
      const [x, y] = placed(k, (i / 8) * (k.ramp + k.table), (Math.random() - 0.5) * k.half * 2);
      this.host.spray.emit(10, x, y, this.ground.height(x, y), 0, 0, 1.6);
    }
    this.host.toast(`Bosse ${k.size} cassée : ${num(v)} m³ de neige à étaler ou à réutiliser.`);
  }

  private choose(plan: Plan | undefined): void {
    this.plan = plan;
    this.dropGhost();
    this.ghostAge = 1;
  }

  private pick(): void {
    const [s, park] = [this.s!, this.park!];
    const b = nearestModule(park, ...spot(s, MACHINE.blade.at), 'box', 7);
    if (!b) return;
    this.taken = { box: b, park };
    setModules(park, park.modules.filter((m) => m !== b));
    this.choose({ type: 'box', style: b.style ?? 0 });
    this.host.parksChanged(false);
    this.host.toast('Box pris. Conduisez-le à sa nouvelle place, puis posez-le.');
  }

  /** Le box pris retourne à sa place. */
  private putBack(): void {
    if (!this.taken) return;
    setModules(this.taken.park, [...this.taken.park.modules, this.taken.box]);
    this.taken = undefined;
    this.host.parksChanged(false);
  }

  /** Pose ce qu'on tient : un box tout de suite, une bosse sous forme de préforme à remplir. */
  private settleGhost(): void {
    const [g, park] = [this.ghost, this.park];
    if (!g || g.why || !park) return;
    const m = g.m;
    this.taken = undefined;
    this.choose(undefined);
    if (m.type === 'box') {
      setModules(park, [...park.modules, m]);
      this.host.parksChanged(true);
      this.host.toast('Box posé.');
      return;
    }
    const p = preform(park, m);
    this.build = { p, mesh: this.shapeOf(m), t: 0, have: 0 };
    this.host.scene.add(this.build.mesh);
    this.host.toast(`Préforme ${m.size} posée : poussez-y ${p.need} m³ de neige, puis reculez. La bosse se formera seule.`);
  }

  private dropBuild(): void {
    if (!this.build) return;
    this.host.scene.remove(this.build.mesh);
    disposeAll(this.build.mesh);
    this.build = undefined;
  }

  private dropGhost(): void {
    if (!this.ghost) return;
    this.host.scene.remove(this.ghost.mesh);
    disposeAll(this.ghost.mesh);
    this.ghost = undefined;
  }

  /** La forme d'un module en transparence, posée sur la neige. */
  private shapeOf(m: ParkModule, color = '#2a8cff'): THREE.Group {
    const ground = (x: number, y: number) => meshHeight(this.w!, x, y, this.host.step());
    const g = new THREE.Group();
    const shape = snowShape(m, ground);
    const skin = (o: THREE.MeshBasicMaterialParameters) => new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, ...o });
    g.add(new THREE.Mesh(shape, skin({ opacity: 0.26 })), new THREE.Mesh(shape, skin({ opacity: 0.2, wireframe: true })));
    if (m.type === 'box') {
      const c = new THREE.Mesh(new THREE.BoxGeometry(m.half * 2, m.height + m.arch, m.len), skin({ opacity: 0.55 }));
      const [x, y] = placed(m, m.ramp + m.len / 2, 0);
      c.position.set(x, (m.z0 + m.z1) / 2 - m.height / 2 + m.arch / 2, -y);
      c.rotation.order = 'YXZ';
      c.rotation.set(Math.atan2(m.z1 - m.z0, m.len), -m.dir, 0);
      g.add(c);
    }
    g.renderOrder = 3;
    return g;
  }

  private updatePark(dt: number): void {
    const [s, w, n] = [this.s!, this.w!, this.night!];
    const [bx, by] = spot(s, MACHINE.blade.at);
    const park = zoneAt(w, s.x, s.y) ?? zoneAt(w, bx, by);
    if (park !== this.park) {
      if (!park && this.tools && !this.taken) {
        this.choose(undefined);
        this.tools = false;
      }
      this.park = park;
    }
    // Ce qu'on tient suit la lame.
    this.ghostAge += dt;
    if ((this.plan || this.taken) && park) {
      if (this.ghostAge > 0.09 && (!this.ghost || Math.abs(s.speed) + Math.abs(s.spin) > 0.01)) {
        this.ghostAge = 0;
        const base = (x: number, y: number) => heightAt(w, x, y);
        const m = inFront(this.plan!, s, park, base);
        const why = whyNot(w, park, m, this.build ? [...park.modules, this.build.p.module] : park.modules);
        this.dropGhost();
        this.ghost = { m, why, mesh: this.shapeOf(m, why ? '#e53935' : '#1fae5a') };
        this.host.scene.add(this.ghost.mesh);
      }
    } else if (this.ghost) this.dropGhost();

    const b = this.build;
    if (!b) return;
    const k = b.p.module as Kick;
    if (!b.t) {
      if (b.have >= b.p.need && !onZone(b.p.zone, s)) {
        // Assez de neige, et la place est libre : la bosse se forme toute seule.
        b.t = 1e-3;
        b.snow = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial({ map: snowPaint(k), polygonOffset: true, polygonOffsetFactor: -2 }));
        b.snow.castShadow = b.snow.receiveShadow = true;
        b.mesh.add(b.snow);
        this.host.toast('Il y a assez de neige : la bosse se forme…');
      }
      return;
    }
    const was = b.t;
    b.t = Math.min(1, b.t + dt / 2.6);
    // La neige de la préforme passe peu à peu dans la bosse.
    n.pack.take(b.p.zone, b.p.need * (b.t - was));
    b.snow!.geometry.dispose();
    b.snow!.geometry = snowShape(k, (x, y) => meshHeight(w, x, y, this.host.step()), b.t * b.t * (3 - 2 * b.t));
    if (Math.random() < 0.6) {
      const [x, y] = placed(k, Math.random() * (k.ramp + k.table), (Math.random() - 0.5) * 2 * k.half);
      this.host.spray.emit(5, x, y, this.ground.height(x, y) + moduleSnow(k, ...local(k, x, y)) * b.t, 0, 0, 0.8);
    }
    if (b.t < 1) return;
    const home = w.parks.find((p) => p.name === b.p.park);
    // Ce qui reste en trop dans la préforme est lissé avec la bosse.
    n.pack.take(b.p.zone, Infinity);
    this.dropBuild();
    if (!home) return;
    setModules(home, [...home.modules, k]);
    this.host.parksChanged(true);
    this.host.toast(`Bosse ${k.size} terminée ! Elle est aussi là en mode ski.`, true);
  }

  // ---------- À chaque image ----------

  update(dt: number, paused: boolean): void {
    const [s, w, n] = [this.s, this.w, this.night];
    if (!s || !w || !n || !this.model || !this.mesh) return;
    if (!paused) {
      this.clock += dt;
      const load = s.load;
      if (this.easy) assist(s, this.atWork);
      const inp = this.input(dt);
      this.want = inp.speed ?? inp.go;
      drive(s, inp, dt, this.ground);
      this.bump(s);
      // Arrêtée par un obstacle, elle ne pousse pas dessus sans fin.
      this.stuck = s.blocked && this.throttle.kmh ? this.stuck + dt : 0;
      if (this.stuck > 0.5) this.throttle.set(0);
      if (this.ropeSoon > 0 && (this.ropeSoon -= dt) > 0 && Math.abs(s.speed) < 0.9) this.toggleRope();
      const done = work(s, n.pack, n.map);
      this.powder(s, done, load, dt);
      this.slipped = s.slipping && Math.abs(s.speed) < 1.5 ? this.slipped + dt : 0;
      if (this.slipped > 0.8 && !s.rope) {
        const near = nearestAnchor(this.anchors, s.x, s.y);
        if (s.load > 6 && Math.hypot(s.slope, s.tilt) < 0.4) this.warn('Ça patine : la lame est trop chargée pour monter. Relevez-la un peu, ou poussez vers le bas.');
        else this.warn(`Ça patine : trop raide pour les chenilles seules.${near && near.d < 400 ? ` Ancrage du treuil à ${Math.round(near.d)} m (le poteau orange).` : ' Il faut le treuil.'}`);
      }
      this.updatePark(dt);
      this.slow += dt;
      if (this.slow > 0.3) {
        this.slow = 0;
        this.check(s, n);
      }
    }
    this.model.update(s, paused ? 0 : dt);
    this.pushed!.update(s);
    this.layerUpdate(s, n, dt);
    if (!paused) this.placeCamera(false, dt);
    this.updateRope(s, paused);
    this.drawHud(s, n);
    this.drawLabels(s, n, paused);
  }

  /** Le dessin de la neige travaillée, sa carte et le radar. */
  private layerUpdate(s: Groomer, n: Night, dt: number): void {
    const { camera, work: u } = this.host;
    this.mesh!.sync(camera.position.x, -camera.position.z);
    if (n.map.dirty.size && this.mapLayer) {
      const ctx = this.mapLayer.getContext('2d');
      if (ctx) {
        ctx.fillStyle = DONE;
        for (const [row, [a, b]] of n.map.dirty)
          for (let c = a >> 1; c <= b >> 1; c++) {
            const at = (r: number, k: number) => n.map.data[(r * n.map.cols + k) * 2];
            const r = row & ~1;
            if (at(r, c * 2) + at(r, c * 2 + 1) + at(r + 1, c * 2) + at(r + 1, c * 2 + 1) > 255) ctx.fillRect(c, row >> 1, 1, 1);
            else ctx.clearRect(c, row >> 1, 1, 1);
          }
      }
    }
    refreshWork(this.tex!, n.map);
    if (Math.hypot(camera.position.x - this.far[0], -camera.position.z - this.far[1]) > 15) {
      this.far = [camera.position.x, -camera.position.z];
      this.mesh!.far(...(this.far as [number, number]), this.radar);
    }
    this.glowing += ((this.radar ? 1 : 0) - this.glowing) * Math.min(1, dt * 6);
    u.radar.value = this.glowing < 0.01 ? 0 : this.glowing;
    u.radarAt.value.set(s.x, -s.y);
    u.sweep.value = (this.clock * 42) % Math.max(60, u.reach.value);
  }

  /** La neige soulevée par la lame, la fraise et les chenilles. */
  private powder(s: Groomer, done: { pushed: number; tilled: number }, before: number, dt: number): void {
    const { spray } = this.host;
    const [sn, c] = [Math.sin(s.heading), Math.cos(s.heading)];
    const at = (a: number, b: number, n: number, back: number, rise: number) => {
      const [x, y] = spot(s, a, b);
      spray.emit(n, x, y, this.ground.height(x, y), sn * back, c * back, rise);
    };
    const v = Math.abs(s.speed);
    if (s.tilling && v > 0.4 && Math.random() < dt * 26) at(-4.4, (Math.random() - 0.5) * 5.2, 1, -s.speed * 0.4, 0.35);
    if (pushing(s) && s.load > 0.4 && v > 0.3 && Math.random() < dt * (10 + s.load * 2)) at(5 + s.load * 0.08, (Math.random() - 0.5) * 4.2, 1, s.speed * 0.8, 0.3);
    if (done.pushed > 0.6 || before - s.load > 1) for (let i = 0; i < 3; i++) at(5.2, (Math.random() - 0.5) * 4.4, 3, s.speed * 0.6, 0.7);
    if (s.slipping && this.want > 0 && Math.random() < dt * 24) at(-2.2, (Math.random() < 0.5 ? -1 : 1) * MACHINE.gauge, 3, -3.5, 0.9);
  }

  /** De temps en temps : tas étalés, creux comblés, pistes finies. */
  private check(s: Groomer, n: Night): void {
    this.layAround(s.x, s.y);
    // Les murs de neige laissés par la lame s'éboulent peu à peu.
    if (Math.abs(s.speed) > 0.1) n.pack.settle({ x: s.x, y: s.y, dir: s.heading, a0: -7, a1: 8, half: 6.5 }, 2, covers(s));
    for (const p of n.piles) {
      if (p.flat || !p.laid || Math.hypot(p.x - s.x, p.y - s.y) > 40) continue;
      const r = n.pack.survey(p.x, p.y, p.wide, (x, y) => !!touching(this.w!, this.host, TIP[this.easy ? 1 : 0], { x, y, heading: 0 }));
      p.left = Math.min(p.volume, r.over);
      // En mode simple, un tas aux deux tiers étalé suffit, même s'il en reste une bosse.
      if (r.high >= flatUnder(s) && !(this.easy && r.over < p.volume * 0.35)) continue;
      p.flat = true;
      const left = n.piles.filter((o) => !o.flat && o.cannon >= 0).length;
      this.host.toast(p.cannon < 0 ? 'Réserve de neige étalée.' : `Tas étalé ! ${left ? `Il en reste ${left}.` : 'C’était le dernier : bravo !'}`);
    }
    for (const h of n.hollows) {
      if (h.filled || !h.laid || Math.hypot(h.x - s.x, h.y - s.y) > 30) continue;
      if (n.pack.survey(h.x, h.y, h.wide).low <= FILLED) continue;
      h.filled = true;
      this.host.toast(`Creux comblé ! Il en reste ${n.hollows.filter((o) => !o.filled).length}.`);
    }
    const i = cellIndex(this.w!, s.x, s.y);
    const id = i >= 0 ? this.w!.piste[i] : 0;
    if (id && !n.told.has(id) && n.map.part(id) > 0.9) {
      n.told.add(id);
      this.host.toast(`Piste ${this.w!.pistes[id - 1].name || ''} damée : prête pour l’ouverture !`, true);
    }
    if (this.build && !this.build.t) this.build.have = n.pack.volumeIn(this.build.p.zone);
    // Ce qu'il y a devant la lame.
    if (this.radar) {
      const f = n.pack.survey(...spot(s, MACHINE.blade.at + 2.6), 2.2);
      this.ahead.textContent = f.high < 0.06 && f.low > -0.06 ? 'plat' : [f.high >= 0.06 ? tall(f.high) : '', f.low <= -0.06 ? tall(f.low) : ''].filter(Boolean).join(' / ');
      this.left.textContent = `Reste ${n.piles.filter((p) => !p.flat && p.cannon >= 0).length} tas et ${n.hollows.filter((h) => !h.filled).length} creux`;
    }
  }

  // ---------- La vue ----------

  /** Le point suivi par les ombres. */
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
    const id = this.host.cameraId();
    // Outils du snowpark ouverts : la vue monte, pour voir la préforme devant la lame.
    const high = this.tools && (id === 'near' || id === 'normal');
    const cam = high ? PARK_CAM : CAMS[id];
    this.model.inside = id === 'head';
    const l = this.look;
    // Quand on repart, la vue revient doucement derrière la machine.
    if (!l.held && (l.yaw || l.lift)) {
      l.rest += dt;
      if (l.rest > 1.5 && Math.abs(s.speed) > 0.4) {
        const k = Math.exp(-dt * 1.6);
        l.yaw = Math.atan2(Math.sin(l.yaw), Math.cos(l.yaw)) * k;
        l.lift *= k;
      }
    }
    const fov = id === 'head' ? 68 : 52;
    if (camera.fov !== fov || camera.view?.enabled) {
      camera.fov = fov;
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
    if (id === 'head') {
      this.model.root.updateMatrixWorld(true);
      this.model.eye(camera.position);
      const to = new THREE.Vector3(Math.sin(l.yaw) * 12, -3.4 + l.lift * 8, -Math.cos(l.yaw) * 12).applyQuaternion(this.model.root.quaternion);
      camera.lookAt(to.add(camera.position));
      this.camPos.copy(camera.position);
      return;
    }
    const turn = Math.atan2(Math.sin(s.heading - this.camHeading), Math.cos(s.heading - this.camHeading));
    this.camHeading += snap ? turn : turn * (1 - Math.exp(-dt * 2.2));
    const h = this.camHeading + l.yaw + (id === 'side' ? -1.25 : 0);
    const tilt = Math.max(0.05, Math.atan2(cam.up, cam.back) + l.lift);
    // Écran en hauteur : on recule, et la machine reste au-dessus des boutons.
    const upright = camera.aspect < 0.8;
    const away = Math.hypot(cam.back, cam.up) * (upright ? 1.3 : 1);
    // En montant ou en descendant, la caméra suit la pente : on voit toujours devant la lame.
    const slope = id === 'side' ? 0 : -Math.sin(s.pitch) * Math.cos(l.yaw) * 0.55;
    const want = new THREE.Vector3(s.x - Math.sin(h) * away * Math.cos(tilt), s.z + 1.2 + away * (Math.sin(tilt) + slope), -(s.y - Math.cos(h) * away * Math.cos(tilt)));
    if (snap) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * (l.held ? 14 : 6)));
    // Jamais sous la neige, ni dans un bâtiment.
    const house = buildingAt(this.w!, this.camPos.x, -this.camPos.z);
    const floor = this.ground.height(this.camPos.x, -this.camPos.z) + (house ? house.height + 3 : 1.3);
    if (this.camPos.y < floor) this.camPos.y = floor;
    // Un mur de gare entre la machine et la caméra : elle passe devant.
    const free = this.host.solids().sight(s.x, s.y, s.z + 2, this.camPos.x, -this.camPos.z, this.camPos.y);
    this.free = snap ? free : this.free + (free - this.free) * (1 - Math.exp(-dt * (free < this.free ? 14 : 3)));
    camera.position.set(s.x, s.z + 2, -s.y).lerp(this.camPos, this.free);
    const f = id === 'side' ? 0.6 : (high ? 8 : 3) * Math.cos(l.yaw);
    camera.lookAt(s.x + Math.sin(this.camHeading) * f, s.z + (id === 'side' ? 1 : 0.1) - (upright ? 3.2 : 0) + Math.sin(s.pitch) * f, -(s.y + Math.cos(this.camHeading) * f));
  }

  /** Le câble suit la machine, contourne ce qu'il rencontre, et se pose sur la neige. */
  private updateRope(s: Groomer, paused: boolean): void {
    const { rope } = s;
    this.rope.mesh.visible = !!rope;
    if (!rope) {
      this.bends = [];
      this.ropeWas = undefined;
      return;
    }
    this.model!.root.updateMatrixWorld(true);
    const t = this.model!.tip(new THREE.Vector3());
    const [from, tip]: RopePoint[] = [[rope.x, rope.y], [t.x, -t.z]];
    if (!paused) {
      const met = leadRope(from, rope.z, this.bends, this.ropeWas ?? tip, tip, t.y, this.ropeWorld());
      this.ropeWas = tip;
      if (met) this.ropeTouches(met);
      const path = ropePath(from, this.bends, tip);
      const [x, y] = path[path.length - 2];
      rope.via = this.bends.length ? { x, y, z: this.ground.height(x, y) + 0.4 } : undefined;
      rope.used = this.bends.length ? pathLength(path.slice(0, -1)) : 0;
      this.ropeLine = path;
    }
    this.rope.draw(hangRope(this.ropeLine, rope.z, t.y, rope.pull, this.ground.height), this.host.camera.position);
  }

  /** Ce qui arrête le câble : canons, pylônes, troncs, et les coins des gares et des bâtiments. */
  private ropeWorld(): RopeWorld {
    const { posts, trunks, solids } = this.host;
    const w = this.w!;
    if (this.cornersFor !== solids()) {
      this.cornersFor = solids();
      const corner = (x: number, y: number, top: number): Round => [x, y, 0.2, top];
      this.corners = new RoundIndex([
        ...w.buildings.flatMap((b) => b.ring.map(([x, y]) => corner(x, y, b.height + 1))),
        ...this.cornersFor.blocks.flatMap((b) => [-1, 1].flatMap((i) => [-1, 1].map((j) => [b.x + b.uy * b.half * i + b.ux * b.deep * j, b.y - b.ux * b.half * i + b.uy * b.deep * j]).map(([x, y]) => corner(x, y, b.top - heightAt(w, x, y))))),
      ]);
    }
    const { corners } = this;
    return {
      *near(ax, ay, bx, by) {
        yield* posts().near(ax, ay, bx, by);
        yield* corners.near(ax, ay, bx, by);
        // Un tronc et ses branches basses.
        for (const [x, y, r] of trunks().near(ax, ay, bx, by)) yield [x, y, r + 0.35, 7];
      },
      height: this.ground.height,
    };
  }

  /** Le câble vient de buter sur quelque chose : on le dit, pas trop souvent. */
  private ropeTouches(o: Round): void {
    if (this.clock - this.ropeTold < 12) return;
    this.ropeTold = this.clock;
    const what = o[4] !== undefined ? 'un canon' : this.host.trunks().hit(o[0], o[1], 0.01) ? 'un arbre' : (o[3] ?? 0) > 3 ? 'un pylône ou un mur' : 'un obstacle';
    this.host.toast(`Le câble appuie contre ${what}. Revenez dans l’axe de l’ancrage pour le libérer.`);
  }

  /** Les étiquettes posées sur la neige : volumes au radar, ancrages, préforme. */
  private drawLabels(s: Groomer, n: Night, paused: boolean): void {
    const list: Label[] = [];
    const add = (x: number, y: number, up: number, cls: string, text: string, small = '', reach = 130) => {
      const d = Math.hypot(x - s.x, y - s.y);
      if (d < reach) list.push({ x, y, z: this.ground.height(x, y) + up, text, small, cls, d });
    };
    if (!paused) {
      if (this.radar) {
        for (const p of n.piles) if (!p.flat) add(p.x, p.y, 0.7, 'over', `${signed(Math.round(p.left ?? p.volume))} m³`, p.cannon < 0 ? 'réserve' : 'à étaler');
        for (const h of n.hollows) if (!h.filled) add(h.x, h.y, 0.6, 'under', `${num(-h.volume, 1)} m³`, `creux de ${num(h.deep * 100)} cm`, 90);
      }
      const next = this.easy && !this.radar && this.atWork && this.nextPile(s, n);
      if (next) add(next.p.x, next.p.y, 1.6, 'over', 'Tas à étaler', `${Math.round(next.d)} m`, 320);
      if (!s.rope) {
        const near = nearestAnchor(this.anchors, s.x, s.y);
        for (const a of this.anchors) {
          const d = Math.hypot(a.x - s.x, a.y - s.y);
          // Le plus proche dit à quelle distance il est ; les autres, seulement leur numéro.
          if (d < 90 && d > 13 && (a === near?.a || a.num)) add(a.x, a.y, 3.1, 'anchor', anchorName(a), a === near?.a ? `${Math.round(d)} m${a.note ? ` · ${a.note.slice(0, 24).toLowerCase()}` : ''}` : '');
        }
      }
      const b = this.build;
      if (b) {
        const [x, y] = placed(b.p.module, (b.p.module as Kick).ramp, 0);
        add(x, y, 2.6, 'preform', b.t ? 'La bosse se forme…' : `${num(Math.min(b.have, 9999))} / ${b.p.need} m³`, b.t ? '' : b.have >= b.p.need ? 'reculez : elle va se former' : `préforme ${(b.p.module as Kick).size}`, 200);
      }
      if (this.tools && this.park && !this.plan && !this.taken) {
        const [bx, by] = spot(s, MACHINE.blade.at);
        const k = nearestModule(this.park, bx, by, 'kick', 7);
        if (k) add(...placed(k, k.ramp, 0), 1.2, 'module', `Bosse ${k.size}`, `${num(moduleVolumeOf(k))} m³`);
        const o = nearestModule(this.park, bx, by, 'box', 7);
        if (o) add(...placed(o, o.ramp + o.len / 2, 0), 1.2, 'module', 'Box');
      }
    }
    this.labels.draw(list, this.host.camera);
  }

  // ---------- L'écran ----------

  /** Vitesse, altitude, pente et piste, pour le haut de l'écran. */
  readout(): { speed: string; alt: string; dot: string; where: string } {
    const [s, w, n] = [this.s!, this.w!, this.night!];
    const park = this.park;
    const p = pisteAt(w, s.x, s.y);
    const i = cellIndex(w, s.x, s.y);
    const part = i >= 0 && w.piste[i] ? n.map.part(w.piste[i]) : 0;
    const steep = Math.round(Math.hypot(s.slope, s.tilt) * 100);
    return {
      speed: num(Math.abs(s.speed) * 3.6, Math.abs(s.speed) * 3.6 < 9.95 ? 1 : 0),
      alt: `${Math.round(trueAltitude(w, s.z))} m · pente ${steep} %`,
      dot: park ? pisteColor('fun:snowpark') : p ? pisteColor(p.kind) : '',
      where: park ? park.name : p ? `${p.name || pisteLabel(p.kind)} · ${num(part * 100)} % damée` : i >= 0 && w.surf[i] === FOREST ? 'Forêt' : 'Hors-piste',
    };
  }

  private drawHud(s: Groomer, n: Night): void {
    const { work, blade, set: turn, tiller, rope, radar, park } = this.buttons;
    const set = (t: { b: HTMLElement; sub: HTMLElement }, on: boolean, sub: string) => {
      t.b.classList.toggle('on', on);
      t.b.setAttribute('aria-pressed', String(on));
      if (t.sub.textContent !== sub) t.sub.textContent = sub;
    };
    if (this.easy) set(work, this.atWork, this.atWork ? (s.load > 0.5 ? `${num(s.load)} m³` : 'en marche') : 'à l’arrêt');
    set(blade, s.working, s.working ? (s.load > 0.5 ? `${num(s.load)} m³` : `à ${num(s.keep * 100)} cm`) : 'levée');
    const full = s.load / holdsOf(s.now, s.easy);
    this.gauge.style.width = `${Math.min(100, full * 100).toFixed(0)}%`;
    set(turn, this.bladePanel.open, bladeText(s.set));
    const cap = blade.b.querySelector('kbd')!;
    if (cap.hasAttribute('data-pad') !== this.bladePanel.keypad) {
      cap.toggleAttribute('data-pad', this.bladePanel.keypad);
      refreshCaps(blade.b);
    }
    this.bladePanel.update(s.set, s.now, full, s.keep, s.working);
    this.bladePanel.light((k) => this.on(k));
    this.bladePanel.flaps(s.flaps, !s.flaps ? 'repliés' : !s.tiller ? 'en attente' : s.pinched.some(Boolean) ? 'obstacle' : 'sortis');
    this.bladePanel.tiller(s.free);
    set(tiller, s.tiller, !s.tiller ? 'levée' : s.free ? 'libre' : 'fixe');
    const near = s.rope ? undefined : nearestAnchor(this.anchors, s.x, s.y);
    const close = !!near && near.d <= MACHINE.rope.reach;
    set(rope, !!s.rope, s.rope ? `${num(s.rope.out)} m · ${num(s.rope.pull / 9810, 1)} t` : close ? 'accrocher' : near ? `à ${near.d < 1000 ? `${Math.round(near.d)} m` : `${num(near.d / 1000, 1)} km`}` : '—');
    rope.b.classList.toggle('ready', close && Math.abs(s.speed) < 1);
    // Mode simple : le treuil ne se montre que là où il sert.
    if (this.easy && rope.b.hidden === (close || !!s.rope)) rope.b.hidden = !rope.b.hidden;
    set(radar, this.radar, this.radar ? 'allumé' : 'éteint');
    set(park, this.tools, this.park ? (this.tools ? 'ouvert' : 'outils') : 'hors zone');
    park.b.classList.toggle('dim', !this.park);
    if (this.legend.hidden === this.radar) this.legend.hidden = !this.radar;

    // Le conseil du moment.
    const say = this.advice(s, n, close);
    if (this.hint.textContent !== say) this.hint.textContent = say;
    if (this.hint.hidden === !!say) this.hint.hidden = !say;

    // Le panneau du snowpark.
    const acts = this.tools && this.park ? this.acts() : [];
    const key = acts.map((a) => `${a.label}|${a.off ?? ''}`).join('/');
    if (key === this.panelKey) return;
    this.panelKey = key;
    this.panel.hidden = !acts.length;
    this.panel.replaceChildren(
      ...acts.map((a, i) => {
        const b = el('button', { type: 'button', class: `groom-act${a.primary ? ' primary' : ''}${a.off ? ' dim' : ''}`, title: a.off ?? a.label }, icon(a.glyph, 18), el('span', {}, a.label), el('kbd', {}, String(i + 1)));
        b.addEventListener('click', () => {
          b.blur();
          this.panelAct(i);
        });
        return b;
      }),
    );
  }

  private advice(s: Groomer, n: Night, anchor: boolean): string {
    const t = this.host.touch();
    if ((this.plan || this.taken) && !this.park) return 'Revenez dans la zone du snowpark pour poser.';
    if (this.ghost?.why) return `Impossible ici : ${this.ghost.why}.`;
    if (this.build && this.park && !this.build.t) return this.build.have >= this.build.p.need ? 'Reculez : la bosse va se former.' : `Préforme : encore ${num(Math.max(1, this.build.p.need - this.build.have))} m³ à pousser.`;
    if (s.rope) return s.rope.out > MACHINE.rope.length * 0.9 ? 'Bientôt au bout du câble.' : '';
    if (this.easy) return this.guide(s, n);
    if (anchor) return Math.abs(s.speed) < 1 ? `Ancrage à portée : ${t ? 'touchez Treuil' : key('rope')} pour accrocher le câble.` : 'Ancrage à portée : arrêtez-vous pour accrocher.';
    if (this.park && !this.tools) return `${t ? 'Touchez Snowpark' : key('park')} : outils du snowpark (casser, former, déplacer).`;
    if (!s.working) {
      const [x, y] = spot(s, 9);
      if (n.pack.depth(x, y) > 0.5) return `Un tas : baissez la lame (${t ? 'touchez Lame' : key('blade', this.bladePanel.keypad)}).`;
    }
    return '';
  }

  /** Mode simple : où aller, et quoi faire. */
  private guide(s: Groomer, n: Night): string {
    if (!this.atWork) return `On roule. ${this.host.touch() ? 'Touchez Damer' : key('blade')} pour se remettre au travail.`;
    const next = this.nextPile(s, n);
    if (!next) return 'Tous les tas sont étalés : passez sur les pistes pour les damer.';
    if (next.d < next.p.long + 9) return 'Passez et repassez sur le tas pour l’étaler.';
    const a = Math.atan2(next.p.x - s.x, next.p.y - s.y) - s.heading;
    const turn = Math.atan2(Math.sin(a), Math.cos(a));
    const where = Math.abs(turn) < 0.45 ? 'droit devant' : Math.abs(turn) > 2.35 ? 'derrière vous' : turn > 0 ? 'à droite' : 'à gauche';
    return `Prochain tas : ${Math.round(next.d / 10) * 10} m, ${where}.`;
  }

  /** Le tas de canon le plus proche encore à étaler. */
  private nextPile(s: Groomer, n: Night): { p: Pile; d: number } | undefined {
    let best: { p: Pile; d: number } | undefined;
    for (const p of n.piles) {
      if (p.flat || p.cannon < 0) continue;
      const d = Math.hypot(p.x - s.x, p.y - s.y);
      if (!best || d < best.d) best = { p, d };
    }
    return best;
  }

  /** Les tas, les creux, les ancrages et ce qui est damé, sur le petit plan. */
  drawMap(ctx: CanvasRenderingContext2D, to: (x: number, y: number) => [number, number], ratio: number, box: [number, number, number, number]): void {
    const n = this.night;
    if (!n) return;
    if (this.mapLayer) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.mapLayer, ...box);
      ctx.imageSmoothingEnabled = true;
    }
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
    for (const h of n.hollows) if (!h.filled) dot(h.x, h.y, 1.7, '#1f6fd1');
    for (const p of n.piles) if (!p.flat) dot(p.x, p.y, 2.7, '#f57c00', '#fff');
    for (const a of this.anchors) dot(a.x, a.y, 1.8, '#fff', '#1d2a44');
    if (this.s?.rope) {
      ctx.beginPath();
      ctx.moveTo(...to(this.s.x, this.s.y));
      for (const [x, y] of [...this.ropeLine].reverse().slice(1)) ctx.lineTo(...to(x, y));
      ctx.strokeStyle = '#1d2a44';
      ctx.lineWidth = 1.4 * ratio;
      ctx.stroke();
    }
  }

  /** Où en est la nuit (pour le menu). */
  summary(): { area: number; piles: number; allPiles: number; hollows: number; allHollows: number; done: string[] } | undefined {
    const [n, w] = [this.night, this.w];
    if (!n || !w) return undefined;
    const guns = n.piles.filter((p) => p.cannon >= 0);
    const names = [...new Set(w.pistes.flatMap((p, i) => (p.name && n.map.part(i + 1) > 0.9 ? [p.name] : [])))];
    return { area: n.map.area(), piles: guns.filter((p) => p.flat).length, allPiles: guns.length, hollows: n.hollows.filter((h) => h.filled).length, allHollows: n.hollows.length, done: names };
  }

  /** Pour les essais. */
  debug() {
    return { s: this.s, night: this.night, anchors: this.anchors, park: this.park?.name, tools: this.tools, plan: this.plan, taken: this.taken, ghost: this.ghost && { why: this.ghost.why, m: this.ghost.m }, build: this.build && { t: this.build.t, have: this.build.have, need: this.build.p.need, zone: this.build.p.zone }, radar: this.radar };
  }
}

/** Mode simple : les touches qui conduisent, et les outils qui restent. */
const DRIVING = new Set([...GROOM_KEYS.left, ...GROOM_KEYS.right, ...GROOM_KEYS.go, ...GROOM_KEYS.back]);
const EASY_TAPS = new Set<ActId>(EASY_TOOLS);

/** Ce qui règle la lame : s'en servir sans le pavé numérique affiche les autres touches. */
const HAND = new Set([...BLADE_ACTS.flatMap((k) => GROOM_KEYS[k]), ...ACTS.straight.keys.flat()]);

/** Couleur de ce qui est damé, sur le petit plan. */
const DONE = 'rgba(0, 150, 110, 0.75)';

const BUMPS: Record<string, string> = {
  post: 'Attention au panneau !',
  gun: 'Attention au canon !',
  pylon: 'Un pylône : contournez-le.',
  lift: 'Attention à la gare !',
  tree: 'Un sapin : contournez-le.',
  house: 'Attention au bâtiment !',
  fence: 'Un filet : contournez-le.',
  box: 'Un box : contournez-le, ou prenez-le avec les outils du snowpark.',
};

const volumes = new WeakMap<ParkModule, number>();
const moduleVolumeOf = (m: ParkModule): number => {
  let v = volumes.get(m);
  if (v === undefined) volumes.set(m, (v = moduleVolume(m)));
  return v;
};

/** Ce qui fait qu'une nuit reste valable : mêmes pistes, mêmes canons, même quadrillage. */
export function nightKey(w: World): string {
  let sum = 0;
  for (let i = 0; i < w.piste.length; i++) if (w.piste[i]) sum = (sum * 31 + i * w.piste[i]) % 1000000007;
  return `${w.cols}x${w.rows}|${sum}|${w.pistes.map((p) => p.name + p.kind).join(',')}|${w.cannons.map((c) => `${c.x.toFixed(0)},${c.y.toFixed(0)}${c.dir === undefined ? '' : `,${c.dir.toFixed(2)}`}${(c.heaps ?? []).map((h) => `,${h.x.toFixed(0)},${h.y.toFixed(0)},${h.volume.toFixed(0)}`).join('')}`).join(';')}`;
}

function disposeAll(o: THREE.Object3D): void {
  o.traverse((m) => {
    if (!(m instanceof THREE.Mesh)) return;
    m.geometry.dispose();
    (m.material as THREE.MeshLambertMaterial).map?.dispose();
    (m.material as THREE.Material).dispose();
  });
}

/** Les ancrages : un poteau orange et blanc, son anneau d'acier et un disque qu'on voit de loin. */
function anchorPosts(list: Anchor[], ground: (x: number, y: number) => number): THREE.InstancedMesh {
  const parts = [
    painted(new THREE.CylinderGeometry(0.09, 0.11, 1.1, 12).translate(0, 0.45, 0), '#8a9199'),
    painted(new THREE.TorusGeometry(0.14, 0.035, 8, 18).translate(0, 0.98, 0), '#30343a'),
    ...[0, 1, 2, 3, 4].map((i) => painted(new THREE.CylinderGeometry(0.04, 0.04, 0.34, 8).translate(0.3, 0.2 + i * 0.5, 0), i % 2 ? '#ffffff' : '#ff6a00')),
    ...[0, 1, 2, 3].map((i) => painted(new THREE.CylinderGeometry(0.04, 0.04, 0.17, 8).translate(0.3, 0.45 + i * 0.5, 0), i % 2 ? '#ff6a00' : '#ffffff')),
    painted(new THREE.CylinderGeometry(0.3, 0.3, 0.05, 20).rotateX(Math.PI / 2).translate(0.3, 2.6, 0), '#ff6a00'),
    painted(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 20).rotateX(Math.PI / 2).translate(0.3, 2.6, 0), '#ffffff'),
  ].map((g) => {
    const o = g.index ? g.toNonIndexed() : g;
    o.deleteAttribute('uv');
    return o;
  });
  const geo = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color'] as const) {
    const all = parts.map((g) => g.getAttribute(name).array as Float32Array);
    const joined = new Float32Array(all.reduce((n, a) => n + a.length, 0));
    let at = 0;
    for (const a of all) {
      joined.set(a, at);
      at += a.length;
    }
    geo.setAttribute(name, new THREE.BufferAttribute(joined, 3));
  }
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), Math.max(1, list.length));
  mesh.count = list.length;
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  const m = new THREE.Matrix4();
  list.forEach((a, i) => mesh.setMatrixAt(i, m.makeTranslation(a.x, ground(a.x, a.y), -a.y)));
  return mesh;
}

/** L'échelle de couleurs du radar. */
function legendOf(): HTMLElement[] {
  const n = RADAR.length - 1;
  const stops = RADAR.map(([h], i) => `rgb(${radarColor(h).join(',')}) ${((i / n) * 100).toFixed(1)}%`).join(', ');
  const mark = (h: number) => el('span', { style: `left:${(RADAR.findIndex((r) => r[0] === h) / n) * 100}%` }, tall(h).replace('+0 cm', '0').replace(/^0 cm$/, '0'));
  return [
    el('p', { class: 'groom-ends' }, el('span', {}, 'Creux'), el('span', {}, 'Plat'), el('span', {}, 'Volume')),
    el('div', { class: 'groom-scale', style: `background:linear-gradient(90deg, ${stops})` }),
    el('div', { class: 'groom-marks' }, mark(-0.6), mark(0), mark(0.5), mark(2.4)),
  ];
}

/**
 * Le câble du treuil : un ruban fin tourné vers la caméra, éclairé comme un cylindre d'acier. Sa forme
 * (appuis, creux, neige) vient de `winchRope`.
 */
class Rope {
  readonly mesh: THREE.Mesh;
  private n = 160;
  private pos = new Float32Array(this.n * 9);
  private nor = new Float32Array(this.n * 9);

  constructor() {
    const g = new THREE.BufferGeometry();
    for (const [name, list] of [['position', this.pos], ['normal', this.nor]] as const) g.setAttribute(name, new THREE.BufferAttribute(list, 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i + 1 < this.n; i++) for (const k of [0, 1]) idx.push(i * 3 + k, i * 3 + k + 1, i * 3 + k + 3, i * 3 + k + 1, i * 3 + k + 4, i * 3 + k + 3);
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#838b94', metalness: 0.5, roughness: 0.42, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  draw(pts: [number, number, number][], eye: THREE.Vector3): void {
    const at = (i: number) => pts[Math.max(0, Math.min(pts.length - 1, i))];
    const [p, dir, see, side] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let i = 0; i < this.n; i++) {
      const [x, y, z] = at(i);
      const [a, b] = [at(i - 1), at(i + 1)];
      p.set(x, z, -y);
      dir.set(b[0] - a[0], b[2] - a[2], a[1] - b[1]);
      see.copy(eye).sub(p);
      const far = see.length();
      // Un peu plus d'un centimètre ; de loin, il garde un pixel pour rester visible.
      const wide = Math.max(0.0125, far * 0.0006);
      side.crossVectors(dir, see).normalize();
      see.divideScalar(far || 1);
      for (const k of [-1, 0, 1]) {
        const j = (i * 3 + k + 1) * 3;
        this.pos.set([p.x + side.x * wide * k, p.y + side.y * wide * k, p.z + side.z * wide * k], j);
        this.nor.set([see.x * (1 - Math.abs(k) * 0.55) + side.x * k, see.y * (1 - Math.abs(k) * 0.55) + side.y * k, see.z * (1 - Math.abs(k) * 0.55) + side.z * k], j);
      }
    }
    for (const name of ['position', 'normal']) this.mesh.geometry.getAttribute(name).needsUpdate = true;
  }
}
