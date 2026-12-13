// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { AsgardError } from '@str4tus/asgard-client';
import { describe, expect, it } from 'vitest';

import { SERIAL_DOOR_MAX_WAITING, serialDoor } from '../src/serial-door.js';
import type { ResolverClient } from '../src/types.js';

const GENESIS = { chainId: 1313, genesisHashHex: 'aa', chainBinding: 'aa' };

/** A door that records how many calls are in flight at once and can fail on demand. */
function countingDoor(failures: Array<AsgardError | undefined> = []) {
  let inFlight = 0;
  let peak = 0;
  let calls = 0;
  const door: ResolverClient = {
    async verifyGenesis() {
      return GENESIS;
    },
    async rpc<T>(method: string): Promise<T> {
      calls += 1;
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      const failure = failures.shift();
      if (failure !== undefined) throw failure;
      return method as T;
    },
  };
  return { door, stats: () => ({ peak, calls }) };
}

describe('serialDoor', () => {
  it('sends one request at a time, however many are asked for at once', async () => {
    const { door, stats } = countingDoor();
    const serial = serialDoor(door);
    const answers = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((m) => serial.rpc<string>(m)));
    expect(answers).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(stats()).toEqual({ peak: 1, calls: 6 });
  });

  it('retries once when the door could not be reached', async () => {
    const { door, stats } = countingDoor([new AsgardError('unavailable', 'fetch failed')]);
    await expect(serialDoor(door).rpc('space')).resolves.toBe('space');
    expect(stats().calls).toBe(2);
  });

  it('retries once on a timeout, then gives up with the error', async () => {
    const timeout = new AsgardError('timeout', 'slow');
    const { door, stats } = countingDoor([timeout, timeout]);
    await expect(serialDoor(door).rpc('space')).rejects.toBe(timeout);
    expect(stats().calls).toBe(2);
  });

  it('never retries an answer the door gave', async () => {
    const refusal = new AsgardError('rpc', 'no such space');
    const { door, stats } = countingDoor([refusal]);
    await expect(serialDoor(door).rpc('space')).rejects.toBe(refusal);
    expect(stats().calls).toBe(1);
  });

  it('keeps the queue moving after a failure', async () => {
    const { door } = countingDoor([new AsgardError('rpc', 'refused')]);
    const serial = serialDoor(door);
    const [first, second] = await Promise.allSettled([serial.rpc('x'), serial.rpc('y')]);
    expect(first.status).toBe('rejected');
    expect(second).toEqual({ status: 'fulfilled', value: 'y' });
  });

  it('skips a queued task whose load has aborted, rejecting with the abort reason', async () => {
    const { door, stats } = countingDoor();
    const serial = serialDoor(door);
    const controller = new AbortController();
    const first = serial.rpc('first');
    const second = serial.rpc('second', {}, { signal: controller.signal });
    const third = serial.rpc('third');
    const reason = new Error('the load was cancelled');
    controller.abort(reason);
    await expect(second).rejects.toBe(reason);
    await expect(first).resolves.toBe('first');
    await expect(third).resolves.toBe('third');
    expect(stats().calls).toBe(2);
  });

  it('refuses at once a task whose signal has already aborted', async () => {
    const { door, stats } = countingDoor();
    const reason = new Error('gone');
    await expect(serialDoor(door).rpc('x', {}, { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
    expect(stats().calls).toBe(0);
  });

  it('does not retry once the load has aborted', async () => {
    const controller = new AbortController();
    const reason = new Error('stop');
    let calls = 0;
    const door: ResolverClient = {
      verifyGenesis: async () => GENESIS,
      async rpc<T>(): Promise<T> {
        calls += 1;
        controller.abort(reason);
        throw new AsgardError('timeout', 'slow');
      },
    };
    await expect(serialDoor(door).rpc('x', {}, { signal: controller.signal })).rejects.toBe(reason);
    expect(calls).toBe(1);
  });

  it('prepares the parameters inside the queue, just before each send, and again on a retry', async () => {
    const sent: Array<{ method: string; params: Record<string, unknown> | undefined; at: number }> = [];
    let clock = 0;
    let failOnce = true;
    const door: ResolverClient = {
      verifyGenesis: async () => GENESIS,
      async rpc<T>(method: string, params?: Record<string, unknown>): Promise<T> {
        sent.push({ method, params, at: clock });
        await new Promise((resolve) => setTimeout(resolve, 5));
        clock += 1;
        if (method === 'late' && failOnce) {
          failOnce = false;
          throw new AsgardError('unavailable', 'fetch failed');
        }
        return method as T;
      },
    };
    const serial = serialDoor(door);
    const prepared: number[] = [];
    const prepare = async (): Promise<Record<string, unknown>> => {
      prepared.push(clock);
      return { request: `signed at ${clock}` };
    };
    const asked = [serial.rpc('a'), serial.rpc('b'), serial.rpc('late', { epoch: 0 }, { prepare })];
    // Nothing is signed while the task waits behind the others.
    expect(prepared).toEqual([]);
    await Promise.all(asked);
    expect(prepared).toEqual([2, 3]);
    expect(sent.filter((s) => s.method === 'late').map((s) => s.params)).toEqual([
      { epoch: 0, request: 'signed at 2' },
      { epoch: 0, request: 'signed at 3' },
    ]);
  });

  it('never sends a task whose preparation failed, and keeps the queue moving', async () => {
    const { door, stats } = countingDoor();
    const serial = serialDoor(door);
    const broken = new Error('could not sign');
    const [first, second] = await Promise.allSettled([
      serial.rpc('x', {}, { prepare: async () => { throw broken; } }),
      serial.rpc('y'),
    ]);
    expect(first).toEqual({ status: 'rejected', reason: broken });
    expect(second).toEqual({ status: 'fulfilled', value: 'y' });
    expect(stats().calls).toBe(1);
  });

  it(`refuses at once beyond ${SERIAL_DOOR_MAX_WAITING} waiting tasks, as a busy door`, async () => {
    expect(SERIAL_DOOR_MAX_WAITING).toBe(64);
    const { door, stats } = countingDoor();
    const serial = serialDoor(door);
    // One in flight and 64 waiting.
    const accepted = Array.from({ length: SERIAL_DOOR_MAX_WAITING + 1 }, (_, i) => serial.rpc(`m${i}`));
    const refused = serial.rpc('one too many');
    await expect(refused).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('the holder door is busy') });
    expect((await refused.catch((error: unknown) => error)) instanceof AsgardError).toBe(true);
    await Promise.all(accepted);
    expect(stats().calls).toBe(SERIAL_DOOR_MAX_WAITING + 1);
    // Once the queue has drained it accepts again.
    await expect(serial.rpc('again')).resolves.toBe('again');
  });

  it('frees the slot of an aborted waiting task', async () => {
    const { door } = countingDoor();
    const serial = serialDoor(door);
    const controller = new AbortController();
    const running = serial.rpc('running');
    const cancelled = Array.from({ length: SERIAL_DOOR_MAX_WAITING }, () => serial.rpc('w', {}, { signal: controller.signal }));
    controller.abort(new Error('cancelled'));
    await Promise.allSettled(cancelled);
    await expect(serial.rpc('after')).resolves.toBe('after');
    await running;
  });

  it('says it prepares parameters, so a wrapper leaves the signing to it', () => {
    const { door } = countingDoor();
    expect(serialDoor(door).preparesParams).toBe(true);
  });
});
