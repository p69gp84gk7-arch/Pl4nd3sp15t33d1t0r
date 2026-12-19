/**
 * Rubrique « Orientation » du panneau : les parcours d'orientation posés sur
 * le plan des pistes (pastilles numérotées), leur ordre, leur longueur, et la
 * fiche du parcours à imprimer.
 *
 * C'est aussi elle qui numérote chaque balise posée avec l'outil « Balise ».
 */
import type { Editor, Tool } from '../editor/editor';
import type { EditableFeature, PlanStore } from '../editor/store';
import type { PlanMap } from '../map/planMap';
import { button, el } from '../ui/dom';
import { icon } from '../ui/glyphs';
import {
  type Course,
  type CourseStyle,
  DEFAULT_STYLE,
  courseLengths,
  courseOf,
  coursesOf,
  courseSequence,
  DEFAULT_COURSE,
  formatDistance,
  freeColor,
  freeName,
  moveTo,
  nextNumber,
  type OrientPoint,
  renumber,
} from './course';
import { courseSheetHtml } from './sheet';

const CURRENT_KEY = 'plan-des-pistes:parcours';
const ONLY_KEY = 'plan-des-pistes:parcours-seul';
const HEX = /^#[0-9a-f]{6}$/i;

export class OrientSection {
  readonly root: HTMLElement;
  /** Parcours créés mais encore sans balise. */
  private pending: { name: string; color: string; style: CourseStyle }[] = [];
  private current: string;
  /** N'afficher que le parcours choisi sur la carte (pour l'imprimer seul). */
  private onlyCurrent = localStorage.getItem(ONLY_KEY) === '1';
  /** Le bloc « Apparence » reste ouvert d'un affichage à l'autre. */
  private styleOpen = false;
  private body = el('div', { class: 'orient-body' });
  /** Prévient l'application que l'aide de l'outil doit changer. */
  onHint?: (text: string) => void;

  constructor(
    private store: PlanStore,
    private editor: Editor,
    private planMap: PlanMap,
  ) {
    this.current = localStorage.getItem(CURRENT_KEY) || DEFAULT_COURSE;
    planMap.dataFilter = (fc) =>
      this.onlyCurrent
        ? { ...fc, features: fc.features.filter((f) => f.properties.layer !== 'orienteering' || courseOf(f.properties) === this.current) }
        : fc;
    this.root = el(
      'section',
      { class: 'orient-section' },
      el('h2', {}, "Parcours d'orientation"),
      el(
        'p',
        { class: 'hint' },
        'Posez des pastilles numérotées sur le plan des pistes : choisissez « Poser les balises », puis touchez la carte à chaque emplacement. ' +
          'Pour imprimer la carte du parcours, passez par « Vue › Composer le plan ».',
      ),
      this.body,
    );
    store.onChange(() => {
      this.render();
      this.refreshHint();
    });
    planMap.onLegendChange(() => this.render());
    this.render();
  }

  // ---------- Données ----------

  private features(): EditableFeature[] {
    return this.store.toCollection().features as EditableFeature[];
  }

  courses(): Course[] {
    const list = coursesOf(this.features());
    for (const p of this.pending) if (!list.some((c) => c.name === p.name)) list.push({ name: p.name, color: p.color, style: p.style, controls: [] });
    if (!list.some((c) => c.name === this.current)) list.push({ name: this.current, color: freeColor(list), style: { ...DEFAULT_STYLE }, controls: [] });
    return list;
  }

  private course(name = this.current): Course {
    return this.courses().find((c) => c.name === name) ?? { name, color: freeColor([]), style: { ...DEFAULT_STYLE }, controls: [] };
  }

  private setCurrent(name: string): void {
    this.current = name;
    localStorage.setItem(CURRENT_KEY, name);
    if (this.onlyCurrent) this.editor.render();
    this.render();
    this.refreshHint();
  }

