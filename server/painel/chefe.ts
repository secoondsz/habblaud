// Sala do chefe (fork secoondsz): se existir uma sala `chefe`, o escritório escreve nela o `quadro.md`, com o que espera
// você, o que cada sala disse por último e as demandas abertas. Assim o chefe sabe como está tudo lendo um arquivo só, em
// vez de abrir a conversa de cada sala. O arquivo vai para o backup junto com a sala: das salas com dados de clientes
// (`<!-- arquivo: nao -->`) só entram contagens e o aviso de que há uma pergunta, nunca o texto.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { CHIEF } from '../../shared/chefe';
import type { PainelPedidos, PainelRoom, PainelTask } from '../../shared/painel';
import { errMsg, log } from '../log';

export const BRIEF = 'quadro.md';

export interface BriefInput {
  rooms: readonly PainelRoom[];
  tasks: readonly PainelTask[];
  pedidos: PainelPedidos;
  /** "trabalhando", "na sala" ou "descansando". */
  status: (path: string) => string;
  privateRoom: (path: string) => boolean;
  now: number;
}

const two = (n: number) => String(n).padStart(2, '0');
const when = (at: number) => {
  const d = new Date(at);
  return `${two(d.getDate())}/${two(d.getMonth() + 1)} ${two(d.getHours())}:${two(d.getMinutes())}`;
};
const one = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();
const list = (lines: string[], none: string) => (lines.length ? lines.map((l) => `- ${l}`).join('\n') : none);

/** O quadro em markdown (sem a hora em que foi escrito: ela mudaria o arquivo à toa). */
export function brief(i: BriefInput): string {
  const rooms = i.rooms.filter((r) => !r.off && r.folder !== CHIEF);
  const who = (r: PainelRoom) => (r.agent ? `**${r.name}** (${r.agent})` : `**${r.name}**`);
  const waiting: string[] = [];
  for (const r of rooms) {
    if (r.question) waiting.push(`${who(r)}, desde ${when(r.question.at)}: ${i.privateRoom(r.path) ? 'tem uma pergunta na conversa da sala' : `"${one(r.question.text)}"`}`);
    for (const p of r.proposals) waiting.push(`${who(r)}, mudança de regra (cerebro/propostas.md): ${one(p.title)}`);
  }
  const d = i.pedidos.data;
  if (d?.pix) waiting.push(`**Pedidos**: ${d.pix} Pix de compra para pagar${d.pixCents ? `, total de R$ ${(d.pixCents / 100).toFixed(2).replace('.', ',')}` : ''}`);
  const tasks = i.tasks.filter((t) => t.state !== 'feita' && rooms.some((r) => r.path === t.room));
  return [
    '# Quadro do escritório',
    '',
    'Escrito sozinho pelo escritório. Não edite: a próxima atualização apaga.',
    '',
    '## Espera o Davi',
    '',
    list(waiting, 'Nada.'),
    '',
    '## Salas',
    '',
    list(
      rooms.map((r) => `${who(r)}, pasta \`../${r.folder}/\`: ${i.status(r.path)}.${r.last ? ` Falou por último em ${when(r.last.at)}${i.privateRoom(r.path) ? '.' : `: "${one(r.last.text)}"`}` : ' Ainda sem conversa.'}`),
      'Nenhuma.',
    ),
    '',
    '## Demandas abertas',
    '',
    list(
      tasks.map((t) => {
        const r = rooms.find((x) => x.path === t.room)!;
        const late = t.due !== undefined && t.due < i.now;
        const title = i.privateRoom(t.room) ? 'uma demanda' : `${t.title}, em \`../${basename(t.room)}/caixa-de-entrada/${t.state === 'fila' ? '' : 'recebidas/'}${t.file}\``;
        return `${late ? '**VENCIDA** ' : ''}${who(r)}: ${title}. Pedida por ${t.from} em ${when(t.at)}${t.due ? `, prazo ${when(t.due)}` : ''}.`;
      }),
      'Nenhuma.',
    ),
    '',
    '## Pedidos',
    '',
    d ? `${d.semVinculo} sem vínculo, ${d.aComprar} a comprar, ${d.pix} com Pix a pagar, ${d.comprado} comprados, ${d.comRastreio} com rastreio.` : 'O painel de pedidos não está ligado no Painel.',
    '',
  ].join('\n');
}

export interface ChiefDeps {
  rooms: () => readonly string[];
  build: () => Promise<string>;
  intervalMs?: number;
}

/** Mantém o quadro da sala do chefe em dia; só grava quando muda. Sem a sala, não faz nada. */
export class ChiefBrief {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private d: ChiefDeps) {}

  start(): void {
    if (this.timer) return;
    setTimeout(() => void this.tick(), 4_000).unref?.();
    this.timer = setInterval(() => void this.tick(), this.d.intervalMs ?? 30_000);
    this.timer.unref?.();
  }

  async tick(): Promise<boolean> {
    const room = this.d.rooms().find((r) => basename(r).toLowerCase() === CHIEF);
    if (!room) return false;
    try {
      const text = await this.d.build();
      const file = join(room, BRIEF);
      let old = '';
      try {
        old = readFileSync(file, 'utf8');
      } catch {
        /* primeira vez */
      }
      if (old === text) return false;
      writeFileSync(file, text);
      return true;
    } catch (err) {
      log.warnOnce('chefe:quadro', `Quadro do chefe: não deu para gravar (${errMsg(err)}).`);
      return false;
    }
  }
}
