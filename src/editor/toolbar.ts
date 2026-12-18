/**
 * Barre d'outils posée sur la carte : outils de dessin, annuler / rétablir,
 * et une ligne d'aide qui explique quoi faire.
 */
import { TOOLS, type Tool } from './editor';

export interface ToolbarCallbacks {
  onTool(id: string): void;
  onUndo(): void;
  onRedo(): void;
}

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

    for (const t of TOOLS) {
      const b = this.button(t.icon, t.label, () => cb.onTool(t.id));
      b.dataset.tool = t.id;
      this.buttons.set(t.id, b);
      bar.append(b);
    }
    const sep = document.createElement('span');
    sep.className = 'toolbar-sep';
    this.undoBtn = this.button('↶', 'Annuler', cb.onUndo);
    this.redoBtn = this.button('↷', 'Rétablir', cb.onRedo);
    bar.append(sep, this.undoBtn, this.redoBtn);

    this.hint = document.createElement('div');
    this.hint.className = 'toolbar-hint';
    this.root.append(bar, this.hint);
    parent.append(this.root);
  }

  private button(icon: string, label: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    const i = document.createElement('span');
    i.className = 'tool-icon';
    i.textContent = icon;
    const l = document.createElement('span');
    l.className = 'tool-label';
    l.textContent = label;
    b.append(i, l);
    b.addEventListener('click', onClick);
    return b;
  }

  setTool(tool: Tool): void {
    for (const [id, b] of this.buttons) b.classList.toggle('active', id === tool.id);
    this.setHint(tool.hint);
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
