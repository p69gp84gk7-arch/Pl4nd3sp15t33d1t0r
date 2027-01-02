/**
 * Pictogrammes de l'application : de petits dessins au trait (bibliothèque
 * Lucide), utilisés à la fois dans l'interface (boutons, listes) et sur la
 * carte (pastilles des services, légende imprimée). Pas d'emoji : leur aspect
 * change d'un appareil à l'autre.
 *
 * Un « glyphe » est une chaîne : `i:nom` désigne un pictogramme de la liste
 * ci-dessous, tout autre texte (« WC », « P », « € »…) est écrit tel quel.
 */
import {
  Anchor,
  Mouse,
  CloudOff,
  HardDrive,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowBigUp,
  ChevronsUp,
  Gamepad2,
  ArrowUpToLine,
  Axe,
  Baby,
  CalendarDays,
  ChartColumn,
  KeyRound,
  UserPlus,
  Binoculars,
  BookOpen,
  Bus,
  CableCar,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Church,
  CircleCheck,
  CircleDot,
  Clock,
  Coffee,
  Cog,
  Cross,
  Crosshair,
  Download,
  Droplet,
  Eye,
  EyeOff,
  FerrisWheel,
  FileText,
  Fence,
  Flag,
  FolderOpen,
  Footprints,
  Hourglass,
  House,
  ImageDown,
  Landmark,
  Layers,
  Paintbrush,
  LifeBuoy,
  Link,
  LogOut,
  List,
  MapPin,
  Map as MapIcon,
  Menu,
  Monitor,
  Mountain,
  MountainSnow,
  MousePointer2,
  Palette,
  PanelLeft,
  Pencil,
  Pill,
  Minus,
  Plus,
  Printer,
  RectangleHorizontal,
  RectangleVertical,
  Redo2,
  RefreshCw,
  Rocket,
  Rewind,
  RotateCcw,
  Rotate3d,
  RotateCw,
  Sandwich,
  Save,
  Scan,
  Scissors,
  Search,
  Send,
  Settings,
  Sheet,
  ShoppingCart,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Spline,
  Sprout,
  Star,
  Store,
  Tag,
  Tent,
  Timer,
  ToyBrick,
  TrafficCone,
  Trash2,
  Trees,
  Turtle,
  Undo2,
  Upload,
  Utensils,
  Wrench,
  X,
  Zap,
  ArrowRightToLine,
  MoveVertical,
  Eraser,
  Info,
  LayoutDashboard,
  Move,
  Type,
  Pentagon,
  CloudUpload,
  CloudDownload,
  Stethoscope,
  History,
  Frame,
  Expand,
  Users,
  GripVertical,
  Play,
  Pause,
  CircleStop,
  LocateFixed,
  Route,
  Gauge,
  TrendingDown,
  TrendingUp,
  Moon,
  ChevronLeft,
  Compass,
  Equal,
  ChevronUp,
  Triangle,
  Circle,
  ListOrdered,
  Copy,
  Keyboard,
  Shovel,
  Tractor,
  Cable,
  Radar,
  Fan,
  Hammer,
  Package,
  Power,
  TriangleAlert,
  Wind,
  DoorOpen,
  Thermometer,
  Bandage,
  BedSingle,
  Flame,
  Ambulance,
  Helicopter,
  Radio,
  Siren,
  HeartPulse,
} from 'lucide';

type IconNode = [tag: string, attrs: Record<string, string | number | undefined>][];

/** Luge : patin recourbé et siège (pas de luge dans Lucide). */
const SLED: IconNode = [
  ['path', { d: 'M2 18h16a3 3 0 0 0 3-3' }],
  ['path', { d: 'M5 13h13' }],
  ['path', { d: 'M7 13v5' }],
  ['path', { d: 'M15 13v5' }],
  ['path', { d: 'M5 13 4 10' }],
];

/** Télésiège : câble, suspente et siège. */
const CHAIR_LIFT: IconNode = [
  ['path', { d: 'M2 4 22 9' }],
  ['path', { d: 'M12 6.5V12' }],
  ['path', { d: 'M8 12h8' }],
  ['path', { d: 'M8 12v6h8' }],
  ['path', { d: 'M16 18l2 3' }],
];

/** Téléski : câble, perche et disque. */
const DRAG_LIFT: IconNode = [
  ['path', { d: 'M2 4 22 9' }],
  ['path', { d: 'M12 6.5 9 17' }],
  ['circle', { cx: 8.5, cy: 19, r: 2 }],
];

