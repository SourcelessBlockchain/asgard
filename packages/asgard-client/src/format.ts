// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { DEFAULT_DECIMALS } from './constants.js';

const MINOR = /^-?\d+$/;

/**
 * A minor-unit amount as a decimal figure, exactly: bigint arithmetic, never a float.
 *
 * `formatMinor('10020000000000000')` is `'1002'`; `formatMinor('1', 13)` is `'0.0000000000001'`;
 * trailing zeros of the fraction are dropped and a whole figure carries no point. No grouping
 * separators, no rounding, no symbol: those are the page's business, and a figure that is still
 * exact here can be grouped later without losing anything.
 *
 * Throws a TypeError on anything that is not an integer amount, rather than showing a made-up
 * figure.
 */
export function formatMinor(minor: string | bigint, decimals: number = DEFAULT_DECIMALS): string {
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new RangeError(`decimals must be a whole number from 0 to 255; got ${String(decimals)}`);
  }
  let value: bigint;
  if (typeof minor === 'bigint') {
    value = minor;
  } else if (typeof minor === 'string' && MINOR.test(minor.trim())) {
    value = BigInt(minor.trim());
  } else {
    throw new TypeError(`a minor-unit amount must be a bigint or a decimal integer string; got ${JSON.stringify(String(minor))}`);
  }
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const sign = negative ? '-' : '';
  if (decimals === 0) return `${sign}${magnitude.toString()}`;
  const scale = 10n ** BigInt(decimals);
  const whole = magnitude / scale;
  const fraction = (magnitude % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction === '' ? `${sign}${whole.toString()}` : `${sign}${whole.toString()}.${fraction}`;
}
