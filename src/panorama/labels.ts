/** Les noms écrits sur l'image : leur boîte (pour les toucher), leur dessin, et les réglages qui s'y appliquent. */
import { fontOf, type LabelEdit, type TextFamily, type TextStyle } from './looks';
import type { PanoramaSettings } from './projection';

/** Boîte [gauche, haut, droite, bas] en pixels. */
export type Box = [number, number, number, number];
export const overlaps = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/** Un nom écrit sur l'image : son identifiant (pour le déplacer) et sa boîte, en pixels. */
export interface PanoramaLabel {
  id: string;
  family: TextFamily;
  /** Le texte écrit. */
  text: string;
  box: Box;
  /** Rotation de la boîte autour de son milieu (degrés). */
  turn: number;
  /** Décalage déjà appliqué (en largeurs d'image) quand le nom n'est pas à sa place d'origine. */
  base?: [number, number];
}

/** Les réglages d'un nom : ceux de sa famille, puis les siens. */
export interface LabelLook extends TextStyle {
  text: string;
  turn: number;
  hidden: boolean;
  /** Taille des lettres, en pixels. */
  px: number;
}

export function lookOf(S: Pick<PanoramaSettings, 'texts' | 'edits'>, family: TextFamily, id: string, text: string, px: number): LabelLook {
  const t = S.texts[family];
  const e: LabelEdit = S.edits[id] ?? {};
  return { ...t, text: e.text ?? text, color: e.color ?? t.color, turn: e.turn ?? 0, hidden: !!e.hidden, px: Math.max(1, px * t.size * (e.size ?? 1)) };
}

/** Texte cerné de blanc, centré sur (x, y). */
export function haloText(ctx: CanvasRenderingContext2D, look: Pick<LabelLook, 'halo' | 'px'>, text: string, x: number, y: number, fill: string, width = 0.32): void {
  if (look.halo > 0) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = look.px * width * look.halo;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

/** Dessine dans un repère tourné autour de (cx, cy). */
export function turned(ctx: CanvasRenderingContext2D, cx: number, cy: number, turn: number, draw: () => void): void {
  if (!turn) {
    draw();
    return;
  }
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.translate(-cx, -cy);
  draw();
  ctx.restore();
}

/** Encre lisible sur un fond de cette couleur. */
export function inkOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const l = 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return l > 165 ? '#1b1b1f' : '#ffffff';
}

/** Étiquette de couleur aux bouts ronds, texte au milieu. Renvoie sa boîte. */
export function badge(ctx: CanvasRenderingContext2D, look: LabelLook, cx: number, cy: number, color: string): Box {
  const fs = look.px;
  ctx.font = fontOf(look, fs);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(look.text).width + fs * 1.1;
  const h = fs * 1.55;
  const box: Box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
  turned(ctx, cx, cy, look.turn, () => {
    ctx.beginPath();
    ctx.roundRect(box[0], box[1], w, h, h / 2);
    ctx.fillStyle = color;
    ctx.fill();
    if (look.halo > 0) {
      ctx.lineWidth = fs * 0.13 * look.halo;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    ctx.fillStyle = inkOn(color);
    ctx.fillText(look.text, cx, cy + fs * 0.05);
  });
  return box;
}
