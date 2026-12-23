// Moldura da sala do chefe (fork secoondsz): friso dourado em toda a volta, por cima das paredes, com cantoneiras, os
// batentes da porta. Entra no cache das paredes (render/scene.ts), então monta e desmonta com a sala. A coroa do alto é
// desenhada à parte.
import { TILE } from '../../art/api';
import { DOOR_W, DOOR_X } from '../constants';

const DARK = '#5d4212';
const GOLD = '#d9a93a';
const LIGHT = '#f8df93';

function bar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.fillStyle = DARK;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = GOLD;
  ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
  ctx.fillStyle = LIGHT;
  // luz de cima e da esquerda, como no resto da arte
  if (w >= h) ctx.fillRect(x + 1, y + 1, w - 2, 1);
  else ctx.fillRect(x + 1, y + 1, 1, h - 2);
}

/** Coroa 17x10 (cada letra é um pixel): d = contorno, g = ouro, l = brilho, r = rubi. */
const CROWN = [
  'd.......d.......d',
  'ld.....dld.....dl',
  'dd.....dgd.....dd',
  'dgd...dlggd...dgd',
  'dlgd.dlggggd.dlgd',
  'dlggdlggggggdlggd',
  'dlggggggggggggggd',
  'dlgrggggrggggrggd',
  'dlggggggggggggggd',
  'ddddddddddddddddd',
];
const INK: Record<string, string> = { d: DARK, g: GOLD, l: LIGHT, r: '#c23b4a' };

export function drawChiefFrame(ctx: CanvasRenderingContext2D, px: { x: number; y: number; w: number; h: number }): void {
  const { x, y, w, h } = px;
  const t = 5;
  const south = y + h - TILE;
  const door0 = x + DOOR_X * TILE;
  const door1 = door0 + DOOR_W * TILE;
  bar(ctx, x, y - 1, w, t);
  bar(ctx, x, y, t, h);
  bar(ctx, x + w - t, y, t, h);
  bar(ctx, x, south, door0 - x, t);
  bar(ctx, door1, south, x + w - door1, t);
  // batentes da porta e cantoneiras
  bar(ctx, door0 - t, south, t, TILE);
  bar(ctx, door1, south, t, TILE);
  for (const [cx, cy] of [
    [x - 1, y - 2],
    [x + w - 8, y - 2],
    [x - 1, south - 2],
    [x + w - 8, south - 2],
  ])
    bar(ctx, cx, cy, 9, 9);
}

export const CROWN_W = 17;
export const CROWN_H = CROWN.length;

/** Coroa sobre a sala, por cima da luz da noite (render/overlay.ts). `k` = px de tela por px da arte. */
export function drawCrown(ctx: CanvasRenderingContext2D, x: number, y: number, k: number): void {
  CROWN.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const c = INK[row[i]];
      if (!c) continue;
      const x0 = Math.round(x + i * k);
      const y0 = Math.round(y + j * k);
      ctx.fillStyle = c;
      ctx.fillRect(x0, y0, Math.round(x + (i + 1) * k) - x0, Math.round(y + (j + 1) * k) - y0);
    }
  });
}