  /**
   * Complète un objet posé avec l'outil « Balise », « Départ » ou « Arrivée » :
   * parcours, couleur et numéro suivant. Un second départ (ou une seconde
   * arrivée) du même parcours déplace le premier au lieu d'en ajouter un.
   */
  prepare(f: EditableFeature): EditableFeature | null {
    if (f.properties.layer !== 'orienteering') return f;
    const course = this.course();
    const p = { ...f.properties, course: course.name, color: course.color, ...course.style };
    if (p.kind === 'start' || p.kind === 'finish') {
      const existing = p.kind === 'start' ? course.start : course.finish;
      if (existing) {
        this.store.update(existing.id, { geometry: f.geometry });
        return null;
      }
      return { ...f, properties: p };
    }
    p.kind = 'control';
    p.num = nextNumber(this.features(), course.name);
    this.pending = this.pending.filter((x) => x.name !== course.name);
    return { ...f, properties: p };
  }

  /** Aide de l'outil, avec le numéro de la prochaine balise. */
  hintFor(tool: Tool): string | undefined {
    if (tool.layer !== 'orienteering') return undefined;
    const name = this.current;
    if (tool.fixedKind === 'start') return `Départ du « ${name} » — touchez la carte pour placer le triangle de départ.`;
    if (tool.fixedKind === 'finish') return `Arrivée du « ${name} » — touchez la carte pour placer le double rond d’arrivée.`;
    const n = nextNumber(this.features(), name);
    return `Balise ${n} du « ${name} » — touchez la carte pour la poser ; la suivante prendra le numéro ${n + 1}. Échap ou « Sélection » pour arrêter.`;
  }

  private refreshHint(): void {
    const h = this.hintFor(this.editor.tool);
    if (h) this.onHint?.(h);
  }

  /** Change des numéros d'un coup (un seul « annuler »). */
  private applyNumbers(numbers: Map<string, number>): void {
    const list: { id: string; after: EditableFeature }[] = [];
    for (const [id, num] of numbers) {
      const f = this.store.get(id);
      if (f) list.push({ id, after: { ...f, properties: { ...f.properties, num } } });
    }
    if (list.length) this.store.batch(list);
  }

  /** Modifie tous les objets d'un parcours d'un coup (nom, couleur). */
  private updateCourse(name: string, change: { course?: string; color?: string } & Partial<CourseStyle>): void {
    const list: { id: string; after: EditableFeature }[] = [];
    for (const f of this.features()) {
      if (f.properties.layer !== 'orienteering' || courseOf(f.properties) !== name) continue;
      const g = this.store.get(f.properties.id);
      if (g) list.push({ id: g.properties.id, after: { ...g, properties: { ...g.properties, ...change } } });
    }
    if (list.length) this.store.batch(list);
  }

  /** Numéro d'une balise changé dans sa fiche : elle prend cette place, les autres se décalent. */
  setNumber(id: string, n: number): void {
    const f = this.store.get(id);
    if (!f || !Number.isFinite(n)) return;
    this.applyNumbers(moveTo(this.course(courseOf(f.properties)), id, n));
  }

  /** Une balise change de parcours : elle prend sa couleur et le numéro suivant. */
  moveToCourse(id: string, name: string): void {
    const f = this.store.get(id);
    if (!f || courseOf(f.properties) === name) return;
    const target = this.course(name);
    const num = f.properties.kind === 'control' ? nextNumber(this.features(), name) : undefined;
    this.store.update(id, { properties: { course: name, color: target.color, ...target.style, num } });
  }

  /** Change l'apparence de tout un parcours (un seul « annuler »). */
  setStyle(name: string, change: Partial<CourseStyle>): void {
    const pend = this.pending.find((p) => p.name === name);
    if (pend) pend.style = { ...pend.style, ...change };
    this.updateCourse(name, change);
    this.render();
  }

  setColor(name: string, color: string): void {
    if (!HEX.test(color)) return;
    const pend = this.pending.find((p) => p.name === name);
    if (pend) pend.color = color.toLowerCase();
    this.updateCourse(name, { color: color.toLowerCase() });
    this.render();
  }

  /** Lignes de la légende imprimée : chaque parcours affiché, puis départ et arrivée. */
  legendEntries(): { label: string; color?: string; icon?: string; dashed?: boolean }[] {
    const shown = coursesOf(this.features()).filter((c) => !this.onlyCurrent || c.name === this.current);
    const visible = (kind: string) => this.planMap.isKindVisible('orienteering', kind);
    const out: { label: string; color?: string; icon?: string; dashed?: boolean }[] = [];
    if (visible('control'))
      for (const c of shown) if (c.controls.length) out.push({ label: `${c.name} : balises numérotées`, color: c.color, icon: '1' });
    const start = shown.find((c) => c.start);
    const finish = shown.find((c) => c.finish);
    if (start && visible('start')) out.push({ label: 'Départ', color: start.color, icon: 'i:triangle' });
    if (finish && visible('finish')) out.push({ label: 'Arrivée', color: finish.color, icon: 'i:circle' });
    return out;
  }

