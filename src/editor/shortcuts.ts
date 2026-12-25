/** Les raccourcis clavier de l'éditeur, et la petite fenêtre qui les montre (touche « ? »). */
import { button, el } from '../ui/dom';
import { TOOLS } from './editor';

/** L'outil d'une touche (sans Ctrl), ou rien. */
export const toolForKey = (key: string): string | undefined => TOOLS.find((t) => t.key === key.toUpperCase())?.id;

const OTHERS: [string, string][] = [
  ['/', 'Chercher une piste, un canon, un service…'],
  ['Ctrl + Z', 'Annuler'],
  ['Ctrl + Y', 'Rétablir'],
  ['Ctrl + D', 'Dupliquer l’objet sélectionné'],
  ['Suppr', 'Supprimer l’objet sélectionné'],
  ['Entrée', 'Terminer le tracé'],
  ['Échap', 'Abandonner le tracé, fermer la fiche'],
  ['?', 'Afficher cette liste'],
];

let dialog: HTMLDialogElement | undefined;

export function showShortcuts(): void {
  if (!dialog) {
    const row = ([key, text]: [string, string]) => el('div', { class: 'keys-row' }, el('kbd', {}, key), el('span', {}, text));
    dialog = el(
      'dialog',
      { class: 'keys-dialog', 'aria-label': 'Raccourcis clavier' },
      el('h2', {}, 'Raccourcis clavier'),
      el(
        'div',
        { class: 'keys-cols' },
        el('div', {}, el('h3', {}, 'Outils'), ...TOOLS.filter((t) => t.key).map((t) => row([t.key!, t.label]))),
        el('div', {}, el('h3', {}, 'Actions'), ...OTHERS.map(row)),
      ),
      button('Fermer', 'Fermer', () => dialog?.close(), 'primary'),
    );
    // Toucher à côté ferme aussi la fenêtre.
    dialog.addEventListener('click', (e) => e.target === dialog && dialog?.close());
    document.body.append(dialog);
  }
  if (!dialog.open) dialog.showModal();
}
