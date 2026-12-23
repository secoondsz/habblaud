// Aba Painel (fork secoondsz): o escritório visto pelo que espera você. O prédio em pixel art continua na aba Escritório;
// aqui a primeira tela é a planta das salas, com as portas entre elas, uma decisão por vez ao lado e a conversa de sempre
// embaixo dela, que acompanha a rolagem. Depois vêm as demandas e o que cada sala anotou. Os dados vêm de GET /api/painel
// (server/painel/) e dos agentes ao vivo; responder é mandar uma mensagem para o agente pelo mesmo chat. A lógica pura está
// em ui/painel-model.ts e o movimento, em ui/painel-motion.ts.
import '@fontsource-variable/bricolage-grotesque/wght.css';
import '@fontsource-variable/geist/wght.css';
import { CHIEF } from '../../../shared/chefe';
import type { PainelBoard, PainelRoom, PainelTask } from '../../../shared/painel';
import type { AgentInfo, RoomInfo } from '../../../shared/types';
import { createAvatar, type AvatarSize } from './avatar';
import { isPhone, type ChatPanel } from './chat';
import { samePath } from './chat-model';
import type { UiComponent, UiContext } from './context';
import { h, setAttr, setHidden, setText } from './dom';
import './painel.css';
import { ago, decisions, DOORS, doorState, dueText, headline, isOld, lookOf, money, nb, passage, passTime, roomLine, roomSeen, taskRows, type Decision, type DecisionButton, type DoorSpec } from './painel-model';
import { fadeIn, fadeOut, flyDocument, swapCard } from './painel-motion';

const POLL_OPEN_MS = 8_000;
const POLL_CLOSED_MS = 45_000;
/** Tempo para se arrepender de um clique: a mensagem só sai depois disto (a barra do cartão dura o mesmo; painel.css). */
const UNDO_MS = 5_000;
/** Resposta mandada e a pergunta continua: os botões voltam. */
const RETRY_MS = 90_000;
/** Espaço para a conversa ao lado (abaixo disto, tocar numa sala abre o chat por cima). */
const DOCK_QUERY = '(min-width: 1100px)';
const LAST_TAB = 'habblaud.painel.aba';
const DISMISSED = 'habblaud.painel.dispensadas';
/** Salas com espaço na planta para listar o que está na caixa. */
const BIG = new Set(['ofertas', 'criativos']);
/** Por quanto tempo a sala que recebeu mostra "Chegou: ...". */
const ARRIVED_MS = 12_000;
const LOCK = '<svg width="13" height="13" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2.5 5.5h7v5h-7zM4 5.5V4a2 2 0 0 1 4 0v1.5"/></svg>';
const num = (n: number) => n.toLocaleString('pt-BR');

interface Answer {
  label: string;
  state: 'espera' | 'mandando' | 'mandada' | 'falhou';
  at: number;
  error?: string;
  timer?: ReturnType<typeof setTimeout>;
}

/** Uma sala da planta: fica na página e só muda o que mudou (as portas precisam disso para abrir de verdade). */
interface RoomRefs {
  el: HTMLElement;
  open: HTMLButtonElement;
  name: HTMLElement;
  who: HTMLElement;
  line: HTMLElement;
  box: HTMLElement;
  seen: HTMLElement;
  queue: HTMLElement;
  face: HTMLElement;
  orders?: HTMLElement;
  doors: { spec: DoorSpec; el: HTMLElement }[];
}

