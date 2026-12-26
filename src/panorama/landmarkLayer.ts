/**
 * Les repères écrits par-dessus la perspective : sommets du fond, secteurs, villages.
 */
import type { Stage } from './engine';
import { type Box, haloText, inkOn, lookOf, overlaps, type PanoramaLabel, turned } from './labels';
import { fontOf } from './looks';
import type { PanoramaFrame, PanoramaScene } from './painter';
import { depthOf, displayHeight, hexOf, paletteOf, projectDisplay, type PanoramaSettings } from './projection';
import { mercX, mercY, sample } from './terrain';

/**
 * Les repères écrits par-dessus, comme sur les plans des pistes :
 * - les sommets du fond, nommés en haut de l'image avec leur altitude, reliés par un trait ;
 * - les noms des secteurs, en grandes capitales ;
 * - les villages et la station dans un cartouche bleu, avec leur altitude.
 * Chaque nom peut avoir été déplacé à la main (`S.offsets`).
 * `covered` : ce que la légende et les logos cachent ; les villages s'écrivent à côté.
 */
export function drawLandmarks(
  ctx: CanvasRenderingContext2D,
  scene: PanoramaScene,
  S: PanoramaSettings,
  g: Stage,
  covered: Box[],
): Required<Pick<PanoramaFrame, 'labels' | 'peaks' | 'places'>> {
  const { view, local, main, back, toPx, zOf, depthAt, W, H } = g;
  const pal = paletteOf(S.colors, S.frost);
  const labels: PanoramaLabel[] = [];
  const peaksSeen: { name: string; ele: number }[] = [];
  const placesSeen: string[] = [];
  const ink = hexOf(pal.ridge.map((v) => v * 0.8) as [number, number, number]);
  /** Un point (longitude, latitude) sur l'image : position, altitude du relief, et s'il est visible. */
  const place = (lng: number, lat: number, slack = 0.006) => {
    const X = mercX(lng);
    const Y = mercY(lat);
    let h = sample(main, X, Y);
    let tol = slack;
    if (!Number.isFinite(h) && back) {
      h = sample(back, X, Y);
      tol = slack * 2;
    }
    if (!Number.isFinite(h)) return undefined;
    const [x, y] = local(X, Y);
    const p = projectDisplay(view, x, y, displayHeight(view, h, depthOf(view, x, y)));
    const [px, py] = toPx(p.x, p.y);
    if (px < 0 || px >= W || py < 0 || py >= H) return { px, py, h, on: false };
    const d = (zOf(p.t) + 1) / 2;
    // Visible si rien n'est devant (on regarde juste sous le point, et un peu à côté).
    const on = [1, 3, 6].some((dy) => depthAt(px, py + (dy * W) / 1400) >= d - tol);
    return { px, py, h, on };
  };
  const offset = (id: string): [number, number] => {
    const o = S.offsets[id];
    return o ? [o[0] * W, o[1] * W] : [0, 0];
  };
  const lm = scene.landmarks;

  // ---------- Sommets ----------
  if (lm?.peaks.length) {
    const seen: { name: string; ele: number; px: number; py: number }[] = [];
    for (const pk of lm.peaks) {
      const at = place(pk.lng, pk.lat);
      if (!at?.on) continue;
      const ele = Math.round(pk.ele ?? at.h);
      if (seen.some((o) => o.name === pk.name)) continue;
      seen.push({ name: pk.name, ele, px: at.px, py: at.py });
    }
    seen.sort((a, b) => b.ele - a.ele);
    peaksSeen.push(...seen.map(({ name, ele }) => ({ name, ele })));
    if (S.peakLabels) {
      const hidden = new Set(S.hiddenPeaks);
      const chosen = seen.filter((p) => !hidden.has(p.name)).slice(0, S.peakCount);
      const placed: Box[] = [];
      for (const pk of chosen) {
        const id = `peak:${pk.name}`;
        const look = lookOf(S, 'peaks', id, pk.name, W / 92);
        if (look.hidden) continue;
        const fs = look.px;
        const color = look.color || ink;
        const name = look.text.toUpperCase();
        const height = `${pk.ele.toLocaleString('fr-FR')} m`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = fontOf(look, fs);
        const tw = Math.max(ctx.measureText(name).width, fs * 3.2) + fs * 0.6;
        const bh = fs * 2.35;
        const rowH = fs * 2.75;
        const top = fs * 0.7;
        const [ox, oy] = offset(id);
        let box: Box | undefined;
        for (let r = 0; r < 4 && !box; r++)
          for (const shift of [0, -0.55, 0.55, -1.1, 1.1]) {
            const cx = Math.min(W - tw / 2 - 2, Math.max(tw / 2 + 2, pk.px + shift * tw));
            const y = top + r * rowH;
            const b: Box = [cx - tw / 2, y, cx + tw / 2, y + bh];
            if (b[3] > pk.py - fs * 0.8) break;
            if (placed.some((o) => overlaps(o, b))) continue;
            box = b;
            break;
          }
        // Sommet trop haut sur l'image : le nom va juste au-dessus.
        if (!box) {
          const y = Math.max(fs * 0.35, pk.py - bh - fs);
          const cx = Math.min(W - tw / 2 - 2, Math.max(tw / 2 + 2, pk.px));
          const b: Box = [cx - tw / 2, y, cx + tw / 2, y + bh];
          if (placed.some((o) => overlaps(o, b)) && !S.offsets[id]) continue;
          box = b;
        }
        const at: Box = [box[0] + ox, box[1] + oy, box[2] + ox, box[3] + oy];
        placed.push(at);
        const cx = (at[0] + at[2]) / 2;
        const cy = (at[1] + at[3]) / 2;
        // Trait vertical du sommet jusqu'au nom.
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.75;
        ctx.lineWidth = fs / 11;
        const y0 = pk.py - fs * 0.25;
        const below = at[1] > pk.py;
        const yb = below ? at[1] - fs * 0.15 : at[3] + fs * 0.15;
        ctx.beginPath();
        ctx.moveTo(pk.px, y0);
        if (!below) ctx.lineTo(pk.px, Math.min(y0, yb + fs * 0.6));
        ctx.lineTo(cx, yb);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pk.px, pk.py - fs * 0.15, fs / 6, 0, 2 * Math.PI);
        ctx.fill();
        turned(ctx, cx, cy, look.turn, () => {
          ctx.font = fontOf(look, fs);
          haloText(ctx, look, name, cx, at[1] + fs * 0.55, color);
          ctx.font = fontOf(look, fs * 0.9, 500);
          haloText(ctx, look, height, cx, at[1] + fs * 1.65, color, 0.3);
        });
        labels.push({ id, family: 'peaks', text: look.text, box: at, turn: look.turn });
      }
    }
  }

  // ---------- Secteurs ----------
  if (S.sectorLabels && scene.sectors?.length) {
    const placed: Box[] = [];
    for (const sec of scene.sectors) {
      const at = place(sec.at[0], sec.at[1], 0.03);
      if (!at) continue;
      const id = `sector:${sec.name}`;
      const look = lookOf(S, 'sectors', id, `Secteur ${sec.name}`, W / 52);
      if (look.hidden) continue;
      const fs = look.px;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = fontOf(look, fs, 800);
      const [ox, oy] = offset(id);
      const text = look.text.toUpperCase();
      const tw = ctx.measureText(text).width;
      const x = Math.min(W - tw / 2 - 4, Math.max(tw / 2 + 4, at.px)) + ox;
      let y = at.py - fs * 1.6 + oy;
      // Deux secteurs proches sur l'image : le second monte un peu (sauf s'il a été placé à la main).
      const boxAt = (yy: number): Box => [x - tw / 2, yy - fs * 0.6, x + tw / 2, yy + fs * 0.6];
      for (let i = 0; i < 4 && !S.offsets[id] && placed.some((b) => overlaps(b, boxAt(y))); i++) y -= fs * 1.25;
      if (y < -fs || y > H + fs) continue;
      turned(ctx, x, y, look.turn, () => haloText(ctx, look, text, x, y, look.color || ink, 0.38));
      placed.push(boxAt(y));
      labels.push({ id, family: 'sectors', text: look.text, box: boxAt(y), turn: look.turn });
    }
  }

  // ---------- Villages et station ----------
  if (S.placeLabels) {
    const hidden = new Set(S.hiddenPlaces);
    const list = [
      ...(scene.resort ? [{ name: scene.resort.name, lng: scene.resort.at[0], lat: scene.resort.at[1], ele: undefined as number | undefined, rank: -1 }] : []),
      ...(lm?.places ?? []),
    ];
    const placed: Box[] = [];
    let count = 0;
    for (const pl of list) {
      if (count >= 8 || (pl.rank ?? 3) >= 3) continue;
      if (placesSeen.includes(pl.name)) continue;
      const at = place(pl.lng, pl.lat, 0.02);
      if (!at?.on) continue;
      placesSeen.push(pl.name);
      if (hidden.has(pl.name)) continue;
      const ele = Math.round((pl.ele ?? at.h) / 10) * 10;
      const id = `place:${pl.name}`;
      const look = lookOf(S, 'places', id, pl.name, W / 88);
      if (look.hidden) continue;
      const fs = look.px;
      const color = look.color || '#1d4f9c';
      const text = `${look.text.toUpperCase()} (${ele.toLocaleString('fr-FR')} M)`;
      ctx.font = fontOf(look, fs);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText(text).width + fs * 1.2;
      const bh = fs * 1.9;
      const [ox, oy] = offset(id);
      // Au-dessus du village ; s'il y a déjà un nom (secteur, autre village), plus haut ou en dessous.
      const others = [...placed, ...labels.map((l) => l.box), ...covered];
      const boxAt = (dx: number, y: number): Box => {
        const x = Math.min(W - tw / 2 - 3, Math.max(tw / 2 + 3, at.px + dx * tw)) + ox;
        return [x - tw / 2, y + oy, x + tw / 2, y + oy + bh];
      };
      const rows = [at.py - fs * 2.2 - bh, at.py - fs * 3.4 - 2 * bh, at.py + fs * 1.6];
      let box: Box | undefined;
      if (S.offsets[id]) box = boxAt(0, rows[0]);
      // Village caché par la légende ou un logo : rien à écrire.
      else if (!covered.some((o) => overlaps(o, [at.px - 1, at.py - 1, at.px + 1, at.py + 1]))) box = [0, 0.6, -0.6].flatMap((dx) => rows.map((y) => boxAt(dx, y))).find((b) => b[1] > 0 && b[3] < H && !others.some((o) => overlaps(o, b)));
      if (!box) continue;
      const cx = (box[0] + box[2]) / 2;
      const y = box[1];
      placed.push(box);
      count++;
      // Petit trait et point jusqu'au village.
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = fs / 6;
      ctx.beginPath();
      ctx.moveTo(cx, box[1] > at.py ? box[1] : box[3]);
      ctx.lineTo(at.px, at.py);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(at.px, at.py, fs / 4, 0, 2 * Math.PI);
      ctx.fill();
      turned(ctx, cx, y + bh / 2, look.turn, () => {
        ctx.save();
        ctx.shadowColor = 'rgba(10, 30, 70, 0.35)';
        ctx.shadowBlur = fs * 0.4;
        ctx.shadowOffsetY = fs * 0.1;
        ctx.beginPath();
        ctx.roundRect(box[0], box[1], tw, bh, fs * 0.35);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = (fs / 8) * look.halo;
        if (look.halo > 0) ctx.stroke();
        ctx.fillStyle = inkOn(color);
        ctx.fillText(text, cx, y + bh / 2 + fs * 0.05);
      });
      labels.push({ id, family: 'places', text: look.text, box, turn: look.turn });
    }
  }
  return { labels, peaks: peaksSeen, places: placesSeen };
}