  // ---------- Fiche d'un objet ----------

  /** Champs ajoutés à la fiche d'une balise : parcours, numéro, couleur. */
  inspectorFields(id: string, field: (label: string, control: HTMLElement) => HTMLElement): HTMLElement[] {
    const f = this.store.get(id);
    if (!f || f.properties.layer !== 'orienteering') return [];
    const p = f.properties;
    const name = courseOf(p);
    const out: HTMLElement[] = [];

    const sel = el('select');
    for (const c of this.courses()) sel.append(new Option(c.name, c.name));
    sel.value = name;
    sel.addEventListener('change', () => this.moveToCourse(id, sel.value));
    out.push(field('Parcours', sel));

    if (p.kind === 'control') {
      const course = this.course(name);
      const num = el('input', { type: 'number', min: '1', max: String(Math.max(1, course.controls.length)), step: '1' });
      num.value = p.num === undefined ? '' : String(p.num);
      num.addEventListener('change', () => this.setNumber(id, Number.parseInt(num.value, 10)));
      out.push(field('Numéro (les autres balises se décalent)', num));
    }

    const color = el('input', { type: 'color' });
    color.value = this.course(name).color;
    color.addEventListener('change', () => this.setColor(name, color.value));
    out.push(field('Couleur du parcours', color));
    return out;
  }

  // ---------- Affichage ----------

  render(): void {
    const courses = this.courses();
    const course = courses.find((c) => c.name === this.current) ?? courses[0];

    // Choix du parcours, nouveau parcours.
    const sel = el('select', { 'aria-label': 'Parcours affiché' });
    for (const c of courses) sel.append(new Option(`${c.name} (${c.controls.length} balise${c.controls.length > 1 ? 's' : ''})`, c.name));
    sel.value = course.name;
    sel.addEventListener('change', () => this.setCurrent(sel.value));
    const add = button('Nouveau', 'Créer un autre parcours (autre couleur)', () => {
      const name = freeName(this.courses().map((c) => c.name));
      this.pending.push({ name, color: freeColor(this.courses()), style: { ...DEFAULT_STYLE } });
      this.setCurrent(name);
    }, '', 'plus');

    // Nom et couleur.
    const nameInput = el('input', { type: 'text', 'aria-label': 'Nom du parcours' });
    nameInput.value = course.name;
    nameInput.addEventListener('change', () => this.rename(course.name, nameInput.value));
    const color = el('input', { type: 'color', 'aria-label': 'Couleur du parcours', title: 'Couleur du parcours' });
    color.value = course.color;
    color.addEventListener('change', () => this.setColor(course.name, color.value));

    // Poser.
    const place = (toolId: string) => () => {
      this.editor.setTool(toolId);
      this.refreshHint();
    };
    const tools = el(
      'div',
      { class: 'buttons wrap' },
      button('Poser les balises', 'Touchez la carte à chaque emplacement : 1, 2, 3…', place('orient'), 'primary', 'compass'),
      button('Départ', 'Placer le départ (triangle)', place('orient-start'), '', 'triangle'),
      button('Arrivée', "Placer l'arrivée (double rond)", place('orient-finish'), '', 'circle'),
    );

    // Liste dans l'ordre du parcours.
    const list = el('ol', { class: 'orient-list' });
    const seq = courseSequence(course);
    const { legs, total } = courseLengths(course);
    seq.forEach((pt, i) => list.append(this.row(course, pt, i > 0 ? legs[i - 1] : undefined)));
    if (seq.length === 0) list.append(el('li', { class: 'orient-empty' }, 'Aucune balise pour l’instant.'));

    const gaps = renumber(course).size > 0;
    const summary = el(
      'p',
      { class: 'status' },
      `${course.controls.length} balise${course.controls.length > 1 ? 's' : ''}` +
        (seq.length > 1 ? ` — ${formatDistance(total)} à vol d’oiseau` : '') +
        (course.start ? '' : ' — pas encore de départ') +
        (course.finish ? '' : ' — pas encore d’arrivée'),
    );
    const warn = gaps ? el('p', { class: 'orient-warn' }, 'Des numéros manquent ou se répètent : « Renuméroter » les remet à la suite (1, 2, 3…).') : null;

    const legOn = this.planMap.isKindVisible('orienteering', 'leg');
    const legBox = el('input', { type: 'checkbox' });
    legBox.checked = legOn;
    legBox.addEventListener('change', () => this.planMap.setKindVisible('orienteering', 'leg', legBox.checked));

    const onlyBox = el('input', { type: 'checkbox' });
    onlyBox.checked = this.onlyCurrent;
    onlyBox.addEventListener('change', () => {
      this.onlyCurrent = onlyBox.checked;
      localStorage.setItem(ONLY_KEY, onlyBox.checked ? '1' : '0');
      this.editor.render();
    });

    const actions = el(
      'div',
      { class: 'buttons wrap' },
      button('Renuméroter', 'Remettre les numéros à la suite : 1, 2, 3…', () => this.applyNumbers(renumber(this.course(course.name))), '', 'list-ordered'),
      button('Fiche du parcours', 'Tableau à imprimer : numéros, descriptions, distances et positions', () => this.printSheet(course.name), '', 'printer'),
      button('Supprimer', 'Supprimer ce parcours : toutes ses balises, son départ et son arrivée', () => this.removeCourse(course.name), 'danger', 'trash'),
    );

    this.body.replaceChildren(
      el('div', { class: 'orient-pick' }, sel, add),
      el('div', { class: 'orient-name' }, nameInput, color),
      this.styleBox(course),
      tools,
      list,
      summary,
      ...(warn ? [warn] : []),
      el('label', { class: 'check' }, legBox, ' Relier les balises par un trait (départ → 1 → 2 … → arrivée)'),
      el('label', { class: 'check' }, onlyBox, ' Montrer seulement ce parcours sur la carte (pour l’imprimer seul)'),
      actions,
    );
  }

