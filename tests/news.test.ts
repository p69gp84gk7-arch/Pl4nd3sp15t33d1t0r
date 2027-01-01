import { describe, expect, it } from 'vitest';
import { byMode, markRead, NEWS, newsCount, newsFor, unread, type Kept, type News } from '../src/game/news';

/** Le stockage d'un appareil, avec ce qu'il contient déjà. */
function device(had: Record<string, string> = {}): Kept & { all: Map<string, string> } {
  const all = new Map(Object.entries(had));
  return {
    all,
    get length() {
      return all.size;
    },
    key: (i) => [...all.keys()][i] ?? null,
    getItem: (k) => all.get(k) ?? null,
    setItem: (k, v) => void all.set(k, v),
  };
}

describe('jeu : les nouveautés', () => {
  it('la liste est en ordre : numéros qui se suivent, dates vraies, textes courts', () => {
    expect(NEWS.map((x) => x.n)).toEqual(NEWS.map((_, i) => NEWS.length - i));
    for (const [i, x] of NEWS.entries()) {
      expect(new Date(x.day).toISOString().slice(0, 10)).toBe(x.day);
      if (i) expect(x.day <= NEWS[i - 1].day).toBe(true);
      expect(x.title.length).toBeLessThan(45);
      expect(x.text.length).toBeLessThan(150);
      expect(x.text).toMatch(/[.!?]$/);
    }
    expect(new Set(NEWS.map((x) => x.title)).size).toBe(NEWS.length);
  });

  it('qui découvre le jeu n’a rien à rattraper, même à sa deuxième visite', () => {
    const d = device({ 'plan-des-pistes:onglet': 'game' });
    expect(unread(d)).toEqual([]);
    markRead(d);
    d.setItem('plan-des-pistes:jeu-progres:x', '{}');
    expect(unread(d)).toEqual([]);
  });

  it('un joueur d’avant voit ce qui est arrivé depuis, une seule fois', () => {
    const d = device({ 'plan-des-pistes:jeu-reglages': '{}' });
    const fresh = unread(d);
    expect(fresh.length).toBeGreaterThan(5);
    expect(fresh[0]).toBe(newsFor(false)[0]);
    // Ce qui était là avant l'annonce reste dans « Avant ».
    expect(Math.min(...fresh.map((x) => x.n))).toBe(8);
    markRead(d);
    expect(unread(d)).toEqual([]);
  });

  it('ce qui est réservé à l’admin n’est pas annoncé aux autres joueurs', () => {
    const map = NEWS.find((x) => x.full)!;
    expect(map.title).toContain('carte');
    expect(newsFor(true)).toEqual(NEWS);
    expect(newsFor(false)).not.toContain(map);
    const d = device({ 'plan-des-pistes:jeu-reglages': '{}' });
    expect(unread(d, newsFor(false))).not.toContain(map);
    expect(unread(d, newsFor(true))).toContain(map);
  });

  it('à la mise à jour suivante, seulement ce qui s’est ajouté', () => {
    const d = device();
    markRead(d);
    const next: News = { n: NEWS.length + 1, day: '2027-02-01', mode: 'ski', title: 'Autre chose', text: 'Encore.' };
    expect(unread(d, [next, ...NEWS])).toEqual([next]);
    // Un enregistrement abîmé ne bloque rien.
    expect(unread(device({ 'plan-des-pistes:jeu-nouveautes': 'oups' }))).toEqual([]);
  });

  it('elles sont rangées par jeu, la plus récente en tête et ce qui vaut pour tous à la fin', () => {
    const groups = byMode(NEWS);
    expect(groups.flatMap((g) => g.items)).toHaveLength(NEWS.length);
    expect(groups[0].mode).toBe(NEWS.find((x) => x.mode !== 'tous')!.mode);
    expect(groups.at(-1)!.mode).toBe('tous');
    expect(byMode(NEWS.filter((x) => x.mode === 'ski')).map((g) => g.mode)).toEqual(['ski']);
    expect([newsCount(1), newsCount(3)]).toEqual(['1 nouveauté', '3 nouveautés']);
  });
});
