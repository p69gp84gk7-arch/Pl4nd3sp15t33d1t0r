/**
 * L'éditeur : outils de dessin (pistes, remontées, chemins, services…),
 * sélection d'un objet et modification de sa forme.
 *
 * Les objets du plan vivent dans le `PlanStore`. La bibliothèque terra-draw
 * ne sert que pendant un tracé ou pendant la modification d'une forme.
 */
import type { IconName } from '../ui/glyphs';
import type { Geometry } from 'geojson';
import {
  TerraDraw,
  TerraDrawLineStringMode,
  TerraDrawPointMode,
  TerraDrawPolygonMode,
  TerraDrawSelectMode,
  type GeoJSONStoreFeatures,
} from 'terra-draw';
import { TerraDrawMapLibreGLAdapter } from 'terra-draw-maplibre-gl-adapter';
import maplibregl, { type MapMouseEvent, type MapTouchEvent } from 'maplibre-gl';
import type { CalqueId } from '../map/calques';
import type { PlanMap } from '../map/planMap';
import type { PlanLayerId } from '../osm/convert';
import { kindsFor, type Shape, shapeOf } from './schema';
import { newUserId, type EditableFeature, type PlanStore } from './store';
import {
  canDelete,
  deleteVertex,
  type EditableGeometry,
  extendLine,
  insertAfter,
  nearestVertex,
  splitLine,
  vertices,
} from './vertexTools';

export interface Tool {
  id: string;
  label: string;
  icon: IconName;
  layer?: PlanLayerId;
  shape?: Shape;
  /** Type proposé par défaut au premier tracé. */
  defaultKind?: string;
  /** Termine automatiquement le tracé après N points (2 pour une remontée). */
  finishAfter?: number;
  /** Type toujours utilisé par cet outil (ex. « forêt effacée »). */
  fixedKind?: string;
  /** L'outil reste actif après chaque objet posé (balises d'orientation 1, 2, 3…). */
  keep?: boolean;
  /** Outil sans bouton propre : c'est le bouton de cet outil-là qui s'allume. */
  parent?: string;
  /** Touche du clavier qui choisit cet outil. */
  key?: string;
  /** Commence un nouveau groupe dans la barre (petit trait au-dessus). */
  group?: boolean;
  hint: string;
}

const LINE_HINT =
  'Touchez la carte pour poser les points. Touchez à nouveau le dernier point (ou Entrée) pour terminer. Échap pour annuler.';

