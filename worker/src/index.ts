import { UnoRoom } from './unoRoom';
export { UnoRoom };

export interface Env {
  UNO_ROOMS: DurableObjectNamespace<UnoRoom>;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': '*',
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    const match =
      url.pathname.match(/^\/uno\/room\/([a-zA-Z0-9_-]+)/) ||
      url.pathname.match(/^\/room\/([a-zA-Z0-9_-]+)/);
    const roomId = (match?.[1] || url.searchParams.get('room') || '').trim().toLowerCase();
    if (!roomId) {
      return new Response(JSON.stringify({ ok: true, service: 'cardslop-cloud' }), {
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }
    const id = env.UNO_ROOMS.idFromName(roomId);
    const stub = env.UNO_ROOMS.get(id);
    const forwardUrl = new URL(request.url);
    forwardUrl.searchParams.set('room', roomId);
    return stub.fetch(new Request(forwardUrl.toString(), request));
  },
};
