import { describe, expect, it } from 'vitest';
import { chiefFirst, isChiefRoom } from './chefe';

const agent = { name: 'Otávio', look: 'm' as const, seed: 1 };

describe('sala do chefe', () => {
  it('é a pasta chefe com agente fixo, no Windows ou não', () => {
    expect(isChiefRoom({ path: 'C:\\Users\\x\\escritorio\\chefe', agent })).toBe(true);
    expect(isChiefRoom({ path: '/e/Chefe/', agent })).toBe(true);
    expect(isChiefRoom({ path: '/e/chefe' })).toBe(false);
    expect(isChiefRoom({ path: '/e/chefe-antigo', agent })).toBe(false);
    expect(isChiefRoom(undefined)).toBe(false);
  });

  it('vem primeiro nas listas, sem mexer na ordem das outras', () => {
    const rooms = ['/e/ofertas', '/e/criativos', '/e/chefe', '/e/pedidos'].map((path) => ({ path, agent }));
    expect(chiefFirst(rooms, (r) => r).map((r) => r.path)).toEqual(['/e/chefe', '/e/ofertas', '/e/criativos', '/e/pedidos']);
  });
});
