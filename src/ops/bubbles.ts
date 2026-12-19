/**
 * Les bulles de statut posées sur la carte :
 * ✓ vert = ouverte, ✕ rouge = fermée, horloge violette = en cours d'ouverture,
 * rond moitié vert / moitié rouge = partiellement ouverte.
 *
 * On peut les faire glisser (onglet « Ouverture des pistes ») ; un simple toucher
 * ouvre le choix du statut (ou, sur un écran de diffusion, la fiche de la piste).
 */
import type { GeoJSONSource, MapMouseEvent, MapTouchEvent } from 'maplibre-gl';
import type { ExpressionSpecification } from 'maplibre-gl';
import type { PlanMap } from '../map/planMap';
import { FONT_BOLD } from '../map/calques';
import { bubbleVisible, isTracked, type OpsState, type OpsStatus, type OpsTarget, STATUS_ORDER, statusOf } from './status';

const SOURCE = 'ops-bubbles';
export const BUBBLE_LAYER = 'ops-bubbles';
const ICON_PX = 64;

/** Forme d'une bulle : ronde pour les pistes, carrée pour les remontées. */
export type BubbleShape = 'round' | 'square';

/** Dessine l'icône d'un statut (carré de `px` pixels). */
export function drawStatusIcon(status: OpsStatus, px = ICON_PX, shape: BubbleShape = 'round'): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const ctx = c.getContext('2d')!;
  const r = px / 2 - px * 0.06;
  const cx = px / 2;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = px * 0.06;
  ctx.shadowOffsetY = px * 0.02;
  const square = shape === 'square';
  // Carré aux coins arrondis, un peu plus petit que le rond (même surface à l'œil).
  const outline = (half: number) => {
    ctx.beginPath();
    if (square) ctx.roundRect(cx - half * 0.9, cx - half * 0.9, half * 1.8, half * 1.8, half * 0.22);
    else ctx.arc(cx, cx, half, 0, Math.PI * 2);
  };
  outline(r);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.restore();
  const inner = r - px * 0.06;
  const disc = (color: string, from = 0, to = Math.PI * 2) => {
    ctx.save();
    outline(inner);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(cx, cx);
    ctx.arc(cx, cx, inner * 1.5, from, to);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = px * 0.09;
  const k = inner * 0.5;
  switch (status) {
    case 'open':
      disc('#2e9e44');
      ctx.beginPath();
      ctx.moveTo(cx - k * 0.95, cx + k * 0.05);
      ctx.lineTo(cx - k * 0.25, cx + k * 0.75);
      ctx.lineTo(cx + k * 1.0, cx - k * 0.7);
      ctx.stroke();
      break;
    case 'closed':
      disc('#d62828');
      ctx.beginPath();
      ctx.moveTo(cx - k * 0.75, cx - k * 0.75);
      ctx.lineTo(cx + k * 0.75, cx + k * 0.75);
      ctx.moveTo(cx + k * 0.75, cx - k * 0.75);
      ctx.lineTo(cx - k * 0.75, cx + k * 0.75);
      ctx.stroke();
      break;
    case 'opening':
      disc('#7b2cbf');
      ctx.lineWidth = px * 0.06;
      ctx.beginPath();
      ctx.arc(cx, cx, k * 1.15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = px * 0.07;
      ctx.beginPath();
      ctx.moveTo(cx, cx - k * 0.8);
      ctx.lineTo(cx, cx);
      ctx.lineTo(cx + k * 0.6, cx + k * 0.3);
      ctx.stroke();
      break;
    case 'partial':
      // Moitié gauche verte, moitié droite rouge, séparées par un trait blanc.
      disc('#2e9e44', Math.PI / 2, (Math.PI * 3) / 2);
      disc('#d62828', -Math.PI / 2, Math.PI / 2);
      ctx.lineWidth = px * 0.05;
      ctx.beginPath();
      ctx.moveTo(cx, cx - inner);
      ctx.lineTo(cx, cx + inner);
      ctx.stroke();
      break;
  }
  return c;
}

const iconUrls = new Map<string, string>();
/** L'icône d'un statut en image (pour la liste à côté de la carte). */
export function statusIconUrl(status: OpsStatus, shape: BubbleShape = 'round'): string {
  let url = iconUrls.get(`${shape}-${status}`);
  if (!url) {
    url = drawStatusIcon(status, 48, shape).toDataURL();
    iconUrls.set(`${shape}-${status}`, url);
  }
  return url;
}

/** Forme de la bulle d'une piste ou d'une remontée. */
export const shapeOf = (t: Pick<OpsTarget, 'family'> | undefined): BubbleShape => (t?.family === 'remontee' ? 'square' : 'round');

export function statusImg(status: OpsStatus, size = 22, shape: BubbleShape = 'round'): HTMLImageElement {
  const img = document.createElement('img');
  img.src = statusIconUrl(status, shape);
  img.width = img.height = size;
  img.alt = '';
  img.className = 'ops-icon';
  return img;
}

export interface BubbleOptions {
  /** Les bulles peuvent être déplacées (onglet « Ouverture des pistes »). */
  editable: boolean;
  onTap(key: string, point: { x: number; y: number }): void;
  /** Bulle déplacée : `idx` 0 = la bulle principale, 1, 2… = les pastilles supplémentaires. */
  onMove?(key: string, at: [number, number], idx: number): void;
  /** Ramène la position pendant le glissement (par exemple sur le tracé de la piste). */
  snap?(key: string, at: [number, number]): [number, number];
  /** Impose l'affichage (ou non) des noms, quel que soit le réglage enregistré (écrans). */
  labels?: boolean;
}

export class BubbleLayer {
  private visible = false;
  /** Piste sélectionnée dans l'éditeur : sa bulle seule est montrée (et déplaçable). */
  private focusKey: string | undefined;
  private targets: OpsTarget[] = [];
  private state: OpsState | undefined;
  private drag: { key: string; idx: number; x: number; y: number; moved: boolean; at?: [number, number] } | undefined;
  private ready = false;

  constructor(
    private planMap: PlanMap,
    private opts: BubbleOptions,
  ) {
    void planMap.whenReady().then(() => this.install());
  }

  private install(): void {
    const map = this.planMap.map;
    for (const s of STATUS_ORDER) {
      if (!map.hasImage(`ops-${s}`)) map.addImage(`ops-${s}`, drawStatusIcon(s).getContext('2d')!.getImageData(0, 0, ICON_PX, ICON_PX), { pixelRatio: 2 });
      if (!map.hasImage(`ops-sq-${s}`))
        map.addImage(`ops-sq-${s}`, drawStatusIcon(s, ICON_PX, 'square').getContext('2d')!.getImageData(0, 0, ICON_PX, ICON_PX), { pixelRatio: 2 });
    }
    map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: BUBBLE_LAYER,
      type: 'symbol',
      source: SOURCE,
      layout: {
        'icon-image': ['concat', ['case', ['get', 'lift'], 'ops-sq-', 'ops-'], ['get', 'status']] as ExpressionSpecification,
        'icon-size': 1,
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'text-field': '',
        'text-font': FONT_BOLD,
        'text-size': 12,
        'text-anchor': 'top',
        'text-optional': true,
        'text-max-width': 9,
        visibility: 'none',
      },
      paint: { 'text-color': '#1d2733', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
    });
    this.ready = true;
    this.apply();

    map.on('mousedown', BUBBLE_LAYER, (e) => this.start(e));
    map.on('touchstart', BUBBLE_LAYER, (e) => {
      if (e.points.length === 1) this.start(e);
    });
    map.on('mousemove', (e) => this.move(e));
    map.on('touchmove', (e) => this.move(e));
    map.on('mouseup', () => this.end());
    map.on('touchend', () => this.end());
    map.on('mouseenter', BUBBLE_LAYER, () => {
      if (!this.shown) return;
      map.getCanvas().style.cursor = this.opts.editable ? 'grab' : 'pointer';
    });
    map.on('mouseleave', BUBBLE_LAYER, () => {
      if (!this.drag) map.getCanvas().style.cursor = '';
    });
  }

  setVisible(on: boolean): void {
    this.visible = on;
    this.apply();
  }

  /** Montre seulement la bulle de cette piste quand les autres sont cachées. */
  setFocus(key: string | undefined): void {
    if (key === this.focusKey) return;
    this.focusKey = key;
    this.apply();
  }

  /** Les bulles sont-elles à l'écran (toutes, ou celle de la piste sélectionnée) ? */
  private get shown(): boolean {
    if (!this.state) return false;
    if (this.visible) return this.state.show;
    return !!this.focusKey;
  }

  /** Bulles déplaçables (rubrique « Bulles » de l'éditeur) ou non (onglet Ouverture, écrans). */
  setEditable(on: boolean): void {
    this.opts.editable = on;
  }

  /** Vrai si une bulle visible est sous ce point de l'écran. */
  hit(point: { x: number; y: number }): boolean {
    if (!this.ready || !this.shown) return false;
    const box: [[number, number], [number, number]] = [
      [point.x - 4, point.y - 4],
      [point.x + 4, point.y + 4],
    ];
    return this.planMap.map.queryRenderedFeatures(box, { layers: [BUBBLE_LAYER] }).length > 0;
  }

  update(targets: OpsTarget[], state: OpsState): void {
    this.targets = targets;
    this.state = state;
    this.apply();
  }

  /** Position actuelle de la bulle d'une piste. */
  positionOf(key: string): [number, number] | undefined {
    const t = this.targets.find((x) => x.key === key);
    return t ? (this.state?.targets[key]?.at ?? t.anchor) : undefined;
  }

  private apply(): void {
    if (!this.ready) return;
    const map = this.planMap.map;
    const s = this.state;
    const show = this.shown;
    map.setLayoutProperty(BUBBLE_LAYER, 'visibility', show ? 'visible' : 'none');
    if (!s) return;
    // Taille des ronds (pistes) et des carrés (remontées), réglées séparément.
    const size = (k: number): ExpressionSpecification => ['*', k, ['case', ['get', 'lift'], s.liftSize, s.size]];
    map.setLayoutProperty(BUBBLE_LAYER, 'icon-size', [
      'interpolate',
      ['linear'],
      ['zoom'],
      11,
      size(0.55),
      14,
      size(0.8),
      17,
      size(1.1),
    ] as ExpressionSpecification);
    map.setLayoutProperty(BUBBLE_LAYER, 'text-field', (this.opts.labels ?? s.labels) ? ['get', 'name'] : '');
    map.setLayoutProperty(BUBBLE_LAYER, 'text-offset', [
      'case',
      ['get', 'lift'],
      ['literal', [0, 1.1 * s.liftSize]],
      ['literal', [0, 1.1 * s.size]],
    ] as ExpressionSpecification);
    this.setFeatures();
  }

  private setFeatures(override?: { key: string; idx: number; at: [number, number] }): void {
    const s = this.state;
    if (!s || !this.ready) return;
    const features = this.targets
      .filter((t) => (this.visible ? bubbleVisible(s, t) : t.key === this.focusKey && isTracked(s, t)))
      .flatMap((t) => {
        const st = s.targets[t.key];
        const spots = [st?.at ?? t.anchor, ...(st?.extra ?? [])];
        return spots.map((p, idx) => ({
          type: 'Feature' as const,
          properties: { key: t.key, idx, name: t.name, status: statusOf(s, t.key), lift: t.family === 'remontee' },
          geometry: {
            type: 'Point' as const,
            coordinates: override?.key === t.key && override.idx === idx ? override.at : p,
          },
        }));
      });
    (this.planMap.map.getSource(SOURCE) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
  }

  private start(e: MapMouseEvent | MapTouchEvent): void {
    const f = (e as { features?: { properties: { key?: string; idx?: number } }[] }).features?.[0];
    const key = f?.properties.key;
    if (!key || !this.shown) return;
    // Sans cela, la carte bougerait en même temps que la bulle.
    e.preventDefault();
    this.drag = { key, idx: Number(f.properties.idx ?? 0), x: e.point.x, y: e.point.y, moved: false };
  }

  private move(e: MapMouseEvent | MapTouchEvent): void {
    const d = this.drag;
    if (!d || !this.opts.editable) return;
    if (!d.moved && Math.hypot(e.point.x - d.x, e.point.y - d.y) < 5) return;
    d.moved = true;
    const at: [number, number] = [e.lngLat.lng, e.lngLat.lat];
    d.at = this.opts.snap ? this.opts.snap(d.key, at) : at;
    this.planMap.map.getCanvas().style.cursor = 'grabbing';
    this.setFeatures({ key: d.key, idx: d.idx, at: d.at });
  }

  private end(): void {
    const d = this.drag;
    if (!d) return;
    this.drag = undefined;
    this.planMap.map.getCanvas().style.cursor = '';
    if (d.moved && d.at) this.opts.onMove?.(d.key, d.at, d.idx);
    else this.opts.onTap(d.key, { x: d.x, y: d.y });
  }
}
