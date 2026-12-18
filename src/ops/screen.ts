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
import { el } from '../ui/dom';
import { BubbleLayer, statusImg } from './bubbles';
import { OpsModel } from './opsModel';
import { isSheetUrl, sheetGet, unpackPlan } from './sheet';
import type { ScreenOptions } from './screenUrl';
import { countStatuses, STATUS_ORDER, STATUSES, statusOf } from './status';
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

  // --- Bandeau du haut : nom, heure, nombre de pistes ouvertes ---
  const counts = el('div', { class: 'screen-counts' });
  const clock = el('div', { class: 'screen-clock' });
  const updated = el('div', { class: 'screen-updated' });
  const head = el(
    'div',
    { class: 'screen-head' },
    el('div', { class: 'screen-title' }, el('strong', {}, o.name), o.name === station.name ? '' : el('span', {}, station.name)),
    counts,
    el('div', {}, clock, updated),
  );
  mapEl.append(head);
  const list = el('aside', { class: 'screen-list' });
  if (o.list) (document.getElementById('workspace') ?? document.body).append(list);
  const tick = () => {
    clock.textContent = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  };
  tick();
  window.setInterval(tick, 10_000);

  const render = () => {
    bubbles.update(model.targets, model.state);
    const named = model.tracked;
    const c = countStatuses(model.state, named);
    counts.replaceChildren(...STATUS_ORDER.map((s) => el('span', { title: STATUSES[s].label }, statusImg(s, 26), ` ${c[s]}`)));
    updated.textContent = model.state.updated
      ? `Mis à jour à ${new Date(model.state.updated).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
      : '';
    if (!o.list) return;
    list.replaceChildren();
    for (const fam of ['piste', 'loisir'] as const) {
      const items = named.filter((t) => t.family === fam);
      if (!items.length) continue;
      list.append(el('h3', {}, fam === 'piste' ? 'Pistes' : 'Luge, snowpark, espaces ludiques'));
      for (const t of items) {
        const dot = el('span', { class: 'ops-dot' });
        dot.style.background = t.color;
        const note = model.state.targets[t.key]?.note;
        list.append(
          el(
            'div',
            { class: `screen-row ${statusOf(model.state, t.key)}` },
            statusImg(statusOf(model.state, t.key), 22),
            dot,
            el('span', {}, t.name, note ? el('small', {}, note) : ''),
          ),
        );
      }
    }
    planMap.map.resize();
  };
  model.onChange(render);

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
    head.append(el('div', { class: 'screen-error' }, err instanceof Error ? err.message : String(err)));
  }
  if (o.camera.zoom >= 0) planMap.showCamera(o.camera);
  render();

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

  // --- Retour au cadrage après un moment sans toucher l'écran ---
  let backTimer: number | undefined;
  const touched = () => {
    window.clearTimeout(backTimer);
    if (o.back > 0)
      backTimer = window.setTimeout(() => {
        card.close();
        home();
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
