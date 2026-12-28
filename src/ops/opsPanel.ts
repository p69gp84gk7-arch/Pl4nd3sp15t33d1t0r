/**
 * Le panneau de gauche de l'onglet « Ouverture des pistes », en sous-onglets :
 * « Pistes » (statuts et derniers événements du registre), « Écrans » (diffusion)
 * et « Tableur » (Google Sheet).
 */
import type { PlanMap } from '../map/planMap';
import type { Cadrage } from '../ui/viewSection';
import { askText } from '../ui/ask';
import { button, el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import { SubTabs } from '../ui/subTabs';
import { type BubbleLayer, shapeOf, statusImg } from './bubbles';
import type { OpsModel } from './opsModel';
import { diagnoseSheet, isSheetUrl, sheetBackups, sheetUrlProblem } from './sheet';
import { copyScript } from '../auth/users';
import { isAdmin } from '../auth/space';
import { screenUrl, type ScreenCamera } from './screenUrl';
import { encodeLayout, loadLayout } from './screenLayout';
import {
  ACTION_LABELS,
  countStatuses,
  type ListOrder,
  listSections,
  type LogEntry,
  logToCsv,
  type OpsStatus,
  type OpsTarget,
  STATUS_ORDER,
  STATUSES,
  statusLabel,
  statusOf,
  statusText,
  openPercent,
} from './status';
import { FullList } from './fullList';
import { liftDetails, loadOrder, orderSelect, sectionTitle, targetMark } from './targetUi';

export interface OpsPanelDeps {
  planMap: PlanMap;
  bubbles: BubbleLayer;
  stationId(): string;
  stationName(): string;
  cadrages(): Cadrage[];
  /** Envoie le plan au tableur pour les écrans sur d'autres appareils ; renvoie un message. */
  publishPlan(): Promise<string>;
  /** Sauvegarde le projet dans le tableur ; renvoie un message. */
  backupNow(): Promise<string>;
  /** Ce qui attend d'être envoyé, copies en fichier CSV. */
  openBackups(): void;
  /** Remplace le projet par une sauvegarde du tableur ; renvoie un message. */
  restoreBackup(id: string): Promise<string>;
}

/** Sauvegarde automatique du projet dans le tableur (réglage mémorisé, oui par défaut). */
export const AUTO_BACKUP_KEY = 'plan-des-pistes:sauvegarde-auto';
export const autoBackupOn = () => localStorage.getItem(AUTO_BACKUP_KEY) !== '0';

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
  private search = el('input', { type: 'search', placeholder: 'Chercher une piste, un secteur…', class: 'ops-search' });
  private openKey: string | undefined;
  private order: ListOrder = loadOrder();
  private full: FullList | undefined;
  private logList = el('div', { class: 'ops-log' });
  private screenList = el('div', { class: 'ops-screens' });
  private syncStatus = el('p', { class: 'status' });
  private title = el('p', { class: 'ops-date' });
  readonly tabs = new SubTabs('Rubriques de l’ouverture des pistes', 'plan-des-pistes:rubrique-ouverture');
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

    this.tabs.add({ id: 'pistes', label: 'Pistes', title: 'Ouvrir et fermer les pistes, registre', icon: 'list' }, this.statusSection(), this.logSection());
    this.tabs.add({ id: 'ecrans', label: 'Écrans', title: 'Écrans de diffusion', icon: 'monitor' }, this.screenSection());
    // Le tableur (adresse, mot de passe, sauvegardes) : seulement pour l'admin.
    if (isAdmin()) this.tabs.add({ id: 'tableur', label: 'Tableur', title: 'Registre dans un tableur Google Sheet', icon: 'sheet' }, this.sheetSection(), this.backupSection());
    root.append(this.tabs.root);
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
      if (!confirm(`Passer ${keys.length} piste${keys.length > 1 ? 's' : ''} et remontée${keys.length > 1 ? 's' : ''} en « ${STATUSES[s].label} » ?`)) return;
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
      this.title,
      el('h2', {}, 'Pistes et remontées suivies'),
      this.counts,
      button(
        'Liste en plein écran',
        'Toutes les pistes et remontées sur tout l’écran, rangées par secteur : un toucher change le statut',
        () => this.openFull(),
        'primary ops-full-open',
        'expand',
      ),
      el('label', { class: 'ops-who' }, 'Opérateur ', who),
      el('div', { class: 'ops-search-row' }, this.search, el('label', { class: 'ops-order-label' }, 'Ranger ', orderSelect((o) => {
        this.order = o;
        this.renderList();
      }))),
      this.list,
      bulk,
      el('div', { class: 'ops-legend' }, ...STATUS_ORDER.map((st) => el('span', {}, statusImg(st, 18), ` ${STATUSES[st].label}`))),
      el(
        'p',
        { class: 'hint' },
        'Touchez une bulle sur la carte pour changer le statut. Pour ajouter une piste à la liste, placer les bulles ou renommer des tronçons : onglet Éditeur → rubrique « Bulles » (ou touchez la piste dans l’éditeur : « Suivre l’ouverture »).',
      ),
    );
  }

  /** Toutes les pistes et remontées sur tout l'écran. */
  openFull(): void {
    this.full ??= new FullList(this.model);
    this.full.open();
  }

  private visibleTargets(): OpsTarget[] {
    const q = this.search.value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
    if (!q) return this.model.tracked;
    return this.model.tracked.filter((t) =>
      `${t.name} ${t.kindLabel} ${t.sector ?? ''}`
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
    this.tabs.show('pistes');
    this.renderList();
    this.list.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  private render(): void {
    this.title.textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
    const tracked = this.model.tracked;
    const c = countStatuses(this.model.state, tracked);
    const pistes = tracked.filter((t) => t.family !== 'remontee');
    const lifts = tracked.filter((t) => t.family === 'remontee');
    const pct = (list: typeof tracked, label: string) =>
      list.length ? el('span', { class: 'ops-pct' }, `${label} ${openPercent(this.model.state, list)} %`) : '';
    this.counts.replaceChildren(
      ...STATUS_ORDER.map((s) => el('span', { class: 'ops-count', title: STATUSES[s].label }, statusImg(s, 18), ` ${c[s]}`)),
      pct(pistes, 'Pistes'),
      pct(lifts, 'Remontées'),
    );
    this.renderList();
    this.renderScreens();
  }

  private renderList(): void {
    const targets = this.visibleTargets();
    this.list.replaceChildren();
    if (this.model.tracked.length === 0) {
      this.list.append(
        el(
          'p',
          { class: 'status' },
          'Aucune piste suivie pour l’instant. Les pistes du domaine qui ont un nom apparaissent ici ; les autres s’ajoutent depuis l’éditeur.',
        ),
      );
      return;
    }
    for (const sec of listSections(targets, this.order)) {
      this.list.append(sectionTitle(sec, this.model.state));
      for (const t of sec.targets) this.list.append(this.row(t));
    }
  }

  private row(t: OpsTarget): HTMLElement {
    const st = this.model.state.targets[t.key];
    const status = statusOf(this.model.state, t.key);
    const dot = targetMark(t);
    const line = button('', `${t.name} — ${statusLabel(status, t.family)}`, () => {
      this.openKey = this.openKey === t.key ? undefined : t.key;
      this.renderList();
    }, 'ops-row-line');
    line.append(
      statusImg(status, 24, shapeOf(t)),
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
      const label = statusLabel(s, t.family);
      const b = button('', label, () => this.model.setStatus([t.key], s), s === status ? 'ops-choice on' : 'ops-choice');
      b.append(statusImg(s, 26, shapeOf(t)), el('span', {}, label));
      choices.append(b);
    }
    const note = el('textarea', { rows: '2', placeholder: 'Remarque (ex. « fermée en bas », « damage en cours »)' });
    note.value = this.model.state.targets[t.key]?.note ?? '';
    note.addEventListener('change', () => this.model.setNote(t.key, note.value));
    const look = () => {
      const at = this.deps.bubbles.positionOf(t.key) ?? t.anchor;
      const map = this.deps.planMap.map;
      map.flyTo({ center: at, zoom: Math.max(map.getZoom(), 15), duration: 1000, freezeElevation: true });
    };
    return el(
      'div',
      { class: 'ops-details' },
      el(
        'p',
        { class: 'hint' },
        `${liftDetails(t)}${t.sector ? ` · ${t.sector}` : ''} · ${t.featureIds.length} tronçon${t.featureIds.length > 1 ? 's' : ''}`,
      ),
      choices,
      note,
      el('div', { class: 'buttons' }, button('Voir sur la carte', 'Centrer la carte sur cette piste', look, '', 'map-pin')),
    );
  }

  // ---------- Registre ----------

  private logSection(): HTMLElement {
    const open = button(
      'Ouvrir le registre',
      'Afficher tout le registre dans une autre page (filtres, impression, CSV)',
      () => {
        const u = new URL(location.href);
        u.search = `?registre=${encodeURIComponent(this.deps.stationId())}`;
        u.hash = '';
        window.open(u.toString(), '_blank');
      },
      'primary wide',
      'book-open',
    );
    const exportDay = button(
      'Registre du jour (CSV)',
      'Télécharger le registre d’aujourd’hui, lisible par Excel',
      async () => {
        const day = dayOf(Date.now());
        const list = (await this.model.entries()).filter((e) => dayOf(e.t) === day);
        download(`registre-${this.deps.stationId()}-${day}.csv`, logToCsv(list), 'text/csv;charset=utf-8');
      },
      '',
      'download',
    );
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
      el('div', { class: 'buttons' }, exportDay, button('Sauvegarde sans réseau', 'Ce qui attend d’être envoyé au tableur, copie complète en CSV, reprise d’un fichier', () => this.deps.openBackups(), '', 'hard-drive')),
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
    const mark =
      e.action === 'status' && e.to && e.to in STATUSES
        ? statusImg(e.to as OpsStatus, 16)
        : el('span', { class: 'ops-log-icon' }, icon(e.action === 'note' ? 'pencil' : 'wrench', 14));
    return el(
      'div',
      { class: 'ops-log-line' },
      el('time', {}, hhmm(e.t)),
      mark,
      el('span', {}, el('strong', {}, e.name), ` ${what}`, e.note ? ` (${e.note})` : '', e.who ? el('small', {}, ` — ${e.who}`) : ''),
      e.synced ? '' : this.model.sheet ? el('small', { class: 'ops-pending', title: 'Pas encore envoyé au tableur' }, icon('hourglass', 13)) : '',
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
        'Chaque cadrage enregistré (onglet Éditeur → rubrique « Vue ») peut s’afficher en plein écran avec sa propre adresse, interactif, et mis à jour tout seul. Le bouton « Aménager » permet de choisir ce qui s’affiche (liste des pistes visibles, pourcentage d’ouverture par secteur, légende…), de le déplacer et de le redimensionner.',
      ),
      opt('Bulles de statut', 'bubbles'),
      opt('Nom des pistes', 'labels'),
      opt('Liste des pistes (pour un écran pas encore aménagé)', 'list'),
      el('label', { class: 'ops-who' }, 'Retour au cadrage ', back),
      this.screenList,
      el(
        'p',
        { class: 'hint' },
        'Sur cet appareil (second écran branché à l’ordinateur), l’écran suit les changements instantanément. Sur un autre appareil, reliez d’abord un tableur Google Sheet (rubrique « Tableur ») et publiez le plan.',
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
      const url = (edit = false) => {
        const name = v.name === 'Vue actuelle de la carte' ? this.deps.stationName() : v.name;
        // La mise en page aménagée sur cet appareil part avec l'adresse.
        const layout = loadLayout(this.deps.stationId(), name);
        return screenUrl(location.href, {
          ...this.screenOpts,
          name,
          station: this.deps.stationId(),
          camera: v.camera(),
          ...(this.model.sheet ? { sheet: this.model.sheet.url } : {}),
          ...(layout ? { layout: encodeLayout(layout) } : {}),
          ...(edit ? { edit: true } : {}),
        });
      };
      const arrange = button(
        '',
        'Aménager cet écran : choisir, déplacer et redimensionner les éléments (titre, liste, pourcentages, légende…)',
        () => window.open(url(true), '_blank'),
        'mini',
        'layout',
      );
      const copy = button(
        '',
        'Copier l’adresse de cet écran',
        async () => {
          const u = url();
          try {
            await navigator.clipboard.writeText(u);
            copy.replaceChildren(icon('check'));
          } catch {
            void askText('Adresse de l’écran', u, { ok: 'Fermer' });
          }
          setTimeout(() => copy.replaceChildren(icon('link')), 1500);
        },
        'mini',
        'link',
      );
      this.screenList.append(
        el(
          'div',
          { class: 'cadrage' },
          button(v.name, 'Ouvrir cet écran dans une nouvelle fenêtre', () => window.open(url(), '_blank'), 'cadrage-go', 'monitor'),
          arrange,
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
      const problem = sheetUrlProblem(u);
      if (problem || !isSheetUrl(u)) {
        this.syncStatus.textContent = problem ?? 'Cette adresse n’est pas celle d’un script Google.';
        return;
      }
      this.model.setSheet({ url: u, key: key.value });
      this.renderScreens();
      void runTest();
    });
    const diag = el('ul', { class: 'sheet-diag' });
    const runTest = async () => {
      const u = url.value.trim();
      if (!u) {
        diag.replaceChildren(el('li', { class: 'bad' }, 'Collez d’abord l’adresse du script.'));
        return;
      }
      test.disabled = true;
      diag.replaceChildren(el('li', {}, 'Test en cours…'));
      try {
        const steps = await diagnoseSheet({ url: u, key: key.value }, this.deps.stationId());
        diag.replaceChildren(
          ...steps.map((s) => el('li', { class: s.ok ? 'good' : 'bad' }, icon(s.ok ? 'check' : 'x', 14), ' ', s.text)),
        );
        if (steps.every((s) => s.ok)) void this.renderBackups();
      } finally {
        test.disabled = false;
      }
    };
    const test = button('Tester la liaison', 'Vérifier pas à pas l’adresse, l’accès, la version du script et le mot de passe', () => void runTest(), '', 'stethoscope');
    const copy = button('Copier le script', 'Copier le script à coller dans Apps Script (nouvelle version)', async () => {
      const done = await copyScript(this.model.sheet);
      copy.replaceChildren(icon('check'), done === 'copied' ? ' Script copié' : ' Script téléchargé');
      setTimeout(() => copy.replaceChildren(icon('file-text'), ' Copier le script'), 2000);
    }, '', 'file-text');
    const send = button('Envoyer maintenant', 'Envoyer tout de suite le registre et l’état des pistes', () => void this.model.syncNow());
    const publish = button(
      'Publier le plan pour les écrans',
      'Envoyer le plan (tracés, style, cadrages) au tableur, pour les écrans sur d’autres appareils',
      async () => {
        publish.disabled = true;
        this.syncStatus.textContent = 'Publication du plan…';
        try {
          this.syncStatus.textContent = await this.deps.publishPlan();
        } finally {
          publish.disabled = false;
        }
      },
      '',
      'send',
    );
    const help = el('a', { href: SHEET_HELP, target: '_blank', rel: 'noopener' }, 'Comment créer le tableur (5 minutes)');
    this.syncStatus.textContent = this.model.sheet ? 'Tableur relié.' : '';
    return el(
      'section',
      {},
      el('h2', {}, 'Tableur Google Sheet'),
      el(
        'p',
        { class: 'hint' },
        'Le tableur de la station est relié d’office : il suffit d’y taper le mot de passe une fois par appareil. Le registre y est recopié (une ligne par événement), avec l’état des pistes en direct, et le plan y est sauvegardé pour le retrouver sur tous vos appareils. ',
        help,
        '.',
      ),
      el('label', { class: 'ops-field' }, 'Adresse du script', url),
      el('label', { class: 'ops-field' }, 'Mot de passe', key),
      el('div', { class: 'buttons' }, link, test),
      el('div', { class: 'buttons' }, send, publish),
      this.syncStatus,
      diag,
      el(
        'details',
        { class: 'sheet-help' },
        el('summary', {}, 'Ça ne marche pas ? Installer ou mettre à jour le script'),
        el(
          'ol',
          {},
          el('li', {}, 'Ouvrez le tableur Google Sheet → menu Extensions → Apps Script.'),
          el('li', {}, 'Effacez tout, puis collez le script (bouton ci-dessous). Votre mot de passe y est déjà écrit (ligne MOT_DE_PASSE) : vérifiez-le, puis enregistrez.'),
          el('li', {}, '« Déployer » → « Gérer les déploiements » → crayon → Version : « Nouvelle version ». Exécuter en tant que : Moi. Qui peut accéder : Tout le monde. « Déployer ».'),
          el('li', {}, 'Première fois : « Nouveau déploiement » → « Application Web », puis autorisez le script (« Paramètres avancés » → « Accéder… »).'),
          el('li', {}, 'Copiez l’adresse qui finit par /exec, collez-la ici, « Relier », puis « Tester la liaison ».'),
        ),
        el('div', { class: 'buttons' }, copy),
      ),
    );
  }

  // ---------- Sauvegardes dans le tableur ----------

  private backupList = el('div', { class: 'sheet-backups' });
  private backupStatus = el('p', { class: 'status' });

  private backupSection(): HTMLElement {
    const auto = el('input', { type: 'checkbox' });
    auto.checked = autoBackupOn();
    auto.addEventListener('change', () => localStorage.setItem(AUTO_BACKUP_KEY, auto.checked ? '1' : '0'));
    const now = button(
      'Sauvegarder maintenant',
      'Envoyer une copie complète du projet (tracés, réglages, cadrages) dans le tableur',
      async () => {
        now.disabled = true;
        this.backupStatus.textContent = 'Sauvegarde en cours…';
        try {
          this.backupStatus.textContent = await this.deps.backupNow();
          void this.renderBackups();
        } finally {
          now.disabled = false;
        }
      },
      'primary',
      'cloud-upload',
    );
    const list = button('Voir les sauvegardes', 'Lister les sauvegardes enregistrées dans le tableur', () => void this.renderBackups(), '', 'history');
    return el(
      'section',
      {},
      el('h2', {}, 'Sauvegardes du projet dans le tableur'),
      el(
        'p',
        { class: 'hint' },
        'Chaque modification (tracés, réglages, cadrages, mise en page, perspective, parcours…) part dans le tableur quelques secondes après (onglet « Projet actuel ») : le plan est le même sur l’ordinateur, la tablette et le téléphone. Une sauvegarde est aussi gardée toutes les 30 minutes pendant le travail (onglet « Sauvegardes », les 20 dernières).',
      ),
      el('label', { class: 'ops-check' }, auto, ' Enregistrer chaque modification dans le tableur, et reprendre le plan le plus récent à l’ouverture'),
      el('div', { class: 'buttons' }, now, list),
      this.backupStatus,
      this.backupList,
    );
  }

  private async renderBackups(): Promise<void> {
    const cfg = this.model.sheet;
    if (!cfg) {
      this.backupStatus.textContent = 'Reliez d’abord le tableur.';
      return;
    }
    this.backupStatus.textContent = 'Lecture des sauvegardes…';
    try {
      const list = await sheetBackups(cfg, this.deps.stationId());
      this.backupStatus.textContent = list.length ? '' : 'Aucune sauvegarde dans le tableur pour l’instant.';
      this.backupList.replaceChildren(
        ...list.map((b) =>
          el(
            'div',
            { class: 'cadrage' },
            el('span', { class: 'sheet-backup-name' }, b.date, el('small', {}, ` · ${b.count} objets · ${b.size} ko${b.who ? ` · ${b.who}` : ''}`)),
            button(
              'Reprendre',
              'Remplacer le projet actuel par cette sauvegarde',
              async () => {
                if (!confirm(`Remplacer le projet actuel par la sauvegarde du ${b.date} ? (Le projet actuel est d’abord sauvegardé dans le tableur.)`)) return;
                this.backupStatus.textContent = 'Reprise de la sauvegarde…';
                this.backupStatus.textContent = await this.deps.restoreBackup(b.id);
              },
              'mini',
              'cloud-download',
            ),
          ),
        ),
      );
    } catch (err) {
      this.backupStatus.textContent = `Lecture impossible : ${err instanceof Error ? err.message : String(err)} (« Tester la liaison » pour savoir pourquoi).`;
    }
  }
}
