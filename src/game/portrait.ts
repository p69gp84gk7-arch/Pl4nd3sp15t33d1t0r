/**
 * Le personnage en photo, pour choisir sa tenue : on le dessine dans un coin de l'écran du jeu,
 * on en prend une copie, et l'image suivante du jeu repasse par-dessus.
 */
import * as THREE from 'three';
import type { SkierLook } from './outfits';
import { reflect } from './sky';
import { SkierModel } from './skierModel';

const keyOf = (l: SkierLook) => JSON.stringify(Object.entries(l).sort());

export class Portraits {
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(24, 1, 0.1, 30);
  /** Les petites images déjà faites. */
  private done = new Map<string, HTMLCanvasElement>();
  /** Le personnage de la grande image, gardé tant qu'on le fait tourner. */
  private big?: { key: string; model: SkierModel };

  constructor(
    private renderer: THREE.WebGLRenderer,
    private env: THREE.Texture | undefined,
  ) {
    this.scene.background = new THREE.Color('#e4edf6');
    const sun = new THREE.DirectionalLight('#fff3df', 2.6);
    sun.position.set(-2.2, 3.4, -3);
    const back = new THREE.DirectionalLight('#bcd6ff', 1.1);
    back.position.set(3, 2, 3);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(40, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f6f9fc' }));
    floor.position.y = -0.01;
    this.scene.add(new THREE.HemisphereLight('#eaf3ff', '#c9d3de', 1.5), sun, back, floor);
  }

  /** Une petite image de cette tenue (gardée en mémoire). */
  small(look: SkierLook, w: number, h: number): HTMLCanvasElement {
    const key = `${keyOf(look)} ${w}x${h}`;
    let c = this.done.get(key);
    if (!c) {
      c = sheet(w, h);
      const model = this.dress(look);
      this.shoot(model, c, 0.55);
      this.drop(model);
      this.done.set(key, c);
      if (this.done.size > 40) this.done.delete(this.done.keys().next().value!);
    }
    return c;
  }

  /** La grande image, tournée de `turn` radians. */
  large(look: SkierLook, c: HTMLCanvasElement, turn: number): void {
    const key = keyOf(look);
    if (this.big?.key !== key) {
      if (this.big) this.drop(this.big.model);
      this.big = { key, model: this.dress(look) };
    }
    this.shoot(this.big.model, c, turn);
  }

  private dress(look: SkierLook): SkierModel {
    const model = new SkierModel(look, 1);
    reflect(model.root, this.env);
    const still = { x: 0, y: 0, z: 0, heading: 0, ground: () => 0, speed: 0, turnG: 0, toFall: 0, steep: 0, air: false, spin: 0, flip: 0, fakie: false, charge: 0, brake: false, push: false, fallen: 0, sink: 0 };
    model.update(still, 0.016);
    return model;
  }

  private drop(model: SkierModel): void {
    this.scene.remove(model.root, model.ground);
    model.dispose();
  }

  private shoot(model: SkierModel, c: HTMLCanvasElement, turn: number): void {
    const r = this.renderer;
    const ratio = r.getPixelRatio();
    const [W, H] = [r.domElement.width, r.domElement.height];
    // La place qu'on prend dans l'écran du jeu, jamais plus grande que lui.
    const k = Math.min(1, W / c.width, H / c.height);
    const [w, h] = [Math.floor(c.width * k), Math.floor(c.height * k)];
    if (!w || !h) return;
    const wide = w / h;
    this.camera.aspect = wide;
    // Skis compris, il mesure environ deux mètres : on recule assez pour le voir en entier.
    const far = Math.max(5.1, 3.1 / wide);
    this.camera.position.set(Math.sin(turn) * far, 1.25, -Math.cos(turn) * far);
    this.camera.lookAt(0, 0.9, 0);
    this.camera.updateProjectionMatrix();
    this.scene.add(model.root, model.ground);
    const shadows = r.shadowMap.enabled;
    r.shadowMap.enabled = false;
    r.setScissorTest(true);
    r.setViewport(0, 0, w / ratio, h / ratio);
    r.setScissor(0, 0, w / ratio, h / ratio);
    r.render(this.scene, this.camera);
    r.setScissorTest(false);
    r.setViewport(0, 0, W / ratio, H / ratio);
    r.shadowMap.enabled = shadows;
    this.scene.remove(model.root, model.ground);
    c.getContext('2d')?.drawImage(r.domElement, 0, H - h, w, h, 0, 0, c.width, c.height);
  }

  dispose(): void {
    if (this.big) this.drop(this.big.model);
    this.big = undefined;
    this.done.clear();
  }
}

function sheet(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
