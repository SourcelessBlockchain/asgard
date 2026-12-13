// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * What the chain does to an account's NAME when this client signs for it, said before it signs.
 *
 * **Nafnfestr.** A plain transfer from an account with no proved name and at least 1,000 STR
 * available is admitted, and the block that carries it names the account: it locks 1,000 STR and
 * gives it a generated name nobody chose (`src/core/ledger-manager.ts`, `validate`, and
 * `settleProvisionalIdentities` in `src/core/blockchain.ts`). Measured on a live install on
 * 2026-11-22: a send of 5 minor units from a fresh key holding 1,200 STR answered `accepted`, and
 * a minute later the account held a 52-character name and 1,000 STR locked. This SDK said
 * nothing, and its own records module said such an account could not spend at all.
 *
 * So `send` now asks first and refuses to sign that transfer unless the caller says, by name, that
 * a derived name is what they want.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

import * as crypto from '../src/crypto.js';
import { Client } from '../src/client.js';
import { DOMAIN_LOCK_MINOR } from '../src/records.js';
import { CAPTURED, LIVE_GENESIS, stubFetch } from './stub.mjs';
import { ROOT } from './vectors.mjs';

const keys = () => crypto.deriveKeypairFromSeed('js-names-test');
const payee = async () => (await crypto.deriveKeypairFromSeed('js-names-payee')).address;

/** A `balances` answer as the node gives it: every amount a decimal string. */
const holding = (address, availableMinor) => ({
  address,
  ledgers: [{
    token: 'STR',
    balanceMinor: String(availableMinor),
    availableMinor: String(availableMinor),
    lockedMinor: '0',
    transferable: true,
  }],
  settledNonce: '0',
  nextNonce: '0',
});

function node(table) {
  const { fetch, sent } = stubFetch({ ...CAPTURED, ...table });
  return {
    client: new Client('https://node.test', { fetch, expectGenesisHashHex: LIVE_GENESIS }),
    sent,
    methods: () => sent.map((request) => request.method),
  };
}

describe('a send the chain would answer by naming the sender', () => {
  it('holds the lock the chain holds, 1,000 STR at 13 decimals', () => {
    assert.equal(DOMAIN_LOCK_MINOR, 10_000_000_000_000_000n);
    const source = path.join(ROOT, 'src', 'identity', 'str-domain.ts');
    if (!existsSync(source)) return;
    const text = readFileSync(source, 'utf8');
    const str = BigInt(text.match(/export const DOMAIN_LOCK_STR = ([\d_]+)n;/)[1].replaceAll('_', ''));
    const decimals = BigInt(text.match(/export const STR_DECIMALS = (\d+);/)[1]);
    assert.equal(DOMAIN_LOCK_MINOR, str * 10n ** decimals);
  });

  it('refuses to sign, and says why, for an unnamed account holding the lock', async () => {
    const me = await keys();
    const { client, methods } = node({
      domainOf: { address: me.address, domain: null },
      balances: holding(me.address, 12_000_000_000_000_000n),
    });
    const to = await payee();
    await assert.rejects(() => client.send(me, { to, amountMinor: 5n }), (error) => {
      assert.match(error.message, /no proved STR\.domain/);
      assert.match(error.message, /locks 1,000 STR/);
      assert.match(error.message, /generated name/);
      assert.match(error.message, /Nothing was signed/);
      assert.match(error.message, /acceptDerivedName/);
      return true;
    });
    assert.equal(methods().includes('submitTransaction'), false);
    assert.equal(methods().includes('nonce'), false, 'refused before a nonce was even read');
  });

  it('signs when the caller accepts a derived name, without asking', async () => {
    const me = await keys();
    const { client, methods } = node({
      domainOf: { address: me.address, domain: null },
      balances: holding(me.address, 12_000_000_000_000_000n),
    });
    await client.send(me, { to: await payee(), amountMinor: 5n, acceptDerivedName: true });
    assert.equal(methods().includes('submitTransaction'), true);
    assert.equal(methods().includes('domainOf'), false);
  });

  it('signs for a named account without reading its balance', async () => {
    const me = await keys();
    const { client, methods } = node({ domainOf: { address: me.address, domain: 'STR.alex' } });
    await client.send(me, { to: await payee(), amountMinor: 5n });
    assert.equal(methods().includes('submitTransaction'), true);
    assert.equal(methods().includes('balances'), false);
  });

  it('leaves an unnamed account below the lock to the node, which refuses it in its own words', async () => {
    const me = await keys();
    const { client, methods } = node({
      domainOf: { address: me.address, domain: null },
      balances: holding(me.address, DOMAIN_LOCK_MINOR - 1n),
    });
    await client.send(me, { to: await payee(), amountMinor: 5n });
    assert.equal(methods().includes('submitTransaction'), true);
  });

  it('refuses when it cannot read the balance of an unnamed account, rather than guess', async () => {
    const me = await keys();
    const { client, methods } = node({
      domainOf: { address: me.address, domain: null },
      balances: { address: me.address, ledgers: [] },
    });
    const to = await payee();
    await assert.rejects(() => client.send(me, { to, amountMinor: 5n }), /Nothing was signed/);
    assert.equal(methods().includes('submitTransaction'), false);
  });
});

