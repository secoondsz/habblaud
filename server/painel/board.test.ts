import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Board, DUE_MS, lastAnswer, memoryLines, pendingProposals, taskTitle } from './board';

const line = (type: 'user' | 'assistant', text: string, i: number) =>
  JSON.stringify({ type, uuid: `u${i}`, timestamp: new Date(1_700_000_000_000 + i * 1000).toISOString(), sessionId: 's', message: { role: type, content: type === 'user' ? text : [{ type: 'text', text }] } });

function setup(opts: { talk?: string[]; busy?: boolean } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'painel-'));
  const room = join(base, 'criativos');
  mkdirSync(join(room, 'caixa-de-entrada', 'recebidas'), { recursive: true });
  mkdirSync(join(room, 'cerebro'), { recursive: true });
  writeFileSync(join(room, 'CLAUDE.md'), '# Operação: Criativos');
  writeFileSync(join(room, 'caixa-de-entrada', 'recebidas', '2026-12-22-produto.md'), '# Demanda: 5 vídeos do produto\n\n**De:** Ofertas (Bia)\n');
  const session = join(base, 's.jsonl');
  writeFileSync(session, (opts.talk ?? ['user:faz 5', 'assistant:Fiz.\n\nPosso passar para o Gabriel?']).map((t, i) => line(t.split(':')[0] as 'user', t.slice(t.indexOf(':') + 1), i)).join('\n'));
  let now = Date.now();
  const stateFile = join(base, 'dados', 'painel.json');
  const make = () =>
    new Board({
      rooms: () => [room],
      roomName: () => 'Criativos',
      agentName: () => 'Léo',
      lastSession: () => ({ file: session, sessionId: 'abcdefgh-1', mtimeMs: 1 }),
      busy: () => !!opts.busy,
      stateFile,
      now: () => now,
    });
  return { room, make, board: make(), later: (ms: number) => (now += ms), now: () => now };
}

describe('quadro do Painel', () => {
  it('mostra a pergunta que ficou sem resposta', () => {
    const r = setup().board.rooms()[0];
    expect(r.question).toMatchObject({ text: 'Posso passar para o Gabriel?', kind: 'simnao' });
    expect(r.agent).toBe('Léo');
    expect(r.last?.text).toBe('Fiz.');
  });

  it('some quando você responde ou quando o agente está trabalhando', () => {
    expect(setup({ talk: ['assistant:Posso?', 'user:pode'] }).board.rooms()[0].question).toBeUndefined();
    expect(setup({ busy: true }).board.rooms()[0].question).toBeUndefined();
  });

  it('demanda vira tarefa com prazo de 2 dias, que dá para renovar e fica guardado', () => {
    const s = setup();
    const t = s.board.tasks()[0];
    expect(t).toMatchObject({ title: '5 vídeos do produto', from: 'Ofertas (Bia)', state: 'fazendo' });
    expect(t.due).toBe(t.at + DUE_MS);
    s.later(DUE_MS * 2);
    expect(s.board.renew(s.room, t.file)).toBe(s.now() + DUE_MS);
    expect(s.make().tasks()[0].due).toBe(s.now() + DUE_MS);
  });

  it('concluir move para feitas, sem apagar nem sobrescrever', () => {
    const s = setup();
    mkdirSync(join(s.room, 'caixa-de-entrada', 'feitas'));
    writeFileSync(join(s.room, 'caixa-de-entrada', 'feitas', '2026-12-22-produto.md'), 'outra');
    expect(s.board.finish(s.room, '2026-12-22-produto.md')).toBe(true);
    expect(existsSync(join(s.room, 'caixa-de-entrada', 'feitas', '2026-12-22-produto-2.md'))).toBe(true);
    expect(s.board.tasks().every((t) => t.state === 'feita')).toBe(true);
  });

  it('não sai da caixa de entrada', () => {
    const s = setup();
    for (const bad of ['../CLAUDE.md', '..\\CLAUDE.md', 'recebidas/2026-12-22-produto.md', '', 'x.js', 7]) expect(s.board.finish(s.room, bad)).toBe(false);
    expect(s.board.finish('/etc', 'passwd.md')).toBe(false);
    expect(existsSync(join(s.room, 'CLAUDE.md'))).toBe(true);
  });

  it('demanda feita há mais de 3 dias sai do quadro', () => {
    const s = setup();
    s.board.finish(s.room, '2026-12-22-produto.md');
    const f = join(s.room, 'caixa-de-entrada', 'feitas', '2026-12-22-produto.md');
    const old = Date.now() / 1000 - 4 * 86_400;
    utimesSync(f, old, old);
    expect(s.board.tasks()).toEqual([]);
  });
});

describe('leitura dos arquivos', () => {
  it('título da demanda', () => {
    expect(taskTitle('# Demanda: **produto** novo', 'x.md')).toBe('Soquete novo');
    expect(taskTitle('sem título', '2026-12-22-carteira-ganchos.md')).toBe('Carteira ganchos');
  });

  it('só as propostas que esperam você', () => {
    const md = '# P\n\n## 2026-12-22: liberar o watch\n- **O que mudar:** liberar a skill `watch`. Hoje não dá.\n- **Status:** aguardando o Davi.\n\n## 2026-12-01: outra\n- **O que mudar:** x\n- **Status:** aprovada.';
    expect(pendingProposals(md)).toEqual([{ id: '2026-12-22: liberar o watch', title: 'Liberar o watch', text: 'liberar a skill watch.' }]);
  });

  it('memória: últimas anotações, sem as riscadas', () => {
    expect(memoryLines('# x\n- primeira nota\n- [x] já feito\n- segunda nota\n  - detalhe\n- terceira nota\n- quarta nota')).toEqual(['segunda nota', 'terceira nota', 'quarta nota']);
  });

  it('última resposta', () => {
    expect(lastAnswer([])).toBeUndefined();
  });
});
