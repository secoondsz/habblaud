// Ligação com o painel de pedidos, só para ler os números da sala Pedidos na aba Painel.
// Você entra uma vez com o e-mail e a senha do painel; a senha vai direto para ele e não é guardada: aqui fica só a
// sessão que ele devolve (30 dias), em <dataDir>/painel-pedidos.json (0600), fora da pasta das salas e do backup.
// Só passam contagens e a soma dos Pix: nome, endereço, código do Pix e valor de venda nunca chegam à página.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { PainelPedidos } from '../../shared/painel';

const SESSION = 'pedidos_sessao';
const REFRESH_MS = 60_000;
const TIMEOUT_MS = 12_000;

interface Saved {
  url: string;
  email: string;
  session: string;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Só https (ou o próprio computador, para testes), sem caminho. */
export function panelUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (!text) return undefined;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.username || u.password) return undefined;
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return undefined;
    return u.origin;
  } catch {
    return undefined;
  }
}

export class PedidosLink {
  private saved: Saved | undefined;
  private last: Pick<PainelPedidos, 'data' | 'error' | 'at'> = {};
  private loading: Promise<void> | undefined;

  constructor(private file: string, private fetcher: FetchLike = (u, i) => fetch(u, i), private now: () => number = Date.now) {
    try {
      const s = JSON.parse(readFileSync(file, 'utf8')) as Partial<Saved>;
      if (panelUrl(s.url) && s.email && s.session) this.saved = { url: s.url!, email: s.email, session: s.session };
    } catch {
      /* não ligado */
    }
  }

  /** O que a página mostra agora; atualiza por trás no máximo uma vez por minuto. */
  async status(): Promise<PainelPedidos> {
    if (!this.saved) return { linked: false, ...(this.last.error ? { error: this.last.error } : {}) };
    if (!this.last.at || this.now() - this.last.at > REFRESH_MS) {
      this.loading ??= this.refresh().finally(() => (this.loading = undefined));
      // Na primeira vez espera; depois mostra o que tem e atualiza na próxima.
      if (!this.last.data) await this.loading;
    }
    if (!this.saved) return { linked: false, error: this.last.error };
    return { linked: true, url: this.saved.url, email: this.saved.email, ...this.last };
  }

  async link(url: unknown, email: unknown, password: unknown): Promise<{ ok: true } | { error: string }> {
    const base = panelUrl(url);
    if (!base) return { error: 'Endereço inválido: cole o link do painel de pedidos (começa com https://).' };
    if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email.trim()) || typeof password !== 'string' || !password) return { error: 'Preencha o e-mail e a senha do painel de pedidos.' };
    let res: Response;
    try {
      res = await this.fetcher(`${base}/api/login`, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim(), senha: password }), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      return { error: 'Não consegui falar com esse endereço. Confira o link.' };
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { erro?: unknown };
      return { error: typeof body.erro === 'string' ? body.erro : `O painel de pedidos recusou o acesso (${res.status}).` };
    }
    const cookies = res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''];
    const session = cookies.map((c) => new RegExp(`^${SESSION}=([^;]+)`).exec(c)?.[1]).find(Boolean);
    if (!session) return { error: 'Esse endereço respondeu, mas não parece ser o painel de pedidos.' };
    this.saved = { url: base, email: email.trim(), session };
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.saved), { mode: 0o600 });
    this.last = {};
    await this.refresh();
    return { ok: true };
  }

  async unlink(): Promise<void> {
    const s = this.saved;
    this.forget();
    this.last = {};
    if (s) await this.fetcher(`${s.url}/api/logout`, { method: 'POST', headers: { Cookie: `${SESSION}=${s.session}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => undefined);
  }

  private forget(): void {
    this.saved = undefined;
    rmSync(this.file, { force: true });
  }

  private async get(path: string): Promise<unknown> {
    const s = this.saved!;
    const res = await this.fetcher(`${s.url}${path}`, { redirect: 'error', headers: { Cookie: `${SESSION}=${s.session}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 401) throw new Error('401');
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  }

  private async refresh(): Promise<void> {
    try {
      const [ind, pix] = (await Promise.all([this.get('/api/indicadores'), this.get('/api/pix').catch((e) => (e instanceof Error && e.message === '401' ? Promise.reject(e) : { pix: [] }))])) as [Record<string, unknown>, { pix?: { valorCents?: unknown }[] }];
      const n = (k: string) => (typeof ind[k] === 'number' ? (ind[k] as number) : 0);
      const list = Array.isArray(pix.pix) ? pix.pix : [];
      this.last = {
        at: this.now(),
        data: {
          semVinculo: n('semVinculo'),
          aComprar: n('aComprar'),
          pix: list.length,
          pixCents: list.reduce((s, p) => s + (typeof p.valorCents === 'number' ? p.valorCents : 0), 0),
          comprado: n('comprado'),
          comRastreio: n('comRastreio'),
          maisAntigoHoras: typeof ind.maisAntigoHoras === 'number' ? ind.maisAntigoHoras : null,
        },
      };
    } catch (err) {
      if (err instanceof Error && err.message === '401') {
        this.forget();
        this.last = { error: 'A sessão do painel de pedidos venceu. Entre de novo.' };
      } else this.last = { ...this.last, at: this.now(), error: 'Sem resposta do painel de pedidos agora.' };
    }
  }
}
