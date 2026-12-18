/**
 * Le bandeau latéral de l'onglet « Ouverture des pistes » :
 * liste des pistes et de leur statut, bulles, registre, écrans de diffusion, tableur.
 */
import type { PlanMap } from '../map/planMap';
import type { Cadrage } from '../ui/viewSection';
import { button, el } from '../ui/dom';
import { type BubbleLayer, statusImg } from './bubbles';
import type { OpsModel } from './opsModel';
import { isSheetUrl } from './sheet';
import { screenUrl, type ScreenCamera } from './screenUrl';
import {
  ACTION_LABELS,
  BUBBLE_MAX,
  BUBBLE_MIN,
  bubbleVisible,
  countStatuses,
  FAMILY_LABELS,
  type Family,
  type LogEntry,
  logToCsv,
  type OpsStatus,
  type OpsTarget,
  STATUS_ORDER,
  STATUSES,
  statusOf,
  statusText,
} from './status';

export interface OpsPanelDeps {
  planMap: PlanMap;
  bubbles: BubbleLayer;
  stationId(): string;
  stationName(): string;
  /** Domaines dont on peut gérer l'ouverture (choisis en haut du bandeau). */
  domains(): { id: string; name: string }[];
  onDomain(id: string): void;
  cadrages(): Cadrage[];
  /** Envoie le plan au tableur pour les écrans sur d'autres appareils ; renvoie un message. */
  publishPlan(): Promise<string>;
}

/** Adresse de la notice d'installation du tableur (dans le README du dépôt). */
const SHEET_HELP = 'https://github.com/p69gp84gk7-arch/Pl4nd3sp15t33d1t0r#registre-dans-un-tableur-google-sheet';
const SCREEN_OPTS_KEY = 'plan-des-pistes:ecran-options';

