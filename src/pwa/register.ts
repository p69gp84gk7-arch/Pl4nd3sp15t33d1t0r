/** Met en place la mémoire hors réseau (sw.js), une fois l'application ouverte pour ne pas la ralentir. */
export function registerOffline(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const go = () => setTimeout(() => void navigator.serviceWorker.register('./sw.js').catch(() => {}), 4000);
  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go, { once: true });
}