/** Télécabine : câble et cabine fermée avec fenêtres. */
const GONDOLA: IconNode = [
  ['path', { d: 'M2 4 22 8' }],
  ['path', { d: 'M12 6v4' }],
  ['rect', { x: 6, y: 10, width: 12, height: 11, rx: 2 }],
  ['path', { d: 'M6 15h12' }],
  ['path', { d: 'M12 10v5' }],
];

/** Tapis roulant : bande et flèche. */
const CARPET: IconNode = [
  ['rect', { x: 2, y: 14, width: 20, height: 6, rx: 3 }],
  ['path', { d: 'M6 9h11' }],
  ['path', { d: 'M14 6l3 3-3 3' }],
];

const ICONS = {
  'arrow-down-to-line': ArrowDownToLine,
  swap: ArrowLeftRight,
  'arrow-up-to-line': ArrowUpToLine,
  'arrow-right-to-line': ArrowRightToLine,
  axe: Axe,
  gamepad: Gamepad2,
  'arrow-big-up': ArrowBigUp,
  'chevrons-up': ChevronsUp,
  baby: Baby,
  calendar: CalendarDays,
  chart: ChartColumn,
  key: KeyRound,
  'user-plus': UserPlus,
  binoculars: Binoculars,
  'book-open': BookOpen,
  bus: Bus,
  'cable-car': CableCar,
  'chair-lift': CHAIR_LIFT,
  'drag-lift': DRAG_LIFT,
  gondola: GONDOLA,
  carpet: CARPET,
  info: Info,
  layout: LayoutDashboard,
  move: Move,
  type: Type,
  pentagon: Pentagon,
  'cloud-upload': CloudUpload,
  'cloud-download': CloudDownload,
  'cloud-off': CloudOff,
  'hard-drive': HardDrive,
  stethoscope: Stethoscope,
  history: History,
  frame: Frame,
  expand: Expand,
  users: Users,
  grip: GripVertical,
  camera: Camera,
  check: Check,
  'chevron-down': ChevronDown,
  'chevron-right': ChevronRight,
  church: Church,
  'circle-check': CircleCheck,
  'circle-dot': CircleDot,
  clock: Clock,
  coffee: Coffee,
  cog: Cog,
  cross: Cross,
  crosshair: Crosshair,
  download: Download,
  droplet: Droplet,
  eraser: Eraser,
  eye: Eye,
  'eye-off': EyeOff,
  'ferris-wheel': FerrisWheel,
  'file-text': FileText,
  fence: Fence,
  flag: Flag,
  'folder-open': FolderOpen,
  footprints: Footprints,
  hourglass: Hourglass,
  house: House,
  copy: Copy,
  keyboard: Keyboard,
  mouse: Mouse,
  'image-down': ImageDown,
  landmark: Landmark,
  layers: Layers,
  'life-buoy': LifeBuoy,
  link: Link,
  'log-out': LogOut,
  list: List,
  'map-pin': MapPin,
  map: MapIcon,
  menu: Menu,
  monitor: Monitor,
  mountain: Mountain,
  'mountain-snow': MountainSnow,
  'move-vertical': MoveVertical,
  pointer: MousePointer2,
  palette: Palette,
  'panel-left': PanelLeft,
  pencil: Pencil,
  pill: Pill,
  plus: Plus,
  minus: Minus,
  printer: Printer,
  'rect-h': RectangleHorizontal,
  'rect-v': RectangleVertical,
  redo: Redo2,
  refresh: RefreshCw,
  rocket: Rocket,
  rewind: Rewind,
  'rotate-ccw': RotateCcw,
  'rotate-cw': RotateCw,
  'rotate-3d': Rotate3d,
  brush: Paintbrush,
  sandwich: Sandwich,
  save: Save,
  scan: Scan,
  scissors: Scissors,
  search: Search,
  send: Send,
  settings: Settings,
  sheet: Sheet,
  'shopping-cart': ShoppingCart,
  sled: SLED,
  sliders: SlidersHorizontal,
  snowflake: Snowflake,
  sparkles: Sparkles,
  spline: Spline,
  sprout: Sprout,
  star: Star,
  store: Store,
  tag: Tag,
  tent: Tent,
  timer: Timer,
  'toy-brick': ToyBrick,
  'traffic-cone': TrafficCone,
  trash: Trash2,
  trees: Trees,
  turtle: Turtle,
  undo: Undo2,
  upload: Upload,
  utensils: Utensils,
  wrench: Wrench,
  x: X,
  zap: Zap,
  play: Play,
  pause: Pause,
  stop: CircleStop,
  locate: LocateFixed,
  route: Route,
  gauge: Gauge,
  'trending-down': TrendingDown,
  'trending-up': TrendingUp,
  moon: Moon,
  'chevron-left': ChevronLeft,
  compass: Compass,
  equal: Equal,
  'chevron-up': ChevronUp,
  triangle: Triangle,
  circle: Circle,
  'list-ordered': ListOrdered,
  shovel: Shovel,
  tractor: Tractor,
  cable: Cable,
  anchor: Anchor,
  radar: Radar,
  fan: Fan,
  hammer: Hammer,
  package: Package,
  power: Power,
  alert: TriangleAlert,
  wind: Wind,
  door: DoorOpen,
  thermometer: Thermometer,
  bandage: Bandage,
  bed: BedSingle,
  flame: Flame,
  ambulance: Ambulance,
  helicopter: Helicopter,
  radio: Radio,
  siren: Siren,
  'heart-pulse': HeartPulse,
} satisfies Record<string, IconNode>;

