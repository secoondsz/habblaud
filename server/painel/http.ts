// Rotas da aba Painel (fork secoondsz). A trava (quem pode chamar) é conferida em http/app.ts.
//   GET  /api/painel                        o quadro (shared/painel.ts)
//   POST /api/painel/tarefa   {room, file, acao: 'renovar' | 'concluir'}
//   POST /api/painel/pedidos  {url, email, senha}   liga o painel de pedidos (só pelo próprio computador)
//   POST /api/painel/pedidos/sair                   desliga
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PainelBoard } from '../../shared/painel';
import { readJson, sendJson } from '../http/app';
import type { Board } from './board';
import type { PedidosLink } from './pedidos';

export function createPainelRoutes(board: Board, pedidos: PedidosLink): (req: IncomingMessage, res: ServerResponse, path: string, local: boolean) => void {
  const fail = (res: ServerResponse, err: unknown) => {
    const status = (err as { status?: number })?.status;
    sendJson(res, typeof status === 'number' ? status : 500, { error: typeof status === 'number' && err instanceof Error ? err.message : 'não deu certo agora' });
  };
  return (req, res, path, local) => {
    if (path === '/api/painel') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'use GET' });
      pedidos.status().then((p) => {
        const out: PainelBoard = { at: Date.now(), rooms: board.rooms(), tasks: board.tasks(), pedidos: p };
        sendJson(res, 200, out);
      }).catch((err) => fail(res, err));
      return;
    }
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'use POST' });
    readJson(req)
      .then(async (raw) => {
        const b = (raw ?? {}) as Record<string, unknown>;
        if (path === '/api/painel/tarefa') {
          const ok = b.acao === 'renovar' ? board.renew(b.room, b.file) !== undefined : b.acao === 'concluir' ? board.finish(b.room, b.file) : false;
          return sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'Essa demanda não está mais na caixa da sala.' });
        }
        if (path === '/api/painel/pedidos' || path === '/api/painel/pedidos/sair') {
          // A senha só é digitada no próprio computador (a porta do celular é HTTP dentro do Tailscale).
          if (!local) return sendJson(res, 403, { error: 'Ligue o painel de pedidos pelo computador do escritório.' });
          if (path.endsWith('/sair')) await pedidos.unlink();
          else {
            const r = await pedidos.link(b.url, b.email, b.senha);
            if ('error' in r) return sendJson(res, 400, r);
          }
          return sendJson(res, 200, { ok: true });
        }
        sendJson(res, 404, { error: 'rota desconhecida' });
      })
      .catch((err) => fail(res, err));
  };
}