function store(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function icon(path: string, size: number): HTMLElement {
  const s = h('span', { class: 'pn-icon', attrs: { 'aria-hidden': 'true' } });
  s.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  return s;
}

export class Painel implements UiComponent {
  readonly el: HTMLElement;
  /** "Escritório | Painel", na barra do topo. */
  readonly tabs: HTMLElement;
  private officeTab: HTMLButtonElement;
  private painelTab: HTMLButtonElement;
  private badge: HTMLElement;
  private open = false;
  private board: PainelBoard | null = null;
  private stale = false;
  private loading = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private agentSig = '';
  private answers = new Map<string, Answer>();
  private dismissed: Set<string>;
  private showOld = false;
  private linking = false;
    private sigs = new Map<HTMLElement, string>();
  private roomId: string | null = null;
  private dockMq = typeof matchMedia === 'function' ? matchMedia(DOCK_QUERY) : null;
  /** Decisão à vista. Vazio = a primeira que ainda não foi respondida. */
  private current: string | null = null;
  private shown: string | null = null;
  private rooms = new Map<string, RoomRefs>();
  /** Demandas já vistas: uma nova faz a porta abrir e o papel atravessar. Null = primeira leitura. */
  private seenTasks: Set<string> | null = null;
  private arrived = new Map<string, { title: string; at: number }>();

  private count = h('h1', { attrs: { id: 'pn-queue-t' } });
  private faces = h('div', { class: 'pn-faces', role: 'group', attrs: { 'aria-label': 'Quem espera você' } });
  private cardBox = h('div', { class: 'pn-deck__box' });
  private queue = h('section', { class: 'pn-deck', attrs: { 'aria-labelledby': 'pn-queue-t' } }, h('div', { class: 'pn-deck__head' }, this.count, this.faces), this.cardBox);
  /** Gabinete do chefe: fora da planta, com moldura própria. */
  private office = h('div', { class: 'pn-chief', hidden: true });
  private plan = h('div', { class: 'pn-plan' });
  private stage = h('section', { class: 'pn-stage', attrs: { 'aria-label': 'Salas do escritório' } }, this.office, this.plan);
  private tasks = h('div', { class: 'pn-tasks' });
  private phone = h('div', { class: 'pn-phone__screen' });
  private phoneWrap = h('section', { class: 'pn-phone', attrs: { 'aria-label': 'Conversa com a sala' } }, this.phone);
  private memory = h('section', { class: 'pn-memory', attrs: { 'aria-labelledby': 'pn-memory-t' } });
  private passes = h('section', { class: 'pn-passes', attrs: { 'aria-labelledby': 'pn-passes-t' } });
  private offline = h('p', { class: 'pn-offline', role: 'status', hidden: true, text: 'Sem resposta do escritório. O que aparece aqui pode estar atrasado.' });

  constructor(
    private ctx: UiContext,
    private chat: ChatPanel,
    private onToggle: () => void,
  ) {
    this.badge = h('span', { class: 'ui-tabs__badge', hidden: true });
    this.officeTab = h('button', { class: 'ui-tabs__tab', type: 'button', text: 'Escritório', attrs: { 'aria-pressed': 'true' }, on: { click: () => this.close(true) } });
    this.painelTab = h('button', { class: 'ui-tabs__tab', type: 'button', attrs: { 'aria-pressed': 'false' }, on: { click: () => this.show(true) } }, 'Painel', this.badge);
    this.tabs = h('div', { class: 'ui-tabs', role: 'group', hidden: true, attrs: { 'aria-label': 'Ver o escritório como' } }, this.officeTab, this.painelTab);

    this.el = h(
      'main',
      { class: 'pn', hidden: true, tabIndex: -1, attrs: { 'aria-label': 'Painel do escritório' } },
      h(
        'div',
        { class: 'pn-wrap' },
        this.offline,
        h('div', { class: 'pn-side' }, this.queue, this.phoneWrap),
        this.stage,
        h(
          'div',
          { class: 'pn-more' },
          h('section', { attrs: { 'aria-labelledby': 'pn-tasks-t' } }, h('div', { class: 'pn-head' }, h('h2', { text: 'Demandas entre as salas', attrs: { id: 'pn-tasks-t' } }), h('p', { text: 'Cada uma tem 2 dias. Venceu, você cobra, renova ou conclui.' })), this.tasks),
          h('div', { class: 'pn-notes' }, this.memory, this.passes),
        ),
      ),
    );
    let saved: unknown;
    try {
      saved = JSON.parse(store()?.getItem(DISMISSED) ?? '[]');
    } catch {
      saved = [];
    }
    this.dismissed = new Set(Array.isArray(saved) ? saved.filter((x): x is string => typeof x === 'string') : []);
    this.dockMq?.addEventListener('change', () => this.open && this.syncDock());
    ctx.openPainel = () => this.show(true);
    ctx.closePainel = () => this.close(true);
    // Primeira leitura logo depois de abrir; sem salas fixas (HABBLAUD_SALAS) a aba nem aparece.
    this.timer = setTimeout(() => void this.load(true), 600);
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** `soft`: veio de um clique, então esmaece; pelo teclado ou ao carregar, na hora. */
  show(soft = false): void {
    if (this.open) {
      // Já está aqui, com a conversa por cima (celular): só tira ela da frente.
      if (!this.chat.docked) this.chat.close();
      return;
    }
    this.open = true;
    for (const a of this.el.getAnimations?.() ?? []) a.cancel();
    this.el.hidden = false;
    this.ctx.root.classList.add('has-painel');
    this.officeTab.setAttribute('aria-pressed', 'false');
    this.painelTab.setAttribute('aria-pressed', 'true');
    this.remember('painel');
    // No celular o chat cobre a tela inteira: sai da frente.
    this.chat.close();
    this.syncDock();
    this.onToggle();
    // Já aparece preenchido, sem um quadro vazio no meio.
    this.render();
    if (soft) fadeIn(this.el);
    this.poll(0);
    this.ctx.invalidate();
  }

  close(soft = false): void {
    if (!this.open) return;
    this.open = false;
    if (soft) fadeOut(this.el, () => (this.el.hidden = !this.open));
    else this.el.hidden = true;
    this.ctx.root.classList.remove('has-painel');
    this.officeTab.setAttribute('aria-pressed', 'true');
    this.painelTab.setAttribute('aria-pressed', 'false');
    this.remember('escritorio');
    this.chat.dock(null);
    this.onToggle();
    this.ctx.invalidate();
  }

  private remember(tab: string): void {
    try {
      store()?.setItem(LAST_TAB, tab);
    } catch {
      /* navegador sem armazenamento */
    }
  }

  // ------------------------------------------------------------------ dados

  private poll(ms: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.load(), ms);
  }

  private async load(first = false): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    try {
      const res = await fetch('/api/painel');
      if (res.status === 404 || res.status === 403) return this.off();
      if (!res.ok) throw new Error();
      this.board = (await res.json()) as PainelBoard;
      this.stale = false;
      this.noteArrivals();
      for (const r of this.board.rooms) {
        const id = this.roomOf(r)?.id;
        if (id && r.answer && r.last) this.chat.setRest(id, r.answer, r.last.at);
      }
      if (!this.board.rooms.length) return this.off();
      if (this.tabs.hidden) {
        this.tabs.hidden = false;
        // As letras do Painel chegam antes de você abrir: nada muda de tamanho na sua frente.
        for (const f of ['600 16px "Geist Variable"', '700 24px "Bricolage Grotesque Variable"']) void document.fonts?.load(f).catch(() => undefined);
      }
      this.chat.painelBtn.hidden = false;
      if (first && !isPhone() && store()?.getItem(LAST_TAB) === 'painel') this.show();
    } catch {
      this.stale = true;
    } finally {
      this.loading = false;
      if (this.board || first) this.poll(document.hidden ? POLL_CLOSED_MS : this.open ? POLL_OPEN_MS : POLL_CLOSED_MS);
      this.ctx.invalidate();
    }
  }

  /** Este escritório não tem salas fixas (ou o acesso remoto não libera): sem a aba. */
  private off(): void {
    this.board = null;
    this.tabs.hidden = true;
    this.chat.painelBtn.hidden = true;
    this.close();
  }

  private roomOf(r: PainelRoom): RoomInfo | undefined {
    return this.ctx.store.snapshot?.rooms.find((x) => samePath(x.path, r.path));
  }

  private agentOf(r: PainelRoom): AgentInfo | undefined {
    const id = this.roomOf(r)?.id;
    return (this.ctx.store.snapshot?.agents ?? [])
      .filter((a) => a.kind === 'main' && a.roomId === id && a.status !== 'offline' && a.status !== 'done')
      .sort((a, b) => Number(!!b.permission) - Number(!!a.permission) || (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0))[0];
  }

  // ------------------------------------------------------------------ conversa

  /** Tela larga: o chat mora no celular do lado. Estreita: abre por cima, como sempre. */
  private syncDock(): void {
    const dock = !!this.dockMq?.matches;
    this.phoneWrap.hidden = !dock;
    this.chat.dock(dock ? this.phone : null);
    if (!dock) return this.chat.close();
    // A conversa começa na sala da decisão à vista; sem nada esperando, no chefe.
    const first = this.pending()[0]?.room ?? this.chief() ?? this.board?.rooms.find((r) => !r.off);
    const id = this.roomId ?? (first && this.roomOf(first)?.id);
    if (id) this.chat.showRoom(id, false);
  }

  private chief(): PainelRoom | undefined {
    return this.board?.rooms.find((r) => r.folder.toLowerCase() === CHIEF && !r.off);
  }

  private talk(r: PainelRoom): void {
    const id = this.roomOf(r)?.id;
    if (!id) return;
    this.roomId = id;
    this.chat.showRoom(id);
    // A sala que você abriu espera uma resposta: a decisão dela vem para a frente.
    const mine = this.deck().find((d) => d.room.path === r.path && !this.answered(d));
    if (mine) this.current = mine.key;
    this.ctx.invalidate();
  }

  /** Escolher uma decisão traz a conversa dela, a não ser que você esteja escrevendo em outra. */
  private pick(d: Decision): void {
    this.current = d.key;
    const id = this.roomOf(d.room)?.id;
    if (this.chat.docked && id && !this.chat.writing) {
      this.roomId = id;
      this.chat.showRoom(id, false);
    }
    this.ctx.invalidate();
  }

  // ------------------------------------------------------------------ respostas

  private pending(): Decision[] {
    if (!this.board) return [];
    return decisions(this.board, (r) => this.agentOf(r)).filter((d) => !this.dismissed.has(d.key));
  }

  private answered(d: Decision): boolean {
    const a = this.answers.get(d.key);
    return !!a && a.state !== 'falhou';
  }

  /** As decisões do cartão: as de agora e, se você pediu, as antigas no fim. */
  private deck(): Decision[] {
    const now = this.ctx.now();
    const list = this.pending();
    return [...list.filter((d) => !isOld(d, now)), ...(this.showOld ? list.filter((d) => isOld(d, now)) : [])];
  }

  /** Espera 5 s antes de mandar: dá para desfazer um clique errado (tem pergunta que gasta dinheiro). */
  private answer(d: Decision, b: DecisionButton): void {
    const a: Answer = { label: b.label, state: 'espera', at: Date.now() };
    a.timer = setTimeout(() => void this.deliver(d, b, a), UNDO_MS);
    this.answers.set(d.key, a);
    this.pick(d);
  }

  private async deliver(d: Decision, b: DecisionButton, a: Answer): Promise<void> {
    // A pergunta mudou enquanto esperava: a resposta era para a outra.
    if (!this.pending().some((x) => x.key === d.key)) {
      this.answers.delete(d.key);
      return this.ctx.invalidate();
    }
    const id = this.roomOf(d.room)?.id;
    a.state = 'mandando';
    this.ctx.invalidate();
    const err = id ? await this.chat.quickSend(id, b.send) : 'A sala não está no escritório agora.';
    a.state = err ? 'falhou' : 'mandada';
    a.error = err;
    a.at = Date.now();
    // Mandada: a próxima vem para a frente (se você não foi para outra nesse meio tempo).
    if (!err && this.current === d.key) this.current = null;
    if (err) this.current = d.key;
    this.poll(1_500);
    this.ctx.invalidate();
  }

  private undo(d: Decision): void {
    const a = this.answers.get(d.key);
    if (a?.timer) clearTimeout(a.timer);
    this.answers.delete(d.key);
    this.ctx.invalidate();
  }

  private dismiss(d: Decision): void {
    this.dismissed.add(d.key);
    try {
      store()?.setItem(DISMISSED, JSON.stringify([...this.dismissed].slice(-200)));
    } catch {
      /* vale até fechar a página */
    }
    this.ctx.invalidate();
  }

  // ------------------------------------------------------------------ desenho

  render(): void {
    const sig = (this.ctx.store.snapshot?.agents ?? []).filter((a) => a.kind === 'main').map((a) => `${a.id}${a.status}${a.permission?.id ?? ''}`).join();
    if (sig !== this.agentSig) {
      // Alguém começou, terminou ou parou: o quadro muda junto (com folga para o transcript ser gravado).
      this.agentSig = sig;
      if (this.board) this.poll(1_200);
    }
    if (!this.board) return;
    const now = this.ctx.now();
    const list = this.pending();
    for (const [key, a] of this.answers) {
      if (a.state === 'espera' || a.state === 'mandando') continue;
      if (!list.some((d) => d.key === key)) this.answers.delete(key);
      else if (a.state === 'mandada' && Date.now() - a.at > RETRY_MS) this.answers.set(key, { ...a, state: 'falhou', error: 'O agente ainda não leu a sua resposta. Confira na conversa.' });
    }
    const fresh = list.filter((d) => !isOld(d, now));
    const left = fresh.filter((d) => !this.answers.has(d.key) || this.answers.get(d.key)!.state === 'falhou').length;
    setHidden(this.badge, left === 0);
    setText(this.badge, String(left));
    this.painelTab.title = headline(left);
    if (!this.open) return;
    const cur = this.chat.currentRoom;
    if (cur) this.roomId = cur;
    if (this.chat.docked && !cur) this.syncDock();
    setHidden(this.offline, !this.stale);
    this.paintDeck(left, list.filter((d) => isOld(d, now)).length, now);
    this.paintChief(now);
    this.paintPlan(now);
    this.paintTasks(now);
    this.paintSide(now);
  }

  /** Só refaz o pedaço que mudou, sem tirar o foco do botão em que você está. */
  private swap(el: HTMLElement, sig: string, build: () => (Node | null)[]): void {
    if (this.sigs.get(el) === sig) return;
    this.sigs.set(el, sig);
    const active = document.activeElement;
    const key = active instanceof HTMLElement && el.contains(active) ? active.dataset.k : undefined;
    el.replaceChildren(...build().filter((n): n is Node => !!n));
    if (key) el.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  private btn(k: string, text: string, kind: 'dark' | 'line' | 'text', fn: () => void, title?: string): HTMLButtonElement {
    return h('button', { class: `pn-btn pn-btn--${kind}`, type: 'button', text, ...(title ? { title } : {}), attrs: { 'data-k': k }, on: { click: fn } });
  }

  private paintDeck(left: number, old: number, now: number): void {
    const list = this.deck();
    let d = list.find((x) => x.key === this.current);
    if (!d) {
      d = list.find((x) => !this.answered(x)) ?? list[0];
      this.current = d?.key ?? null;
    }
    this.queue.classList.toggle('is-clear', left === 0);
    this.queue.classList.toggle('is-pile', left > 1);
    setText(this.count, headline(left));
    this.paintFaces(list, d, old);
    const a = d && this.answers.get(d.key);
    const at = d ? list.indexOf(d) : -1;
    const sig = d ? [d.title, d.sub, d.about, a?.state, a?.error, d.at < now ? ago(d.at, now) : '', this.board?.pedidos.url].join('\n') : `vazio${old}`;
    if (this.sigs.get(this.cardBox) === `${d?.key}\n${sig}`) return;
    this.sigs.set(this.cardBox, `${d?.key}\n${sig}`);
    const card = d ? this.cardEl(d, now) : this.clearEl();
    if (this.shown !== (d?.key ?? '')) this.queue.classList.remove('is-all');
    if (this.shown === (d?.key ?? '')) this.replaceCard(card);
    else {
      // Primeira vez: já está lá. Depois, a que sai e a que entra dizem para que lado você foi.
      if (this.shown === null) this.cardBox.replaceChildren(card);
      else swapCard(this.cardBox, card, at >= 0 && at < this.lastAt ? -1 : 1);
      this.shown = d?.key ?? '';
      this.lastAt = at;
    }
    this.checkMore(card);
  }

  /** Pergunta que não coube no cartão: aparece "Ler tudo", para ninguém responder sem ver o resto (é onde está o gasto). */
  private checkMore(card: HTMLElement): void {
    const text = card.querySelector<HTMLElement>('.pn-card__text');
    const more = card.querySelector<HTMLElement>('.pn-card__more');
    if (text && more) more.hidden = text.scrollHeight - text.clientHeight < 6;
  }

  private lastAt = 0;

  /** Mesma decisão, outro estado (mandando, erro): troca no lugar e devolve o foco a quem o tinha. */
  private replaceCard(card: HTMLElement): void {
    const prev = this.cardBox.lastElementChild;
    const focus = document.activeElement instanceof HTMLElement && prev?.contains(document.activeElement);
    if (prev) prev.replaceWith(card);
    else this.cardBox.append(card);
    if (focus) card.querySelector<HTMLElement>('.pn-btn--dark, .pn-btn')?.focus({ preventScroll: true });
  }

  /** Quem espera você, em fila: os mesmos personagens do prédio. */
  private paintFaces(list: Decision[], cur: Decision | undefined, old: number): void {
    const many = list.length > 1;
    const sig = JSON.stringify([list.map((d) => [d.key, d.key === cur?.key, this.answered(d), d.room.name]), old, this.showOld]);
    if (this.sigs.get(this.faces) === sig) return;
    this.swap(this.faces, sig, () => [
      ...(many
        ? list.map((d) => {
            const f = this.faceOf(d.room);
            const on = d.key === cur?.key;
            return h(
              'button',
              { class: `pn-face${on ? ' is-on' : ''}${this.answered(d) ? ' is-done' : ''}`, type: 'button', title: `${d.room.name}: ${d.title}`, style: `--sala:${lookOf(d.room.folder).color};--piso:${lookOf(d.room.folder).tint}`, attrs: { 'aria-pressed': String(on), 'aria-label': `${d.room.name}: ${d.title}${this.answered(d) ? ' (respondida)' : ''}`, 'data-k': `face:${d.key}` }, on: { click: () => this.pick(d) } },
              f ? createAvatar(f, 'md') : null,
            );
          })
        : []),
      old ? this.btn('old', this.showOld ? 'Esconder antigas' : old === 1 ? '+1 antiga' : `+${old} antigas`, 'text', () => ((this.showOld = !this.showOld), this.ctx.invalidate())) : null,
    ]);
    // Fila comprida no celular: a decisão à vista fica à vista também aqui.
    const on = this.faces.querySelector<HTMLElement>('.is-on');
    if (on && this.faces.scrollWidth > this.faces.clientWidth) this.faces.scrollLeft = on.offsetLeft - this.faces.clientWidth / 2;
  }

  private clearEl(): HTMLElement {
    return h('div', { class: 'pn-card pn-card--clear' }, h('p', { text: 'As salas seguem sozinhas. Quando uma precisar de você, a porta dela tranca e a pergunta aparece aqui.' }));
  }

  private cardEl(d: Decision, now: number): HTMLElement {
    const a = this.answers.get(d.key);
    const actions = h('div', { class: 'pn-card__actions' });
    const url = this.board?.pedidos.url;
    if (a && a.state !== 'falhou') {
      const wait = a.state === 'espera';
      actions.append(h('span', { class: 'pn-card__done', role: 'status', text: wait ? `Mandando “${a.label}”` : a.state === 'mandando' ? 'Mandando…' : `Mandado: ${a.label}` }));
      if (wait) actions.append(this.btn(`${d.key}:undo`, 'Desfazer', 'line', () => this.undo(d)));
    } else if (d.kind === 'pix') {
      if (url) actions.append(this.link(url, 'Abrir painel de pedidos', 'dark'));
    } else {
      // Recusar à esquerda, aceitar à direita, sempre no mesmo lugar.
      for (const b of d.buttons) actions.append(this.btn(`${d.key}:${b.label}`, b.label, b.strong ? 'dark' : 'line', () => this.answer(d, b)));
      actions.append(this.btn(`${d.key}:ok`, d.kind === 'permissao' ? 'Ver e responder' : d.buttons.length ? 'Escrever' : 'Responder', d.buttons.length ? 'text' : 'dark', () => this.talk(d.room)));
    }
    actions.append(
      h('button', {
        class: 'pn-btn pn-btn--text pn-card__more',
        type: 'button',
        hidden: true,
        text: 'Ler tudo',
        attrs: { 'data-k': `${d.key}:tudo` },
        on: {
          click: () => {
            this.queue.classList.add('is-all');
            const card = this.cardBox.lastElementChild as HTMLElement;
            this.checkMore(card);
            card.querySelector<HTMLElement>('.pn-card__text')?.focus({ preventScroll: true });
          },
        },
      }),
    );
    const removable = (d.kind === 'pergunta' || d.kind === 'proposta') && (!a || a.state === 'falhou');
    const el = h(
      'article',
      { class: `pn-card${d.title.length > 80 ? ' pn-card--long' : ''}`, style: `--sala:${lookOf(d.room.folder).color}` },
      h(
        'p',
        { class: 'pn-card__room' },
        h('span', { class: 'pn-card__dot' }),
        h('strong', { text: d.room.name }),
        d.at > 0 && d.at < now ? h('span', { text: ago(d.at, now) }) : null,
        removable ? h('button', { class: 'pn-card__x', type: 'button', text: '×', title: 'Tirar da lista (não responde o agente)', attrs: { 'aria-label': `Tirar da lista: ${d.title}`, 'data-k': `${d.key}:x` }, on: { click: () => this.dismiss(d) } }) : null,
      ),
      h('div', { class: 'pn-card__text', tabIndex: 0, attrs: { role: 'group', 'aria-label': 'Pergunta' } }, h('h2', { text: nb(d.title) }), d.sub ? h('p', { text: nb(d.sub) }) : null, d.about ? h('p', { class: 'pn-card__about', text: nb(d.about) }) : null, a?.state === 'falhou' ? h('p', { class: 'pn-card__error', role: 'alert', text: a.error ?? 'Não deu para mandar.' }) : null),
      actions,
    );
    if (a?.state === 'espera') {
      // A barra é o tempo que falta para desfazer; se o cartão for refeito no meio, ela continua de onde estava.
      const bar = h('span', { class: 'pn-card__bar', attrs: { 'aria-hidden': 'true' } });
      bar.style.animationDelay = `${a.at - Date.now()}ms`;
      el.append(bar);
    }
    return el;
  }

  private faceOf(r: PainelRoom): Parameters<typeof createAvatar>[0] | undefined {
    const info = this.roomOf(r);
    return this.agentOf(r) ?? (info?.agent && { ...info.agent, kind: 'main' as const });
  }

  private link(url: string, text: string, kind: 'dark' | 'line'): HTMLElement {
    return h('a', { class: `pn-btn pn-btn--${kind}`, text, attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' } });
  }

  private paintChief(now: number): void {
    const r = this.chief();
    this.office.hidden = !r;
    if (!r) return;
    const agent = this.agentOf(r);
    const on = !!this.roomOf(r) && this.roomOf(r)!.id === this.roomId && this.chat.docked;
    const busy = agent?.status === 'working' || agent?.status === 'shell';
    const line = r.last || agent ? roomLine(r, agent) : 'Pergunte como está tudo ou peça algo: ele passa para a sala certa.';
    const seen = r.last || agent ? roomSeen(r, agent, now) : 'Pronto para começar';
    this.office.classList.toggle('is-on', on);
    this.office.classList.toggle('is-busy', busy);
    this.swap(this.office, JSON.stringify([r.agent, agent?.id, line, seen, on]), () => {
      const face = this.faceOf(r);
      return [
        h(
          'button',
          { class: 'pn-chief__open', type: 'button', title: 'Conversar com o chefe', attrs: { 'aria-pressed': String(on), 'data-k': 'sala:chefe' }, on: { click: () => this.talk(r) } },
          h('span', { class: 'pn-chief__face' }, face ? createAvatar(face, 'md') : null),
          h('span', { class: 'pn-chief__who' }, h('strong', { text: r.agent ?? r.name }), h('span', { text: 'Chefe do escritório' })),
          h('span', { class: 'pn-chief__line' }, h('span', { text: line }), h('small', { text: seen })),
        ),
      ];
    });
  }

  private paintPlan(now: number): void {
    const b = this.board!;
    const rooms = b.rooms.filter((r) => !r.off && r.folder.toLowerCase() !== CHIEF);
    // A planta só é montada de novo quando entra ou sai uma sala; no resto, muda o que mudou.
    this.swap(this.plan, rooms.map((r) => r.path).join('|'), () => {
      this.rooms.clear();
      return rooms.map((r) => {
        const refs = this.buildRoom(r, rooms);
        this.rooms.set(r.path, refs);
        return refs.el;
      });
    });
    const waiting = new Set(this.deck().filter((d) => !this.answered(d)).map((d) => d.room.path));
    const cur = this.deck().find((d) => d.key === this.current);
    for (const [path, x] of this.arrived) if (now - x.at > ARRIVED_MS) this.arrived.delete(path);
    for (const r of rooms) this.updateRoom(this.rooms.get(r.path)!, r, waiting.has(r.path), cur?.room.path === r.path && waiting.has(r.path), now);
  }

  private buildRoom(r: PainelRoom, rooms: PainelRoom[]): RoomRefs {
    const look = lookOf(r.folder);
    const name = h('span', { class: 'pn-room__name' });
    const who = h('span', { class: 'pn-room__who' });
    const line = h('span', { class: 'pn-room__line' });
    const box = h('span', { class: 'pn-room__box' });
    const seen = h('span');
    const queue = h('span');
    const face = h('span', { class: 'pn-room__face' });
    const open = h(
      'button',
      { class: 'pn-room__open', type: 'button', attrs: { 'data-k': `sala:${r.folder}` }, on: { click: () => this.talk(this.board?.rooms.find((x) => x.path === r.path) ?? r) } },
      h('span', { class: 'pn-room__head' }, h('span', { class: 'pn-room__icon' }, icon(look.icon, 18)), h('span', { class: 'pn-room__title' }, name, who)),
      line,
      box,
      h('span', { class: 'pn-room__foot' }, seen, queue),
      face,
    );
    const el = h('div', { class: `pn-room${r.folder === 'pedidos' ? ' pn-room--wide' : BIG.has(r.folder) ? ` pn-room--big pn-room--${r.folder}` : ''}`, style: `${look.area ? `grid-area:${look.area};` : ''}--sala:${look.color};--piso:${look.tint}` }, open);
    const doors = DOORS.filter((d) => d.from === r.folder && rooms.some((x) => x.folder === d.to)).map((spec) => {
      const lock = h('span', { class: 'pn-lock' });
      lock.innerHTML = LOCK;
      const door = h('span', { class: `pn-door pn-door--${spec.at}`, attrs: { 'data-state': 'parede' } }, h('span', { class: 'pn-door__gap' }, h('span', { class: 'pn-door__leaf' })), lock);
      el.append(door);
      return { spec, el: door };
    });
    const refs: RoomRefs = { el, open, name, who, line, box, seen, queue, face, doors };
    if (r.folder === 'pedidos') el.append((refs.orders = h('div', { class: 'pn-orders-box' })));
    return refs;
  }

  private updateRoom(x: RoomRefs, r: PainelRoom, waits: boolean, current: boolean, now: number): void {
    const b = this.board!;
    const agent = this.agentOf(r);
    const id = this.roomOf(r)?.id;
    const on = !!id && id === this.roomId && this.chat.docked;
    const busy = agent?.status === 'working' || agent?.status === 'shell';
    const inbox = b.tasks.filter((t) => t.room === r.path && t.state !== 'feita');
    const queue = inbox.length;
    const got = this.arrived.get(r.path);
    x.el.classList.toggle('is-on', on);
    x.el.classList.toggle('is-busy', busy);
    x.el.classList.toggle('is-waiting', waits);
    x.el.classList.toggle('is-current', current);
    x.el.classList.toggle('is-got', !!got);
    setAttr(x.open, 'aria-pressed', String(on));
    setText(x.name, r.name);
    setText(x.who, r.agent ?? agent?.name ?? '');
    setText(x.line, nb(got ? `Chegou: ${got.title}` : roomLine(r, agent)));
    if (BIG.has(r.folder)) this.swap(x.box, inbox.map((t) => t.title).join('\n'), () => (queue ? [h('b', { text: 'Na caixa' }), ...inbox.slice(0, 2).map((t) => h('span', { text: t.title }))] : []));
    setText(x.seen, waits ? 'Espera você' : roomSeen(r, agent, now));
    setText(x.queue, queue ? (queue === 1 ? '1 demanda' : `${queue} demandas`) : '');
    const face = this.faceOf(r);
    const sig = face ? `${face.seed}|${face.look}|${JSON.stringify(face.parts ?? '')}` : '';
    if (x.face.dataset.sig !== sig) {
      x.face.dataset.sig = sig;
      const size: AvatarSize = r.folder === 'pedidos' ? 'md' : 'lg';
      x.face.replaceChildren(...(face ? [createAvatar(face, size)] : []));
    }
    x.face.classList.toggle('is-off', !agent);
    for (const d of x.doors) {
      const s = doorState(d.spec, b.rooms, b.tasks, now);
      if (d.el.dataset.state !== s) d.el.dataset.state = s;
      const to = b.rooms.find((y) => y.folder === d.spec.to)?.name ?? '';
      d.el.title = s === 'trancada' ? `Para ${to}: tranca até você responder` : s === 'aberta' ? `Para ${to}: passou algo nas últimas 24 h` : `Para ${to}`;
    }
    if (x.orders) this.paintOrders(x.orders);
  }

  /** Demanda nova na caixa de uma sala: a porta abre, o papel atravessa e a sala mostra o que chegou. */
  private noteArrivals(): void {
    const b = this.board!;
    const known = this.seenTasks;
    this.seenTasks = new Set(b.tasks.map((t) => t.id));
    if (!known) return;
    for (const t of b.tasks) {
      if (known.has(t.id) || t.state === 'feita') continue;
      const p = passage(t, b.rooms);
      const land = () => {
        this.arrived.set(t.room, { title: t.title, at: this.ctx.now() });
        this.ctx.invalidate();
      };
      if (!p || !this.open || document.hidden) {
        land();
        continue;
      }
      // Depois do desenho: a porta já está com o estado novo.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const to = this.rooms.get(p.to.path);
          const from = p.from.folder === CHIEF ? this.office.querySelector('.pn-chief__face') : this.rooms.get(p.from.path)?.face;
          const door = p.door ? (this.rooms.get(p.from.path)?.doors.find((d) => d.spec === p.door)?.el ?? null) : null;
          setTimeout(land, to && from ? flyDocument(this.stage, from, to.face, door && door.offsetParent ? door : null) : 0);
        }),
      );
    }
  }

  // ------------------------------------------------------------------ pedidos

  private paintOrders(box: HTMLElement): void {
    // Preenchendo o acesso: não refaz o formulário embaixo dos dedos.
    if (this.linking && box.querySelector('form')) return;
    const p = this.board!.pedidos;
    this.swap(box, JSON.stringify([p.linked, p.error, p.data, this.linking]), () => [this.ordersEl()]);
  }

  private ordersEl(): HTMLElement {
    const p = this.board!.pedidos;
    if (this.linking) return this.linkForm();
    if (!p.linked || !p.data) {
      return h(
        'div',
        { class: 'pn-orders pn-orders--off' },
        h('p', { text: p.error ?? 'Ligue o painel de pedidos para ver aqui o que falta comprar e pagar.' }),
        p.linked ? null : this.btn('pedidos:ligar', 'Ligar painel de pedidos', 'dark', () => ((this.linking = true), this.ctx.invalidate())),
      );
    }
    const d = p.data;
    const stage = (n: number, label: string, extra = '', hot = false) => h('li', { class: `pn-stage-n${hot && n ? ' is-hot' : ''}` }, h('strong', { text: num(n) }), h('span', { text: label }), extra ? h('small', { text: extra }) : null);
    return h(
      'div',
      { class: 'pn-orders' },
      h(
        'ol',
        { class: 'pn-stages', attrs: { 'aria-label': 'Pedidos por etapa' } },
        stage(d.semVinculo, 'Sem vínculo'),
        stage(d.aComprar, 'A comprar', d.maisAntigoHoras && d.aComprar ? `mais antigo: ${d.maisAntigoHoras >= 48 ? `${Math.floor(d.maisAntigoHoras / 24)} dias` : `${Math.round(d.maisAntigoHoras)} h`}` : ''),
        stage(d.pix, 'Pix a pagar', d.pixCents ? money(d.pixCents) : '', true),
        stage(d.comprado, 'Comprado'),
        stage(d.comRastreio, 'Com rastreio'),
      ),
      h(
        'div',
        { class: 'pn-orders__foot' },
        this.link(p.url!, 'Abrir painel', 'line'),
        p.error ? h('span', { class: 'pn-orders__error', text: p.error }) : null,
        this.btn('pedidos:sair', 'Desligar', 'text', () => void this.unlink(), `Ligado como ${p.email}`),
      ),
    );
  }

  private linkForm(): HTMLElement {
    const field = (id: string, label: string, type: string, placeholder: string, autocomplete: string) => {
      const input = h('input', { type, attrs: { id, name: id, placeholder, autocomplete, required: true, 'data-k': id } });
      return { input, el: h('label', { attrs: { for: id } }, h('span', { text: label }), input) };
    };
    const url = field('pn-url', 'Link do painel de pedidos', 'text', 'https://…', 'url');
    const email = field('pn-email', 'E-mail', 'email', '', 'username');
    const pass = field('pn-senha', 'Senha', 'password', '', 'current-password');
    const go = h('button', { class: 'pn-btn pn-btn--dark', type: 'submit', text: 'Ligar' });
    const err = h('p', { class: 'pn-form__error', role: 'alert', text: '' });
    const form = h(
      'form',
      { class: 'pn-orders pn-form' },
      url.el,
      email.el,
      pass.el,
      h('div', { class: 'pn-form__foot' }, go, this.btn('pedidos:cancelar', 'Cancelar', 'text', () => this.stopLinking())),
      err,
      h('p', { class: 'pn-form__note', text: 'É o mesmo acesso que você usa no painel de pedidos. A senha não fica guardada, só a sessão, neste computador.' }),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      go.disabled = true;
      setText(go, 'Ligando…');
      setText(err, '');
      const error = await this.post('/api/painel/pedidos', { url: url.input.value, email: email.input.value, senha: pass.input.value });
      pass.input.value = '';
      if (error) {
        go.disabled = false;
        setText(go, 'Ligar');
        setText(err, error);
        pass.input.focus();
        return;
      }
      this.stopLinking();
      this.poll(0);
    });
    return form;
  }

  private stopLinking(): void {
    this.linking = false;
    for (const x of this.rooms.values()) if (x.orders) this.sigs.delete(x.orders), x.orders.replaceChildren();
    this.ctx.invalidate();
  }

  private async unlink(): Promise<void> {
    await this.post('/api/painel/pedidos/sair', {});
    this.poll(0);
  }

  /** Devolve a mensagem de erro, ou undefined se deu certo. */
  private async post(path: string, body: unknown): Promise<string | undefined> {
    try {
      const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (res.ok) return undefined;
      return ((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Não deu certo agora.';
    } catch {
      return 'Sem resposta do escritório.';
    }
  }

  // ------------------------------------------------------------------ demandas

  private async act(t: PainelTask, acao: 'renovar' | 'concluir'): Promise<void> {
    const err = await this.post('/api/painel/tarefa', { room: t.room, file: t.file, acao });
    if (err) this.ctx.announce(err);
    this.poll(0);
  }

  private async nudge(t: PainelTask, b: HTMLButtonElement): Promise<void> {
    const room = this.board?.rooms.find((r) => r.path === t.room);
    const id = room && this.roomOf(room)?.id;
    if (!id) return;
    b.disabled = true;
    const err = await this.chat.quickSend(id, `Como está a demanda "${t.title}" (caixa-de-entrada/${t.state === 'fila' ? '' : 'recebidas/'}${t.file})? Se terminou, mova para feitas. Se travou, me diga o que falta.`);
    setText(b, err ? 'Não deu' : 'Cobrada');
    if (err) b.title = err;
    this.ctx.announce(err ?? 'Cobrança mandada.');
  }

  private paintTasks(now: number): void {
    const b = this.board!;
    const rows = taskRows(b.tasks.filter((t) => !b.rooms.find((r) => r.path === t.room)?.off));
    const sig = JSON.stringify(rows.map((t) => [t.id, t.state, t.title, t.from, t.due && dueText(t.due, now)]));
    this.swap(this.tasks, sig, () => {
      if (!rows.length) return [h('p', { class: 'pn-tasks__none', text: 'Nenhuma demanda aberta. Quando uma sala passar algo para outra, aparece aqui.' })];
      const body = rows.map((t) => {
        const room = b.rooms.find((r) => r.path === t.room);
        const due = t.due ? dueText(t.due, now) : null;
        const actions = h('td', { class: 'pn-tasks__actions' });
        if (t.state !== 'feita') {
          if (due?.late) {
            const nudge = this.btn(`${t.id}:cobrar`, 'Cobrar', 'text', () => void this.nudge(t, nudge), 'Pergunta ao agente como está');
            actions.append(nudge, this.btn(`${t.id}:renovar`, 'Renovar', 'text', () => void this.act(t, 'renovar'), 'Mais 2 dias'));
          }
          actions.append(this.btn(`${t.id}:concluir`, 'Concluir', 'text', () => void this.act(t, 'concluir'), 'Move o arquivo para feitas'));
        }
        return h(
          'tr',
          { class: t.state === 'feita' ? 'is-done' : '' },
          h('th', { attrs: { scope: 'row' }, text: t.title }),
          h('td', { class: 'pn-tasks__room', style: `color:${lookOf(room?.folder ?? '').color}`, text: room?.name ?? '' }),
          h('td', { text: t.from }),
          h('td', { class: due?.late ? 'is-late' : '', text: t.state === 'feita' ? 'Feita' : `${t.state === 'fila' ? 'Na fila · ' : ''}${due?.text ?? ''}` }),
          actions,
        );
      });
      const head = ['Demanda', 'Sala', 'Pedida por', 'Prazo'].map((x) => h('th', { text: x, attrs: { scope: 'col' } }));
      return [h('table', {}, h('thead', {}, h('tr', {}, ...head, h('td', {}, h('span', { class: 'ui-sr', text: 'Ações' })))), h('tbody', {}, ...body))];
    });
  }

  // ------------------------------------------------------------------ lado

  private paintSide(now: number): void {
    const b = this.board!;
    const room = b.rooms.find((r) => this.roomOf(r)?.id === this.roomId) ?? b.rooms.find((r) => !r.off);
    if (room) {
      const look = lookOf(room.folder);
      this.phoneWrap.style.setProperty('--sala', look.color);
      this.phoneWrap.style.setProperty('--piso', look.tint);
    }
    // Sem a conversa ao lado, você não escolheu sala nenhuma: só vale mostrar se houver anotação.
    this.memory.hidden = !room || (!this.chat.docked && !room.memory.length);
    if (room) {
      this.swap(this.memory, JSON.stringify([room.path, room.name, room.memory, room.memoryFile]), () => [
        h('h2', { text: room.folder.toLowerCase() === CHIEF ? 'O que o chefe anotou' : `O que ${room.name} anotou`, attrs: { id: 'pn-memory-t' } }),
        room.memory.length
          ? h('ul', {}, ...room.memory.map((m) => h('li', { text: m })))
          : h('p', { class: 'pn-memory__none', text: room.folder === 'pedidos' ? 'As anotações desta sala têm dados de clientes e não aparecem aqui.' : 'Esta sala ainda não anotou nada.' }),
        room.memory.length
          ? h(
              'div',
              { class: 'pn-memory__foot' },
              this.btn('copiar', 'Copiar', 'line', () => {
                void navigator.clipboard?.writeText(room.memory.map((m) => `- ${m}`).join('\n')).then(() => {
                  const c = this.memory.querySelector<HTMLElement>('[data-k="copiar"]');
                  if (c) setText(c, 'Copiado');
                  setTimeout(() => c && setText(c, 'Copiar'), 1_800);
                });
              }),
              h('span', { text: room.memoryFile ?? '' }),
            )
          : null,
      ]);
    }
    const list = b.tasks.filter((t) => now - t.at < 48 * 60 * 60_000).slice(0, 6);
    this.passes.hidden = !list.length;
    this.swap(this.passes, JSON.stringify(list.map((t) => [t.id, passTime(t.at, now)])), () => [
      h('h2', { text: 'Passagens recentes', attrs: { id: 'pn-passes-t' } }),
      h('ol', {}, ...list.map((t) => h('li', {}, h('span', { text: passTime(t.at, now) }), h('span', { text: `${t.from.replace(/\s*\([^)]*\)\s*$/, '')} passou “${t.title}” para ${b.rooms.find((r) => r.path === t.room)?.name ?? 'outra sala'}` })))),
    ]);
  }
}