  /** Réglages d'apparence du parcours : taille, forme, couleur des numéros, trait. */
  private styleBox(course: Course): HTMLElement {
    const st = course.style;
    const slider = (label: string, value: number, min: number, max: number, key: 'markScale' | 'legWidth') => {
      const input = el('input', { type: 'range', min: String(min), max: String(max), step: '0.1' });
      input.value = String(value);
      const out = el('span', { class: 'orient-val' }, `${Math.round(value * 100)} %`);
      input.addEventListener('input', () => (out.textContent = `${Math.round(Number(input.value) * 100)} %`));
      input.addEventListener('change', () => this.setStyle(course.name, { [key]: Number(input.value) }));
      return el('label', { class: 'orient-row' }, el('span', {}, label), input, out);
    };
    const choice = <T extends string>(label: string, value: T, options: [T, string][], apply: (v: T) => void) => {
      const sel = el('select');
      for (const [v, text] of options) sel.append(new Option(text, v));
      sel.value = value;
      sel.addEventListener('change', () => apply(sel.value as T));
      return el('label', { class: 'orient-row' }, el('span', {}, label), sel);
    };
    const numColor = st.numColor === '#ffffff' ? 'white' : st.numColor === '#000000' ? 'black' : 'custom';
    const numPicker = el('input', { type: 'color', title: 'Couleur des numéros', 'aria-label': 'Couleur des numéros' });
    numPicker.value = st.numColor;
    numPicker.addEventListener('change', () => this.setStyle(course.name, { numColor: numPicker.value.toLowerCase() }));
    const numRow = choice('Couleur des numéros', numColor, [['white', 'Blanc'], ['black', 'Noir'], ['custom', 'Autre (à droite)']], (v) => {
      if (v === 'custom') numPicker.click();
      else this.setStyle(course.name, { numColor: v === 'white' ? '#ffffff' : '#000000' });
    });
    numRow.append(numPicker);
    const details = el(
      'details',
      { class: 'orient-style' },
      el('summary', {}, 'Apparence : taille, forme, trait'),
      slider('Taille des pastilles', st.markScale, 0.4, 3, 'markScale'),
      choice('Forme des balises', st.markShape, [['circle', 'Rond'], ['square', 'Carré']], (v) => this.setStyle(course.name, { markShape: v })),
      numRow,
      slider('Épaisseur du trait', st.legWidth, 0.3, 4, 'legWidth'),
      choice('Style du trait', st.legDash ? 'dash' : 'solid', [['solid', 'Continu'], ['dash', 'Pointillés']], (v) =>
        this.setStyle(course.name, { legDash: v === 'dash' }),
      ),
    );
    details.open = this.styleOpen;
    details.addEventListener('toggle', () => (this.styleOpen = details.open));
    return details;
  }

