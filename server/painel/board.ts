// Quadro da aba Painel (fork secoondsz; tipos em shared/painel.ts). Só lê as pastas das salas (HABBLAUD_SALAS): nada
// aqui muda a regra de um agente. O que ele escreve no disco é só quando você clica: concluir move a demanda para
// feitas/ (o mesmo lugar que o agente usa) e renovar guarda o prazo novo em <dataDir>/painel.json.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { findQuestion, plainText, type PainelProposal, type PainelRoom, type PainelTask, type PainelTaskState } from '../../shared/painel';
import type { TerminalEntry } from '../../shared/types';
import { handoffOrigin, INBOX, RECEIVED } from '../chat/handoff';
import { createTerminalParser } from '../sources/terminal';

export const DONE = 'feitas';
/** Prazo de uma demanda que ninguém renovou. */
export const DUE_MS = 2 * 24 * 60 * 60_000;
/** Demanda terminada há mais que isto não entra mais no quadro. */
const DONE_KEEP_MS = 3 * 24 * 60 * 60_000;
/** Quanto do fim da conversa é lido para achar a última resposta (os prints vão dentro do transcript). */
const TAIL_BYTES = 3 * 1024 * 1024;
const FILE_MAX = 64 * 1024;
const ANSWER_MAX = 6_000;

export interface BoardDeps {
  rooms: () => readonly string[];
  roomName: (path: string) => string;
  agentName: (path: string) => string | undefined;
  /** Transcript da última conversa da sala. */
  lastSession: (path: string) => { file: string; sessionId: string; mtimeMs: number } | undefined;
  /** O agente da sala está trabalhando agora (a pergunta no meio do trabalho ainda não é para você). */
  busy: (path: string) => boolean;
  /** Sala com dados de clientes: as anotações dela não vão para o Painel. */
  privateRoom?: (path: string) => boolean;
  /** Onde os prazos renovados ficam. */
  stateFile: string;
  now?: () => number;
}

function head(file: string, max = FILE_MAX): string {
  try {
    return readFileSync(file, 'utf8').slice(0, max);
  } catch {
    return '';
  }
}

/** O fim do arquivo, a partir de uma linha inteira. */
export function readTail(file: string, max = TAIL_BYTES): string {
  const size = statSync(file).size;
  if (size <= max) return readFileSync(file, 'utf8');
  const buf = Buffer.alloc(max);
  const fd = openSync(file, 'r');
  try {
    readSync(fd, buf, 0, max, size - max);
  } finally {
    closeSync(fd);
  }
  const text = buf.toString('utf8');
  return text.slice(text.indexOf('\n') + 1);
}

/** A última resposta do agente e se você já escreveu depois dela. */
export function lastAnswer(entries: readonly TerminalEntry[]): { text: string; at: number; answered: boolean; id: string } | undefined {
  let answered = false;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === 'user' && e.text.trim()) answered = true;
    if (e.kind === 'assistant' && e.text.trim()) return { text: e.text, at: e.at, answered, id: e.id };
  }
  return undefined;
}

/** Título da demanda: "# Demanda: criativos do produto" ou o nome do arquivo sem a data. */
export function taskTitle(text: string, file: string): string {
  const m = /^#\s*(?:demanda\s*:\s*)?(.+)$/im.exec(text);
  const raw = m ? plainText(m[1]) : basename(file).replace(/\.\w+$/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-/g, ' ');
  return (raw.charAt(0).toUpperCase() + raw.slice(1)).slice(0, 140);
}

