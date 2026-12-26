import { el } from '../ui/dom';

/** Imprime l'image de la page sur le papier choisi (le navigateur propose aussi « Enregistrer en PDF »). */
export function printImage(url: string, mm: [number, number], alt: string, margin = 5): void {
  const [pw, ph] = mm;
  const style = el('style', {}, `@page { size: ${pw}mm ${ph}mm; margin: ${margin}mm; }`);
  const img = el('img', { src: url, alt: alt || 'Plan des pistes' });
  const sheet = el('div', { id: 'print-sheet' }, img);
  document.head.append(style);
  document.body.append(sheet);
  document.body.classList.add('printing');
  const cleanup = () => {
    sheet.remove();
    style.remove();
    document.body.classList.remove('printing');
    URL.revokeObjectURL(url);
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  const go = () => {
    window.print();
    // Certains navigateurs (iPad) n'envoient pas « afterprint » : on nettoie de toute façon.
    setTimeout(() => document.body.classList.contains('printing') && cleanup(), 60000);
  };
  if (img.complete) go();
  else img.addEventListener('load', go, { once: true });
}
