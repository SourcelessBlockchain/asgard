// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * `verifiedFetch` against the inputs a security review named: answers nested past any parser's comfort, paths
 * that are not text, one door under two spellings, a chain the caller did not expect, a read that never ends,
 * holders and doors on private addresses, and upstream words that must not reach an error message.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { CoronaRefusal, unpackCorona } from '../src/corona.js';
import { isPrivateHost, normalHost } from '../src/hosts.js';
import { VerifiedFetchError, anchoredRoot, verifiedFetch } from '../src/verified-fetch.js';
import { BINDING, DOOR_A, DOOR_B, HOSTLESS, KEEPER, plaintextOf, world } from './hostless-fixtures.mjs';

const [SITE, THREE] = HOSTLESS.contents;
const DEEP = 100_000;
const deep = `${'['.repeat(DEEP)}${']'.repeat(DEEP)}`;

async function refusal(promise) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof VerifiedFetchError, `not a VerifiedFetchError: ${error?.stack ?? error}`);
    return error;
  }
  assert.fail('nothing was refused');
}

const read = (vector, options) => verifiedFetch({ spaceId: vector.spaceId, rootHex: vector.manifest.rootHex, holder: KEEPER, ...options });

/** A Corona bundle around an index text written by hand, with no body. */
function bundleWithIndex(text) {
  const index = Buffer.from(text, 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(index.length);
  return new Uint8Array(Buffer.concat([Buffer.from('sourceless-hostless-site-v1\n'), length, index]));
}

describe('nesting and text no parser should be trusted with', () => {
  it('refuses a manifest nested 100,000 deep as a manifest', async () => {
    const { fetch } = world({ vector: SITE, change: (url, answer) => (url.endsWith(SITE.manifest.rootHex) ? { status: 200, body: `{"manifest":${deep}}` } : answer) });
    assert.equal((await refusal(read(SITE, { fetch }))).check, 'manifest');
  });

  it('refuses a chain door whose answer is nested 100,000 deep, with root', async () => {
    const { fetch } = world({
      vector: SITE,
      change: (url, answer) => (url.startsWith(DOOR_A) ? { status: 200, body: `{"jsonrpc":"2.0","id":1,"result":${deep}}` } : answer),
    });
    assert.equal((await refusal(verifiedFetch({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], holder: KEEPER, fetch }))).check, 'root');
  });

  it('refuses a bundle index nested deep, and one whose path is a lone surrogate', async () => {
    await assert.rejects(unpackCorona(bundleWithIndex(`{"files":${deep}}`)), CoronaRefusal);
    const row = `{"length":0,"path":"\\ud800","sha256":"${'0'.repeat(64)}","type":"application/octet-stream"}`;
    await assert.rejects(unpackCorona(bundleWithIndex(`{"files":[${row}]}`)), CoronaRefusal);
  });

  it('refuses a holder with a port that is not one, or an empty query or fragment', async () => {
    const { fetch, asked } = world({ vector: SITE });
    for (const holder of ['https://keeper.example:99999', 'https://keeper.example/?', 'https://keeper.example/#', 'https://keeper.example?']) {
      assert.equal((await refusal(read(SITE, { fetch, holder }))).check, 'input', holder);
    }
    assert.deepEqual(asked, []);
  });
});

describe('two doors are two hosts, on the chain the caller expected', () => {
  it('normalises a host: case, a trailing dot, scheme and port do not make a second door', () => {
    assert.equal(normalHost('https://Door-A.Example.:8443/rpc'), normalHost('http://door-a.example'));
    assert.equal(normalHost('https://[::1]:9/'), '[::1]');
    assert.notEqual(normalHost('https://10.0.0.1'), normalHost('https://10.0.0.2'));
  });

  it('refuses one host named twice under two spellings or two ports', async () => {
    const { fetch, asked } = world({ vector: SITE });
    for (const doors of [[DOOR_A, 'http://DOOR-A.example.:8443'], ['https://10.0.0.1', 'https://10.0.0.1:444']]) {
      assert.equal((await refusal(anchoredRoot({ spaceId: SITE.spaceId, rpcUrls: doors, fetch, allowInsecureHttp: true }))).check, 'root');
    }
    assert.deepEqual(asked, []);
  });

  it('takes an expected chain binding, and refuses doors on another chain', async () => {
    const { fetch } = world({ vector: SITE });
    assert.equal(await anchoredRoot({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], fetch, expectChainBindingHex: BINDING }), SITE.manifest.rootHex);
    const other = 'bb'.repeat(32);
    assert.equal((await refusal(verifiedFetch({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], holder: KEEPER, fetch, expectChainBindingHex: other }))).check, 'root');
    assert.equal((await refusal(anchoredRoot({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], fetch, expectChainBindingHex: 'xyz' }))).check, 'input');
  });

  it('compares door fields strictly: strings, and a price of exactly "0"', async () => {
    const row = { spaceId: SITE.spaceId, creator: 'zk13str_creator', visibility: 'public', priceMinor: '0', manifestRootHex: SITE.manifest.rootHex };
    for (const change of [{ priceMinor: 0 }, { priceMinor: '00' }, { visibility: ['public'] }, { creator: 7 }]) {
      const both = { [DOOR_A]: { ...row, ...change }, [DOOR_B]: { ...row, ...change } };
      const { fetch } = world({ vector: SITE, spaces: both });
      assert.equal((await refusal(anchoredRoot({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], fetch }))).check, 'root', JSON.stringify(change));
    }
  });
});