export type IconName = keyof typeof ICONS;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Vrai si le glyphe désigne un pictogramme (et non un texte). */
export function isIconGlyph(glyph: string): boolean {
  return glyph.startsWith('i:') && glyph.slice(2) in ICONS;
}

function nodeOf(glyph: string): IconNode | null {
  if (!glyph.startsWith('i:')) return null;
  return (ICONS as Record<string, IconNode>)[glyph.slice(2)] ?? null;
}

/** Pictogramme prêt à poser dans la page (il prend la couleur du texte). */
export function icon(name: IconName, size = 16, cls = ''): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const attrs: Record<string, string> = {
    width: String(size),
    height: String(size),
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    class: cls ? `ico ${cls}` : 'ico',
  };
  for (const [k, v] of Object.entries(attrs)) svg.setAttribute(k, v);
  for (const [tag, a] of ICONS[name] as IconNode) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(a)) if (v !== undefined && k !== 'key') child.setAttribute(k, String(v));
    svg.append(child);
  }
  return svg;
}

/** Glyphe (pictogramme ou court texte) pour l'interface. */
export function glyphNode(glyph: string, size = 14): Node {
  const node = nodeOf(glyph);
  if (node) return icon(glyph.slice(2) as IconName, size);
  const s = document.createElement('span');
  s.className = 'glyph-text';
  s.textContent = glyph;
  return s;
}

const num = (v: string | number | undefined, d = 0): number => (v === undefined ? d : Number(v));

/**
 * Dessine un glyphe centré en (cx, cy) dans un carré de `size` pixels.
 * `weight` épaissit le trait (2 = trait normal de Lucide).
 */
export function drawGlyph(
  ctx: CanvasRenderingContext2D,
  glyph: string,
  cx: number,
  cy: number,
  size: number,
  color: string,
  weight = 2.2,
): void {
  const node = nodeOf(glyph);
  ctx.save();
  if (!node) {
    const fs = glyph.length >= 3 ? size * 0.55 : glyph.length === 2 ? size * 0.7 : size * 0.9;
    ctx.font = `bold ${fs}px system-ui, "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(glyph, cx, cy + fs * 0.05);
    ctx.restore();
    return;
  }
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  for (const [tag, a] of node) {
    if (tag === 'path') {
      ctx.stroke(new Path2D(String(a.d)));
      continue;
    }
    ctx.beginPath();
    if (tag === 'circle') ctx.arc(num(a.cx), num(a.cy), num(a.r), 0, Math.PI * 2);
    else if (tag === 'ellipse') ctx.ellipse(num(a.cx), num(a.cy), num(a.rx), num(a.ry), 0, 0, Math.PI * 2);
    else if (tag === 'rect') {
      const r = num(a.rx, num(a.ry));
      if (r > 0 && ctx.roundRect) ctx.roundRect(num(a.x), num(a.y), num(a.width), num(a.height), r);
      else ctx.rect(num(a.x), num(a.y), num(a.width), num(a.height));
    } else if (tag === 'line') {
      ctx.moveTo(num(a.x1), num(a.y1));
      ctx.lineTo(num(a.x2), num(a.y2));
    } else if (tag === 'polyline' || tag === 'polygon') {
      const pts = String(a.points).trim().split(/[\s,]+/).map(Number);
      for (let i = 0; i + 1 < pts.length; i += 2) {
        if (i === 0) ctx.moveTo(pts[i], pts[i + 1]);
        else ctx.lineTo(pts[i], pts[i + 1]);
      }
      if (tag === 'polygon') ctx.closePath();
    }
    ctx.stroke();
  }
  ctx.restore();
}
