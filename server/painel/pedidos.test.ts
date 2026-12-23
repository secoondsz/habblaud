import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { panelUrl, PedidosLink } from './pedidos';

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init, headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) } });

function setup(over: Partial<{ expired: () => boolean }> = {}) {
  const file = join(mkdtempSync(join(tmpdir(), 'pedidos-')), 'dados', 'painel-pedidos.json');
  const calls: { url: string; cookie?: string }[] = [];
  let now = 1_000_000;
  const fetcher = async (url: string, init?: RequestInit) => {
    const h = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, cookie: h.Cookie });
    if (url.endsWith('/api/login')) {
      const b = JSON.parse(String(init?.body)) as { senha: string };
      return b.senha === 'certa' ? json({ ok: true }, { headers: { 'Set-Cookie': 'pedidos_sessao=abc123; Path=/; HttpOnly' } }) : json({ erro: 'E-mail ou senha incorretos.' }, { status: 401 });
    }
    if (over.expired?.()) return json({ erro: 'x' }, { status: 401 });
    if (url.endsWith('/api/indicadores')) return json({ semVinculo: 2, aComprar: 7, comprado: 3, comRastreio: 11, maisAntigoHoras: 30 });
    if (url.endsWith('/api/pix')) return json({ pix: [{ valorCents: 4590, codigo: '000201SEGREDO', pedido: '#1' }, { valorCents: null }] });
    return json({ ok: true });
  };
  return { file, calls, fetcher, link: new PedidosLink(file, fetcher, () => now), later: (ms: number) => (now += ms) };
}

describe('ligação com o painel de pedidos', () => {
  it('guarda só a sessão, nunca a senha, e mostra só contagens', async () => {
    const s = setup();
    expect(await s.link.link('painel.exemplo.com/', 'davi@x.com', 'certa')).toEqual({ ok: true });
    const saved = readFileSync(s.file, 'utf8');
    expect(saved).toContain('abc123');
    expect(saved).not.toContain('certa');
    if (process.platform !== 'win32') expect(statSync(s.file).mode & 0o777).toBe(0o600);
    const st = await s.link.status();
    expect(st.data).toEqual({ semVinculo: 2, aComprar: 7, pix: 2, pixCents: 4590, comprado: 3, comRastreio: 11, maisAntigoHoras: 30 });
    expect(JSON.stringify(st)).not.toMatch(/SEGREDO|abc123/);
  });

  it('senha errada: mostra o recado do painel e não guarda nada', async () => {
    const s = setup();
    expect(await s.link.link('https://painel.exemplo.com', 'davi@x.com', 'errada')).toEqual({ error: 'E-mail ou senha incorretos.' });
    expect(existsSync(s.file)).toBe(false);
  });

  it('volta ligado depois de reiniciar e pergunta no máximo uma vez por minuto', async () => {
    const s = setup();
    await s.link.link('https://painel.exemplo.com', 'davi@x.com', 'certa');
    const again = new PedidosLink(s.file, s.fetcher, () => 1_000_000);
    await again.status();
    const n = s.calls.length;
    await again.status();
    expect(s.calls.length).toBe(n);
  });

  it('sessão vencida: pede para entrar de novo', async () => {
    let expired = false;
    const s = setup({ expired: () => expired });
    await s.link.link('https://painel.exemplo.com', 'davi@x.com', 'certa');
    expired = true;
    s.later(120_000);
    await s.link.status();
    await new Promise((r) => setTimeout(r, 5));
    expect(await s.link.status()).toMatchObject({ linked: false, error: expect.stringContaining('venceu') });
    expect(existsSync(s.file)).toBe(false);
  });

  it('desligar apaga a sessão', async () => {
    const s = setup();
    await s.link.link('https://painel.exemplo.com', 'davi@x.com', 'certa');
    await s.link.unlink();
    expect(existsSync(s.file)).toBe(false);
    expect(s.calls.at(-1)?.url).toContain('/api/logout');
  });

  it('só https', () => {
    expect(panelUrl('http://painel.com')).toBeUndefined();
    expect(panelUrl('javascript:alert(1)')).toBeUndefined();
    expect(panelUrl('https://a:b@x.com')).toBeUndefined();
    expect(panelUrl('https://painel.com/pedidos?x=1')).toBe('https://painel.com');
    expect(panelUrl('http://localhost:3000')).toBe('http://localhost:3000');
  });
});