/** Propostas ainda "aguardando" em cerebro/propostas.md ("## 2026-12-22: título" e "- **Status:** aguardando o Davi"). */
export function pendingProposals(text: string): PainelProposal[] {
  const out: PainelProposal[] = [];
  for (const sec of text.split(/^##\s+/m).slice(1)) {
    const title = sec.split('\n', 1)[0].trim();
    if (!/\*{0,2}status:?\*{0,2}:?\s*aguardando/i.test(sec)) continue;
    const change = /\*{0,2}o que mudar:?\*{0,2}:?\s*(.+)/i.exec(sec)?.[1] ?? '';
    const clean = plainText(title).replace(/^\d{4}-\d{2}-\d{2}\s*[:·-]?\s*/, '');
    out.push({ id: title.slice(0, 80), title: clean.charAt(0).toUpperCase() + clean.slice(1), text: plainText(change).split(/(?<=[.!?])\s/)[0]?.slice(0, 220) ?? '' });
  }
  return out;
}

/** Arquivos do cérebro que dizem mais sobre o agora, na ordem. */
const MEMORY_ORDER = ['resumo.md', 'aprendizados.md', 'pendencias.md', 'decisoes.md'];

/** As últimas anotações de um arquivo do cérebro (marcadores de primeiro nível, sem as já riscadas). */
export function memoryLines(text: string, max = 3): string[] {
  const bullets = text
    .split('\n')
    .filter((l) => /^(?:[-*]|\d+\.)\s+\S/.test(l) && !/^[-*]\s+\[[xX]\]/.test(l))
    .map((l) => plainText(l))
    .filter((l) => l.length > 3 && !/_{3,}/.test(l));
  return bullets.slice(-max).map((l) => (l.length > 170 ? `${l.slice(0, 168).replace(/\s+\S*$/, '')}…` : l));
}

function roomMemory(path: string): { lines: string[]; file?: string } {
  const dir = join(path, 'cerebro');
  let names: string[];
  try {
    names = readdirSync(dir).filter((f) => /\.md$/i.test(f) && f !== 'propostas.md');
  } catch {
    return { lines: [] };
  }
  const rank = (f: string) => (MEMORY_ORDER.indexOf(f) + MEMORY_ORDER.length + 1) % (MEMORY_ORDER.length + 1);
  names.sort((a, b) => {
    const ra = MEMORY_ORDER.includes(a) ? rank(a) : 99;
    const rb = MEMORY_ORDER.includes(b) ? rank(b) : 99;
    return ra - rb || statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs;
  });
  for (const f of names) {
    const lines = memoryLines(head(join(dir, f)));
    if (lines.length) return { lines, file: `cerebro/${f}` };
  }
  return { lines: [] };
}

const FOLDERS: Record<PainelTaskState, string> = { fila: '', fazendo: RECEIVED, feita: DONE };

export class Board {
  private answers = new Map<string, { mtimeMs: number; v: ReturnType<typeof lastAnswer> }>();
  private due: Record<string, number>;

  constructor(private d: BoardDeps) {
    this.due = {};
    try {
      const raw = JSON.parse(readFileSync(d.stateFile, 'utf8')) as { prazos?: Record<string, unknown> };
      for (const [k, v] of Object.entries(raw.prazos ?? {})) if (typeof v === 'number') this.due[k] = v;
    } catch {
      /* primeira vez */
    }
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private key(room: string, file: string): string {
    return `${basename(room)}/${file}`;
  }

  private answer(path: string): { session: string; v: NonNullable<ReturnType<typeof lastAnswer>> } | undefined {
    const s = this.d.lastSession(path);
    if (!s) return undefined;
    let hit = this.answers.get(s.file);
    if (!hit || hit.mtimeMs !== s.mtimeMs) {
      const parser = createTerminalParser();
      const entries: TerminalEntry[] = [];
      try {
        for (const line of readTail(s.file).split('\n')) {
          if (!line.trim()) continue;
          try {
            entries.push(...parser.push(line));
          } catch {
            /* linha estranha: pula */
          }
        }
      } catch {
        return undefined;
      }
      hit = { mtimeMs: s.mtimeMs, v: lastAnswer(entries) };
      this.answers.set(s.file, hit);
    }
    return hit.v ? { session: s.sessionId, v: hit.v } : undefined;
  }

  rooms(): PainelRoom[] {
    return this.d.rooms().map((path) => {
      const rules = head(join(path, 'CLAUDE.md'), 4_000);
      const ans = this.answer(path);
      const q = ans && !ans.v.answered && !this.d.busy(path) ? findQuestion(ans.v.text) : undefined;
      const firstLine = ans ? plainText(ans.v.text.split(/\n\s*\n/)[0] ?? '') : '';
      const memory: ReturnType<typeof roomMemory> = this.d.privateRoom?.(path) ? { lines: [] } : roomMemory(path);
      return {
        path,
        folder: basename(path),
        name: this.d.roomName(path),
        agent: this.d.agentName(path),
        ...(/sala desativada/i.test(rules) ? { off: true as const } : {}),
        ...(ans && firstLine ? { last: { text: firstLine.length > 150 ? `${firstLine.slice(0, 148).replace(/\s+\S*$/, '')}…` : firstLine, at: ans.v.at } } : {}),
        ...(ans ? { answer: ans.v.text.slice(0, ANSWER_MAX) } : {}),
        ...(ans && q ? { question: { ...q, id: `${ans.session.slice(0, 8)}:${ans.v.id}`, at: ans.v.at } } : {}),
        proposals: pendingProposals(head(join(path, 'cerebro', 'propostas.md'))),
        memory: memory.lines,
        ...(memory.file ? { memoryFile: memory.file } : {}),
      };
    });
  }

  tasks(): PainelTask[] {
    const now = this.now();
    const out: PainelTask[] = [];
    for (const room of this.d.rooms()) {
      for (const state of ['fila', 'fazendo', 'feita'] as const) {
        const dir = join(room, INBOX, FOLDERS[state]);
        let files: string[];
        try {
          files = readdirSync(dir).filter((f) => /\.(md|txt)$/i.test(f) && !/^[._]/.test(f));
        } catch {
          continue;
        }
        for (const file of files) {
          let at: number;
          try {
            at = statSync(join(dir, file)).mtimeMs;
          } catch {
            continue;
          }
          if (state === 'feita' && now - at > DONE_KEEP_MS) continue;
          const text = head(join(dir, file), 4_000);
          const key = this.key(room, file);
          out.push({ id: key, room, file, state, title: taskTitle(text, file), from: handoffOrigin(text), at, ...(state === 'feita' ? {} : { due: this.due[key] ?? at + DUE_MS }) });
        }
      }
    }
    return out.sort((a, b) => b.at - a.at);
  }

  /** Só salas conhecidas e nomes simples de arquivo: nada de sair da caixa de entrada. */
  private find(room: unknown, file: unknown): { room: string; file: string; state: 'fila' | 'fazendo' } | undefined {
    if (typeof room !== 'string' || typeof file !== 'string' || basename(file) !== file || /[\\/]/.test(file) || !/\.(md|txt)$/i.test(file)) return undefined;
    const path = this.d.rooms().find((r) => r === room);
    if (!path) return undefined;
    for (const state of ['fazendo', 'fila'] as const) if (existsSync(join(path, INBOX, FOLDERS[state], file))) return { room: path, file, state };
    return undefined;
  }

  /** Mais 2 dias a partir de agora. */
  renew(room: unknown, file: unknown): number | undefined {
    const t = this.find(room, file);
    if (!t) return undefined;
    const due = this.now() + DUE_MS;
    this.due[this.key(t.room, t.file)] = due;
    this.save();
    return due;
  }

  /** Você deu por terminada: vai para feitas/, sem apagar nada. */
  finish(room: unknown, file: unknown): boolean {
    const t = this.find(room, file);
    if (!t) return false;
    const dir = join(t.room, INBOX, DONE);
    mkdirSync(dir, { recursive: true });
    let name = t.file;
    for (let i = 2; existsSync(join(dir, name)); i++) name = t.file.replace(/(\.\w+)$/, `-${i}$1`);
    renameSync(join(t.room, INBOX, FOLDERS[t.state], t.file), join(dir, name));
    delete this.due[this.key(t.room, t.file)];
    this.save();
    return true;
  }

  private save(): void {
    // Prazos de demandas que já não existem saem junto (30 dias de folga).
    const cut = this.now() - 30 * 24 * 60 * 60_000;
    for (const [k, v] of Object.entries(this.due)) if (v < cut) delete this.due[k];
    mkdirSync(join(this.d.stateFile, '..'), { recursive: true });
    writeFileSync(this.d.stateFile, JSON.stringify({ prazos: this.due }, null, 2));
  }
}
