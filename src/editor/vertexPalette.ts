/**
 * Palette d'outils qui s'ouvre à côté d'un point quand on le touche pendant
 * la modification d'un tracé : pensée pour la tablette (pas de clic droit,
 * de gros boutons faciles à toucher).
 */
import { icon, type IconName } from '../ui/glyphs';
import type { Editor, VertexInfo } from './editor';

export class VertexPalette {
  readonly root: HTMLElement;
  private ring: HTMLElement;

  constructor(
    parent: HTMLElement,
    private editor: Editor,
  ) {
    this.ring = document.createElement('div');
    this.ring.className = 'vertex-ring';
    this.ring.hidden = true;
    this.root = document.createElement('div');
    this.root.className = 'vertex-palette';
    this.root.hidden = true;
    this.root.setAttribute('role', 'toolbar');
    this.root.setAttribute('aria-label', 'Outils du point');
    parent.append(this.ring, this.root);
  }

  render(info: VertexInfo | undefined): void {
    this.root.hidden = this.ring.hidden = !info;
    if (!info) return;
    this.ring.style.transform = `translate(${info.x}px, ${info.y}px)`;
    this.root.replaceChildren();
    const btn = (
      label: string,
      glyph: IconName,
      title: string,
      fn: () => void,
      opts: { disabled?: boolean; cls?: string } = {},
    ) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.append(icon(glyph));
      if (label) b.append(label);
      else b.setAttribute('aria-label', title);
      b.title = title;
      if (opts.cls) b.className = opts.cls;
      b.disabled = !!opts.disabled;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        fn();
      });
      this.root.append(b);
    };
    if (info.extending) {
      btn('Fin', 'check', 'Arrêter de prolonger le tracé', () => this.editor.stopExtending(), { cls: 'primary' });
    } else {
      btn('Point', 'trash', 'Supprimer ce point', () => this.editor.deleteVertex(), {
        disabled: !info.canDelete,
        cls: 'danger',
      });
      btn('Point', 'plus', 'Ajouter un point à côté', () => this.editor.insertVertex());
      if (info.isLine && info.end) btn('Prolonger', 'arrow-right-to-line', 'Ajouter des points au bout du tracé', () => this.editor.startExtending());
      if (info.canSplit) btn('Couper', 'scissors', 'Couper le tracé en deux ici', () => this.editor.splitAtVertex());
    }
    btn('', 'x', 'Fermer', () => this.editor.closeVertex());
    // La palette s'affiche sous le point, sans sortir de la carte.
    const parent = this.root.parentElement;
    const w = this.root.offsetWidth || 260;
    const h = this.root.offsetHeight || 48;
    const pw = parent?.clientWidth ?? window.innerWidth;
    const ph = parent?.clientHeight ?? window.innerHeight;
    let x = info.x - w / 2;
    let y = info.y + 28;
    if (y + h > ph - 8) y = info.y - 28 - h;
    x = Math.max(8, Math.min(pw - w - 8, x));
    this.root.style.transform = `translate(${x}px, ${y}px)`;
  }
}