export const TOOLS: Tool[] = [
  { id: 'select', key: 'S', label: 'Sélection', icon: 'pointer', hint: 'Touchez un objet pour voir et modifier sa fiche.' },
  { id: 'piste', key: 'P', group: true, label: 'Piste', icon: 'spline', layer: 'pistes', shape: 'line', defaultKind: 'bleue', hint: LINE_HINT },
  {
    id: 'lift',
    key: 'R',
    label: 'Remontée',
    icon: 'cable-car',
    layer: 'lifts',
    shape: 'line',
    defaultKind: 'chair_lift',
    finishAfter: 2,
    hint: 'Touchez la gare du bas, puis la gare du haut. Échap pour annuler.',
  },
  {
    id: 'beginner',
    key: 'D',
    label: 'Espace débutant',
    icon: 'sprout',
    layer: 'pistes',
    shape: 'area',
    fixedKind: 'debutant',
    hint: 'Dessinez l’espace débutant (compté comme une piste verte) : touchez les coins, puis le premier point pour fermer. Son pictogramme se place au milieu.',
  },
  {
    id: 'rando',
    key: 'K',
    label: 'Ski de rando',
    icon: 'mountain-snow',
    layer: 'pistes',
    shape: 'line',
    fixedKind: 'rando',
    hint: `Itinéraire de ski de randonnée (tracé en tirets). ${LINE_HINT}`,
  },
  { id: 'path', key: 'C', label: 'Chemin', icon: 'footprints', layer: 'paths', shape: 'line', hint: LINE_HINT },
  { id: 'poi', key: 'V', group: true, label: 'Service', icon: 'map-pin', layer: 'pois', shape: 'point', defaultKind: 'restaurant', hint: 'Touchez la carte pour placer le service.' },
  {
    id: 'info',
    key: 'I',
    label: 'Point info',
    icon: 'info',
    layer: 'pois',
    shape: 'point',
    fixedKind: 'info',
    hint: 'Touchez la carte pour placer un point d’information.',
  },
  {
    id: 'equip',
    key: 'N',
    group: true,
    label: 'Canon, pylône',
    icon: 'snowflake',
    layer: 'equipment',
    shape: 'point',
    hint: "Touchez la carte pour placer l'équipement.",
  },
  { id: 'net', key: 'F', label: 'Filet, barrière', icon: 'fence', layer: 'equipment', shape: 'line', defaultKind: 'net', hint: LINE_HINT },
  {
    id: 'fun',
    key: 'L',
    group: true,
    label: 'Espace ludique',
    icon: 'sparkles',
    layer: 'fun',
    shape: 'area',
    defaultKind: 'snowpark',
    hint: 'Dessinez la zone (snowpark, luge, espace enfants…) : touchez les coins, puis le premier point pour fermer. Sa pastille se place au milieu.',
  },
  {
    id: 'badge',
    key: 'T',
    label: 'Pastille',
    icon: 'circle-dot',
    layer: 'fun',
    shape: 'point',
    defaultKind: 'luge',
    hint: 'Touchez la carte pour poser une pastille d’information (luge, snowpark…).',
  },
  {
    id: 'orient',
    key: 'B',
    label: 'Balise numérotée',
    icon: 'compass',
    layer: 'orienteering',
    shape: 'point',
    fixedKind: 'control',
    keep: true,
    hint: 'Touchez la carte pour poser les balises du parcours d’orientation, une par une : elles se numérotent toutes seules. Échap ou « Sélection » pour arrêter.',
  },
  {
    id: 'orient-start',
    label: 'Départ du parcours',
    icon: 'triangle',
    layer: 'orienteering',
    shape: 'point',
    fixedKind: 'start',
    parent: 'orient',
    hint: 'Touchez la carte pour placer le départ du parcours (triangle).',
  },
  {
    id: 'orient-finish',
    label: 'Arrivée du parcours',
    icon: 'circle',
    layer: 'orienteering',
    shape: 'point',
    fixedKind: 'finish',
    parent: 'orient',
    hint: 'Touchez la carte pour placer l’arrivée du parcours (double rond).',
  },
  {
    id: 'clearing',
    key: 'X',
    group: true,
    label: 'Effacer forêt',
    icon: 'axe',
    layer: 'forest',
    shape: 'area',
    fixedKind: 'clearing',
    hint: 'Entourez la forêt à effacer : touchez les coins, puis le premier point pour fermer. Les arbres disparaissent dans la zone.',
  },
  {
    id: 'sector',
    key: 'E',
    label: 'Secteur',
    icon: 'pentagon',
    layer: 'skiArea',
    shape: 'area',
    fixedKind: 'sector',
    hint: 'Entourez un secteur du domaine (ex. « Céciré », « Lac ») : touchez les coins, puis le premier point pour fermer. Donnez-lui son nom dans la fiche.',
  },
  {
    id: 'area',
    key: 'Z',
    label: 'Zone (forêt…)',
    icon: 'trees',
    layer: 'forest',
    shape: 'area',
    hint: 'Touchez la carte pour poser les coins de la zone. Touchez le premier point pour la fermer. Échap pour annuler.',
  },
];

const SHAPE_MODE: Record<Shape, string> = { point: 'point', line: 'linestring', area: 'polygon' };
const LIFT_MODE = 'linestring-2pts';

export interface EditorEvents {
  /** Sélection changée (undefined = plus rien de sélectionné). */
  onSelect(id: string | undefined): void;
  onToolChange(tool: Tool): void;
  /** Début / fin de la modification de forme. */
  onShapeEdit(editing: boolean): void;
  /** Message à afficher (erreur ou info). */
  onMessage(msg: string): void;
  /** Point touché pendant la modification d'une forme (undefined = aucun). */
  onVertex?(info: VertexInfo | undefined): void;
  /** Un objet vient d'être supprimé (pour proposer de le remettre). */
  onDelete?(feature: EditableFeature): void;
}

