/**
 * Remontées mécaniques en 3D : pylônes, câble tendu entre les pylônes
 * (avec un léger « ventre ») et gares, posés sur le relief LiDAR de l'IGN.
 *
 * Les pylônes sont les sommets du tracé OpenStreetMap de la remontée ; leur
 * hauteur vient d'OpenStreetMap quand elle est connue, sinon d'une valeur
 * typique selon le type de remontée.
 */
import type { CustomLayerInterface, CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import type { Position } from 'geojson';
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { fetchGroundSampler, type GroundSampler } from './ignElevation';
import { LocalFrame, renderScene, sharedRenderer } from './threeShared';

/** Hauteurs typiques (m) du câble aux pylônes et aux gares, par type de remontée. */
export const LIFT_3D_HEIGHTS: Record<string, { pylon: number; station: number }> = {
  cable_car: { pylon: 25, station: 8 },
  gondola: { pylon: 14, station: 6 },
  mixed_lift: { pylon: 14, station: 6 },
  chair_lift: { pylon: 10, station: 5 },
  drag_lift: { pylon: 7, station: 3 },
  t_bar: { pylon: 7, station: 3 },
  j_bar: { pylon: 7, station: 3 },
  platter: { pylon: 7, station: 3 },
  rope_tow: { pylon: 2, station: 1.5 },
  magic_carpet: { pylon: 0.4, station: 0.4 },
  zip_line: { pylon: 12, station: 8 },
  other: { pylon: 10, station: 5 },
};

export interface LiftInput {
  id: string;
  kind: string;
  /** Tracé de la remontée (longitude, latitude), d'une gare à l'autre. */
  coords: Position[];
}

export interface PylonInput {
  coord: Position;
  /** Hauteur connue (OpenStreetMap), en mètres. */
  height?: number;
}

/** Un point d'appui du câble : gare ou pylône. */
export interface LiftPoint {
  lng: number;
  lat: number;
  /** Altitude du sol (m). */
  ground: number;
  /** Hauteur du câble au-dessus du sol (m). */
  height: number;
  pylon: boolean;
}

/** Distance approximative en mètres entre deux points proches. */
export function metersBetween([lng1, lat1]: Position, [lng2, lat2]: Position): number {
  const k = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot((lng2 - lng1) * 111320 * k, (lat2 - lat1) * 110540);
}

/** Points d'appui d'une remontée : les deux bouts sont des gares, les autres sommets des pylônes. */
export function liftPoints(lift: LiftInput, pylons: PylonInput[], ground: GroundSampler): LiftPoint[] {
  const h = LIFT_3D_HEIGHTS[lift.kind] ?? LIFT_3D_HEIGHTS.other;
  const last = lift.coords.length - 1;
  return lift.coords.map((c, i) => {
    const station = i === 0 || i === last;
    let height = station ? h.station : h.pylon;
    if (!station) {
      const known = pylons.find((p) => p.height && metersBetween(p.coord, c) < 6);
      if (known?.height) height = known.height;
    }
    return { lng: c[0], lat: c[1], ground: ground(c[0], c[1]), height, pylon: !station };
  });
}

/**
 * Le câble, point par point : entre deux appuis il descend un peu au milieu
 * (comme un vrai câble), d'environ `sagRatio` fois la longueur de la portée.
 * Renvoie [longitude, latitude, altitude dessinée] avec le relief exagéré.
 */
export function cablePath(points: LiftPoint[], exaggeration: number, sagRatio = 0.02, steps = 8): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const za = a.ground * exaggeration + a.height;
    const zb = b.ground * exaggeration + b.height;
    const sag = sagRatio * metersBetween([a.lng, a.lat], [b.lng, b.lat]);
    for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
      const t = k / steps;
      out.push([a.lng + (b.lng - a.lng) * t, a.lat + (b.lat - a.lat) * t, za + (zb - za) * t - 4 * sag * t * (1 - t)]);
    }
  }
  return out;
}

const CABLE_COLOR = '#1b1b1b';
const PYLON_COLOR = '#45505a';
const STATION_COLOR = '#6d5a4b';

/** Couche MapLibre qui dessine les remontées en volume (vue 3D seulement). */
export class Lifts3DLayer implements CustomLayerInterface {
  readonly id = 'lifts-3d';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map?: MlMap;
  private renderer?: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private frame?: LocalFrame;
  private enabled = false;
  private exaggeration = 1;
  private lifts: LiftInput[] = [];
  private pylons: PylonInput[] = [];
  private samplers = new Map<string, Promise<GroundSampler | null>>();
  private ready = new Map<string, GroundSampler>();
  private cableMat = new LineMaterial({ color: CABLE_COLOR, linewidth: 2 });
  private pylonMat = new LineMaterial({ color: PYLON_COLOR, linewidth: 3.5 });
  private stationMat = new THREE.MeshLambertMaterial({ color: STATION_COLOR });
  private stationGeom = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  private objects: THREE.Object3D[] = [];
  private size = new THREE.Vector2();

