/**
 * Remontées mécaniques et canons à neige en 3D, posés sur le relief LiDAR de l'IGN :
 * pylônes avec leur traverse, câbles montant et descendant (avec un léger « ventre »),
 * sièges ou cabines, gares avec toit, et canons à neige (ventilateur ou perche).
 *
 * Les pylônes sont les sommets du tracé de la remontée ; leur hauteur est celle
 * saisie dans la fiche, sinon celle d'OpenStreetMap, sinon une valeur typique.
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
  /** Hauteur des pylônes saisie dans la fiche (m). */
  height?: number;
}

export interface CannonInput {
  coord: Position;
  kind: 'snow_cannon' | 'snow_lance' | string;
  /** Hauteur saisie dans la fiche (m). */
  height?: number;
}

/** Détails de forme selon le type de remontée : écart des câbles, véhicules. */
export const LIFT_3D_DETAILS: Record<string, { gauge: number; vehicle?: 'chair' | 'cabin' | 'bar'; spacing?: number }> = {
  cable_car: { gauge: 8, vehicle: 'cabin', spacing: 0 },
  gondola: { gauge: 5.5, vehicle: 'cabin', spacing: 45 },
  mixed_lift: { gauge: 5.5, vehicle: 'chair', spacing: 30 },
  chair_lift: { gauge: 4.5, vehicle: 'chair', spacing: 22 },
  drag_lift: { gauge: 0, vehicle: 'bar', spacing: 14 },
  t_bar: { gauge: 0, vehicle: 'bar', spacing: 14 },
  j_bar: { gauge: 0, vehicle: 'bar', spacing: 14 },
  platter: { gauge: 0, vehicle: 'bar', spacing: 12 },
  rope_tow: { gauge: 0 },
  magic_carpet: { gauge: 0 },
  zip_line: { gauge: 0 },
  other: { gauge: 4 },
};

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
      // La hauteur saisie dans la fiche de la remontée passe avant tout.
      if (lift.height && lift.height > 0) height = lift.height;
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


/**
 * Points régulièrement espacés le long d'un chemin 3D (en mètres), pour poser
 * les sièges ou les cabines. `start` décale le premier point.
 */
export function pointsAlong(path: number[][], spacing: number, start = spacing / 2): number[][] {
  const out: number[][] = [];
  if (spacing <= 0) return out;
  let next = start;
  let walked = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const [x0, y0, z0] = path[i];
    const [x1, y1, z1] = path[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    while (len > 0 && next <= walked + len) {
      const t = (next - walked) / len;
      out.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z0 + (z1 - z0) * t]);
      next += spacing;
    }
    walked += len;
  }
  return out;
}

const CABLE_COLOR = '#1b1b1b';
const PYLON_COLOR = '#45505a';
const WALL_COLOR = '#8a7461';
const ROOF_COLOR = '#5b3a29';
const CHAIR_COLOR = '#c62828';
const CABIN_COLOR = '#1565c0';
const CANNON_COLOR = '#f9a825';
const MAST_COLOR = '#90a4ae';

/** Prisme triangulaire (toit à deux pans) sur un carré unité, faîtage dans l'axe x. */
function roofGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  // prettier-ignore
  const v = [
    -0.55, -0.6, 0, 0.55, -0.6, 0, 0.55, 0, 0.45, -0.55, 0, 0.45, // pan sud
    0.55, 0.6, 0, -0.55, 0.6, 0, -0.55, 0, 0.45, 0.55, 0, 0.45, // pan nord
    -0.55, -0.6, 0, -0.55, 0, 0.45, -0.55, 0.6, 0, // pignon ouest
    0.55, -0.6, 0, 0.55, 0.6, 0, 0.55, 0, 0.45, // pignon est
  ];
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 11, 12, 13]);
  g.computeVertexNormals();
  return g;
}

