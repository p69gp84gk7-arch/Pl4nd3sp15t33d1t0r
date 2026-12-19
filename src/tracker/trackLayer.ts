/**
 * La trace sur la carte : orange quand on skie, violet (plus fin) sur les remontées,
 * et un point bleu à la position actuelle.
 */
import type { GeoJSONSource } from 'maplibre-gl';
import type { PlanMap } from '../map/planMap';
import { type TrackStats, traceParts } from './track';

const TRACE = 'tracker-trace';
const ME = 'tracker-me';
const CURSOR = 'tracker-cursor';
const SEL = 'tracker-sel';
const LAYERS = [`${SEL}`, `${TRACE}-halo`, TRACE, `${TRACE}-lift`, ME, CURSOR];
export const SKI_COLOR = '#ff5722';
export const LIFT_COLOR = '#7b1fa2';

export class TrackLayer {
  private ready = false;
  private visible = false;
  private pending: { st?: TrackStats; me?: [number, number] } = {};
  /** Appelé quand on touche la trace (position touchée). */
  onTraceClick?: (at: [number, number]) => void;

  constructor(private planMap: PlanMap) {
    void planMap.whenReady().then(() => this.install());
  }

  private install(): void {
    const map = this.planMap.map;
    const empty = { type: 'FeatureCollection' as const, features: [] };
    map.addSource(TRACE, { type: 'geojson', data: empty });
    map.addSource(ME, { type: 'geojson', data: empty });
    map.addSource(CURSOR, { type: 'geojson', data: empty });
    map.addSource(SEL, { type: 'geojson', data: empty });
    // Passage choisi (descente ou remontée) : surligné en jaune sous la trace.
    map.addLayer({
      id: SEL,
      type: 'line',
      source: SEL,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': '#ffd600', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 9, 17, 18], 'line-opacity': 0.75 },
    });
    map.addLayer({
      id: `${TRACE}-halo`,
      type: 'line',
      source: TRACE,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 17, 9], 'line-opacity': 0.85 },
    });
    map.addLayer({
      id: TRACE,
      type: 'line',
      source: TRACE,
      filter: ['==', ['get', 'mode'], 'ski'],
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': SKI_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 17, 6] },
    });
    map.addLayer({
      id: `${TRACE}-lift`,
      type: 'line',
      source: TRACE,
      filter: ['==', ['get', 'mode'], 'lift'],
      layout: { 'line-join': 'round', visibility: 'none' },
      paint: { 'line-color': LIFT_COLOR, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2, 17, 4.5], 'line-opacity': 0.85 },
    });
    map.addLayer({
      id: ME,
      type: 'circle',
      source: ME,
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 8, 'circle-color': '#1e88e5', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
    });
    // Curseur de la relecture : où l'on était à l'heure choisie.
    map.addLayer({
      id: CURSOR,
      type: 'circle',
      source: CURSOR,
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 9, 'circle-color': '#1d2733', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 3 },
    });
    const click = (e: { lngLat: { lng: number; lat: number } }) => this.onTraceClick?.([e.lngLat.lng, e.lngLat.lat]);
    map.on('click', TRACE, click);
    map.on('click', `${TRACE}-lift`, click);
    for (const id of [TRACE, `${TRACE}-lift`]) {
      map.on('mouseenter', id, () => {
        if (this.onTraceClick) map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
    }
    this.ready = true;
    this.setVisible(this.visible);
    this.show(this.pending.st, this.pending.me);
  }

  setVisible(on: boolean): void {
    this.visible = on;
    if (!this.ready) return;
    for (const id of LAYERS) this.planMap.map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }

  /** Dessine une trace (et la position actuelle, en direct). */
  show(st: TrackStats | undefined, me?: [number, number]): void {
    this.pending = { st, me };
    if (!this.ready) return;
    const map = this.planMap.map;
    (map.getSource(TRACE) as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: st
        ? traceParts(st).map((p) => ({ type: 'Feature', properties: { mode: p.mode }, geometry: { type: 'LineString', coordinates: p.coords } }))
        : [],
    });
    (map.getSource(ME) as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: me ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: me } }] : [],
    });
  }

  /** Place le curseur de la relecture (ou l'enlève). Avec `keepInView`, la carte suit s'il sort de l'écran. */
  setCursor(at: [number, number] | undefined, keepInView = false): void {
    if (!this.ready) return;
    const map = this.planMap.map;
    (map.getSource(CURSOR) as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: at ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: at } }] : [],
    });
    if (at && keepInView) {
      const c = map.project(at);
      const { width, height } = map.getCanvas().getBoundingClientRect();
      const m = 40;
      if (c.x < m || c.y < m || c.x > width - m || c.y > height - m) map.easeTo({ center: at, duration: 300 });
    }
  }

  /** Surligne un passage (ou rien). */
  select(coords: [number, number][] | undefined): void {
    if (!this.ready) return;
    (this.planMap.map.getSource(SEL) as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: coords && coords.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] : [],
    });
  }

  /** Cadre la carte sur une liste de points. */
  fitPoints(pts: { lng: number; lat: number }[]): void {
    if (!pts.length) return;
    const xs = pts.map((p) => p.lng);
    const ys = pts.map((p) => p.lat);
    this.planMap.map.fitBounds(
      [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ],
      { padding: 60, maxZoom: 16.5, duration: 600 },
    );
  }

  /** Cadre la carte sur une trace. */
  fit(st: TrackStats): void {
    const pts = st.points;
    if (!pts.length) return;
    const xs = pts.map((p) => p.lng);
    const ys = pts.map((p) => p.lat);
    this.planMap.map.fitBounds(
      [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ],
      { padding: 50, maxZoom: 16, duration: 600 },
    );
  }

  follow(at: [number, number]): void {
    const map = this.planMap.map;
    map.easeTo({ center: at, zoom: Math.max(map.getZoom(), 14.5), duration: 500 });
  }
}
