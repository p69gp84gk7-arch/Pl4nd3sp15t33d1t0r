/** Perspective : réglages des textes et de la forêt, feuille imprimée, légende modifiable, logos. */
import { describe, expect, it } from 'vitest';
import { treeShape } from '../src/panorama/engine';
import { History } from '../src/panorama/history';
import { inkOn, lookOf } from '../src/panorama/labels';
import { legendOf } from '../src/panorama/legendOf';
import { clearBackground } from '../src/panorama/logos';
import { DEFAULT_TEXTS } from '../src/panorama/looks';
import { DEFAULT_LEGEND, DEFAULT_PAGE, editLegend, fitLegend, inBox, legendLines, legendSize, MAX_ITEMS, newLogo, newText, normalizeItems, pageLayout, paperSize } from '../src/panorama/pageItems';
import { DEFAULT_PANORAMA, normalizePanorama } from '../src/panorama/projection';
import { printWidth, sheetMm } from '../src/panorama/exportSheet';

const measure = (t: string) => t.length * 0.5;
const plan = [
  { label: 'Piste verte', color: '#2e9e44' },
  { label: 'Piste bleue', color: '#1f6fd1' },
  { label: 'Restaurant', color: '#c0392b', icon: 'i:utensils' },
];
const PNG = 'data:image/png;base64,AAAA';

