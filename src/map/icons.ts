/**
 * Dessine les pictogrammes de la carte (services, sommets) directement
 * dans le navigateur, sans fichiers d'images à télécharger.
 */
import type { Map as MlMap } from 'maplibre-gl';
import { EQUIPMENT, POI_CATEGORIES } from '../osm/categories';

const SIZE = 64;

function canvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');
  return [c, ctx];
}

/** Rond coloré avec un symbole blanc au centre. */
export function drawPoiIcon(color: string, symbol: string): ImageData {
  const [, ctx] = canvas();
  const r = SIZE / 2 - 3;
  ctx.beginPath();
  ctx.arc(SIZE / 2, SIZE / 2, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  const fontSize = symbol.length >= 3 ? 20 : symbol.length === 2 ? 26 : 32;
  ctx.font = `bold ${fontSize}px "Segoe UI Symbol", "Noto Color Emoji", "Apple Color Emoji", sans-serif`;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(symbol, SIZE / 2, SIZE / 2 + 2);
  return ctx.getImageData(0, 0, SIZE, SIZE);
}

function drawTriangle(fill: string, small: boolean): ImageData {
  const [, ctx] = canvas();
  const h = small ? 26 : 40;
  const w = small ? 30 : 44;
  const cx = SIZE / 2;
  const cy = SIZE / 2;
  ctx.beginPath();
  ctx.moveTo(cx, cy - h / 2);
  ctx.lineTo(cx + w / 2, cy + h / 2);
  ctx.lineTo(cx - w / 2, cy + h / 2);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  return ctx.getImageData(0, 0, SIZE, SIZE);
}

/** Petit carré sombre : pylône de remontée. */
function drawPylon(): ImageData {
  const [, ctx] = canvas();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(SIZE / 2 - 14, SIZE / 2 - 14, 28, 28);
  ctx.fillStyle = EQUIPMENT.pylon.color;
  ctx.fillRect(SIZE / 2 - 10, SIZE / 2 - 10, 20, 20);
  return ctx.getImageData(0, 0, SIZE, SIZE);
}

export function registerIcons(map: MlMap): void {
  for (const kind of ['snow_cannon', 'snow_lance'] as const) {
    const def = EQUIPMENT[kind];
    if (!map.hasImage(`equip-${kind}`)) map.addImage(`equip-${kind}`, drawPoiIcon(def.color, def.icon));
  }
  if (!map.hasImage('icon-pylon')) map.addImage('icon-pylon', drawPylon());
  for (const [kind, def] of Object.entries(POI_CATEGORIES)) {
    const id = `poi-${kind}`;
    if (!map.hasImage(id)) map.addImage(id, drawPoiIcon(def.color, def.icon));
  }
  if (!map.hasImage('icon-peak')) map.addImage('icon-peak', drawTriangle('#5d4037', false));
  if (!map.hasImage('icon-saddle')) map.addImage('icon-saddle', drawTriangle('#8d6e63', true));
}
