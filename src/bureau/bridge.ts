/**
 * Le lien avec la version Windows (.exe, dossier « bureau/ » du dépôt). Elle ouvre ce même site
 * dans sa propre fenêtre et lui ajoute une chose qu'un navigateur ne permet pas : écrire des
 * fichiers de sauvegarde dans « Documents\Plan des Pistes ». Dans un navigateur : `undefined`.
 */
export interface SaveResult {
  ok: boolean;
  /** Le fichier est ouvert dans un autre programme (Excel) : à refaire plus tard. */
  busy?: boolean;
  error?: string;
}

export interface Bureau {
  version: string;
  /** Le dossier des sauvegardes, à montrer. */
  folder(): Promise<string>;
  openFolder(): Promise<void>;
  /** Enregistre un fichier (.csv ou .json) dans le dossier des sauvegardes. */
  save(name: string, content: string): Promise<SaveResult>;
  read(name: string): Promise<Uint8Array | undefined>;
  list(): Promise<string[]>;
  /** À faire avant que la fenêtre se ferme (elle attend, quelques secondes au plus). */
  onClosing(fn: () => Promise<void>): void;
}

export const bureau = (): Bureau | undefined => (globalThis as { planDesPistesBureau?: Bureau }).planDesPistesBureau;

/** Où télécharger la version Windows. */
export const EXE_URL = 'https://github.com/p69gp84gk7-arch/Pl4nd3sp15t33d1t0r/releases/latest/download/Plan-des-Pistes-Installation.exe';

/** Un ordinateur Windows, dans un navigateur : on peut lui proposer la version .exe. */
export const mayInstallExe = (): boolean => !bureau() && /Windows NT/.test(navigator.userAgent);
