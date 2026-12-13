// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

import { AsgardError, type HttpErrorDetail } from './errors.js';

/**
 * One request, start to finish, under one timer: the headers AND the body must arrive inside
 * `timeoutMs`, or the request is aborted and answered as `timeout`. Every failure leaves here as
 * an {@link AsgardError}; nothing else does.
 *
 * Requests carry no credentials and follow no redirect: a pinned endpoint that redirects is
 * sending the reader somewhere the pin did not check.
 */

export type FetchLike = typeof fetch;

export interface Answer {
  status: number;
  ok: boolean;
  url: string;
  body: string;
  retryAfter?: string;
}

const EXCERPT = 500;

/**
 * The most a single answer may be. A door is not trusted to keep its answers small: without a
 * cap, one that streams hundreds of MB inside the timeout would be buffered whole, in the Electron
 * main process or the gate (security review M4). 16 MiB holds a 50-block range with attestations
 * and a hostless chunk several times over.
 */
export const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

class TooLarge extends Error {}

/** The body as text, refused as soon as it passes `maxBytes`, declared or streamed. */
async function readCapped(response: Response, maxBytes: number): Promise<string> {
  const declared = Number(response.headers?.get?.('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > maxBytes) throw new TooLarge();
  const stream = response.body;
  if (stream === null || stream === undefined || typeof stream.getReader !== 'function') {
    const text = await response.text();
    if (new TextEncoder().encode(text).length > maxBytes) throw new TooLarge();
    return text;
  }
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new TooLarge();
    }
    parts.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function send(
  fetchImpl: FetchLike,
  url: string,
  init: { method: 'GET' | 'POST'; headers?: Record<string, string>; body?: string },
  timeoutMs: number,
  what: string,
  maxBytes: number = DEFAULT_MAX_RESPONSE_BYTES,
): Promise<Answer> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: init.method,
      ...(init.headers === undefined ? {} : { headers: init.headers }),
      ...(init.body === undefined ? {} : { body: init.body }),
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    const body = await readCapped(response, maxBytes);
    const retryAfter = response.headers?.get?.('retry-after') ?? undefined;
    return {
      status: response.status,
      ok: response.ok,
      url,
      body,
      ...(retryAfter === undefined || retryAfter === null ? {} : { retryAfter }),
    };
  } catch (error) {
    if (error instanceof AsgardError) throw error;
    if (error instanceof TooLarge) {
      controller.abort();
      throw new AsgardError('shape', `${what}: ${url} answered more than ${maxBytes} bytes, so the answer was not read`, { url, maxBytes });
    }
    if (timedOut) {
      throw new AsgardError('timeout', `${what}: no answer from ${url} within ${timeoutMs} ms`, { url, timeoutMs });
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new AsgardError('unavailable', `${what}: ${url} could not be reached (${reason})`, { url, reason });
  } finally {
    clearTimeout(timer);
  }
}

const positive = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

/** A status outside 2xx, as an `http` error carrying what the endpoint said. */
export function httpError(answer: Answer, what: string): AsgardError {
  const detail: HttpErrorDetail = {
    status: answer.status,
    url: answer.url,
    body: answer.body.slice(0, EXCERPT),
    ...(answer.retryAfter === undefined ? {} : { retryAfter: answer.retryAfter }),
  };
  let said = '';
  try {
    const parsed = JSON.parse(answer.body) as unknown;
    if (parsed !== null && typeof parsed === 'object') {
      const p = parsed as { error?: unknown; retryAfterMs?: unknown };
      const wait = positive(p.retryAfterMs) ?? positive((p.error as { data?: { retryAfterMs?: unknown } } | null | undefined)?.data?.retryAfterMs);
      if (wait !== undefined) detail.retryAfterMs = wait;
      const e = p.error;
      if (e !== null && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'number') {
        const { code, message, data } = e as { code: number; message?: unknown; data?: unknown };
        detail.rpcError = { code, message: String(message ?? ''), ...(data === undefined ? {} : { data }) };
        said = `: ${String(message ?? '')} (${code})`;
      } else if (typeof e === 'string') {
        said = `: ${e}`;
      }
    }
  } catch {
    // A body that is not JSON stays in `detail.body`.
  }
  return new AsgardError('http', `${what}: ${answer.url} answered HTTP ${answer.status}${said.slice(0, 300)}`, detail);
}

/** JSON, or a `shape` error that shows the first bytes (usually a proxy page or a wrong port). */
export function parseJson(answer: Answer, what: string): unknown {
  try {
    return JSON.parse(answer.body) as unknown;
  } catch {
    throw new AsgardError(
      'shape',
      `${what}: ${answer.url} answered something that is not JSON; it began ${JSON.stringify(answer.body.slice(0, 120))}`,
      { url: answer.url, body: answer.body.slice(0, EXCERPT) },
    );
  }
}

/**
 * An endpoint URL, with trailing slashes removed. https only, except plain http to this machine
 * (`localhost`, `127.0.0.1`, `[::1]`) or when `allowInsecureHttp` is set — the same rule the SDK's
 * `checkEndpoint` keeps, because anybody on the path of plain http can answer as the node.
 */
export function checkUrl(raw: string, name: string, allowInsecureHttp: boolean): string {
  if (typeof raw !== 'string' || raw.trim() === '') throw new TypeError(`${name} must be a URL`);
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new TypeError(`${name} ${JSON.stringify(raw)} is not a URL`);
  }
  if (url.username !== '' || url.password !== '') throw new TypeError(`${name} may not carry credentials`);
  if (url.search !== '' || url.hash !== '') throw new TypeError(`${name} may not carry a query or a fragment`);
  if (url.protocol === 'http:') {
    const host = url.hostname;
    const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
    if (!loopback && !allowInsecureHttp) {
      throw new TypeError(`${name}: refusing plain http to ${url.host}; use https, or pass allowInsecureHttp for a network you control`);
    }
  } else if (url.protocol !== 'https:') {
    throw new TypeError(`${name}: refusing a ${url.protocol} URL; Asgard is reached over https`);
  }
  return url.toString().replace(/\/+$/, '');
}
