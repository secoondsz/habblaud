// Movimento da aba Painel (fork secoondsz). São poucos, e cada um explica alguma coisa: a porta que abre e a demanda que
// atravessa, a decisão que sai e a próxima que entra, a troca de aba. Só transform e opacity, pela Web Animations API
// (interrompe no meio sem saltar). Com "reduzir movimento" ligado, nada anda: fica só o esmaecer.
import { h } from './dom';

export const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
export const EASE_IN_OUT = 'cubic-bezier(0.77, 0, 0.175, 1)';

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Troca do cartão de decisão: o antigo sai para a esquerda (rápido) enquanto o novo entra. `dir` -1 = voltando. */
export function swapCard(box: HTMLElement, next: HTMLElement, dir: 1 | -1 = 1): void {
  // Clique em cima de clique: o que ainda estava saindo some na hora.
  for (const old of box.querySelectorAll('.is-leaving')) old.remove();
  const prev = box.firstElementChild as HTMLElement | null;
  if (!prev || typeof prev.animate !== 'function') return void box.replaceChildren(next);
  prev.classList.add('is-leaving');
  prev.inert = true;
  box.append(next);
  const x = reduced() ? 0 : 14 * dir;
  prev.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-x}px)` }], { duration: 140, easing: EASE_OUT, fill: 'forwards' }).onfinish = () => prev.remove();
  next.animate([{ opacity: 0, transform: `translateX(${x}px)` }, { opacity: 1, transform: 'none' }], { duration: 240, easing: EASE_OUT });
}

/** Escritório <-> Painel com o mouse: esmaece em vez de cortar do escuro para o claro. Pelo teclado, troca na hora. */
export function fadeIn(el: HTMLElement): void {
  for (const a of el.getAnimations?.() ?? []) a.cancel();
  el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE_OUT });
}

export function fadeOut(el: HTMLElement, done: () => void): void {
  if (typeof el.animate !== 'function') return done();
  const a = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: EASE_OUT });
  a.onfinish = done;
}

/** `down` = altura dentro do elemento: 0,5 no meio da porta; mais embaixo no personagem, na mão e não no rosto. */
const point = (el: Element, base: DOMRect, down: number) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2 - base.left, y: r.top + r.height * down - base.top };
};

/**
 * A demanda sai do agente que passou, cruza a porta e chega no agente que recebeu. Um papel só, uma vez, quando ela
 * chega de verdade na caixa da outra sala. Devolve quanto tempo leva até chegar.
 */
export function flyDocument(stage: HTMLElement, from: Element, to: Element, door: Element | null): number {
  if (reduced() || typeof stage.animate !== 'function') return 0;
  const base = stage.getBoundingClientRect();
  if (!base.width || base.bottom < 0 || base.top > innerHeight) return 0;
  const pts = [point(from, base, 0.8), ...(door ? [point(door, base, 0.5)] : []), point(to, base, 0.8)];
  const len = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  const total = len.reduce((a, b) => a + b, 0) || 1;
  // Mais longe, um pouco mais de tempo, para a velocidade parecer a mesma.
  const travel = Math.min(1_100, Math.max(620, total * 2.1));
  const at = (p: { x: number; y: number }, s = 1) => `translate(${Math.round(p.x - 11)}px, ${Math.round(p.y - 14)}px) scale(${s})`;
  const doc = h('span', { class: 'pn-doc', attrs: { 'aria-hidden': 'true' } });
  stage.append(doc);
  const delay = door ? 260 : 60;
  let run = 0;
  const frames = pts.map((p, i) => {
    if (i) run += len[i - 1];
    return { transform: at(p), offset: run / total };
  });
  doc.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, delay: delay - 40, fill: 'both', easing: EASE_OUT });
  doc.animate(frames, { duration: travel, delay, easing: EASE_IN_OUT, fill: 'both' }).onfinish = () => {
    doc.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards', easing: EASE_OUT }).onfinish = () => doc.remove();
  };
  // A aba pode ir para o fundo no meio do caminho: o papel não fica esquecido na tela.
  setTimeout(() => doc.remove(), delay + travel + 1_500);
  return delay + travel;
}
