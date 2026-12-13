// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { describe, expect, it } from 'vitest';

import { AsgardError } from '../src/errors.js';
import { DEFAULT_MAX_RESPONSE_BYTES, send } from '../src/transport.js';

/** A response whose body arrives in `chunks` pieces of `size` bytes, optionally declaring its length. */
function streamed(chunks: number, size: number, declare?: number): typeof fetch {
  return (async () => {
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= chunks) return controller.close();
        sent += 1;
        controller.enqueue(new Uint8Array(size).fill(0x61));
      },
    });
    const headers = new Headers(declare === undefined ? {} : { 'content-length': String(declare) });
    return new Response(body, { status: 200, headers });
  }) as unknown as typeof fetch;
}

async function refusal(promise: Promise<unknown>): Promise<AsgardError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AsgardError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('the response size cap (security review M4)', () => {
  it('reads a body under the cap whole', async () => {
    const answer = await send(streamed(4, 1024), 'https://x.test/', { method: 'GET' }, 5_000, 'read', 8 * 1024);
    expect(answer.body.length).toBe(4096);
  });

  it('refuses a body that streams past the cap, without reading the rest', async () => {
    const error = await refusal(send(streamed(10_000, 64 * 1024), 'https://x.test/', { method: 'GET' }, 5_000, 'read', 256 * 1024));
    expect(error.code).toBe('shape');
    expect(error.message).toMatch(/more than 262144 bytes/);
  });

  it('refuses at once when the declared length is already past the cap', async () => {
    const error = await refusal(send(streamed(1, 1000), 'https://x.test/', { method: 'GET' }, 5_000, 'read', 100));
    expect(error.code).toBe('shape');
    const declared = await refusal(send(streamed(1, 10, 1_000_000), 'https://x.test/', { method: 'GET' }, 5_000, 'read', 100));
    expect(declared.code).toBe('shape');
  });

  it('has a default large enough for a 50-block range and small enough to protect the process', () => {
    expect(DEFAULT_MAX_RESPONSE_BYTES).toBeGreaterThanOrEqual(8 * 1024 * 1024);
    expect(DEFAULT_MAX_RESPONSE_BYTES).toBeLessThanOrEqual(32 * 1024 * 1024);
  });
});