  private row(course: Course, pt: OrientPoint, leg: number | undefined): HTMLElement {
    const mark = el('span', { class: `orient-mark ${pt.kind}` });
    mark.style.setProperty('--c', course.color);
    mark.style.color = course.style.numColor;
    if (pt.kind === 'control' && course.style.markShape === 'square') mark.classList.add('square');
    if (pt.kind === 'control') mark.textContent = pt.num === undefined ? '?' : String(pt.num);
    const label = pt.name ?? (pt.kind === 'start' ? 'Départ' : pt.kind === 'finish' ? 'Arrivée' : 'Sans description');
    const text = el('span', { class: pt.name ? 'orient-label' : 'orient-label muted' }, label);
    const dist = el('span', { class: 'orient-dist' }, leg === undefined ? '' : formatDistance(leg));
    const go = el('button', { type: 'button', class: 'orient-go', title: 'Voir et modifier sur la carte' }, mark, text, dist);
    go.addEventListener('click', () => this.focus(pt));
    const li = el('li', {}, go);
    if (pt.kind === 'control') {
      const i = course.controls.findIndex((c) => c.id === pt.id);
      const up = el('button', { type: 'button', class: 'icon-only mini', title: 'Avancer d’un rang', 'aria-label': 'Avancer d’un rang' }, icon('chevron-up', 14));
      const down = el('button', { type: 'button', class: 'icon-only mini', title: 'Reculer d’un rang', 'aria-label': 'Reculer d’un rang' }, icon('chevron-down', 14));
      up.disabled = i <= 0;
      down.disabled = i >= course.controls.length - 1;
      up.addEventListener('click', () => this.applyNumbers(moveTo(course, pt.id, i)));
      down.addEventListener('click', () => this.applyNumbers(moveTo(course, pt.id, i + 2)));
      li.append(up, down);
    }
    return li;
  }

  /** Montre l'objet sur la carte et ouvre sa fiche. */
  private focus(pt: OrientPoint): void {
    this.editor.setTool('select');
    const map = this.planMap.map;
    map.easeTo({ center: pt.coord as [number, number], zoom: Math.max(map.getZoom(), 15.5), duration: 600 });
    this.editor.select(pt.id);
  }

  private rename(from: string, raw: string): void {
    const to = raw.trim();
    if (!to || to === from) return this.render();
    if (this.courses().some((c) => c.name === to)) {
      this.onHint?.(`Un parcours s’appelle déjà « ${to} ».`);
      return this.render();
    }
    const pend = this.pending.find((p) => p.name === from);
    if (pend) pend.name = to;
    this.current = to;
    localStorage.setItem(CURRENT_KEY, to);
    this.updateCourse(from, { course: to });
    this.render();
  }

  private removeCourse(name: string): void {
    const ids = this.features()
      .filter((f) => f.properties.layer === 'orienteering' && courseOf(f.properties) === name)
      .map((f) => f.properties.id);
    if (ids.length && !confirm(`Supprimer les ${ids.length} objets du « ${name} » ? (« Annuler » en haut à droite les fait revenir.)`)) return;
    this.pending = this.pending.filter((p) => p.name !== name);
    if (ids.length) {
      this.editor.select(undefined);
      this.store.batch(ids.map((id) => ({ id, after: null })));
    }
    const rest = this.courses().filter((c) => c.name !== name);
    this.setCurrent(rest[0]?.name ?? DEFAULT_COURSE);
  }

  /** Ouvre la fiche du parcours dans une nouvelle page, prête à imprimer (ou la télécharge). */
  private printSheet(name: string): void {
    const html = courseSheetHtml(this.course(name));
    const w = window.open('', '_blank');
    if (w) {
      w.document.open();
      w.document.write(html);
      w.document.close();
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    a.download = `parcours-${name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}.html`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
}
