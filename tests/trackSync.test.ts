/**
 * Sorties du Traqueur gardées dans le tableur : ce qu'il faut envoyer, reprendre ou effacer.
 */
import { describe, expect, it } from 'vitest';
import { trackRow, trackSyncPlan } from '../src/tracker/trackSync';

describe('sorties et tableur', () => {
  it('envoie les nouvelles, reprend celles des autres appareils', () => {
    const plan = trackSyncPlan([{ id: 'a' }, { id: 'b', synced: true }], ['b', 'c'], []);
    expect(plan).toEqual({ upload: ['a'], download: ['c'], removeLocal: [], removeRemote: [], markSynced: [] });
  });

  it('applique les suppressions dans les deux sens', () => {
    // « b » supprimée sur un autre appareil (plus dans le tableur) ; « c » supprimée ici.
    const plan = trackSyncPlan([{ id: 'b', synced: true }], ['c'], ['c']);
    expect(plan.removeLocal).toEqual(['b']);
    expect(plan.removeRemote).toEqual(['c']);
    expect(plan.download).toEqual([]);
  });

  it('marque celles déjà présentes des deux côtés', () => {
    expect(trackSyncPlan([{ id: 'a' }], ['a'], []).markSynced).toEqual(['a']);
    expect(trackSyncPlan([{ id: 'a', synced: true }], ['a'], []).markSynced).toEqual([]);
  });

  it('écrit une ligne lisible pour l’onglet « Sorties »', () => {
    const t0 = new Date(2026, 11, 19, 9, 5).getTime();
    const row = trackRow({
      id: 'sortie-1',
      start: t0 + 60_000,
      end: t0 + 3.5 * 3600_000,
      station: 'superbagneres',
      points: [{ t: t0, lng: 0.5, lat: 42.7 }],
      summary: { distanceSki: 21_430, downSki: 4200, runs: 12, pistes: 7, maxSpeed: 68, duration: 3.5 * 3600_000 },
    });
    expect(row).toEqual({
      id: 'sortie-1',
      start: '2026-12-19 09:05',
      end: '2026-12-19 12:35',
      station: 'superbagneres',
      duration: '3 h 30',
      km: '21,4',
      down: '4200',
      runs: '12',
      pistes: '7',
      maxSpeed: '68',
      points: '1',
    });
  });
});
