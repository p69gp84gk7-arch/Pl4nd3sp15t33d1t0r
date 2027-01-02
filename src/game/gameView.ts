/**
 * Onglet « Jeu » : on descend la station en 3D, sur le vrai relief (LiDAR IGN), entre les vraies
 * bordures des pistes. Le hors-piste est permis (la poudreuse et la forêt freinent).
 *
 * Commandes : flèches ou Q/D (A/D), ↓ ou S pour freiner, ↑ ou Z/W pour pousser ou se mettre en
 * boule ; sur tablette et téléphone, des boutons à l'écran.
 */
import { userKey } from '../auth/space';
import * as THREE from 'three';
import { el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { BOARD_GRABS, CRASH, downhill, FALL_TIME, SKI, SKI_GRABS, WOBBLE_TIME, SNOWBOARD, startSkier, step, timeToLand, wrap, type Grab, type Ground, type Input, type Landing, type Skier, type Slide } from './physics';
import {
  ACHIEVEMENTS,
  challenges,
  COMBO_TIME,
  comboFactor,
  Discovery,
  discoverable,
  FINISH_RADIUS,
  formatDistance,
  formatTime,
  grabHow,
  grabName,
  medalFor,
  newAchievements,
  parseProgress,
  pisteKey,
  statsOf,
  pickGrab,
  slideName,
  slidePoints,
  trickName,
  trickPoints,
  type Challenge,
  type Progress,
} from './progress';
import { LIFT_TYPES } from '../osm/categories';
import { advanceRide, boardable, cableAt, liftLines, rideFast, type LiftLine, type Ride } from './lifts';
import {
  buildPoles,
  buildTerrain,
  edgeTexture,
  groundTexture,
  meshHeight,
  normalAt,
  pisteColor,
  pisteLabel,
} from './scene';
import { BLASTER, blasterName, blastersOf, type Blaster } from './blaster';
import { BlasterModel } from './blasterModel';
import { sweep, touching } from './bump';
import { HARD_HIT, RoundIndex, slideAlong, type Round } from './collide';
import { buildTrees, treeSpots, trunkRadius, type Tree } from './trees';
import { CUTS, EYES, HEADS, PERSONAS, SKINS, parseLook, personaOf, uniform, type SkierLook } from './outfits';
import { Portraits } from './portrait';
import { SkierModel } from './skierModel';
import { buildBuildings } from './buildings';
import { buildFences, buildSigns, crosses, fenceSegments, type FenceSegment } from './planDetails';
import { CAMERAS, CROWDS, DRIVES, loadSettings, MICE, QUALITIES, saveSettings, SIZES, SLOPES, TILLERS, TURNS, type CameraId, type GameSettings } from './settings';
import { SkiTracks, SnowSpray } from './effects';
import { CLIENT_POINTS, Crowd, Ways } from './clients';
import { CrowdView } from './clientModel';
import { FigurePad } from './figurePad';
import { Film, FILM } from './film';
import { buildParks, moduleLength, onModule, ParkGround, traceParks } from './park';
import { groundImage, wholePlan, type PlanImage } from './plan';
import type { BigMap } from './bigMap';
import { spotAt, freeHeading, freePlace, StartMap, type Spot } from './startMap';
import { markRead, unread } from './news';
import { newsCard } from './newsCard';
import { LIGHT, streetLamps, type LightId } from './night';
import { buildParkModels, gatePosts } from './parkModels';
import { depot } from './groomer';
import { GroomMode } from './groomMode';
import { SnowMode } from './snowMode';
import { SLED_BODY, type FieldHost } from './fieldMode';
import { PatrolMode, type Means, type Mission, type PatrolDay } from './patrolMode';
import type { Rescue, RescueNote } from './rescue';
import { GunModels } from './gunModels';
import { applyGuns, editsOf, gunRounds, headings, isFan, parseGuns, type GunEdits } from './guns';
import { plantDoors } from './plantRoom';
import type { Level, Report } from './faults';
import { clockText } from './snowmaking';
import { isEdited, keptMap, parseMap, toldMap } from './mapEdit';
import { MapEditor, type MapTool } from './mapEditor';
import { applyEdits, parseEdits, specsOf, type ParkEdits } from './parkEdit';
import { snowMaterial, workUniforms } from './snow';
import { Solids } from './solids';
import { buildAround, loadAround, type Around } from './surround';
import { mine } from './bindings';
import { key, refreshCaps } from './keyCaps';
import { keyHelp, type KeyMode } from './keyHelp';
import { ACTS, codeOf, GRAB_KEYS, SKI_KEYS, type ActId, type Board } from './keys';
import { keysCard, type KeyTab } from './keysCard';
import { buildLifts, LiftCarriers, liftSolids, pylonRadius, SEAT_DROP } from './liftModels';
import { HAZE, makeSky, reflect, skyReflection, SUN_DIR, tintSky } from './sky';
import { loadWorldTerrain } from './terrainLoad';
import {
  borderPieces,
  buildingAt,
  cellIndex,
  cellSize,
  departures,
  emptyWorld,
  FOREST,
  Frame,
  groomRelief,
  groundOf,
  hasPisteZones,
  heightAt,
  landingSpot,
  outsideRing,
  paintWorld,
  pisteAt,
  playBbox,
  setRelief,
  trueAltitude,
  worldBbox,
  type Departure,
  type GameSource,
  type World,
} from './world';

export interface GameOptions {
  /** Le domaine (absent tant que la station n'est pas chargée). */
  source: () => GameSource | undefined;
  /** Identifiant de la station (les progrès sont gardés par station). */
  stationId: () => string;
  /** Les snowparks refaits à la dameuse, gardés avec le projet. */
  snowparks: { read(): unknown; write(edits: ParkEdits): void };
  /** Les canons déplacés, orientés et leurs tas (mode Nivoculteur), gardés avec le projet. */
  guns: { read(): unknown; write(edits: GunEdits): void };
  /** La carte du jeu : plats, largeur des pistes, canons et ancrages, gardés avec le projet. */
  map: { read(): unknown; write?(edits: Record<string, unknown>): void };
  /** Les nouveautés viennent d'être lues : plus rien à signaler ailleurs. */
  newsRead?(): void;
}

const LOOK_KEY = 'plan-des-pistes:jeu-tenue';
/** Le point de départ posé sur la carte. */
const startKey = (station: string) => userKey(`plan-des-pistes:jeu-depart:${station}`);
/** Comment le nivoculteur et le pisteur se déplacent. Skis ou snowboard : le même choix que dans « Équipement ». */
const MOUNTS = {
  moto: { label: 'Motoneige', go: 'En motoneige' },
  skis: { label: 'Skis', go: 'À skis' },
  snow: { label: 'Snowboard', go: 'En snowboard' },
} as const;
type Mount = keyof typeof MOUNTS;
/** Ce que le nivoculteur et le pisteur gagnent à chaque choix. */
const GUN_GLIDE = 'La vraie glisse du ski libre : on descend jusqu’aux pannes, et les remontées vous montent. Pour déplacer un canon, reprenez la motoneige.';
const AID_GLIDE = 'La vraie glisse du ski libre, et les remontées vous montent, barquette comprise. À skis, on tire la barquette.';
const MOUNT_TIPS = {
  nivoculteur: { moto: 'Elle monte partout, et elle tire les canons pour les déplacer.', skis: GUN_GLIDE, snow: GUN_GLIDE },
  pisteur: { moto: 'Elle monte partout, et elle tire le traîneau. Pour la barquette, prenez les skis.', skis: AID_GLIDE, snow: AID_GLIDE },
} as const;

/** Pisteur : difficulté et moyen de transport choisis, et meilleures étoiles de chaque mission. */
const patrolKey = (station: string) => userKey(`plan-des-pistes:jeu-pisteur:${station}`);
/** Comment le pisteur fait le PIDA. */
const MEANS: Record<Means, { label: string; what: string }> = {
  charge: { label: 'À la charge', what: 'Le long de la crête, à pied ou à skis ; à chaque point, on observe, on sonde et l’on pose la charge à pied.' },
  canon: { label: 'Au canon avalancheur', what: 'De loin, sans marcher sur la crête : on observe aux jumelles, on pointe le tube, et la flèche fait partir la plaque.' },
};
const MISSIONS: Record<Mission, { label: string; what: string; glyph: Parameters<typeof icon>[0] }> = {
  secours: { label: 'Secours', what: 'La radio appelle : trois victimes à secourir, l’une après l’autre.', glyph: 'heart-pulse' },
  pida: { label: 'Matin : PIDA', what: 'Avant l’ouverture, déclenchez les plaques qui menacent les pistes.', glyph: 'zap' },
  journee: { label: 'Journée complète', what: 'Le PIDA au lever du jour, puis on rechausse pour les secours quand les pistes ouvrent.', glyph: 'siren' },
};
/** Nivoculteur : difficulté choisie, et meilleure journée de chacune. */
const snowKey = (station: string) => userKey(`plan-des-pistes:jeu-nivoculteur:${station}`);
type Best = Pick<Report, 'stars' | 'snow'> & { fixed: number };
const progressKey = (station: string) => userKey(`plan-des-pistes:jeu-progres:${station}`);

/** Couleurs proposées pour la tenue et le matériel. */
const SWATCHES = ['#d62828', '#f77f00', '#fcbf49', '#2a9d8f', '#1f6fd1', '#7b2cbf', '#e5658f', '#1d2a44', '#2b2b2b', '#f5f5f5'];

function loadLook(): SkierLook {
  try {
    return parseLook(JSON.parse(localStorage.getItem(LOOK_KEY) ?? '{}'));
  } catch {
    return parseLook(undefined);
  }
}

type MenuTab = 'departs' | 'damage' | 'nivoculteur' | 'pisteur' | 'defis' | 'decouverte' | 'carte' | 'tenue' | 'reglages';

/** Une descente en cours (pour le bilan en bas de la piste). */
interface Run {
  time: number;
  dist: number;
  maxSpeed: number;
}

/** Les points gagnés depuis la dernière chute : figures réussies et clients touchés. */
interface Score {
  points: number;
  clients: number;
}

const formatPoints = (n: number): string => `${n.toLocaleString('fr-FR')} point${n > 1 ? 's' : ''}`;

/** Appareil tactile (tablette, téléphone) : boutons à l'écran et dessin plus léger. */
/** Un choix entre quelques boutons accolés. */
const seg = <T extends string>(list: Record<T, { label: string }>, value: T, pick: (id: T) => void): HTMLElement =>
  el(
    'div',
    { class: 'game-seg' },
    ...(Object.keys(list) as T[]).map((id) => {
      const b = el('button', { type: 'button', class: id === value ? 'on' : '', 'aria-pressed': String(id === value) }, list[id].label);
      b.addEventListener('click', () => id !== value && pick(id));
      return b;
    }),
  );

const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Pendant un saut, la caméra tourne d'autant autour du skieur (radians). */
const AIR_ANGLE = 0.42;
/** Un vrai saut (assez long pour une figure) dure au moins ce temps (s) : les boutons des figures s'affichent. */
const FLIGHT = 0.5;
/** Le doigt glisse d'autant (px) depuis le bouton Sauter pour choisir la figure. */
const SWIPE = 34;
/** Enfoncement des skis dans la neige non damée (m). */
const POWDER_SINK = 0.012;

/** Un instant du film : ce qu'il faut remettre en place en rembobinant. */
interface Shot {
  s: Skier;
  input: Input;
  steer: number;
  run?: Run;
  combo: { n: number; left: number };
  score: Score;
  crowd?: Float32Array;
  airTime: number;
  mark: number;
}

/** Un grand drapeau d'arrivée (mât et banderole), visible de loin. */
function makeFlag(): THREE.Group {
  const g = new THREE.Group();
  const mat = (c: string) => new THREE.MeshLambertMaterial({ color: c, side: THREE.DoubleSide, fog: false });
  for (const sx of [-6, 6]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 7, 6), mat('#f5f5f5'));
    pole.position.set(sx, 3.5, 0);
    g.add(pole);
  }
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.6), mat('#d62828'));
  banner.position.set(0, 6.2, 0);
  const check = new THREE.Mesh(new THREE.PlaneGeometry(12, 0.4), mat('#111111'));
  check.position.set(0, 5.2, 0.01);
  g.add(banner, check);
  return g;
}

/** Libère ce qu'un groupe occupait sur la carte graphique. */
function disposeTree(o: THREE.Object3D): void {
  o.traverse((m) => {
    if (!(m instanceof THREE.Mesh || m instanceof THREE.Line)) return;
    m.geometry.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      (mat as THREE.MeshLambertMaterial).map?.dispose();
      mat.dispose();
    }
  });
}

export class GameView {
  private active = false;
  private stale = true;
  private building?: Promise<void>;
  private abort?: AbortController;
  /** Emprise de la grille déjà chargée (pour ne pas retélécharger le relief). */
  private builtFor = '';

  private world?: World;
  private deps: Departure[] = [];
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(60, 1, 0.5, 26000);
  private sun = new THREE.DirectionalLight(LIGHT.day.sun, LIGHT.day.bright);
  /** La lumière du ciel, et le reflet de la neige dans les ombres. */
  private soft = new THREE.HemisphereLight(LIGHT.day.above, LIGHT.day.below, LIGHT.day.soft);
  private tracks = new SkiTracks();
  private poles?: THREE.Group;
  /** Nombre de pistes du plan qui ont leur zone (leurs vraies bordures). */
  private zones = 0;
  private decor = new THREE.Group();
  private look = loadLook();
  private settings: GameSettings = loadSettings(coarse());
  /** Les photos du personnage, et l'angle de la grande. */
  private photos?: Portraits;
  private photoTurn = 0.55;
  private model = new SkierModel(this.look, SIZES[this.settings.size].scale);
  private sky?: THREE.Mesh;
  private lines: LiftLine[] = [];
  private carriers?: LiftCarriers;
  /** Horloge des remontées (s) : elle avance plus vite quand on est dessus. */
  private liftClock = 0;
  /** Trajet en cours sur une remontée. */
  private ride?: Ride;
  /** Remontée qu'on peut prendre d'ici (−1 : aucune). */
  private nearLift = -1;

  // Découverte, descentes et défis.
  private progress: Progress = parseProgress(null);
  private progressFor = '';
  private discovery = new Discovery(new Set());
  private allPistes: { key: string; name: string; kind: string }[] = [];
  private chList: Challenge[] = [];
  private run?: Run;
  private chrono?: { c: Challenge; t: number; started: boolean };
  private airTime = 0;
  private saveTimer = 0;
  private checkTimer = 0;
  private menuTab: MenuTab = 'departs';
  private toastEl = el('div', { class: 'game-toast' });
  private toastTimer = 0;
  private chronoEl = el('div', { class: 'game-chrono' });
  /** Drapeau d'arrivée du défi en cours. */
  private flag = makeFlag();
  private spray = new SnowSpray();
  /** Ce qu'on peut percuter : canons, pylônes (x, y, rayon), et les troncs des sapins. */
  private posts = new RoundIndex([]);
  private trunks = new RoundIndex([]);

  private skier?: Skier;
  private start?: Departure;
  /** Le dernier départ était un défi : recommencer le relance. */
  private startCh?: Challenge;
  private playing = false;
  private paused = true;
  private steer = 0;
  private keys = new Set<string>();
  private touch = { left: false, right: false, brake: false, push: false, jump: false };
  private padText: Partial<Record<keyof GameView['touch'], HTMLElement>> = {};
  /** Les dernières secondes, pour rembobiner ; et le bouton tenu (écran, clavier ou manette). */
  private film = new Film<Shot>();
  private backHeld = false;
  private filmEl = el('div', { class: 'game-film', hidden: '' });
  /** Le relief et les modules des snowparks. */
  private park = new ParkGround([], () => 0);
  /** Grab en cours (choisi au moment où l'on appuie) et bouton de saut déjà tenu au décollage. */
  private grab?: Grab;
  private jumpHeld = false;
  /** Direction du doigt qui glisse sur le bouton Sauter (−1 à 1), et les boutons des figures. */
  private swipe: [number, number] = [0, 0];
  private figures = new FigurePad();
  /** Le saut en cours part d'un kick du snowpark. */
  private fromKick = false;
  /** Série de figures enchaînées : nombre, et temps restant pour continuer (s). */
  private combo = { n: 0, left: 0 };
  /** Les points, et leur compteur à l'écran ; une chute les remet à zéro. */
  private score: Score = { points: 0, clients: 0 };
  private scoreEl = el('div', { class: 'game-score', hidden: '' });
  private scoreKey = '';
  /** Les clients de la station, et leur dessin (fait à la première descente). */
  private ways?: Ways;
  private crowd?: Crowd;
  private crowdView?: CrowdView;
  /** Filets et barrières du plan, qu'on ne traverse pas. */
  private fences: FenceSegment[] = [];
  /** Le relief tel que l'IGN le donne, avant le damage et l'accentuation des pentes. */
  private raw?: Float32Array;
  /** Le ciel et la neige, tels que les matières brillantes les reflètent. */
  private env?: THREE.Texture;
  private envs: Partial<Record<LightId, THREE.Texture>> = {};
  /** Les vraies montagnes autour du domaine (si le réseau les a données). */
  private around?: Around;
  private trickEl = el('div', { class: 'game-trick' });
  /** Le métier en cours, à la place du ski libre : à la dameuse, aux canons ou aux secours. */
  private crew?: GroomMode | SnowMode | PatrolMode;
  private get grooming(): boolean {
    return this.crew === this.groom;
  }
  /** Le nivoculteur ou le pisteur : en motoneige, ou sur les skis du joueur. */
  private get field(): SnowMode | PatrolMode | undefined {
    return this.crew === this.groom ? undefined : (this.crew as SnowMode | PatrolMode | undefined);
  }
  /** Ce qui tient les commandes et la caméra : rien, quand on travaille à skis ou en snowboard. */
  private get wheel(): GroomMode | SnowMode | PatrolMode | undefined {
    return this.field?.skiing ? undefined : this.crew;
  }
  private work = workUniforms();
  private snowTex?: { map: THREE.Texture; edges: THREE.Texture };
  private parkModels?: THREE.Group;
  private groom = new GroomMode({
    scene: this.scene,
    camera: this.camera,
    spray: this.spray,
    work: this.work,
    env: () => this.env,
    step: () => this.fine.step,
    layer: () => snowMaterial(this.snowTex!.map, this.snowTex!.edges, this.world!, this.work, true),
    keepTiller: (free) => {
      this.settings = { ...this.settings, tiller: free ? 'free' : 'fixed' };
      saveSettings(this.settings);
    },
    parks: () => this.park,
    posts: () => this.posts,
    trunks: () => this.trunks,
    fences: () => this.fences,
    solids: () => this.solids,
    knock: (gun, dir, skip) => this.knock(gun, dir, skip),
    cameraId: () => this.settings.camera,
    toast: (msg, big) => this.toast(msg, big),
    parksChanged: (save) => this.parksChanged(save),
    touch: coarse,
  });
  /** Les canons du domaine, vers où chacun souffle, et les autres obstacles. */
  private guns?: GunModels;
  /** Les canons avalancheurs. */
  private blasters: BlasterModel[] = [];
  private aims: number[] = [];
  private fixed: Round[] = [];
  /** Les gares des remontées, en dur. */
  private solids = new Solids();
  /** Ce que le jeu prête au nivoculteur et au pisteur. */
  private shared = {
    scene: this.scene,
    camera: this.camera,
    spray: this.spray,
    env: () => this.env,
    step: () => this.fine.step,
    parks: () => this.park,
    posts: () => this.posts,
    trunks: () => this.trunks,
    fences: () => this.fences,
    solids: () => this.solids,
    knock: (gun: number, dir: number, skip?: number) => this.knock(gun, dir, skip),
    cameraId: () => this.settings.camera,
    toast: (msg: string, big?: boolean) => this.toast(msg, big),
    touch: coarse,
    trail: (x: number, y: number, heading: number, on: boolean) => (on ? this.tracks.add((a, b) => this.snowAt(this.world!, a, b), x, y, heading, false, true) : this.tracks.lift()),
    skier: () => {
      const s = this.field ? this.skier : undefined;
      return s && { x: s.x, y: s.y, z: s.z, heading: s.heading, speed: Math.hypot(s.speed, s.side), air: s.air || s.fallen > 0 || !!this.ride || this.film.rewinding, view: this.ride ? s.heading : this.camHeading, fell: s.fallen > 0, riding: !!this.ride };
    },
    glide: (at?: { x: number; y: number; heading: number }) => this.glide(at),
    swap: () => this.swapMount(),
    rideName: () => MOUNTS[this.mount].label,
    me: () => this.model,
  } satisfies FieldHost;
  private snow = new SnowMode({
    ...this.shared,
    layer: () => snowMaterial(this.snowTex!.map, this.snowTex!.edges, this.world!, this.work, true),
    models: () => this.guns!,
    aims: () => this.aims,
    gunsChanged: (save, skip) => this.gunsChanged(save, skip),
    plan: () => this.mapBase(this.world!),
    finished: (r) => this.dayDone(r),
  });
  private patrol = new PatrolMode({
    ...this.shared,
    lift: () => this.seatNow(),
    lines: () => this.lines,
    board: () => this.look.board,
    blasters: () => this.blasters,
    take: (glide) => this.setMount(glide ? (this.look.board ? 'snow' : 'skis') : 'moto'),
    roomy: (x, y) => {
      const w = this.world!;
      return !buildingAt(w, x, y) && !touching(w, this.shared, SLED_BODY, { x, y, heading: 0 }, 1.5) && this.lines.every((l) => l.pts.every(([px, py]) => Math.hypot(px - x, py - y) > 14));
    },
    person: (look) => {
      const m = new SkierModel(look, SIZES[this.settings.size].scale);
      reflect(m.root, this.env);
      return m;
    },
    rescued: (r, note, left) => this.rescueDone(r, note, left),
    finished: (d) => this.missionDone(d),
  });
  private raf = 0;
  private last = 0;
  private orbit = 0;
  private camPos = new THREE.Vector3();
  private normal = new THREE.Vector3(0, 1, 0);

  private stage = el('div', { class: 'game-stage' });
  private status = el('p', { class: 'game-status' });
  private menu = el('div', { class: 'game-menu' });
  private hud = el('div', { class: 'game-hud' });
  private speedEl = el('b', {}, '0');
  private altEl = el('span', {}, '');
  private whereEl = el('div', { class: 'game-where' });
  private pads = el('div', { class: 'game-pads' });
  private boardBtn = el('button', { type: 'button', class: 'game-board primary' });
  private skipBtn = el('button', { type: 'button', class: 'game-board' }, icon('chevron-up'), 'Arrivée directe');

