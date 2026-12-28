/**
 * Les fichiers de sauvegarde sur le PC. La page ne peut écrire que là, et seulement des fichiers
 * .csv ou .json : même abîmée, elle ne touche à rien d'autre sur l'ordinateur.
 */
const fs = require('node:fs/promises');
const path = require('node:path');

/** Copies du plan gardées dans « plans » (une par jour de travail). */
const KEEP = 30;
const MAX = 80 * 1024 * 1024;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** Un nom de fichier admis : « registre-….csv », « plans/plan-….json », « <utilisateur>/… ». */
function safeName(name) {
  if (typeof name !== 'string' || name.length > 160) return undefined;
  const parts = name.split('/');
  if (parts.length > 3) return undefined;
  for (const p of parts) if (!/^[\p{L}\p{N}_@-][\p{L}\p{N} ._@-]*$/u.test(p) || /[. ]$/.test(p) || RESERVED.test(p)) return undefined;
  return /\.(csv|json)$/.test(parts[parts.length - 1]) ? parts : undefined;
}

const LOCKED = new Set(['EBUSY', 'EPERM', 'EACCES']);

class Folder {
  constructor(dir) {
    this.dir = dir;
  }

  async save(name, content) {
    const parts = safeName(name);
    if (!parts || typeof content !== 'string' || content.length > MAX) return { ok: false, error: 'fichier refusé' };
    const file = path.join(this.dir, ...parts);
    const tmp = `${file}.tmp`;
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      // D'abord à côté, puis d'un coup à sa place : une coupure de courant n'abîme pas l'ancien.
      const h = await fs.open(tmp, 'w');
      try {
        await h.writeFile(content, 'utf8');
        await h.sync();
      } finally {
        await h.close();
      }
      await fs.rename(tmp, file);
      if (parts[parts.length - 2] === 'plans') await this.trim(path.dirname(file));
      return { ok: true };
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      const there = await fs.stat(file).then(() => true, () => false);
      return { ok: false, busy: there && LOCKED.has(err.code), error: err.code || String(err) };
    }
  }

  async read(name) {
    const parts = safeName(name);
    if (!parts) return undefined;
    return fs.readFile(path.join(this.dir, ...parts)).catch(() => undefined);
  }

  /** Les fichiers du dossier et de ses sous-dossiers. */
  async list(dir = '', depth = 0) {
    const out = [];
    for (const f of await fs.readdir(path.join(this.dir, dir), { withFileTypes: true }).catch(() => [])) {
      const name = dir ? `${dir}/${f.name}` : f.name;
      if (f.isDirectory() && depth < 2) out.push(...(await this.list(name, depth + 1)));
      else if (f.isFile() && safeName(name)) out.push(name);
    }
    return out;
  }

  /** Les plus anciennes copies du plan s'effacent (leur nom finit par la date). */
  async trim(dir) {
    const old = (await fs.readdir(dir)).filter((f) => /^plan-.+-\d{4}-\d\d-\d\d\.json$/.test(f)).sort((a, b) => a.slice(-15).localeCompare(b.slice(-15)));
    for (const f of old.slice(0, -KEEP)) await fs.rm(path.join(dir, f), { force: true });
  }
}

module.exports = { Folder, safeName, KEEP };
