// Painel do escritório (fork secoondsz): o que o servidor (server/painel/) manda para a aba Painel (client/src/ui/painel.ts).
// GET /api/painel junta, das pastas das salas: a pergunta que cada agente deixou no fim da conversa, as demandas da
// caixa de entrada, as propostas de regra e um resumo do cérebro; e os números do painel de pedidos, se ligado.

/** Pergunta que o agente deixou no fim do turno e que ainda não tem resposta sua. */
export interface PainelQuestion {
  /** Muda a cada pergunta nova. */
  id: string;
  /** O parágrafo da pergunta, sem markdown. */
  text: string;
  /** `simnao` = dá para responder com um botão; `aberta` = só escrevendo. */
  kind: 'simnao' | 'aberta';
  at: number;
}

export type PainelTaskState = 'fila' | 'fazendo' | 'feita';

/** Demanda na caixa de entrada de uma sala (o arquivo é a tarefa). */
export interface PainelTask {
  id: string;
  /** Pasta da sala (caminho). */
  room: string;
  file: string;
  state: PainelTaskState;
  title: string;
  /** Sala que mandou, como escrita na demanda ("Ofertas (Bia)"). */
  from: string;
  /** Quando a demanda foi escrita. */
  at: number;
  /** Prazo (só as que não terminaram): 2 dias depois de chegar, ou o que você renovou. */
  due?: number;
}

/** Mudança de regra que o agente propôs em cerebro/propostas.md e espera você. */
export interface PainelProposal {
  id: string;
  title: string;
  /** O que mudar, em uma frase. */
  text: string;
}

export interface PainelRoom {
  path: string;
  /** Nome da pasta ("mineracao-br"): decide o lugar na planta. */
  folder: string;
  name: string;
  /** Nome do agente fixo da sala. */
  agent?: string;
  /** Sala marcada como desativada no CLAUDE.md. */
  off?: true;
  /** A última coisa que o agente disse, em uma linha. */
  last?: { text: string; at: number };
  /** A resposta inteira dela (até 6 mil letras): é o que a conversa mostra com o agente descansando. */
  answer?: string;
  question?: PainelQuestion;
  proposals: PainelProposal[];
  /** Resumo do cérebro da sala: as últimas anotações. */
  memory: string[];
  /** Arquivo de onde o resumo saiu (cerebro/pendencias.md). */
  memoryFile?: string;
}

/** Números do painel de pedidos. */
export interface PainelPedidos {
  linked: boolean;
  url?: string;
  email?: string;
  error?: string;
  at?: number;
  data?: {
    semVinculo: number;
    aComprar: number;
    pix: number;
    /** Soma dos Pix a pagar, em centavos (só os que têm valor lido). */
    pixCents: number;
    comprado: number;
    comRastreio: number;
    /** Horas do pedido mais antigo esperando compra. */
    maisAntigoHoras: number | null;
  };
}

export interface PainelBoard {
  at: number;
  rooms: PainelRoom[];
  tasks: PainelTask[];
  pedidos: PainelPedidos;
}

/** Texto simples: sem negrito, código, links e marcadores. */
export function plainText(md: string): string {
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*`]{1,3}(?=\S)|(?<=\S)[*`]{1,3}/g, '')
    .replace(/(?<!\w)_+(?=\S)|(?<=\S)_+(?!\w)/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/^\s*(?:[-*]|\d+\.)\s+(?:\[[ xX]\]\s*)?/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Linhas de bastidor que os agentes põem depois da pergunta (não são para você). */
const FOOTNOTE = /^(?:[-*]\s*)?\**\s*(?:-{3,}|registros? do task|task-observer|observa(?:ção|ções) (?:da|desta|registrad)|nenhuma observação|nest[ae] tarefa|registrei uma observação|sem observação)/i;

/** Pergunta de cortesia, sem nada para decidir. */
const COURTESY = /(?:o que voc[êe] precisa|(?:quer que eu fa[çc]a|precisa de|posso ajudar (?:em|com)) (?:mais )?(?:alguma coisa|algo)|mais alguma coisa|algo mais|por onde (?:a gente )?come[çc])[^?]*\?\s*$/i;

/**
 * A pergunta que ficou no fim da resposta. Vale só nos últimos parágrafos: uma pergunta no meio do texto já foi
 * respondida pelo próprio agente. Uma pergunta só, sem "ou" = dá para responder com sim ou não.
 */
export function findQuestion(message: string): { text: string; kind: 'simnao' | 'aberta' } | undefined {
  const paragraphs = message
    .replace(/```[\s\S]*?```/g, '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  // O rodapé de registros começa em "---" ou no "Task-observer" e vai até o fim ou até o próximo parágrafo de verdade.
  const real: string[] = [];
  let foot = false;
  for (const p of paragraphs) {
    if (/^-{3,}\s*$/.test(p)) {
      foot = true;
      continue;
    }
    const body = p.replace(/^-{3,}\s*\n/, '');
    if (body !== p) foot = true;
    if (FOOTNOTE.test(body)) {
      foot = true;
      continue;
    }
    // Depois do rodapé só volta a valer um parágrafo que pergunta algo.
    if (foot && !/\?/.test(body)) continue;
    foot = false;
    real.push(body);
  }
  for (const p of real.slice(-3).reverse()) {
    if (!/\?(?:["”»)*_\s]|$)/.test(p)) continue;
    // Parágrafo com várias linhas (uma lista): ficam só as que perguntam e a chamada delas ("Preciso de três respostas:").
    const lines = p.split('\n').map((l) => plainText(l)).filter(Boolean);
    const kept = lines.length > 1 ? lines.filter((l) => l.includes('?') || l.endsWith(':')) : lines;
    const text = kept.join('\n');
    if (COURTESY.test(text)) return undefined;
    const marks = (text.match(/\?/g) ?? []).length;
    const asked = text.slice(0, text.lastIndexOf('?') + 1);
    const last = asked.split(/(?<=[.!?:])\s+/).pop() ?? asked;
    const open = marks !== 1 || /\sou\s/i.test(last) || /\b(?:qual|quais|quanto|quantos|quantas|onde|quando|como|quem|o que|que horas|por que)\b/i.test(last);
    return { text: text.slice(0, 600), kind: open ? 'aberta' : 'simnao' };
  }
  return undefined;
}
