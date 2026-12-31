/** Les étiquettes posées sur la neige (volumes, ancrages, canons…), à l'écran. */
import * as THREE from 'three';
import { el } from '../ui/dom';

export interface Label {
  /** Place dans le jeu (m), et distance de la machine (m). */
  x: number;
  y: number;
  z: number;
  d: number;
  text: string;
  small?: string;
  cls: string;
}

export class Labels {
  readonly root = el('div', { class: 'groom-labels', 'aria-hidden': 'true' });
  private pool: HTMLElement[] = [];
  private v = new THREE.Vector3();

  draw(list: Label[], camera: THREE.PerspectiveCamera, fade = 130): void {
    list.sort((a, b) => a.d - b.d);
    camera.updateMatrixWorld();
    const [W, H] = [this.root.clientWidth, this.root.clientHeight];
    const { v } = this;
    let used = 0;
    const taken: [number, number][] = [];
    for (const l of list) {
      if (used >= 12) break;
      v.set(l.x, l.z, -l.y).project(camera);
      if (v.z > 1 || Math.abs(v.x) > 0.98 || Math.abs(v.y) > 0.95) continue;
      const [px, py] = [Math.max(74, Math.min(W - 74, ((v.x + 1) / 2) * W)), ((1 - v.y) / 2) * H];
      if (py < 100) continue;
      // Pas deux étiquettes l'une sur l'autre : la plus proche gagne.
      if (taken.some(([a, b]) => Math.abs(a - px) < 86 && Math.abs(b - py) < 38)) continue;
      taken.push([px, py]);
      const e = (this.pool[used] ??= this.root.appendChild(el('div', {}, el('b', {}), el('small', {}))));
      used++;
      if (e.className !== `groom-label ${l.cls}`) e.className = `groom-label ${l.cls}`;
      const [t, m] = [e.children[0], e.children[1]];
      if (t.textContent !== l.text) t.textContent = l.text;
      if (m.textContent !== (l.small ?? '')) m.textContent = l.small ?? '';
      e.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, -100%)`;
      e.style.opacity = String(Math.min(1, 1.5 - l.d / fade));
    }
    for (let i = used; i < this.pool.length; i++) this.pool[i].className = 'groom-label off';
  }
}
