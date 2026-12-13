// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/** A recording fake of `fetch`, so no unit test needs a socket. */

export const GENESIS = '1cf8655125cc1bbbc0ca06a491f53775499785c349b4d0f5748d5ea170e517bf';
export const OTHER = 'ab'.repeat(32);

export interface SeenRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  credentials: unknown;
  redirect: unknown;
  body: unknown;
  signal: AbortSignal | undefined;
}

export interface Reply {
  status?: number;
  /** An object is sent as JSON; a string is sent verbatim. */
  body?: unknown;
  headers?: Record<string, string>;
}

export type Handler = (req: SeenRequest) => Reply | Promise<Reply> | 'hang' | 'fail';

export function genesisResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { genesisHashHex: GENESIS, chainId: 1313, chainBinding: GENESIS, identityChainBinding: GENESIS, ...overrides };
}

/** A JSON-RPC success for the request it answers. */
export function ok(req: SeenRequest, result: unknown): Reply {
  return { body: { jsonrpc: '2.0', id: (req.body as { id: unknown }).id, result } };
}

export function rpcMethod(req: SeenRequest): string | undefined {
  return (req.body as { method?: string } | undefined)?.method;
}

export function fakeFetch(handler: Handler): { fetch: typeof fetch; calls: SeenRequest[] } {
  const calls: SeenRequest[] = [];
  const fn = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
    const req: SeenRequest = {
      url: String(input),
      method: init.method ?? 'GET',
      headers,
      credentials: init.credentials,
      redirect: init.redirect,
      body: typeof init.body === 'string' ? JSON.parse(init.body) as unknown : undefined,
      signal: init.signal ?? undefined,
    };
    calls.push(req);
    const reply = await handler(req);
    if (reply === 'fail') throw new TypeError('fetch failed');
    if (reply === 'hang') {
      return new Promise<Response>((_resolve, reject) => {
        req.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    const body = typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body ?? null);
    return new Response(body, { status: reply.status ?? 200, headers: reply.headers ?? {} });
  };
  return { fetch: fn as typeof fetch, calls };
}

/** A fake Asgard: genesis on both doors, plus whatever `rest` answers for other methods. */
export function asgard(
  rest: (req: SeenRequest) => Reply | Promise<Reply> | 'hang' | 'fail' = (req) => ok(req, null),
  genesis: Record<string, unknown> = genesisResult(),
): { fetch: typeof fetch; calls: SeenRequest[] } {
  return fakeFetch((req) => {
    if (req.method === 'GET' && req.url.endsWith('/v1/genesis')) return { body: genesis };
    if (rpcMethod(req) === 'genesis') return ok(req, genesis);
    return rest(req);
  });
}