/** Cylindre unité vertical (rayon 1, hauteur 1, base à z = 0). */
const uprightCylinder = (segments = 8) =>
  new THREE.CylinderGeometry(1, 1, 1, segments).rotateX(Math.PI / 2).translate(0, 0, 0.5);

/** Couche MapLibre qui dessine les remontées et canons en volume (vue 3D seulement). */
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
  private cannons: CannonInput[] = [];
  private samplers = new Map<string, Promise<GroundSampler | null>>();
  private ready = new Map<string, GroundSampler>();
  private cableMat = new LineMaterial({ color: CABLE_COLOR, linewidth: 1.6 });
  private pylonMat = new LineMaterial({ color: PYLON_COLOR, linewidth: 3.5 });
  private armMat = new LineMaterial({ color: PYLON_COLOR, linewidth: 2.5 });
  private wallMat = new THREE.MeshLambertMaterial({ color: WALL_COLOR });
  private roofMat = new THREE.MeshLambertMaterial({ color: ROOF_COLOR });
  private chairMat = new THREE.MeshLambertMaterial({ color: CHAIR_COLOR });
  private cabinMat = new THREE.MeshLambertMaterial({ color: CABIN_COLOR });
  private cannonMat = new THREE.MeshLambertMaterial({ color: CANNON_COLOR });
  private mastMat = new THREE.MeshLambertMaterial({ color: MAST_COLOR });
  private boxGeom = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  private roofGeom = roofGeometry();
  private postGeom = uprightCylinder(6);
  private fanGeom = new THREE.CylinderGeometry(1, 0.8, 1, 12).rotateZ(Math.PI / 2);
  private objects: THREE.Object3D[] = [];
  private lineMats = [this.cableMat, this.pylonMat, this.armMat];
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

  /** Remontées, pylônes et canons à dessiner. */
  setData(lifts: LiftInput[], pylons: PylonInput[], cannons: CannonInput[] = []): void {
    const key = JSON.stringify([lifts, pylons, cannons]);
    if (key === this.dataKey) return; // rien n'a changé
    this.dataKey = key;
    this.lifts = lifts;
    this.pylons = pylons;
    this.cannons = cannons;
    const first = lifts[0]?.coords[0] ?? cannons[0]?.coord;
    if (!this.frame && first) this.frame = new LocalFrame(first[0], first[1]);
    if (this.enabled) this.loadMissing();
    this.rebuild();
  }
  private dataKey = '';

  private keyOf(l: LiftInput): string {
    return JSON.stringify(l.coords);
  }

  /** Les canons sont regroupés par carrés d'environ 600 m (une grille d'altitudes par carré). */
  private cannonCell(c: CannonInput): string {
    return `cannons:${Math.floor(c.coord[0] / 0.008)}:${Math.floor(c.coord[1] / 0.0055)}`;
  }

  private request(key: string, coords: Position[]): void {
    if (this.samplers.has(key) || coords.length === 0) return;
    const lngs = coords.map((c) => c[0]);
    const lats = coords.map((c) => c[1]);
    const p = fetchGroundSampler([Math.min(...lngs), Math.min(...lats), Math.max(...lngs), Math.max(...lats)]).catch(() => null);
    this.samplers.set(key, p);
    void p.then((s) => {
      if (!s) return;
      this.ready.set(key, s);
      this.rebuild();
    });
  }

  /** Télécharge l'altitude du sol sous chaque remontée et chaque groupe de canons. */
  private loadMissing(): void {
    for (const l of this.lifts) if (l.coords.length >= 2) this.request(this.keyOf(l), l.coords);
    const cells = new Map<string, Position[]>();
    for (const c of this.cannons) {
      const k = this.cannonCell(c);
      cells.set(k, [...(cells.get(k) ?? []), c.coord]);
    }
    for (const [k, coords] of cells) this.request(k, coords);
  }

  private rebuild(): void {
    for (const o of this.objects) {
      this.scene.remove(o);
      if (o instanceof LineSegments2) o.geometry.dispose();
    }
    this.objects = [];
    const frame = this.frame;
    if (!frame) return;
    const ex = this.exaggeration;
    const cable: number[] = [];
    const posts: number[] = [];
    const arms: number[] = [];
    const walls: THREE.Matrix4[] = [];
    const roofs: THREE.Matrix4[] = [];
    const chairs: THREE.Matrix4[] = [];
    const cabins: THREE.Matrix4[] = [];
    const masts: THREE.Matrix4[] = [];
    const fans: THREE.Matrix4[] = [];
    const m = () => new THREE.Matrix4();

    for (const l of this.lifts) {
      const ground = this.ready.get(this.keyOf(l));
      if (!ground || l.coords.length < 2) continue;
      const pts = liftPoints(l, this.pylons, ground);
      const detail = LIFT_3D_DETAILS[l.kind] ?? LIFT_3D_DETAILS.other;
      // Direction générale de la remontée et sa perpendiculaire (pour écarter les deux câbles).
      const [ax, ay] = frame.fromLngLat(pts[0].lng, pts[0].lat);
      const [bx, by] = frame.fromLngLat(pts[pts.length - 1].lng, pts[pts.length - 1].lat);
      const angle = Math.atan2(by - ay, bx - ax);
      const px = -Math.sin(angle);
      const py = Math.cos(angle);
      const half = detail.gauge / 2;
      const center = cablePath(pts, ex).map(([lng, lat, z]) => [...frame.fromLngLat(lng, lat), z]);
      const sides = half > 0 ? [-half, half] : [0];
      for (const off of sides) {
        const path = center.map(([x, y, z]) => [x + px * off, y + py * off, z]);
        for (let i = 0; i < path.length - 1; i++) cable.push(...path[i], ...path[i + 1]);
        // Sièges, cabines ou perches accrochés au câble.
        if (detail.vehicle && detail.spacing) {
          for (const [x, y, z] of pointsAlong(path, detail.spacing, off > 0 ? detail.spacing / 2 : 0)) {
            const rot = m().makeRotationZ(angle);
            if (detail.vehicle === 'chair') {
              chairs.push(m().makeTranslation(x, y, z - 2.6).multiply(rot).multiply(m().makeScale(0.7, 2.2, 0.5)));
              posts.push(x, y, z, x, y, z - 2.3);
            } else if (detail.vehicle === 'cabin') {
              cabins.push(m().makeTranslation(x, y, z - 3.2).multiply(rot).multiply(m().makeScale(2, 1.8, 2.2)));
              posts.push(x, y, z, x, y, z - 1);
            } else {
              posts.push(x, y, z, x, y, z - Math.max(1, (pts[0].height || 3) - 1));
            }
          }
        }
      }
      for (const p of pts) {
        const [x, y] = frame.fromLngLat(p.lng, p.lat);
        const z0 = p.ground * ex;
        if (!p.pylon) continue;
        posts.push(x, y, z0, x, y, z0 + p.height + 1);
        // Traverse en haut du pylône, perpendiculaire à la remontée.
        const w = Math.max(half + 0.6, 1);
        arms.push(x - px * w, y - py * w, z0 + p.height + 0.6, x + px * w, y + py * w, z0 + p.height + 0.6);
      }
      // Les gares : un bâtiment avec un toit à deux pans, orienté dans l'axe de la remontée.
      if (l.kind === 'magic_carpet' || l.kind === 'rope_tow') continue;
      const big = (LIFT_3D_HEIGHTS[l.kind] ?? LIFT_3D_HEIGHTS.other).station >= 5;
      for (const i of [0, pts.length - 1]) {
        const [x, y] = frame.fromLngLat(pts[i].lng, pts[i].lat);
        const len = big ? 16 : 6;
        const wid = big ? Math.max(9, detail.gauge + 5) : 4;
        const hgt = pts[i].height + (big ? 3 : 1.5);
        const base = m()
          .makeTranslation(x, y, pts[i].ground * ex - 1)
          .multiply(m().makeRotationZ(angle));
        walls.push(base.clone().multiply(m().makeScale(len, wid, hgt + 1)));
        roofs.push(base.clone().multiply(m().makeTranslation(0, 0, hgt + 1)).multiply(m().makeScale(len, wid, wid * 0.8)));
      }
    }

    // Canons à neige : mât + ventilateur (canon) ou longue perche inclinée (perche).
    this.cannons.forEach((c, k) => {
      const ground = this.ready.get(this.cannonCell(c));
      if (!ground) return;
      const [x, y] = frame.fromLngLat(c.coord[0], c.coord[1]);
      const z0 = ground(c.coord[0], c.coord[1]) * ex;
      const turn = ((k * 137.5) % 360) * (Math.PI / 180); // orientation variée mais stable
      if (c.kind === 'snow_lance') {
        const h = c.height ?? 9;
        masts.push(
          m()
            .makeTranslation(x, y, z0)
            .multiply(m().makeRotationZ(turn))
            .multiply(m().makeRotationY(0.35))
            .multiply(m().makeScale(0.09, 0.09, h)),
        );
        fans.push(
          m()
            .makeTranslation(x + Math.cos(turn) * Math.sin(0.35) * h, y + Math.sin(turn) * Math.sin(0.35) * h, z0 + Math.cos(0.35) * h)
            .multiply(m().makeScale(0.5, 0.25, 0.25)),
        );
      } else {
        const h = c.height ?? 3.5;
        masts.push(m().makeTranslation(x, y, z0).multiply(m().makeScale(0.15, 0.15, h)));
        fans.push(
          m()
            .makeTranslation(x, y, z0 + h + 0.4)
            .multiply(m().makeRotationZ(turn))
            .multiply(m().makeRotationY(-0.45))
            .multiply(m().makeScale(1.6, 0.75, 0.75)),
        );
      }
    });

    if (cable.length) this.addLines(cable, this.cableMat);
    if (posts.length) this.addLines(posts, this.pylonMat);
    if (arms.length) this.addLines(arms, this.armMat);
    this.addInstances(this.boxGeom, this.wallMat, walls);
    this.addInstances(this.roofGeom, this.roofMat, roofs);
    this.addInstances(this.boxGeom, this.chairMat, chairs);
    this.addInstances(this.boxGeom, this.cabinMat, cabins);
    this.addInstances(this.postGeom, this.mastMat, masts);
    this.addInstances(this.fanGeom, this.cannonMat, fans);
    this.map?.triggerRepaint();
  }

  private addInstances(geom: THREE.BufferGeometry, mat: THREE.Material, list: THREE.Matrix4[]): void {
    if (list.length === 0) return;
    const mesh = new THREE.InstancedMesh(geom, mat, list.length);
    list.forEach((mx, i) => mesh.setMatrixAt(i, mx));
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.objects.push(mesh);
  }

  private addLines(positions: number[], material: LineMaterial): void {
    const geom = new LineSegmentsGeometry().setPositions(positions);
    const lines = new LineSegments2(geom, material);
    lines.frustumCulled = false;
    this.scene.add(lines);
    this.objects.push(lines);
  }

  /** Couleur des toits des gares (enneigés en hiver). */
  setSeason(season: 'winter' | 'summer'): void {
    this.roofMat.color.set(season === 'winter' ? '#eef2f6' : ROOF_COLOR);
    this.map?.triggerRepaint();
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    if (!this.enabled || !this.renderer || !this.frame || this.objects.length === 0) return;
    this.size.set(gl.drawingBufferWidth, gl.drawingBufferHeight);
    const ratio = this.map?.getPixelRatio() ?? 1;
    const widths = [1.6, 3.5, 2.5];
    this.lineMats.forEach((mat, i) => {
      mat.resolution.copy(this.size);
      mat.linewidth = widths[i] * ratio;
    });
    this.camera.projectionMatrix = this.frame.projection(args);
    renderScene(gl, this.renderer, this.scene, this.camera);
  }
}
