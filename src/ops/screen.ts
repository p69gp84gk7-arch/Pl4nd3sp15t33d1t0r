/**
 * Écran de diffusion : une vue de la carte en plein écran, avec les bulles de statut
 * à jour, pour une télévision, un panneau, un second écran…
 *
 * - Interactif : on peut déplacer la carte et toucher une bulle ; la vue revient
 *   toute seule à son cadrage après un moment.
 * - Mis à jour tout seul : instantanément sur le même appareil, toutes les
 *   30 secondes depuis le tableur Google Sheet sur un autre appareil.
 */
import { dbGet } from '../db';
import { PlanMap } from '../map/planMap';
import { ACTIVE_STATIONS, findStation } from '../stations';
import { loadSavedProject, parseProject, type Project } from '../editor/project';
import { type EditableFeature, withOsmIds } from '../editor/store';
import { loadArea } from '../osm/fetch';
import { ViewSection } from '../ui/viewSection';
import { StyleSection } from '../ui/styleSection';
import type { Geometry, Position } from 'geojson';
import { askText } from '../ui/ask';
import { button, el } from '../ui/dom';
import { glyphNode, icon } from '../ui/glyphs';
import { LIFT_GROUPS, PISTE_DIFFICULTIES } from '../osm/categories';
import { BubbleLayer, shapeOf, statusImg } from './bubbles';
import { OpsModel } from './opsModel';
import { isSheetUrl, sheetGet, unpackPlan } from './sheet';
import type { ScreenOptions } from './screenUrl';
import {
  bySector,
  countStatuses,
  type ListOrder,
  listSections,
  NO_SECTOR,
  openPercent,
  type OpsTarget,
  STATUS_ORDER,
  STATUSES,
  statusOf,
} from './status';
import {
  BLOCK_LABELS,
  BLOCK_ORDER,
  type BlockId,
  decodeLayout,
  defaultLayout,
  encodeLayout,
  loadLayout,
  SCALE_MAX,
  SCALE_MIN,
  COLUMNS_MAX,
  saveLayout,
} from './screenLayout';
import { sectionTitle, targetMark } from './targetUi';
import { StatusCard } from './statusCard';

const POLL_MS = 30_000;
const PLAN_POLL_MS = 15 * 60_000;

