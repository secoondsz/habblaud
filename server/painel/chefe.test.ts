import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PainelRoom, PainelTask } from '../../shared/painel';
import { brief, ChiefBrief } from './chefe';

const now = new Date(2026, 11, 22, 20, 0).getTime();
const room = (folder: string, name: string, over: Partial<PainelRoom> = {}): PainelRoom => ({ path: `/e/${folder}`, folder, name, agent: 'Bia', proposals: [], memory: [], ...over });
const task = (over: Partial<PainelTask>): PainelTask => ({ id: 'x', room: '/e/ofertas', file: 'x.md', state: 'fazendo', title: 'Página nova', from: 'Mineração', at: now - 1000, due: now + 1000, ...over });
const input = (rooms: PainelRoom[], tasks: PainelTask[] = []) => ({ rooms, tasks, pedidos: { linked: false }, status: () => 'descansando', privateRoom: (p: string) => p.endsWith('pedidos'), now });

describe('quadro do chefe', () => {
  it('junta o que espera o Davi, as salas e as demandas', () => {
    const text = brief(input([room('chefe', 'Chefe'), room('ofertas', 'Ofertas', { question: { id: '1', text: 'Publico\ne passo?', kind: 'simnao', at: now }, last: { text: 'Pronta.', at: now } })], [task({ due: now - 1 })]));
    expect(text).toContain('**Ofertas** (Bia), desde 22/12 20:00: "Publico e passo?"');
    expect(text).toContain('**VENCIDA** **Ofertas** (Bia): Página nova, em `../ofertas/caixa-de-entrada/recebidas/x.md`');
    expect(text).not.toContain('**Chefe**');
  });

  it('da sala com dados de clientes, só o aviso', () => {
    const r = room('pedidos', 'Pedidos', { question: { id: '1', text: 'Mando para Maria, rua X?', kind: 'simnao', at: now }, last: { text: 'Maria, rua X', at: now } });
    const text = brief(input([r], [task({ room: '/e/pedidos', title: 'Trocar endereço da Maria', file: 'maria.md' })]));
    expect(text).toContain('tem uma pergunta na conversa da sala');
    expect(text).not.toMatch(/maria/i);
  });

  it('sem sala do chefe não grava nada; com ela, só quando muda', async () => {
    const base = mkdtempSync(join(tmpdir(), 'chefe-'));
    const path = join(base, 'chefe');
    let rooms: string[] = [];
    let text = 'a';
    const c = new ChiefBrief({ rooms: () => rooms, build: async () => text });
    expect(await c.tick()).toBe(false);
    expect(existsSync(path)).toBe(false);
    mkdirSync(path);
    rooms = [path];
    expect(await c.tick()).toBe(true);
    expect(await c.tick()).toBe(false);
    text = 'b';
    expect(await c.tick()).toBe(true);
    expect(readFileSync(join(path, 'quadro.md'), 'utf8')).toBe('b');
  });
});
