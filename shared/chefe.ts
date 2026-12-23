// Sala do chefe (fork secoondsz): a pasta `chefe` de HABBLAUD_SALAS. O agente dela fala por todas as salas, então ela tem
// lugar próprio no prédio (client/src/world/layout/chief.ts) e no Painel, e o servidor escreve nela o quadro do escritório.
import type { RoomInfo } from './types';

export const CHIEF = 'chefe';

/** Nome da última pasta do caminho (Windows ou não). */
const folderOf = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';

/** Só a sala fixa, com agente próprio: um projeto qualquer chamado "chefe" continua uma sala comum. */
export function isChiefRoom(room: Pick<RoomInfo, 'path' | 'agent'> | undefined): boolean {
  return !!room?.agent && typeof room.path === 'string' && folderOf(room.path).toLowerCase() === CHIEF;
}

/** Nas listas, a sala do chefe vem primeiro; as outras seguem na ordem que já tinham. */
export function chiefFirst<T>(list: readonly T[], roomOf: (item: T) => Pick<RoomInfo, 'path' | 'agent'>): T[] {
  return [...list.filter((x) => isChiefRoom(roomOf(x))), ...list.filter((x) => !isChiefRoom(roomOf(x)))];
}
