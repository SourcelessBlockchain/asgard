// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * What the transport refuses to do for a node, a proxy or a captive portal.
 *
 * Found by an independent review of the Python client on 2026-12-01, and checked here for the same
 * defect: no size cap on an answer (`response.text()` read whatever arrived), a GET route with no
 * timeout at all, redirects left to the platform default, credentials accepted in the endpoint and
 * printed in every error, a `timeoutMs` of 0, a negative one or one past `setTimeout`'s range
 * accepted, and an answer's JSON-RPC id never compared with the request's.
 *
 * Sockets, where a real `fetch` has to be shown doing something, are opened on 61750-61799 only.
 */

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Client, OutcomeUnknown, RpcError } from '../src/client.js';
import { CAPTURED, stubFetch } from './stub.mjs';

const MIB = 1024 * 1024;
const PORTS = Array.from({ length: 50 }, (_, index) => 61750 + index);
const STATUS = CAPTURED.getStatus;
let nextPort = 0;

async function listenInRange(handler) {
  // `connection: close` on every answer, so `fetch` keeps no socket in its pool for the next test
  // to be handed when it binds the same port: that socket is dead, and reads as ECONNRESET.
  const closingHandler = (request, response) => {
    response.setHeader('connection', 'close');
    handler(request, response);
  };
  // A different port each time as well: a request aborted by an earlier test can leave a socket in
  // the pool for that origin, and a new server on the same port would be sent the next request on it.
  const start = nextPort;
  nextPort = (nextPort + 1) % PORTS.length;
  for (const port of [...PORTS.slice(start), ...PORTS.slice(0, start)]) {
    const server = http.createServer(closingHandler);
    const bound = await new Promise((resolve) => {
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => resolve(true));
    });
    if (bound) return { server, endpoint: `http://127.0.0.1:${port}` };
  }
  throw new Error('no free port in 61750-61799');
}