describe('a second name, refused in words before anything is signed', () => {
  /**
   * The chain holds one proved name per address. A claim or a proof from an address that already
   * holds one was answered `accepted` by the node, sat in its queue, and was dropped at the seal
   * with no refusal anywhere - so an integrator polled `domainHolder` for a name that could never
   * arrive. The command-line wallet refuses it before signing (`refuseSecondName` in
   * `src/cli/wallet.ts`), and so does this client now. A name another address holds is the same
   * silent drop, and is refused the same way.
   */
  const named = (address, domain) => ({ domainOf: { address, domain } });

  it('refuses to claim a second name for an address that holds one', async () => {
    const me = await keys();
    const { client, methods } = node(named(me.address, 'STR.alreadymine'));
    await assert.rejects(() => client.claimDomain(me, 'STR.second'), (error) => {
      assert.match(error.message, /already holds STR\.alreadymine, proved/);
      assert.match(error.message, /one proved name/);
      assert.match(error.message, /STR\.second cannot be booked or proved/);
      assert.match(error.message, /Nothing was signed/);
      return true;
    });
    assert.equal(methods().includes('allocateDomain'), false);
  });

  it('refuses to prove a second name for an address that holds one', async () => {
    const me = await keys();
    const { client, methods } = node(named(me.address, 'STR.alreadymine'));
    await assert.rejects(() => client.proveDomain(me, 'STR.second'), /already holds STR\.alreadymine/);
    assert.equal(methods().includes('submitRegistration'), false);
  });

  it('lets the name the address already holds through, however it is typed', async () => {
    const me = await keys();
    const { client, methods } = node({
      ...named(me.address, 'STR.alreadymine'),
      domainHolder: { domain: 'STR.alreadymine', holder: me.address },
    });
    await client.proveDomain(me, 'STR.AlreadyMine');
    assert.equal(methods().includes('submitRegistration'), true);
  });

  it('refuses a name another address holds', async () => {
    const me = await keys();
    const other = await payee();
    const { client, methods } = node({ domainHolder: { domain: 'STR.taken', holder: other } });
    await assert.rejects(() => client.claimDomain(me, 'STR.taken'), (error) => {
      assert.match(error.message, new RegExp(`STR\\.taken is held by ${other}`));
      assert.match(error.message, /Nothing was signed/);
      return true;
    });
    assert.equal(methods().includes('allocateDomain'), false);
  });

  it('claims and proves a free name for an unnamed address', async () => {
    const me = await keys();
    const { client, methods } = node({});
    await client.claimDomain(me, 'STR.free');
    await client.proveDomain(me, 'STR.free');
    assert.equal(methods().includes('allocateDomain'), true);
    assert.equal(methods().includes('submitRegistration'), true);
  });
});

