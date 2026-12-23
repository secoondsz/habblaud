// Aba Painel (fork secoondsz): o escritório visto pelo que espera você. O prédio em pixel art continua na aba Escritório;
// aqui ficam as decisões pendentes, a planta das salas com as portas, as demandas, o que cada sala anotou e o chat de
// sempre, dentro de um celular. Os dados vêm de GET /api/painel (server/painel/) e dos agentes ao vivo; responder é
// mandar uma mensagem para o agente pelo mesmo chat. Lógica pura em ui/painel-model.ts.
import '@fontsource-variable/bricolage-grotesque/standard.css';
import '@fontsource-variable/geist/wght.css';
import { CHIEF } from '../../../shared/chefe';
import type { PainelBoard, PainelRoom, PainelTask } from '../../../shared/painel';
import type { AgentInfo, RoomInfo } from '../../../shared/types';
import { createAvatar } from './avatar';
import { isPhone, type ChatPanel } from './chat';
import { samePath } from './chat-model';
import type { UiComponent, UiContext } from './context';
import { h, setHidden, setText } from './dom';
import './painel.css';
import { ago, decisions, DOORS, doorState, dueText, headline, isOld, lookOf, money, passTime, roomLine, roomSeen, taskRows, type Decision, type DecisionButton } from './painel-model';

const POLL_OPEN_MS = 8_000;
const POLL_CLOSED_MS = 45_000;
/** Tempo para se arrepender de um clique: a mensagem só sai depois disto. */
const UNDO_MS = 5_000;
/** Resposta mandada e a pergunta continua: os botões voltam. */
const RETRY_MS = 90_000;
/** Espaço para o celular ao lado (abaixo disto, tocar numa sala abre o chat por cima). */
const DOCK_QUERY = '(min-width: 1100px)';
const LAST_TAB = 'habblaud.painel.aba';
const DISMISSED = 'habblaud.painel.dispensadas';
const LOCK = '<svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2.5 5.5h7v5h-7zM4 5.5V4a2 2 0 0 1 4 0v1.5"/></svg>';

interface Answer {
  label: string;
  state: 'espera' | 'mandando' | 'mandada' | 'falhou';
  at: number;
  error?: string;
  timer?: ReturnType<typeof setTimeout>;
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
  private linkError = '';
  private sigs = new Map<HTMLElement, string>();
  private roomId: string | null = null;
  private dockMq = typeof matchMedia === 'function' ? matchMedia(DOCK_QUERY) : null;

  private queue = h('section', { class: 'pn-queue', attrs: { 'aria-labelledby': 'pn-queue-t' } });
  /** Gabinete do chefe: fora da planta, com moldura própria. */
  private office = h('div', { class: 'pn-chief', hidden: true });
  private plan = h('div', { class: 'pn-plan' });
  private tasks = h('div', { class: 'pn-tasks' });
  private phone = h('div', { class: 'pn-phone__screen' });
  private phoneWrap = h('section', { class: 'pn-phone', attrs: { 'aria-label': 'Conversa com a sala' } }, this.phone);
  private memory = h('section', { class: 'pn-card pn-memory', attrs: { 'aria-labelledby': 'pn-memory-t' } });
  private passes = h('section', { class: 'pn-passes', attrs: { 'aria-labelledby': 'pn-passes-t' } });
  private offline = h('p', { class: 'pn-offline', role: 'status', hidden: true, text: 'Sem resposta do escritório. O que aparece aqui pode estar atrasado.' });