export async function startScreen(o: ScreenOptions): Promise<void> {
  document.body.classList.add('screen');
  document.getElementById('side')?.remove();
  document.getElementById('topbar')?.remove();
  const station = findStation(o.station) ?? ACTIVE_STATIONS[0];
  document.title = `${o.name} — ${station.name}`;
  const mapEl = document.getElementById('map')!;
  const planMap = new PlanMap(mapEl, station);
  const model = new OpsModel(true);
  const card = new StatusCard(mapEl, model, { readOnly: true });
  const bubbles = new BubbleLayer(planMap, {
    editable: false,
    labels: o.labels,
    onTap: (key, point) => card.open(key, point),
  });
  bubbles.setVisible(o.bubbles);
  // Réglages du projet (style, ambiance, 3D) appliqués sans afficher le panneau.
  const view = new ViewSection(planMap, () => undefined);
  const style = new StyleSection(planMap, () => undefined);

  // --- Les éléments de l'écran (titre, heure, compteurs, liste…), placés selon la mise en page ---
  let layout = (o.layout ? decodeLayout(o.layout, o.list) : undefined) ?? loadLayout(station.id, o.name) ?? defaultLayout(o.list);
  const stage = el('div', { class: 'screen-stage' });
  mapEl.append(stage);
  const blocks = {} as Record<BlockId, HTMLElement>;
  const bodies = {} as Record<BlockId, HTMLElement>;
  for (const id of BLOCK_ORDER) {
    bodies[id] = el('div', { class: 'screen-block-body' });
    blocks[id] = el('div', { class: `screen-block screen-${id}`, 'data-block': id }, bodies[id]);
    stage.append(blocks[id]);
  }
  const clock = el('div', { class: 'screen-time' });
  const updated = el('div', { class: 'screen-updated' });
  bodies.title.append(el('strong', {}, o.name), o.name === station.name ? '' : el('span', {}, station.name));
  bodies.clock.append(clock, updated);
  const tick = () => {
    clock.textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  };
  tick();
  window.setInterval(tick, 10_000);

  const placeBlocks = () => {
    for (const id of BLOCK_ORDER) {
      const b = layout.blocks[id];
      const e = blocks[id];
      e.hidden = !b.show;
      e.style.left = `${b.x}%`;
      e.style.top = `${b.y}%`;
      e.style.width = `${b.w}%`;
      e.style.height = `${b.h}%`;
      e.style.setProperty('--s', String(b.scale));
    }
    fitList();
  };

  /**
   * Colonnes automatiques : on cherche le nombre de colonnes qui permet le plus grand
   * texte, toute la liste tenant dans le cadre (sans défilement).
   */
  const fitList = () => {
    const body = bodies.list;
    const cols = layout.list.columns;
    body.style.fontSize = '';
    if (cols > 0) {
      body.classList.remove('fit');
      body.style.columnCount = String(cols);
      return;
    }
    body.classList.add('fit');
    if (!body.children.length || !body.clientHeight || !body.clientWidth) return;
    const em = Number.parseFloat(getComputedStyle(body).fontSize) || 16;
    const fits = (k: number) => {
      body.style.fontSize = `${k}em`;
      return body.scrollWidth <= body.clientWidth + 1 && body.scrollHeight <= body.clientHeight + 1;
    };
    let best = { cols: 1, k: 0.4 };
    for (let c = 1; c <= COLUMNS_MAX; c++) {
      body.style.columnCount = String(c);
      let lo = 0.4;
      let hi = 2.5;
      if (!fits(lo)) continue;
      for (let i = 0; i < 8; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
      // Une colonne doit garder la place d'un nom de piste (environ 9 lettres larges).
      if (c > 1 && body.clientWidth / c < 9 * em * lo) break;
      if (lo > best.k * 1.03) best = { cols: c, k: lo };
    }
    body.style.columnCount = String(best.cols);
    body.style.fontSize = `${best.k}em`;
  };
  window.addEventListener('resize', () => fitList());

  // --- Pistes visibles dans la vue (liste « seulement ce qu'on voit », bouton « Mettre à jour ») ---
  const geoms = new Map<string, Geometry>();
  let inView: Set<string> | undefined;
  const refreshInView = () => {
    const b = planMap.map.getBounds();
    const inside = (p: Position) => b.contains([p[0], p[1]]);
    const any = (g: Geometry): boolean => {
      switch (g.type) {
        case 'Point':
          return inside(g.coordinates);
        case 'LineString':
        case 'MultiPoint':
          return g.coordinates.some(inside);
        case 'MultiLineString':
        case 'Polygon':
          return g.coordinates.some((l) => l.some(inside));
        case 'MultiPolygon':
          return g.coordinates.some((p) => p.some((l) => l.some(inside)));
        default:
          return false;
      }
    };
    inView = new Set(
      model.tracked
        .filter((t) => {
          const at = bubbles.positionOf(t.key);
          return (at && inside(at)) || t.featureIds.some((id) => {
            const g = geoms.get(id);
            return !!g && any(g);
          });
        })
        .map((t) => t.key),
    );
    render();
  };

  const render = () => {
    bubbles.update(model.targets, model.state);
    const tracked = model.tracked;
    const c = countStatuses(model.state, tracked);
    bodies.counts.replaceChildren(
      ...STATUS_ORDER.map((st) => el('span', { title: STATUSES[st].label }, statusImg(st, 26), ` ${c[st]}`)),
    );
    updated.textContent = model.state.updated
      ? `Mis à jour à ${new Date(model.state.updated).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
      : '';
    renderPercent(tracked);
    renderList(tracked);
    renderLegend(tracked);
  };

  const renderPercent = (tracked: OpsTarget[]) => {
    const p = layout.percent;
    const out: HTMLElement[] = [];
    const line = (label: string, list: OpsTarget[], big = false) =>
      el(
        'div',
        { class: big ? 'screen-pct big' : 'screen-pct' },
        el('span', {}, label),
        el('strong', {}, `${openPercent(model.state, list)} %`),
      );
    const pistes = tracked.filter((t) => t.family !== 'remontee');
    const lifts = tracked.filter((t) => t.family === 'remontee');
    if (p.pistes && pistes.length) out.push(line('Pistes ouvertes', pistes, true));
    if (p.remontees && lifts.length) out.push(line('Remontées ouvertes', lifts, true));
    if (p.sectors) for (const g of bySector(tracked)) if (g.sector !== NO_SECTOR) out.push(line(g.sector, g.targets));
    bodies.percent.replaceChildren(...out);
  };

  const listHead = el('div', { class: 'screen-list-head' });
  const renderList = (tracked: OpsTarget[]) => {
    const l = layout.list;
    let items = tracked.filter(
      (t) => (t.family === 'piste' && l.pistes) || (t.family === 'remontee' && l.remontees) || (t.family === 'loisir' && l.loisirs),
    );
    if (l.hidden.length) items = items.filter((t) => !l.hidden.includes(t.key));
    if (l.onlyVisible && inView) items = items.filter((t) => inView!.has(t.key));
    const update = button('', 'Mettre à jour : lister les pistes visibles dans la vue actuelle', () => refreshInView(), 'mini screen-refresh', 'refresh');
    listHead.replaceChildren(
      el('span', {}, l.onlyVisible ? `${items.length} dans la vue` : `${items.length}`),
      l.onlyVisible ? update : '',
    );
    const rows: HTMLElement[] = [];
    for (const sec of listSections(items, l.order)) {
      rows.push(sectionTitle(sec, model.state));
      for (const t of sec.targets) {
        const status = statusOf(model.state, t.key);
        const note = l.notes ? model.state.targets[t.key]?.note : undefined;
        rows.push(
          el(
            'div',
            { class: `screen-row ${status}` },
            statusImg(status, 22, shapeOf(t)),
            targetMark(t, 18),
            el('span', {}, t.name, note ? el('small', {}, note) : ''),
          ),
        );
      }
    }
    bodies.list.replaceChildren(...rows);
    fitList();
  };
  blocks.list.prepend(listHead);

  const renderLegend = (tracked: OpsTarget[]) => {
    const g = layout.legend;
    const out: HTMLElement[] = [];
    if (g.statuses)
      out.push(
        el('div', { class: 'screen-legend-group' }, ...STATUS_ORDER.map((st) => el('span', {}, statusImg(st, 20), ` ${STATUSES[st].label}`))),
      );
    if (g.difficulties) {
      const kinds = new Set(tracked.filter((t) => t.layer === 'pistes').map((t) => t.kind));
      const items = Object.entries(PISTE_DIFFICULTIES)
        .filter(([k]) => kinds.has(k))
        .map(([, d]) => {
          const sw = el('span', { class: 'screen-swatch' });
          sw.style.background = d.color;
          return el('span', {}, sw, ` ${d.label}`);
        });
      if (items.length) out.push(el('div', { class: 'screen-legend-group' }, ...items));
    }
    if (g.lifts) {
      const groups = new Set(tracked.flatMap((t) => (t.liftGroup ? [t.liftGroup] : [])));
      const items = (Object.keys(LIFT_GROUPS) as (keyof typeof LIFT_GROUPS)[])
        .filter((k) => groups.has(k))
        .map((k) => el('span', {}, glyphNode(LIFT_GROUPS[k].icon, 18), ` ${LIFT_GROUPS[k].short}`));
      if (items.length) out.push(el('div', { class: 'screen-legend-group' }, ...items));
    }
    bodies.legend.replaceChildren(...out);
  };
  model.onChange(render);
  placeBlocks();

  // --- Le plan : publié dans le tableur, sinon celui de ce navigateur, sinon OpenStreetMap ---
  const sheet = o.sheet && isSheetUrl(o.sheet) ? o.sheet : undefined;
  let planSavedAt = 0;
  const loadPlan = async (): Promise<void> => {
    let project: Project | undefined;
    if (sheet) {
      try {
        const r = await sheetGet(sheet, { what: 'plan', station: station.id });
        if (typeof r.plan === 'string' && r.plan) project = parseProject(JSON.stringify(unpackPlan(r.plan)));
      } catch {
        // tableur injoignable : on garde ce qu'on a
      }
    }
    project ??= await loadSavedProject(station.id);
    if (project && project.savedAt === planSavedAt) return;
    let features: EditableFeature[];
    if (project) {
      planSavedAt = project.savedAt;
      view.apply(project.settings);
      style.apply(project.style);
      features = project.features;
    } else if (planSavedAt === 0) {
      features = withOsmIds((await loadArea(station.bbox, false)).data);
      planSavedAt = -1;
    } else return;
    planMap.setData({ type: 'FeatureCollection', features });
    geoms.clear();
    for (const f of features) geoms.set(f.properties.id, f.geometry);
    model.setFeatures(features);
  };

  const home = () => {
    if (o.camera.zoom < 0) return;
    if (o.camera.view3d !== planMap.is3D) planMap.setView3D(o.camera.view3d, false);
    planMap.map.flyTo({ ...o.camera, duration: 2000, freezeElevation: true });
  };

  await planMap.whenReady();
  model.station = station.id;
  await model.open(station.id);
  try {
    await loadPlan();
  } catch (err) {
    bodies.title.append(el('div', { class: 'screen-error' }, err instanceof Error ? err.message : String(err)));
  }
  if (o.camera.zoom >= 0) planMap.showCamera(o.camera);
  render();
  // Première liste des pistes visibles, une fois la carte posée sur son cadrage.
  planMap.map.once('idle', () => refreshInView());
  if (o.edit) startLayoutEditor();

  // --- Mises à jour ---
  const pollState = async () => {
    if (sheet) {
      try {
        const r = await sheetGet(sheet, { what: 'state', station: station.id });
        if (typeof r.state === 'string' && r.state) model.receive(JSON.parse(r.state));
      } catch {
        // nouvel essai au prochain tour
      }
    }
    model.receive(await dbGet('ops', station.id));
  };
  window.setInterval(() => void pollState(), POLL_MS);
  window.setInterval(() => void loadPlan().then(render), PLAN_POLL_MS);
  void pollState();

  // --- Aménager l'écran : déplacer, redimensionner, afficher ou cacher les éléments ---
  function save(): void {
    saveLayout(station.id, o.name, layout);
    const u = new URL(location.href);
    u.searchParams.set('m', encodeLayout(layout));
    history.replaceState(null, '', u.toString());
  }
  function startLayoutEditor(): void {
    document.body.classList.add('screen-editing');
    for (const id of BLOCK_ORDER) {
      const e = blocks[id];
      const grip = el('span', { class: 'screen-grip', title: 'Glisser pour déplacer' });
      grip.append(icon('move', 14), ` ${BLOCK_LABELS[id]}`);
      const corner = el('span', { class: 'screen-resize', title: 'Glisser pour agrandir ou réduire' });
      e.append(grip, corner);
      const drag = (mode: 'move' | 'size') => (ev: PointerEvent) => {
        ev.preventDefault();
        ev.stopPropagation();
        const box = stage.getBoundingClientRect();
        const b = layout.blocks[id];
        const start = { x: ev.clientX, y: ev.clientY, bx: b.x, by: b.y, bw: b.w, bh: b.h };
        const move = (m: PointerEvent) => {
          const dx = ((m.clientX - start.x) / box.width) * 100;
          const dy = ((m.clientY - start.y) / box.height) * 100;
          if (mode === 'move') {
            b.x = Math.min(100 - b.w, Math.max(0, start.bx + dx));
            b.y = Math.min(100 - b.h, Math.max(0, start.by + dy));
          } else {
            b.w = Math.min(100 - b.x, Math.max(5, start.bw + dx));
            b.h = Math.min(100 - b.y, Math.max(4, start.bh + dy));
          }
          placeBlocks();
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          save();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
      };
      grip.addEventListener('pointerdown', drag('move'));
      corner.addEventListener('pointerdown', drag('size'));
    }

    const panel = el('details', { class: 'screen-editor', open: '' }, el('summary', {}, 'Aménager l’écran'));
    const check = (label: string, get: () => boolean, set: (v: boolean) => void) => {
      const i = el('input', { type: 'checkbox' });
      i.checked = get();
      i.addEventListener('change', () => {
        set(i.checked);
        placeBlocks();
        render();
        save();
      });
      return el('label', { class: 'ops-check' }, i, ` ${label}`);
    };
    const rows = BLOCK_ORDER.map((id) => {
      const b = layout.blocks[id];
      const size = el('input', { type: 'range', min: String(SCALE_MIN), max: String(SCALE_MAX), step: '0.1', title: 'Taille du texte' });
      size.value = String(b.scale);
      size.addEventListener('input', () => {
        b.scale = Number(size.value);
        placeBlocks();
      });
      size.addEventListener('change', save);
      return el(
        'div',
        { class: 'screen-editor-row' },
        check(BLOCK_LABELS[id], () => b.show, (v) => (b.show = v)),
        size,
      );
    });
    const order = el('select', {});
    order.append(el('option', { value: 'type' }, 'par type'), el('option', { value: 'secteur' }, 'par secteur'));
    order.value = layout.list.order;
    order.addEventListener('change', () => {
      layout.list.order = order.value as ListOrder;
      render();
      save();
    });
    const cols = el('select', { title: 'Automatique : colonnes et taille du texte ajustées pour que toute la liste tienne dans le cadre' });
    cols.append(el('option', { value: '0' }, 'colonnes automatiques'));
    for (let n = 1; n <= COLUMNS_MAX; n++) cols.append(el('option', { value: String(n) }, `${n} colonne${n > 1 ? 's' : ''}`));
    cols.value = String(layout.list.columns);
    cols.addEventListener('change', () => {
      layout.list.columns = Number(cols.value);
      placeBlocks();
      save();
    });
    const L = layout.list;
    const P = layout.percent;
    const G = layout.legend;
    const copy = button('Copier l’adresse', 'Copier l’adresse de cet écran (avec sa mise en page)', async () => {
      const u = new URL(location.href);
      u.searchParams.delete('amenager');
      try {
        await navigator.clipboard.writeText(u.toString());
        copy.replaceChildren(icon('check'), ' Copiée');
      } catch {
        void askText('Adresse de l’écran', u.toString(), { ok: 'Fermer' });
      }
    }, 'primary', 'link');
    const frame = button('Garder cette vue', 'Utiliser la vue actuelle de la carte comme cadrage de l’écran', () => {
      const c = planMap.map.getCenter();
      o.camera = { center: [c.lng, c.lat], zoom: planMap.map.getZoom(), bearing: planMap.map.getBearing(), pitch: planMap.map.getPitch(), view3d: planMap.is3D };
      const u = new URL(location.href);
      const r = (n: number, d: number) => String(Number(n.toFixed(d)));
      u.searchParams.set('c', [r(c.lng, 5), r(c.lat, 5), r(o.camera.zoom, 2), r(o.camera.bearing, 1), r(o.camera.pitch, 1), o.camera.view3d ? '1' : '0'].join(','));
      history.replaceState(null, '', u.toString());
      refreshInView();
    }, '', 'frame');
    const reset = button('Par défaut', 'Remettre la mise en page par défaut', () => {
      if (!confirm('Remettre la mise en page par défaut ?')) return;
      layout = defaultLayout(true);
      save();
      location.reload();
    }, '', 'rotate-ccw');
    const done = button('Terminer', 'Quitter l’aménagement (la mise en page est gardée)', () => {
      const u = new URL(location.href);
      u.searchParams.delete('amenager');
      location.href = u.toString();
    }, '', 'check');
    panel.append(
      el('p', { class: 'hint' }, 'Glissez un élément par son titre pour le déplacer, par son coin pour le redimensionner. Tout est gardé dans l’adresse de l’écran et sur cet appareil.'),
      ...rows,
      el('h4', {}, 'Liste des pistes'),
      el('label', { class: 'ops-who' }, 'Ranger ', order, ' ', cols),
      check('Seulement les pistes visibles dans la vue', () => L.onlyVisible, (v) => (L.onlyVisible = v)),
      check('Pistes', () => L.pistes, (v) => (L.pistes = v)),
      check('Remontées', () => L.remontees, (v) => (L.remontees = v)),
      check('Luge, snowpark, espaces ludiques', () => L.loisirs, (v) => (L.loisirs = v)),
      check('Remarques', () => L.notes, (v) => (L.notes = v)),
      pickList(),
      el('h4', {}, 'Pourcentage d’ouverture'),
      check('Pistes', () => P.pistes, (v) => (P.pistes = v)),
      check('Remontées', () => P.remontees, (v) => (P.remontees = v)),
      check('Par secteur (nom du secteur)', () => P.sectors, (v) => (P.sectors = v)),
      el('h4', {}, 'Légende'),
      check('Statuts', () => G.statuses, (v) => (G.statuses = v)),
      check('Couleurs des pistes', () => G.difficulties, (v) => (G.difficulties = v)),
      check('Types de remontées', () => G.lifts, (v) => (G.lifts = v)),
      el('div', { class: 'buttons' }, copy, frame, reset, done),
    );
    document.body.append(panel);
    save();
  }

  /** Choix, piste par piste, de ce que montre la liste de l'écran. */
  function pickList(): HTMLElement {
    const L = layout.list;
    const box = el('div', { class: 'screen-pick' });
    const fill = () => {
      box.replaceChildren();
      for (const sec of listSections(model.tracked, L.order)) {
        box.append(el('h5', {}, sec.title));
        for (const t of sec.targets) {
          const i = el('input', { type: 'checkbox' });
          i.checked = !L.hidden.includes(t.key);
          i.addEventListener('change', () => {
            L.hidden = i.checked ? L.hidden.filter((k) => k !== t.key) : [...L.hidden, t.key];
            render();
            save();
          });
          box.append(el('label', { class: 'ops-check' }, i, ' ', targetMark(t, 14), ` ${t.name}`));
        }
      }
    };
    const setAll = (show: boolean) => {
      L.hidden = show ? [] : model.tracked.map((t) => t.key);
      fill();
      render();
      save();
    };
    const d = el(
      'details',
      { class: 'screen-pick-wrap' },
      el('summary', {}, 'Pistes affichées dans la liste…'),
      el(
        'div',
        { class: 'buttons' },
        button('Toutes', 'Lister toutes les pistes et remontées', () => setAll(true), 'mini'),
        button('Aucune', 'Ne rien lister (puis cochez celles à montrer)', () => setAll(false), 'mini'),
      ),
      box,
    );
    d.addEventListener('toggle', () => {
      if (d.open) fill();
    });
    return d;
  }

  // --- Retour au cadrage après un moment sans toucher l'écran ---
  let backTimer: number | undefined;
  const touched = () => {
    window.clearTimeout(backTimer);
    if (o.back > 0)
      backTimer = window.setTimeout(() => {
        card.close();
        home();
        planMap.map.once('moveend', () => refreshInView());
      }, o.back * 1000);
  };
  planMap.map.on('movestart', (e) => {
    if ((e as { originalEvent?: Event }).originalEvent) touched();
  });
  mapEl.addEventListener('pointerdown', touched);

  // L'écran ne doit pas se mettre en veille.
  const wake = async () => {
    try {
      await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<unknown> } }).wakeLock?.request('screen');
    } catch {
      // pas grave
    }
  };
  void wake();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void wake();
  });
}