const hhmm = (t: number) => (t ? new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : '');
const dayOf = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function download(name: string, content: string, type: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export class OpsPanel {
  private counts = el('div', { class: 'ops-counts' });
  private list = el('div', { class: 'ops-list' });
  private search = el('input', { type: 'search', placeholder: 'Chercher une piste…', class: 'ops-search' });
  private openKey: string | undefined;
  private logList = el('div', { class: 'ops-log' });
  private domain = el('select', { class: 'ops-domain', 'aria-label': 'Domaine skiable' });
  private screenList = el('div', { class: 'ops-screens' });
  private syncStatus = el('p', { class: 'status' });
  private title = el('p', { class: 'subtitle' });
  private sizeInput = el('input', { type: 'range', min: String(BUBBLE_MIN), max: String(BUBBLE_MAX), step: '0.1' });
  private sizeOut = el('output');
  private showInput = el('input', { type: 'checkbox' });
  private labelsInput = el('input', { type: 'checkbox' });
  private screenOpts: { bubbles: boolean; labels: boolean; list: boolean; back: number };

  constructor(
    readonly root: HTMLElement,
    private model: OpsModel,
    private deps: OpsPanelDeps,
  ) {
    let saved: Partial<OpsPanel['screenOpts']> = {};
    try {
      saved = JSON.parse(localStorage.getItem(SCREEN_OPTS_KEY) ?? '{}') as typeof saved;
    } catch {
      // options par défaut
    }
    this.screenOpts = { bubbles: true, labels: false, list: true, back: 60, ...saved };

    for (const d of deps.domains()) this.domain.append(el('option', { value: d.id }, d.name));
    this.domain.addEventListener('change', () => deps.onDomain(this.domain.value));
    root.append(
      el(
        'header',
        {},
        el('h1', {}, 'Ouverture ', el('span', {}, 'des pistes')),
        el('label', { class: 'ops-domain-row' }, 'Domaine ', this.domain),
        this.title,
      ),
      this.statusSection(),
      this.bubbleSection(),
      this.logSection(),
      this.screenSection(),
      this.sheetSection(),
    );
    model.onChange(() => this.render());
    model.onLog(() => void this.renderLog());
    model.onSync(() => (this.syncStatus.textContent = model.syncStatus));
    this.render();
  }

  // ---------- Liste des pistes ----------

  private statusSection(): HTMLElement {
    const who = el('input', { type: 'text', placeholder: 'Votre nom (noté dans le registre)', value: this.model.who });
    who.addEventListener('change', () => (this.model.who = who.value));
    this.search.addEventListener('input', () => this.renderList());

    const all = (s: OpsStatus) => {
      const keys = this.visibleTargets().map((t) => t.key);
      if (!keys.length) return;
      if (!confirm(`Passer ${keys.length} piste${keys.length > 1 ? 's' : ''} en « ${STATUSES[s].label} » ?`)) return;
      this.model.setStatus(keys, s);
    };
    const bulk = el(
      'details',
      { class: 'ops-bulk' },
      el('summary', {}, 'Tout changer d’un coup…'),
      el('p', { class: 'hint' }, 'S’applique aux pistes affichées dans la liste (filtrée par la recherche).'),
      el(
        'div',
        { class: 'buttons' },
        button('Tout ouvrir', 'Ouvrir toutes les pistes de la liste', () => all('open')),
        button('Tout fermer', 'Fermer toutes les pistes de la liste', () => all('closed')),
      ),
    );
    return el(
      'section',
      {},
      el('h2', {}, 'Pistes et espaces'),
      this.counts,
      el('label', { class: 'ops-who' }, 'Opérateur ', who),
      this.search,
      this.list,
      bulk,
    );
  }

  private visibleTargets(): OpsTarget[] {
    const q = this.search.value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!q) return this.model.targets;
    return this.model.targets.filter((t) =>
      `${t.name} ${t.kindLabel}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .includes(q),
    );
  }

  /** Ouvre une piste dans la liste (depuis la fiche d'une bulle). */
  showInList(key: string): void {
    this.search.value = '';
    this.openKey = key;
    this.renderList();
    this.list.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  private render(): void {
    this.domain.value = this.deps.stationId();
    this.title.textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    const c = countStatuses(this.model.state, this.model.targets.filter((t) => t.named));
    this.counts.replaceChildren(
      ...STATUS_ORDER.map((s) => el('span', { class: 'ops-count', title: STATUSES[s].label }, statusImg(s, 18), ` ${c[s]}`)),
    );
    this.sizeInput.value = String(this.model.state.size);
    this.sizeOut.textContent = `${Math.round(this.model.state.size * 100)} %`;
    this.showInput.checked = this.model.state.show;
    this.labelsInput.checked = this.model.state.labels;
    this.renderList();
    this.renderScreens();
  }

  private renderList(): void {
    const targets = this.visibleTargets();
    this.list.replaceChildren();
    if (this.model.targets.length === 0) {
      this.list.append(
        el('p', { class: 'status' }, 'Aucune piste sur le plan pour l’instant. Les pistes, pistes de luge et espaces ludiques de l’éditeur apparaîtront ici.'),
      );
      return;
    }
    const groups: [string, OpsTarget[]][] = (['piste', 'loisir'] as Family[]).map((f) => [
      FAMILY_LABELS[f],
      targets.filter((t) => t.named && t.family === f),
    ]);
    const unnamed = targets.filter((t) => !t.named);
    for (const [label, items] of groups) {
      if (!items.length) continue;
      this.list.append(el('h3', {}, label));
      for (const t of items) this.list.append(this.row(t));
    }
    if (unnamed.length) {
      const d = el('details', { class: 'ops-unnamed' }, el('summary', {}, `Tronçons sans nom (${unnamed.length})`));
      if (unnamed.some((t) => t.key === this.openKey)) d.open = true;
      for (const t of unnamed) d.append(this.row(t));
      this.list.append(d);
    }
  }

  private row(t: OpsTarget): HTMLElement {
    const st = this.model.state.targets[t.key];
    const status = statusOf(this.model.state, t.key);
    const dot = el('span', { class: 'ops-dot' });
    dot.style.background = t.color;
    const line = button('', `${t.name} — ${STATUSES[status].label}`, () => {
      this.openKey = this.openKey === t.key ? undefined : t.key;
      this.renderList();
    }, 'ops-row-line');
    line.append(
      statusImg(status, 24),
      dot,
      el('span', { class: 'ops-name' }, t.name),
      el('small', { class: 'ops-since' }, st?.since ? hhmm(st.since) : ''),
    );
    const row = el('div', { class: this.openKey === t.key ? 'ops-row open' : 'ops-row', 'data-key': t.key }, line);
    if (st?.note) row.append(el('p', { class: 'ops-row-note' }, st.note));
    if (this.openKey === t.key) row.append(this.rowDetails(t, status));
    return row;
  }

  private rowDetails(t: OpsTarget, status: OpsStatus): HTMLElement {
    const choices = el('div', { class: 'ops-choices' });
    for (const s of STATUS_ORDER) {
      const b = button('', STATUSES[s].label, () => this.model.setStatus([t.key], s), s === status ? 'ops-choice on' : 'ops-choice');
      b.append(statusImg(s, 26), el('span', {}, STATUSES[s].label));
      choices.append(b);
    }
    const note = el('textarea', { rows: '2', placeholder: 'Remarque (ex. « fermée en bas », « damage en cours »)' });
    note.value = this.model.state.targets[t.key]?.note ?? '';
    note.addEventListener('change', () => this.model.setNote(t.key, note.value));
    const bubble = el('input', { type: 'checkbox' });
    bubble.checked = bubbleVisible(this.model.state, t);
    bubble.addEventListener('change', () => this.model.setBubble(t.key, { bubble: bubble.checked }));
    const look = () => {
      const at = this.deps.bubbles.positionOf(t.key) ?? t.anchor;
      const map = this.deps.planMap.map;
      map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 15), duration: 1000, freezeElevation: true });
    };
    return el(
      'div',
      { class: 'ops-details' },
      el('p', { class: 'hint' }, `${t.kindLabel} · ${t.featureIds.length} tronçon${t.featureIds.length > 1 ? 's' : ''}`),
      choices,
      note,
      el('label', { class: 'ops-check' }, bubble, ' Bulle sur la carte'),
      el(
        'div',
        { class: 'buttons' },
        button('📍 Voir sur la carte', 'Centrer la carte sur la bulle de cette piste', look),
        button('↺ Replacer la bulle', 'Remettre la bulle au milieu de la piste', () => this.model.setBubble(t.key, { at: null })),
      ),
    );
  }

  // ---------- Bulles ----------

  private bubbleSection(): HTMLElement {
    this.showInput.addEventListener('change', () => this.model.setDisplay({ show: this.showInput.checked }));
    this.labelsInput.addEventListener('change', () => this.model.setDisplay({ labels: this.labelsInput.checked }));
    this.sizeInput.addEventListener('input', () => this.model.setDisplay({ size: Number(this.sizeInput.value) }));
    return el(
      'section',
      {},
      el('h2', {}, 'Bulles sur la carte'),
      el('label', { class: 'ops-check' }, this.showInput, ' Afficher les bulles'),
      el('label', { class: 'ops-check' }, this.labelsInput, ' Nom des pistes à côté des bulles'),
      el('label', { class: 'slider' }, 'Taille ', this.sizeInput, this.sizeOut),
      el(
        'p',
        { class: 'hint' },
        'Faites glisser une bulle pour la placer où vous voulez. Touchez-la pour changer le statut.',
      ),
      el(
        'div',
        { class: 'ops-legend' },
        ...STATUS_ORDER.map((s) => el('span', {}, statusImg(s, 18), ` ${STATUSES[s].label}`)),
      ),
    );
  }

  // ---------- Registre ----------

  private logSection(): HTMLElement {
    const open = button('📒 Ouvrir le registre', 'Afficher tout le registre dans une autre page (filtres, impression, CSV)', () => {
      const u = new URL(location.href);
      u.search = `?registre=${encodeURIComponent(this.deps.stationId())}`;
      u.hash = '';
      window.open(u.toString(), '_blank');
    }, 'primary wide');
    const exportDay = button('⤓ Registre du jour (CSV)', 'Télécharger le registre d’aujourd’hui, lisible par Excel', async () => {
      const day = dayOf(Date.now());
      const list = (await this.model.entries()).filter((e) => dayOf(e.t) === day);
      download(`registre-${this.deps.stationId()}-${day}.csv`, logToCsv(list), 'text/csv;charset=utf-8');
    });
    return el(
      'section',
      {},
      el('h2', {}, 'Registre'),
      el(
        'p',
        { class: 'hint' },
        'Chaque ouverture, fermeture, remarque et modification d’une piste dans l’éditeur est notée, avec l’heure et l’opérateur. Derniers événements :',
      ),
      this.logList,
      open,
      el('div', { class: 'buttons' }, exportDay),
    );
  }

  private async renderLog(): Promise<void> {
    const list = (await this.model.entries()).filter((e) => dayOf(e.t) === dayOf(Date.now())).reverse();
    this.logList.replaceChildren();
    if (!list.length) {
      this.logList.append(el('p', { class: 'status' }, 'Rien de noté aujourd’hui.'));
      return;
    }
    for (const e of list.slice(0, 5)) this.logList.append(this.logLine(e));
    if (list.length > 5) this.logList.append(el('p', { class: 'status' }, `… ${list.length - 5} autres aujourd’hui : voir le registre.`));
  }

  private logLine(e: LogEntry): HTMLElement {
    const what =
      e.action === 'status'
        ? `${statusText(e.from)} → ${statusText(e.to)}`
        : e.action === 'note'
          ? e.to
            ? `« ${e.to} »`
            : 'remarque effacée'
          : e.from || e.to
            ? `${ACTION_LABELS[e.action]} : ${e.from ?? ''} → ${e.to ?? ''}`
            : ACTION_LABELS[e.action];
    const icon = e.action === 'status' && e.to && e.to in STATUSES ? statusImg(e.to as OpsStatus, 16) : el('span', { class: 'ops-log-icon' }, e.action === 'note' ? '✎' : '🛠');
    return el(
      'div',
      { class: 'ops-log-line' },
      el('time', {}, hhmm(e.t)),
      icon,
      el('span', {}, el('strong', {}, e.name), ` ${what}`, e.note ? ` (${e.note})` : '', e.who ? el('small', {}, ` — ${e.who}`) : ''),
      e.synced ? '' : this.model.sheet ? el('small', { class: 'ops-pending', title: 'Pas encore envoyé au tableur' }, '⏳') : '',
    );
  }

  // ---------- Écrans de diffusion ----------

  private screenSection(): HTMLElement {
    const opt = (label: string, k: 'bubbles' | 'labels' | 'list') => {
      const i = el('input', { type: 'checkbox' });
      i.checked = this.screenOpts[k];
      i.addEventListener('change', () => {
        this.screenOpts[k] = i.checked;
        this.saveScreenOpts();
      });
      return el('label', { class: 'ops-check' }, i, ` ${label}`);
    };
    const back = el('select', {});
    for (const [v, l] of [
      [0, 'jamais'],
      [30, 'après 30 s'],
      [60, 'après 1 min'],
      [180, 'après 3 min'],
    ] as const) {
      back.append(el('option', { value: String(v) }, l));
    }
    back.value = String(this.screenOpts.back);
    back.addEventListener('change', () => {
      this.screenOpts.back = Number(back.value);
      this.saveScreenOpts();
    });
    return el(
      'section',
      {},
      el('h2', {}, 'Écrans de diffusion'),
      el(
        'p',
        { class: 'hint' },
        'Chaque cadrage enregistré (onglet Éditeur → Vue et ambiance) peut s’afficher en plein écran avec sa propre adresse, interactif, et mis à jour tout seul.',
      ),
      opt('Bulles de statut', 'bubbles'),
      opt('Nom des pistes', 'labels'),
      opt('Bandeau avec la liste des pistes', 'list'),
      el('label', { class: 'ops-who' }, 'Retour au cadrage ', back),
      this.screenList,
      el(
        'p',
        { class: 'hint' },
        'Sur cet appareil (second écran branché à l’ordinateur), l’écran suit les changements instantanément. Sur un autre appareil, reliez d’abord un tableur Google Sheet (ci-dessous) et publiez le plan.',
      ),
    );
  }

  private saveScreenOpts(): void {
    localStorage.setItem(SCREEN_OPTS_KEY, JSON.stringify(this.screenOpts));
    this.renderScreens();
  }

  private renderScreens(): void {
    const map = this.deps.planMap.map;
    const current = (): ScreenCamera => {
      const c = map.getCenter();
      return { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch(), view3d: this.deps.planMap.is3D };
    };
    const views: { name: string; camera: () => ScreenCamera }[] = [
      { name: 'Vue actuelle de la carte', camera: current },
      ...this.deps.cadrages().map((c) => ({ name: c.name, camera: () => c as ScreenCamera })),
    ];
    this.screenList.replaceChildren();
    for (const v of views) {
      const url = () =>
        screenUrl(location.href, {
          ...this.screenOpts,
          name: v.name === 'Vue actuelle de la carte' ? this.deps.stationName() : v.name,
          station: this.deps.stationId(),
          camera: v.camera(),
          ...(this.model.sheet ? { sheet: this.model.sheet.url } : {}),
        });
      const copy = button('🔗', 'Copier l’adresse de cet écran', async () => {
        const u = url();
        try {
          await navigator.clipboard.writeText(u);
          copy.textContent = '✔';
        } catch {
          prompt('Adresse de l’écran :', u);
        }
        setTimeout(() => (copy.textContent = '🔗'), 1500);
      }, 'mini');
      this.screenList.append(
        el(
          'div',
          { class: 'cadrage' },
          button(`📺 ${v.name}`, 'Ouvrir cet écran dans une nouvelle fenêtre', () => window.open(url(), '_blank'), 'cadrage-go'),
          copy,
        ),
      );
    }
  }

  // ---------- Tableur Google Sheet ----------

  private sheetSection(): HTMLElement {
    const url = el('input', { type: 'url', placeholder: 'https://script.google.com/macros/s/…/exec' });
    const key = el('input', { type: 'password', placeholder: 'Mot de passe choisi dans le script' });
    url.value = this.model.sheet?.url ?? '';
    key.value = this.model.sheet?.key ?? '';
    const link = button('Relier', 'Enregistrer l’adresse du tableur et envoyer le registre', () => {
      const u = url.value.trim();
      if (!u) {
        this.model.setSheet(undefined);
        this.syncStatus.textContent = 'Tableur délié : le registre reste dans ce navigateur.';
        this.renderScreens();
        return;
      }
      if (!isSheetUrl(u)) {
        this.syncStatus.textContent = 'Cette adresse n’est pas celle d’un script Google (elle doit commencer par https://script.google.com/).';
        return;
      }
      this.model.setSheet({ url: u, key: key.value });
      this.renderScreens();
    });
    const send = button('Envoyer maintenant', 'Envoyer tout de suite le registre et l’état des pistes', () => void this.model.syncNow());
    const publish = button('📤 Publier le plan pour les écrans', 'Envoyer le plan (tracés, style, cadrages) au tableur, pour les écrans sur d’autres appareils', async () => {
      publish.disabled = true;
      this.syncStatus.textContent = 'Publication du plan…';
      try {
        this.syncStatus.textContent = await this.deps.publishPlan();
      } finally {
        publish.disabled = false;
      }
    });
    const help = el('a', { href: SHEET_HELP, target: '_blank', rel: 'noopener' }, 'Comment créer le tableur (5 minutes)');
    this.syncStatus.textContent = this.model.sheet ? 'Tableur relié.' : '';
    return el(
      'section',
      {},
      el('h2', {}, 'Tableur Google Sheet (facultatif)'),
      el(
        'p',
        { class: 'hint' },
        'Le registre est toujours gardé dans ce navigateur. Relié à un tableur Google Sheet, il y est aussi recopié (une ligne par événement), avec l’état des pistes en direct. ',
        help,
        '.',
      ),
      el('label', { class: 'ops-field' }, 'Adresse du script', url),
      el('label', { class: 'ops-field' }, 'Mot de passe', key),
      el('div', { class: 'buttons' }, link, send, publish),
      this.syncStatus,
    );
  }
}