  constructor() {
    this.scene.add(new THREE.AmbientLight('#ffffff', 1.5));
    const sun = new THREE.DirectionalLight('#ffffff', 1.4);
    sun.position.set(-1, 1, 2);
    this.scene.add(sun);
  }

  onAdd(map: MlMap, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    this.renderer = sharedRenderer(map, gl);
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) this.loadMissing();
    this.map?.triggerRepaint();
  }

  setExaggeration(value: number): void {
    this.exaggeration = value;
    this.rebuild();
  }

  /** Remontées et pylônes à dessiner (recalcul seulement si quelque chose a changé). */
  setData(lifts: LiftInput[], pylons: PylonInput[]): void {
    this.lifts = lifts;
    this.pylons = pylons;
    if (!this.frame && lifts[0]?.coords[0]) this.frame = new LocalFrame(lifts[0].coords[0][0], lifts[0].coords[0][1]);
    if (this.enabled) this.loadMissing();
    this.rebuild();
  }

  private keyOf(l: LiftInput): string {
    return JSON.stringify(l.coords);
  }

  /** Télécharge l'altitude du sol sous chaque remontée pas encore connue. */
  private loadMissing(): void {
    for (const l of this.lifts) {
      const key = this.keyOf(l);
      if (this.samplers.has(key) || l.coords.length < 2) continue;
      const lngs = l.coords.map((c) => c[0]);
      const lats = l.coords.map((c) => c[1]);
      const p = fetchGroundSampler([Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]).catch(
        () => null,
      );
      this.samplers.set(key, p);
      void p.then((s) => {
        if (!s) return;
        this.ready.set(key, s);
        this.rebuild();
      });
    }
  }

  private rebuild(): void {
    for (const o of this.objects) {
      this.scene.remove(o);
      if (o instanceof THREE.Mesh || o instanceof LineSegments2) o.geometry.dispose();
    }
    this.objects = [];
    const frame = this.frame;
    if (!frame) return;
    const cable: number[] = [];
    const posts: number[] = [];
    const stations: THREE.Matrix4[] = [];
    for (const l of this.lifts) {
      const ground = this.ready.get(this.keyOf(l));
      if (!ground || l.coords.length < 2) continue;
      const pts = liftPoints(l, this.pylons, ground);
      const path = cablePath(pts, this.exaggeration).map(([lng, lat, z]) => [...frame.fromLngLat(lng, lat), z]);
      for (let i = 0; i < path.length - 1; i++) cable.push(...path[i], ...path[i + 1]);
      for (const p of pts) {
        const [x, y] = frame.fromLngLat(p.lng, p.lat);
        const z0 = p.ground * this.exaggeration;
        if (p.pylon) posts.push(x, y, z0, x, y, z0 + p.height + 1);
      }
      // Les gares : un petit bâtiment orienté dans l'axe de la remontée.
      if (l.kind === 'magic_carpet') continue;
      const big = (LIFT_3D_HEIGHTS[l.kind] ?? LIFT_3D_HEIGHTS.other).station >= 5;
      for (const [i, j] of [
        [0, 1],
        [pts.length - 1, pts.length - 2],
      ]) {
        const [x, y] = frame.fromLngLat(pts[i].lng, pts[i].lat);
        const [nx, ny] = frame.fromLngLat(pts[j].lng, pts[j].lat);
        const angle = Math.atan2(ny - y, nx - x);
        const m = new THREE.Matrix4()
          .makeTranslation(x, y, pts[i].ground * this.exaggeration - 1)
          .multiply(new THREE.Matrix4().makeRotationZ(angle))
          .multiply(new THREE.Matrix4().makeScale(big ? 14 : 6, big ? 9 : 4, pts[i].height + (big ? 3 : 2)));
        stations.push(m);
      }
    }
    if (cable.length) this.addLines(cable, this.cableMat);
    if (posts.length) this.addLines(posts, this.pylonMat);
    if (stations.length) {
      const mesh = new THREE.InstancedMesh(this.stationGeom, this.stationMat, stations.length);
      stations.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.objects.push(mesh);
    }
    this.map?.triggerRepaint();
  }

  private addLines(positions: number[], material: LineMaterial): void {
    const geom = new LineSegmentsGeometry().setPositions(positions);
    const lines = new LineSegments2(geom, material);
    lines.frustumCulled = false;
    this.scene.add(lines);
    this.objects.push(lines);
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    if (!this.enabled || !this.renderer || !this.frame || this.objects.length === 0) return;
    this.size.set(gl.drawingBufferWidth, gl.drawingBufferHeight);
    this.cableMat.resolution.copy(this.size);
    this.pylonMat.resolution.copy(this.size);
    const ratio = this.map?.getPixelRatio() ?? 1;
    this.cableMat.linewidth = 2 * ratio;
    this.pylonMat.linewidth = 3.5 * ratio;
    this.camera.projectionMatrix = this.frame.projection(args);
    renderScene(gl, this.renderer, this.scene, this.camera);
  }
}