async function closing(server, run) {
  try {
    return await run();
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

const envelope = (result, id = 1) => JSON.stringify({ jsonrpc: '2.0', id, result });

/** A fetch that answers every call with `make(url, init)`. */
const answering = (make) => async (url, init) => make(url, init);

describe('an answer has a size limit', () => {
  it('is sixteen mebibytes unless the caller says otherwise', () => {
    assert.equal(new Client('https://node.test', { fetch: stubFetch({}).fetch }).maxResponseBytes, 16 * MIB);
  });

  it('refuses an answer that declares more than the limit', async () => {
    const body = envelope({ ...STATUS, padding: 'x'.repeat(64 * 1024) });
    const fetch = answering(() => new Response(body, { status: 200, headers: { 'content-length': String(body.length) } }));
    const client = new Client('https://node.test', { fetch, maxResponseBytes: 16 * 1024 });
    await assert.rejects(() => client.status(), (error) => {
      assert.ok(error instanceof OutcomeUnknown, String(error));
      assert.match(error.message, /16384/);
      assert.match(error.message, /maxResponseBytes/);
      return true;
    });
  });

  it('stops reading an answer with no length once it passes the limit', async () => {
    let pulled = 0;
    const stream = () => new ReadableStream({
      pull(controller) {
        pulled += 1;
        if (pulled > 64) controller.close();
        else controller.enqueue(new TextEncoder().encode('y'.repeat(65536)));
      },
    });
    const client = new Client('https://node.test', {
      fetch: answering(() => new Response(stream(), { status: 200 })), maxResponseBytes: MIB,
    });
    await assert.rejects(() => client.status(), (error) => {
      assert.ok(error instanceof OutcomeUnknown, String(error));
      assert.match(error.message, /maxResponseBytes/);
      return true;
    });
    assert.ok(pulled < 64, `read ${pulled} of 64 chunks`);
  });

  it('reads an answer inside the limit', async () => {
    const client = new Client('https://node.test', {
      fetch: answering(() => new Response(envelope(STATUS), { status: 200 })), maxResponseBytes: 1024,
    });
    assert.deepEqual(await client.status(), STATUS);
  });

  it('holds a GET route to the limit too', async () => {
    const body = JSON.stringify({ ok: true, padding: 'z'.repeat(4096) });
    const client = new Client('https://node.test', {
      fetch: answering(() => new Response(body, { status: 200 })), maxResponseBytes: 1024,
    });
    await assert.rejects(() => client.health(), OutcomeUnknown);
  });

  it('refuses a limit that means nothing', () => {
    for (const bad of [0, -1, 1.5, true, null, '16', Number.NaN]) {
      assert.throws(() => new Client('https://node.test', { fetch: stubFetch({}).fetch, maxResponseBytes: bad }), {
        message: /maxResponseBytes/,
      }, String(bad));
    }
  });
});

describe('the timeout covers the whole request', () => {
  it('refuses a timeout that is not a positive number of milliseconds setTimeout can hold', () => {
    for (const bad of [null, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, '15', true, 2 ** 31]) {
      assert.throws(() => new Client('https://node.test', { fetch: stubFetch({}).fetch, timeoutMs: bad }), {
        message: /timeoutMs/,
      }, String(bad));
    }
  });

  it('gives a GET route the same deadline as a call', async () => {
    // `_get` passed no signal at all, so a GET that never answered never failed.
    const fetch = (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
    const client = new Client('https://node.test', { fetch, timeoutMs: 200 });
    const started = Date.now();
    await assert.rejects(() => client.health(), OutcomeUnknown);
    assert.ok(Date.now() - started < 2_000);
  });

  it('fails a body sent one byte at a time at the timeout, on a real socket', async () => {
    const body = envelope(STATUS);
    const { server, endpoint } = await listenInRange((request, response) => {
      request.resume();
      response.writeHead(200, { 'content-type': 'application/json', 'content-length': String(body.length) });
      let index = 0;
      const timer = setInterval(() => {
        if (index >= body.length || response.destroyed) { clearInterval(timer); response.end(); return; }
        response.write(body[index]);
        index += 1;
      }, 200);
      response.on('close', () => clearInterval(timer));
    });
    await closing(server, async () => {
      const started = Date.now();
      await assert.rejects(() => new Client(endpoint, { timeoutMs: 1_000 }).status(), OutcomeUnknown);
      assert.ok(Date.now() - started < 3_000, `took ${Date.now() - started} ms`);
    });
  });

  it('fails a GET route sent one byte at a time at the timeout, on a real socket', async () => {
    const { server, endpoint } = await listenInRange((request, response) => {
      request.resume();
      response.writeHead(200, { 'content-length': '400' });
      const timer = setInterval(() => (response.destroyed ? clearInterval(timer) : response.write(' ')), 50);
      response.on('close', () => clearInterval(timer));
    });
    await closing(server, async () => {
      const started = Date.now();
      await assert.rejects(() => new Client(endpoint, { timeoutMs: 1_000 }).health(), OutcomeUnknown);
      assert.ok(Date.now() - started < 3_000, `took ${Date.now() - started} ms`);
    });
  });
});

describe('a redirect is not followed', () => {
  async function redirecting(status, run) {
    const seen = [];
    const { server, endpoint } = await listenInRange((request, response) => {
      seen.push(`${request.method} ${request.url}`);
      request.resume();
      response.writeHead(status, { location: '/landed', 'content-length': '0' });
      response.end();
    });
    await closing(server, () => run(endpoint, seen));
  }

  it('refuses a read answered with a redirect, naming the status', async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      await redirecting(status, async (endpoint, seen) => {
        await assert.rejects(() => new Client(endpoint, { timeoutMs: 5_000 }).status(), (error) => {
          assert.ok(error instanceof RpcError, String(error));
          assert.ok(!(error instanceof OutcomeUnknown), String(error));
          assert.equal(error.httpStatus, status);
          assert.match(error.message, new RegExp(String(status)));
          assert.match(error.message, /redirect/);
          return true;
        });
        assert.deepEqual(seen, ['POST /']);
      });
    }
  });

  it('reports a write answered with a redirect as an unknown outcome', async () => {
    await redirecting(302, async (endpoint, seen) => {
      await assert.rejects(() => new Client(endpoint, { timeoutMs: 5_000 }).submitTransaction({ id: 'x' }), (error) => {
        assert.ok(error instanceof OutcomeUnknown, String(error));
        assert.equal(error.httpStatus, 302);
        assert.match(error.message, /302/);
        return true;
      });
      assert.deepEqual(seen, ['POST /']);
    });
  });

  it('does not redirect a GET route either', async () => {
    await redirecting(301, async (endpoint, seen) => {
      await assert.rejects(() => new Client(endpoint, { timeoutMs: 5_000 }).health(), (error) => {
        assert.ok(error instanceof RpcError, String(error));
        assert.equal(error.httpStatus, 301);
        assert.match(error.message, /redirect/);
        return true;
      });
      assert.deepEqual(seen, ['GET /health']);
    });
  });

  it('asks fetch not to follow, on every request', async () => {
    const modes = [];
    const { fetch } = stubFetch(CAPTURED, { routes: { '/health': { ok: true } } });
    const watching = (url, init) => { modes.push(init?.redirect); return fetch(url, init); };
    const client = new Client('https://node.test', { fetch: watching });
    await client.status();
    await client.health();
    assert.deepEqual(modes, ['manual', 'manual']);
  });
});

describe('an endpoint carries no credentials', () => {
  it('refuses userinfo without repeating it', () => {
    for (const endpoint of [
      'https://someone:hunter2-secret@node.example',
      'http://someone:hunter2-secret@127.0.0.1:8083',
      'https://hunter2-secret@node.example',
    ]) {
      assert.throws(() => new Client(endpoint, { fetch: stubFetch({}).fetch }), (error) => {
        assert.doesNotMatch(error.message, /hunter2-secret/);
        assert.match(error.message, /credentials/);
        return true;
      });
    }
  });
});

describe('the answer is for this request', () => {
  it('refuses an answer carrying another id', async () => {
    for (const other of [2, '1', true, 1.5]) {
      const client = new Client('https://node.test', {
        fetch: answering(() => new Response(envelope(STATUS, other), { status: 200 })),
      });
      await assert.rejects(() => client.status(), (error) => {
        assert.ok(error instanceof OutcomeUnknown, `${JSON.stringify(other)}: ${error}`);
        assert.match(error.message, /\bid\b/);
        return true;
      });
    }
  });

  it('reads an answer with the same id, or a null one', async () => {
    for (const same of [1, null]) {
      const client = new Client('https://node.test', {
        fetch: answering(() => new Response(envelope(STATUS, same), { status: 200 })),
      });
      assert.deepEqual(await client.status(), STATUS);
    }
  });
});

describe("the environment's proxy is not used", () => {
  it('sends nothing through HTTP_PROXY, in a fresh process', async () => {
    const proxied = [];
    const proxy = await listenInRange((request, response) => {
      proxied.push(`${request.method} ${request.url}`);
      request.resume();
      response.end(envelope({ proxied: true }));
    });
    const node = await listenInRange((request, response) => {
      request.resume();
      response.end(envelope(STATUS));
    });
    await closing(proxy.server, () => closing(node.server, async () => {
      const client = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'client.js')).href;
      const script = `const { Client } = await import(${JSON.stringify(client)});`
        + `process.stdout.write(JSON.stringify(await new Client(${JSON.stringify(node.endpoint)}).status()));`;
      const env = {
        ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/_proxy$/i.test(key))),
        HTTP_PROXY: proxy.endpoint, HTTPS_PROXY: proxy.endpoint, http_proxy: proxy.endpoint, https_proxy: proxy.endpoint,
      };
      // Asynchronous, because the two servers answer on this process's event loop.
      const ran = await new Promise((resolve) => {
        execFile(process.execPath, ['--input-type=module', '-e', script], { env, timeout: 30_000 }, (error, stdout, stderr) => {
          resolve({ error, stdout, stderr });
        });
      });
      assert.equal(ran.error, null, ran.stderr);
      assert.deepEqual(JSON.parse(ran.stdout), STATUS);
      assert.deepEqual(proxied, []);
    }));
  });
});
