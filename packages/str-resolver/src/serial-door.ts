// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { AsgardError } from '@str4tus/asgard-client';

import type { DoorCallOptions, ResolverClient } from './types.js';

/** Tasks that may wait behind the one in flight. Beyond this the door is refused as busy. */
export const SERIAL_DOOR_MAX_WAITING = 64;

/**
 * A holder door that is asked one question at a time.
 *
 * Why: the courier on its old door (`rpc.xplstr.org:8443`) accepted new connections slowly.
 * Measured 2026-11-19, six connections opened at once took 1 s, 1 s, 7 s, 7 s, 15 s, and the sixth
 * was never accepted, while 443 accepted all six in under 0.1 s. The default door is now on 443
 * (`ASGARD.courierUrl`), and a holder door is still asked in series, since any holder door may be
 * slow to accept connections. Asked in parallel, the resolver opened several
 * connections and some failed, so a site that exists would read as "could not be reached".
 * Asked in series, `fetch` keeps reusing the one kept-open connection.
 *
 * A request that could not reach the door (`unavailable`, `timeout`) is tried once more. An
 * answer the door gave, including a refusal, is never retried: it is the door's answer.
 *
 * Because a request may wait here a long time:
 *  - a task whose `signal` aborts leaves the queue and rejects with the abort reason, and is never
 *    sent (nor retried) once aborted;
 *  - `prepare` runs inside the queue, just before each send, so a signed access request spends
 *    none of its freshness window waiting (the holder refuses one older than
 *    OORT_ACCESS_WINDOW_MS, strblkv1 `src/hostless/oort.ts`);
 *  - at most SERIAL_DOOR_MAX_WAITING tasks wait; one more is refused at once as `unavailable`.
 */
export function serialDoor(door: ResolverClient, retries = 1): ResolverClient {
  const waiting: Array<() => void> = [];
  let busy = false;

  const pump = (): void => {
    if (busy) return;
    const start = waiting.shift();
    if (start === undefined) return;
    busy = true;
    start();
  };
  const finished = (): void => {
    busy = false;
    pump();
  };

  function enqueue<T>(work: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (waiting.length >= SERIAL_DOOR_MAX_WAITING) {
      return Promise.reject(new AsgardError('unavailable', 'the holder door is busy'));
    }
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        const at = waiting.indexOf(start);
        if (at >= 0) waiting.splice(at, 1);
        reject(signal!.reason);
      };
      function start(): void {
        signal?.removeEventListener('abort', onAbort);
        if (signal?.aborted) {
          reject(signal.reason);
          finished();
          return;
        }
        withRetry(work, retries, signal).then(resolve, reject).finally(finished);
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      waiting.push(start);
      pump();
    });
  }

  return {
    preparesParams: true,
    verifyGenesis: () => enqueue(() => door.verifyGenesis(), undefined),
    rpc: <T = unknown>(method: string, params?: Record<string, unknown>, options?: DoorCallOptions) =>
      enqueue(() => send<T>(door, method, params, options), options?.signal),
  };
}

/** One send: the parameters prepared now, not when the task was queued. */
async function send<T>(door: ResolverClient, method: string, params: Record<string, unknown> | undefined, options: DoorCallOptions | undefined): Promise<T> {
  const prepare = options?.prepare;
  if (prepare === undefined) return door.rpc<T>(method, params);
  return door.rpc<T>(method, { ...params, ...(await prepare()) });
}

async function withRetry<T>(task: () => Promise<T>, retries: number, signal: AbortSignal | undefined): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (attempt >= retries || !unreachable(error)) throw error;
    }
  }
}

function unreachable(error: unknown): boolean {
  return error instanceof AsgardError && (error.code === 'unavailable' || error.code === 'timeout');
}
