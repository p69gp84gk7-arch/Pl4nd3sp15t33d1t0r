/** Les touches écrites sur les boutons du jeu : elles suivent les choix du joueur. */
import { el } from '../ui/dom';
import { mine } from './bindings';
import type { ActId } from './keys';

/** La touche d'une commande, dans une phrase. */
export const key = (id: ActId, pad = false): string => mine.cap(id, pad) || '(sans touche)';

/** La touche d'une commande, à poser sur son bouton ; `pad` : celle du pavé numérique s'il y en a une. */
export function keyCap(id: ActId, pad = false): HTMLElement {
  const k = el('kbd', { 'data-act': id, ...(pad ? { 'data-pad': '' } : {}) });
  write(k);
  return k;
}

function write(k: HTMLElement): void {
  const id = k.dataset.act as ActId;
  const text = mine.cap(id, k.dataset.pad !== undefined);
  if (k.textContent !== text) k.textContent = text;
  k.classList.toggle('long', text.length > 2);
  const b = k.closest<HTMLElement>('[data-tip]');
  if (!b) return;
  b.classList.toggle('long', text.length > 1);
  tip(b, id);
}

function tip(b: HTMLElement, id: ActId): void {
  const keys = mine.say(id);
  b.title = `${b.dataset.tip}${keys ? ` (${keys})` : ''}`;
}

/** Récrit toutes les touches sous `root`, et l'infobulle des boutons qui en ont une (`data-tip`, avec `data-act` si aucune touche n'est écrite dessus). */
export function refreshCaps(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('kbd[data-act]').forEach(write);
  root.querySelectorAll<HTMLElement>('[data-tip][data-act]').forEach((b) => tip(b, b.dataset.act as ActId));
}
