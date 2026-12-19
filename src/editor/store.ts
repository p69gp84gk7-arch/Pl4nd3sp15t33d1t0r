/**
 * La liste des objets du plan, modifiable, avec « annuler / rétablir ».
 *
 * Chaque objet a un identifiant stable (`properties.id`) :
 * - `osm:<type>/<numéro>:<calque>` pour un objet venu d'OpenStreetMap ;
 * - `user:<aléatoire>` pour un objet dessiné dans l'éditeur.
 */
import type { PlanCollection, PlanFeature, PlanProperties } from '../osm/convert';

export type EditableProperties = PlanProperties & {
  id: string;
  /** D'où vient l'objet. */
  source: 'osm' | 'user';
  /** true si un objet OpenStreetMap a été modifié dans l'éditeur. */
  edited?: boolean;
};
export type EditableFeature = PlanFeature & { properties: EditableProperties };

/** Une modification : l'objet avant et après (null = n'existait pas / supprimé). */
interface Change {
  id: string;
  before: EditableFeature | null;
  after: EditableFeature | null;
}

type Listener = () => void;

const clone = <T>(v: T): T => structuredClone(v);

export function newUserId(): string {
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `user:${rnd}`;
}

/** Donne un identifiant stable à chaque objet venu d'OpenStreetMap. */
export function withOsmIds(fc: PlanCollection): EditableFeature[] {
  const seen = new Map<string, number>();
  return fc.features.map((f) => {
    const base = `osm:${f.properties.osmId ?? 'sans-id'}:${f.properties.layer}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const id = n === 0 ? base : `${base}:${n}`;
    return { ...f, properties: { ...f.properties, id, source: 'osm' } } as EditableFeature;
  });
}

/** Anciens projets : le ski de randonnée était rangé avec « Fond, raquettes… », il est désormais une piste. */
function upgrade(f: EditableFeature): EditableFeature {
  if (f.properties.layer === 'activities' && f.properties.kind === 'skitour') {
    f.properties.layer = 'pistes';
    f.properties.kind = 'rando';
  }
  return f;
}

export class PlanStore {
  private features = new Map<string, EditableFeature>();
  /** Objets OpenStreetMap supprimés par l'utilisateur (à ne pas faire revenir). */
  private deletedOsm = new Set<string>();
  private undoStack: Change[][] = [];
  private redoStack: Change[][] = [];
  private listeners = new Set<Listener>();
  private editListeners = new Set<(changes: { before: EditableFeature | null; after: EditableFeature | null }[]) => void>();

  onChange(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /**
   * Prévient de chaque modification faite par l'utilisateur (y compris « annuler » / « rétablir »),
   * avec l'objet avant et après. Sert au registre des pistes.
   */
  onEdit(fn: (changes: { before: EditableFeature | null; after: EditableFeature | null }[]) => void): void {
    this.editListeners.add(fn);
  }

  private emitEdit(changes: Change[], backward = false): void {
    const list = changes.map((c) => (backward ? { before: c.after, after: c.before } : { before: c.before, after: c.after }));
    for (const fn of this.editListeners) fn(list);
  }

  get(id: string): EditableFeature | undefined {
    const f = this.features.get(id);
    return f ? clone(f) : undefined;
  }

  get size(): number {
    return this.features.size;
  }

  /** Tous les objets, sauf ceux dont l'identifiant est dans `exclude`. */
  toCollection(exclude?: Set<string>): PlanCollection {
    const features: PlanFeature[] = [];
    for (const [id, f] of this.features) if (!exclude?.has(id)) features.push(f);
    return { type: 'FeatureCollection', features };
  }

  /** Remplace tout le contenu (ouverture d'un projet). Vide l'historique. */
  reset(features: EditableFeature[], deletedOsm: string[] = []): void {
    this.features = new Map(features.map((f) => [f.properties.id, upgrade(clone(f))]));
    this.deletedOsm = new Set(deletedOsm);
    this.undoStack = [];
    this.redoStack = [];
    this.emit();
  }

  /**
   * Intègre une nouvelle version des données OpenStreetMap sans perdre le travail :
   * les objets dessinés ou modifiés sont gardés, les objets supprimés ne reviennent pas.
   */
  mergeOsm(osm: EditableFeature[]): void {
    const next = new Map<string, EditableFeature>();
    for (const [id, f] of this.features) {
      if (f.properties.source === 'user' || f.properties.edited) next.set(id, f);
    }
    for (const f of osm) {
      const id = f.properties.id;
      if (!next.has(id) && !this.deletedOsm.has(id)) next.set(id, clone(f));
    }
    this.features = next;
    this.undoStack = [];
    this.redoStack = [];
    this.emit();
  }

  private apply(changes: Change[], direction: 'forward' | 'backward'): void {
    const list = direction === 'forward' ? changes : [...changes].reverse();
    for (const c of list) {
      const target = direction === 'forward' ? c.after : c.before;
      if (target) {
        this.features.set(c.id, clone(target));
        this.deletedOsm.delete(c.id);
      } else {
        this.features.delete(c.id);
        if (c.id.startsWith('osm:')) this.deletedOsm.add(c.id);
      }
    }
  }

  private commit(changes: Change[]): void {
    if (changes.length === 0) return;
    this.apply(changes, 'forward');
    this.undoStack.push(changes);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.emit();
    this.emitEdit(changes);
  }

  add(feature: EditableFeature): void {
    this.commit([{ id: feature.properties.id, before: null, after: clone(feature) }]);
  }

  update(id: string, change: { properties?: Partial<EditableProperties>; geometry?: EditableFeature['geometry'] }): void {
    const before = this.features.get(id);
    if (!before) return;
    const after = clone(before);
    if (change.properties) Object.assign(after.properties, change.properties, { id });
    if (change.geometry) after.geometry = clone(change.geometry);
    // Rien n'a changé (ex. même nom saisi deux fois) : on n'encombre pas l'historique.
    if (JSON.stringify(after) === JSON.stringify(before)) return;
    if (after.properties.source === 'osm') after.properties.edited = true;
    this.commit([{ id, before: clone(before), after }]);
  }

  /** Ajoute plusieurs objets d'un coup (import de fichier) : un seul « annuler » les retire tous. */
  addMany(features: EditableFeature[]): void {
    this.commit(features.map((f) => ({ id: f.properties.id, before: null, after: clone(f) })));
  }

  /**
   * Plusieurs changements en une seule étape d'historique (ex. couper une piste en deux :
   * l'objet raccourci et le nouveau morceau). `after: null` supprime l'objet.
   */
  batch(list: { id: string; after: EditableFeature | null }[]): void {
    const changes: Change[] = [];
    for (const { id, after } of list) {
      const before = this.features.get(id) ?? null;
      const next = after ? clone(after) : null;
      if (next && before?.properties.source === 'osm') next.properties.edited = true;
      changes.push({ id, before: before ? clone(before) : null, after: next });
    }
    this.commit(changes);
  }

  remove(id: string): void {
    const before = this.features.get(id);
    if (!before) return;
    this.commit([{ id, before: clone(before), after: null }]);
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    const changes = this.undoStack.pop();
    if (!changes) return;
    this.apply(changes, 'backward');
    this.redoStack.push(changes);
    this.emit();
    this.emitEdit(changes, true);
  }

  redo(): void {
    const changes = this.redoStack.pop();
    if (!changes) return;
    this.apply(changes, 'forward');
    this.undoStack.push(changes);
    this.emit();
    this.emitEdit(changes);
  }

  /** Données à enregistrer dans un projet. */
  serialize(): { features: EditableFeature[]; deletedOsm: string[] } {
    return { features: [...this.features.values()].map(clone), deletedOsm: [...this.deletedOsm] };
  }
}
