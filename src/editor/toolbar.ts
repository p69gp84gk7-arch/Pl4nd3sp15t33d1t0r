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
  onHelp(): void;
}

const NAMES_KEY = 'plan-des-pistes:noms-outils';
/** Le choix de la personne ; sinon, les noms sont affichés quand l'écran est assez grand. */
const namesOn = (): boolean => {
  const v = localStorage.getItem(NAMES_KEY);
  // « 0 » a longtemps été écrit d'office, sans que personne ne l'ait choisi : seuls « 1 » et « non » comptent.
  return v === '1' || (v !== 'non' && matchMedia('(min-width: 1200px) and (min-height: 700px) and (pointer: fine)').matches);
};

function sepLine(): HTMLElement {
  const sep = document.createElement('span');
  sep.className = 'toolbar-sep';
  return sep;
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
    bar.setAttribute('aria-orientation', 'vertical');

    for (const t of TOOLS) {
      if (t.parent) continue;
      if (t.group) bar.append(sepLine());
      const b = this.button(t.icon, t.label, () => cb.onTool(t.id), t.key);
      b.dataset.tool = t.id;
      this.buttons.set(t.id, b);
      bar.append(b);
    }
    this.undoBtn = this.button('undo', 'Annuler', cb.onUndo);
    this.redoBtn = this.button('redo', 'Rétablir', cb.onRedo);
    // Afficher le nom des outils à côté des pictogrammes (réglage mémorisé).
    const names = this.button('type', 'Afficher le nom des outils', () => setNames(!document.body.classList.contains('tool-names')));
    names.classList.add('toolbar-names');
    const setNames = (on: boolean, chosen = true) => {
      document.body.classList.toggle('tool-names', on);
      names.classList.toggle('active', on);
      names.title = on ? 'Cacher le nom des outils' : 'Afficher le nom des outils';
      names.querySelector('.tool-label')!.textContent = on ? 'Cacher les noms' : 'Nom des outils';
      if (chosen) localStorage.setItem(NAMES_KEY, on ? '1' : 'non');
    };
    setNames(namesOn(), false);
    const help = this.button('keyboard', 'Raccourcis', cb.onHelp, '?');
    help.classList.add('toolbar-help');
    bar.append(sepLine(), this.undoBtn, this.redoBtn, sepLine(), names, help);
    // Petit écran : un dégradé en bas de la barre dit qu'il reste des outils en dessous.
    const more = () => bar.classList.toggle('more', bar.scrollTop + bar.clientHeight < bar.scrollHeight - 6);
    bar.addEventListener('scroll', more, { passive: true });
    new ResizeObserver(more).observe(bar);

    this.hint = document.createElement('div');
    this.hint.className = 'toolbar-hint';
    this.root.append(bar, this.hint);
    parent.append(this.root);
  }

  private button(glyph: IconName, label: string, onClick: () => void, key?: string): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = key ? `${label} (touche ${key})` : label;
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
