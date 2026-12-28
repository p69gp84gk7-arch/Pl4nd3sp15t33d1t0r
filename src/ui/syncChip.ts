/**
 * « Hors réseau · 3 à envoyer » dans la barre du haut : ce qui est gardé sur cet appareil et pas
 * encore dans le tableur. Un appui ouvre le détail, avec les sauvegardes en fichier.
 */
import type { BackupFiles } from '../bureau/backupFiles';
import { type Bureau, EXE_URL, mayInstallExe } from '../bureau/bridge';
import { decodeCsv } from '../ops/csv';
import { button, el } from './dom';
import { icon } from './glyphs';

export interface PendingWork {
  /** Lignes du registre pas encore envoyées. */
  lines: number;
  /** Le plan a changé depuis le dernier envoi. */
  plan: boolean;
  /** Sorties du Traqueur pas encore envoyées. */
  tracks: number;
}

export const pendingCount = (p: PendingWork): number => p.lines + (p.plan ? 1 : 0) + p.tracks;

/** Au retour du réseau, l'envoi prend quelques secondes : on n'affiche rien avant ce délai. */
export const PATIENCE = 20_000;

/** Texte de la pastille ; undefined quand tout va bien. */
export function chipText(p: PendingWork, linked: boolean, waiting: number): string | undefined {
  const n = pendingCount(p);
  if (!linked) return n ? `Hors réseau · ${n} à envoyer` : 'Hors réseau';
  return n && waiting > PATIENCE ? `${n} à envoyer` : undefined;
}

export interface SyncChipDeps {
  pending(): Promise<PendingWork>;
  linked(): boolean;
  /** Essaie d'envoyer tout de suite. */
  send(): Promise<void>;
  importLog(csv: string): Promise<{ added: number; known: number; skipped: number; other: number }>;
  /** Télécharge le registre complet (dans un navigateur). */
  downloadLog(): Promise<void>;
  bureau?: Bureau;
  files?: BackupFiles;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

export class SyncChip {
  readonly element = button('', 'Sauvegarde et envoi au tableur', () => void this.open(), 'sync-chip');
  private work: PendingWork = { lines: 0, plan: false, tracks: 0 };
  private since: number | undefined;
  private timer: number | undefined;
  private render: (() => void) | undefined;

  constructor(private deps: SyncChipDeps) {
    window.addEventListener('offline', () => this.refresh());
    window.addEventListener('online', () => this.refresh());
    window.setInterval(() => this.refresh(), 15_000);
    deps.files?.onChange(() => this.render?.());
    this.draw();
  }

  /** Recompte ce qui attend (après un changement, un envoi…). */
  refresh(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(async () => {
      this.work = await this.deps.pending();
      this.since = pendingCount(this.work) ? (this.since ?? Date.now()) : undefined;
      this.draw();
      this.render?.();
    }, 200);
  }

  private draw(): void {
    const linked = this.deps.linked();
    const text = chipText(this.work, linked, this.since === undefined ? 0 : Date.now() - this.since);
    // Dans la version Windows, toujours là : c'est le chemin vers le dossier des sauvegardes.
    this.element.hidden = !text && !this.deps.bureau;
    this.element.classList.toggle('icon-only', !text);
    this.element.classList.toggle('warn', !!text);
    this.element.replaceChildren(icon(text ? (linked ? 'cloud-upload' : 'cloud-off') : 'hard-drive', 16), ...(text ? [el('span', {}, text)] : []));
  }

  /** Quelque chose attend-il d'être envoyé ? */
  get waiting(): boolean {
    return pendingCount(this.work) > 0;
  }