  constructor(
    private ctx: UiContext,
    private chat: ChatPanel,
    private onToggle: () => void,
  ) {
    this.badge = h('span', { class: 'ui-tabs__badge', hidden: true });
    this.officeTab = h('button', { class: 'ui-tabs__tab', type: 'button', text: 'Escritório', attrs: { 'aria-pressed': 'true' }, on: { click: () => this.close() } });
    this.painelTab = h('button', { class: 'ui-tabs__tab', type: 'button', attrs: { 'aria-pressed': 'false' }, on: { click: () => this.show() } }, 'Painel', this.badge);
    this.tabs = h('div', { class: 'ui-tabs', role: 'group', hidden: true, attrs: { 'aria-label': 'Ver o escritório como' } }, this.officeTab, this.painelTab);

    const lock = h('span', { class: 'pn-lock' });
    lock.innerHTML = LOCK;
    this.el = h(
      'main',
      { class: 'pn', hidden: true, tabIndex: -1, attrs: { 'aria-label': 'Painel do escritório' } },
      h(
        'div',
        { class: 'pn-wrap' },
        h(
          'div',
          { class: 'pn-main' },
          this.offline,
          this.queue,
          h(
            'section',
            { attrs: { 'aria-labelledby': 'pn-rooms-t' } },
            h('div', { class: 'pn-head' }, h('h2', { text: 'Salas', attrs: { id: 'pn-rooms-t' } }), h('p', { class: 'pn-legend' }, lock, 'Porta trancada: só abre quando você aprova')),
            this.office,
            this.plan,
          ),
          h('section', { attrs: { 'aria-labelledby': 'pn-tasks-t' } }, h('div', { class: 'pn-head' }, h('h2', { text: 'Demandas entre as salas', attrs: { id: 'pn-tasks-t' } }), h('p', { text: 'Cada uma tem 2 dias. Venceu, você cobra, renova ou conclui.' })), this.tasks),
        ),
        h('aside', { class: 'pn-side' }, this.phoneWrap, this.memory, this.passes),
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
    ctx.openPainel = () => this.show();
    ctx.closePainel = () => this.close();
    // Primeira leitura logo depois de abrir; sem salas fixas (HABBLAUD_SALAS) a aba nem aparece.
    this.timer = setTimeout(() => void this.load(true), 600);
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(): void {
    if (this.open) {
      // Já está aqui, com a conversa por cima (celular): só tira ela da frente.
      if (!this.chat.docked) this.chat.close();
      return;
    }
    this.open = true;
    this.el.hidden = false;
    this.ctx.root.classList.add('has-painel');
    this.officeTab.setAttribute('aria-pressed', 'false');
    this.painelTab.setAttribute('aria-pressed', 'true');
    this.remember('painel');
    // No celular o chat cobre a tela inteira: sai da frente.
    this.chat.close();
    this.syncDock();
    this.onToggle();
    this.poll(0);
    this.ctx.invalidate();
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.el.hidden = true;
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
      for (const r of this.board.rooms) {
        const id = this.roomOf(r)?.id;
        if (id && r.answer && r.last) this.chat.setRest(id, r.answer, r.last.at);
      }
      if (!this.board.rooms.length) return this.off();
      this.tabs.hidden = false;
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
    const first = this.chief() ?? this.pending()[0]?.room ?? this.board?.rooms.find((r) => !r.off);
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
    this.ctx.invalidate();
  }

  // ------------------------------------------------------------------ respostas

  private pending(): Decision[] {
    if (!this.board) return [];
    return decisions(this.board, (r) => this.agentOf(r)).filter((d) => !this.dismissed.has(d.key));
  }

  /** Espera 5 s antes de mandar: dá para desfazer um clique errado (tem pergunta que gasta dinheiro). */
  private answer(d: Decision, b: DecisionButton): void {
    const a: Answer = { label: b.label, state: 'espera', at: Date.now() };
    a.timer = setTimeout(() => void this.deliver(d, b, a), UNDO_MS);
    this.answers.set(d.key, a);
    const id = this.roomOf(d.room)?.id;
    if (this.chat.docked && id) {
      this.roomId = id;
      this.chat.showRoom(id, false);
    }
    this.ctx.invalidate();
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
    this.paintQueue(fresh, list.filter((d) => isOld(d, now)), left, now);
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

  private paintQueue(fresh: Decision[], old: Decision[], left: number, now: number): void {
    const row = (d: Decision) => `${d.key}|${d.title}|${d.sub}|${this.answers.get(d.key)?.state ?? ''}|${d.at < now ? ago(d.at, now) : ''}`;
    this.queue.classList.toggle('is-clear', left === 0);
    const chief = this.chief();
    const withChief = !!chief && this.chat.docked && this.roomOf(chief)?.id === this.roomId;
    this.swap(this.queue, [left, this.showOld, chief?.agent, withChief, ...fresh.map(row), '--', ...old.map(row)].join('\n'), () => [
      h('div', { class: 'pn-queue__head' }, h('h1', { text: headline(left), attrs: { id: 'pn-queue-t' } }), chief ? this.chiefBtn(chief, withChief) : h('p', { text: left ? 'O resto segue sozinho.' : 'As salas seguem sozinhas.' })),
      ...fresh.map((d) => this.decisionEl(d, now)),
      ...(this.showOld ? old.map((d) => this.decisionEl(d, now)) : []),
      old.length ? h('div', { class: 'pn-queue__old' }, this.btn('old', this.showOld ? 'Esconder as antigas' : old.length === 1 ? 'Ver 1 pergunta antiga' : `Ver ${old.length} perguntas antigas`, 'text', () => ((this.showOld = !this.showOld), this.ctx.invalidate()))) : null,
    ]);
  }

  private chiefBtn(chief: PainelRoom, on: boolean): HTMLElement {
    const b = this.btn('chefe', on ? 'Falando com o chefe' : 'Falar com o chefe', 'line', () => this.talk(chief), chief.agent ? `${chief.agent} sabe como estão todas as salas` : undefined);
    b.setAttribute('aria-pressed', String(on));
    b.prepend(icon(lookOf(CHIEF).icon, 18));
    return b;
  }

  private decisionEl(d: Decision, now: number): HTMLElement {
    const a = this.answers.get(d.key);
    const actions = h('div', { class: 'pn-dec__actions' });
    const url = this.board?.pedidos.url;
    if (a && a.state !== 'falhou') {
      const text = a.state === 'espera' ? `Mandando “${a.label}”…` : a.state === 'mandando' ? 'Mandando…' : `Mandado: ${a.label}`;
      actions.append(h('span', { class: 'pn-dec__done', role: 'status', text }));
      if (a.state === 'espera') actions.append(this.btn(`${d.key}:undo`, 'Desfazer', 'text', () => this.undo(d)));
    } else if (d.kind === 'pix') {
      if (url) actions.append(this.link(url, 'Abrir painel de pedidos', 'dark'));
    } else {
      actions.append(this.btn(`${d.key}:ok`, d.kind === 'permissao' ? 'Ver e responder' : 'Responder', d.buttons.length ? 'text' : 'dark', () => this.talk(d.room)));
      for (const b of d.buttons) actions.append(this.btn(`${d.key}:${b.label}`, b.label, b.strong ? 'dark' : 'line', () => this.answer(d, b)));
    }
    const look = lookOf(d.room.folder);
    const removable = d.kind === 'pergunta' || d.kind === 'proposta';
    const el = h(
      'article',
      { class: 'pn-dec', style: `--sala:${look.color}` },
      h('span', { class: 'pn-dec__room' }, h('span', { class: 'pn-dec__dot' }), h('span', {}, h('strong', { text: d.room.name }), d.at > 0 && d.at < now ? h('small', { text: ago(d.at, now) }) : null)),
      h('div', { class: 'pn-dec__text' }, h('h3', { text: d.title }), d.sub ? h('p', { text: d.sub }) : null, a?.state === 'falhou' ? h('p', { class: 'pn-dec__error', role: 'alert', text: a.error ?? 'Não deu para mandar.' }) : null),
      actions,
    );
    if (removable && (!a || a.state === 'falhou')) {
      el.append(h('button', { class: 'pn-dec__x', type: 'button', text: '×', title: 'Tirar da lista (não responde o agente)', attrs: { 'aria-label': `Tirar da lista: ${d.title}`, 'data-k': `${d.key}:x` }, on: { click: () => this.dismiss(d) } }));
    }
    return el;
  }

  private link(url: string, text: string, kind: 'dark' | 'line'): HTMLElement {
    return h('a', { class: `pn-btn pn-btn--${kind}`, text, attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' } });
  }

  private paintChief(now: number): void {
    const r = this.chief();
    this.office.hidden = !r;
    if (!r) return;
    const agent = this.agentOf(r);
    const info = this.roomOf(r);
    const on = !!info && info.id === this.roomId && this.chat.docked;
    const busy = agent?.status === 'working' || agent?.status === 'shell';
    const line = r.last || agent ? roomLine(r, agent) : 'Pergunte como está tudo ou peça algo: ele passa para a sala certa.';
    const seen = r.last || agent ? roomSeen(r, agent, now) : 'Pronto para começar';
    this.office.classList.toggle('is-on', on);
    this.office.classList.toggle('is-busy', busy);
    this.swap(this.office, JSON.stringify([r.agent, agent?.id, line, seen, on]), () => {
      const face = agent ?? (info?.agent && { ...info.agent, kind: 'main' as const });
      return [
        h(
          'button',
          { class: 'pn-chief__open', type: 'button', attrs: { 'aria-pressed': String(on), 'data-k': 'sala:chefe' }, on: { click: () => this.talk(r) } },
          h('span', { class: `pn-chief__face${agent ? '' : ' is-off'}` }, face ? createAvatar(face, 'lg') : null),
          h('span', { class: 'pn-chief__who' }, h('span', { class: 'pn-chief__name', text: r.agent ?? r.name }), h('span', { text: 'Chefe do escritório' })),
          h('span', { class: 'pn-chief__line' }, h('span', { text: line }), h('small', { text: seen })),
          h('span', { class: 'pn-chief__cta', text: on ? 'Na conversa' : 'Conversar' }),
        ),
      ];
    });
  }

  private paintPlan(now: number): void {
    const b = this.board!;
    const rooms = b.rooms.filter((r) => !r.off && r.folder.toLowerCase() !== CHIEF);
    const doors = DOORS.map((d) => ({ d, s: doorState(d, b.rooms, b.tasks, now) }));
    const p = b.pedidos;
    const info = rooms.map((r) => {
      const agent = this.agentOf(r);
      const id = this.roomOf(r)?.id;
      return { r, agent, id, on: !!id && id === this.roomId && this.chat.docked, line: roomLine(r, agent), seen: roomSeen(r, agent, now), queue: b.tasks.filter((t) => t.room === r.path && t.state !== 'feita').length };
    });
    const sig = JSON.stringify([info.map((i) => [i.r.path, i.r.name, i.agent?.id, i.agent?.status, i.on, i.line, i.seen, i.queue]), doors.map((x) => x.s), p.linked, p.error, p.data, this.linking, this.linkError]);
    // Preenchendo o acesso ao painel de pedidos: não refaz o formulário embaixo dos dedos.
    if (this.linking && this.sigs.has(this.plan) && this.plan.querySelector('form') && !this.linkError) return;
    this.swap(this.plan, sig, () =>
      info.map((i) => {
        const look = lookOf(i.r.folder);
        const busy = i.agent?.status === 'working' || i.agent?.status === 'shell';
        const face = i.agent ?? (this.roomOf(i.r)?.agent && { ...this.roomOf(i.r)!.agent!, kind: 'main' as const });
        const who = i.r.agent ?? i.agent?.name;
        const main = h(
          'button',
          { class: 'pn-room__open', type: 'button', attrs: { 'aria-pressed': String(i.on), 'data-k': `sala:${i.r.folder}` }, on: { click: () => this.talk(i.r) } },
          h('span', { class: 'pn-room__head' }, h('span', { class: 'pn-room__icon' }, icon(look.icon, 18)), h('span', {}, h('span', { class: 'pn-room__name', text: i.r.name }), who ? h('span', { class: 'pn-room__who', text: who }) : null)),
          h('span', { class: 'pn-room__line', text: i.line }),
          h('span', { class: 'pn-room__foot' }, h('span', { text: i.seen }), i.queue ? h('span', { text: i.queue === 1 ? '1 demanda' : `${i.queue} demandas` }) : null),
          face ? h('span', { class: `pn-room__face${i.agent ? '' : ' is-off'}` }, createAvatar(face, 'md')) : null,
        );
        const el = h('div', { class: `pn-room${i.on ? ' is-on' : ''}${busy ? ' is-busy' : ''}${i.r.folder === 'pedidos' ? ' pn-room--wide' : ''}`, style: `${look.area ? `grid-area:${look.area};` : ''}--sala:${look.color};--piso:${look.tint}` }, main);
        if (i.r.folder === 'pedidos') el.append(this.ordersEl());
        for (const { d, s } of doors) {
          if (d.from !== i.r.folder || s === 'parede') continue;
          const to = rooms.find((x) => x.folder === d.to);
          const door = h('span', { class: `pn-door pn-door--${d.side} is-${s}`, style: d.side === 'right' ? `top:${d.at}%` : `left:${d.at}%`, title: s === 'trancada' ? `Para ${to?.name}: espera a sua aprovação` : `Aberta para ${to?.name}` });
          if (s === 'trancada') {
            const l = h('span', { class: 'pn-lock' });
            l.innerHTML = LOCK;
            door.append(l);
          }
          el.append(door);
        }
        return el;
      }),
    );
  }

  // ------------------------------------------------------------------ pedidos

  private ordersEl(): HTMLElement {
    const p = this.board!.pedidos;
    if (this.linking) return this.linkForm();
    if (!p.linked || !p.data) {
      return h(
        'div',
        { class: 'pn-orders pn-orders--off' },
        h('p', { text: p.error ?? 'Ligue o painel de pedidos para ver aqui o que falta comprar e pagar.' }),
        p.linked ? null : this.btn('pedidos:ligar', 'Ligar painel de pedidos', 'dark', () => ((this.linking = true), (this.linkError = ''), this.ctx.invalidate())),
      );
    }
    const d = p.data;
    const stage = (n: number, label: string, extra = '', hot = false) => h('li', { class: `pn-stage${hot && n ? ' is-hot' : ''}` }, h('strong', { text: String(n) }), h('span', { text: label }), extra ? h('small', { text: extra }) : null);
    return h(
      'div',
      { class: 'pn-orders' },
      h(
        'ol',
        { class: 'pn-stages', attrs: { 'aria-label': 'Pedidos por etapa' } },
        stage(d.semVinculo, 'Sem vínculo'),
        stage(d.aComprar, 'A comprar', d.maisAntigoHoras && d.aComprar ? `o mais antigo, há ${d.maisAntigoHoras >= 48 ? `${Math.floor(d.maisAntigoHoras / 24)} dias` : `${Math.round(d.maisAntigoHoras)} h`}` : ''),
        stage(d.pix, 'Pix a pagar', d.pixCents ? money(d.pixCents) : '', true),
        stage(d.comprado, 'Comprado'),
        stage(d.comRastreio, 'Com rastreio'),
      ),
      h(
        'div',
        { class: 'pn-orders__foot' },
        this.link(p.url!, 'Abrir painel de pedidos', 'line'),
        h('span', { text: p.error ?? '' }),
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
    const err = h('p', { class: 'pn-form__error', role: 'alert', text: this.linkError });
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
    this.sigs.delete(this.plan);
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
    this.memory.hidden = !this.dockMq?.matches || !room;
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