/** Le point d'un tracé touché pendant la modification de sa forme, et ce qu'on peut en faire. */
export interface VertexInfo {
  index: number;
  count: number;
  /** Position à l'écran (pixels), pour placer la palette d'outils. */
  x: number;
  y: number;
  isLine: boolean;
  canDelete: boolean;
  canSplit: boolean;
  /** Bout de ligne : on peut la prolonger depuis ce point. */
  end?: 'start' | 'end';
  /** En train de prolonger la ligne : chaque toucher ajoute un point. */
  extending: boolean;
}

/** Une copie de l'objet, décalée d'une quinzaine de mètres vers le sud-est. */
export function duplicate(f: EditableFeature, id: string): EditableFeature {
  const { osmId: _osm, edited: _edited, ref: _ref, ...rest } = f.properties;
  const shift = (c: unknown): unknown =>
    Array.isArray(c) ? (typeof c[0] === 'number' ? [c[0] + 0.00014, (c[1] as number) - 0.0001, ...c.slice(2)] : c.map(shift)) : c;
  const g = structuredClone(f.geometry);
  if ('coordinates' in g) (g as { coordinates: unknown }).coordinates = shift(g.coordinates);
  return { ...f, geometry: g, properties: { ...rest, id, source: 'user' } };
}

export class Editor {
  readonly draw: TerraDraw;
  tool: Tool = TOOLS[0];
  selectedId: string | undefined;
  /** Objet dont on modifie la forme (masqué de la carte pendant ce temps). */
  shapeEditId: string | undefined;
  private drawId: string | undefined;
  /** Point actif de la forme en cours de modification. */
  private activeVertex: number | undefined;
  /** Prolongement d'une ligne en cours, depuis ce bout. */
  private extendFrom: 'start' | 'end' | undefined;
  private lastFinish = 0;
  /** Dernier type choisi pour chaque calque/forme (proposé au tracé suivant). */
  private lastKind = new Map<string, string>();
  /** false quand l'onglet « Ouverture des pistes » est affiché : la carte n'est plus éditable. */
  active = true;
  /**
   * Complète un objet qui vient d'être dessiné avant de l'ajouter (numéro et parcours
   * d'une balise d'orientation). Renvoie null si l'objet a été traité autrement.
   */
  prepare?: (feature: EditableFeature) => EditableFeature | null;
  /** Vrai si ce point de l'écran appartient à autre chose (une bulle de statut) : l'éditeur l'ignore. */
  blockPoint?: (p: { x: number; y: number }) => boolean;
  /** Point sélectionné (canon, service…) en train d'être déplacé au doigt ou à la souris. */
  private drag: { id: string; x: number; y: number; moved: boolean; marker?: maplibregl.Marker; at?: [number, number] } | undefined;

