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

/**
 * Parcours d'orientation, dans la couleur du parcours : balise (rond plein pour
 * le numéro), départ (triangle) ou arrivée (double rond). Haute définition.
 */
export function drawOrientIcon(kind: 'control' | 'square' | 'start' | 'finish', color: string): ImageData {
  const S = 96;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D indisponible');
  const m = S / 2;
  ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;
  if (kind === 'start') {
    const r = S / 2 - 8;
    const pts = [0, 1, 2].map((i) => [m + r * Math.sin((i * 2 * Math.PI) / 3), m + 6 - r * Math.cos((i * 2 * Math.PI) / 3)]);
    const path = (): void => {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
    };
    ctx.lineJoin = 'round';
    path();
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.shadowColor = 'transparent';
    path();
    ctx.fillStyle = color;
    ctx.fill();
  } else if (kind === 'finish') {
    ctx.beginPath();
    ctx.arc(m, m, S / 2 - 7, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 7;
    ctx.strokeStyle = color;
    for (const r of [S / 2 - 13, S / 2 - 26]) {
      ctx.beginPath();
      ctx.arc(m, m, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (kind === 'square') {
    ctx.beginPath();
    ctx.roundRect(8, 8, S - 16, S - 16, 12);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.roundRect(13, 13, S - 26, S - 26, 8);
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(m, m, S / 2 - 7, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.beginPath();
    ctx.arc(m, m, S / 2 - 12, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
  return ctx.getImageData(0, 0, S, S);
}

/** Nom de l'image d'un objet de parcours : `orient-control-b0189a`. */
const ORIENT_IMAGE = /^orient-(control|square|start|finish)-([0-9a-f]{6})$/i;

export function registerIcons(map: MlMap, missing?: string): void {
  // Images des parcours d'orientation : créées à la demande, une par couleur.
  const o = missing ? ORIENT_IMAGE.exec(missing) : null;
  if (o && missing && !map.hasImage(missing)) {
    map.addImage(missing, drawOrientIcon(o[1] as 'control' | 'square' | 'start' | 'finish', `#${o[2]}`), { pixelRatio: 2 });
  }
  for (const season of ['winter', 'summer'] as const) {
    const id = `pattern-forest-${season}`;
    if (!map.hasImage(id)) map.addImage(id, drawForestPattern(season), { pixelRatio: 2 });
  }
  for (const kind of ['snow_cannon', 'snow_lance', 'snow_plant', 'transformer', 'winch_anchor'] as const) {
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
