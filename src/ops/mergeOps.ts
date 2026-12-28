/**
 * Mise d'accord de l'état des pistes entre cet appareil et le tableur, quand les deux ont changé
 * chacun de leur côté (un appareil resté sans réseau, par exemple) : on garde les changements des
 * deux. `base` est le dernier état commun ; un même détail changé des deux côtés prend la valeur
 * la plus récente.
 */
import type { OpsState, TargetState } from './status';

const text = (v: unknown) => JSON.stringify(v) ?? '';
const same = (a: unknown, b: unknown) => text(a) === text(b);
const DETAILS = ['note', 'included', 'bubble', 'at', 'extra'] as const;
const SETTINGS = ['size', 'liftSize', 'labels', 'show'] as const;
/** Ce qui compte dans l'état d'une piste, toujours dans le même ordre (pour comparer). */
const facts = (t: TargetState | undefined) => t && [t.status, t.since, ...DETAILS.map((d) => t[d] ?? null)];

/** Mêmes statuts, mêmes remarques, mêmes réglages (sans regarder l'heure de l'état). */
export function sameOps(a: OpsState, b: OpsState): boolean {
  const keys = Object.keys(a.targets);
  return (
    SETTINGS.every((k) => a[k] === b[k]) &&
    keys.length === Object.keys(b.targets).length &&
    keys.every((k) => same(facts(a.targets[k]), facts(b.targets[k])))
  );
}

export function mergeOps(base: OpsState | undefined, local: OpsState, remote: OpsState): OpsState {
  // À égalité, le tableur : c'est ce que voient les autres.
  const recent = local.updated > remote.updated ? local : remote;
  const older = recent === local ? remote : local;
  /** Une valeur : celle du côté qui l'a changée ; changée des deux côtés, celle du plus récent. */
  const pick = <T>(b: T | undefined, l: T, r: T, newest: T, known: boolean): T => {
    if (same(l, r)) return r;
    if (known && same(l, b)) return r;
    if (known && same(r, b)) return l;
    return newest;
  };
  const out: OpsState = { ...recent, targets: {} };
  for (const k of SETTINGS) Object.assign(out, { [k]: pick<unknown>(base?.[k], local[k], remote[k], recent[k], !!base) });

  for (const key of new Set([...Object.keys(remote.targets), ...Object.keys(local.targets)])) {
    const l = local.targets[key];
    const r = remote.targets[key];
    const b = base?.targets[key];
    if (!l || !r) {
      const only = (l ?? r)!;
      // Présente d'un seul côté : nouvelle ici, ou enlevée là-bas sans avoir changé ici.
      if (b && same(facts(only), facts(b))) continue;
      out.targets[key] = only;
      continue;
    }
    // Le statut et son heure vont ensemble : le plus récent des deux.
    const status = l.since > r.since || (l.since === r.since && recent === local) ? l : r;
    const chosen = base && same([l.status, l.since], [b?.status, b?.since]) ? r : base && same([r.status, r.since], [b?.status, b?.since]) ? l : status;
    const next: TargetState = { status: chosen.status, since: chosen.since };
    for (const d of DETAILS) {
      const v = pick<unknown>(b?.[d], l[d], r[d], (recent.targets[key] ?? older.targets[key])![d], !!base);
      if (v !== undefined) Object.assign(next, { [d]: v });
    }
    out.targets[key] = next;
  }
  const last = Math.max(local.updated, remote.updated);
  out.updated = sameOps(out, local) || sameOps(out, remote) ? last : last + 1;
  return out;
}