  constructor(
    private planMap: PlanMap,
    private store: PlanStore,
    private events: EditorEvents,
  ) {
    const editable = {
      feature: {
        draggable: true,
        coordinates: { draggable: true, midpoints: true, deletable: true },
      },
    };
    this.draw = new TerraDraw({
      adapter: new TerraDrawMapLibreGLAdapter({ map: planMap.map, coordinatePrecision: 7 }),
      modes: [
        new TerraDrawSelectMode({
          flags: { point: { feature: { draggable: true } }, linestring: editable, polygon: editable },
          // Un objet en cours de modification reste sélectionné jusqu'à « Valider ».
          allowManualDeselection: false,
        }),
        new TerraDrawPointMode(),
        new TerraDrawLineStringMode(),
        new TerraDrawLineStringMode({ modeName: LIFT_MODE, finishOnNthCoordinate: 2 }),
        new TerraDrawPolygonMode(),
      ],
    });
    // La bibliothèque de dessin ne peut démarrer qu'une fois la carte chargée.
    void planMap.whenReady().then(() => this.draw.start());
    this.draw.on('finish', (id, ctx) => {
      if (ctx.action === 'draw') this.finishDrawing(String(id));
    });

    planMap.map.on('click', (e) => {
      if (!this.active) return;
      if (!this.shapeEditId && this.blockPoint?.(e.point)) return;
      if (this.shapeEditId) {
        this.onShapeEditTap(e.point, [e.lngLat.lng, e.lngLat.lat]);
        return;
      }
      if (this.tool.id !== 'select') return;
      // Le clic qui termine un tracé ne doit pas aussi fermer la fiche du nouvel objet.
      if (performance.now() - this.lastFinish < 500) return;
      const hit = planMap.featuresAt(e.point).find((f) => typeof f.properties?.id === 'string');
      this.select(hit ? String(hit.properties.id) : undefined);
    });
    // La palette suit le point quand la carte bouge.
    planMap.map.on('move', () => {
      if (this.activeVertex !== undefined) this.emitVertex();
    });
    // La souris bouge plus souvent que l'écran ne se redessine : une recherche par image suffit.
    let hover: { x: number; y: number } | undefined;
    planMap.map.on('mousemove', (e) => {
      if (this.drag) return this.dragMove(e);
      if (!hover) requestAnimationFrame(() => {
        const p = hover;
        hover = undefined;
        if (!p || this.drag || !this.active || this.tool.id !== 'select' || this.shapeEditId || planMap.map.isMoving()) return;
        planMap.map.getCanvas().style.cursor = this.nearSelectedPoint(p) ? 'move' : planMap.featuresAt(p).length ? 'pointer' : '';
      });
      hover = e.point;
    });
    // Déplacer un point sélectionné (canon, pylône, service…) en le faisant glisser.
    planMap.map.on('mousedown', (e) => this.dragStart(e));
    planMap.map.on('touchstart', (e) => {
      if (e.points.length === 1) this.dragStart(e);
    });
    planMap.map.on('touchmove', (e) => {
      if (this.drag) this.dragMove(e);
    });
    planMap.map.on('mouseup', () => this.dragEnd());
    planMap.map.on('touchend', () => this.dragEnd());
    planMap.map.on('touchcancel', () => this.dragEnd(true));

    store.onChange(() => {
      if (this.selectedId && !store.get(this.selectedId)) this.select(undefined);
      this.render();
    });
  }

  /** Redessine la carte (sans l'objet dont la forme est en cours de modification ou qu'on déplace). */
  render(): void {
    const hidden = [this.shapeEditId, this.drag?.moved ? this.drag.id : undefined].filter((v): v is string => !!v);
    this.planMap.setData(this.store.toCollection(hidden.length ? new Set(hidden) : undefined));
  }

  // ---------- Déplacer un point en le faisant glisser ----------

  /** Le point sélectionné, s'il est sous le doigt (à 22 pixels près). */
  private nearSelectedPoint(p: { x: number; y: number }): string | undefined {
    const id = this.selectedId;
    const g = id ? this.store.get(id)?.geometry : undefined;
    if (!id || g?.type !== 'Point') return undefined;
    const s = this.planMap.map.project(g.coordinates as [number, number]);
    return Math.hypot(s.x - p.x, s.y - p.y) <= 22 ? id : undefined;
  }

  private dragStart(e: MapMouseEvent | MapTouchEvent): void {
    if (!this.active || this.tool.id !== 'select' || this.shapeEditId || this.blockPoint?.(e.point)) return;
    const id = this.nearSelectedPoint(e.point);
    if (!id) return;
    // Empêche la carte de se déplacer pendant qu'on fait glisser le point.
    e.preventDefault();
    this.drag = { id, x: e.point.x, y: e.point.y, moved: false };
  }

