/**
 * Outils communs aux couches dessinées avec three.js (arbres, remontées) :
 * un seul moteur de rendu three.js par carte, et la conversion des positions
 * en mètres autour d'un point de référence.
 */
import type { CustomRenderMethodInput, Map as MlMap } from 'maplibre-gl';
import maplibregl from 'maplibre-gl';
import * as THREE from 'three';

const renderers = new WeakMap<object, THREE.WebGLRenderer>();

/** Le moteur three.js qui dessine dans le canevas de la carte (créé une seule fois). */
export function sharedRenderer(map: MlMap, gl: WebGLRenderingContext | WebGL2RenderingContext): THREE.WebGLRenderer {
  let r = renderers.get(gl);
  if (!r) {
    r = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    r.autoClear = false;
    renderers.set(gl, r);
  }
  return r;
}

/**
 * Repère local : on place les objets en mètres (est, nord, haut) autour d'un point
 * de référence, ce qui évite les erreurs d'arrondi des très petites coordonnées Mercator.
 */
export class LocalFrame {
  readonly origin: maplibregl.MercatorCoordinate;
  /** Taille d'un mètre en unités Mercator au point de référence. */
  readonly scale: number;

  constructor(lng: number, lat: number) {
    this.origin = maplibregl.MercatorCoordinate.fromLngLat({ lng, lat }, 0);
    this.scale = this.origin.meterInMercatorCoordinateUnits();
  }

  /** Position en mètres d'un point Mercator (x, y entre 0 et 1). */
  fromMercator(x: number, y: number): [number, number] {
    return [(x - this.origin.x) / this.scale, (this.origin.y - y) / this.scale];
  }

  fromLngLat(lng: number, lat: number): [number, number] {
    const c = maplibregl.MercatorCoordinate.fromLngLat({ lng, lat });
    return this.fromMercator(c.x, c.y);
  }

  /** Matrice de projection three.js pour une image de la carte. */
  projection(args: CustomRenderMethodInput): THREE.Matrix4 {
    const m = new THREE.Matrix4().fromArray(
      (args.defaultProjectionData?.mainMatrix ?? args.modelViewProjectionMatrix) as ArrayLike<number> as number[],
    );
    const s = this.scale;
    return m.multiply(new THREE.Matrix4().makeTranslation(this.origin.x, this.origin.y, 0).scale(new THREE.Vector3(s, -s, s)));
  }
}

/** Dessine une scène three.js dans la carte sans perturber MapLibre. */
export function renderScene(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
): void {
  renderer.resetState();
  // La carte a pu changer de taille (panneau replié, tablette tournée…).
  renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  renderer.render(scene, camera);
  // three.js laisse des réglages WebGL à lui : on remet l'état par défaut.
  renderer.resetState();
}
