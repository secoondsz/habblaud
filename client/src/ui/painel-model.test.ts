import { describe, expect, it } from 'vitest';
import type { PainelBoard, PainelRoom, PainelTask } from '../../../shared/painel';
import type { AgentInfo } from '../../../shared/types';
import { ago, decisions, DOORS, doorState, dueText, headline, isOld, mentions, nb, passage, splitQuestion, taskRows } from './painel-model';

const now = new Date(2026, 11, 22, 20, 0).getTime();
const HR = 3_600_000;
const room = (folder: string, name: string, agent: string, over: Partial<PainelRoom> = {}): PainelRoom => ({ path: `/e/${folder}`, folder, name, agent, proposals: [], memory: [], ...over });
const ofertas = room('ofertas', 'Ofertas', 'Bia', { question: { id: '1', text: 'Publico e passo para Criativos e Tráfego?', kind: 'simnao', at: now - HR }, last: { text: 'A página do produto está pronta.', at: now - HR } });
const criativos = room('criativos', 'Criativos', 'Léo');
const meta = room('trafego-pago', 'Tráfego Meta', 'Tiago');
const google = room('trafego-google', 'Tráfego Google', 'Gabriel');
const board = (rooms: PainelRoom[], over: Partial<PainelBoard> = {}): PainelBoard => ({ at: now, rooms, tasks: [], pedidos: { linked: false }, ...over });
const task = (over: Partial<PainelTask>): PainelTask => ({ id: 'x', room: '/e/criativos', file: 'x.md', state: 'fazendo', title: 'x', from: 'Ofertas (Bia)', at: now - HR, ...over });
const none = () => undefined;

describe('demanda que atravessa a planta', () => {
  const chefe = room('chefe', 'Chefe', 'Otávio');
  const all = [ofertas, criativos, meta, google, chefe];

  it('vai pela porta entre as duas salas', () => {
    const p = passage(task({ room: '/e/criativos', from: 'Ofertas (Bia)' }), all);
    expect([p?.from.folder, p?.to.folder, p?.door?.at]).toEqual(['ofertas', 'criativos', 'of-cr']);
  });

  it('do chefe vai direto; sem porta ou sem dono, nada anda', () => {
    const p = passage(task({ room: '/e/trafego-google', from: 'Chefe (Otávio)' }), all);
    expect([p?.from.folder, p?.to.folder, p?.door]).toEqual(['chefe', 'trafego-google', undefined]);
    expect(passage(task({ room: '/e/ofertas', from: 'Tráfego Google (Gabriel)' }), all)).toBeUndefined();
    expect(passage(task({ room: '/e/criativos', from: 'Davi' }), all)).toBeUndefined();
    expect(passage(task({ room: '/e/criativos', from: 'Ofertas (Bia)' }), [ofertas, { ...criativos, off: true }])).toBeUndefined();
  });
});

it('valor em dinheiro não quebra no meio', () => {
  expect(nb('A R$ 50,00 ou US$ 9 mais frete')).toBe('A R$\u00a050,00 ou US$\u00a09 mais frete');
});

