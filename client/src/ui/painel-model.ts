// Aba Painel (fork secoondsz): a lógica pura de ui/painel.ts. Recebe o quadro do servidor (shared/painel.ts) e os
// agentes ao vivo, e decide o que espera você, quais portas estão fechadas e o que cada sala mostra.
import type { PainelBoard, PainelRoom, PainelTask } from '../../../shared/painel';
import type { AgentInfo } from '../../../shared/types';
import { CHIEF } from '../../../shared/chefe';

export interface RoomLook {
  /** Lugar na planta (grid-area); sem lugar, a sala entra no fim. */
  area?: string;
  /** Cor da sala (texto branco em cima passa de 4,5:1). */
  color: string;
  /** Piso claro. */
  tint: string;
  /** Desenho do ícone (path 24x24, traço). */
  icon: string;
}

const LOOKS: Record<string, RoomLook> = {
  'mineracao-br': { area: 'br', color: '#1B7A4B', tint: '#E4F2EA', icon: 'M7 4c7 0 13 6 13 13M4 20L15.5 8.5' },
  'mineracao-internacional': { area: 'in', color: '#0F6E84', tint: '#E1F0F4', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18' },
  ofertas: { area: 'of', color: '#B34700', tint: '#FBEADF', icon: 'M3 12V4h8l10 10-8 8zM7.5 8.5h.01' },
  criativos: { area: 'cr', color: '#B12A6B', tint: '#FAE5EF', icon: 'M4 5h16v14H4zM10 9l5 3-5 3z' },
  'trafego-pago': { area: 'me', color: '#2457D6', tint: '#E5ECFC', icon: 'M4 10v4h4l7 4V6L8 10zM18.5 9.5a4 4 0 0 1 0 5' },
  'trafego-google': { area: 'go', color: '#9C2F2F', tint: '#F8E7E5', icon: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5' },
  chefe: { color: '#171B21', tint: '#E3E6E9', icon: 'M4 20V9l8-5 8 5v11zM9 20v-6h6v6' },
  pedidos: { area: 'pe', color: '#5B3FA8', tint: '#ECE8F8', icon: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8' },
};
const OTHER: RoomLook = { color: '#4A535F', tint: '#E3E6E9', icon: 'M4 20V9l8-5 8 5v11zM9 20v-6h6v6' };

export const lookOf = (folder: string): RoomLook => LOOKS[folder.toLowerCase()] ?? OTHER;

/** O caminho de um produto pelas salas: cada porta da planta. */
/** "R$ 129,90" não quebra no meio. */
export const nb = (s: string): string => s.replace(/\$ (?=\d)/g, '$\u00a0');

export interface DoorSpec {
  from: string;
  to: string;
  /** Lugar da porta na planta larga e na do celular (painel.css: .pn-door--<at>). */
  at: string;
}
export const DOORS: DoorSpec[] = [
  { from: 'mineracao-br', to: 'ofertas', at: 'br-of' },
  { from: 'mineracao-internacional', to: 'ofertas', at: 'in-of' },
  { from: 'ofertas', to: 'criativos', at: 'of-cr' },
  { from: 'ofertas', to: 'trafego-pago', at: 'of-me' },
  { from: 'criativos', to: 'trafego-pago', at: 'cr-me' },
  { from: 'criativos', to: 'trafego-google', at: 'cr-go' },
];

/** A demanda que acabou de chegar: de que sala para qual, e por qual porta (o chefe manda direto, sem porta). */
export function passage(t: Pick<PainelTask, 'room' | 'from'>, rooms: readonly PainelRoom[]): { from: PainelRoom; to: PainelRoom; door?: DoorSpec } | undefined {
  const to = rooms.find((r) => r.path === t.room);
  const from = rooms.find((r) => r !== to && mentions(t.from, r));
  if (!to || !from || to.off || from.off) return undefined;
  const door = DOORS.find((d) => d.from === from.folder && d.to === to.folder);
  return door || from.folder === CHIEF ? { from, to, ...(door ? { door } : {}) } : undefined;
}

export type DoorState = 'parede' | 'trancada' | 'aberta';

const DAY = 24 * 60 * 60_000;

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** O texto fala desta sala? Pelo nome dela, pelo nome do agente ou, no tráfego, por "tráfego" sem dizer qual. */
export function mentions(text: string, room: Pick<PainelRoom, 'folder' | 'name' | 'agent'>): boolean {
  const t = ` ${plain(text).replace(/[^a-z0-9]+/g, ' ')} `;
  const has = (w: string) => t.includes(` ${plain(w).replace(/[^a-z0-9]+/g, ' ').trim()} `);
  if (has(room.name) || (room.agent && has(room.agent))) return true;
  if (room.folder === 'trafego-google') return has('google') || (has('trafego') && !has('meta'));
  if (room.folder === 'trafego-pago') return has('meta') || (has('trafego') && !has('google'));
  return room.folder === 'mineracao-br' ? has('mineracao br') : has(room.folder.replace(/-/g, ' '));
}

/** Trancada: a sala de origem espera você para passar adiante. Aberta: passou algo por ela nas últimas 24 h. */
export function doorState(d: DoorSpec, rooms: readonly PainelRoom[], tasks: readonly PainelTask[], now: number): DoorState {
  const from = rooms.find((r) => r.folder === d.from);
  const to = rooms.find((r) => r.folder === d.to);
  if (!from || !to || from.off || to.off) return 'parede';
  if (from.question && mentions(from.question.text, to)) return 'trancada';
  return tasks.some((t) => t.room === to.path && now - t.at < DAY && mentions(t.from, from)) ? 'aberta' : 'parede';
}

export interface DecisionButton {
  label: string;
  /** Mensagem que vai para o agente. */
  send: string;
  strong?: boolean;
}

export interface Decision {
  /** Muda quando a decisão muda (guarda o que você já respondeu ou dispensou). */
  key: string;
  room: PainelRoom;
  kind: 'permissao' | 'pergunta' | 'proposta' | 'pix';
  title: string;
  /** O que acontece se você aceitar, e as outras perguntas: nunca cortado (é onde aparece o gasto). */
  sub: string;
  /** De que produto ele está falando: o começo da resposta. */
  about: string;
  buttons: DecisionButton[];
  at: number;
}

/** Título = a pergunta; o resto (o que acontece se você aceitar, as outras perguntas) embaixo, sem cortar. */
export function splitQuestion(text: string): { title: string; sub: string } {
  const parts = text
    .split('\n')
    .flatMap((l) => l.split(/(?<=[.!?])\s+(?=["“(]?[\p{Lu}\d])/u))
    .map((s) => s.trim())
    .filter(Boolean);
  const asks = parts.filter((p) => p.includes('?'));
  const lead = parts.findIndex((p) => p.endsWith(':'));
  const i = asks.length > 1 && lead >= 0 ? lead : parts.findIndex((p) => p.includes('?'));
  const title = parts[i] ?? text;
  return { title: title.replace(/:$/, ''), sub: parts.filter((_, k) => k !== i).join(' ') };
}

export const money = (cents: number): string => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Tudo o que espera você, do que trava um agente agora para o que pode esperar. */
export function decisions(board: PainelBoard, agentOf: (room: PainelRoom) => AgentInfo | undefined): Decision[] {
  const out: Decision[] = [];
  for (const room of board.rooms) {
    if (room.off) continue;
    const agent = agentOf(room);
    const perm = agent?.permission;
    if (perm) {
      const q = perm.questions?.[0];
      out.push({ key: `p:${perm.id}`, room, kind: 'permissao', title: q ? q.question : perm.text || 'Precisa da sua permissão para continuar', sub: q ? '' : perm.title, about: '', buttons: [], at: Number.MAX_SAFE_INTEGER });
    } else if (agent?.reply && agent.status !== 'working') {
      const r = agent.reply;
      out.push({ key: `r:${r.id}`, room, kind: 'pergunta', title: r.ask, sub: '', about: r.recap ?? '', buttons: r.options.filter((o) => o.message).slice(0, 3).map((o, i) => ({ label: o.label, send: o.message!, strong: i === 0 })), at: r.at });
    } else if (room.question && agent?.status !== 'working') {
      const q = room.question;
      const { title, sub } = splitQuestion(q.text);
      // O começo da resposta diz de que produto ele está falando ("A página do produto está pronta").
      const about = room.last && !plain(q.text).startsWith(plain(room.last.text).slice(0, 40)) ? room.last.text : '';
      out.push({
        key: `q:${q.id}`,
        room,
        kind: 'pergunta',
        title,
        sub,
        about,
        buttons: q.kind === 'simnao' ? [{ label: 'Não', send: 'Não.' }, { label: 'Sim', send: 'Sim.', strong: true }] : [],
        at: q.at,
      });
    }
    for (const p of room.proposals) {
      out.push({
        key: `m:${room.folder}:${p.id}`,
        room,
        kind: 'proposta',
        title: `Mudar uma regra da sala: ${p.title.charAt(0).toLowerCase()}${p.title.slice(1)}`,
        sub: p.text ? p.text.charAt(0).toUpperCase() + p.text.slice(1) : '',
        about: '',
        buttons: [
          { label: 'Recusar', send: `Recuso a proposta "${p.id}" de cerebro/propostas.md. Não aplique e marque o status dela como recusada.` },
          { label: 'Aprovar', send: `Aprovo a proposta "${p.id}" de cerebro/propostas.md. Pode aplicar e marcar o status dela como aprovada.`, strong: true },
        ],
        at: 0,
      });
    }
  }
  const pix = board.pedidos.data?.pix ?? 0;
  const orders = board.rooms.find((r) => r.folder === 'pedidos');
  if (pix && orders && !orders.off) {
    const total = board.pedidos.data!.pixCents;
    out.push({ key: `x:${pix}:${total}`, room: orders, kind: 'pix', title: pix === 1 ? '1 Pix de compra esperando você pagar' : `${pix} Pix de compra esperando você pagar`, sub: total ? `Total de ${money(total)}. O pagamento é só com você, no painel de pedidos.` : 'O pagamento é só com você, no painel de pedidos.', about: '', buttons: [], at: Number.MAX_SAFE_INTEGER - 1 });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Pergunta parada há mais que isto fica recolhida em "mais antigas". */
export const OLD_MS = 5 * DAY;
export const isOld = (d: Decision, now: number): boolean => d.at > 0 && d.at < now && now - d.at > OLD_MS;

export function headline(n: number): string {
  return n === 0 ? 'Nada espera você agora' : n === 1 ? '1 decisão espera você' : `${n} decisões esperam você`;
}

/** "agora", "há 5 min", "há 3 h", "ontem", "há 4 dias". */
export function ago(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.max(1, dayDiff(at, now));
  return days === 1 ? 'ontem' : `há ${days} dias`;
}

function dayDiff(a: number, b: number): number {
  const d = (t: number) => new Date(new Date(t).getFullYear(), new Date(t).getMonth(), new Date(t).getDate()).getTime();
  return Math.round((d(b) - d(a)) / DAY);
}

const clock = (at: number) => `${new Date(at).getHours()}h${String(new Date(at).getMinutes()).padStart(2, '0')}`;

/** Prazo da demanda em palavras. */
export function dueText(due: number, now: number): { text: string; late: boolean } {
  const days = dayDiff(now, due);
  if (due < now) return { text: days === 0 ? `Venceu às ${clock(due)}` : days === -1 ? 'Venceu ontem' : `Venceu há ${-days} dias`, late: true };
  if (days === 0) return { text: `Hoje, ${clock(due)}`, late: false };
  return { text: days === 1 ? `Amanhã, ${clock(due)}` : `Em ${days} dias`, late: false };
}

/** Hora da passagem: "21h48" hoje, "ontem" ou "20/12" antes. */
export function passTime(at: number, now: number): string {
  const days = dayDiff(at, now);
  if (days <= 0) return clock(at);
  if (days === 1) return 'ontem';
  const d = new Date(at);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Demandas na ordem de quem vence primeiro; as terminadas (até 3) no fim. */
export function taskRows(tasks: readonly PainelTask[]): PainelTask[] {
  const open = tasks.filter((t) => t.state !== 'feita').sort((a, b) => (a.due ?? 0) - (b.due ?? 0));
  return [...open, ...tasks.filter((t) => t.state === 'feita').slice(0, 3)];
}

/** O que a sala está fazendo, em uma frase. */
export function roomLine(room: PainelRoom, agent: AgentInfo | undefined): string {
  if (room.off) return 'Sala desativada';
  if (agent?.permission || agent?.status === 'waiting') return 'Parou e espera a sua resposta';
  if (agent?.status === 'working' || agent?.status === 'shell') return agent.activity?.text || 'Trabalhando';
  return room.last?.text ?? (room.question ? splitQuestion(room.question.text).title : 'Sem conversa ainda');
}

export function roomSeen(room: PainelRoom, agent: AgentInfo | undefined, now: number): string {
  if (room.off) return '';
  if (agent?.status === 'working' || agent?.status === 'shell') return 'Trabalhando agora';
  return room.last ? `Falou ${ago(room.last.at, now)}` : agent ? 'Na sala' : 'Descansando';
}
