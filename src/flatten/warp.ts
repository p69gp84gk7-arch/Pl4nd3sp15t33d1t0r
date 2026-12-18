/**
 * Déformation douce d'une image par une grille de points de contrôle
 * (comme on « tord » une photo pour en faire un plan des pistes peint).
 *
 * Toutes les positions sont exprimées entre 0 et 1 (0,0 = coin haut gauche).
 * La grille compte `cols` × `rows` points ; au départ ils sont régulièrement espacés.
 * Entre les points, la déformation suit des courbes de Catmull-Rom : elle reste lisse.
 */

export interface WarpGrid {
  cols: number;
  rows: number;
  /** Positions [x, y] des points, ligne par ligne (de haut en bas, de gauche à droite). */
  points: [number, number][];
}

/** Grille régulière (aucune déformation). */
export function identityGrid(cols: number, rows: number): WarpGrid {
  const points: [number, number][] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) points.push([c / (cols - 1), r / (rows - 1)]);
  return { cols, rows, points };
}

/** Point de contrôle (c, r), prolongé en ligne droite au-delà des bords. */
function at(g: WarpGrid, c: number, r: number): [number, number] {
  const cc = Math.min(Math.max(c, 0), g.cols - 1);
  const rr = Math.min(Math.max(r, 0), g.rows - 1);
  const p = g.points[rr * g.cols + cc];
  if (c === cc && r === rr) return p;
  // Hors grille : on prolonge la pente du bord (évite que la courbe « rebondisse »).
  const ic = c < 0 ? 1 : c > g.cols - 1 ? g.cols - 2 : cc;
  const ir = r < 0 ? 1 : r > g.rows - 1 ? g.rows - 2 : rr;
  const q = g.points[Math.min(Math.max(ir, 0), g.rows - 1) * g.cols + Math.min(Math.max(ic, 0), g.cols - 1)];
  return [2 * p[0] - q[0], 2 * p[1] - q[1]];
}

const catmull = (p0: number, p1: number, p2: number, p3: number, t: number): number =>
  0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);

/** Où arrive le point (u, v) de l'image d'origine une fois l'image déformée. */
export function warpPoint(g: WarpGrid, u: number, v: number): [number, number] {
  const fx = Math.min(Math.max(u, 0), 1) * (g.cols - 1);
  const fy = Math.min(Math.max(v, 0), 1) * (g.rows - 1);
  const c = Math.min(Math.floor(fx), g.cols - 2);
  const r = Math.min(Math.floor(fy), g.rows - 2);
  const tx = fx - c;
  const ty = fy - r;
  const rowAt = (rr: number): [number, number] => {
    const a = at(g, c - 1, rr);
    const b = at(g, c, rr);
    const d = at(g, c + 1, rr);
    const e = at(g, c + 2, rr);
    return [catmull(a[0], b[0], d[0], e[0], tx), catmull(a[1], b[1], d[1], e[1], tx)];
  };
  const r0 = rowAt(r - 1);
  const r1 = rowAt(r);
  const r2 = rowAt(r + 1);
  const r3 = rowAt(r + 2);
  return [catmull(r0[0], r1[0], r2[0], r3[0], ty), catmull(r0[1], r1[1], r2[1], r3[1], ty)];
}

/**
 * Déformation « plan des pistes » d'une vue en 3D :
 * - `perspective` (0 à 1) : redresse la vue inclinée — le bas (le plus proche) se resserre
 *   et le haut (le plus loin, écrasé par la perspective) s'agrandit en hauteur ;
 * - `curve` (-1 à 1) : arrondit l'horizon (les sommets se dressent au centre).
 */
export function presetGrid(cols: number, rows: number, perspective: number, curve: number): WarpGrid {
  const g = identityGrid(cols, rows);
  const gamma = 1 / (1 + 0.8 * perspective);
  g.points = g.points.map(([x, y]) => {
    const near = y; // 0 en haut (loin), 1 en bas (près)
    const nx = 0.5 + (x - 0.5) * (1 - 0.4 * perspective * near);
    let ny = Math.pow(y, gamma);
    ny -= curve * 0.12 * Math.sin(Math.PI * x) * (1 - y);
    return [nx, ny];
  });
  return g;
}

/** Applique un déplacement à un point de la grille (glisser au doigt). */
export function movePoint(g: WarpGrid, index: number, x: number, y: number): WarpGrid {
  const points = g.points.slice();
  points[index] = [x, y];
  return { ...g, points };
}

/** Change le nombre de points en gardant la déformation actuelle. */
export function resample(g: WarpGrid, cols: number, rows: number): WarpGrid {
  const out = identityGrid(cols, rows);
  out.points = out.points.map(([u, v]) => warpPoint(g, u, v));
  return out;
}

/** Vrai si la grille a la bonne forme (projet enregistré, fichier ouvert…). */
export function isValidGrid(g: unknown): g is WarpGrid {
  if (!g || typeof g !== 'object') return false;
  const w = g as WarpGrid;
  return (
    Number.isInteger(w.cols) &&
    Number.isInteger(w.rows) &&
    w.cols >= 2 &&
    w.rows >= 2 &&
    w.cols <= 12 &&
    w.rows <= 12 &&
    Array.isArray(w.points) &&
    w.points.length === w.cols * w.rows &&
    w.points.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n)))
  );
}
