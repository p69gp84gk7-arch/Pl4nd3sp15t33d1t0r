/**
 * L'éditeur : outils de dessin (pistes, remontées, chemins, services…),
 * sélection d'un objet et modification de sa forme.
 *
 * Les objets du plan vivent dans le `PlanStore`. La bibliothèque terra-draw
 * ne sert que pendant un tracé ou pendant la modification d'une forme.
 */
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
import type { CalqueId } from '../map/calques';
import type { PlanMap } from '../map/planMap';
import type { PlanLayerId } from '../osm/convert';
import { kindsFor, type Shape, shapeOf } from './schema';
import { newUserId, type EditableFeature, type PlanStore } from './store';

export interface Tool {
  id: string;
  label: string;
  icon: string;
  layer?: PlanLayerId;
  shape?: Shape;
  /** Type proposé par défaut au premier tracé. */
  defaultKind?: string;
  /** Termine automatiquement le tracé après N points (2 pour une remontée). */
  finishAfter?: number;
  hint: string;
}

const LINE_HINT =
  'Touchez la carte pour poser les points. Touchez à nouveau le dernier point (ou Entrée) pour terminer. Échap pour annuler.';

export const TOOLS: Tool[] = [
  { id: 'select', label: 'Sélection', icon: '↖', hint: 'Touchez un objet pour voir et modifier sa fiche.' },
  { id: 'piste', label: 'Piste', icon: '⛷', layer: 'pistes', shape: 'line', defaultKind: 'bleue', hint: LINE_HINT },
  {
    id: 'lift',
    label: 'Remontée',
    icon: '🚡',
    layer: 'lifts',
    shape: 'line',
    defaultKind: 'chair_lift',
    finishAfter: 2,
    hint: 'Touchez la gare du bas, puis la gare du haut. Échap pour annuler.',
  },
  { id: 'path', label: 'Chemin', icon: '🥾', layer: 'paths', shape: 'line', hint: LINE_HINT },
  { id: 'poi', label: 'Service', icon: '🍴', layer: 'pois', shape: 'point', defaultKind: 'restaurant', hint: 'Touchez la carte pour placer le service.' },
  {
    id: 'equip',
    label: 'Canon, pylône',
    icon: '❄',
    layer: 'equipment',
    shape: 'point',
    hint: "Touchez la carte pour placer l'équipement.",
  },
  { id: 'net', label: 'Filet, barrière', icon: '🥅', layer: 'equipment', shape: 'line', defaultKind: 'net', hint: LINE_HINT },
  {
    id: 'area',
    label: 'Zone (forêt…)',
    icon: '🌲',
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
}

export class Editor {
  readonly draw: TerraDraw;
  tool: Tool = TOOLS[0];
  selectedId: string | undefined;
  /** Objet dont on modifie la forme (masqué de la carte pendant ce temps). */
  shapeEditId: string | undefined;
  private drawId: string | undefined;
  private lastFinish = 0;
  /** Dernier type choisi pour chaque calque/forme (proposé au tracé suivant). */
  private lastKind = new Map<string, string>();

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
      if (this.tool.id !== 'select' || this.shapeEditId) return;
      // Le clic qui termine un tracé ne doit pas aussi fermer la fiche du nouvel objet.
      if (performance.now() - this.lastFinish < 500) return;
      const hit = planMap.featuresAt(e.point).find((f) => typeof f.properties?.id === 'string');
      this.select(hit ? String(hit.properties.id) : undefined);
    });
    planMap.map.on('mousemove', (e) => {
      if (this.tool.id !== 'select' || this.shapeEditId) return;
      planMap.map.getCanvas().style.cursor = planMap.featuresAt(e.point).length ? 'pointer' : '';
    });

    store.onChange(() => {
      if (this.selectedId && !store.get(this.selectedId)) this.select(undefined);
      this.render();
    });
  }

  /** Redessine la carte (sans l'objet dont la forme est en cours de modification). */
  render(): void {
    this.planMap.setData(this.store.toCollection(this.shapeEditId ? new Set([this.shapeEditId]) : undefined));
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
    const kind = this.lastKind.get(key) ?? tool.defaultKind ?? kindsFor(tool.layer, tool.shape)[0]?.kind ?? 'other';
    const id = newUserId();
    const feature: EditableFeature = {
      type: 'Feature',
      geometry: f.geometry as Geometry,
      properties: { id, layer: tool.layer, kind, area: tool.shape === 'area', source: 'user' },
    };
    this.store.add(feature);
    // On revient à la sélection pour que la fiche du nouvel objet s'ouvre.
    this.setTool('select');
    this.select(id);
  }

  /** Mémorise le type choisi pour le proposer au prochain tracé. */
  rememberKind(layer: PlanLayerId, shape: Shape, kind: string): void {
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
    this.select(undefined);
    this.store.remove(id);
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
    this.render();
    this.events.onShapeEdit(false);
  }
}