  private dragMove(e: MapMouseEvent | MapTouchEvent): void {
    const d = this.drag;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(e.point.x - d.x, e.point.y - d.y) < 4) return;
      d.moved = true;
      const ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      d.marker = new maplibregl.Marker({ element: ghost }).setLngLat(e.lngLat).addTo(this.planMap.map);
      this.render();
      this.planMap.map.getCanvas().style.cursor = 'grabbing';
    }
    d.at = [e.lngLat.lng, e.lngLat.lat];
    d.marker?.setLngLat(e.lngLat);
  }

  private dragEnd(cancel = false): void {
    const d = this.drag;
    if (!d) return;
    this.drag = undefined;
    d.marker?.remove();
    if (!d.moved) return;
    // Le « clic » qui suit le relâchement ne doit pas fermer la fiche.
    this.lastFinish = performance.now();
    this.planMap.map.getCanvas().style.cursor = '';
    const before = this.store.get(d.id)?.geometry;
    const same = !d.at || JSON.stringify(before) === JSON.stringify({ type: 'Point', coordinates: d.at });
    if (cancel || same) this.render();
    else this.store.update(d.id, { geometry: { type: 'Point', coordinates: d.at! } });
  }

  setTool(id: string): void {
    const tool = TOOLS.find((t) => t.id === id);
    if (!tool || !this.draw.enabled) return;
    if (this.shapeEditId) this.cancelShapeEdit();
    this.cancelDrawing();
    this.tool = tool;
    if (tool.shape) {
      this.select(undefined);
      this.draw.setMode(tool.finishAfter === 2 ? LIFT_MODE : SHAPE_MODE[tool.shape]);
      // Le calque dans lequel on dessine doit être visible.
      if (tool.layer) this.planMap.setVisible(tool.layer as CalqueId, true);
    } else {
      this.draw.setMode('static');
    }
    this.planMap.map.getCanvas().style.cursor = tool.shape ? 'crosshair' : '';
    this.events.onToolChange(tool);
  }

  /** Abandonne un tracé en cours. */
  cancelDrawing(): void {
    if (this.tool.shape) {
      // Changer de mode efface le tracé inachevé.
      this.draw.setMode('static');
      this.draw.clear();
      this.draw.setMode(this.tool.finishAfter === 2 ? LIFT_MODE : SHAPE_MODE[this.tool.shape]);
    }
  }

  private finishDrawing(drawId: string): void {
    this.lastFinish = performance.now();
    const tool = this.tool;
    const f = this.draw.getSnapshotFeature(drawId);
    this.draw.removeFeatures([drawId]);
    if (!f || !tool.layer || !tool.shape) return;
    const key = `${tool.layer}/${tool.shape}`;
    const kind = tool.fixedKind ?? this.lastKind.get(key) ?? tool.defaultKind ?? kindsFor(tool.layer, tool.shape)[0]?.kind ?? 'other';
    const drawn: EditableFeature = {
      type: 'Feature',
      geometry: f.geometry as Geometry,
      properties: { id: newUserId(), layer: tool.layer, kind, area: tool.shape === 'area', source: 'user' },
    };
    const feature = this.prepare ? this.prepare(drawn) : drawn;
    if (feature) this.store.add(feature);
    // Pose en série (balises) : l'outil reste actif pour l'objet suivant.
    if (tool.keep) {
      this.events.onToolChange(tool);
      return;
    }
    // On revient à la sélection pour que la fiche du nouvel objet s'ouvre.
    this.setTool('select');
    if (feature) this.select(feature.properties.id);
  }

  /** Mémorise le type choisi pour le proposer au prochain tracé. */
  rememberKind(layer: PlanLayerId, shape: Shape, kind: string): void {
    if (kind === 'clearing') return; // l'outil « Zone » ne doit pas se mettre à effacer la forêt
    if (kind === 'rando') return; // l'outil « Piste » ne doit pas se mettre à tracer du ski de rando
    this.lastKind.set(`${layer}/${shape}`, kind);
  }

  select(id: string | undefined): void {
    this.selectedId = id;
    this.planMap.highlight(id);
    this.events.onSelect(id);
  }

  deleteSelected(): void {
    if (!this.selectedId) return;
    const id = this.selectedId;
    const f = this.store.get(id);
    this.select(undefined);
    this.store.remove(id);
    if (f) this.events.onDelete?.(f);
  }

  /** Peut-on copier cet objet ? (Une piste ou une remontée en double fausserait les listes d'ouverture.) */
  canDuplicate(id: string): boolean {
    const f = this.store.get(id);
    return !!f && !['pistes', 'lifts', 'orienteering'].includes(f.properties.layer);
  }

  /** Copie l'objet sélectionné juste à côté (même type, même hauteur…), prêt à être déplacé. */
  duplicateSelected(): void {
    const f = this.selectedId && !this.shapeEditId && this.canDuplicate(this.selectedId) ? this.store.get(this.selectedId) : undefined;
    if (!f) return;
    const copy = duplicate(f, newUserId());
    this.store.add(copy);
    this.select(copy.properties.id);
  }

  /** Vrai si la forme de cet objet peut être modifiée point par point. */
  canEditShape(id: string): boolean {
    const t = this.store.get(id)?.geometry.type;
    if (t === 'Polygon') {
      const g = this.store.get(id)?.geometry as { coordinates: unknown[] };
      return g.coordinates.length === 1; // pas de « trous » dans la zone
    }
    return t === 'Point' || t === 'LineString';
  }

  startShapeEdit(): void {
    const id = this.selectedId;
    if (!id || !this.canEditShape(id)) return;
    const f = this.store.get(id);
    if (!f) return;
    const drawId = crypto.randomUUID();
    const mode = SHAPE_MODE[shapeOf(f.geometry.type)];
    const result = this.draw.addFeatures([
      { type: 'Feature', id: drawId, geometry: f.geometry, properties: { mode } } as GeoJSONStoreFeatures,
    ]);
    if (!result[0]?.valid) {
      this.draw.removeFeatures([drawId]);
      this.events.onMessage('Cette forme est trop complexe pour être modifiée ici.');
      return;
    }
    this.drawId = drawId;
    this.shapeEditId = id;
    this.draw.setMode('select');
    this.draw.selectFeature(drawId);
    this.render();
    this.events.onShapeEdit(true);
  }

  validateShapeEdit(): void {
    const id = this.shapeEditId;
    const f = this.drawId ? this.draw.getSnapshotFeature(this.drawId) : undefined;
    this.endShapeEdit();
    if (id && f) this.store.update(id, { geometry: f.geometry as Geometry });
  }

  cancelShapeEdit(): void {
    this.endShapeEdit();
  }

  private endShapeEdit(): void {
    if (this.drawId) {
      this.draw.setMode('static');
      this.draw.clear();
    }
    this.drawId = undefined;
    this.shapeEditId = undefined;
    this.activeVertex = undefined;
    this.extendFrom = undefined;
    this.events.onVertex?.(undefined);
    this.render();
    this.events.onShapeEdit(false);
  }

  // ---------- Palette d'outils sur un point (tablette) ----------

  private editGeometry(): EditableGeometry | undefined {
    const g = this.drawId ? this.draw.getSnapshotFeature(this.drawId)?.geometry : undefined;
    return g && (g.type === 'LineString' || g.type === 'Polygon') ? (g as EditableGeometry) : undefined;
  }

  private setEditGeometry(g: EditableGeometry): void {
    if (!this.drawId) return;
    try {
      this.draw.updateFeatureGeometry(this.drawId, g);
    } catch {
      this.events.onMessage('Modification impossible à cet endroit.');
    }
  }

  /** Toucher pendant la modification d'une forme : choisir un point, ou prolonger la ligne. */
  private onShapeEditTap(point: { x: number; y: number }, lngLat: [number, number]): void {
    const g = this.editGeometry();
    if (!g) return;
    if (this.extendFrom && g.type === 'LineString') {
      // Toucher le bout de la ligne termine le prolongement.
      const pts = vertices(g);
      const endIdx = this.extendFrom === 'start' ? 0 : pts.length - 1;
      const endPx = this.planMap.map.project(pts[endIdx] as [number, number]);
      if (Math.hypot(endPx.x - point.x, endPx.y - point.y) < 18) {
        this.stopExtending();
        return;
      }
      this.setEditGeometry(extendLine(g, this.extendFrom, lngLat));
      this.activeVertex = this.extendFrom === 'start' ? 0 : pts.length;
      this.emitVertex();
      return;
    }
    const screen = vertices(g).map((c) => this.planMap.map.project(c as [number, number]));
    // Le doigt est moins précis que la souris : on accepte un point à 24 pixels.
    this.activeVertex = nearestVertex(screen, point.x, point.y, 24);
    this.emitVertex();
  }

  private emitVertex(): void {
    const g = this.editGeometry();
    const i = this.activeVertex;
    if (!g || i === undefined || i >= vertices(g).length) {
      this.activeVertex = undefined;
      this.events.onVertex?.(undefined);
      return;
    }
    const pts = vertices(g);
    const p = this.planMap.map.project(pts[i] as [number, number]);
    const isLine = g.type === 'LineString';
    const end = isLine ? (i === 0 ? 'start' : i === pts.length - 1 ? 'end' : undefined) : undefined;
    this.events.onVertex?.({
      index: i,
      count: pts.length,
      x: p.x,
      y: p.y,
      isLine,
      canDelete: canDelete(g),
      canSplit: isLine && i > 0 && i < pts.length - 1,
      ...(end ? { end } : {}),
      extending: !!this.extendFrom,
    });
  }

  /** Supprime le point actif. */
  deleteVertex(): void {
    const g = this.editGeometry();
    if (!g || this.activeVertex === undefined || !canDelete(g)) return;
    this.setEditGeometry(deleteVertex(g, this.activeVertex));
    this.activeVertex = undefined;
    this.emitVertex();
  }

  /** Ajoute un point à côté du point actif (au milieu du segment suivant). */
  insertVertex(): void {
    const g = this.editGeometry();
    if (!g || this.activeVertex === undefined) return;
    const { geometry, index } = insertAfter(g, this.activeVertex);
    this.setEditGeometry(geometry);
    this.activeVertex = index;
    this.emitVertex();
  }

  /** Chaque toucher sur la carte ajoutera un point au bout de la ligne. */
  startExtending(): void {
    const g = this.editGeometry();
    if (!g || g.type !== 'LineString' || this.activeVertex === undefined) return;
    const last = vertices(g).length - 1;
    if (this.activeVertex !== 0 && this.activeVertex !== last) return;
    this.extendFrom = this.activeVertex === 0 ? 'start' : 'end';
    this.events.onMessage('Touchez la carte pour ajouter des points au bout du tracé. Touchez le bout ou « Fin » pour arrêter.');
    this.emitVertex();
  }

  stopExtending(): void {
    this.extendFrom = undefined;
    this.events.onMessage('Faites glisser les points pour déformer, ou touchez un point pour ouvrir ses outils.');
    this.emitVertex();
  }

  /** Ferme la palette sans rien changer. */
  closeVertex(): void {
    this.extendFrom = undefined;
    this.activeVertex = undefined;
    this.emitVertex();
  }

  /** Coupe la ligne en deux au point actif : deux objets séparés, avec les mêmes caractéristiques. */
  splitAtVertex(): void {
    const g = this.editGeometry();
    const id = this.shapeEditId;
    const f = id ? this.store.get(id) : undefined;
    if (!g || g.type !== 'LineString' || this.activeVertex === undefined || !id || !f) return;
    const parts = splitLine(g, this.activeVertex);
    if (!parts) return;
    this.endShapeEdit();
    const newId = newUserId();
    this.store.batch([
      { id, after: { ...f, geometry: parts[0] } },
      {
        id: newId,
        after: {
          type: 'Feature',
          geometry: parts[1],
          properties: { ...f.properties, id: newId, source: 'user', edited: undefined, osmId: undefined },
        },
      },
    ]);
    this.events.onMessage('Tracé coupé en deux : chaque morceau a maintenant sa propre fiche.');
    this.select(id);
  }
}
