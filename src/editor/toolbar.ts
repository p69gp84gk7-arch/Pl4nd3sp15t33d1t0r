/**
 * Barre d'outils verticale, à droite de la carte : de petits boutons à
 * pictogramme (le nom s'affiche au survol), annuler / rétablir, et une ligne
 * d'aide en haut de la carte qui explique quoi faire avec l'outil choisi.
 */
import { icon, type IconName } from '../ui/glyphs';
import { TOOLS, type Tool } from './editor';

export interface ToolbarCallbacks {
  onTool(id: string): void;
  onUndo(): void;
  onRedo(): void;
}

const NAMES_KEY = 'plan-des-pistes:noms-outils';

export class Toolbar {
  readonly root: HTMLElement;
  private buttons = new Map<string, HTMLButtonElement>();
  private undoBtn: HTMLButtonElement;
  private redoBtn: HTMLButtonElement;
  private hint: HTMLElement;

  constructor(parent: HTMLElement, cb: ToolbarCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'toolbar';
    const bar = document.createElement('div');
    bar.className = 'toolbar-buttons';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Outils de dessin');
    bar.setAttribute('aria-orientation', 'vertical');

    for (const t of TOOLS) {
      if (t.parent) continue;
      const b = this.button(t.icon, t.label, () => cb.onTool(t.id));
      b.dataset.tool = t.id;
      this.buttons.set(t.id, b);
      bar.append(b);
    }
    const sep = document.createElement('span');
    sep.className = 'toolbar-sep';
    this.undoBtn = this.button('undo', 'Annuler', cb.onUndo);
    this.redoBtn = this.button('redo', 'Rétablir', cb.onRedo);
    // Afficher le nom des outils à côté des pictogrammes (réglage mémorisé).
    const names = this.button('type', 'Afficher le nom des outils', () => setNames(!document.body.classList.contains('tool-names')));
    names.classList.add('toolbar-names');
    const setNames = (on: boolean) => {
      document.body.classList.toggle('tool-names', on);
      names.classList.toggle('active', on);
      names.title = on ? 'Cacher le nom des outils' : 'Afficher le nom des outils';
      localStorage.setItem(NAMES_KEY, on ? '1' : '0');
    };
    setNames(localStorage.getItem(NAMES_KEY) === '1');
    const sep2 = document.createElement('span');
    sep2.className = 'toolbar-sep';
    bar.append(sep, this.undoBtn, this.redoBtn, sep2, names);

    this.hint = document.createElement('div');
    this.hint.className = 'toolbar-hint';
    this.root.append(bar, this.hint);
    parent.append(this.root);
  }

  private button(glyph: IconName, label: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    const l = document.createElement('span');
    l.className = 'tool-label';
    l.textContent = label;
    b.append(icon(glyph, 20), l);
    b.addEventListener('click', onClick);
    return b;
  }

  setTool(tool: Tool): void {
    for (const [id, b] of this.buttons) b.classList.toggle('active', id === (tool.parent ?? tool.id));
    this.setHint(`${tool.label} — ${tool.hint}`);
  }

  setHint(text: string): void {
    this.hint.textContent = text;
    this.hint.hidden = !text;
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.undoBtn.disabled = !canUndo;
    this.redoBtn.disabled = !canRedo;
  }
}
