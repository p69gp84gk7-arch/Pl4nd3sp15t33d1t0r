/**
 * Petites questions posées à l'écran (un texte à taper, un choix dans une liste). Elles remplacent
 * celles du navigateur, qui n'existent pas dans la version Windows et bloquent toute la page.
 */
import { button, el } from './dom';

interface AskOptions {
  /** Explication sous la question. */
  hint?: string;
  /** Texte du bouton qui valide. */
  ok?: string;
  placeholder?: string;
}

function ask<T extends HTMLElement & { value: string }>(title: string, field: T, opts: AskOptions): Promise<string | null> {
  return new Promise((resolve) => {
    let answer: string | null = null;
    const dialog = el('dialog', { class: 'ask-dialog', 'aria-label': title });
    const form = el(
      'form',
      { method: 'dialog' },
      el('label', {}, el('strong', {}, title), field),
      ...(opts.hint ? [el('p', { class: 'hint' }, opts.hint)] : []),
      el('div', { class: 'ask-buttons' }, button('Annuler', 'Fermer sans rien changer', () => dialog.close()), el('button', { type: 'submit', class: 'primary' }, opts.ok ?? 'Valider')),
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      answer = field.value;
      dialog.close();
    });
    // Les raccourcis de l'éditeur (P pour piste…) ne se déclenchent pas pendant qu'on écrit.
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(answer);
    });
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
    field.focus();
  });
}

/** Demande un texte ; `null` si on annule. */
export function askText(title: string, value = '', opts: AskOptions = {}): Promise<string | null> {
  const input = el('input', { type: 'text', autocomplete: 'off', ...(opts.placeholder ? { placeholder: opts.placeholder } : {}) });
  input.value = value;
  const answer = ask(title, input, opts);
  input.select();
  return answer;
}

/** Demande un choix dans une liste ; `null` si on annule. */
export function askChoice(title: string, choices: { value: string; label: string }[], value: string, opts: AskOptions = {}): Promise<string | null> {
  const select = el('select', {}, ...choices.map((c) => el('option', { value: c.value }, c.label)));
  select.value = value;
  return ask(title, select, opts);
}
