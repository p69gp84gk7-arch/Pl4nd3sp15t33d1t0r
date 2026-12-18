/**
 * Fenêtre d'import d'un fichier KMZ / KML / GPX / GeoJSON : montre ce que
 * contient le fichier et laisse choisir où ranger les lignes, points et zones.
 */
import type { EditableFeature } from '../editor/store';
import type { Shape } from '../editor/schema';
import { guessTarget, IMPORT_CHOICES, readGeoFile, toPlanFeatures, type ImportedItem } from '../editor/importGeo';
import { SCHEMA } from '../editor/schema';

const SHAPE_LABELS: Record<Shape, [string, string]> = {
  line: ['ligne', 'lignes'],
  point: ['point', 'points'],
  area: ['zone', 'zones'],
};

/** Résumé « 3 pistes rouges, 2 télésièges… » de ce que donnerait « Deviner ». */
export function guessSummary(items: ImportedItem[]): string {
  const counts = new Map<string, number>();
  for (const it of items) {
    const t = guessTarget(it);
    const kind = SCHEMA[t.layer].kinds.find((k) => k.kind === t.kind)?.label ?? t.kind;
    const label = t.layer === 'pistes' ? `Piste ${kind.toLowerCase()}` : kind;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, n]) => `${n} × ${label}`)
    .join(', ');
}

/**
 * Lit le fichier, ouvre la fenêtre et renvoie les objets à ajouter
 * (ou null si l'utilisateur annule). Les erreurs de lecture sont levées.
 */
export async function askImport(file: File): Promise<EditableFeature[] | null> {
  const items = await readGeoFile(file);
  const byShape = (shape: Shape) => items.filter((i) => i.shape === shape);

  const dialog = document.createElement('dialog');
  dialog.className = 'import-dialog';
  const title = document.createElement('h2');
  title.textContent = `Importer « ${file.name} »`;
  dialog.append(title);

  const selects = new Map<Shape, HTMLSelectElement>();
  for (const shape of ['line', 'point', 'area'] as Shape[]) {
    const list = byShape(shape);
    if (list.length === 0) continue;
    const [one, many] = SHAPE_LABELS[shape];
    const row = document.createElement('label');
    row.className = 'import-row';
    const head = document.createElement('strong');
    head.textContent = `${list.length} ${list.length > 1 ? many : one}`;
    const select = document.createElement('select');
    for (const c of IMPORT_CHOICES[shape]) select.append(new Option(c.label, c.value));
    const hint = document.createElement('small');
    const refresh = () => {
      hint.textContent = select.value === 'guess' ? guessSummary(list) : '';
    };
    select.addEventListener('change', refresh);
    refresh();
    row.append(head, select, hint);
    dialog.append(row);
    selects.set(shape, select);
  }

  const note = document.createElement('p');
  note.className = 'hint';
  note.textContent =
    'Les objets importés s’ajoutent au plan comme des objets dessinés : vous pourrez ensuite changer leur type ou leur couleur en cliquant dessus.';
  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Annuler';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'primary';
  ok.textContent = 'Importer';
  buttons.append(cancel, ok);
  dialog.append(note, buttons);
  document.body.append(dialog);

  return new Promise((resolve) => {
    const close = (result: EditableFeature[] | null) => {
      dialog.close();
      dialog.remove();
      resolve(result);
    };
    cancel.addEventListener('click', () => close(null));
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      close(null);
    });
    ok.addEventListener('click', () => {
      const choices: Record<Shape, string> = {
        line: selects.get('line')?.value ?? 'skip',
        point: selects.get('point')?.value ?? 'skip',
        area: selects.get('area')?.value ?? 'skip',
      };
      close(toPlanFeatures(items, choices));
    });
    dialog.showModal();
  });
}