  async open(): Promise<void> {
    const { deps } = this;
    const dialog = el('dialog', { class: 'users-dialog sync-dialog', 'aria-label': 'Sauvegarde et envoi' });
    const state = el('p', { class: 'sync-state' });
    const list = el('ul', { class: 'sync-list' });
    const msg = el('p', { class: 'status', role: 'status' });
    const files = el('div', { class: 'sync-files' });

    const send = button(
      'Envoyer maintenant',
      'Envoyer au tableur ce qui attend sur cet appareil',
      async () => {
        send.disabled = true;
        msg.textContent = 'Envoi…';
        await deps.send();
        this.work = await deps.pending();
        this.draw();
        this.render?.();
        msg.textContent = !deps.linked() ? 'Toujours pas de réseau : tout reste gardé ici, l’envoi se fera tout seul.' : pendingCount(this.work) ? 'Tout n’est pas encore parti : nouvel essai dans une minute.' : 'Tout est envoyé.';
        send.disabled = false;
      },
      'primary',
      'cloud-upload',
    );
    const pick = el('input', { type: 'file', accept: '.csv,text/csv', hidden: '' });
    pick.addEventListener('change', async () => {
      const file = pick.files?.[0];
      pick.value = '';
      if (!file) return;
      try {
        const r = await deps.importLog(decodeCsv(new Uint8Array(await file.arrayBuffer())));
        const more = [
          ...(r.known ? [`${plural(r.known, 'ligne')} déjà là`] : []),
          ...(r.other ? [`${plural(r.other, 'ligne')} d’une autre station`] : []),
          ...(r.skipped ? [`${plural(r.skipped, 'ligne')} illisible${r.skipped > 1 ? 's' : ''}`] : []),
        ];
        msg.textContent = `${r.added ? `${plural(r.added, 'ligne')} reprise${r.added > 1 ? 's' : ''}` : 'Rien de nouveau dans ce fichier'}${more.length ? ` (${more.join(', ')})` : ''}.`;
      } catch (err) {
        msg.textContent = err instanceof Error ? err.message : String(err);
      }
      this.refresh();
    });
    const take = button('Reprendre un CSV', 'Ajouter les lignes d’un registre gardé en fichier (depuis un autre PC, une clé USB…)', () => pick.click(), '', 'folder-open');

    const folder = deps.bureau ? await deps.bureau.folder() : '';
    this.render = () => {
      const linked = deps.linked();
      const n = pendingCount(this.work);
      state.replaceChildren(
        icon(linked ? (n ? 'cloud-upload' : 'circle-check') : 'cloud-off', 18),
        el(
          'span',
          {},
          linked
            ? n
              ? 'Relié au tableur : l’envoi se fait tout seul, sous une minute.'
              : 'Relié au tableur : tout est envoyé.'
            : 'Pas de réseau. Vous pouvez continuer : tout est gardé sur cet appareil et partira tout seul dès que le réseau revient.',
        ),
      );
      state.classList.toggle('warn', !linked);
      const row = (name: string, wait: string) => el('li', { class: wait ? 'wait' : '' }, el('span', {}, name), el('strong', {}, wait || 'à jour'));
      list.replaceChildren(
        row('Registre des pistes', this.work.lines ? `${plural(this.work.lines, 'ligne')} à envoyer` : ''),
        row('Plan', this.work.plan ? 'à envoyer' : ''),
        row('Sorties', this.work.tracks ? `${plural(this.work.tracks, 'sortie')} à envoyer` : ''),
      );
      const f = deps.files;
      if (deps.bureau && f) {
        const busy = [...f.busy];
        files.replaceChildren(
          el('h3', {}, 'Fichiers sur ce PC'),
          el('p', { class: 'hint' }, 'À chaque changement, avec ou sans réseau : le registre et l’état des pistes (CSV, à ouvrir avec Excel), les sorties et le plan. La colonne « Envoyé au tableur » dit ce qui est parti.'),
          el('p', { class: 'sync-path' }, folder),
          ...(f.savedAt ? [el('p', { class: 'hint' }, `Dernier enregistrement à ${new Date(f.savedAt).toLocaleTimeString('fr-FR')}.`)] : []),
          ...(busy.length ? [el('p', { class: 'warn' }, `Ouvert dans un autre programme : ${busy.join(', ')}. Fermez-le (Excel ?) pour qu’il soit mis à jour.`)] : []),
          ...(f.error ? [el('p', { class: 'warn' }, `Enregistrement sur ce PC impossible (${f.error}). Nouvel essai dans quelques secondes.`)] : []),
          el('div', { class: 'buttons' }, button('Ouvrir le dossier', 'Ouvrir le dossier des sauvegardes', () => void deps.bureau!.openFolder(), '', 'folder-open'), take),
        );
      } else if (!files.childElementCount) {
        files.append(
          el('h3', {}, 'Garder une copie en fichier'),
          el('p', { class: 'hint' }, 'Le registre complet, à ouvrir avec Excel. Ce fichier peut être repris ici ou sur un autre appareil : les lignes manquantes sont ajoutées, puis envoyées au tableur.'),
          el('div', { class: 'buttons' }, button('Télécharger le CSV', 'Télécharger tout le registre', () => void deps.downloadLog(), '', 'download'), take),
        );
        if (mayInstallExe())
          files.append(
            el('p', { class: 'hint sync-exe' }, 'Sur ce PC, ', el('a', { href: EXE_URL }, 'la version Windows (.exe)'), ' fait ces copies toute seule, à chaque changement.'),
          );
      }
    };
    this.render();
    dialog.append(
      el('div', { class: 'users-head' }, el('h2', {}, 'Sauvegarde et envoi'), button('', 'Fermer', () => dialog.close(), 'users-close', 'x')),
      el('div', { class: 'users-body' }, state, list, el('div', { class: 'buttons' }, send), msg, files, pick),
    );
    dialog.addEventListener('close', () => {
      this.render = undefined;
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    this.refresh();
  }
}
