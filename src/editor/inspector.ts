/**
 * La fiche d'un objet sélectionné : catégorie, type, nom, numéro, altitude,
 * et les boutons pour modifier sa forme ou le supprimer.
 */
import { EQUIPMENT, NETWORK_KINDS } from '../osm/categories';
import type { PlanLayerId } from '../osm/convert';
import type { Editor } from './editor';
import { kindsFor, layersForShape, SCHEMA, shapeOf } from './schema';
import type { EditableProperties, PlanStore } from './store';

const FIELD_LABELS = {
  name: 'Nom',
  ref: 'Numéro',
  ele: 'Altitude (m)',
  height: 'Hauteur en 3D (m)',
  note: 'Remarque',
} as const;

export class Inspector {
  readonly root: HTMLElement;

  constructor(
    parent: HTMLElement,
    private store: PlanStore,
    private editor: Editor,
  ) {
    this.root = document.createElement('aside');
    this.root.className = 'inspector';
    this.root.hidden = true;
    this.root.setAttribute('aria-label', "Fiche de l'objet");
    parent.append(this.root);
  }

  /** Affiche la fiche de l'objet sélectionné (ou la cache). */
  render(): void {
    const id = this.editor.selectedId;
    const f = id ? this.store.get(id) : undefined;
    this.root.replaceChildren();
    this.root.hidden = !f;
    if (!f || !id) return;
    const p = f.properties as EditableProperties;
    const shape = shapeOf(f.geometry.type);

    const title = document.createElement('h2');
    title.textContent = p.name || SCHEMA[p.layer].label;
    this.root.append(title);

    if (this.editor.shapeEditId === id) {
      const help = document.createElement('p');
      help.className = 'inspector-help';
      help.textContent =
        shape === 'point'
          ? 'Faites glisser le point pour le déplacer.'
          : 'Faites glisser les points pour déformer. Touchez un point pour ouvrir ses outils : supprimer, ajouter, prolonger le tracé ou le couper en deux. Les petits points au milieu ajoutent aussi un point.';
      this.root.append(
        help,
        this.actions([
          ['✔ Valider la forme', 'primary', () => this.editor.validateShapeEdit()],
          ['Annuler', '', () => this.editor.cancelShapeEdit()],
        ]),
      );
      return;
    }

    // Catégorie (calque) : seulement celles qui acceptent cette forme.
    const layerSel = document.createElement('select');
    for (const l of layersForShape(shape)) layerSel.append(new Option(SCHEMA[l].label, l));
    layerSel.value = p.layer;
    layerSel.addEventListener('change', () => {
      const layer = layerSel.value as PlanLayerId;
      const kind = kindsFor(layer, shape)[0]?.kind ?? p.kind;
      this.store.update(id, { properties: { layer, kind } });
    });
    this.root.append(this.field('Catégorie', layerSel));

    // Type (couleur de piste, type de remontée, catégorie de service…).
    const kinds = kindsFor(p.layer, shape);
    if (kinds.length > 1 || !kinds.some((k) => k.kind === p.kind)) {
      const kindSel = document.createElement('select');
      for (const k of kinds) kindSel.append(new Option(k.label, k.kind));
      if (!kinds.some((k) => k.kind === p.kind)) kindSel.append(new Option(`${p.kind} (OpenStreetMap)`, p.kind));
      kindSel.value = p.kind;
      kindSel.addEventListener('change', () => {
        this.editor.rememberKind(p.layer, shape, kindSel.value);
        this.store.update(id, { properties: { kind: kindSel.value } });
      });
      this.root.append(this.field('Type', kindSel));
    }

    for (const key of SCHEMA[p.layer].fields) {
      if (key === 'note') {
        const area = document.createElement('textarea');
        area.rows = 2;
        area.value = p.note ?? '';
        area.placeholder = p.layer === 'fun' ? 'Texte de la pastille (ex. : ouvert de 10 h à 16 h)' : '';
        area.addEventListener('change', () => {
          const v = area.value.trim();
          this.store.update(id, { properties: { note: v === '' ? undefined : v } });
        });
        this.root.append(this.field(FIELD_LABELS.note, area));
        continue;
      }
      const input = document.createElement('input');
      input.type = key === 'ele' || key === 'height' ? 'number' : 'text';
      if (key === 'height') {
        input.min = '0';
        input.step = '0.5';
        input.placeholder = 'automatique';
      }
      input.value = p[key] === undefined ? '' : String(p[key]);
      input.addEventListener('change', () => {
        const v = input.value.trim();
        if (key === 'height') {
          const n = Number.parseFloat(v.replace(',', '.'));
          this.store.update(id, { properties: { height: v === '' || !Number.isFinite(n) ? undefined : n } });
        } else {
          this.store.update(id, { properties: { [key]: v === '' ? undefined : v } });
        }
      });
      const label = key === 'height' && p.layer === 'lifts' ? 'Hauteur des pylônes en 3D (m)' : FIELD_LABELS[key];
      this.root.append(this.field(label, input));
    }

    // Réseaux techniques : couleur propre à chaque ligne (ex. un réseau par secteur).
    if (p.layer === 'equipment' && (NETWORK_KINDS as readonly string[]).includes(p.kind)) {
      const color = document.createElement('input');
      color.type = 'color';
      color.value = p.color ?? EQUIPMENT[p.kind as keyof typeof EQUIPMENT].color;
      color.addEventListener('change', () => this.store.update(id, { properties: { color: color.value } }));
      this.root.append(this.field('Couleur', color));
    }

    const origin = document.createElement('p');
    origin.className = 'inspector-origin';
    if (p.source === 'osm' && p.osmId) {
      origin.append(p.edited ? 'OpenStreetMap, modifié ici — ' : 'OpenStreetMap — ');
      const a = document.createElement('a');
      a.href = `https://www.openstreetmap.org/${p.osmId}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'voir l’original';
      origin.append(a);
    } else {
      origin.textContent = 'Dessiné dans l’éditeur';
    }

    if (shape === 'point') {
      const tip = document.createElement('p');
      tip.className = 'inspector-help';
      tip.textContent = 'Pour le déplacer : faites-le glisser directement sur la carte.';
      this.root.append(tip);
    }
    const canEdit = this.editor.canEditShape(id);
    const editBtn: [string, string, () => void] = ['✎ Modifier la forme', '', () => this.editor.startShapeEdit()];
    const actions = this.actions([
      editBtn,
      ['🗑 Supprimer', 'danger', () => this.editor.deleteSelected()],
      ['Fermer', '', () => this.editor.select(undefined)],
    ]);
    if (!canEdit) {
      const b = actions.querySelector('button');
      if (b) {
        b.disabled = true;
        b.title = 'Forme en plusieurs morceaux : modification point par point impossible';
      }
    }
    this.root.append(origin, actions);
  }

  private field(label: string, control: HTMLElement): HTMLElement {
    const l = document.createElement('label');
    l.className = 'inspector-field';
    const span = document.createElement('span');
    span.textContent = label;
    l.append(span, control);
    return l;
  }

  private actions(list: [string, string, () => void][]): HTMLElement {
    const div = document.createElement('div');
    div.className = 'inspector-actions';
    for (const [label, cls, fn] of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (cls) b.className = cls;
      b.addEventListener('click', fn);
      div.append(b);
    }
    return div;
  }
}
