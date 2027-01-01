/**
 * Ce qui est en dur dans les gares des remontées : murs, colonnes, socles, cabanes et garde-corps,
 * en rectangles posés au sol, tournés comme la gare. On ne les traverse pas, ni à ski, ni en
 * motoneige, ni à la dameuse.
 */

/** Un rectangle plein : son milieu, vers où regarde son « avant » (vecteur unité), ses demi-tailles, et ses altitudes. */
export interface Block {
  x: number;
  y: number;
  ux: number;
  uy: number;
  /** Demi-largeur (en travers) et demi-longueur (vers l'avant). */
  half: number;
  deep: number;
  low: number;
  top: number;
}

const local = (b: Block, x: number, y: number): [across: number, along: number] => [(x - b.x) * b.uy - (y - b.y) * b.ux, (x - b.x) * b.ux + (y - b.y) * b.uy];

/** De combien sortir un rond de rayon `r` posé en (x, y) du rectangle ; rien s'il ne le touche pas. */
export function pushOut(b: Block, x: number, y: number, r: number): [dx: number, dy: number] | undefined {
  const [a, l] = local(b, x, y);
  const [ca, cl] = [Math.max(-b.half, Math.min(b.half, a)), Math.max(-b.deep, Math.min(b.deep, l))];
  let [pa, pl] = [a - ca, l - cl];
  const d = Math.hypot(pa, pl);
  if (d >= r) return undefined;
  if (d > 1e-6) [pa, pl] = [(pa / d) * (r - d), (pl / d) * (r - d)];
  // Déjà dedans : on sort par le côté le plus proche.
  else if (b.half - Math.abs(a) < b.deep - Math.abs(l)) [pa, pl] = [(a < 0 ? -1 : 1) * (b.half - Math.abs(a) + r), 0];
  else [pa, pl] = [0, (l < 0 ? -1 : 1) * (b.deep - Math.abs(l) + r)];
  return [pa * b.uy + pl * b.ux, -pa * b.ux + pl * b.uy];
}

/** (x, y) est-il au-dessus du rectangle, à `room` mètres près ? */
const covers = (b: Block, x: number, y: number, room = 0): boolean => {
  const [a, l] = local(b, x, y);
  return Math.abs(a) < b.half + room && Math.abs(l) < b.deep + room;
};

/** Une pièce au ras du sol d'une gare, dans son repère (X à droite, Z vers l'arrière), avant d'être posée. */
export interface Foot {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  low: number;
  top: number;
}

/** Enlève les pièces entièrement contenues dans une autre (les poteaux d'un garde-corps, les vitres d'un mur). */
export function mergeFeet(feet: Foot[], slack = 0.12): Foot[] {
  const size = (f: Foot) => (f.x1 - f.x0 + 0.2) * (f.z1 - f.z0 + 0.2);
  const out: Foot[] = [];
  for (const f of [...feet].sort((a, b) => size(b) - size(a))) {
    const big = out.find((o) => f.x0 > o.x0 - slack && f.x1 < o.x1 + slack && f.z0 > o.z0 - slack && f.z1 < o.z1 + slack);
    if (!big) out.push({ ...f });
    else Object.assign(big, { top: Math.max(big.top, f.top), low: Math.min(big.low, f.low) });
  }
  return out;
}

/** La pièce posée sur la montagne : gare en (x, y), tournée vers `heading`, sur un sol à `z`. */
export function layFoot(f: Foot, x: number, y: number, z: number, heading: number): Block {
  const [ux, uy] = [Math.sin(heading), Math.cos(heading)];
  const [cx, cz] = [(f.x0 + f.x1) / 2, (f.z0 + f.z1) / 2];
  // X à droite de l'avant, Z vers l'arrière.
  return { x: x + cx * uy - cz * ux, y: y - cx * ux - cz * uy, ux, uy, half: (f.x1 - f.x0) / 2, deep: (f.z1 - f.z0) / 2, low: z + f.low, top: z + f.top };
}

/** Les pièces de toutes les gares, rangées par cases ; et l'emprise de chaque gare (`halls`). */
export class Solids {
  private cells = new Map<string, Block[]>();

  constructor(
    readonly blocks: Block[] = [],
    readonly halls: Block[] = [],
    private size = 16,
  ) {
    for (const b of blocks) {
      const r = Math.hypot(b.half, b.deep);
      for (let i = Math.floor((b.x - r) / size); i <= Math.floor((b.x + r) / size); i++)
        for (let j = Math.floor((b.y - r) / size); j <= Math.floor((b.y + r) / size); j++) {
          const k = `${i},${j}`;
          this.cells.get(k)?.push(b) ?? this.cells.set(k, [b]);
        }
    }
  }

  /** De combien repousser un rond de rayon `r` ; `z` : son altitude, pour ce qui passe au-dessus. */
  push(x: number, y: number, r: number, z = -Infinity): [dx: number, dy: number] | undefined {
    let [dx, dy, found] = [0, 0, false];
    const s = this.size;
    const seen = new Set<Block>();
    for (let i = Math.floor((x - r) / s); i <= Math.floor((x + r) / s); i++)
      for (let j = Math.floor((y - r) / s); j <= Math.floor((y + r) / s); j++)
        for (const b of this.cells.get(`${i},${j}`) ?? []) {
          if (seen.has(b) || z > b.top) continue;
          seen.add(b);
          // Ce qu'on a déjà reculé compte : deux murs côte à côte ne poussent pas deux fois.
          const p = pushOut(b, x + dx, y + dy, r);
          if (!p) continue;
          dx += p[0];
          dy += p[1];
          found = true;
        }
    return found ? [dx, dy] : undefined;
  }

  /**
   * Jusqu'où la vue est libre en allant de (ax, ay, az) vers (bx, by, bz) : 1 jusqu'au bout, moins si
   * un mur est entre les deux, ou si la ligne entre sous le toit d'une gare. La caméra s'avance
   * d'autant, au lieu de regarder le mur ou le toit.
   */
  sight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.6);
    const roofs = this.halls.filter((h) => !covers(h, ax, ay) && Math.hypot(h.x - ax, h.y - ay) < 60);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const [x, y, z] = [ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t];
      if (this.push(x, y, 0.35, z) || roofs.some((h) => z < h.top + 0.4 && covers(h, x, y, 0.4))) return Math.max(0.35, (k - 1) / n);
    }
    return 1;
  }

  /** Est-on dans une gare (ou à moins de `room` mètres) ? On n'y fait partir ni arriver personne. */
  inside(x: number, y: number, room = 0): boolean {
    return this.halls.some((b) => covers(b, x, y, room));
  }
}