describe('Réglages enregistrés', () => {
  it('un ancien projet garde son aspect et reçoit les nouveaux réglages', () => {
    const s = normalizePanorama({ titleSize: 1.8, bearing: 200 });
    expect(s.texts.title.size).toBe(1.8);
    expect(s.texts.pistes).toEqual(DEFAULT_TEXTS.pistes);
    expect(s.forest.on).toBe(true);
    expect(s.legend.on).toBe(false);
    expect(s.items).toEqual([]);
    expect(s.page.paper).toBe('');
  });

  it('écarte les valeurs fausses', () => {
    const s = normalizePanorama({
      texts: { pistes: { size: 99, color: 'rouge', font: 'inconnue', look: 'badge' } },
      edits: { 'way:piste:Lac': { text: 'Le Lac', turn: 999, hidden: false }, vide: {} },
      forest: { density: -4, shape: 'palmier' },
      backdrop: { clouds: 7 },
      page: { paper: 'custom', margin: 5, band: 'milieu', dpi: 1234 },
    });
    expect(s.texts.pistes).toMatchObject({ size: 4, color: '', font: 'serif', look: 'badge' });
    expect(s.edits).toEqual({ 'way:piste:Lac': { text: 'Le Lac', turn: 180 } });
    expect(s.forest).toMatchObject({ density: 0.1, shape: 'sapin' });
    expect(s.backdrop.clouds).toBe(1);
    expect(s.page).toMatchObject({ paper: '', margin: 0.1, band: 'none', dpi: 200 });
  });

  it('se relit à l’identique après enregistrement', () => {
    const s = normalizePanorama({ ...DEFAULT_PANORAMA, items: [newLogo(PNG, 0.5, 0.1, 0.2), newText('Bonjour', 0.3, 0.4)], legend: { ...DEFAULT_LEGEND, on: true, rows: [{ key: 'Piste verte', label: 'Facile' }] } });
    expect(normalizePanorama(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});

describe('Logos et textes', () => {
  it('n’accepte que des images écrites dans le projet', () => {
    const items = normalizeItems([
      { kind: 'logo', src: 'https://exemple.fr/logo.png' },
      { kind: 'logo', src: 'data:text/html,<b>x</b>' },
      { kind: 'logo', src: PNG },
      { kind: 'text', text: '   ' },
      { kind: 'text', text: 'Ouvert' },
    ]);
    expect(items.map((i) => i.kind)).toEqual(['logo', 'text']);
  });

  it('garde un nombre et un poids raisonnables', () => {
    expect(normalizeItems(Array.from({ length: 200 }, () => ({ kind: 'text', text: 'a' })))).toHaveLength(MAX_ITEMS);
    const big = `data:image/png;base64,${'A'.repeat(400_000)}`;
    expect(normalizeItems([1, 2, 3].map(() => ({ kind: 'logo', src: big })))).toHaveLength(1);
  });

  it('retrouve ce qui est sous le doigt, même tourné', () => {
    const b = { id: 'item:a', box: [0, 40, 100, 60] as [number, number, number, number], turn: 90 };
    expect(inBox(b, 50, 5)).toBe(true);
    expect(inBox(b, 5, 50)).toBe(false);
    expect(inBox({ ...b, turn: 0 }, 5, 50)).toBe(true);
  });

  it('enlève un fond uni sans toucher l’intérieur du logo', () => {
    // 5 × 5 : bord blanc, anneau noir, centre blanc.
    const px = new Uint8ClampedArray(100).fill(255);
    for (const i of [6, 7, 8, 11, 13, 16, 17, 18]) px.set([0, 0, 0, 255], i * 4);
    expect(clearBackground(px, 5, 5)).toBe(true);
    expect(px[3]).toBe(0);
    expect(px[12 * 4 + 3]).toBe(255);
    expect(px[7 * 4 + 3]).toBe(255);
    // Coins de couleurs différentes : ce n'est pas un fond uni.
    const photo = new Uint8ClampedArray(16).fill(255);
    photo.set([10, 10, 10, 255], 0);
    expect(clearBackground(photo, 2, 2)).toBe(false);
  });
});

describe('Feuille', () => {
  it('l’image remplit la place laissée par la marge et le bandeau', () => {
    const l = pageLayout({ ...DEFAULT_PAGE, margin: 0.02, band: 'bottom', bandSize: 0.1 }, 1000, 2, 1.5);
    expect([l.W, l.H]).toEqual([1000, 500]);
    expect(l.pic).toEqual([20, 20, 960, 360]);
    expect(l.band).toEqual([20, 380, 960, 100]);
    const left = pageLayout({ ...DEFAULT_PAGE, band: 'left', bandSize: 0.2 }, 1000, 1, 1.5);
    expect(left.pic).toEqual([200, 0, 800, 1000]);
  });

  it('sans format choisi, la feuille s’adapte à l’image', () => {
    const l = pageLayout(DEFAULT_PAGE, 1500, 0, 1.5);
    expect([l.W, l.H]).toEqual([1500, 1000]);
    expect(pageLayout({ ...DEFAULT_PAGE, band: 'top', bandSize: 0.1 }, 1500, 0, 1.5).pic).toEqual([0, 150, 1500, 1000]);
  });

  it('a la taille exacte du papier', () => {
    expect(paperSize({ ...DEFAULT_PAGE, paper: 'A3' })).toEqual([420, 297]);
    expect(paperSize({ ...DEFAULT_PAGE, paper: 'A3', landscape: false })).toEqual([297, 420]);
    expect(sheetMm({ ...DEFAULT_PANORAMA, page: { ...DEFAULT_PAGE, paper: 'A4' } }, 9)).toEqual([297, 210]);
    expect(sheetMm(DEFAULT_PANORAMA, 2)).toEqual([420, 210]);
    expect(sheetMm(DEFAULT_PANORAMA, 0.5)).toEqual([210, 420]);
  });

  it('une impression directe tient dans la mémoire d’une tablette', () => {
    expect(printWidth([420, 297], 200)).toBe(3307);
    const w = printWidth([1189, 841], 300);
    expect(w * w * (841 / 1189)).toBeLessThan(16_100_000);
  });
});

describe('Légende', () => {
  it('ne montre que ce qui est peint', () => {
    const scene = {
      pistes: ['rouge', 'verte', 'inconnue', 'rando'].map((kind) => ({ name: '', kind, lines: [] })),
      lifts: ['chair_lift', 'gondola', 'chair_lift'].map((kind) => ({ name: '', kind, lines: [] })),
      pois: [{ kind: 'parking', at: [0, 0] }],
    };
    const all = legendOf(scene, { pistes: true, lifts: true, services: true });
    expect(all.map((e) => e.label)).toEqual(['Piste verte', 'Piste rouge', 'Ski de randonnée', 'Télécabine', 'Télésiège', 'Parking']);
    expect(all.find((e) => e.label === 'Ski de randonnée')?.dashed).toBe(true);
    expect(legendOf(scene, { pistes: false, lifts: false, services: true }).map((e) => e.label)).toEqual(['Parking']);
  });

  it('se modifie : texte, couleur, ordre, lignes cachées et ajoutées', () => {
    let l = editLegend(DEFAULT_LEGEND, plan, (r) => r.map((x) => (x.key === 'Piste bleue' ? { ...x, label: 'Facile', color: '#0000ff' } : x)));
    l = editLegend(l, plan, (r) => [r[2], r[1], { ...r[0], hidden: true }, { key: 'n1', own: 'title', label: 'Services' }]);
    const lines = legendLines(l, plan);
    expect(lines.map((x) => [x.label, !!x.hidden])).toEqual([
      ['Restaurant', false],
      ['Facile', false],
      ['Piste verte', true],
      ['Services', false],
    ]);
    expect(lines[1].color).toBe('#0000ff');
    expect(lines[0].icon).toBe('i:utensils');
    expect(lines[3].title).toBe(true);
  });

  it('garde les changements d’une ligne qui quitte le plan, et ajoute les nouvelles à la fin', () => {
    const l = editLegend(DEFAULT_LEGEND, plan, (r) => r.map((x) => (x.key === 'Restaurant' ? { ...x, label: 'Manger' } : x)));
    const without = plan.slice(0, 2);
    expect(legendLines(l, without)).toHaveLength(2);
    const again = editLegend(l, without, (r) => [...r].reverse());
    const back = legendLines(again, [...plan, { label: 'Parking', color: '#1e5aa8' }]);
    expect(back.map((x) => x.label)).toEqual(['Piste bleue', 'Piste verte', 'Manger', 'Parking']);
  });

  it('se place dans un bandeau : assez de colonnes, sans déborder', () => {
    const lines = legendLines(DEFAULT_LEGEND, Array.from({ length: 12 }, (_, i) => ({ label: `Ligne numéro ${i}`, color: '#000000' })));
    const fit = fitLegend(DEFAULT_LEGEND, lines, measure, [0.7, 0.09]);
    const b = legendSize({ ...DEFAULT_LEGEND, ...fit }, lines, measure);
    expect(fit.cols).toBeGreaterThan(2);
    expect(b.w).toBeLessThanOrEqual(0.7);
    expect(b.h).toBeLessThanOrEqual(0.09);
    // Dans un coin plutôt haut : une seule colonne suffit.
    expect(fitLegend(DEFAULT_LEGEND, lines, measure, [0.2, 0.6]).cols).toBe(1);
  });
});

describe('Noms', () => {
  it('un nom retouché ajoute ses réglages à ceux de sa famille', () => {
    const S = normalizePanorama({ texts: { pistes: { size: 2, color: '#112233' } }, edits: { 'way:piste:Lac': { size: 1.5, turn: 30, text: 'LAC' } } });
    const lac = lookOf(S, 'pistes', 'way:piste:Lac', 'Lac', 10);
    expect(lac).toMatchObject({ px: 30, turn: 30, text: 'LAC', color: '#112233', hidden: false });
    expect(lookOf(S, 'pistes', 'way:piste:Autre', 'Autre', 10)).toMatchObject({ px: 20, turn: 0, text: 'Autre' });
  });

  it('écrit en clair sur une couleur sombre', () => {
    expect(inkOn('#0d3b66')).toBe('#ffffff');
    expect(inkOn('#ffd400')).toBe('#1b1b1f');
  });
});

describe('Annuler et refaire', () => {
  it('un curseur glissé ne compte que pour une annulation', () => {
    let t = 0;
    const h = new History<number>(10, 900, () => t);
    h.push(1, 'zoom');
    t += 100;
    h.push(2, 'zoom');
    t += 100;
    h.push(3, 'soleil');
    expect(h.undo(4)).toBe(3);
    expect(h.undo(3)).toBe(1);
    expect(h.undo(1)).toBeUndefined();
    expect(h.redo(1)).toBe(3);
    expect(h.redo(3)).toBe(4);
    expect(h.canRedo).toBe(false);
  });

  it('un nouveau changement efface ce qui était à refaire', () => {
    const h = new History<number>(3, 0, () => 0);
    for (let i = 0; i < 6; i++) h.push(i, `c${i}`);
    expect(h.undo(6)).toBe(5);
    h.push(5, 'autre');
    expect(h.canRedo).toBe(false);
  });
});

describe('Arbres', () => {
  it('chaque forme tient dans sa case : au plus une largeur, une hauteur (sans l’ombre)', () => {
    for (const shape of ['sapin', 'slim', 'round'] as const)
      for (const fine of [true, false]) {
        const v = treeShape(shape, fine);
        expect(v.length % 9).toBe(0);
        for (let i = 0; i < v.length; i += 3) {
          if (v[i + 2] === 0) continue;
          expect(Math.abs(v[i])).toBeLessThanOrEqual(0.5);
          expect(v[i + 1]).toBeGreaterThanOrEqual(-0.03);
          expect(v[i + 1]).toBeLessThanOrEqual(1.001);
        }
      }
  });
});