  constructor(
    private root: HTMLElement,
    private opts: GameOptions,
  ) {
    this.scene.add(this.decor, this.model.root, this.model.ground, this.flag, this.spray.points, this.tracks.mesh);
    this.flag.visible = false;
    this.root.replaceChildren(this.stage, this.hud, this.mini, this.pads, this.groom.root, this.snow.root, this.patrol.root, el('div', { class: 'game-board-row' }, this.boardBtn, this.skipBtn), this.filmEl, this.toastEl, this.menu);
    this.toastEl.hidden = true;
    this.chronoEl.hidden = true;
    this.boardBtn.hidden = true;
    this.skipBtn.hidden = true;
    this.boardBtn.addEventListener('click', () => this.board());
    this.skipBtn.addEventListener('click', () => this.ride && this.arrive());
    this.hud.append(
      el('div', { class: 'game-speed' }, this.speedEl, el('small', {}, ' km/h'), el('br'), this.altEl),
      el('div', { class: 'game-hud-mid' }, this.whereEl, this.scoreEl, this.chronoEl, this.trickEl),
      this.hudButtons(),
    );
    this.trickEl.hidden = true;
    this.buildPads();
    // À ski, le petit plan ouvre la carte où l'on place le départ ; au volant, il s'agrandit sur place.
    this.mini.addEventListener('click', () => {
      if (this.crew) this.growMap(!this.miniBig);
      else if (!this.paused) this.openMap(() => this.resume());
    });
    this.hud.hidden = true;
    this.mini.hidden = this.hud.hidden;
    this.pads.hidden = true;
    this.noZoom();
    refreshCaps(this.root);
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.crew?.release();
      this.backHeld = false;
    });
    this.groomView();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.playing && !this.paused) this.openPause();
    });
  }

  /** Taper vite sur l'écran ne doit ni agrandir la page, ni sélectionner du texte (Safari sur iPhone). */
  private noZoom(): void {
    const stop = (e: Event) => {
      if (e.cancelable) e.preventDefault();
    };
    for (const ev of ['gesturestart', 'gesturechange', 'dblclick']) this.root.addEventListener(ev, stop, { passive: false });
    // Les menus gardent leur défilement et leurs boutons ; les autres boutons et les curseurs, leur geste.
    const free = (e: Event) => !!(e.target as Element | null)?.closest?.('.game-menu, .game-minimap, input, button:not(.game-pad):not(.game-fig)');
    for (const ev of ['touchstart', 'touchend']) this.root.addEventListener(ev, (e) => !free(e) && stop(e), { passive: false });
  }

  /** Au volant, le doigt (ou la souris) sur l'image tourne la vue. */
  private groomView(): void {
    let from: [number, number, number] | undefined;
    const live = () => (this.paused ? undefined : this.crew);
    const hold = (on: boolean) => {
      for (const c of [this.groom, this.snow, this.patrol]) {
        c.pointer = on && c === this.crew;
        if (!on) c.drop();
      }
    };
    this.stage.addEventListener('pointerdown', (e) => {
      if (!live() || from || e.pointerType === 'mouse') return;
      from = [e.pointerId, e.clientX, e.clientY];
      this.stage.setPointerCapture?.(e.pointerId);
      hold(true);
    });
    this.stage.addEventListener('pointermove', (e) => {
      if (!from || e.pointerId !== from[0]) return;
      live()?.drag(e.clientX - from[1], e.clientY - from[2]);
      from = [from[0], e.clientX, e.clientY];
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.stage.addEventListener(ev, (e) => {
        if (e.pointerId !== from?.[0]) return;
        from = undefined;
        hold(false);
      });
    this.mouse(live, hold);
  }

  /** La souris : chaque bouton et chaque cran de molette fait ce que le joueur a choisi. */
  private mouse(live: () => GroomMode | SnowMode | PatrolMode | undefined, hold: (on: boolean) => void): void {
    let turn: { button: number; x: number; y: number } | undefined;
    const down = new Set<number>();
    const playing = () => this.active && this.playing && !this.paused && !this.onMap;
    // Un canon qu'on déplace suit la souris ; un clic le pose, le bouton droit tourne la vue.
    const moving = () => (playing() && this.crew === this.snow && this.snow.moving ? this.snow : undefined);
    let orbit: { x: number; y: number } | undefined;
    const over = (e: MouseEvent) => {
      const r = this.stage.getBoundingClientRect();
      moving()?.hover([((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2]);
    };
    this.stage.addEventListener('mousemove', (e) => !orbit && over(e));
    this.stage.addEventListener('mouseleave', () => moving()?.hover());
    this.stage.addEventListener('mousedown', (e) => {
      if (!playing()) return;
      const job = moving();
      if (job) {
        if (e.button) e.preventDefault();
        if (e.button === 1 || e.button === 2) {
          orbit = { x: e.clientX, y: e.clientY };
          job.hover();
        } else if (!e.button) {
          over(e);
          job.click();
        }
        return;
      }
      const raw = `Mouse${e.button}`;
      if (live() && !turn && mine.owner(this.rules, raw)?.id === 'look') {
        turn = { button: e.button, x: e.clientX, y: e.clientY };
        hold(true);
      } else if (this.press(raw, true, { shiftKey: e.shiftKey })) down.add(e.button);
      // Le clic de la molette ferait défiler la page.
      if (e.button) e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (orbit) {
        moving()?.orbit(e.clientX - orbit.x, e.clientY - orbit.y);
        orbit = { x: e.clientX, y: e.clientY };
      }
      if (!turn) return;
      const k = MICE[this.settings.mouse].rate;
      live()?.drag((e.clientX - turn.x) * k, (e.clientY - turn.y) * k * (this.settings.flip ? -1 : 1));
      Object.assign(turn, { x: e.clientX, y: e.clientY });
    });
    const up = (button: number) => {
      if (button) orbit = undefined;
      if (turn?.button === button) {
        turn = undefined;
        hold(false);
      }
      if (down.delete(button)) this.press(`Mouse${button}`, false);
    };
    window.addEventListener('mouseup', (e) => {
      // Les boutons de côté feraient quitter la page.
      if (e.button > 2 && playing()) e.preventDefault();
      up(e.button);
    });
    window.addEventListener('blur', () => [0, 1, 2, 3, 4].forEach(up));
    this.stage.addEventListener('contextmenu', (e) => playing() && e.preventDefault());

    // La molette : un cran règle la lame ou le canon ; pour le reste, il vaut un appui bref.
    const notches = new Map<string, number>();
    let last = 0;
    this.stage.addEventListener(
      'wheel',
      (e) => {
        if (!playing() || !e.deltaY) return;
        const raw = e.deltaY > 0 ? 'WheelDown' : 'WheelUp';
        const own = mine.owner(this.rules, raw);
        if (own || this.crew) e.preventDefault();
        const way = own && ({ up: -1, down: 1, turnLeft: -1, turnRight: 1 } as Partial<Record<ActId, number>>)[own.id];
        if (way && this.crew!.turnWheel(way)) return;
        const id = (way ? undefined : own?.id) ?? (this.wheel ? undefined : mine.owner('ski', raw)?.id);
        if (!id) return;
        e.preventDefault();
        if (!ACTS[id].hold) {
          // Un pavé tactile envoie des dizaines de crans : un outil ne bascule qu'une fois.
          if (e.timeStamp - last < (id === 'faster' || id === 'slower' ? 40 : 300)) return;
          last = e.timeStamp;
          if (this.press(raw, true)) this.press(raw, false);
          return;
        }
        if (notches.has(raw)) window.clearTimeout(notches.get(raw));
        else this.press(raw, true);
        notches.set(
          raw,
          window.setTimeout(() => {
            notches.delete(raw);
            this.press(raw, false);
          }, 140),
        );
      },
      { passive: false },
    );
  }

  /** Le plan a changé (pistes, forêts, remontées) : le domaine sera repeint. */
  invalidate(): void {
    this.stale = true;
    this.refresh();
  }

  /** Prépare le domaine s'il a changé ; pas sous l'éditeur de carte, qui le demande en se fermant. */
  private refresh(): void {
    if (this.stale && this.active && !this.building && !this.editing) void this.build();
  }

  setActive(on: boolean): void {
    if (this.active === on) return;
    this.active = on;
    this.root.hidden = !on;
    if (!on) {
      cancelAnimationFrame(this.raf);
      this.keys.clear();
      // Parti sans « Terminé » : au retour, le domaine est refait avec ce qui a changé.
      const edited = this.editing;
      if (edited) this.shutEditor();
      if (this.playing) this.openPause();
      else if (edited) this.openMenu();
      return;
    }
    this.refresh();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ---------- Chargement ----------

  private say = (msg: string) => {
    this.status.textContent = msg;
  };

  private async build(): Promise<void> {
    const src = this.opts.source();
    if (!src) {
      this.showLoading('La station se charge…');
      return;
    }
    this.stale = false;
    const run = (async () => {
      try {
        const cx = (src.area[0] + src.area[2]) / 2;
        const cy = (src.area[1] + src.area[3]) / 2;
        const frame = new Frame(cx, cy);
        const bbox = playBbox(frame, src);
        const key = `${cx},${cy},${bbox.map((v) => Math.round(v / 50)).join(',')}`;
        let w = this.world;
        if (!w || key !== this.builtFor) {
          this.abort?.abort();
          this.abort = new AbortController();
          this.showLoading('Préparation du domaine…');
          w = emptyWorld(frame, bbox, cellSize(bbox, coarse() ? 900 : 1100));
          const around = loadAround(w, this.abort.signal);
          await loadWorldTerrain(w, this.say, this.abort.signal);
          this.say('Montagnes alentour…');
          this.around = await around;
          this.raw = w.h.slice();
          this.builtFor = key;
          this.stopCrew();
          this.playing = false;
          this.skier = undefined;
        }
        this.say('Pistes, forêts et remontées…');
        await new Promise((r) => setTimeout(r, 0));
        // On repart du relief de l'IGN : pistes damées, gares à plat, puis pentes accentuées.
        if (this.raw) w.h.set(this.raw);
        w.relief = 1;
        paintWorld(w, src, parseMap(this.opts.map.read()));
        // Les snowparks : leur axe d'abord (il est damé), leurs modules une fois le relief prêt.
        const world = w;
        const base = (x: number, y: number) => heightAt(world, x, y);
        const parks = traceParks(w, base);
        groomRelief(w);
        setRelief(w, SLOPES[this.settings.slopes].relief);
        w.parks = applyEdits(w, buildParks(parks, base), (this.parkEdits = parseEdits(this.opts.snowparks.read())), base);
        this.park = new ParkGround(w.parks, base);
        // Les canons tels que le nivoculteur les a laissés.
        applyGuns(w, parseGuns(this.opts.guns.read()));
        this.aims = headings(w);
        this.planImage = this.basePlan = undefined;
        this.world = w;
        this.deps = departures(w, src);
        this.zones = hasPisteZones(src) ? src.pistes.filter((p) => p.areas.length).length : 0;
        this.loadProgress(w, src);
        this.makeScene(w);
        this.ways = undefined;
        this.openSlopes();
        if (this.skier && !groundOf(w).inside(this.skier.x, this.skier.y)) {
          this.skier = undefined;
          this.playing = false;
        }
        if (this.skier) {
          this.skier = { ...this.skier, z: groundOf(w).height(this.skier.x, this.skier.y), vz: 0, air: false, onBox: undefined };
          this.tracks.clear();
          this.film.clear();
          this.placeCamera(true);
        }
        this.groom.setWorld(w);
        this.snow.setWorld(w);
        this.patrol.setWorld(w);
        this.foldGates();
        const visit = this.visit;
        this.visit = undefined;
        if (visit) this.goSpot(spotAt(w, ...visit));
        else if (this.playing && (this.skier || this.crew)) this.openPause();
        else if (unread().length) this.openNews(() => this.openMenu());
        else {
          // Qui découvre le jeu n'a rien à rattraper.
          markRead();
          this.openMenu();
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        this.showLoading(`Le jeu n’a pas pu se préparer : ${err instanceof Error ? err.message : String(err)}`);
        this.stale = true;
      }
    })();
    this.building = run;
    await run;
    this.building = undefined;
    this.refresh();
  }

  /** Les réglages de finesse choisis. */
  private get fine(): (typeof QUALITIES)[keyof typeof QUALITIES] {
    return QUALITIES[this.settings.quality];
  }

  private makeScene(w: World): void {
    const fine = this.fine;
    if (!this.renderer) {
      const r = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      r.outputColorSpace = THREE.SRGBColorSpace;
      // Rendu plus naturel : neige blanche sans être brûlée, ombres douces portées par le soleil.
      r.toneMapping = THREE.NeutralToneMapping;
      r.toneMappingExposure = 1.12;
      r.shadowMap.enabled = true;
      r.shadowMap.type = coarse() ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
      this.stage.append(r.domElement);
      new ResizeObserver(() => this.resize()).observe(this.stage);
      this.renderer = r;
      this.setupSky();
    }
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, fine.ratio));
    this.setShadows();
    for (const o of [...this.decor.children]) {
      this.decor.remove(o);
      disposeTree(o);
    }
    const tex = groundTexture(w);
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const edges = edgeTexture(w);
    this.snowTex = { map: tex, edges };
    this.lines = liftLines(w);
    this.ride = undefined;
    this.carriers = new LiftCarriers(this.lines);
    this.guns = new GunModels(w, this.aims, (x, y) => heightAt(w, x, y));
    this.blasters = blastersOf(w).map((b) => new BlasterModel(b, meshHeight(w, b.x, b.y, fine.step)));
    this.fixed = [
      ...blastersOf(w).map((b): Round => [b.x, b.y, BLASTER.round, 2.2]),
      // Un pylône arrête tout, même un skieur en l'air : il est haut comme son câble.
      ...this.lines.flatMap((l) => l.pylons.map((i): Round => [l.pts[i][0], l.pts[i][1], pylonRadius(l), Math.max(4, l.pts[i][2] - heightAt(w, l.pts[i][0], l.pts[i][1]))])),
      ...w.signs.map((s): Round => [s.x, s.y, 1]),
      ...w.parks.flatMap(gatePosts).map(([x, y]): Round => [x, y, 0.15]),
    ];
    this.solids = liftSolids(w, this.lines);
    this.placeObstacles();
    const trees = treeSpots(w, fine.trees);
    this.trunks = new RoundIndex(trees.map((t: Tree): [number, number, number] => [t.x, t.y, trunkRadius(t)]));
    this.fences = fenceSegments(w);
    this.decor.add(
      buildTerrain(w, snowMaterial(tex, edges, w, this.work), fine.step, fine.reach),
      buildTrees(w, trees, fine.treeShadow),
      buildLifts(w, this.lines, fine.step),
      buildBuildings(w, fine.step),
      buildFences(w, fine.step),
      buildSigns(w, fine.step),
      (this.parkModels = buildParkModels(w, fine.step)),
      (this.poles = buildPoles(w, fine.step, fine.poles)),
      this.guns.group,
      ...this.blasters.map((b) => b.root),
      this.carriers.group,
      streetLamps(w, this.lines),
    );
    this.setLight();
    if (this.around) this.decor.add(buildAround(w, this.around));
    if (this.sky) (this.sky.material as THREE.ShaderMaterial).uniforms.painted.value = this.around ? 0 : 1;
    this.resize();
  }

  private setupSky(): void {
    this.env = this.envs.day = skyReflection(this.renderer!);
    reflect(this.model.root, this.env);
    this.photos = new Portraits(this.renderer!, this.env);
    this.sky = makeSky();
    this.scene.add(this.sky);
    this.scene.fog = new THREE.FogExp2(HAZE, 0.000105);
    this.scene.add(this.soft);
    const sun = this.sun;
    // Soleil d'hiver, au sud-ouest, assez bas : les reliefs se lisent bien.
    sun.position.copy(SUN_DIR);
    // Ombres portées autour du skieur (la zone d'ombre le suit).
    sun.castShadow = true;
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 600;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.04;
    this.scene.add(sun, sun.target);
  }

  /**
   * Le jour, ou la nuit du mode damage : le ciel, la lune, la brume et les reflets changent, et la
   * dameuse allume ses projecteurs (moins nombreux sur un téléphone).
   */
  private setLight(): void {
    const r = this.renderer;
    if (!r || !this.sky) return;
    const id: LightId = this.grooming && this.settings.night ? 'night' : 'day';
    const c = LIGHT[id];
    const { quality } = this.settings;
    this.groom.light(id === 'day' ? 0 : coarse() || quality === 'light' ? 1 : quality === 'fine' ? 3 : 2, quality === 'fine' && !coarse());
    tintSky(this.sky, c, id === 'night');
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.set(c.haze);
    fog.density = c.fog;
    this.soft.color.set(c.above);
    this.soft.groundColor.set(c.below);
    this.soft.intensity = c.soft;
    this.sun.color.set(c.sun);
    this.sun.intensity = c.bright;
    this.spray.light = c.spray;
    this.work.night.value = id === 'night' ? 1 : 0;
    const lamps = this.decor.getObjectByName('lamps');
    if (lamps) lamps.visible = id === 'night';
    this.env = this.envs[id] ??= skyReflection(r, id === 'night' ? c : undefined);
    reflect(this.scene, this.env);
  }

  /** Finesse et étendue des ombres, selon le réglage. */
  private setShadows(): void {
    const { shadow: size, area } = this.fine;
    const sh = this.sun.shadow;
    if (sh.mapSize.x === size && sh.camera.right === area) return;
    sh.mapSize.set(size, size);
    sh.map?.dispose();
    sh.map = null;
    Object.assign(sh.camera, { left: -area, right: area, top: area, bottom: -area });
    sh.camera.updateProjectionMatrix();
  }

  private resize(): void {
    if (!this.renderer) return;
    const { clientWidth: wd, clientHeight: ht } = this.stage;
    if (!wd || !ht) return;
    this.renderer.setSize(wd, ht, false);
    this.camera.aspect = wd / ht;
    this.camera.updateProjectionMatrix();
  }

  private showLoading(msg: string): void {
    this.say(msg);
    this.hud.hidden = true;
    this.mini.hidden = this.hud.hidden;
    this.pads.hidden = true;
    this.menu.hidden = false;
    this.menu.replaceChildren(
      el('div', { class: 'game-card' }, el('h2', {}, icon('gamepad', 22), 'Jeu'), this.status),
    );
  }

  // ---------- Menu des départs ----------

  private openMenu(): void {
    this.paused = true;
    this.keys.clear();
    this.hud.hidden = !this.playing;
    this.mini.hidden = this.hud.hidden;
    this.pads.hidden = true;
    this.menu.hidden = false;
    this.saveProgress();
    const tabs = el('div', { class: 'game-tabs', role: 'tablist' });
    for (const [id, label] of [
      ['departs', 'Départs'],
      ['damage', 'Damage'],
      ['nivoculteur', 'Nivoculteur'],
      ['pisteur', 'Pisteur'],
      ['defis', 'Défis'],
      ['decouverte', 'Découverte'],
      ...(this.opts.map.write ? ([['carte', 'Carte']] as const) : []),
      ['tenue', 'Équipement'],
      ['reglages', 'Réglages'],
    ] as const) {
      const b = el('button', { type: 'button', role: 'tab', class: id === this.menuTab ? 'on' : '' }, label);
      b.addEventListener('click', () => {
        this.menuTab = id;
        this.openMenu();
      });
      tabs.append(b);
    }
    const resume = el('button', { type: 'button', class: 'primary' }, icon('play'), 'Continuer');
    resume.addEventListener('click', () => this.resume());
    const again = el('button', { type: 'button' }, icon('rotate-ccw'), 'Recommencer ce départ');
    again.addEventListener('click', () => this.restart());
    const body =
      this.menuTab === 'damage'
        ? this.groomTab()
        : this.menuTab === 'nivoculteur'
        ? this.snowTab()
        : this.menuTab === 'pisteur'
        ? this.patrolTab()
        : this.menuTab === 'defis'
        ? this.challengesTab()
        : this.menuTab === 'decouverte'
          ? this.discoveryTab()
          : this.menuTab === 'carte'
          ? this.mapTab()
          : this.menuTab === 'tenue'
            ? this.gearTab()
            : this.menuTab === 'reglages'
              ? el('div', {}, this.settingsPanel(() => this.openMenu()), el('div', { class: 'game-set' }, el('h3', {}, 'Touches et souris'), this.keysButton(() => this.openMenu(), 'tous'), coarse() ? el('p', { class: 'hint' }, 'Utile si un clavier ou une souris est branché.') : ''))
              : this.departuresTab();
    this.menu.replaceChildren(
      el(
        'div',
        { class: 'game-card' },
        el('h2', {}, icon('gamepad', 22), el('span', {}, 'Jeu', el('span', { class: 'game-motto' }, ' : découvre la station')), this.newsButton(() => this.openMenu())),
        this.playing ? el('div', { class: 'game-actions' }, resume, again) : '',
        tabs,
        body,
      ),
    );
    // Sur un téléphone, les onglets débordent : celui qui est ouvert reste visible.
    const [all, on] = [tabs, tabs.querySelector('.on')].map((e) => e?.getBoundingClientRect());
    if (all && on) tabs.scrollLeft = on.left - all.left - (all.width - on.width) / 2;
  }

  /** Les nouveautés : d'elles-mêmes à l'ouverture du jeu s'il y en a, ou par le bouton des menus. */
  private openNews(back: () => void): void {
    this.paused = true;
    this.keys.clear();
    this.pads.hidden = true;
    this.menu.hidden = false;
    const leave = (then: () => void) => {
      markRead();
      this.opts.newsRead?.();
      then();
    };
    const card = newsCard({
      fresh: unread(),
      close: () => leave(back),
      open: (mode) =>
        leave(() => {
          this.menuTab = mode === 'ski' ? 'departs' : mode;
          this.openMenu();
        }),
    });
    this.menu.replaceChildren(card);
  }

  private newsButton(back: () => void): HTMLElement {
    const n = unread().length;
    const b = el('button', { type: 'button', class: 'game-news-btn' }, icon('sparkles', 15), 'Nouveautés', n ? el('b', { 'aria-label': `${n} à lire` }, String(n)) : '');
    b.addEventListener('click', () => this.openNews(back));
    return b;
  }

  /** Le menu pause : reprendre, recommencer, changer de départ, et tous les réglages. */
  private openPause(): void {
    this.paused = true;
    this.field?.save();
    this.keys.clear();
    this.hud.hidden = false;
    this.mini.hidden = true;
    this.pads.hidden = true;
    this.menu.hidden = false;
    this.saveProgress();
    const act = (glyph: Parameters<typeof icon>[0], label: string, run: () => void, cls = '') => {
      const b = el('button', { type: 'button', class: cls }, icon(glyph), label);
      b.addEventListener('click', run);
      return b;
    };
    const card = el(
      'div',
      { class: 'game-card game-pause' },
      el('h2', {}, icon('pause', 22), 'Pause', this.newsButton(() => this.openPause())),
      el(
        'div',
        { class: 'game-actions' },
        act('play', 'Continuer', () => this.resume(), 'primary'),
        act('rotate-ccw', this.crew ? 'Repartir du départ' : 'Recommencer', () => this.restart()),
        this.crew ? '' : act('map-pin', 'Départ sur la carte', () => this.openMap(() => this.openPause())),
        act('menu', this.crew ? 'Changer de départ' : 'Autres départs', () => this.openMenu()),
        this.opts.map.write ? act('map', 'Modifier la carte', () => this.openEditor(() => this.openPause())) : '',
        this.grooming ? act('tractor', 'Damage', () => ((this.menuTab = 'damage'), this.openMenu())) : '',
        this.crew === this.snow ? act('snowflake', 'Nivoculteur', () => ((this.menuTab = 'nivoculteur'), this.openMenu())) : '',
        this.crew === this.patrol ? act('siren', 'Pisteur', () => ((this.menuTab = 'pisteur'), this.openMenu())) : '',
      ),
      this.keysPanel(),
      this.settingsPanel(() => this.openPause()),
    );
    const top = this.menu.querySelector('.game-pause')?.scrollTop ?? 0;
    this.menu.replaceChildren(card);
    card.scrollTop = top;
  }

  /** Les touches du clavier du mode en cours ; repliées sur un écran tactile sans clavier. */
  private keysOpen?: boolean;
  private keysPanel(): HTMLElement {
    const mode: KeyMode = this.grooming ? (this.groom.simple ? 'groomEasy' : 'groom') : this.crew === this.snow ? (this.snow.glides ? 'snowski' : 'sled') : this.crew ? (this.patrol.aiming ? 'blaster' : this.patrol.onFoot ? 'foot' : this.patrol.blasting ? 'footski' : this.patrol.glides ? 'aidski' : 'aid') : 'ski';
    const group = (g: ReturnType<typeof keyHelp>[number]) =>
      el(
        'div',
        { class: 'keys-group' },
        el('h4', {}, g.title),
        ...g.rows.map((r) =>
          el('p', {}, el('span', {}, r.what, r.note ? el('small', {}, r.note) : ''), el('span', { class: 'caps' }, ...(r.caps.length ? r.caps.flatMap((list, i) => [i ? el('i', {}, 'ou') : '', ...list.map((c) => el('kbd', {}, c.text))]) : [el('i', {}, 'sans touche')]))),
        ),
      );
    const open = this.keysOpen ?? (!coarse() || this.root.classList.contains('keyed'));
    const own = this.rules;
    const box = el(
      'details',
      { class: 'game-keys', ...(open ? { open: '' } : {}) },
      el('summary', {}, icon('keyboard', 18), 'Touches et souris'),
      this.keysButton(() => this.openPause(), own),
      el('div', { class: 'game-keys-list' }, ...keyHelp(mode, mine).map(group)),
    ) as HTMLDetailsElement;
    box.addEventListener('toggle', () => (this.keysOpen = box.open));
    return box;
  }

  private keysTab: KeyTab = 'tous';
  private keysButton(back: () => void, tab: KeyTab): HTMLElement {
    const b = el('button', { type: 'button', class: 'game-keys-btn' }, icon('sliders', 16), 'Changer les touches et la souris');
    b.addEventListener('click', () => {
      this.keysTab = tab;
      this.openKeys(back);
    });
    return b;
  }

  /** La fenêtre où le joueur choisit ses touches et ses boutons de souris. */
  private openKeys(back: () => void): void {
    this.paused = true;
    this.keys.clear();
    this.crew?.release();
    const row = (title: string, control: HTMLElement) => el('div', { class: 'keys-row' }, el('span', {}, title), control);
    this.menu.hidden = false;
    this.menu.replaceChildren(
      keysCard({
        tab: this.keysTab,
        seen: (tab) => (this.keysTab = tab),
        changed: () => refreshCaps(this.root),
        close: back,
        mouse: (redraw) => {
          const set = (change: Partial<GameSettings>) => {
            this.settings = { ...this.settings, ...change };
            saveSettings(this.settings);
            redraw();
          };
          return [
            row('Vitesse de la vue', seg(MICE, this.settings.mouse, (mouse) => set({ mouse }))),
            row('De haut en bas', seg({ no: { label: 'Normale' }, yes: { label: 'Inversée' } }, this.settings.flip ? 'yes' : 'no', (v) => set({ flip: v === 'yes' }))),
          ];
        },
      }),
    );
  }

  /** Les touches qui dirigent, dans une phrase. */
  private steers(): string {
    return mine.changed('left', 'right', 'go', 'back') ? (['left', 'right', 'go', 'back'] as const).map((id) => mine.cap(id) || '—').join(', ') : 'flèches ou ZQSD';
  }

  /** Caméra et réglages (menu pause et onglet Réglages). `redraw` : rouvre le même écran. */
  private settingsPanel(redraw: () => void): HTMLElement {
    const s = this.settings;
    const set = (change: Partial<GameSettings>, rebuild = false) => {
      this.settings = { ...this.settings, ...change };
      saveSettings(this.settings);
      if (rebuild) this.invalidate();
      else {
        this.resetCamera();
        redraw();
      }
    };
    const row = (title: string, control: HTMLElement, hint = '') => el('div', { class: 'game-set' }, el('h3', {}, title), control, hint ? el('p', { class: 'hint' }, hint) : '');
    const yesNo = { on: { label: 'Affiché' }, off: { label: 'Caché' } };
    return el(
      'div',
      { class: 'game-settings' },
      row('Caméra', seg(this.cameraNames(), s.camera, (camera) => set({ camera })), coarse() ? 'Le bouton caméra, en haut de l’écran, la change aussi en skiant.' : `${mine.cap('camera') ? `La touche ${mine.cap('camera')}` : 'Le bouton caméra'} la change aussi en jouant.`),
      this.field && !this.patrol.blasting ? row('Se déplacer', seg(MOUNTS, this.mount, (id) => this.changeMount(id) && redraw()), `${MOUNT_TIPS[this.trade][this.mount]}${coarse() || !mine.cap('swap') ? '' : ` En jouant, à l’arrêt : ${key('swap')}.`}`) : '',
      this.wheel ? '' : row('Taille du skieur', seg(SIZES, s.size, (size) => (this.model.resize(SIZES[size].scale), set({ size })))),
      this.crew && this.crew !== this.patrol ? '' : row('Clients sur les pistes', seg(CROWDS, s.clients, (clients) => (set({ clients }), this.openSlopes())), this.crew ? 'Ils s’écartent d’un secours balisé.' : `Les toucher rapporte ${CLIENT_POINTS} points chacun. Une chute remet les points à zéro.`),
      this.wheel ? '' : row('Virages', seg(TURNS, s.turns, (turns) => set({ turns }))),
      row('Pentes', seg(SLOPES, s.slopes, (slopes) => set({ slopes }, true)), 'Les altitudes affichées restent les vraies.'),
      row('Finesse du dessin', seg(QUALITIES, s.quality, (quality) => set({ quality }, true)), 'Si le jeu saccade ou si l’appareil chauffe, choisissez une finesse plus basse.'),
      this.grooming ? row('Conduite', seg(DRIVES, s.drive, (drive) => ((this.groom.simple = drive === 'simple'), set({ drive }))), DRIVES[s.drive].what) : '',
      this.grooming && s.drive === 'full' ? row('Fraise', seg(TILLERS, s.tiller, (tiller) => ((this.groom.freeTiller = tiller === 'free'), set({ tiller }))), TILLERS[s.tiller].what) : '',
      this.grooming ? row('Lumière', seg({ night: { label: 'Nuit' }, day: { label: 'Jour' } }, s.night ? 'night' : 'day', (v) => (set({ night: v === 'night' }), this.setLight())), 'La nuit, la dameuse allume ses projecteurs et son gyrophare, et les remontées sont à l’arrêt.') : '',
      row('Petit plan des pistes', seg(yesNo, s.map ? 'on' : 'off', (v) => set({ map: v === 'on' }))),
    );
  }

  /** Caméra suivante. */
  private nextCamera(): void {
    const ids = Object.keys(CAMERAS) as CameraId[];
    const camera = ids[(ids.indexOf(this.settings.camera) + 1) % ids.length];
    this.settings = { ...this.settings, camera };
    saveSettings(this.settings);
    this.resetCamera();
    this.toast(`Caméra : ${this.cameraNames()[camera].label.toLowerCase()}`);
  }

  /** Le nom des caméras : au volant, « Yeux du skieur » devient « Cabine ». */
  private cameraNames(): Record<CameraId, { label: string }> {
    const { wheel } = this;
    if (!wheel) return CAMERAS;
    return Object.fromEntries((Object.keys(CAMERAS) as CameraId[]).map((id) => [id, { label: wheel.cameraLabel(id) }])) as Record<CameraId, { label: string }>;
  }

  private resetCamera(): void {
    if (!this.playing || this.ride) return;
    if (this.wheel) this.wheel.placeCamera(true);
    else if (this.skier) this.placeCamera(true);
  }

  // ---------- Damage ----------

  /** Les snowparks refaits, tels qu'enregistrés. */
  private parkEdits: ParkEdits = {};

  /** Un snowpark a changé : la glisse, le dessin et le petit plan le suivent. */
  private parksChanged(save: boolean): void {
    const w = this.world;
    if (!w) return;
    this.park = new ParkGround(w.parks, (x, y) => heightAt(w, x, y));
    this.basePlan = undefined;
    if (this.parkModels) {
      this.decor.remove(this.parkModels);
      disposeTree(this.parkModels);
    }
    this.parkModels = buildParkModels(w, this.fine.step);
    reflect(this.parkModels, this.env);
    this.decor.add(this.parkModels);
    this.foldGates();
    if (!save) return;
    this.parkEdits = { ...this.parkEdits, ...Object.fromEntries(w.parks.map((p) => [p.name, specsOf(w.frame, p)])) };
    this.opts.snowparks.write(this.parkEdits);
  }

  /** Les portiques des snowparks sont repliés pendant le damage : la dameuse passe librement. */
  private foldGates(): void {
    const gates = this.parkModels?.getObjectByName('gates');
    if (gates) gates.visible = !this.grooming;
  }

  private groomStart(): Departure | undefined {
    return depot(this.deps);
  }

  /** Quitte les skis pour prendre le volant. */
  private drive(crew: GroomMode | SnowMode | PatrolMode, at: { x: number; y: number; heading?: number; label: string }): void {
    if (!this.world) return;
    if (this.crew !== crew) this.stopCrew();
    this.ride = undefined;
    this.nearLift = -1;
    this.root.classList.remove('riding');
    this.skipBtn.hidden = true;
    this.chrono = undefined;
    this.chronoEl.hidden = true;
    this.flag.visible = false;
    this.run = undefined;
    this.endCombo();
    this.trickEl.hidden = true;
    this.tracks.clear();
    this.film.clear();
    this.updateFilm();
    this.skier = undefined;
    this.boardBtn.hidden = true;
    this.crew = crew;
    if (this.onDuty !== (crew === this.patrol)) this.dress();
    this.foldGates();
    this.root.classList.add('grooming');
    this.root.classList.remove('fell');
    this.hudKey = '';
    this.setLight();
    crew.enter(at);
    this.playing = true;
    this.resume();
  }

  private startGroom(at: { x: number; y: number; heading?: number; label: string }): void {
    const simple = (this.groom.simple = this.settings.drive === 'simple');
    this.groom.freeTiller = this.settings.tiller === 'free';
    this.drive(this.groom, at);
    const how = coarse()
      ? `Poussez le curseur de droite pour avancer : il tient la vitesse.${simple ? '' : ' Touchez Lame pour pousser la neige.'}`
      : simple
        ? `Pour conduire : ${this.steers()}, ou le curseur de droite, qui tient la vitesse. La lame et la fraise se règlent seules.`
        : `${mine.say('blade')} : lame. ${key('tiller')} : fraise. ${key('rope')} : treuil. À droite, le curseur tient la vitesse. Échap : toutes les touches.`;
    this.toast(`Dameuse en haut de ${at.label}. ${how}`);
  }

  /** Rend la dameuse ou la motoneige (on repart à ski) : le travail attend son retour. */
  private stopCrew(): void {
    if (!this.crew) return;
    const was = this.crew;
    this.crew = undefined;
    this.growMap(false);
    this.foldGates();
    was.leave();
    this.setLight();
    this.tracks.clear();
    // On rend aussi ses skis.
    this.ride = undefined;
    this.skier = undefined;
    this.boardBtn.hidden = this.skipBtn.hidden = true;
    this.root.classList.remove('grooming', 'gliding', 'riding');
    this.free = false;
    this.hudKey = '';
    if (this.onDuty) this.dress();
  }

  private groomTab(): HTMLElement {
    const start = this.groomStart();
    const t = coarse();
    const did = this.groom.summary();
    const go = el('button', { type: 'button', class: 'primary' }, icon('tractor'), start ? `Prendre la dameuse en haut de ${start.label}` : 'Aucun départ sur le plan');
    go.toggleAttribute('disabled', !start);
    go.addEventListener('click', () => start && this.startGroom(start));
    const again = el('button', { type: 'button' }, icon('moon'), 'Nouvelle nuit');
    again.addEventListener('click', () => {
      if (!confirm('Commencer une nouvelle nuit ? Les tas des canons et les creux reviennent, et les pistes sont à damer de nouveau.')) return;
      this.groom.freshNight();
      this.openMenu();
    });
    const undo = el('button', { type: 'button' }, icon('undo'), 'Remettre les snowparks d’origine');
    undo.addEventListener('click', () => {
      if (!confirm('Effacer vos bosses et vos box déplacés, et remettre les snowparks d’origine ?')) return;
      this.parkEdits = {};
      this.opts.snowparks.write({});
      this.invalidate();
    });
    const others = this.deps.filter((d) => d !== start && d.type !== 'piste');
    const { drive } = this.settings;
    const ways = seg(DRIVES, drive, (id) => {
      this.settings = { ...this.settings, drive: id };
      saveSettings(this.settings);
      if (this.grooming) this.groom.simple = id === 'simple';
      this.openMenu();
    });
    const row = (what: string, how: string) => el('li', {}, el('b', {}, what), el('span', {}, how));
    const k = (id: ActId) => key(id, true);
    const look = `${mine.cap('look') || 'Souris'} tenu sur l’image : tourner la vue.`;
    const common = [
      row('Conduire', t ? 'à gauche, tourner : la machine pivote sur place. Un doigt sur l’image tourne la vue.' : `${this.steers()} ; elle pivote sur place. ${look}`),
      row('Vitesse', `le curseur de droite reste où on le met, et la machine tient cette vitesse : vers le haut elle avance, vers le bas elle recule, Stop l’arrête. − et + la règlent au dixième de km/h.${t ? '' : ` Au clavier : Maj avec ${key('go')} ou ${key('back')} ; freiner l’arrête.`}`),
    ];
    const easy = [
      ...common,
      row('Damer', `passez sur les tas, puis sur toute la piste. ${t ? 'Le bouton Damer' : key('blade')} relève tout, pour rouler sans toucher la neige.`),
      row('Tas', 'le message en haut de l’écran dit où est le prochain ; les points orange du petit plan les montrent tous.'),
      row('Radar', `${t ? 'touchez Radar' : k('radar')} : la neige en trop en orange et rouge, les creux en bleu.`),
      row('Treuil', 'le bouton apparaît près d’un poteau orange. Il aide dans les murs les plus raides.'),
      row('Canons', 'un canon heurté tombe et casse, dans tous les modes ; le nivoculteur devra le relever.'),
    ];
    const full = [
      ...common,
      row('Lame', t ? 'touchez Lame pour la baisser ou la lever ; Lame + et Lame − règlent sa hauteur.' : mine.changed('blade', 'up', 'down') ? `${mine.say('blade')} : la poser ou la relever. ${k('up')} et ${k('down')} : sa hauteur.` : 'au pavé numérique : 0 la pose ou la relève, 8 et 2 (ou la molette) règlent sa hauteur. Sans pavé : Espace, U et J.'),
      row('Réglages', t ? 'touchez Réglages : des curseurs pour orienter la lame, la gaver (penchée devant, elle mord ; derrière, elle glisse) et ouvrir ou fermer ses oreilles.' : `${k('angleLeft')} et ${k('angleRight')} orientent la lame ; ${k('bite')} et ${k('glide')} règlent son gavage (penchée devant, elle mord ; derrière, elle glisse) ; ${k('leftOpen')} et ${k('leftShut')} ouvrent et ferment l’oreille gauche, ${k('rightOpen')} et ${k('rightShut')} la droite ; ${k('straight')} remet la lame droite. Les touches sont écrites en bas de l’écran (les lettres, si vous vous servez des lettres) ; ${k('set')} ajoute un dessin et des curseurs.`),
      row('Fraise', `${t ? 'touchez Fraise' : k('tiller')} : baissée, elle lisse et couche la neige en marche avant.`),
      row('Flaps', `${t ? 'touchez Réglages, puis « replier » ou « sortir »' : mine.say('flaps')} : les volets de chaque côté de la fraise élargissent la bande damée. Ils se replient tout seuls contre un obstacle.`),
      row('Treuil', `${t ? 'touchez Treuil' : k('rope')}, machine arrêtée, à moins de 30 m d’un poteau orange : pour tenir et remonter les fortes pentes. ${this.world?.anchors.length ? `Les ${this.world.anchors.length} ancrages de votre plan sont là, avec leur numéro.` : 'Pour avoir vos vrais ancrages, importez leur KMZ dans l’Éditeur (bouton Importer).'}`),
      row('Nuit', 'la machine éclaire la piste avec ses projecteurs. Pour damer de jour : menu pause, Lumière.'),
      row('Canons', 'un canon heurté tombe et casse, dans tous les modes ; le nivoculteur devra le relever.'),
      row('Radar', `${t ? 'touchez Radar' : k('radar')} : la neige en trop en orange et rouge, les creux en bleu, avec les volumes.`),
      row('Snowpark', `${t ? 'touchez Snowpark' : k('park')}, dans sa zone : casser une bosse, en former une nouvelle, déplacer un box.`),
    ];
    return el(
      'div',
      {},
      el('p', { class: 'hint' }, 'La nuit, les canons ont laissé des tas de neige et les skieurs ont creusé les pistes. Au volant d’une dameuse de 520 ch à treuil, étalez les tas, comblez les creux et fraisez les pistes. À ski, les tas disparaissent ; vos changements dans les snowparks, eux, restent.'),
      el('div', { class: 'game-set' }, el('h3', {}, 'Conduite'), ways, el('p', { class: 'hint' }, DRIVES[drive].what)),
      el('div', { class: 'game-actions' }, go, did ? again : '', Object.keys(this.parkEdits).length ? undo : ''),
      did
        ? el(
            'div',
            { class: 'groom-done' },
            el('p', { class: 'game-big' }, `${(did.area / 10000).toFixed(1).replace('.', ',')} ha damés`, el('b', {}, ` · ${did.piles} tas étalé${did.piles > 1 ? 's' : ''} sur ${did.allPiles} · ${did.hollows} creux comblé${did.hollows > 1 ? 's' : ''} sur ${did.allHollows}`)),
            did.done.length ? el('p', { class: 'hint' }, `Pistes prêtes : ${did.done.join(', ')}.`) : '',
          )
        : '',
      el('ul', { class: 'groom-help' }, ...(drive === 'simple' ? easy : full)),
      others.length ? el('h3', {}, 'Emmener la dameuse en haut de…') : '',
      others.length
        ? el(
            'div',
            { class: 'game-deps' },
            ...others.map((d) => {
              const b = el('button', { type: 'button', class: 'game-dep' }, el('i', { class: 'game-dot', style: `background:${d.type === 'lift' ? '#3b3f45' : pisteColor(d.kind)}` }), el('span', {}, d.label), el('small', {}, `${Math.round(d.alt)} m`));
              b.addEventListener('click', () => this.startGroom(d));
              return b;
            }),
          )
        : '',
    );
  }

  // ---------- Nivoculteur ----------

  /** Les obstacles : les canons (sauf celui qu'on tire), et tout le reste. */
  private placeObstacles(skip = -1): void {
    this.posts = new RoundIndex([...this.world!.cannons.flatMap((c, n) => (n === skip ? [] : gunRounds(c, n))), ...this.fixed]);
  }

  /** Un canon a été déplacé, orienté, ou a fait de la neige : tous les modes le retrouvent ainsi. */
  private gunsChanged(save: boolean, skip?: number): void {
    const w = this.world;
    if (!w) return;
    this.placeObstacles(skip);
    this.basePlan = undefined;
    if (save) this.opts.guns.write(editsOf(w));
  }

  /** Une machine renverse un canon : il reste couché dans tous les modes, jusqu'à ce que le nivoculteur le relève. */
  private knock(n: number, dir: number, skip?: number): void {
    this.world!.cannons[n].down = Math.atan2(Math.sin(dir), Math.cos(dir));
    this.guns!.fall(n);
    this.gunsChanged(true, skip);
  }

  /** Les canons qui tombent : la neige gicle là où ils s'écrasent. */
  private dropGuns(w: World, dt: number): void {
    for (const n of this.guns!.update(dt)) {
      const c = w.cannons[n];
      if (c.down === undefined) continue;
      const [sx, sy] = [Math.sin(c.down), Math.cos(c.down)];
      for (const d of isFan(c) ? (c.moved ? [1.4, 2.8] : [2, 3.4, 4.4]) : [3, 5, 7]) this.spray.emit(16, c.x + sx * d, c.y + sy * d, this.snowAt(w, c.x + sx * d, c.y + sy * d), sx * 1.5, sy * 1.5, 1.8);
    }
  }

  private snowNotes(): { level: Level; best: Partial<Record<Level, Best>>; glide: boolean } {
    try {
      const v = JSON.parse(localStorage.getItem(snowKey(this.opts.stationId())) ?? '{}') as { level?: Level; best?: Partial<Record<Level, Best>>; glide?: boolean };
      return { level: v.level === 'pro' ? 'pro' : 'debutant', best: v.best ?? {}, glide: v.glide === true };
    } catch {
      return { level: 'debutant', best: {}, glide: false };
    }
  }
  private noteSnow(change: Partial<ReturnType<GameView['snowNotes']>>): void {
    localStorage.setItem(snowKey(this.opts.stationId()), JSON.stringify({ ...this.snowNotes(), ...change }));
  }

  /** Combien de canons sont couchés sur la neige. */
  private fallen(): number {
    return this.world?.cannons.filter((c) => c.down !== undefined).length ?? 0;
  }

  private startSnow(at: { x: number; y: number; heading?: number; label: string }): void {
    const { level, glide } = this.snowNotes();
    this.snow.difficulty = level;
    this.snow.mount(glide);
    this.drive(this.snow, at);
    const down = this.fallen();
    this.toast(`${MOUNTS[this.mount].go} : ${at.label}. ${down ? `${down > 1 ? `${down} canons sont renversés` : 'Un canon est renversé'}, à relever. ` : ''}${coarse() ? 'Suivez la flèche rouge jusqu’à la panne.' : 'La flèche rouge mène à la panne. E : agir. P : ordinateur.'}`);
  }

  /** Le métier dont on règle le transport : celui en cours, ou celui de l'onglet ouvert. */
  private get trade(): 'nivoculteur' | 'pisteur' {
    return this.crew === this.patrol || (!this.field && this.menuTab === 'pisteur') ? 'pisteur' : 'nivoculteur';
  }
  /** Motoneige, skis ou snowboard : le choix du joueur, gardé dans l'appareil pour chaque métier. */
  private get mount(): Mount {
    const glide = this.field ? this.field.glides : this.trade === 'pisteur' ? this.patrolNotes().glide : this.snowNotes().glide;
    return !glide ? 'moto' : this.look.board ? 'snow' : 'skis';
  }

  private setMount(id: Mount): void {
    const { trade, field } = this;
    if (field && this.ride) this.arrive();
    if (trade === 'pisteur') this.notePatrol({ glide: id !== 'moto' });
    else this.noteSnow({ glide: id !== 'moto' });
    if (id !== 'moto' && this.look.board !== (id === 'snow')) this.wear({ board: id === 'snow' });
    (field ?? (trade === 'pisteur' ? this.patrol : this.snow)).mount(id !== 'moto');
  }

  /** Depuis un menu : change, sauf si une victime ou du matériel l'empêche. */
  private changeMount(id: Mount): boolean {
    const why = this.field && !this.ride ? this.field.stuck : '';
    if (why) this.toast(why);
    else this.setMount(id);
    return true;
  }

  /** Au suivant, sans quitter la montagne. */
  private swapMount(): void {
    const why = this.ride ? 'Attendez d’être en haut de la remontée.' : this.field?.stuck;
    if (why) return this.toast(why);
    const ids = Object.keys(MOUNTS) as Mount[];
    this.setMount(ids[(ids.indexOf(this.mount) + 1) % ids.length]);
    const { go } = MOUNTS[this.mount];
    const aid = this.trade === 'pisteur';
    this.toast(this.field?.glides ? `${go} : ${aid ? 'vous pouvez tirer une barquette' : 'descendez jusqu’aux pannes'}, prenez les remontées pour monter.` : `${go} : elle monte partout et tire ${aid ? 'le traîneau' : 'les canons'}.`);
  }

  /** On chausse ses skis ici ; sans endroit, on les enlève. */
  private glide(at?: { x: number; y: number; heading: number }): void {
    const w = this.world;
    this.ride = undefined;
    this.nearLift = -1;
    this.boardBtn.hidden = this.skipBtn.hidden = this.trickEl.hidden = true;
    this.root.classList.remove('riding', 'fell');
    this.film.clear();
    this.tracks.lift();
    this.endCombo();
    this.airTime = 0;
    this.hudKey = '';
    this.run = undefined;
    this.skier = undefined;
    if (!at || !w) return;
    this.model.setSeated(false);
    this.model.reset();
    this.skier = startSkier(at.x, at.y, at.heading, this.land(w));
    this.run = { time: 0, dist: 0, maxSpeed: 0 };
    this.backHeld = false;
    this.steer = 0;
    this.placeCamera(true);
  }

  /** Les commandes à l'écran suivent : celles du ski, ou celles de la machine (et de la marche, dans une salle). */
  private free = false;
  private syncControls(): void {
    const free = !!this.field?.skiing;
    if (free === this.free) return;
    this.free = free;
    this.root.classList.toggle('gliding', free);
    this.pads.hidden = !coarse() || !!this.ride || !!this.wheel;
    this.boardBtn.hidden = true;
    this.nearLift = -1;
    this.keys.clear();
    this.steer = 0;
    if (free) this.placeCamera(true);
  }

  /** Le sol de la glisse. Pour le nivoculteur, les tas de neige des canons comptent aussi. */
  private land(w: World): Ground {
    const g = groundOf(w);
    const { field } = this;
    return field ? { ...g, height: (x, y, z) => g.height(x, y, z) + field.heap(x, y) } : g;
  }

  /** Les étoiles d'une journée, et son résumé. */
  private dayResult(r: Report): HTMLElement {
    const mean = r.times.length ? r.times.reduce((a, b) => a + b, 0) / r.times.length : 0;
    const time = mean < 60 ? `${Math.round(mean)} s` : `${Math.floor(mean / 60)} min ${String(Math.round(mean % 60)).padStart(2, '0')}`;
    const row = (what: string, value: string) => el('p', {}, el('span', {}, what), el('b', {}, value));
    return el(
      'div',
      { class: 'groom-done nivo-done' },
      el('p', { class: 'nivo-stars', role: 'img', 'aria-label': `${r.stars} étoile${r.stars > 1 ? 's' : ''} sur 3` }, ...[1, 2, 3].map((k) => el('i', { class: k <= r.stars ? 'on' : '' }, icon('star', 30)))),
      ...r.goals.map((g) => row(g.piste, g.made >= g.target ? 'enneigée' : `${Math.round((g.made / g.target) * 100)} % de la neige demandée`)),
      row('Pannes réparées', `${r.times.length}${r.open ? ` · ${r.open} encore là` : ''}`),
      r.lifted ? row('Canons relevés', String(r.lifted)) : '',
      r.times.length ? row('Temps moyen', time) : '',
      r.level === 'pro' ? row('Mauvaises réparations', String(r.errors)) : '',
      row('Neige produite', `${Math.round(r.snow).toLocaleString('fr')} m³`),
      row('Sur les pistes', `${Math.round(r.snow ? (r.useful / r.snow) * 100 : 100)} %`),
    );
  }

  /** Fin du poste : le bilan. */
  private dayDone(r: Report): void {
    const notes = this.snowNotes();
    const old = notes.best[r.level];
    const mine: Best = { stars: r.stars, fixed: r.times.length, snow: Math.round(r.snow) };
    const record = !old || mine.stars > old.stars || (mine.stars === old.stars && mine.fixed > old.fixed);
    if (record) this.noteSnow({ best: { ...notes.best, [r.level]: mine } });
    this.openPause();
    const act = (glyph: Parameters<typeof icon>[0], label: string, run: () => void, cls = '') => {
      const b = el('button', { type: 'button', class: cls }, icon(glyph), label);
      b.addEventListener('click', run);
      return b;
    };
    this.menu.replaceChildren(
      el(
        'div',
        { class: 'game-card' },
        el('h2', {}, icon('snowflake', 22), 'Fin du poste'),
        el('p', { class: 'hint' }, `15 h : la relève arrive.${record && old ? ' C’est votre meilleure journée !' : ''} Vos canons et leurs tas de neige restent en place : à la dameuse, vous pourrez les étaler.`),
        this.dayResult(r),
        el(
          'div',
          { class: 'game-actions' },
          act('snowflake', 'Nouvelle journée', () => (this.snow.freshDay(), this.snow.restart(), this.resume()), 'primary'),
          act('play', 'Rester encore', () => this.resume()),
          act('menu', 'Menu', () => ((this.menuTab = 'nivoculteur'), this.openMenu())),
        ),
      ),
    );
  }

  private snowTab(): HTMLElement {
    const w = this.world;
    const doors = w ? plantDoors(w) : [];
    const { level, best } = this.snowNotes();
    const t = coarse();
    const day = this.snow.summary;
    const top = this.groomStart();
    const front = (d: (typeof doors)[number]) => ({ x: d.x + Math.sin(d.out) * 7, y: d.y + Math.cos(d.out) * 7, heading: d.out, label: d.name });
    const home = doors[0] ? front(doors[0]) : top;
    const guns = w?.cannons.length ?? 0;
    const go = el('button', { type: 'button', class: 'primary' }, icon('snowflake'), !guns ? 'Aucun canon sur le plan' : day && !day.over ? `Reprendre la journée (${clockText(day.min)})` : 'Commencer la journée');
    go.toggleAttribute('disabled', !home || !guns);
    go.addEventListener('click', () => {
      if (!home) return;
      if (day?.over) this.snow.freshDay();
      if (this.crew === this.snow && day && !day.over) this.resume();
      else this.startSnow(home);
    });
    const again = el('button', { type: 'button' }, icon('rotate-ccw'), 'Nouvelle journée');
    again.addEventListener('click', () => {
      if (!home || !confirm('Commencer une nouvelle journée ? Les tas de neige sont étalés ; vos canons restent où vous les avez mis.')) return;
      this.snow.freshDay();
      this.startSnow(home);
    });
    const changed = !!w && Object.keys(editsOf(w)).length > 0;
    const undo = el('button', { type: 'button' }, icon('undo'), 'Remettre les canons d’origine');
    undo.addEventListener('click', () => {
      if (!confirm('Remettre tous les canons debout, à leur place et dans leur sens d’origine, et effacer leurs tas de neige ?')) return;
      this.stopCrew();
      this.playing = false;
      this.opts.guns.write({});
      this.invalidate();
    });
    const levels: Record<Level, { label: string; what: string }> = {
      debutant: { label: 'Débutant', what: 'Les canons règlent seuls leur ouverture sur le froid. L’alarme dit ce qui ne va pas : allez au canon et gardez le bouton appuyé pour réparer.' },
      pro: { label: 'Pro', what: 'À vous de régler l’ouverture de chaque canon selon le froid : trop ouvert, il fait de la neige humide, puis de la glace. L’alarme ne dit pas tout : regardez les signes sur place, choisissez la bonne réparation. Une erreur fait perdre du temps. Certaines pannes se réarment depuis l’ordinateur.' },
    };
    const seg = el(
      'div',
      { class: 'game-seg' },
      ...(Object.keys(levels) as Level[]).map((id) => {
        const b = el('button', { type: 'button', class: id === level ? 'on' : '', 'aria-pressed': String(id === level) }, levels[id].label);
        b.addEventListener('click', () => {
          this.noteSnow({ level: id });
          this.snow.difficulty = id;
          this.openMenu();
        });
        return b;
      }),
    );
    const { mount } = this;
    const ways = el(
      'div',
      { class: 'game-seg' },
      ...(Object.keys(MOUNTS) as Mount[]).map((id) => {
        const b = el('button', { type: 'button', class: id === mount ? 'on' : '', 'aria-pressed': String(id === mount) }, MOUNTS[id].label);
        b.addEventListener('click', () => id !== mount && this.changeMount(id) && this.openMenu());
        return b;
      }),
    );
    const row = (what: string, how: string) => el('li', {}, el('b', {}, what), el('span', {}, how));
    const record = best[level];
    const others = this.deps.filter((d) => d.type !== 'piste');
    const depButton = (label: string, small: string, color: string, run: () => void) => {
      const b = el('button', { type: 'button', class: 'game-dep' }, el('i', { class: 'game-dot', style: `background:${color}` }), el('span', {}, label), el('small', {}, small));
      b.addEventListener('click', run);
      return b;
    };
    return el(
      'div',
      {},
      el('p', { class: 'hint' }, 'De 7 h à 15 h, vous faites la neige des pistes demandées. Allumez les bons canons, suivez le froid pour les ouvrir ou les arrêter, et tournez-les quand le vent change : seule compte la neige qui tombe sur la piste. Et quand un canon ou une pompe tombe en panne, allez réparer, en motoneige, à skis ou en snowboard.'),
      el('div', { class: 'game-set' }, el('h3', {}, 'Se déplacer'), ways, el('p', { class: 'hint' }, MOUNT_TIPS.nivoculteur[mount])),
      el('div', { class: 'game-set' }, el('h3', {}, 'Difficulté'), seg, el('p', { class: 'hint' }, levels[level].what)),
      el('div', { class: 'game-actions' }, go, day && !day.over ? again : '', changed ? undo : ''),
      this.fallen() ? el('p', { class: 'game-note' }, this.fallen() > 1 ? `${this.fallen()} canons ont été renversés par une machine : allez les relever et les réparer.` : 'Un canon a été renversé par une machine : allez le relever et le réparer.') : '',
      day ? el('h3', {}, day.over ? 'Votre dernière journée' : 'Jusqu’ici') : '',
      day ? this.dayResult(day) : '',
      record ? el('p', { class: 'hint' }, `Meilleure journée en ${levels[level].label} : ${record.stars} étoile${record.stars > 1 ? 's' : ''}, ${record.fixed} panne${record.fixed > 1 ? 's' : ''} réparée${record.fixed > 1 ? 's' : ''}, ${record.snow.toLocaleString('fr')} m³ de neige.`) : '',
      el(
        'ul',
        { class: 'groom-help' },
        mount === 'moto'
          ? row('Conduire', t ? 'à gauche : le guidon ; à droite : les gaz et le frein (gardé à l’arrêt, il recule). Un doigt sur l’image tourne la vue.' : `${this.steers()}. ${mine.cap('look') || 'Souris'} tenu sur l’image : tourner la vue.`)
          : row('Glisser', `${t ? 'les mêmes boutons qu’en ski libre' : `les mêmes touches qu’en ski libre (${this.steers()}, ${key('jump')} pour sauter)`}, avec les figures et le retour en arrière. En bas d’une remontée, ${t ? 'touchez « Monter »' : key('lift')} pour la prendre.`),
        row('Changer', `${t ? 'le bouton aux deux flèches' : key('swap')}, à l’arrêt : motoneige, skis, snowboard.`),
        row('Enneiger', `les pistes du jour et leur neige sont en haut à gauche. ${t ? 'Ordinateur' : key('pc')} : allumer tous les canons d’une piste, et voir le froid et le vent des prochaines heures.`),
        row('Trouver', `la flèche mène à ce qu’il y a à faire : rouge, une panne ; orange, un canon à tourner ou trop ouvert. ${t ? 'À faire' : key('next')} : passer au suivant.`),
        row('Agir', `${t ? 'arrêtez-vous tout près d’un canon : ses boutons apparaissent.' : `${key('act')}, arrêté tout près d’un canon : l’allumer, ou le réparer. ${key('aim')} : l’orienter (${key('turnLeft')} et ${key('turnRight')}, ${key('raise')} et ${key('lower')}).`} Un rond au sol montre où tombe la neige, poussée par le vent : vert, elle est sur la piste.`),
        row('Ouvrir', `1, 2 ou 3 couronnes (ou petit, moyen, grand débit) : plus il fait froid, plus on ouvre. ${t ? 'Ses boutons sont' : 'Touches 1, 2 et 3,'} devant le canon${t ? '' : ', et 0 pour laisser faire l’automate en Débutant'} ; l’ordinateur règle toute une piste d’un coup.`),
        row('Canons renversés', `une dameuse ou une motoneige qui heurte un canon le couche et le casse, dans tous les modes. Il devient une mission : allez le relever (${t ? 'bouton tenu' : `${key('act')} tenu`}), puis réparez ce qui a cassé.`),
        row('Déplacer', `${t ? '« Déplacer », devant le canon : il suit votre doigt' : `${key('list')}, devant le canon : il suit la souris`} avec son regard, vu d’en haut. Un rond vert : il peut se poser là ; ${t ? '« Poser ici » le pose' : 'un clic le pose, la molette le tourne'}. Plus loin, en motoneige : ${t ? '« Accrocher »' : key('tow')}, roulez, et recommencez pour le poser.`),
        row('Ordinateur', `${t ? 'touchez Ordinateur' : key('pc')} : toute l’installation, avec l’eau, l’air, les machines et les alarmes.`),
        doors.length ? row('Salles des machines', `${doors.length > 1 ? 'les deux salles sont' : 'la salle est'} sur le plan (carré bleu) : arrêtez-vous devant la porte et entrez à pied. Les pompes et les compresseurs aussi tombent en panne.`) : '',
      ),
      others.length || doors.length ? el('h3', {}, 'Partir de…') : '',
      el(
        'div',
        { class: 'game-deps' },
        ...doors.map((d) => depButton(d.name, `${Math.round(trueAltitude(w!, heightAt(w!, d.x, d.y)))} m`, '#0b4f86', () => this.startSnow(front(d)))),
        ...others.map((d) => depButton(d.label, `${Math.round(d.alt)} m`, d.type === 'lift' ? '#3b3f45' : pisteColor(d.kind), () => this.startSnow({ ...d, label: `en haut de ${d.label}` }))),
      ),
    );
  }

  // ---------- Pisteur secouriste ----------

  private patrolNotes(): { level: Level; glide: boolean; mission: Mission; means: Means; gun: string; best: Record<string, number> } {
    try {
      const v = JSON.parse(localStorage.getItem(patrolKey(this.opts.stationId())) ?? '{}') as Partial<ReturnType<GameView['patrolNotes']>>;
      return { level: v.level === 'pro' ? 'pro' : 'debutant', glide: v.glide !== false, mission: v.mission && v.mission in MISSIONS ? v.mission : 'secours', means: v.means === 'canon' ? 'canon' : 'charge', gun: typeof v.gun === 'string' ? v.gun : '', best: v.best ?? {} };
    } catch {
      return { level: 'debutant', glide: true, mission: 'secours', means: 'charge', gun: '', best: {} };
    }
  }
  private notePatrol(change: Partial<ReturnType<GameView['patrolNotes']>>): void {
    localStorage.setItem(patrolKey(this.opts.stationId()), JSON.stringify({ ...this.patrolNotes(), ...change }));
  }

  /** Le canon avalancheur choisi pour le PIDA ; rien si l'on y va à la charge. */
  private patrolGun(mission: Mission): Blaster | undefined {
    const { means, gun } = this.patrolNotes();
    if (mission === 'secours' || means !== 'canon') return undefined;
    const list = this.patrol.guns;
    return (list.find((g) => g.gun.key === gun && g.reach) ?? list.find((g) => g.reach) ?? list[0])?.gun;
  }

  private startPatrol(mission: Mission, at = this.patrol.startOf(mission, this.patrolGun(mission))): void {
    if (!at) return;
    const { level, glide } = this.patrolNotes();
    const gun = this.patrolGun(mission);
    this.patrol.difficulty = level;
    this.patrol.plan(mission, gun ? 'canon' : 'charge', gun);
    this.patrol.mount(glide);
    this.drive(this.patrol, at);
    if (this.patrol.open && this.crowd && this.patrol.s) this.crowd.fill(this.patrol.s);
    this.toast(mission === 'secours' ? `Vous êtes de garde : ${at.label}. La radio va appeler.` : gun ? 'Vous êtes au canon avalancheur. Observez la première pente aux jumelles.' : `À pied sur ${at.label}, ${this.look.board ? 'le snowboard' : 'les skis'} sur le dos${coarse() || !mine.cap('swap') ? '' : ` (${key('swap')} : chausser)`}. La flèche mène aux points de tir.`);
  }

  private stars(n: number): HTMLElement {
    return el('p', { class: 'nivo-stars', role: 'img', 'aria-label': `${n} étoile${n > 1 ? 's' : ''} sur 3` }, ...[1, 2, 3].map((k) => el('i', { class: k <= n ? 'on' : '' }, icon('star', 30))));
  }

  /** Une fenêtre de bilan : le jeu attend derrière. */
  private report(glyph: Parameters<typeof icon>[0], title: string, text: string, body: HTMLElement, acts: [glyph: Parameters<typeof icon>[0], label: string, run: () => void][]): void {
    this.openPause();
    this.menu.replaceChildren(
      el(
        'div',
        { class: 'game-card' },
        el('h2', {}, icon(glyph, 22), title),
        el('p', { class: 'hint' }, text),
        body,
        el(
          'div',
          { class: 'game-actions' },
          ...acts.map(([g, label, run], i) => {
            const b = el('button', { type: 'button', class: i ? '' : 'primary' }, icon(g), label);
            b.addEventListener('click', run);
            return b;
          }),
        ),
      ),
    );
  }

  /** La victime est au poste : la note du secours. */
  private rescueDone(r: Rescue, note: RescueNote, left: number): void {
    const body = el(
      'div',
      { class: 'groom-done nivo-done aid-done' },
      this.stars(note.stars),
      ...note.lines.map((l) => el('p', { class: l.got < l.of * 0.6 ? 'low' : '' }, el('span', {}, l.label, l.note ? el('small', {}, l.note) : ''), el('b', {}, `${l.got} / ${l.of}`))),
      el('p', { class: 'total' }, el('span', {}, 'Total'), el('b', {}, `${note.total} / 100`)),
    );
    this.report('heart-pulse', 'Secours terminé', `${r.injury.name}, piste ${r.piste || 'sans nom'}.`, body, [
      left ? ['play', `Continuer : encore ${left} secours`, () => this.resume()] : ['check', 'Voir le bilan', () => this.patrol.end()],
      ['menu', 'Menu', () => ((this.menuTab = 'pisteur'), this.openMenu())],
    ]);
  }

  /** La mission est finie : son bilan, et le record. */
  private missionDone(d: PatrolDay): void {
    const id = `${d.mission}:${d.level}${d.round?.lost === undefined ? '' : ':canon'}`;
    const { best } = this.patrolNotes();
    const record = d.stars > (best[id] ?? -1);
    if (record) this.notePatrol({ best: { ...best, [id]: d.stars } });
    const row = (what: string, value: string) => el('p', {}, el('span', {}, what), el('b', {}, value));
    const n = d.round;
    const few = (k: number, one: string, many = `${one}s`) => `${k} ${k > 1 ? many : one}`;
    const body = el(
      'div',
      { class: 'groom-done nivo-done aid-done' },
      this.stars(d.stars),
      ...(n
        ? [
            row('Points bien jugés', `${n.good} sur ${n.all}`),
            n.missed ? row('Plaques laissées au-dessus d’une piste', String(n.missed)) : '',
            n.wasted ? row(n.lost === undefined ? 'Charges pour rien' : 'Flèches pour rien', String(n.wasted)) : '',
            n.lost ? row('Flèches à côté', String(n.lost)) : '',
            row('Temps du PIDA', formatTime(n.t)),
          ]
        : []),
      ...d.rescues.map((r) => row(`${r.name}, ${r.piste || 'sans nom'}`, few(r.note.stars, 'étoile'))),
    );
    const text = `${d.mission === 'pida' ? (n?.missed ? 'Le domaine ouvre, mais une plaque menace encore.' : 'Les pistes peuvent ouvrir.') : 'La garde est finie.'}${record && best[id] !== undefined ? ' C’est votre meilleur résultat !' : ''}`;
    this.report(MISSIONS[d.mission].glyph, { secours: 'Bilan des secours', pida: 'Bilan du PIDA', journee: 'Bilan de la journée' }[d.mission], text, body, [
      ['rotate-ccw', 'Recommencer', () => this.startPatrol(d.mission)],
      ['menu', 'Menu', () => ((this.menuTab = 'pisteur'), this.openMenu())],
    ]);
  }

  private patrolTab(): HTMLElement {
    const w = this.world;
    const { level, mission, means, best } = this.patrolNotes();
    const t = coarse();
    const on = this.crew === this.patrol ? this.patrol.current : undefined;
    const gun = w && this.patrolGun(mission);
    const far = mission !== 'secours' && means === 'canon';
    const at = w && (!far || gun) && this.patrol.startOf(mission, gun);
    const guns = far ? this.patrol.guns : [];
    const posts = this.patrol.stations;
    const go = el('button', { type: 'button', class: 'primary' }, icon(MISSIONS[mission].glyph), on === mission ? 'Reprendre la mission' : at ? 'Commencer' : mission === 'secours' ? 'Aucun poste de secours' : gun ? 'Ce canon n’atteint aucune plaque' : far ? 'Aucun canon avalancheur' : 'Aucune pente à sécuriser');
    go.toggleAttribute('disabled', !at);
    go.addEventListener('click', () => (on === mission ? this.resume() : this.startPatrol(mission)));
    const again = el('button', { type: 'button' }, icon('rotate-ccw'), 'Nouvelle mission');
    again.addEventListener('click', () => this.startPatrol(mission));
    const levels: Record<Level, { label: string; what: string }> = {
      debutant: { label: 'Débutant', what: 'Le bilan dit ce qu’a la victime et le matériel qu’il faut. Sur la crête, le jeu dit quelles plaques menacent.' },
      pro: { label: 'Pro', what: 'À vous d’examiner la victime, de comprendre, et de choisir le matériel et l’évacuation. Sur la crête, à vous de juger la neige.' },
    };
    const set = (title: string, control: HTMLElement, hint: string) => el('div', { class: 'game-set' }, el('h3', {}, title), control, el('p', { class: 'hint' }, hint));
    const row = (what: string, how: string) => el('li', {}, el('b', {}, what), el('span', {}, how));
    const { mount } = this;
    const record = best[`${mission}:${level}${far ? ':canon' : ''}`];
    return el(
      'div',
      {},
      el('p', { class: 'hint' }, 'Vous êtes pisteur secouriste : sécuriser la montagne le matin, puis porter secours sur les pistes. Un jeu, pas une formation aux premiers secours.'),
      set('Mission', seg(MISSIONS, mission, (id) => (this.notePatrol({ mission: id }), this.openMenu())), MISSIONS[mission].what),
      mission === 'secours' ? '' : set('PIDA', seg(MEANS, means, (id) => (this.notePatrol({ means: id }), this.openMenu())), `${MEANS[means].what}${far && this.opts.map.write ? ' On le place dans l’Éditeur de carte du jeu (onglet Carte).' : ''}`),
      guns.length > 1 ? set('Quel canon ?', seg(Object.fromEntries(guns.map((g) => [g.gun.key, { label: blasterName(g.gun) }])), gun?.key ?? '', (id) => (this.notePatrol({ gun: id }), this.openMenu())), `Il atteint ${guns.find((g) => g.gun === gun)?.reach ?? 0} point(s) de tir.`) : '',
      // Au PIDA, pas de choix : on y va à pied ou à skis.
      mission === 'pida' ? '' : set('Se déplacer', seg(MOUNTS, mount, (id) => void (this.changeMount(id) && this.openMenu())), MOUNT_TIPS.pisteur[mount]),
      set('Difficulté', seg(levels, level, (id) => {
        this.notePatrol({ level: id });
        this.patrol.difficulty = id;
        this.openMenu();
      }), levels[level].what),
      el('div', { class: 'game-actions' }, go, on === mission ? again : ''),
      record === undefined ? '' : el('p', { class: 'hint' }, `Votre meilleur résultat : ${record} étoile${record > 1 ? 's' : ''} sur 3.`),
      el(
        'ul',
        { class: 'groom-help' },
        ...(!far ? [] : [
          row('Observer', `${t ? 'gardez le bouton appuyé' : `${key('act')} tenu`} : aux jumelles, on voit la pente, le vent de la nuit et la neige soufflée.`),
          row('Pointer', `${t ? 'glissez le doigt sur l’image, ou les boutons, pour tourner et lever le tube' : `${this.steers()}, ou la souris, pour tourner et lever le tube ; la molette règle au dixième de degré`}. ${level === 'pro' ? 'La fiche de tir ne compte pas le vent : corrigez, et réglez la pression.' : 'Amenez le rond sur la plaque : il devient vert.'}`),
          row('Tirer', 'demandez la zone par radio, et tirez quand elle est vide. Les flèches sont comptées. Si la neige tient, on laisse.'),
        ]),
        ...(mission === 'secours' || far ? [] : [
          row('Aller d’un point à l’autre', `à pied, les skis sur le dos, ou à skis : ${t ? 'le bouton Chausser' : key('swap')}. ${t ? 'À pied, à gauche : tourner ; à droite : avancer, reculer.' : `À pied : ${this.steers()}.`}`),
          row('Observer', `la flèche mène aux points de tir de la crête. ${t ? 'Gardez le bouton appuyé' : `${key('act')} tenu`} pour observer : la pente, le vent de la nuit, la neige soufflée.`),
          row('Décider', 'une plaque au-dessus d’une piste se déclenche ; si la neige tient, on laisse. Les charges sont comptées.'),
          row('Déclencher', 'posez la charge, éloignez-vous sur la crête, demandez la zone par radio, et tirez quand elle est vide.'),
        ]),
        ...(mission === 'pida' ? [] : [
          row('Arriver', `la flèche rouge mène à la victime. Arrêtez-vous tout près : ${t ? 'les boutons apparaissent' : `${key('act')} fait le geste proposé`}.`),
          row('Protéger, examiner', 'deux skis en croix au-dessus, pour que les clients s’écartent, puis le bilan.'),
          row('Conditionner', `attelle, collier, matelas coquille… selon la blessure.${t ? '' : ` ${key('list')} : passer du bilan au matériel, puis à l’évacuation.`}`),
          row('Évacuer', 'barquette tirée à skis, traîneau derrière la motoneige, hélicoptère si le vent le permet, ou à skis, accompagné. Le matériel se prend au poste, ou se demande par radio.'),
          row('Descendre', 'en douceur, sans à-coup, jusqu’au poste de secours : la victime sent tout.'),
          row('Barquette', `${t ? 'le bouton Matériel' : key('tow')} la prend ou la pose. Elle monte sur les télésièges et dans les télécabines, pas au téléski.`),
        ]),
      ),
      mission === 'secours' && posts.length > 1 ? el('h3', {}, 'Prendre la garde à…') : '',
      mission === 'secours' && posts.length > 1
        ? el(
            'div',
            { class: 'game-deps' },
            ...posts.map((p) => {
              const b = el('button', { type: 'button', class: 'game-dep' }, el('i', { class: 'game-dot', style: 'background:#0b8a53' }), el('span', {}, p.name), el('small', {}, `${Math.round(trueAltitude(w!, heightAt(w!, p.x, p.y)))} m`));
              b.addEventListener('click', () => this.startPatrol('secours', this.patrol.outside(p)));
              return b;
            }),
          )
        : '',
    );
  }

  private departuresTab(): HTMLElement {
    const list = (type: Departure['type']) =>
      this.deps
        .filter((d) => d.type === type)
        .map((d) => {
          const b = el(
            'button',
            { type: 'button', class: 'game-dep' },
            el('i', { class: 'game-dot', style: `background:${type === 'lift' ? '#3b3f45' : pisteColor(d.kind)}` }),
            el('span', {}, d.label),
            el('small', {}, `${Math.round(d.alt)} m`),
          );
          b.addEventListener('click', () => this.go(d));
          return b;
        });
    const parks = list('park');
    const lifts = list('lift');
    const pistes = list('piste');
    const both = (id: ActId) => mine.say(id) || '(sans touche)';
    const help = coarse()
      ? `À gauche : tourner. À droite : accélérer, freiner, et sauter (tenir pour s’élancer, lâcher pour sauter). Dès que le skieur est en l’air, les boutons changent : Vrille pour tourner sur soi, Salto avant ou arrière (avec une vrille : un cork), et les neuf boutons des figures s’affichent ; tenez-en un, glissez le doigt pour en changer. Touchez le petit plan pour ouvrir la carte et placer le départ. Tenez « Rembobiner » pour revenir en arrière (jusqu’à ${FILM} secondes). Le bouton pause ouvre les réglages et le choix de la caméra. Au départ d’une remontée, touchez « Monter ».`
      : `${both('left')} et ${both('right')} pour tourner, ${both('go')} pour accélérer (pousser, puis se mettre en boule), ${both('back')} pour freiner, ${both('jump')} pour sauter (tenir pour s’élancer, lâcher pour sauter). ${both('rewind')}, tenu, pour rembobiner (jusqu’à ${FILM} secondes). ${both('lift')} pour prendre une remontée, ${both('map')} pour ouvrir la carte et placer le départ, ${both('camera')} pour changer de caméra, Échap pour la pause. Une manette marche aussi, et toutes ces touches se changent dans Réglages.`;
    return el(
      'div',
      {},
      el(
        'p',
        { class: 'hint' },
        'Descends sur le vrai relief, entre les vraies bordures des pistes. Ski libre partout : le hors-piste est permis (la poudreuse et la forêt freinent un peu).',
      ),
      this.world ? el('h3', {}, 'Partir de n’importe où') : '',
      this.world ? this.mapStarts(this.world) : '',
      this.world && !this.zones
        ? el(
            'p',
            { class: 'game-note' },
            'Le plan n’a pas encore les zones des pistes : les pistes sont des bandes autour de leur tracé. ',
            'Pour avoir les vraies bordures et la neige damée, importez le KMZ des pistes dans l’Éditeur (bouton Importer).',
          )
        : '',
      parks.length ? el('h3', {}, 'Snowpark : kicks et box') : '',
      parks.length ? el('div', { class: 'game-deps' }, ...parks) : '',
      lifts.length ? el('h3', {}, 'Partir du haut d’une remontée') : '',
      lifts.length ? el('div', { class: 'game-deps' }, ...lifts) : '',
      pistes.length ? el('h3', {}, 'Partir du haut d’une piste') : '',
      pistes.length ? el('div', { class: 'game-deps' }, ...pistes) : '',
      !lifts.length && !pistes.length ? el('p', { class: 'hint' }, 'Aucune piste ni remontée sur le plan : ajoutez-en dans l’Éditeur.') : '',
      el('p', { class: 'hint game-help' }, help),
      this.trickHelp(),
    );
  }

  /** Le petit guide du freestyle. */
  private trickHelp(): HTMLElement {
    const t = coarse();
    const board = this.look.board;
    const row = (what: string, how: string) => el('li', {}, el('b', {}, what), el('span', {}, how));
    return el(
      'details',
      { class: 'game-tricks' },
      el('summary', {}, 'Freestyle : toutes les figures'),
      el(
        'ul',
        {},
        row('180, 360, 540…', t ? 'Vrille (à gauche de l’écran), en l’air' : `${key('left')} ou ${key('right')} en l’air`),
        row('Salto avant / arrière', t ? 'les boutons Salto, en l’air' : `${key('go')} ou ${key('back')} en l’air`),
        row('Rodeo, misty, cork', 'vrille et salto en même temps'),
        ...(board ? BOARD_GRABS : SKI_GRABS).map((g, i) => {
          const name = grabName(g, board);
          return row(name.charAt(0).toUpperCase() + name.slice(1), `${t ? 'son bouton, en l’air' : `touche ${i + 1}`} : ${grabHow(g, board)}`);
        }),
        row('Kick (snowpark)', 'filer droit sur la rampe ; tenir Sauter jusqu’au bord donne plus d’élan'),
        row('Box (snowpark)', `le prendre par sa rampe, bien en face ; dessus, ${t ? 'Travers' : `${key('left')} ou ${key('right')}`} met les skis en travers`),
        row('Switch', 'un 180 (ou 540) fait continuer en marche arrière ; repartir d’un saut ainsi rapporte plus'),
        row('Clients', `en toucher un rapporte ${CLIENT_POINTS} points ; une chute remet tous les points à zéro`),
        row('Série', `une nouvelle figure (ou un client touché) dans les ${COMBO_TIME} secondes multiplie les points (jusqu’à 4 fois)`),
      ),
      el(
        'p',
        { class: 'hint' },
        'Le saut suit la pente : c’est sur un kick du snowpark, une bosse ou une rupture de pente, bien lancé, qu’on reste le plus longtemps en l’air. Tourner déjà en lâchant le saut lance la vrille. ',
        t ? 'On peut aussi tenir le bouton Figure et glisser le doigt. ' : `Les figures se prennent aussi avec ${key('jump')} (en l’air) et une direction, ou avec le stick droit d’une manette. `,
        'Lâchez tout avant la réception : le skieur finit de s’aligner et tend les jambes.',
      ),
    );
  }

  // ---------- La carte des départs ----------

  /** Le plan vu de dessus (relief, pistes, forêts) et le même avec remontées et bâtiments, peints une fois. */
  private planImage?: PlanImage;
  private basePlan?: HTMLCanvasElement;
  private ground(w: World): PlanImage {
    if (this.planImage?.w !== w) this.planImage = groundImage(w);
    return this.planImage;
  }
  private mapBase(w: World): HTMLCanvasElement {
    return (this.basePlan ??= wholePlan(this.ground(w), this.lines));
  }

  /** Le point de départ posé sur la carte, gardé dans l'appareil (longitude, latitude). */
  private ownStart(w: World): [number, number] | undefined {
    try {
      const at: unknown = JSON.parse(localStorage.getItem(startKey(this.opts.stationId())) ?? 'null');
      if (!Array.isArray(at) || at.length !== 2 || !at.every((v) => Number.isFinite(v))) return undefined;
      const [x, y] = w.frame.toLocal(at[0] as number, at[1] as number);
      return groundOf(w).inside(x, y) ? this.freeAt(w, x, y) : undefined;
    } catch {
      return undefined;
    }
  }

  /** La place libre la plus proche : ni dans un arbre, ni contre un pylône, ni dans une gare, ni sur un module du snowpark. */
  private freeAt(w: World, x: number, y: number): [number, number] {
    return freePlace(w, x, y, (px, py) => this.solids.inside(px, py, 1.5) || !!this.posts.hit(px, py, 2) || !!this.trunks.hit(px, py, 1.2) || w.parks.some((p) => p.modules.some((m) => onModule(m, px, py, 2))));
  }

  /** On part face à la place libre : jamais le nez contre un mur, un canon ou un pylône. */
  private freeWay(w: World, x: number, y: number, heading: number): number {
    return freeHeading(x, y, heading, (px, py) => !!buildingAt(w, px, py) || !!this.solids.push(px, py, 0.5) || !!this.posts.hit(px, py, 0.5));
  }

  /** La carte en plein écran ; `back` : où l'on revient en la fermant. */
  private map?: BigMap;
  private get onMap(): boolean {
    return !!this.map?.root.isConnected && !this.menu.hidden;
  }
  private openMap(back: () => void, near?: [number, number]): void {
    const w = this.world;
    if (!w) return;
    this.paused = true;
    this.keys.clear();
    this.hud.hidden = this.mini.hidden = this.pads.hidden = true;
    const ground = groundOf(w);
    const map = new StartMap({
      world: w,
      ground: this.ground(w),
      lifts: this.lines,
      who: this.playing ? (this.crew ? this.crew.s : this.skier) : undefined,
      point: this.ownStart(w),
      free: (x, y) => this.freeAt(w, x, y),
      heading: (x, y) => downhill(ground, x, y, 8),
      placed: ([x, y]) => localStorage.setItem(startKey(this.opts.stationId()), JSON.stringify(w.frame.toLngLat(x, y).map((v) => +v.toFixed(7)))),
      go: (s) => this.goSpot(s),
      close: back,
      touch: coarse(),
    });
    this.showMap(map, near);
  }
  private showMap(map: BigMap, near?: [number, number]): void {
    this.map = map;
    this.menu.hidden = false;
    this.menu.replaceChildren(map.root);
    map.start(near);
  }

  // ---------- La carte du jeu ----------

  /** L'éditeur de carte est ouvert. */
  private get editing(): boolean {
    return this.map instanceof MapEditor && this.map.root.isConnected;
  }
  /** Où aller une fois le domaine refait. */
  private visit?: [number, number];
  /** Les retouches à l'ouverture de l'éditeur. */
  private before = '';
  private keptEdits(): string {
    return JSON.stringify(this.opts.map.read() ?? {});
  }
  private shutEditor(): void {
    if (this.map instanceof MapEditor) this.map.dispose();
    this.map = undefined;
    if (this.keptEdits() !== this.before) this.stale = true;
  }

  /** Le relief du domaine sans aucun dévers réglé, en vraies altitudes : l'éditeur y pose les siens. */
  private natural(w: World): Float32Array {
    const plain: World = { ...w, h: this.raw ? this.raw.slice() : w.h.map((z) => trueAltitude(w, z)), relief: 1, banks: [] };
    if (this.raw) groomRelief(plain);
    return plain.h;
  }

  private openEditor(back: () => void, near?: [number, number], tool?: MapTool): void {
    const w = this.world;
    const source = this.opts.source();
    const { write } = this.opts.map;
    if (!w || !source || !write) return;
    this.paused = true;
    this.keys.clear();
    this.hud.hidden = this.mini.hidden = this.pads.hidden = true;
    this.field?.save();
    const who = this.playing ? (this.crew ? this.crew.s : this.skier) : undefined;
    this.before = this.keptEdits();
    const leave = (then: () => void) => {
      this.shutEditor();
      if (!this.stale) return then();
      this.showLoading('Le domaine se refait avec vos changements…');
      this.invalidate();
    };
    const map = new MapEditor({
      world: w,
      ground: this.ground(w),
      lifts: this.lines,
      who,
      touch: coarse(),
      source,
      edits: parseMap(this.opts.map.read()),
      guns: parseGuns(this.opts.guns.read()),
      tool,
      natural: () => this.natural(w),
      save: (e) => write(keptMap(e)),
      close: () => leave(back),
      visit: (x, y) => {
        this.visit = [x, y];
        leave(() => {
          this.visit = undefined;
          this.goSpot(spotAt(w, x, y));
        });
      },
    });
    this.showMap(map, near ?? (who ? [who.x, who.y] : undefined));
  }

  /** L'onglet Carte : ce qu'on peut refaire, et ce qui l'a été. */
  private mapTab(): HTMLElement {
    const w = this.world;
    const edits = parseMap(this.opts.map.read());
    const toMenu = () => this.openMenu();
    const open = el('button', { type: 'button', class: 'primary' }, icon('map'), 'Modifier la carte');
    open.toggleAttribute('disabled', !w);
    open.addEventListener('click', () => this.openEditor(toMenu));
    const undo = el('button', { type: 'button' }, icon('undo'), 'Remettre la carte d’origine');
    undo.addEventListener('click', () => {
      if (!confirm('Effacer toutes vos retouches de la carte (plats, pistes, canons, ancrages et avalancheurs) et revenir au plan ?')) return;
      this.opts.map.write?.({});
      this.showLoading('Le domaine se refait…');
      this.invalidate();
    });
    const row = (what: string, how: string) => el('li', {}, el('b', {}, what), el('span', {}, how));
    const told = toldMap(edits);
    return el(
      'div',
      {},
      el('p', {}, 'Refaites le domaine du jeu comme vous le voulez. Le plan de l’Éditeur, lui, ne change pas.'),
      el('div', { class: 'game-actions' }, open, isEdited(edits) ? undo : ''),
      told ? el('p', { class: 'hint' }, `Déjà retouché : ${told}.`) : '',
      w ? this.mapPicture(w, 'Modifier la carte ici', [], (x, y) => this.openEditor(toMenu, [x, y])) : '',
      el(
        'ul',
        { class: 'groom-help' },
        row('Plats', 'mettre une zone à plat, ou régler celui d’une gare : taille, pente gardée, hauteur, talus.'),
        row('Pistes', 'changer le tracé, allonger ou raccourcir, élargir ou rétrécir, régler le dévers (toute la piste, un endroit ou au pinceau, avec une vue 3D). Les jalons et la neige damée suivent.'),
        row('Canons', 'les déplacer, les tourner, en ajouter (perche ou ventilateur), en enlever. Une flèche montre où tombe leur neige.'),
        row('Ancrages', 'déplacer, ajouter ou enlever les points où la dameuse accroche son treuil.'),
        row('Avalancheur', 'placer le canon avalancheur d’où le pisteur tire le PIDA. Les pentes qu’il atteint passent au vert.'),
      ),
      el('p', { class: 'hint' }, 'Tout s’enregistre au fur et à mesure, pour tous les modes. Les autres joueurs jouent sur cette carte ; seuls les comptes qui ont accès à toute l’application peuvent la modifier.'),
    );
  }

  private goSpot(s: Spot): void {
    this.go({ label: s.name, type: 'piste', kind: '', x: s.x, y: s.y, alt: s.alt });
  }

  /** En haut de l'onglet Départs : le dernier point posé, et le plan à toucher. */
  private mapStarts(w: World): HTMLElement {
    const own = this.ownStart(w);
    const place = el('button', { type: 'button', class: 'primary' }, icon('map-pin'), 'Placer mon départ sur la carte');
    const toMenu = () => this.openMenu();
    place.addEventListener('click', () => this.openMap(toMenu));
    const again: HTMLElement[] = [];
    if (own) {
      const s = spotAt(w, ...own);
      const b = el('button', { type: 'button' }, icon('play'), `Repartir de mon point : ${s.name}, ${Math.round(s.alt)} m`);
      b.addEventListener('click', () => this.goSpot(s));
      again.push(b);
    }
    return el('div', {}, el('div', { class: 'game-actions' }, place, ...again), this.mapPicture(w, 'Placer le départ ici', own ? [[...own, '#1f6fd1']] : [], (x, y) => this.openMap(toMenu, [x, y])));
  }

  /** Le plan du domaine dans un menu, avec l'endroit où l'on est ; `pick` : on l'a touché là (m). */
  private mapPicture(w: World, tip: string, dots: [x: number, y: number, color: string][], pick: (x: number, y: number) => void): HTMLElement {
    const base = this.mapBase(w);
    const canvas = el('canvas', { class: 'game-map', width: String(base.width), height: String(base.height), title: tip }) as HTMLCanvasElement;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(base, 0, 0);
      const who = this.playing ? (this.crew ? this.crew.s : this.skier) : undefined;
      for (const [x, y, color] of [...(who ? [[who.x, who.y, '#d62828'] as const] : []), ...dots]) {
        ctx.fillStyle = color;
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(((x - w.west) / (w.cols * w.cell)) * base.width, ((w.north - y) / (w.rows * w.cell)) * base.height, 8, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fill();
      }
    }
    canvas.addEventListener('click', (e) => {
      const r = canvas.getBoundingClientRect();
      // Sans le bord de l'image, qui n'en fait pas partie.
      const fx = (e.clientX - r.left - canvas.clientLeft) / canvas.clientWidth;
      const fy = (e.clientY - r.top - canvas.clientTop) / canvas.clientHeight;
      pick(w.west + fx * w.cols * w.cell, w.north - fy * w.rows * w.cell);
    });
    return canvas;
  }

  /** Le petit plan des pistes en jeu : autour du skieur (ou tout le domaine si on l'agrandit). */
  private mini = el('canvas', { class: 'game-minimap', 'aria-label': 'Plan des pistes (toucher pour l’agrandir)', 'data-tip': 'Ouvrir la carte et placer le départ', 'data-act': 'map' }) as HTMLCanvasElement;
  private miniBig = false;
  private miniClock = 0;
  private growMap(big: boolean): void {
    this.miniBig = big;
    this.mini.classList.toggle('big', big);
    if (this.world && this.crew?.s) this.drawMinimap(this.world, this.crew.s, 0, true);
  }
  private drawMinimap(w: World, s: { x: number; y: number; heading: number }, dt: number, force = false): void {
    this.miniClock += dt;
    if (!force && this.miniClock < 0.15) return;
    this.miniClock = 0;
    const c = this.mini;
    const ratio = Math.min(2, devicePixelRatio || 1);
    const cssW = c.clientWidth || 150;
    const cssH = c.clientHeight || 150;
    if (c.width !== Math.round(cssW * ratio) || c.height !== Math.round(cssH * ratio)) {
      c.width = Math.round(cssW * ratio);
      c.height = Math.round(cssH * ratio);
    }
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const base = this.mapBase(w);
    const { scale } = this.ground(w);
    const W = c.width;
    const H = c.height;
    ctx.fillStyle = '#e9eef5';
    ctx.fillRect(0, 0, W, H);
    const sx = ((s.x - w.west) / w.cell) * scale;
    const sy = ((w.north - s.y) / w.cell) * scale;
    // Échelle : en petit, environ 1,4 km de large autour du skieur ; en grand, tout le domaine.
    const k = this.miniBig ? Math.min(W / base.width, H / base.height) : W / ((1400 / w.cell) * scale);
    const ox = this.miniBig ? (W - base.width * k) / 2 : W / 2 - sx * k;
    const oy = this.miniBig ? (H - base.height * k) / 2 : H / 2 - sy * k;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(base, ox, oy, base.width * k, base.height * k);
    if (this.crew) {
      const to = (x: number, y: number): [number, number] => [ox + ((x - w.west) / w.cell) * scale * k, oy + ((w.north - y) / w.cell) * scale * k];
      this.crew.drawMap(ctx, to, ratio, [ox, oy, w.cols * scale * k, w.rows * scale * k]);
    }
    if (this.crowd && !this.crew) {
      // Les clients : de petits points orange.
      ctx.fillStyle = '#ff7a00';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = ratio;
      for (const o of this.crowd.clients) {
        if (!o.on) continue;
        ctx.beginPath();
        ctx.arc(ox + ((o.x - w.west) / w.cell) * scale * k, oy + ((w.north - o.y) / w.cell) * scale * k, 2.6 * ratio, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fill();
      }
    }
    // Le skieur (ou la machine) : une flèche rouge dans sa direction.
    const px = ox + sx * k;
    const py = oy + sy * k;
    const r = 7 * ratio;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(s.heading);
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.3);
    ctx.lineTo(r * 0.85, r);
    ctx.lineTo(0, r * 0.45);
    ctx.lineTo(-r * 0.85, r);
    ctx.closePath();
    ctx.fillStyle = '#d62828';
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2 * ratio;
    ctx.stroke();
    ctx.fill();
    ctx.restore();
    // Le nord.
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(W - 18 * ratio, 4 * ratio, 14 * ratio, 16 * ratio);
    ctx.fillStyle = '#1d2a44';
    ctx.font = `bold ${11 * ratio}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('N', W - 11 * ratio, 16 * ratio);
  }

  private challengesTab(): HTMLElement {
    const rows = this.chList.map((c) => {
      const best = this.progress.best[c.key];
      const medal = best !== undefined ? medalFor(best, c) : '';
      const b = el(
        'button',
        { type: 'button', class: 'game-dep game-ch' },
        el('i', { class: 'game-dot', style: `background:${pisteColor(c.kind)}` }),
        el('span', {}, c.name, el('small', {}, ` · ${Math.round(c.drop)} m de dénivelé`)),
        el(
          'small',
          { class: `game-medal ${medal}`, title: `Or : ${formatTime(c.medals[0])} · argent : ${formatTime(c.medals[1])} · bronze : ${formatTime(c.medals[2])}` },
          best !== undefined ? `${formatTime(best)}${medal ? ` · ${medal}` : ''}` : `or : ${formatTime(c.medals[0])}`,
        ),
      );
      b.addEventListener('click', () => this.startChallenge(c));
      return b;
    });
    return el(
      'div',
      {},
      el(
        'p',
        { class: 'hint' },
        'Descends une piste du haut jusqu’en bas le plus vite possible. Le chrono part dès que tu bouges et s’arrête à l’arrivée (le drapeau en bas de la piste). Médailles d’or, d’argent et de bronze selon ton temps.',
      ),
      rows.length ? el('div', { class: 'game-deps game-chs' }, ...rows) : el('p', { class: 'hint' }, 'Aucune piste nommée assez longue sur le plan.'),
    );
  }

  private discoveryTab(): HTMLElement {
    const p = this.progress;
    const found = new Set(p.found);
    const n = this.allPistes.filter((x) => found.has(x.key)).length;
    const total = this.allPistes.length;
    const pct = total ? Math.round((n / total) * 100) : 0;
    const bar = el('div', { class: 'game-bar' }, el('i', { style: `width:${pct}%` }));
    const list = this.allPistes
      .slice()
      .sort((a, b) => Number(found.has(b.key)) - Number(found.has(a.key)) || a.name.localeCompare(b.name, 'fr'))
      .map((x) =>
        el(
          'li',
          { class: found.has(x.key) ? 'on' : '' },
          el('i', { class: 'game-dot', style: `background:${pisteColor(x.kind)}` }),
          el('span', {}, x.name),
          found.has(x.key) ? icon('check', 14) : '',
        ),
      );
    const stats = statsOf(p, this.allPistes, this.chList);
    const ach = ACHIEVEMENTS.map((a) =>
      el('li', { class: p.done.includes(a.id) ? 'on' : '' }, p.done.includes(a.id) ? icon('star', 14) : el('i', { class: 'game-star-off' }), el('span', {}, a.label)),
    );
    const reset = el('button', { type: 'button' }, icon('trash'), 'Tout effacer');
    reset.addEventListener('click', () => {
      if (!confirm('Effacer les pistes découvertes, les meilleurs temps et les exploits de cette station ?')) return;
      this.progress = parseProgress(null);
      this.discovery = new Discovery(new Set());
      this.saveProgress(true);
      this.openMenu();
    });
    return el(
      'div',
      {},
      el('p', { class: 'game-big' }, `${n} piste${n > 1 ? 's' : ''} découverte${n > 1 ? 's' : ''} sur ${total}`, el('b', {}, ` · ${pct} % du domaine`)),
      bar,
      el(
        'p',
        { class: 'hint' },
        `Une piste est découverte quand on y a skié une centaine de mètres. Distance skiée : ${formatDistance(p.distance)} · vitesse la plus haute : ${Math.round(
          stats.maxSpeed * 3.6,
        )} km/h · plus long saut : ${p.maxAir.toFixed(1).replace('.', ',')} s · clients touchés : ${p.clients} · record sans chuter : ${formatPoints(p.bestScore)}.`,
      ),
      el('h3', {}, 'Exploits'),
      el('ul', { class: 'game-list game-ach' }, ...ach),
      el('h3', {}, 'Pistes'),
      el('ul', { class: 'game-list' }, ...list),
      el('div', { class: 'game-actions' }, reset),
    );
  }

  /** L'équipement : skis ou planche, des personnages tout prêts, et chaque pièce de la tenue. */
  private gearTab(): HTMLElement {
    const look = this.look;
    const now = personaOf(look);
    const seg = <T>(label: string, all: [T, string][], on: T, pick: (v: T) => void) => {
      const box = el('div', { class: 'game-seg', role: 'group', 'aria-label': label });
      for (const [v, text] of all) {
        const b = el('button', { type: 'button', class: v === on ? 'on' : '', 'aria-pressed': String(v === on) }, text);
        b.addEventListener('click', () => pick(v));
        box.append(b);
      }
      return box;
    };
    const part = (label: string, ...c: HTMLElement[]) => el('div', { class: 'game-wear-row' }, el('span', {}, label), ...c);
    const row = (key: 'jacket' | 'pants' | 'helmet' | 'skis' | 'accent', label: string) => {
      const dots = SWATCHES.map((c) => {
        const b = el('button', { type: 'button', class: look[key] === c ? 'on' : '', style: `background:${c}`, 'aria-label': `${label} ${c}` });
        b.addEventListener('click', () => this.setLook({ [key]: c }));
        return b;
      });
      // N'importe quelle autre couleur.
      const any = el('input', { type: 'color', value: look[key], 'aria-label': `${label} : autre couleur`, title: 'Autre couleur', class: SWATCHES.includes(look[key]) ? '' : 'on' });
      any.addEventListener('change', () => this.setLook({ [key]: any.value }));
      return el('div', { class: 'game-swatch-row' }, el('span', {}, label), el('div', { class: 'game-swatches' }, ...dots, any));
    };
    const pick = el('select', { 'aria-label': 'Coupe de la tenue' }, ...Object.entries(CUTS).map(([id, c]) => el('option', { value: id, ...(id === look.cut ? { selected: '' } : {}) }, c.label)));
    pick.addEventListener('change', () => this.setLook({ cut: pick.value as SkierLook['cut'] }));
    const skins = SKINS.map((k, i) => {
      const b = el('button', { type: 'button', class: look.skin === i ? 'on' : '', style: `background:${k.skin}`, 'aria-label': `Peau ${i + 1}` });
      b.addEventListener('click', () => this.setLook({ skin: i }));
      return b;
    });
    const cards = PERSONAS.map((p) => {
      const b = el('button', { type: 'button', class: `game-persona${p === now ? ' on' : ''}`, 'aria-pressed': String(p === now) }, el('span', {}, p.name));
      const photo = this.photos?.small({ ...p.look, board: look.board, skin: look.skin }, 150, 190);
      if (photo) b.prepend(photo);
      b.addEventListener('click', () => this.setLook(p.look));
      return b;
    });
    return el(
      'div',
      { class: 'game-wear' },
      el('div', { class: 'game-wear-side' }, this.bigPhoto(), seg('Matériel', [[false, 'Skis'], [true, 'Snowboard']], look.board, (board) => this.setLook({ board }))),
      el(
        'div',
        {},
        el('h3', {}, 'Personnage'),
        el('div', { class: 'game-personas' }, ...cards),
        el('h3', {}, 'À ma façon'),
        part('Coupe', pick),
        part('Tête', seg('Tête', Object.entries(HEADS) as [SkierLook['head'], string][], look.head, (head) => this.setLook({ head }))),
        part('Yeux', seg('Yeux', Object.entries(EYES) as [SkierLook['eyes'], string][], look.eyes, (eyes) => this.setLook({ eyes }))),
        part('Sac à dos', seg('Sac à dos', [[false, 'Sans'], [true, 'Avec']], look.pack, (pack) => this.setLook({ pack }))),
        row('jacket', 'Veste'),
        row('accent', 'Motifs'),
        row('pants', 'Pantalon'),
        row('helmet', HEADS[look.head]),
        row('skis', look.board ? 'Planche' : 'Skis'),
        el('div', { class: 'game-swatch-row' }, el('span', {}, 'Peau'), el('div', { class: 'game-swatches' }, ...skins)),
      ),
      el('p', { class: 'hint' }, 'Skis : plus rapides sur les pistes damées, virages vifs. Snowboard : meilleur dans la poudreuse, virages plus larges. Le choix est gardé dans cet appareil. En mode Pisteur, vous portez l’uniforme des pisteurs ; en ski libre, cette tenue.'),
    );
  }

  /** Le personnage en grand ; on le fait tourner en glissant le doigt ou la souris. */
  private bigPhoto(): HTMLElement {
    const c = el('canvas', { class: 'game-photo', width: '440', height: '560', role: 'img', 'aria-label': 'Ton personnage : glisse pour le tourner' });
    const draw = () => this.photos?.large(this.look, c, this.photoTurn);
    draw();
    let from: number | undefined;
    c.addEventListener('pointerdown', (e) => {
      from = e.clientX;
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (from === undefined) return;
      this.photoTurn += (e.clientX - from) * 0.012;
      from = e.clientX;
      draw();
    });
    for (const end of ['pointerup', 'pointercancel'] as const) c.addEventListener(end, () => (from = undefined));
    return c;
  }

  private setLook(change: Partial<SkierLook>): void {
    this.wear(change);
    // La page est redessinée : on la laisse où elle en était.
    const card = () => this.menu.querySelector('.game-card');
    const [top, left] = [card()?.scrollTop ?? 0, this.menu.querySelector('.game-personas')?.scrollLeft ?? 0];
    this.openMenu();
    card()?.scrollTo(0, top);
    this.menu.querySelector('.game-personas')?.scrollTo(left, 0);
  }

  /** Le personnage dessiné porte-t-il l'uniforme des pisteurs ? */
  private onDuty = false;

  /** Change l'équipement ou la tenue, et redessine le personnage. */
  private wear(change: Partial<SkierLook>): void {
    this.look = parseLook({ ...this.look, ...change });
    localStorage.setItem(LOOK_KEY, JSON.stringify(this.look));
    this.dress();
  }

  /** Redessine le personnage dans sa tenue ; en mode Pisteur, dans l'uniforme des pisteurs. */
  private dress(): void {
    this.onDuty = this.crew === this.patrol;
    this.scene.remove(this.model.root, this.model.ground);
    this.model.dispose();
    this.model = new SkierModel(this.onDuty ? uniform(this.look) : this.look, SIZES[this.settings.size].scale);
    reflect(this.model.root, this.env);
    this.scene.add(this.model.root, this.model.ground);
    if (this.ride) this.model.setSeated(this.lines[this.ride.lift]?.type === 'chair');
  }

  private go(d: Departure, chrono?: Challenge): void {
    const w = this.world;
    if (!w) return;
    this.stopCrew();
    const ground = groundOf(w);
    this.start = d;
    this.startCh = chrono;
    this.tracks.clear();
    this.chrono = chrono ? { c: chrono, t: 0, started: false } : undefined;
    this.chronoEl.hidden = !chrono;
    this.flag.visible = !!chrono;
    if (chrono) {
      this.chronoEl.textContent = `Défi ${chrono.name} · prêt`;
      const [fx, fy] = chrono.finish;
      this.flag.position.set(fx, heightAt(w, fx, fy), -fy);
      this.flag.rotation.y = -Math.atan2(fx - chrono.start[0], fy - chrono.start[1]);
    }
    this.run = { time: 0, dist: 0, maxSpeed: 0 };
    this.ride = undefined;
    this.root.classList.remove('riding');
    this.skipBtn.hidden = true;
    this.model.setSeated(false);
    this.model.reset();
    this.endCombo();
    const [x, y] = this.freeAt(w, d.x, d.y);
    this.skier = startSkier(x, y, this.freeWay(w, x, y, d.heading ?? downhill(ground, x, y, 8)), ground);
    this.score = { points: 0, clients: 0 };
    this.crowd?.fill(this.skier);
    this.film.clear();
    this.backHeld = false;
    this.playing = true;
    this.steer = 0;
    this.placeCamera(true);
    this.resume();
    if (this.crowd && !this.progress.clients && !chrono) this.toast(`Touchez les clients sur les pistes : ${CLIENT_POINTS} points chacun. Une chute, et les points repartent à zéro.`);
  }

  /** Repart du même endroit ; un défi est relancé avec son chrono. */
  private restart(): void {
    if (this.crew) {
      this.crew.restart();
      this.resume();
    } else if (this.startCh) this.startChallenge(this.startCh);
    else if (this.start) this.go(this.start);
  }

  private resume(): void {
    if (!this.skier && !this.crew) return;
    this.menu.hidden = true;
    this.hud.hidden = false;
    this.mini.hidden = !this.settings.map;
    this.pads.hidden = !coarse() || !!this.ride || !!this.wheel;
    this.paused = false;
    this.last = performance.now();
  }

  private hudButtons(): HTMLElement {
    const pause = el('button', { type: 'button', title: 'Pause, caméra et réglages (Échap)' }, icon('pause'), 'Pause');
    pause.addEventListener('click', () => this.openPause());
    const cam = el('button', { type: 'button', 'data-tip': 'Changer de caméra', 'data-act': 'camera', 'aria-label': 'Changer de caméra' }, icon('camera'));
    cam.addEventListener('click', () => !this.paused && this.nextCamera());
    const again = el('button', { type: 'button', 'data-tip': 'Repartir du même départ', 'data-act': 'restart', 'aria-label': 'Repartir du même départ' }, icon('rotate-ccw'));
    again.addEventListener('click', () => this.restart());
    return el('div', { class: 'game-hud-buttons' }, this.backButton('game-back'), cam, again, pause);
  }

  /** « Rembobiner » : on tient le bouton, la descente repasse à l'envers ; on relâche, elle repart de là. */
  private backButton(cls: string, size?: number): HTMLElement {
    const b = el('button', { type: 'button', class: cls, 'data-tip': 'Rembobiner : tenir pour revenir en arrière', 'data-act': 'rewind' }, icon('rewind', size), el('span', {}, 'Rembobiner'));
    const set = (on: boolean) => (e: Event) => {
      e.preventDefault();
      this.backHeld = on && !this.paused;
    };
    b.addEventListener('pointerdown', (e) => {
      b.setPointerCapture?.(e.pointerId);
      set(true)(e);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, set(false));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  }

  private buildPads(): void {
    const pad = (key: keyof GameView['touch'], label: string, glyph: Parameters<typeof icon>[0], cls: string) => {
      const b = el('button', { type: 'button', class: `game-pad ${cls}`, 'aria-label': label }, icon(glyph, 30), (this.padText[key] = el('span', {}, label)));
      const set = (on: boolean) => (e: Event) => {
        e.preventDefault();
        this.touch[key] = on;
        b.classList.toggle('on', on);
        if (key === 'jump') this.swipe = [0, 0];
      };
      let from: [number, number] = [0, 0];
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture?.((e as PointerEvent).pointerId);
        from = [(e as PointerEvent).clientX, (e as PointerEvent).clientY];
        set(true)(e);
      });
      if (key === 'jump')
        b.addEventListener('pointermove', (e) => {
          // En l'air, le doigt qui glisse choisit la figure ; il peut changer d'avis sans lever le doigt.
          if (!this.touch.jump) return;
          if (!this.skier?.air) return void (from = [e.clientX, e.clientY]);
          const [dx, dy] = [(e.clientX - from[0]) / SWIPE, (from[1] - e.clientY) / SWIPE];
          const far = Math.max(1, Math.hypot(dx, dy));
          this.swipe = Math.hypot(dx, dy) < 0.4 ? [0, 0] : [dx / far, dy / far];
        });
      for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, set(false));
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      return b;
    };
    // Pouce gauche : tourner ; pouce droit : accélérer, freiner, sauter.
    this.pads.append(
      el(
        'div',
        { class: 'game-pad-left' },
        this.backButton('game-pad back', 24),
        el('div', { class: 'game-pad-group' }, pad('left', 'Gauche', 'chevron-left', 'left'), pad('right', 'Droite', 'chevron-right', 'right')),
      ),
      el(
        'div',
        { class: 'game-pad-group' },
        el('div', { class: 'game-pad-mid' }, pad('push', 'Accélérer', 'chevrons-up', 'push'), pad('brake', 'Freiner', 'chevron-down', 'brake')),
        pad('jump', 'Sauter', 'arrow-big-up', 'jump'),
      ),
      this.figures.root,
    );
  }

  /** Les boutons disent ce qu'ils font en ce moment : sur la neige, en l'air ou sur un box. */
  private padMode = '';
  private labelPads(mode: 'sol' | 'air' | 'box'): void {
    if (mode === this.padMode) return;
    this.padMode = mode;
    const text = {
      sol: { left: 'Gauche', right: 'Droite', push: 'Accélérer', brake: 'Freiner', jump: 'Sauter' },
      air: { left: 'Vrille', right: 'Vrille', push: 'Salto av.', brake: 'Salto arr.', jump: 'Figure' },
      box: { left: 'Travers', right: 'Travers', push: 'Accélérer', brake: 'Freiner', jump: 'Sauter' },
    }[mode];
    for (const [key, label] of Object.entries(text)) this.padText[key as keyof GameView['touch']]!.textContent = label;
    this.pads.classList.toggle('air', mode === 'air');
  }

  /** Les touches tenues : leur place sur le clavier, et celle qu'on a lue en les appuyant. */
  private pressed = new Map<string, string>();
  private onKey(e: KeyboardEvent, down: boolean): void {
    if (!this.active) return;
    // La touche relâchée est celle qu'on avait appuyée, même si Maj a changé entre-temps.
    const code = (!down && this.pressed.get(e.code)) || codeOf(e);
    if (down) this.pressed.set(e.code, code);
    else this.pressed.delete(e.code);
    // Une touche relâchée l'est toujours, quoi qui se soit ouvert entre-temps.
    if (!down) this.keys.delete(mine.read('ski', code));
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    if (this.onMap) {
      if (down && this.map!.key(e)) e.preventDefault();
      return;
    }
    // Un clavier est branché, même à une tablette : les boutons montrent leur lettre.
    if (down) this.root.classList.add('keyed');
    if (down && code === 'Escape') {
      if (!this.playing) return;
      if (this.paused) this.resume();
      else if (!this.field?.escape()) this.openPause();
      return;
    }
    if (this.press(code, down, { repeat: e.repeat, shiftKey: e.shiftKey, mod: e.ctrlKey || e.metaKey })) e.preventDefault();
  }

  /** Les commandes du moment. À skis, le nivoculteur et le pisteur ont aussi celles du ski. */
  private get rules(): Board {
    return this.grooming ? 'damage' : this.crew ? (this.crew === this.patrol ? 'pisteur' : 'nivoculteur') : 'ski';
  }

  /** Une touche, un bouton de la souris ou un cran de molette (`raw`) : fait ce que le joueur lui a donné à faire. Renvoie `true` si elle a servi. */
  private press(raw: string, down: boolean, { repeat = false, shiftKey = false, mod = false } = {}): boolean {
    const own = mine.owner(this.rules, raw);
    if (down && !repeat && own?.id === 'map' && !mod && this.playing && !this.paused) {
      this.openMap(() => this.resume());
      return true;
    }
    if (down && own?.id === 'restart' && !mod && (this.start || this.crew) && this.playing) {
      this.restart();
      return true;
    }
    const ski = this.wheel ? undefined : mine.owner('ski', raw);
    if (this.crew && !this.paused && own?.id !== 'camera' && !mod) {
      const code = mine.read(this.rules, raw);
      // À skis, devant un canon, la touche « Agir » s'occupe du canon : l'autre prend quand même la remontée.
      const lift = down && ski?.id === 'lift' && !(own?.id === 'act' && own.slot === 0) && this.nearLift >= 0;
      if (!lift && code && this.crew.key({ code, raw, repeat, shiftKey }, down)) return true;
      // À skis ou en snowboard, les autres touches font skier.
      if (this.wheel || this.field?.desk) return false;
    }
    if (down && ski?.id === 'lift' && !this.paused) {
      if (this.ride) this.arrive();
      else this.board();
      return true;
    }
    if (down && !repeat && own?.id === 'camera' && !mod && !this.paused) {
      this.nextCamera();
      return true;
    }
    const code = mine.read('ski', raw);
    if (ski?.id === 'jump' && down && repeat) return true;
    const known = !!ski || GRAB_KEYS.includes(code);
    if (!known || this.paused || this.wheel) return false;
    if (down) this.keys.add(code);
    else this.keys.delete(code);
    return true;
  }

  private input(dt: number): Input {
    const has = (list: string[]) => list.some((k) => this.keys.has(k));
    const pad = this.gamepad();
    let target = (has(SKI_KEYS.right) || this.touch.right ? 1 : 0) - (has(SKI_KEYS.left) || this.touch.left ? 1 : 0);
    if (pad && Math.abs(pad.steer) > Math.abs(target)) target = pad.steer;
    // Le virage s'engage progressivement (plus doux au clavier) ; en l'air, tout de suite (vrilles).
    const air = !!this.skier?.air;
    const rate = air ? 20 : TURNS[this.settings.turns].rate;
    this.steer += Math.max(-rate * dt, Math.min(rate * dt, target - this.steer));
    const brake = has(SKI_KEYS.brake) || this.touch.brake || !!pad?.brake;
    const push = has(SKI_KEYS.push) || this.touch.push || !!pad?.push;
    // Devant un canon, le bouton A de la manette s'occupe du canon.
    const jump = has(SKI_KEYS.jump) || this.touch.jump || (!!pad?.jump && !this.field?.near);
    // Figure tenue : en l'air, la touche de saut (appuyée de nouveau) ou G, avec une direction ; ou 1 à 9.
    // Au doigt : appuyer sur Sauter et glisser. À la manette : le stick droit.
    if (!air || !jump) this.jumpHeld = jump;
    const list = this.look.board ? BOARD_GRABS : SKI_GRABS;
    const direct = GRAB_KEYS.findIndex((k) => this.keys.has(k));
    const flick = !!pad && Math.hypot(...pad.flick) > 0.5;
    const slide = this.touch.jump && Math.hypot(...this.swipe) > 0;
    const hold = air && ((jump && !this.jumpHeld) || has(SKI_KEYS.grab) || !!pad?.grab || flick || slide);
    const tap = this.figures.read(dt);
    if (air && tap) this.grab = tap;
    else if (!air || (!hold && direct < 0)) this.grab = undefined;
    else if (direct >= 0) this.grab = list[direct];
    else if (flick) this.grab = pickGrab(list, ...pad!.flick);
    else if (this.touch.jump) this.grab = pickGrab(list, ...this.swipe);
    else if (!this.grab) this.grab = pickGrab(list, Math.abs(target) > 0.4 ? target : 0, (push ? 1 : 0) - (brake ? 1 : 0));
    // Les boutons des figures : dès qu'on s'envole pour un vrai saut, jusqu'à la réception.
    const s = this.skier;
    const flying = !!s && s.air && !s.fallen && s.airTime + timeToLand(s, this.land(this.world!)) > FLIGHT;
    this.figures.show(flying && !this.pads.hidden, list, this.look.board, this.grab);
    this.labelPads(s?.onBox ? 'box' : flying ? 'air' : 'sol');
    return { steer: this.steer, brake, push, jump: jump && !air, grab: this.grab };
  }

  /** Manette (si branchée) : stick gauche pour tourner, stick droit pour les figures, A sauter, gâchettes accélérer / freiner, X ou LB grab, B caméra, Select (Back) rembobiner. */
  private padWas = { board: false, menu: false, camera: false };
  private padBack = false;
  private gamepad(): { steer: number; push: boolean; brake: boolean; jump: boolean; grab: boolean; flick: [number, number] } | undefined {
    const pads = navigator.getGamepads?.() ?? [];
    const g = [...pads].find((x) => x && x.connected);
    if (!g) return undefined;
    const b = (i: number) => !!g.buttons[i]?.pressed || (g.buttons[i]?.value ?? 0) > 0.4;
    const x = g.axes[0] ?? 0;
    const board = b(3);
    const camera = b(1);
    const menu = b(9);
    if (board && !this.padWas.board) {
      if (this.ride) this.arrive();
      else this.board();
    }
    if (menu && !this.padWas.menu) this.openPause();
    if (camera && !this.padWas.camera) this.nextCamera();
    this.padWas = { board, menu, camera };
    this.padBack = b(8);
    return { steer: Math.abs(x) > 0.15 ? x : b(14) ? -1 : b(15) ? 1 : 0, push: b(7) || b(12), brake: b(6) || b(13), jump: b(0), grab: b(2) || b(4) || b(5), flick: [g.axes[2] ?? 0, -(g.axes[3] ?? 0)] };
  }

  // ---------- Boucle de jeu ----------

  private loop = (t: number) => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.loop);
    const real = Math.min(0.05, Math.max(0, (t - this.last) / 1000));
    this.last = t;
    // Juste après un retour en arrière, le temps repart au ralenti.
    const dt = this.paused || this.ride ? real : this.film.ease(real);
    if (!this.paused) this.lastDt = this.film.rewinding ? real : dt;
    const w = this.world;
    // La carte des départs couvre tout l'écran : rien à dessiner derrière.
    if (!w || !this.renderer || this.onMap) return;
    // La nuit, pendant le damage, les remontées sont à l'arrêt.
    if (!(this.grooming && this.settings.night)) this.liftClock += dt * (this.ride && !this.paused ? rideFast(this.lines[this.ride.lift]) : 1);
    this.syncControls();
    if (!this.paused) this.dropGuns(w, real);
    const job = this.playing && this.free ? this.field : undefined;
    const open = this.playing && this.crowdOn;
    if (this.playing && this.wheel) {
      if (!this.paused) this.groomPad();
      const from = this.crew?.s && { x: this.crew.s.x, y: this.crew.s.y };
      this.crew?.update(real, this.paused);
      if (this.crew?.s) {
        this.groomHud(this.crew);
        this.drawMinimap(w, this.crew.s, real);
        if (open && !this.paused) {
          this.moveClients(real, this.crew.s);
          if (from) this.bumpClients(w, from, this.crew.s);
        }
      }
    } else if (this.playing && this.skier && this.ride) {
      const l = this.lines[this.ride.lift];
      if (!this.paused && advanceRide(this.ride, l, dt)) this.arrive();
      else {
        this.drawRider(w, l, this.ride);
        if (!this.paused) {
          this.rideCamera(l, this.ride, false, dt);
          if (this.skier && open) this.moveClients(dt, this.skier);
        }
        if (job) this.drawMinimap(w, this.skier, dt);
      }
      job?.update(real, this.paused);
    } else if (this.playing && this.skier) {
      const shot = this.paused ? undefined : this.film.back(this.backHeld || this.padBack || SKI_KEYS.back.some((k) => this.keys.has(k)), real);
      if (shot) this.showShot(shot);
      const inp = shot ? shot.input : this.paused ? { steer: 0, brake: false, push: false } : this.input(dt);
      if (job && !shot) this.handsBusy(job, inp);
      this.updateFilm();
      if (!this.paused && !shot) {
        const before = this.skier;
        this.skier = step(this.skier, inp, dt, this.land(w), this.look.board ? SNOWBOARD : SKI);
        if (job === this.patrol && !inp.push) this.patrol.hold(before, this.skier, dt);
        this.track(w, before, this.skier, dt);
        if (this.skier.landing) {
          this.landed(this.skier.landing);
          this.skier.landing = undefined;
        }
        if (this.skier.slid) {
          this.leftBox(this.skier.slid);
          this.skier.slid = undefined;
        }
        this.sprayFrom(this.skier, inp, dt);
        this.hitObstacle(w, before, this.skier);
        this.hitFence(w, before, this.skier);
        if (open) this.meetClients(w, before, this.skier, dt);
        if (!job && this.skier.fallen && !before.fallen) this.losePoints();
      }
      this.drawSkier(w, this.skier, inp, !!shot);
      const sk = this.skier;
      if (shot) this.tracks.rewind(shot.mark);
      else if (sk.air || sk.fallen || sk.onBox || sk.speed < 0.8) this.tracks.lift();
      // La trace naît aux talons des skis : elle ne passe pas dessus.
      else {
        // En travers, les skis raclent toute leur longueur, et la trace part juste derrière eux.
        const wide = this.model.across;
        const back = 0.78 - 0.5 * wide;
        this.tracks.add((x, y) => this.snowAt(w, x, y, sk.z), sk.x - Math.sin(sk.heading) * back, sk.y - Math.cos(sk.heading) * back, sk.heading, this.look.board, this.sinkAt(w, sk) > 0, this.model.skateSteps(), inp.brake ? (this.look.board ? 0.5 : 0.26 + 0.34 * wide) : 0, wide);
      }
      if (!this.paused && !shot) this.film.record(dt, { s: sk, input: inp, steer: this.steer, run: this.run && { ...this.run }, combo: { ...this.combo }, score: { ...this.score }, crowd: open ? this.crowd?.save() : undefined, airTime: this.airTime, mark: this.tracks.mark });
      // Un canon à orienter : la vue passe derrière lui, puis revient en douceur.
      if (job && (job.turning || job.away)) this.camPos.copy(this.camera.position);
      else if (!this.paused) this.placeCamera(false, shot ? real : dt);
      if (job) {
        job.update(real, this.paused);
        this.groomHud(job);
      } else this.updateHud(w, this.skier);
      this.updateScore();
      this.drawMinimap(w, sk, dt);
      this.updateBoard(sk);
      this.updateTrick(sk, this.paused || shot ? 0 : dt);
    } else this.orbitCamera(w, dt);
    this.carriers?.update(this.liftClock, this.camera.position, this.ride, this.ride && this.model.thighs(new THREE.Vector3()));
    this.spray.update(dt);
    this.drawClients(w);
    const inCabin = !!this.ride && this.lines[this.ride.lift]?.type === 'cabin';
    this.model.root.visible = this.model.ground.visible = this.playing && !inCabin && (!this.wheel || (this.patrol.onFoot && this.settings.camera !== 'head' && !this.patrol.unseen));
    if (this.sky) this.sky.position.copy(this.camera.position);
    this.followSun();
    this.renderer.render((this.playing && this.field?.inside) || this.scene, this.camera);
  };

  /** Au travail à skis : on ne bouge pas pendant un geste, et devant un canon ou une victime on reste sur ses carres. */
  private handsBusy(job: SnowMode | PatrolMode, inp: Input): void {
    const { still, near, turning } = job;
    if (still || turning) inp.steer = this.steer = 0;
    if (still) Object.assign(inp, { push: false, jump: false });
    if (still || (near && !inp.push && !inp.jump)) inp.brake = true;
  }

  /** La zone des ombres suit le skieur (ou, sans skieur, le point regardé par la caméra). */
  private followSun(): void {
    const t = !this.playing ? this.camera.position : this.wheel ? this.wheel.focus : this.model.root.position;
    // Calé sur une grille de texels pour que les ombres ne scintillent pas.
    const snap = (2 * this.fine.area) / this.sun.shadow.mapSize.x;
    const x = Math.round(t.x / snap) * snap;
    const z = Math.round(t.z / snap) * snap;
    this.sun.target.position.set(x, t.y, z);
    this.sun.position.set(x, t.y, z).addScaledVector(SUN_DIR, 300);
    this.sun.target.updateMatrixWorld();
  }

  /** Enfoncement des skis : rien sur la neige damée, un peu dans la poudreuse. */
  private sinkAt(w: World, s: Skier): number {
    if (s.air || s.onBox || groundOf(w).surface(s.x, s.y) === 'piste') return 0;
    // Avec de la vitesse, les skis « déjaugent » et remontent.
    return POWDER_SINK * (1 - Math.min(0.55, s.speed / 30));
  }

  /** Altitude de la neige telle qu'elle est dessinée, modules des snowparks compris (`z` : d'où l'on vient). */
  private snowAt(w: World, x: number, y: number, z?: number): number {
    return this.park.over(x, y, meshHeight(w, x, y, this.fine.step), z) + (this.field?.heap(x, y) ?? 0);
  }

  /** Remet la descente à cet instant du film (le chrono d'un défi, lui, ne revient pas en arrière). */
  private showShot(shot: Shot): void {
    this.skier = shot.s;
    this.steer = shot.steer;
    this.run = shot.run && { ...shot.run };
    this.combo = { ...shot.combo };
    this.score = { ...shot.score };
    if (shot.crowd) this.crowd?.load(shot.crowd);
    this.airTime = shot.airTime;
    this.grab = undefined;
    this.touch.jump = false;
    this.figures.show(false, SKI_GRABS, false);
    this.labelPads('sol');
  }

  /** Le voile et le compteur, pendant qu'on rembobine. */
  private updateFilm(): void {
    const on = this.film.rewinding && !this.paused;
    if (this.filmEl.hidden === on) {
      this.filmEl.hidden = !on;
      this.root.classList.toggle('rewinding', on);
      if (on) this.toastEl.hidden = true;
    }
    if (on) this.filmEl.replaceChildren(icon('rewind', 22), el('b', {}, `${this.film.gone.toFixed(1).replace('.', ',')} s`), this.film.length < 0.05 ? el('small', {}, 'début du film') : '');
    // Après une chute, le bouton attire l'œil : c'est le moment de s'en servir.
    this.root.classList.toggle('fell', !on && !!this.skier?.fallen);
  }

  private drawSkier(w: World, s: Skier, inp: Input, back = false): void {
    normalAt(w, s.x, s.y, this.normal);
    const fall = Math.atan2(this.normal.x, -this.normal.z);
    this.model.update(
      {
        x: s.x,
        y: s.y,
        z: s.z,
        heading: s.heading,
        ground: (x, y) => this.snowAt(w, x, y, s.z),
        speed: s.speed,
        turnG: s.air || s.fallen ? 0 : s.turnG,
        toFall: wrap(fall - s.heading),
        steep: Math.hypot(this.normal.x, this.normal.z),
        air: s.air,
        spin: s.spin,
        flip: s.flip,
        grab: s.grab,
        fakie: s.fakie,
        charge: s.charge,
        brake: inp.brake,
        push: inp.push,
        fallen: s.fallen > 0 ? Math.min(1, s.fallen * 3) : 0,
        sink: this.sinkAt(w, s),
        steer: inp.steer,
        stride: s.stride,
        vz: s.vz,
        airTime: s.airTime,
        toLand: s.air ? timeToLand(s, this.land(w)) : 0,
        spinV: s.spinV,
        flipV: s.flipV,
        wobble: (s.wobble ?? 0) / WOBBLE_TIME,
        box: !!s.onBox,
        back,
      },
      this.lastDt,
    );
  }
  private camHeading = 0;
  /** Caméra rapprochée pendant un saut (0 à 1). */
  private airView = 0;
  private lastDt = 1 / 60;

  /** La figure en cours, écrite pendant le saut ; et la série, tant qu'elle dure. */
  private updateTrick(s: Skier, dt: number): void {
    if (this.combo.n && !s.air) {
      this.combo.left -= dt;
      if (this.combo.left <= 0) this.endCombo();
    }
    const board = this.look.board;
    const turns = Math.floor((Math.abs(s.spin) + 0.5) / Math.PI) * 180;
    const flips = Math.floor((Math.abs(s.flip) + 0.9) / (2 * Math.PI)) * Math.sign(s.flip);
    const text =
      s.air && s.airTime > 0.25 && (turns || flips || s.grab)
        ? trickName({ spin: turns, flips, air: 0, switch: false, from: s.fakie, grab: s.grab }, board)
        : this.combo.n > 1
          ? `Série de ${this.combo.n} · ×${String(comboFactor(this.combo.n)).replace('.', ',')}`
          : s.onBox && s.onBox.across > 1.5
            ? slideName(s.onBox, board)
            : s.fakie && !s.air
            ? 'Switch (marche arrière)'
            : '';
    if (text !== this.trickEl.textContent) this.trickEl.textContent = text;
    this.trickEl.hidden = !text;
  }

  // ---------- Les clients et les points ----------

  /** Il y a du monde : en ski libre, et pour le pisteur une fois les pistes ouvertes. */
  private get crowdOn(): boolean {
    return !!this.crowd && (!this.crew || (this.crew === this.patrol && this.patrol.open));
  }

  /** Les clients avancent ; ils contournent une victime, de plus loin quand la piste est balisée. */
  private moveClients(dt: number, me: { x: number; y: number; heading: number; speed: number }): void {
    this.crowd?.update(dt, me, this.crew === this.patrol ? this.patrol.hurt : undefined);
  }

  /** Les clients sur les pistes, autant que le réglage et la finesse du dessin le permettent. */
  private openSlopes(): void {
    const w = this.world;
    if (!w) return;
    const n = Math.round(this.fine.clients * CROWDS[this.settings.clients].share);
    this.crowd = undefined;
    if (!n) return;
    this.ways ??= new Ways(w, [
      ...this.solids.halls.map((h) => ({ x: h.x, y: h.y, r: Math.hypot(h.half, h.deep) + 2, inside: (x: number, y: number) => this.solids.inside(x, y, 2) })),
      ...w.parks.flatMap((p) => p.modules).map((m) => ({ x: m.x, y: m.y, r: moduleLength(m) + 8, inside: (x: number, y: number) => onModule(m, x, y, 3) })),
    ]);
    this.crowd = new Crowd(w, this.ways, n, (x, y, r) => {
      const post = this.posts.hit(x, y, r);
      if (!post) return this.solids.push(x, y, r);
      const d = Math.hypot(x - post[0], y - post[1]) || 1e-3;
      const out = post[2] + r - d;
      return [((x - post[0]) / d) * out, ((y - post[1]) / d) * out];
    });
    const me = this.crew ? this.crew.s : this.skier;
    if (this.playing && me && this.crowdOn) this.crowd.fill(me);
  }

  private drawClients(w: World): void {
    const on = this.playing && this.crowdOn;
    if (on && !this.crowdView) {
      this.crowdView = new CrowdView(QUALITIES.fine.clients);
      reflect(this.crowdView.group, this.env);
      this.scene.add(this.crowdView.group);
    }
    if (!this.crowdView) return;
    this.crowdView.group.visible = on;
    if (on) this.crowdView.update(this.crowd!, this.camera, SIZES[this.settings.size].scale, (x, y) => this.snowAt(w, x, y), this.settings.camera === 'head' ? 0.9 : 3.8);
  }

  /** Les clients avancent ; celui qu'on touche tombe dans la neige et rapporte des points, qui comptent dans la série. */
  private meetClients(w: World, a: Skier, b: Skier, dt: number): void {
    const { crowd } = this;
    if (!crowd) return;
    this.moveClients(dt, b);
    if (b.fallen) return;
    const hit = crowd.touched(a, b, (x, y) => b.z - this.snowAt(w, x, y));
    if (!hit.length) return;
    const [sn, cs] = [Math.sin(b.heading), Math.cos(b.heading)];
    const [vx, vy] = [sn * b.speed + cs * b.side, cs * b.speed - sn * b.side];
    let pts = 0;
    for (const c of hit) {
      crowd.knock(c, b.x, b.y, vx, vy);
      this.spray.emit(Math.round(14 + Math.min(26, b.speed * 1.6)), c.x, c.y, this.snowAt(w, c.x, c.y) + 0.3, c.vx * 0.5, c.vy * 0.5);
      if (this.crew) continue;
      this.combo = { n: this.combo.n + 1, left: COMBO_TIME };
      pts += Math.round(CLIENT_POINTS * comboFactor(this.combo.n));
    }
    // Le choc secoue et freine un peu, sans faire tomber.
    if (!b.air) Object.assign(b, { speed: b.speed * 0.92, wobble: Math.max(b.wobble ?? 0, WOBBLE_TIME * 0.5) });
    // Un pisteur ne gagne rien à bousculer les clients.
    if (this.crew) return this.toast('Attention aux clients !');
    this.progress.clients += hit.length;
    this.score.clients += hit.length;
    this.earn(pts);
    const factor = comboFactor(this.combo.n);
    const what = `${hit.length > 1 ? `${hit.length} clients touchés` : 'Client touché'} · ${pts} points${factor > 1 ? ` (série ×${String(factor).replace('.', ',')})` : ''}`;
    this.toast(what);
    this.checkAchievements(what);
    this.saveProgress();
  }

  /** En motoneige : un client touché tombe, la machine ralentit net. */
  private bumpClients(w: World, a: { x: number; y: number }, s: { x: number; y: number; heading: number; speed: number }): void {
    if (Math.abs(s.speed) < 1) return;
    const hit = this.crowd?.touched(a, s) ?? [];
    for (const c of hit) {
      this.crowd!.knock(c, s.x, s.y, Math.sin(s.heading) * s.speed, Math.cos(s.heading) * s.speed);
      this.spray.emit(18, c.x, c.y, this.snowAt(w, c.x, c.y) + 0.3, c.vx * 0.5, c.vy * 0.5);
    }
    if (!hit.length) return;
    s.speed *= 0.5;
    this.toast('Attention aux clients !');
  }

  /** Des points de plus (pas pendant le travail du nivoculteur). */
  private earn(pts: number): void {
    if (this.crew) return;
    this.score.points += pts;
    this.progress.bestScore = Math.max(this.progress.bestScore, this.score.points);
  }

  /** La chute remet les points à zéro ; le message de la chute dit combien on en perd. */
  private losePoints(): void {
    const { points } = this.score;
    this.score = { points: 0, clients: 0 };
    if (points) this.toast(`${this.toastEl.textContent}\n${formatPoints(points)} perdus : on repart de zéro.`);
  }

  private updateScore(): void {
    const { points } = this.score;
    const hidden = !!this.crew || (!this.crowd && !points);
    const key = hidden ? '' : `${points}:${this.progress.bestScore}`;
    if (key === this.scoreKey) return;
    const more = points > Number(this.scoreKey.split(':')[0] || 0);
    this.scoreKey = key;
    this.scoreEl.hidden = hidden;
    if (hidden) return;
    const best = this.progress.bestScore;
    this.scoreEl.replaceChildren(icon('star', 16), el('b', {}, formatPoints(points)), best > points ? el('small', {}, `record ${best.toLocaleString('fr-FR')}`) : points ? el('small', {}, 'record !') : '');
    // Un petit sursaut à chaque gain.
    this.scoreEl.classList.remove('up');
    if (!more) return;
    void this.scoreEl.offsetWidth;
    this.scoreEl.classList.add('up');
  }

  private endCombo(): void {
    this.combo = { n: 0, left: 0 };
  }

  /** De la neige soulevée en virage appuyé, en freinant ou en dérapant. */
  private sprayFrom(s: Skier, inp: Input, dt: number): void {
    if (s.air || s.onBox) return;
    const w = this.world!;
    const deep = this.sinkAt(w, s) > 0;
    const g = Math.abs(s.turnG);
    const hard = Math.abs(s.side) * 1.5 + (inp.brake ? s.speed : 0) + (g > 0.25 ? s.speed * g * 0.7 : 0) + (deep ? s.speed * 0.8 : 0);
    if (hard < 3 || s.speed < 3) return;
    const n = Math.min(deep ? 16 : 12, Math.floor(hard * dt * (deep ? 40 : 28) + Math.random()));
    const wide = inp.brake ? this.model.across : 0;
    if (wide > 0.35) {
      // En dérapage, une gerbe devant les skis, sur toute leur longueur, emportée dans le sens de la marche.
      const [fx, fy] = [Math.sin(s.heading), Math.cos(s.heading)];
      // Elle retombe avec la vitesse ; en poudreuse, elle ne doit pas cacher le skieur.
      const all = Math.floor(n * (deep ? 0.5 : 1.5) * Math.min(1, s.speed / 9) + Math.random());
      for (let i = 0; i < all; i += 3) {
        const at = (Math.random() * 2 - 1) * 0.72;
        const out = at * 1.6 + (Math.random() - 0.5);
        const [x, y] = [s.x + fy * at + fx * 0.3, s.y - fx * at + fy * 0.3];
        this.spray.emit(Math.min(3, all - i), x, y, this.snowAt(w, x, y, s.z), fx * s.speed * 0.8 + fy * out, fy * s.speed * 0.8 - fx * out, 1 + s.speed * 0.1);
      }
      return;
    }
    // En chasse-neige, les deux talons poussent la neige dehors, chacun son tour.
    const plough = inp.brake && g < 0.25;
    const right = plough ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(-(s.turnG || inp.steer || 1));
    const vx = Math.cos(s.heading) * right * 3 + Math.sin(s.heading) * s.speed * 0.3;
    const vy = -Math.sin(s.heading) * right * 3 + Math.cos(s.heading) * s.speed * 0.3;
    // La neige part de sous le ski extérieur (dans la poudreuse, des deux).
    const off = deep ? 0 : (plough ? 0.5 : 0.3) * right;
    const x = s.x + Math.cos(s.heading) * off;
    const y = s.y - Math.sin(s.heading) * off;
    this.spray.emit(n, x, y, this.snowAt(w, x, y, s.z), vx, vy);
  }

  /**
   * Les chocs : bâtiments, canons, pylônes, panneaux et sapins. En arrivant doucement ou en
   * frôlant, on glisse le long ; un choc de face fait tomber. Même lancé, on ne traverse rien : le
   * chemin fait depuis l'image d'avant (`from`) est regardé aussi.
   */
  private hitObstacle(w: World, from: Skier, s: Skier): void {
    if (s.fallen) return;
    sweep(from, s, (x, y) => !!this.posts.hit(x, y, 0.35, s.z - heightAt(w, x, y)) || !!this.solids.push(x, y, 0.35, s.z));
    const floor = groundOf(w).height;
    const crash = (impact: number, why: string) => {
      if (impact <= HARD_HIT) return;
      if (s.air && s.z - floor(s.x, s.y, s.z) > 1) {
        // En l'air : il rebondit, et finit de tomber au pied de l'obstacle.
        Object.assign(s, { speed: Math.min(s.speed * 0.3, 2), side: 0, vz: Math.min(0, s.vz), spinV: 0, flipV: 0 });
        this.toast(why);
        this.endCombo();
        return;
      }
      Object.assign(s, { fallen: FALL_TIME, speed: Math.min(s.speed * 0.3, 3), side: 0, air: false, vz: 0, spin: 0, flip: 0, spinV: 0, flipV: 0, onBox: undefined, z: floor(s.x, s.y, s.z) });
      this.toast(why);
      this.endCombo();
    };
    const above = s.z - heightAt(w, s.x, s.y);
    // Un box pris par le côté : on glisse le long (ou on tombe).
    const wall = this.park.wall(s.x, s.y, s.z);
    if (wall) {
      const [x, y] = outsideRing(wall, s.x, s.y, 0.02);
      const [nx, ny] = [x - s.x, y - s.y];
      [s.x, s.y] = [x, y];
      crash(slideAlong(s, nx, ny), 'Aïe ! Un box se prend par sa rampe.');
      return;
    }
    const house = buildingAt(w, s.x, s.y);
    if (house && above < house.height) {
      const [x, y] = outsideRing(house.ring, s.x, s.y);
      const [nx, ny] = [x - s.x, y - s.y];
      [s.x, s.y] = [x, y];
      crash(slideAlong(s, nx, ny), 'Aïe ! Attention aux bâtiments.');
      return;
    }
    const gare = this.solids.push(s.x, s.y, 0.35, s.z);
    if (gare) {
      const d = Math.hypot(...gare) || 1;
      [s.x, s.y] = [s.x + gare[0], s.y + gare[1]];
      crash(slideAlong(s, gare[0] / d, gare[1] / d), 'Aïe ! Une gare de remontée, ça ne se traverse pas.');
      return;
    }
    const post = this.posts.hit(s.x, s.y, 0.35, above);
    const o = post ?? this.trunks.hit(s.x, s.y, 0.28, above);
    if (!o) return;
    const [x, y, r] = o;
    const d = Math.hypot(s.x - x, s.y - y);
    // On est repoussé hors de l'obstacle.
    const [nx, ny] = d > 0.01 ? [(s.x - x) / d, (s.y - y) / d] : [-Math.sin(s.heading), -Math.cos(s.heading)];
    const out = r + (post ? 0.36 : 0.29);
    [s.x, s.y] = [x + nx * out, y + ny * out];
    const impact = slideAlong(s, nx, ny);
    // Un sapin secoué laisse tomber sa neige.
    if (!post && impact > 1.5) this.spray.emit(30, x, y, heightAt(w, x, y) + 3, 0, 0, 0);
    crash(impact, post ? 'Aïe ! Attention aux canons, aux pylônes et aux panneaux.' : 'Aïe ! Un sapin.');
  }

  /** Les filets et les barrières arrêtent le skieur (sauf s'il passe par-dessus en sautant). */
  private hitFence(w: World, a: Skier, b: Skier): void {
    if (a.x === b.x && a.y === b.y) return;
    const over = b.z - heightAt(w, b.x, b.y);
    for (const f of this.fences) {
      if (over > f.height || !crosses(f, [a.x, a.y], [b.x, b.y])) continue;
      // Du côté d'où l'on vient.
      let [nx, ny] = [f.b[1] - f.a[1], f.a[0] - f.b[0]];
      if ((a.x - f.a[0]) * nx + (a.y - f.a[1]) * ny < 0) [nx, ny] = [-nx, -ny];
      const impact = slideAlong(b, nx, ny);
      Object.assign(b, { x: a.x, y: a.y, z: this.land(w).height(a.x, a.y, a.z), vz: 0, air: false, spin: 0, flip: 0, spinV: 0, flipV: 0 });
      if (impact <= HARD_HIT) return;
      Object.assign(b, { speed: 0, side: 0, fallen: FALL_TIME });
      this.toast('Arrêté par le filet !');
      this.endCombo();
      return;
    }
  }

  /** Réception d'un saut : figure réussie (points) ou chute. */
  private landed(l: Landing): void {
    const s = this.skier;
    if (!s) return;
    // Plus le choc est fort, plus la neige gicle.
    const hit = l.impact ?? 4;
    this.spray.emit(l.clean ? Math.round(6 + hit * 3.2) : 46, s.x, s.y, s.z, Math.sin(s.heading) * (1 + hit * 0.25), Math.cos(s.heading) * (1 + hit * 0.25));
    if (!l.clean) {
      this.toast(hit > CRASH ? 'Chute ! Trop haut pour une réception aussi plate.' : l.spin || l.flips ? 'Chute ! Réception de travers.' : 'Chute !');
      this.endCombo();
      return;
    }
    const trick = !!(l.spin || l.flips || l.grab);
    if (l.air < 0.45 && !trick) return;
    const p = this.progress;
    if (trick) this.combo = { n: this.combo.n + 1, left: COMBO_TIME };
    const factor = trick ? comboFactor(this.combo.n) : 1;
    const pts = Math.round(trickPoints(l) * factor);
    const record = pts > p.bestTrick;
    p.bestTrick = Math.max(p.bestTrick, pts);
    p.maxSpin = Math.max(p.maxSpin, Math.abs(l.spin));
    p.maxFlips = Math.max(p.maxFlips, Math.abs(l.flips));
    if (l.grab && !p.grabs.includes(l.grab)) p.grabs.push(l.grab);
    if (trick && this.fromKick) p.kicks++;
    if (l.flips && Math.abs(l.spin) >= 360) p.cork = Math.max(p.cork, Math.abs(l.spin));
    this.earn(pts);
    const result = `${trickName(l, this.look.board)}${l.rough ? ' · rattrapé de justesse' : ''} · ${pts} points${factor > 1 ? ` (série ×${String(factor).replace('.', ',')})` : ''}${record && trick ? ' · record !' : ''}`;
    this.toast(result, trick);
    this.checkAchievements(trick ? result : '');
    this.saveProgress();
  }

  /** Fin d'une glisse sur un box : des points, surtout en travers ; elle compte dans la série. */
  private leftBox(l: Slide): void {
    if (l.length < 3) return;
    const p = this.progress;
    p.box = Math.max(p.box, l.length);
    p.boxAcross = Math.max(p.boxAcross, l.across);
    this.combo = { n: this.combo.n + 1, left: COMBO_TIME };
    const factor = comboFactor(this.combo.n);
    const pts = Math.round(slidePoints(l) * factor);
    this.earn(pts);
    const result = `${slideName(l, this.look.board)} · ${pts} points${factor > 1 ? ` (série ×${String(factor).replace('.', ',')})` : ''}`;
    this.toast(result, true);
    this.checkAchievements(result);
    this.saveProgress();
  }

  /** Caméra derrière le skieur, un peu au-dessus ; elle suit en douceur. */
  private placeCamera(snap: boolean, dt = 0): void {
    const w = this.world;
    const s = this.skier;
    if (!w || !s) return;
    this.raiseView(snap, dt);
    // La caméra suit la trace (pas les skis, qui peuvent être en travers), en douceur.
    const track = Math.hypot(s.speed, s.side) > 1 ? s.heading + Math.atan2(s.side, s.speed) : s.heading;
    if (snap) this.camHeading = track;
    else this.camHeading += wrap(track - this.camHeading) * Math.min(1, dt * 4);
    let fx = Math.sin(this.camHeading);
    let fy = Math.cos(this.camHeading);
    const id = this.settings.camera;
    const fov = 56 + Math.min(16, Math.max(0, s.speed - 8) * 0.45) + (id === 'head' ? 12 : 0);
    if (Math.abs(fov - this.camera.fov) > 0.05) {
      // Plus on va vite, plus l'angle de vue s'ouvre (sensation de vitesse).
      this.camera.fov += (fov - this.camera.fov) * (snap ? 1 : Math.min(1, dt * 3));
      this.camera.updateProjectionMatrix();
    }
    if (id === 'head') {
      // Dans ses yeux : la caméra suit la tête.
      const eye = snap ? new THREE.Vector3(s.x, s.z + CAMERAS.head.up, -s.y) : this.model.eyes(new THREE.Vector3());
      this.camPos.copy(eye);
      this.camera.position.copy(eye);
      const n = this.normal;
      const slope = -(n.x * fx - n.z * fy) / Math.max(n.y, 0.3);
      this.camera.lookAt(eye.x + fx * 10, eye.y + (s.air ? -2 : slope * 7 - 1.8), eye.z - fy * 10);
      return;
    }
    if (id === 'side') {
      // De côté, à droite et un peu devant : on voit toute la silhouette et la pente.
      const want = new THREE.Vector3(s.x + fy * 5 + fx * 1.2, s.z + CAMERAS.side.up, -(s.y - fx * 5 + fy * 1.2));
      if (snap) this.camPos.copy(want);
      else this.camPos.lerp(want, 1 - Math.exp(-dt * 12));
      this.camPos.y = Math.max(this.camPos.y, this.snowAt(w, this.camPos.x, -this.camPos.z) + 0.7);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(s.x, s.z + 0.85, -s.y);
      return;
    }
    const cam = CAMERAS[id];
    // Pendant un vrai saut, la caméra se rapproche et se décale un peu : on voit la figure, et toujours où l'on va retomber.
    const flying = s.air && s.airTime + timeToLand(s, this.land(w)) > 0.7 ? 1 : 0;
    this.airView = snap ? 0 : this.airView + (flying - this.airView) * (1 - Math.exp(-dt * (flying ? 4.5 : 2.2)));
    const close = this.airView;
    const back = (cam.back + s.speed * 0.075) * (1 - 0.4 * close);
    const up = (cam.up + s.speed * 0.035) * (1 - 0.35 * close);
    const turn = this.camHeading + AIR_ANGLE * close;
    fx = Math.sin(turn);
    fy = Math.cos(turn);
    // Contre un bâtiment, la caméra se rapproche et monte au lieu de passer dans les murs.
    let k = 1;
    while (k > 0.2 && this.walled(w, s.x - fx * back * k, s.y - fy * back * k, s.z + up)) k -= 0.1;
    k = Math.min(k, this.solids.sight(s.x, s.y, s.z + 1, s.x - fx * back, s.y - fy * back, s.z + up));
    const want = new THREE.Vector3(s.x - fx * back * k, s.z + up + (1 - k) * 1.4, -(s.y - fy * back * k));
    if (snap) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * (5 + 5 * close)));
    if (k < 1 && this.walled(w, this.camPos.x, -this.camPos.z, this.camPos.y)) this.camPos.copy(want);
    // Jamais sous la neige.
    const floor = this.snowAt(w, this.camPos.x, -this.camPos.z) + 1.4;
    if (this.camPos.y < floor) this.camPos.y = floor;
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(s.x + fx * (4 - 2.4 * close), s.z + 1 - 0.15 * close, -(s.y + fy * (4 - 2.4 * close)));
  }

  /** Part de l'image dont le skieur est remonté (0 : au milieu). */
  private raised = 0;
  /** Téléphone debout : quand les boutons des figures s'affichent, l'image remonte pour qu'ils ne cachent pas le skieur. */
  private raiseView(snap: boolean, dt: number): void {
    const { aspect } = this.camera;
    const inEyes = this.settings.camera === 'head';
    // Nivoculteur : le panneau du canon ne doit pas cacher le skieur.
    const to = inEyes ? 0 : this.free && this.field?.near ? 0.17 : aspect < 0.8 && (this.free || !this.figures.root.hidden) ? 0.13 : 0;
    this.raised = snap ? 0 : this.raised + (to - this.raised) * (1 - Math.exp(-dt * 6));
    if (this.raised > 0.002) this.camera.setViewOffset(aspect, 1, 0, this.raised, aspect, 1);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
  }

  /** Ce point est-il dans un bâtiment (ou à moins d'un mètre) ? */
  private walled(w: World, x: number, y: number, z: number): boolean {
    for (const [dx, dy] of [[0, 0], [0.9, 0], [-0.9, 0], [0, 0.9], [0, -0.9]]) {
      const b = buildingAt(w, x + dx, y + dy);
      if (b && z < heightAt(w, x, y) + b.height + 1.5) return true;
    }
    return false;
  }

  /** Avant de partir : la caméra tourne lentement au-dessus du domaine. */
  private orbitCamera(w: World, dt: number): void {
    this.orbit += dt * 0.05;
    const [W, S, E, N] = worldBbox(w);
    const cx = (W + E) / 2;
    const cy = (S + N) / 2;
    const rad = Math.max(E - W, N - S) * 0.55;
    let top = -Infinity;
    for (let i = 0; i < w.h.length; i += 97) top = Math.max(top, w.h[i]);
    const x = cx + Math.sin(this.orbit) * rad;
    const y = cy - Math.cos(this.orbit) * rad;
    this.camera.position.set(x, top + rad * 0.45, -y);
    this.camera.lookAt(cx, heightAt(w, cx, cy), -cy);
  }

  private groomHud(crew: GroomMode | SnowMode | PatrolMode): void {
    const r = crew.readout();
    this.speedEl.textContent = r.speed;
    this.altEl.textContent = r.alt;
    const key = `g:${r.dot}:${r.where}`;
    if (key === this.hudKey) return;
    this.hudKey = key;
    this.whereEl.replaceChildren(el('i', { class: `game-dot${r.dot ? '' : ' off'}`, style: r.dot ? `background:${r.dot}` : '' }), el('span', {}, r.where));
  }

  /** Manette, au volant : Start (pause) et B (caméra) ; le reste est dans groomMode.ts. */
  private groomPad(): void {
    const g = [...(navigator.getGamepads?.() ?? [])].find((x) => x?.connected);
    if (!g) return;
    const [camera, menu] = [!!g.buttons[1]?.pressed, !!g.buttons[9]?.pressed];
    if (menu && !this.padWas.menu) this.openPause();
    if (camera && !this.padWas.camera) this.nextCamera();
    this.padWas = { board: false, menu, camera };
  }

  private hudKey = '';
  private updateHud(w: World, s: Skier): void {
    this.speedEl.textContent = String(Math.round(s.speed * 3.6));
    this.altEl.textContent = `${Math.round(trueAltitude(w, s.z))} m`;
    const park = this.park.at(s.x, s.y);
    const p = park ? { kind: 'fun:snowpark', name: park.name } : pisteAt(w, s.x, s.y);
    const i = cellIndex(w, s.x, s.y);
    const key = p ? `p:${p.kind}:${p.name}` : i >= 0 && w.surf[i] === FOREST ? 'forest' : 'snow';
    if (key === this.hudKey) return;
    this.hudKey = key;
    if (p) {
      this.whereEl.replaceChildren(
        el('i', { class: 'game-dot', style: `background:${pisteColor(p.kind)}` }),
        el('span', {}, park ? park.name : p.name ? `${pisteLabel(p.kind)} · ${p.name}` : pisteLabel(p.kind)),
      );
    } else
      this.whereEl.replaceChildren(
        el('i', { class: 'game-dot off' }),
        el('span', {}, key === 'forest' ? 'Forêt : ça freine !' : 'Hors-piste : poudreuse'),
      );
  }

  // ---------- Découverte, descentes, défis ----------

  private loadProgress(w: World, src: GameSource): void {
    const station = this.opts.stationId();
    if (station !== this.progressFor) {
      this.progressFor = station;
      this.progress = parseProgress(localStorage.getItem(progressKey(station)));
      this.discovery = new Discovery(new Set(this.progress.found));
    }
    // Seules les pistes qui existent sur le terrain du jeu peuvent être découvertes.
    const present = new Set(w.piste);
    this.allPistes = discoverable(w.pistes.filter((_, i) => present.has(i + 1)));
    this.chList = challenges(w, src);
  }

  private saveProgress(now = false): void {
    if (!this.progressFor) return;
    window.clearTimeout(this.saveTimer);
    const save = () => localStorage.setItem(progressKey(this.progressFor), JSON.stringify(this.progress));
    if (now) save();
    else this.saveTimer = window.setTimeout(save, 1500);
  }

  /** Après chaque pas : distance, vitesse, sauts, pistes découvertes, chrono du défi. */
  private track(w: World, a: Skier, b: Skier, dt: number): void {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const p = this.progress;
    p.distance += d;
    p.maxSpeed = Math.max(p.maxSpeed, b.speed);
    if (b.air && !a.air) this.fromKick = this.park.lip(a.x, a.y);
    if (b.air) this.airTime += dt;
    else if (this.airTime > 0) {
      p.maxAir = Math.max(p.maxAir, this.airTime);
      this.airTime = 0;
    }
    if (this.run) {
      this.run.time += dt;
      this.run.dist += d;
      this.run.maxSpeed = Math.max(this.run.maxSpeed, b.speed);
    }
    const piste = pisteAt(w, b.x, b.y);
    const fresh = piste ? this.discovery.add(pisteKey(piste), d) : undefined;
    if (fresh) {
      p.found = [...new Set([...p.found, fresh])];
      const n = this.allPistes.filter((x) => p.found.includes(x.key)).length;
      this.toast(`Nouvelle piste découverte : ${piste!.name} (${n} sur ${this.allPistes.length})`);
      this.checkAchievements();
      this.saveProgress();
    }
    const ch = this.chrono;
    if (ch) {
      if (!ch.started && Math.hypot(b.x - ch.c.start[0], b.y - ch.c.start[1]) > 4) ch.started = true;
      if (ch.started) ch.t += dt;
      this.chronoEl.textContent = `Défi ${ch.c.name} · ${formatTime(ch.t)}`;
      if (ch.started && Math.hypot(b.x - ch.c.finish[0], b.y - ch.c.finish[1]) < FINISH_RADIUS) this.finishChallenge();
    }
    // Les exploits de vitesse, de saut et de distance : vérifiés de temps en temps.
    this.checkTimer += dt;
    if (this.checkTimer > 2) {
      this.checkTimer = 0;
      this.checkAchievements();
      this.saveProgress();
    }
  }

  private checkAchievements(after = ''): void {
    const fresh = newAchievements(this.progress, statsOf(this.progress, this.allPistes, this.chList));
    // Sous le résultat de la figure qu'on vient de réussir, sans l'effacer.
    const names = fresh.map((id) => `Exploit réussi : ${ACHIEVEMENTS.find((a) => a.id === id)?.label ?? id}`);
    if (names.length) this.toast([...(after ? [after] : []), ...names].join('\n'), true);
    if (fresh.length) this.saveProgress();
  }

  private startChallenge(c: Challenge): void {
    const w = this.world;
    if (!w) return;
    this.go({ label: c.name, type: 'piste', kind: c.kind, x: c.start[0], y: c.start[1], alt: heightAt(w, ...c.start) }, c);
    this.toast(`Défi ${c.name} : descends jusqu’en bas de la piste. Or en moins de ${formatTime(c.medals[0])} !`);
  }

  private finishChallenge(): void {
    const ch = this.chrono;
    if (!ch) return;
    this.chrono = undefined;
    this.flag.visible = false;
    const t = ch.t;
    const prev = this.progress.best[ch.c.key];
    const record = prev === undefined || t < prev;
    if (record) this.progress.best[ch.c.key] = t;
    const medal = medalFor(t, ch.c);
    this.chronoEl.textContent = `Défi ${ch.c.name} · ${formatTime(t)}${medal ? ` · ${medal}` : ''}`;
    window.setTimeout(() => !this.chrono && (this.chronoEl.hidden = true), 6000);
    this.toast(
      `Arrivée ! ${formatTime(t)}${medal ? ` : médaille ${medal === 'or' ? 'd’or' : medal === 'argent' ? 'd’argent' : 'de bronze'}` : ''}${
        record && prev !== undefined ? ' · nouveau record' : ''
      }${!medal ? ` (bronze en ${formatTime(ch.c.medals[2])})` : ''}`,
      true,
    );
    this.checkAchievements();
    this.saveProgress(true);
  }

  /** Fin d'une descente (on prend une remontée) : un petit bilan. */
  private endRun(): void {
    const r = this.run;
    this.run = undefined;
    if (this.chrono) {
      this.chrono = undefined;
      this.chronoEl.hidden = true;
      this.flag.visible = false;
    }
    if (r && r.dist > 150)
      this.toast(
        `Descente : ${formatDistance(r.dist)} en ${formatTime(r.time)} · vitesse max ${Math.round(r.maxSpeed * 3.6)} km/h${this.score.points ? ` · ${formatPoints(this.score.points)}` : ''}`,
      );
  }

  private toast(msg: string, big = false): void {
    // Les guillemets restent collés au mot : jamais « » » seul en début de ligne.
    this.toastEl.textContent = msg.replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»');
    this.toastEl.classList.toggle('big', big);
    this.toastEl.hidden = false;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.hidden = true), big ? 5000 : 3500);
  }

  // ---------- Remontées ----------

  private liftLabel(l: LiftLine): string {
    const type = LIFT_TYPES[l.kind as keyof typeof LIFT_TYPES]?.label ?? 'Remontée';
    return l.name ? `${type} ${l.name}` : type;
  }

  private liftKey = '';
  /** Près du départ d'une remontée, lentement : on propose de la prendre. */
  private updateBoard(s: Skier): void {
    const i = s.speed < 9 && !s.air ? boardable(this.lines, s.x, s.y) : -1;
    // Devant un canon, la touche « Agir » est prise : on écrit l'autre.
    const taken = this.field?.near ? mine.slots('act')[0] : undefined;
    const slot = mine.slots('lift').find((x) => !taken?.includes(x[0]));
    const key = slot ? mine.text(slot[0]) : '';
    if (i === this.nearLift && key === this.liftKey) return;
    this.nearLift = i;
    this.liftKey = key;
    this.boardBtn.hidden = i < 0;
    if (i >= 0) this.boardBtn.replaceChildren(icon('chair-lift'), `Monter : ${this.liftLabel(this.lines[i])}`, key ? el('kbd', {}, key) : '');
  }

  private board(): void {
    if (this.ride || this.nearLift < 0 || !this.skier) return;
    const l = this.lines[this.nearLift];
    const no = this.crew === this.patrol ? this.patrol.refuses(l.type) : '';
    if (no) return this.toast(no);
    this.endRun();
    this.ride = { lift: this.nearLift, s: 0 };
    this.film.clear();
    this.backHeld = false;
    this.root.classList.add('riding');
    this.nearLift = -1;
    this.boardBtn.hidden = true;
    this.trickEl.hidden = true;
    this.endCombo();
    this.skipBtn.hidden = false;
    this.pads.hidden = true;
    this.model.setSeated(l.type === 'chair');
    this.model.root.visible = l.type !== 'cabin';
    this.speedEl.textContent = String(Math.round(l.speed * 3.6));
    const kind = LIFT_TYPES[l.kind as keyof typeof LIFT_TYPES]?.label ?? 'Remontée';
    this.whereEl.replaceChildren(icon('chair-lift', 16), el('span', {}, l.name ? `${kind} · ${l.name}` : kind));
    this.hudKey = '';
    this.rideCamera(l, this.ride, true);
  }

  /** En haut : on descend de la remontée, un peu au-delà de la gare, prêt à skier. */
  private arrive(): void {
    const w = this.world;
    const r = this.ride;
    if (!w || !r) return;
    const l = this.lines[r.lift];
    const ground = this.land(w);
    const top = l.pts[l.pts.length - 1];
    const before = l.pts[l.pts.length - 2];
    const [x, y] = this.freeAt(w, ...landingSpot(w, [top[0], top[1]], [before[0], before[1]]));
    this.ride = undefined;
    this.root.classList.remove('riding');
    this.skipBtn.hidden = true;
    this.pads.hidden = !coarse();
    this.model.setSeated(false);
    this.model.root.visible = true;
    this.skier = { ...startSkier(x, y, this.freeWay(w, x, y, downhill(ground, x, y, 8)), ground), speed: 1 };
    this.film.clear();
    this.run = { time: 0, dist: 0, maxSpeed: 0 };
    this.steer = 0;
    // Arrivée directe : les clients sont restés en bas, il y en a d'autres ici.
    if (this.crowdOn && this.crowd!.around(this.skier, 260) < this.crowd!.clients.length / 3) this.crowd!.fill(this.skier);
    this.placeCamera(true);
  }

  /** Le siège où l'on est assis (ou la perche qu'on tient), pour ce qu'on y emmène. */
  private seatNow(): { type: LiftLine['type']; x: number; y: number; z: number; heading: number } | undefined {
    const [l, w] = [this.ride && this.lines[this.ride.lift], this.world];
    if (!l || !w) return undefined;
    const p = cableAt(l, this.ride!.s, l.side);
    return { type: l.type, x: p.x, y: p.y, z: l.type === 'chair' ? p.z - SEAT_DROP : heightAt(w, p.x, p.y), heading: p.heading };
  }

  private drawRider(w: World, l: LiftLine, r: Ride): void {
    const p = cableAt(l, r.s, l.side);
    const gz = heightAt(w, p.x, p.y);
    // Bien au fond du siège, le dos contre le dossier.
    if (l.type === 'chair') {
      p.x -= Math.sin(p.heading) * 0.13;
      p.y -= Math.cos(p.heading) * 0.13;
    }
    // Assis sur un télésiège ; debout sur la neige à la perche ou sur le tapis.
    this.model.update(
      {
        x: p.x,
        y: p.y,
        z: gz,
        heading: p.heading,
        ground: (x, y) => meshHeight(w, x, y, this.fine.step) + (l.type === 'carpet' ? 0.17 : 0),
        speed: 0,
        turnG: 0,
        toFall: 0,
        steep: 0,
        air: false,
        spin: 0,
        flip: 0,
        fakie: false,
        charge: 0,
        brake: false,
        push: false,
        fallen: 0,
        sink: 0,
        ...(l.type === 'chair' ? { seat: p.z - SEAT_DROP } : {}),
        tow: l.type === 'tbar',
      },
      this.lastDt,
    );
    if (this.skier) Object.assign(this.skier, { x: p.x, y: p.y, z: gz, heading: p.heading, speed: l.speed, vz: 0, air: false, fakie: false });
    this.altEl.textContent = `${Math.round(trueAltitude(w, gz))} m · ${Math.round((r.s / l.length) * 100)} %`;
  }

  /** Caméra derrière le siège (ou la cabine), un peu au-dessus, qui regarde vers le haut de la ligne. */
  private rideCamera(l: LiftLine, r: Ride, snap: boolean, dt = 0): void {
    const w = this.world;
    if (!w) return;
    const p = cableAt(l, r.s, l.side);
    const fx = Math.sin(p.heading);
    const fy = Math.cos(p.heading);
    const onSnow = l.type === 'tbar' || l.type === 'carpet';
    const back = l.type === 'cabin' ? 14 : onSnow ? 5.2 : 7;
    const lift = l.type === 'chair' ? -0.5 : l.type === 'cabin' ? 2 : 0.5;
    const baseZ = l.type === 'chair' || l.type === 'cabin' ? p.z - SEAT_DROP : heightAt(w, p.x, p.y);
    const want = new THREE.Vector3(p.x - fx * back, baseZ + lift + 1.5, -(p.y - fy * back));
    if (snap) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * 4));
    const floor = heightAt(w, this.camPos.x, -this.camPos.z) + 1.4;
    if (this.camPos.y < floor) this.camPos.y = floor;
    this.camera.position.copy(this.camPos);
    // Au téléski ou sur le tapis, on regarde juste devant le skieur : il reste à l'image en montée raide.
    const ahead = cableAt(l, Math.min(l.length, r.s + (onSnow ? 3.5 : 25)), l.side);
    this.camera.lookAt(ahead.x, onSnow ? heightAt(w, ahead.x, ahead.y) + 1.1 : ahead.z - SEAT_DROP, -ahead.y);
  }

  /** Pour les essais automatiques. */
  debugState(): { playing: boolean; parks?: { name: string; kicks: number; boxes: number }[]; film: number; skier?: Skier; departures: number; cells?: number; lifts: { name: string; type: string; bottom: number[] }[]; ride?: Ride; near: number; progress: Progress; challenges: number; cannons: number; cannon?: { x: number; y: number }; lance?: { x: number; y: number }; buildings: number; poles: unknown; chrono?: { key: string; t: number } } {
    return {
      playing: this.playing,
      skier: this.skier,
      departures: this.deps.length,
      parks: this.world?.parks.map((p) => ({ name: p.name, kicks: p.modules.filter((m) => m.type === 'kick').length, boxes: p.modules.filter((m) => m.type === 'box').length })),
      film: this.film.length,
      cells: this.world ? this.world.cols * this.world.rows : undefined,
      lifts: this.lines.map((l) => ({ name: l.name, type: l.type, bottom: l.pts[0] })),
      ride: this.ride,
      near: this.nearLift,
      progress: this.progress,
      challenges: this.chList.length,
      cannons: this.world?.cannons.length ?? 0,
      cannon: this.world?.cannons.find((c) => c.kind === 'snow_cannon'),
      lance: this.world?.cannons.find((c) => c.kind === 'snow_lance'),
      buildings: this.world?.buildings.length ?? 0,
      poles: { ...this.poles?.userData, zones: this.zones, cell: this.world?.cell, pieces: this.world ? borderPieces(this.world).length : 0, borders: this.world?.borders.length },
      chrono: this.chrono ? { key: this.chrono.c.key, t: this.chrono.t } : undefined,
    };
  }
}
