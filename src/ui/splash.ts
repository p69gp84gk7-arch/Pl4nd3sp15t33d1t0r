/** L'écran d'ouverture (dessiné dans index.html) : il s'efface dès qu'il y a quelque chose à montrer. */
const splash = () => document.getElementById('splash');

export function hideSplash(): void {
  const s = splash();
  if (!s || s.classList.contains('leaving')) return;
  s.classList.add('leaving');
  setTimeout(() => s.remove(), 350);
}

export function splashText(text: string): void {
  const p = splash()?.querySelector('p');
  if (p) p.textContent = text;
}

/** L'application n'a pas pu être téléchargée : on le dit, avec un bouton pour réessayer. */
export function splashError(): void {
  const s = splash();
  if (!s) return;
  splashText('L’application n’a pas pu être téléchargée. Vérifiez la connexion Internet, puis réessayez.');
  s.classList.add('stuck');
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = 'Réessayer';
  b.addEventListener('click', () => location.reload());
  s.append(b);
}
