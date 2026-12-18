/**
 * Adresse d'un écran de diffusion : une vue de la carte, plein écran, avec les bulles
 * de statut à jour. Tout est dans l'adresse (cadrage, options), pour pouvoir l'ouvrir
 * sur un autre écran, une télévision, un panneau…
 *
 * Exemple : …/?ecran=Front%20de%20neige&station=superbagneres&c=0.59,42.76,14.5,20,55,1&liste=1
 */
export interface ScreenCamera {
  center: [number, number];
  zoom: number;
  bearing: number;
  pitch: number;
  view3d: boolean;
}

export interface ScreenOptions {
  /** Titre affiché en haut de l'écran. */
  name: string;
  station: string;
  camera: ScreenCamera;
  bubbles: boolean;
  labels: boolean;
  /** Bandeau avec la liste des pistes et leur statut. */
  list: boolean;
  /** Retour automatique au cadrage après N secondes sans toucher l'écran (0 = jamais). */
  back: number;
  /** Adresse du tableur Google Sheet (pour un écran sur un autre appareil). */
  sheet?: string;
  /** Mise en page des éléments de l'écran (compressée, voir screenLayout.ts). */
  layout?: string;
  /** Ouvre l'écran en mode « aménager » (déplacer, redimensionner, afficher les éléments). */
  edit?: boolean;
}

const r = (n: number, d: number) => String(Number(n.toFixed(d)));

export function screenUrl(base: string, o: ScreenOptions): string {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  const p = u.searchParams;
  p.set('ecran', o.name);
  p.set('station', o.station);
  const c = o.camera;
  p.set('c', [r(c.center[0], 5), r(c.center[1], 5), r(c.zoom, 2), r(c.bearing, 1), r(c.pitch, 1), c.view3d ? '1' : '0'].join(','));
  if (!o.bubbles) p.set('bulles', '0');
  if (o.labels) p.set('noms', '1');
  if (o.list) p.set('liste', '1');
  if (o.back !== 60) p.set('retour', String(Math.max(0, Math.round(o.back))));
  if (o.sheet) p.set('sheet', o.sheet);
  if (o.layout) p.set('m', o.layout);
  if (o.edit) p.set('amenager', '1');
  return u.toString();
}

/** Relit une adresse d'écran ; undefined si ce n'est pas un écran. */
export function parseScreen(search: string): ScreenOptions | undefined {
  const p = new URLSearchParams(search);
  if (!p.has('ecran')) return undefined;
  const nums = (p.get('c') ?? '').split(',').map(Number);
  const ok = nums.length >= 5 && nums.slice(0, 5).every(Number.isFinite);
  const camera: ScreenCamera | undefined = ok
    ? { center: [nums[0], nums[1]], zoom: nums[2], bearing: nums[3], pitch: nums[4], view3d: nums[5] === 1 }
    : undefined;
  const back = Number(p.get('retour') ?? 60);
  return {
    name: p.get('ecran') || 'Écran',
    station: p.get('station') ?? '',
    camera: camera ?? { center: [0, 0], zoom: -1, bearing: 0, pitch: 0, view3d: false },
    bubbles: p.get('bulles') !== '0',
    labels: p.get('noms') === '1',
    list: p.get('liste') === '1',
    back: Number.isFinite(back) ? Math.max(0, back) : 60,
    ...(p.get('sheet') ? { sheet: p.get('sheet')! } : {}),
    ...(p.get('m') ? { layout: p.get('m')! } : {}),
    ...(p.get('amenager') === '1' ? { edit: true } : {}),
  };
}