describe('one deadline for the whole read', () => {
  /** A fetch that answers only after `ms`, and gives up when its signal does. */
  const slow = (inner, ms) => (url, init) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(inner(url, init)), ms);
    init?.signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(init.signal.reason ?? new Error('aborted'));
    }, { once: true });
  });

  it('stops a read whose requests are each quick enough and together are not', async () => {
    const { fetch } = world({ vector: THREE });
    const started = Date.now();
    const error = await refusal(read(THREE, { fetch: slow(fetch, 40), timeoutMs: 10_000, deadlineMs: 100 }));
    assert.equal(error.check, 'transport');
    assert.match(error.message, /deadline/);
    assert.ok(Date.now() - started < 2_000);
  });

  it('stops a keeper that never answers at the deadline, not at the per-request timeout', async () => {
    const never = (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), { once: true });
    });
    const started = Date.now();
    const error = await refusal(read(SITE, { fetch: never, timeoutMs: 60_000, deadlineMs: 80 }));
    assert.equal(error.check, 'transport');
    assert.ok(Date.now() - started < 2_000);
  });

  it('reads everything when the deadline is long enough', async () => {
    const { fetch } = world({ vector: THREE });
    assert.ok(Buffer.from(await read(THREE, { fetch, deadlineMs: 30_000 })).equals(plaintextOf(THREE)));
    assert.equal((await refusal(read(THREE, { fetch, deadlineMs: -1 }))).check, 'input');
  });
});

describe('holders and doors a caller did not mean to reach', () => {
  it('names private, loopback and link-local hosts, and leaves public ones alone', () => {
    for (const host of ['localhost', 'a.localhost', '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.1',
      '169.254.1.1', '100.64.0.1', '0.0.0.0', '[::1]', '[::]', '[fd00::1]', '[fc00::1]', '[fe80::1]', '[::ffff:c0a8:1]', '[::ffff:7f00:1]']) {
      assert.equal(isPrivateHost(host), true, host);
    }
    for (const host of ['keeper.example', '8.8.8.8', '172.32.0.1', '100.128.0.1', '[2001:db8::1]', '[::ffff:808:808]']) {
      assert.equal(isPrivateHost(host), false, host);
    }
  });

  it('refuses them only when asked to, holder and door alike, before asking anything', async () => {
    const { fetch, asked } = world({ vector: SITE });
    for (const holder of ['https://127.0.0.1', 'https://10.1.2.3', 'https://[::1]', 'https://169.254.1.1', 'https://localhost.', 'https://0x7f.1', 'https://[::ffff:192.168.0.1]']) {
      assert.equal((await refusal(read(SITE, { fetch, holder, refusePrivateHosts: true }))).check, 'input', holder);
    }
    const doors = { spaceId: SITE.spaceId, holder: KEEPER, fetch, refusePrivateHosts: true };
    assert.equal((await refusal(verifiedFetch({ ...doors, rpcUrls: ['https://192.168.1.1', DOOR_B] }))).check, 'input');
    assert.deepEqual(asked, []);
    assert.notEqual((await refusal(read(SITE, { fetch, holder: 'https://10.1.2.3' }))).check, 'input');
  });

  it('reaches a holder over plain http on another machine only when allowInsecureHttp says so', async () => {
    const { fetch } = world({ vector: SITE });
    assert.equal((await refusal(read(SITE, { fetch, holder: 'http://keeper.example' }))).check, 'input');
    assert.notEqual((await refusal(read(SITE, { fetch, holder: 'http://keeper.example', allowInsecureHttp: true }))).check, 'input');
  });
});

describe('what a stranger wrote does not reach an error message', () => {
  const MARK = 'UPSTREAM-WORDS-7e1';

  it('names the check, not the manifest\'s own fields', async () => {
    for (const change of [{ suite: MARK }, { rootHex: MARK }, { chunkDigestsHex: [MARK] }]) {
      const body = JSON.stringify({ manifest: { ...SITE.manifest, ...change } });
      const { fetch } = world({ vector: SITE, change: (url, answer) => (url.endsWith(SITE.manifest.rootHex) ? { status: 200, body } : answer) });
      const error = await refusal(read(SITE, { fetch }));
      assert.equal(error.check, 'manifest');
      assert.ok(!error.message.includes(MARK), error.message);
    }
  });

  it('does not repeat a door\'s visibility, price or error text', async () => {
    const row = { spaceId: SITE.spaceId, creator: 'zk13str_creator', visibility: MARK, priceMinor: '0', manifestRootHex: SITE.manifest.rootHex };
    const odd = world({ vector: SITE, spaces: { [DOOR_A]: row, [DOOR_B]: row } });
    const error = await refusal(anchoredRoot({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], fetch: odd.fetch }));
    assert.ok(!error.message.includes(MARK), error.message);
    const garbled = world({ vector: SITE, change: (url, answer) => (url.startsWith(DOOR_A) ? { status: 200, body: `<html>${MARK}</html>` } : answer) });
    const broken = await refusal(anchoredRoot({ spaceId: SITE.spaceId, rpcUrls: [DOOR_A, DOOR_B], fetch: garbled.fetch }));
    assert.equal(broken.check, 'root');
    assert.ok(!broken.message.includes(MARK), broken.message);
  });

  it('does not repeat a bundle\'s paths', async () => {
    const row = `{"length":0,"path":"${MARK}/../x","sha256":"${'0'.repeat(64)}","type":"application/octet-stream"}`;
    const error = await unpackCorona(bundleWithIndex(`{"files":[${row}]}`)).then(() => null, (caught) => caught);
    assert.ok(error instanceof CoronaRefusal);
    assert.ok(!error.message.includes(MARK), error.message);
  });
});
