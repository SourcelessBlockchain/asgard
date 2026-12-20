// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { describe, expect, it } from 'vitest';
import { AsgardClient, AsgardError } from '../src/index.js';
import { asgard, ok } from './fake-fetch.js';

/**
 * The fields a value decision reads, held to the types the node sends. The answers below copy the
 * shape the node sends: decimal-string lines, `-1` for "no line", booleans for flags.
 */

const STATUS = { chainId: 1313, chainHeight: '77696', latestBlockHashHex: 'a', headProducedAtMs: 1, secondsSinceHead: 2, seatsOnRoll: 1313 };
const BACKING = {
  depthLine: '77685', irreversibleLine: '-1', backed: false, quorumCount: null, quorumThreshold: 876, seats: 1313,
  retention: 'pruned', detail: 'height 77685 is buried 12 deep ... so it is NOT irreversible.',
};
const TX = { txId: '00', phase: 'final', settledForGood: true, render: 'r', safeForValue: false, contested: false, valueDepth: 600, finalityBasis: 'depth' };

async function statusOf(answer: unknown) {
  return new AsgardClient({ fetch: asgard((req) => ok(req, answer)).fetch }).status();
}

async function txOf(answer: unknown) {
  return new AsgardClient({ fetch: asgard((req) => ok(req, answer)).fetch }).transaction('00');
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AsgardError);
    return (error as AsgardError).code;
  }
  return 'accepted';
}

describe('getStatus.finalityBacking', () => {
  it('passes the answer the node sends, unchanged', async () => {
    await expect(statusOf({ ...STATUS, finalityBacking: BACKING })).resolves.toEqual({ ...STATUS, finalityBacking: BACKING });
  });

  it('passes an answer without it: the field is optional', async () => {
    await expect(statusOf(STATUS)).resolves.toEqual(STATUS);
  });

  it('passes a backed line the irreversible line covers', async () => {
    const backing = { ...BACKING, irreversibleLine: '77690', backed: true, quorumCount: 900 };
    await expect(statusOf({ ...STATUS, finalityBacking: backing })).resolves.toMatchObject({ finalityBacking: { backed: true } });
  });

  const refused: Array<[string, unknown]> = [
    ['not an object', 'backed'],
    ['an array', [BACKING]],
    ['backed as a string', { ...BACKING, backed: 'false' }],
    ['backed missing', { ...BACKING, backed: undefined }],
    ['a numeric depth line', { ...BACKING, depthLine: 77685 }],
    ['a numeric irreversible line', { ...BACKING, irreversibleLine: -1 }],
    ['a fractional line', { ...BACKING, depthLine: '77685.5' }],
    ['an empty line', { ...BACKING, irreversibleLine: '' }],
    ['backed with no irreversible line', { ...BACKING, backed: true }],
    ['backed below the depth line', { ...BACKING, irreversibleLine: '77684', backed: true }],
    ['backed with no depth line', { ...BACKING, depthLine: '-1', backed: true }],
    ['a fractional quorum count', { ...BACKING, quorumCount: 1.5 }],
    ['a negative threshold', { ...BACKING, quorumThreshold: -1 }],
    ['a numeric detail', { ...BACKING, detail: 7 }],
  ];
  for (const [what, backing] of refused) {
    it(`refuses ${what}`, async () => {
      expect(await codeOf(statusOf({ ...STATUS, finalityBacking: backing }))).toBe('shape');
    });
  }
});

describe('transaction: the fields a payee acts on', () => {
  it('passes the answer the node sends, unchanged', async () => {
    await expect(txOf(TX)).resolves.toEqual(TX);
  });

  it('passes safeForValue true on an answer settled for good', async () => {
    await expect(txOf({ ...TX, safeForValue: true })).resolves.toMatchObject({ safeForValue: true });
  });

  const refused: Array<[string, unknown]> = [
    ['safeForValue as the string "false"', { ...TX, safeForValue: 'false' }],
    ['safeForValue as the string "true"', { ...TX, safeForValue: 'true' }],
    ['safeForValue as a number', { ...TX, safeForValue: 1 }],
    ['safeForValue true on an answer not settled for good', { ...TX, safeForValue: true, settledForGood: false }],
    ['contested as a string', { ...TX, contested: 'no' }],
    ['a fractional valueDepth', { ...TX, valueDepth: 600.5 }],
    ['a string valueDepth', { ...TX, valueDepth: '600' }],
    ['a negative valueDepth', { ...TX, valueDepth: -1 }],
    ['a numeric finalityBasis', { ...TX, finalityBasis: 2 }],
    ['a numeric blockHashHex', { ...TX, blockHashHex: 12 }],
  ];
  for (const [what, answer] of refused) {
    it(`refuses ${what}`, async () => {
      expect(await codeOf(txOf(answer))).toBe('shape');
    });
  }
});
