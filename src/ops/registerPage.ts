/**
 * Le registre d'ouverture des pistes, sur une page à part (« ?registre=<station> ») :
 * un grand tableau filtrable (dates, piste, type d'action, opérateur), à imprimer
 * ou à télécharger en CSV. Il se met à jour tout seul quand on change un statut.
 */
import { findStation } from '../stations';
import { button, el } from '../ui/dom';
import { statusImg } from './bubbles';
import { OpsModel } from './opsModel';
import { type LogAction, type LogEntry, logRow, logToCsv, type OpsStatus, STATUSES } from './status';

const dayOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Familles d'actions proposées dans le filtre. */
const ACTION_FILTERS: { id: string; label: string; actions: LogAction[] }[] = [
  { id: '', label: 'Tout', actions: [] },
  { id: 'status', label: 'Ouvertures et fermetures', actions: ['status'] },
  { id: 'note', label: 'Remarques', actions: ['note'] },
  { id: 'edit', label: 'Modifications du plan', actions: ['trace', 'rename', 'kind', 'create', 'delete', 'include', 'exclude'] },
];

export interface RegisterFilter {
  from: string;
  to: string;
  text: string;
  action: string;
  who: string;
}

/** Les lignes du registre qui passent le filtre, les plus récentes d'abord. */
export function filterEntries(entries: LogEntry[], f: RegisterFilter): LogEntry[] {
  const actions = ACTION_FILTERS.find((a) => a.id === f.action)?.actions ?? [];
  const q = plain(f.text.trim());
  return entries
    .filter((e) => {
      const d = dayOf(e.t);
      if (f.from && d < f.from) return false;
      if (f.to && d > f.to) return false;
      if (actions.length && !actions.includes(e.action)) return false;
      if (f.who && (e.who ?? '') !== f.who) return false;
      if (q && !plain(`${e.name} ${e.type} ${e.note ?? ''} ${e.to ?? ''}`).includes(q)) return false;
      return true;
    })
    .sort((a, b) => b.t - a.t);
}

function download(name: string, content: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function startRegister(stationId: string): Promise<void> {
  const station = findStation(stationId);
  document.body.className = 'register-page';
  document.getElementById('side')?.remove();
  document.getElementById('topbar')?.remove();
  document.getElementById('workspace')?.remove();
  const name = station?.name ?? stationId;
  document.title = `Registre des pistes — ${name}`;

  const model = new OpsModel(true);
  const today = dayOf(Date.now());
  const from = el('input', { type: 'date', value: today });
  const to = el('input', { type: 'date', value: today });
  const text = el('input', { type: 'search', placeholder: 'Piste, remarque…' });
  const action = el('select', {});
  for (const a of ACTION_FILTERS) action.append(el('option', { value: a.id }, a.label));
  const who = el('select', {});
  const summary = el('p', { class: 'register-summary' });
  const tbody = el('tbody');
  const head = el('tr');
  for (const c of ['Date', 'Heure', 'Piste', 'Type', 'Action', 'Avant', 'Après', 'Remarque', 'Opérateur', 'Tableur']) head.append(el('th', {}, c));
  const table = el('table', { class: 'register-table' }, el('thead', {}, head), tbody);

  let all: LogEntry[] = [];
  let shown: LogEntry[] = [];
  const filter = (): RegisterFilter => ({ from: from.value, to: to.value, text: text.value, action: action.value, who: who.value });

  const render = () => {
    shown = filterEntries(all, filter());
    const period = from.value === to.value ? `le ${new Date(`${from.value}T12:00`).toLocaleDateString('fr-FR', { dateStyle: 'full' })}` : 'sur la période choisie';
    summary.textContent = `${shown.length} événement${shown.length > 1 ? 's' : ''} ${period}${shown.length !== all.length ? ` (${all.length} au total dans le registre)` : ''}.`;
    tbody.replaceChildren();
    for (const e of shown) {
      // Les colonnes du fichier CSV, sans la station (déjà dans le titre) ni l'identifiant.
      const r = logRow(e);
      const cells = [r[0], r[1], r[3], r[4], r[5], r[6], r[7], r[8], r[9]];
      const tr = el('tr', { class: `register-${e.action}` });
      cells.forEach((v, i) => {
        const td = el('td', {}, v);
        // Colonnes « Avant » et « Après » d'un changement de statut : avec la bulle.
        const status = i === 5 ? e.from : i === 6 ? e.to : undefined;
        if (e.action === 'status' && status && status in STATUSES) td.prepend(statusImg(status as OpsStatus, 16), ' ');
        tr.append(td);
      });
      tr.append(el('td', { title: e.synced ? 'Envoyé au tableur Google Sheet' : 'Gardé dans ce navigateur' }, e.synced ? 'oui' : '—'));
      tbody.append(tr);
    }
    if (!shown.length) tbody.append(el('tr', {}, el('td', { colspan: '10', class: 'register-empty' }, 'Rien de noté pour ce choix.')));
  };

  const reload = async () => {
    all = await model.entries();
    const names = [...new Set(all.map((e) => e.who ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
    const current = who.value;
    who.replaceChildren(el('option', { value: '' }, 'Tous'), ...names.map((n) => el('option', { value: n }, n)));
    who.value = names.includes(current) ? current : '';
    render();
  };

  for (const i of [from, to, action, who]) i.addEventListener('change', render);
  text.addEventListener('input', render);

  const field = (label: string, control: HTMLElement) => el('label', {}, el('span', {}, label), control);
  document.body.append(
    el('header', { class: 'register-head' }, el('h1', {}, 'Registre des pistes ', el('span', {}, name))),
    el(
      'div',
      { class: 'register-tools' },
      field('Du', from),
      field('Au', to),
      field('Rechercher', text),
      field('Événements', action),
      field('Opérateur', who),
      el(
        'div',
        { class: 'register-buttons' },
        button('Aujourd’hui', 'Afficher la journée en cours', () => {
          from.value = to.value = dayOf(Date.now());
          render();
        }),
        button('Tout', 'Afficher tout le registre', () => {
          from.value = to.value = '';
          render();
        }),
        button(
          'CSV (ce qui est affiché)',
          'Télécharger les lignes affichées, lisibles par Excel',
          () => download(`registre-${stationId}-${from.value || 'debut'}-${to.value || 'fin'}.csv`, logToCsv(shown)),
          '',
          'download',
        ),
        button('CSV complet', 'Télécharger tout le registre', () => download(`registre-${stationId}-complet.csv`, logToCsv(all)), '', 'download'),
        button('Imprimer', 'Imprimer le tableau affiché', () => window.print(), '', 'printer'),
      ),
    ),
    summary,
    el('div', { class: 'register-scroll' }, table),
  );

  // Mise à jour automatique : tout de suite depuis l'onglet « Ouverture des pistes », sinon toutes les 30 s.
  model.onLog(() => void reload());
  await model.open(stationId);
  window.setInterval(() => void reload(), 30_000);
}
