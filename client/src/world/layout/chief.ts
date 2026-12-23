// Sala do chefe (fork secoondsz): um gabinete só, numa ala separada do prédio (uma coluna de jardim entre ela e as outras
// salas; ver Sim.chiefSlot) e com moldura dourada (render/chief-frame.ts). Simétrica: a mesa grande no centro, de frente
// para a porta, tapete vermelho até ela, duas poltronas para quem vem conversar e duas mesas de apoio. Sempre ao norte.
import type { RoomTheme } from '../../art/api';
import { DOOR_W, DOOR_X, TILE } from '../constants';
import { AreaBuilder } from './builder';
import { slotRect } from './geometry';
import type { AreaLayout } from './types';

export const CHIEF_THEME: RoomTheme = {
  carpet: '#2f4166',
  carpet2: '#8f2f3b',
  wall: { base: '#efe2c6', trim: '#b8862f', pattern: 'wood_panel' },
  accent: '#d9a93a',
  deskVariant: 'dark',
  chairVariant: 'red',
};

export function layoutChiefRoom(room: { id: string; slot: number; seed: number }, theme: RoomTheme = CHIEF_THEME): AreaLayout {
  const rect = slotRect(room.slot);
  const b = new AreaBuilder(room.id, 'room', rect);
  const area = b.area;
  area.side = 'north';
  area.frame = 'gold';

  // ---- piso de madeira; tapete azul com barra dourada sob a mesa e o vermelho até a porta
  b.floor('wood', 0, 0, 16, 12, room.seed);
  b.rug(3.75, 3.1, 8.5, 5.3, theme.accent, room.seed);
  b.rug(4.1, 3.4, 7.8, 4.7, theme.carpet, room.seed + 1);
  b.rug(DOOR_X - 0.25, 8.6, DOOR_W + 0.5, 2.3, theme.carpet2, room.seed + 2);

  // ---- paredes
  b.face(0.5, 15, theme.wall);
  b.south(0.5, 15, 11, theme.wall, [{ lx: DOOR_X, w: DOOR_W }]);
  b.cap(0, 0, 0.5, 12, theme.wall);
  b.cap(15.5, 0, 0.5, 12, theme.wall);
  b.walk(1, 2, 14, 9);
  area.door = { x: rect.x + DOOR_X, y: rect.y + 11, w: DOOR_W, h: 1 };
  b.walk(DOOR_X, 11, DOOR_W, 1);

  area.signId = b.wall('sign', 8, undefined, { order: 0.95 });
  b.wall('whiteboard', 4.5, undefined, { order: 0.6 });
  b.wall('clock', 10, undefined, { order: 0.7 });
  b.wall('painting', 12, undefined, { order: 0.5 });
  b.wall('light_switch', DOOR_X - 0.5, 'on', { ly: 12, on: 'south', order: 0.8 });
  b.spot('switch', DOOR_X - 1, 10, 'down', { dy: -1 });
  b.spot('whiteboard', 4, 2, 'up', { dx: 8, dy: 2 });

  // ---- a mesa do chefe, de frente para a porta, entre duas luminárias
  const main = b.furn('desk_back', 7, 5, theme.deskVariant, { order: 0.35, seat: 'N0' });
  b.seat('desk', 'office_chair_front', 7, 4, 'down', theme.chairVariant, { dx: TILE / 2, deskId: main, rank: 0, side: 'N', order: 0.55 });
  b.furn('floor_lamp', 5, 5, undefined, { order: 0.34 });
  b.furn('floor_lamp', 10, 5, undefined, { order: 0.34 });
  // poltronas de quem vem conversar com ele (também servem de lugar extra)
  b.seat('nook', 'armchair', 7, 7, 'up', 'up', { order: 0.65 });
  b.seat('nook', 'armchair', 8, 7, 'up', 'up', { order: 0.66 });

  // ---- mesas de apoio, uma de cada lado (subagentes)
  for (const [lx, rank] of [
    [2, 1],
    [12, 2],
  ] as const) {
    const desk = b.furn('desk', lx, 7, theme.deskVariant, { order: 0.4, seat: `S${rank}` });
    b.seat('desk', 'office_chair', lx, 8, 'up', theme.chairVariant, { dx: TILE / 2, deskId: desk, rank, side: 'S', order: 0.6 });
  }

  // ---- em volta: estante, arquivo, plantas nos cantos e duas poltronas de leitura
  b.furn('bookshelf', 1, 2, undefined, { order: 0.25 });
  b.spot('shelf', 1, 3, 'up', { dx: 8, dy: -2 });
  b.furn('plant_tall', 14, 2, 'bonsai', { order: 0.2 });
  b.furn('binder_shelf', 14, 4, undefined, { order: 0.3 });
  b.furn('filing_cabinet', 1, 5, undefined, { order: 0.3 });
  b.furn('plant_tall', 1, 10, 'palm', { order: 0.21 });
  b.furn('plant_tall', 14, 10, 'palm', { order: 0.21 });
  b.seat('nook', 'armchair', 3, 10, 'up', 'up', { order: 0.67 });
  b.seat('nook', 'armchair', 12, 10, 'up', 'up', { order: 0.68 });
  b.furn('plant_small', 4, 10, 'flower', { order: 0.22 });
  b.furn('plant_small', 11, 10, 'flower', { order: 0.22 });

  b.spot('stand', 5, 9, 'up', { dy: -2 });
  b.spot('stand', 10, 9, 'up', { dy: -2 });
  b.spot('stand', 12, 4, 'left');

  area.shade = { x: rect.x * TILE, y: rect.y * TILE, w: rect.w * TILE, h: rect.h * TILE - TILE };
  return b.build();
}
