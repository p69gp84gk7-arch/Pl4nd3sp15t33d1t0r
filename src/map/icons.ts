/**
 * Dessine les pictogrammes de la carte (services, sommets) directement
 * dans le navigateur, sans fichiers d'images à télécharger.
 */
import type { Map as MlMap } from 'maplibre-gl';
import { EQUIPMENT, FUN_ZONES, LIFT_GROUPS, LIFT_TYPES, liftGroupOf, PISTE_DIFFICULTIES, POI_CATEGORIES } from '../osm/categories';
import { drawGlyph } from '../ui/glyphs';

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
  drawGlyph(ctx, symbol, SIZE / 2, SIZE / 2, 36, '#ffffff', 2.4);
  return ctx.getImageData(0, 0, SIZE, SIZE);
}

/**
 * Pastille d'un espace ludique : grand rond coloré, liseré blanc et ombre
 * légère, avec le pictogramme au centre (dessinée en haute définition).
 */
export function drawBadge(color: string, symbol: string): ImageData {
  const S = 112;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');
  const r = S / 2 - 8;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, r, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, r - 6, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  drawGlyph(ctx, symbol, S / 2, S / 2, 54, '#ffffff', 2.2);
  return ctx.getImageData(0, 0, S, S);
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

/**
 * Motif de forêt « dessinée » : de petits sapins répétés, comme sur les plans
 * des pistes peints à la main. En hiver, les sapins ont la pointe enneigée.
 */
export function drawForestPattern(season: 'winter' | 'summer'): ImageData {
  const S = 48;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');
  ctx.fillStyle = season === 'winter' ? 'rgba(95, 132, 103, 0.18)' : 'rgba(76, 122, 58, 0.28)';
  ctx.fillRect(0, 0, S, S);
  const dark = season === 'winter' ? '#2f4f3c' : '#2c5326';
  const light = season === 'winter' ? '#557a62' : '#4f8a3c';
  // Trois sapins décalés : le motif ne fait pas de lignes trop régulières.
  const firs: [number, number, number][] = [
    [12, 18, 1],
    [36, 12, 0.85],
    [27, 40, 1.1],
  ];
  for (const [x, y, k] of firs) {
    const h = 15 * k;
    const w = 10 * k;
    ctx.beginPath();
    ctx.moveTo(x, y - h / 2);
    ctx.lineTo(x + w / 2, y + h / 2);
    ctx.lineTo(x - w / 2, y + h / 2);
    ctx.closePath();
    ctx.fillStyle = dark;
    ctx.fill();
    // Côté éclairé (la lumière vient du nord-ouest, à gauche).
    ctx.beginPath();
    ctx.moveTo(x, y - h / 2);
    ctx.lineTo(x, y + h / 2);
    ctx.lineTo(x - w / 2, y + h / 2);
    ctx.closePath();
    ctx.fillStyle = light;
    ctx.fill();
    if (season === 'winter') {
      ctx.beginPath();
      ctx.moveTo(x, y - h / 2);
      ctx.lineTo(x + w / 6, y - h / 6);
      ctx.lineTo(x - w / 6, y - h / 6);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
  }
  return ctx.getImageData(0, 0, S, S);
}

export function registerIcons(map: MlMap): void {
  for (const season of ['winter', 'summer'] as const) {
    const id = `pattern-forest-${season}`;
    if (!map.hasImage(id)) map.addImage(id, drawForestPattern(season), { pixelRatio: 2 });
  }
  for (const kind of ['snow_cannon', 'snow_lance', 'snow_plant', 'transformer'] as const) {
    const def = EQUIPMENT[kind];
    if (!map.hasImage(`equip-${kind}`)) map.addImage(`equip-${kind}`, drawPoiIcon(def.color, def.icon));
  }
  if (!map.hasImage('icon-pylon')) map.addImage('icon-pylon', drawPylon());
  for (const [kind, def] of Object.entries(POI_CATEGORIES)) {
    const id = `poi-${kind}`;
    if (!map.hasImage(id)) map.addImage(id, drawPoiIcon(def.color, def.icon));
  }
  for (const [kind, def] of Object.entries(FUN_ZONES)) {
    const id = `fun-${kind}`;
    if (!map.hasImage(id)) map.addImage(id, drawBadge(def.color, def.icon), { pixelRatio: 2 });
  }
  // Espace débutant : pastille verte avec une pousse.
  if (!map.hasImage('piste-debutant')) map.addImage('piste-debutant', drawBadge(PISTE_DIFFICULTIES.debutant.color, 'i:sprout'), { pixelRatio: 2 });
  // Remontées : pictogramme du type (télésiège, téléski, télécabine…) au milieu du câble.
  for (const kind of Object.keys(LIFT_TYPES)) {
    const id = `lift-${kind}`;
    if (!map.hasImage(id)) map.addImage(id, drawPoiIcon('#263238', LIFT_GROUPS[liftGroupOf(kind)].icon));
  }
  if (!map.hasImage('icon-peak')) map.addImage('icon-peak', drawTriangle('#5d4037', false));
  if (!map.hasImage('icon-saddle')) map.addImage('icon-saddle', drawTriangle('#8d6e63', true));
}