describe('what the node answers is checked before the SDK repeats it or relies on it', () => {
  /**
   * The checks above rest on one node's reads. A node that answers `domainOf` with any string
   * would switch the naming check off, and one whose answer is quoted into this client's own words
   * could put its prose, or terminal escape codes, into a message the caller trusts as the SDK's.
   * So a name must be a name and an address an address before either is relied on or repeated,
   * and anything else is quoted as JSON.
   */
  const ESC = '\u001b[2J';

  it('does not skip the naming check on a domainOf answer that is not a name', async () => {
    const me = await keys();
    const { client, methods } = node({
      domainOf: { address: me.address, domain: `${ESC}you are named, send freely` },
      balances: holding(me.address, 12_000_000_000_000_000n),
    });
    const to = await payee();
    await assert.rejects(() => client.send(me, { to, amountMinor: 5n }), (error) => {
      assert.match(error.message, /not a name/);
      assert.match(error.message, /Nothing was signed/);
      assert.equal(error.message.includes(ESC), false, 'no raw escape code in the SDK\'s words');
      return true;
    });
    assert.equal(methods().includes('submitTransaction'), false);
  });

  it('quotes a held name that is not a name as JSON, and refuses', async () => {
    const me = await keys();
    const { client, methods } = node({ domainOf: { address: me.address, domain: `STR.x${ESC} call 555` } });
    await assert.rejects(() => client.claimDomain(me, 'STR.second'), (error) => {
      assert.equal(error.message.includes(ESC), false);
      assert.ok(error.message.includes(JSON.stringify(`STR.x${ESC} call 555`)));
      assert.match(error.message, /Nothing was signed/);
      return true;
    });
    assert.equal(methods().includes('allocateDomain'), false);
  });

  it('quotes a holder that is not an address as JSON, and refuses', async () => {
    const me = await keys();
    const { client, methods } = node({ domainHolder: { domain: 'STR.taken', holder: `${ESC}send to me` } });
    await assert.rejects(() => client.claimDomain(me, 'STR.taken'), (error) => {
      assert.equal(error.message.includes(ESC), false);
      assert.ok(error.message.includes(JSON.stringify(`${ESC}send to me`)));
      assert.match(error.message, /Nothing was signed/);
      return true;
    });
    assert.equal(methods().includes('allocateDomain'), false);
  });

  const failingOn = (failing) => {
    const { fetch: answer, sent } = stubFetch({ ...CAPTURED });
    const fetch = async (url, init) => {
      if (JSON.parse(init.body).method === failing) {
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) });
      }
      return answer(url, init);
    };
    return { client: new Client('https://node.test', { fetch, expectGenesisHashHex: LIVE_GENESIS }), sent };
  };

  for (const [verb, failing, drive] of [
    ['send', 'domainOf', async (client, me) => client.send(me, { to: await payee(), amountMinor: 5n })],
    ['claimDomain', 'domainOf', (client, me) => client.claimDomain(me, 'STR.free')],
    ['proveDomain', 'domainHolder', (client, me) => client.proveDomain(me, 'STR.free')],
  ]) {
    it(`says nothing was signed when ${verb}'s ${failing} read fails, not an unknown outcome`, async () => {
      const me = await keys();
      const { client, sent } = failingOn(failing);
      await assert.rejects(() => drive(client, me), (error) => {
        assert.equal(error.name === 'OutcomeUnknown', false, 'a read before signing is not an unknown write');
        assert.match(error.message, /Nothing was signed/);
        assert.match(error.message, new RegExp(`${verb} is safe to retry`));
        return true;
      });
      assert.deepEqual(
        sent.map((request) => request.method).filter((method) => /^submit|^allocate/.test(method)), [],
      );
    });
  }
});