describe('decisões', () => {
  it('sim ou não vira botão e diz de que produto é', () => {
    const [d] = decisions(board([ofertas]), none);
    expect(d).toMatchObject({ kind: 'pergunta', title: 'Publico e passo para Criativos e Tráfego?', sub: '', about: 'A página do produto está pronta.' });
    expect(d.buttons.map((b) => b.label)).toEqual(['Não', 'Sim']);
  });

  it('o que custa dinheiro nunca some do texto', () => {
    expect(splitQuestion('Aprova esses 5? Se sim, baixo os 5 (100 créditos) e passo para o Gabriel.')).toEqual({ title: 'Aprova esses 5?', sub: 'Se sim, baixo os 5 (100 créditos) e passo para o Gabriel.' });
    expect(splitQuestion('Preciso de duas respostas:\nLoja: vai na loja 1?\nPreço: R$ 50,00?')).toEqual({ title: 'Preciso de duas respostas', sub: 'Loja: vai na loja 1? Preço: R$ 50,00?' });
  });

  it('agente trabalhando não espera você; pedido de permissão vem primeiro', () => {
    expect(decisions(board([ofertas]), () => ({ status: 'working' }) as AgentInfo)).toEqual([]);
    const perm = { status: 'waiting', permission: { id: 'p', title: 'Bash(x)', text: 'Rodar um comando' } } as unknown as AgentInfo;
    const list = decisions(board([ofertas, room('pedidos', 'Pedidos', 'Carla')]), (r) => (r.folder === 'pedidos' ? perm : undefined));
    expect(list.map((d) => d.kind)).toEqual(['permissao', 'pergunta']);
  });

  it('proposta e Pix entram; sala desativada não', () => {
    const p = room('criativos', 'Criativos', 'Léo', { proposals: [{ id: '2026-12-22: usar o watch', title: 'Usar o watch', text: 'liberar a skill.' }] });
    const list = decisions(board([p, room('pedidos', 'Pedidos', 'Carla'), { ...ofertas, folder: 'campanhas', off: true }], { pedidos: { linked: true, data: { semVinculo: 0, aComprar: 0, pix: 2, pixCents: 4590, comprado: 0, comRastreio: 0, maisAntigoHoras: null } } }), none);
    expect(list.map((d) => d.kind)).toEqual(['pix', 'proposta']);
    expect(list[0].sub).toContain('45,90');
    expect(list[1].buttons[1].send).toContain('"2026-12-22: usar o watch"');
  });

  it('pergunta de mais de 5 dias fica recolhida', () => {
    const [d] = decisions(board([{ ...ofertas, question: { ...ofertas.question!, at: now - 9 * 24 * HR } }]), none);
    expect(isOld(d, now)).toBe(true);
    expect(headline(0)).toBe('Nada espera você agora');
  });
});

describe('portas', () => {
  const rooms = [ofertas, criativos, meta, google];
  const door = (from: string, to: string) => DOORS.find((d) => d.from === from && d.to === to)!;

  it('trancada para quem a pergunta cita', () => {
    expect(doorState(door('ofertas', 'criativos'), rooms, [], now)).toBe('trancada');
    expect(doorState(door('ofertas', 'trafego-pago'), rooms, [], now)).toBe('trancada');
  });

  it('aberta quando passou algo nas últimas 24 h', () => {
    const quiet = [{ ...ofertas, question: undefined }, criativos, meta, google];
    expect(doorState(door('ofertas', 'criativos'), quiet, [task({})], now)).toBe('aberta');
    expect(doorState(door('ofertas', 'criativos'), quiet, [task({ at: now - 30 * HR })], now)).toBe('parede');
  });

  it('sabe de qual tráfego se fala', () => {
    expect(mentions('passo para o Tráfego Google', meta)).toBe(false);
    expect(mentions('passo para o Tráfego Google', google)).toBe(true);
    expect(mentions('mando para o Tiago', meta)).toBe(true);
    expect(mentions('e passo para o leo agora', criativos)).toBe(true);
  });
});

describe('datas e lista', () => {
  it('prazo em palavras', () => {
    expect(dueText(now + HR, now)).toEqual({ text: 'Hoje, 21h00', late: false });
    expect(dueText(now + 24 * HR, now).text).toBe('Amanhã, 20h00');
    expect(dueText(now - 24 * HR, now)).toEqual({ text: 'Venceu ontem', late: true });
  });

  it('tempo passado', () => {
    expect([ago(now - 5_000, now), ago(now - 5 * 60_000, now), ago(now - 3 * HR, now), ago(now - 26 * HR, now)]).toEqual(['agora', 'há 5 min', 'há 3 h', 'ontem']);
  });

  it('quem vence primeiro no alto, as feitas no fim', () => {
    expect(taskRows([task({ id: 'f', state: 'feita' }), task({ id: 'b', due: 20 }), task({ id: 'a', due: 10 })]).map((t) => t.id)).toEqual(['a', 'b', 'f']);
  });
});
