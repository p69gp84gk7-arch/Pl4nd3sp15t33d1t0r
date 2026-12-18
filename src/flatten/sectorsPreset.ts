/**
 * « Plan des secteurs » : comme le plan des pistes peint de Superbagnères, chaque
 * secteur du domaine est photographié sous son meilleur angle (vue 3D inclinée), puis
 * les vues sont posées côte à côte sur une page en paysage, légèrement tournées en
 * éventail et déformées, pour voir tous les secteurs sur un même plan.
 *
 * Ici : le calcul pur (ordre des secteurs, place des vues sur la page).
 */
import type { Piece } from './page';

/** Un secteur : son nom et son emprise [ouest, sud, est, nord]. */
export interface SectorBox {
  name: string;
  bbox: [number, number, number, number];
}

/** Position d'un point à l'écran, de gauche à droite, quand la carte est tournée de `bearing` degrés. */
export function acrossScreen(lng: number, lat: number, bearing: number): number {
  const b = (bearing * Math.PI) / 180;
  const dx = lng * Math.cos((lat * Math.PI) / 180);
  return dx * Math.cos(b) - lat * Math.sin(b);
}

const centerOf = (b: SectorBox['bbox']): [number, number] => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

/** Les secteurs dans l'ordre où on les voit, de gauche à droite. */
export function orderAcross(sectors: SectorBox[], bearing: number): SectorBox[] {
  return [...sectors].sort((a, b) => {
    const [ax, ay] = centerOf(a.bbox);
    const [bx, by] = centerOf(b.bbox);
    return acrossScreen(ax, ay, bearing) - acrossScreen(bx, by, bearing);
  });
}

/**
 * Sans secteur dessiné : le domaine coupé en `n` parts égales, de gauche à droite pour
 * quelqu'un qui le regarde dans la direction `bearing`.
 */
export function splitDomain(domain: SectorBox['bbox'], n: number, bearing: number): SectorBox[] {
  const [w, s, e, nn] = domain;
  // Regard plutôt nord-sud : on coupe d'ouest en est ; plutôt est-ouest : du sud au nord.
  const b = (((bearing % 360) + 360) % 360) * (Math.PI / 180);
  const alongLng = Math.abs(Math.cos(b)) >= Math.abs(Math.sin(b));
  const parts: SectorBox[] = [];
  for (let i = 0; i < n; i++) {
    const bbox: SectorBox['bbox'] = alongLng
      ? [w + ((e - w) * i) / n, s, w + ((e - w) * (i + 1)) / n, nn]
      : [w, s + ((nn - s) * i) / n, e, s + ((nn - s) * (i + 1)) / n];
    parts.push({ name: `Secteur ${i + 1}`, bbox });
  }
  return orderAcross(parts, bearing).map((p, i) => ({ ...p, name: `Secteur ${i + 1}` }));
}

/**
 * Emprise à cadrer pour une vue inclinée : la profondeur (dans la direction du regard)
 * paraît écrasée par l'inclinaison, on la réduit de moitié pour cadrer plus près.
 */
export function viewBox(b: SectorBox['bbox'], bearing: number): SectorBox['bbox'] {
  const r = (bearing * Math.PI) / 180;
  const kLat = 1 - 0.5 * Math.abs(Math.cos(r));
  const kLng = 1 - 0.5 * Math.abs(Math.sin(r));
  const [cx, cy] = centerOf(b);
  const hw = ((b[2] - b[0]) / 2) * kLng;
  const hh = ((b[3] - b[1]) / 2) * kLat;
  return [cx - hw, cy - hh, cx + hw, cy + hh];
}

/**
 * Place `pieces` côte à côte sur une page de hauteur `pageH` (largeur 1) : un peu de
 * recouvrement avec fondu, une rotation en éventail et une légère déformation.
 */
export function panoramaLayout(pieces: Piece[], pageH: number): void {
  const n = pieces.length;
  if (!n) return;
  pieces.forEach((p, i) => {
    const mid = i - (n - 1) / 2;
    p.width = Math.min(1.12 / n, (0.85 * pageH) / Math.max(p.aspect, 0.1));
    p.x = (i + 0.5) / n;
    p.y = pageH * 0.54 + Math.abs(mid) * 0.02;
    p.rotation = mid * 4;
    p.feather = i === 0 && n === 1 ? 0 : 0.1;
    p.perspective = 0.25;
    p.curve = 0.12;
    p.offsets = [];
  });
}
