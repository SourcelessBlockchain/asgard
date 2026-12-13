// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

/**
 * Key derivation, addresses, canonical encoding and signing for SourceLess, in JavaScript.
 *
 * This is a PORT, not a second scheme. Every function here reproduces a value the chain itself
 * produces, and `test/conformance.test.mjs` proves it against `spec/conformance-vectors.json` -
 * which is generated from the implementation the chain runs. A client that agrees only with its
 * own tests agrees with its own bugs, and the two failures that causes are both silent:
 *
 *  - an address derived one bit differently shows its holder an empty wallet, with no error and
 *    no explanation that is true;
 *  - a payload canonicalised differently produces a signature the node rejects, and the holder
 *    reads "invalid signature" about a transaction they signed correctly.
 *
 * ZERO DEPENDENCIES, AND THAT IS NOT LUCK
 * ---------------------------------------
 * Everything this needs is in WebCrypto, which is in every browser worth shipping to and in Node
 * 18 and up:
 *
 *  - **Ed25519.** `MEASURED, 2026-09-08` on Node 22: a signature produced through `crypto.subtle`
 *    over a key imported from the same 32 bytes is byte-identical to one from `node:crypto`, so
 *    what this signs is what the chain already verifies. Browser support is Chrome 137+, Safari
 *    17+ and Firefox 129+; anything older gets the refusal in {@link assertCryptoAvailable}
 *    rather than a wallet that silently cannot sign.
 *  - **PBKDF2-HMAC-SHA512**, which is the whole of BIP-39 seed derivation.
 *  - **HKDF-SHA256**, which is the whole of Ariadne's account derivation.
 *  - **SHA-256**, which is the whole of address derivation.
 *
 * The usual answer - `@noble/curves` - would have been a dependency in a tree whose whole point
 * is that it has none, and it turned out not to be needed.
 *
 * EVERYTHING IS ASYNCHRONOUS, AND THAT IS WEBCRYPTO'S SHAPE RATHER THAN A CHOICE
 * -----------------------------------------------------------------------------
 * `crypto.subtle` returns promises. A synchronous API here would mean either a bundled hash and
 * curve implementation - the dependency this file exists without - or blocking the event loop.
 * So `await` is everywhere, including on `deriveAddress`, which is surprising the first time and
 * is the honest shape.
 *
 * WHAT THIS FILE MUST NEVER GAIN
 * ------------------------------
 * A network call. It derives and signs; the caller decides what to do with the result. A crypto
 * module that also talked to a node would be one refactor away from being a crypto module that
 * sends a key to a node.
 */

import { WORDLIST, WORD_INDEX } from './wordlist.js';

export const ADDRESS_PREFIX = 'zk13str_';

/** PKCS#8 prefix for an Ed25519 private key. The same bytes `src/crypto/signing.ts` carries. */
const PKCS8_ED25519_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

/** BIP-39 fixes both of these. Neither is a tunable, and 2048 iterations is not a modern KDF cost. */
const BIP39_ITERATIONS = 2048;
const BIP39_SALT_PREFIX = 'mnemonic';

/** Ariadne's domain separators. Identical strings to `src/crypto/ariadne.ts`, or the keys differ. */
const ACCOUNT_INFO = 'sourceless/ariadne/account/v1';
const VAULT_INFO = 'sourceless/ariadne/vault/v1';
const HKDF_SALT = 'sourceless/ariadne/salt/v1';

export const MAX_VAULT_ROTATION = 4_294_967_295;

const SIZES = new Map([[12, 128], [15, 160], [18, 192], [21, 224], [24, 256]]);

/** A phrase that is not a valid BIP-39 phrase, with the reason named. */
export class MnemonicError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MnemonicError';
  }
}

function subtleOf() {
  const provider = globalThis.crypto;
  if (!provider?.subtle) {
    throw new Error(
      'this environment has no Web Crypto. A wallet cannot sign here, and this SDK will not ask a '
      + 'server to sign for it - that would be a custodial wallet wearing a self-custody label. In '
      + 'Node, `crypto` has been a global since 19; before that, `globalThis.crypto = '
      + "require('node:crypto').webcrypto`.",
    );
  }
  return provider.subtle;
}

/**
 * Whether this environment can actually run a self-custody wallet, and what is missing when not.
 *
 * Checked up front and reported, rather than discovered at the moment somebody presses send. A
 * wallet that let a holder create an identity, write down a phrase and fund it - and then could
 * not sign - would have taken their money by omission.
 */
export async function assertCryptoAvailable() {
  const subtle = subtleOf();
  try {
    const key = await subtle.importKey(
      'pkcs8', buf(pkcs8From(new Uint8Array(32))), { name: 'Ed25519' }, false, ['sign'],
    );
    await subtle.sign('Ed25519', key, buf(new Uint8Array(1)));
  } catch {
    throw new Error(
      'this environment has Web Crypto but no Ed25519, which is the signature scheme this chain '
      + 'uses. Chrome 137+, Safari 17+, Firefox 129+ or Node 18+ can run this SDK; older versions '
      + 'cannot, and there is no fallback that would not mean signing somewhere else.',
    );
  }
}

function pkcs8From(seed) {
  if (seed.length !== 32) throw new Error('an ed25519 private key is 32 bytes');
  const out = new Uint8Array(PKCS8_ED25519_PREFIX.length + 32);
  out.set(PKCS8_ED25519_PREFIX, 0);
  out.set(seed, PKCS8_ED25519_PREFIX.length);
  return out;
}

/**
 * A standalone `ArrayBuffer` for a byte array.
 *
 * Copying is correct rather than merely convenient: WebCrypto's typings exclude a `Uint8Array`
 * whose backing buffer could be a `SharedArrayBuffer`, and a copy also guarantees the view handed
 * to `crypto.subtle` cannot be mutated by anything holding the original while the call is in
 * flight.
 */
function buf(bytes) {
  const out = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(out).set(bytes);
  return out;
}

export function toHex(bytes) {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

export function fromHex(hex) {
  if (typeof hex !== 'string' || !/^([0-9a-fA-F]{2})*$/.test(hex)) {
    throw new Error(`not hex: ${JSON.stringify(hex)}`);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return out;
}

const utf8 = (text) => new TextEncoder().encode(text);

async function sha256(bytes) {
  return new Uint8Array(await subtleOf().digest('SHA-256', buf(bytes)));
}

export async function sha256Hex(input) {
  return toHex(await sha256(typeof input === 'string' ? utf8(input) : input));
}

// ---------------------------------------------------------------------------
// Addresses
// ---------------------------------------------------------------------------

/**
 * The address rules from `src/crypto/signing.ts`, unchanged.
 *
 * sha256 of the raw 32-byte public key, the first 40 hex as the body, then a checksum that is the
 * first 4 hex of `sha256("zk13str-checksum:" + body)` - so a typo in a pasted address is caught
 * before value moves.
 */
export async function deriveAddress(publicKeyHex) {
  const body = (await sha256Hex(fromHex(publicKeyHex))).slice(0, 40);
  const checksum = (await sha256Hex(`zk13str-checksum:${body}`)).slice(0, 4);
  return `${ADDRESS_PREFIX}${body}_${checksum}`;
}

/**
 * Whether an address is one, checksum and all.
 *
 * Asynchronous because the checksum is a hash, and worth the await at every point a caller pastes
 * one: the four checksum characters are the only thing standing between a typo and a transfer to
 * an address nobody holds, which is irreversible and looks exactly like a successful send.
 */
export async function isValidAddress(address) {
  if (typeof address !== 'string' || !address.startsWith(ADDRESS_PREFIX)) return false;
  const rest = address.slice(ADDRESS_PREFIX.length);
  if (rest.length !== 45 || rest[40] !== '_') return false;
  const body = rest.slice(0, 40);
  const checksum = rest.slice(41);
  if (!/^[0-9a-f]{40}$/.test(body) || !/^[0-9a-f]{4}$/.test(checksum)) return false;
  return (await sha256Hex(`zk13str-checksum:${body}`)).slice(0, 4) === checksum;
}

/** What a private key signs to prove the public key found for it is its own. Never sent anywhere. */
const PUBLIC_KEY_PROBE = 'sourceless/web-crypto/public-key-check/v1';

/**
 * The Ed25519 public key for a 32-byte private key, as hex.
 *
 * WebCrypto has no "public key of this private key" call, so there are two routes, in order:
 *
 *  1. **A JWK export of the private key**, which carries `x`, the public key. Native, and what
 *     Node, Chrome and Safari answer.
 *  2. **The public key computed from the seed** ({@link ed25519PublicKeyFromSeed}) when the engine
 *     refuses that export or leaves `x` out. `MEASURED, 2026-11-17` in Playwright Firefox 141:
 *     `exportKey('jwk', privateKey)` throws `OperationError` for an Ed25519 key that signs, and
 *     every keypair this SDK derived threw with it. A stock Firefox release has not been measured.
 *
 * Neither route is taken on trust. Whichever key comes back must verify a signature the engine made
 * with the private key, or this throws: a public key that verifies nothing would give the holder an
 * address their key cannot spend from, which is worse than no keypair at all. That is one sign and
 * one verify per call.
 */
export async function publicKeyHexFromPrivate(privateKeyHex) {
  const subtle = subtleOf();
  const seed = fromHex(privateKeyHex);
  let der = new Uint8Array(0);
  let derCopy = new ArrayBuffer(0);
  try {
    der = pkcs8From(seed);
    derCopy = buf(der);
    const key = await subtle.importKey('pkcs8', derCopy, { name: 'Ed25519' }, true, ['sign']);
    const publicKey = (await exportedPublicKey(subtle, key)) ?? await ed25519PublicKeyFromSeed(seed);
    const probe = buf(utf8(PUBLIC_KEY_PROBE));
    const signature = await subtle.sign('Ed25519', key, probe);
    const verifier = await subtle.importKey('raw', buf(publicKey), { name: 'Ed25519' }, false, ['verify']);
    if (!(await subtle.verify('Ed25519', verifier, signature, probe))) {
      throw new Error(
        'the public key found for this private key does not verify its signatures; refusing to '
        + 'return an address it could not spend from',
      );
    }
    return toHex(publicKey);
  } finally {
    seed.fill(0);
    der.fill(0);
    new Uint8Array(derCopy).fill(0);
  }
}

/** The `x` of a JWK export of `key`, or `null` when the engine refuses the export or omits it. */
async function exportedPublicKey(subtle, key) {
  try {
    const jwk = await subtle.exportKey('jwk', key);
    return typeof jwk.x === 'string' ? base64UrlToBytes(jwk.x) : null;
  } catch {
    return null;
  }
}

/** The Ed25519 field prime, 2^255 - 19 (RFC 8032 section 5.1). */
const ED25519_P = 2n ** 255n - 19n;
/** The base point B (RFC 8032 section 5.1), affine. */
const ED25519_BX = 15112221349535400772501151409588531511454012693041857206046113283949847762202n;
const ED25519_BY = 46316835694926478169428394003475163141307993866256225615783033603165251855960n;

function ed25519Mod(value) {
  const r = value % ED25519_P;
  return r >= 0n ? r : r + ED25519_P;
}

function ed25519Pow(base, exponent) {
  let result = 1n;
  let b = ed25519Mod(base);
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = ed25519Mod(result * b);
    b = ed25519Mod(b * b);
  }
  return result;
}

/** Point addition in extended coordinates, a = -1 (RFC 8032 section 5.1.4). Complete: also doubles. */
function ed25519Add(p, q, d2) {
  const [x1, y1, z1, t1] = p;
  const [x2, y2, z2, t2] = q;
  const a = ed25519Mod((y1 - x1) * (y2 - x2));
  const b = ed25519Mod((y1 + x1) * (y2 + x2));
  const c = ed25519Mod(t1 * d2 * t2);
  const d = ed25519Mod(2n * z1 * z2);
  const e = b - a;
  const f = d - c;
  const g = d + c;
  const h = b + a;
  return [ed25519Mod(e * f), ed25519Mod(g * h), ed25519Mod(f * g), ed25519Mod(e * h)];
}

/**
 * RFC 8032 section 5.1.5 key generation: SHA-512 the seed, clamp the low half into a scalar,
 * multiply the base point, encode. `src/wallet/web-crypto.ts` carries the same function; this is a
 * copy rather than an import because the SDK is self-contained, and `test/public-key.test.mjs`
 * holds it to the conformance vectors and to `node:crypto`.
 *
 * **Not constant-time.** BigInt arithmetic takes time that depends on its operands, so the
 * scalar's bits can show in how long this takes. That is acceptable for what it is used for: it
 * runs only when the engine refuses the JWK export, once per key, on the holder's own machine and
 * the holder's own key. Something able to time it that finely is already running beside the key.
 *
 * The caller's `seed` is left as it was; the copies made here are zeroed before returning. The
 * scalar itself is a BigInt, which JavaScript gives no way to clear.
 */
export async function ed25519PublicKeyFromSeed(seed) {
  if (seed.length !== 32) throw new Error('an ed25519 private key is 32 bytes');
  const seedCopy = buf(seed);
  let h = new Uint8Array(0);
  const clamped = new Uint8Array(32);
  try {
    h = new Uint8Array(await subtleOf().digest('SHA-512', seedCopy));
    clamped.set(h.subarray(0, 32));
    clamped[0] &= 248;
    clamped[31] &= 127;
    clamped[31] |= 64;
    let scalar = 0n;
    for (let i = 31; i >= 0; i -= 1) scalar = (scalar << 8n) | BigInt(clamped[i]);
    const d2 = ed25519Mod(2n * -121665n * ed25519Pow(121666n, ED25519_P - 2n));
    let result = [0n, 1n, 1n, 0n];
    let addend = [ED25519_BX, ED25519_BY, 1n, ed25519Mod(ED25519_BX * ED25519_BY)];
    for (let bit = 0; bit < 255; bit += 1) {
      const sum = ed25519Add(result, addend, d2);
      result = ((scalar >> BigInt(bit)) & 1n) === 1n ? sum : result;
      addend = ed25519Add(addend, addend, d2);
    }
    const zInverse = ed25519Pow(result[2], ED25519_P - 2n);
    const x = ed25519Mod(result[0] * zInverse);
    let y = ed25519Mod(result[1] * zInverse);
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) {
      out[i] = Number(y & 0xffn);
      y >>= 8n;
    }
    out[31] |= Number(x & 1n) << 7;
    return out;
  } finally {
    new Uint8Array(seedCopy).fill(0);
    h.fill(0);
    clamped.fill(0);
  }
}

function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/');
  const withPadding = padded + '='.repeat((4 - (padded.length % 4)) % 4);
  if (typeof atob === 'function') {
    const binary = atob(withPadding);
    const out = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
    return out;
  }
  // Node before 16 had no global `atob`. Named rather than assumed, because a client that threw
  // here would throw on the first key it derived.
  return Uint8Array.from(Buffer.from(withPadding, 'base64'));
}

/** What a keypair prints instead of its private key. */
const REDACTED = '<redacted: read keys.privateKeyHex by name>';

/**
 * The three fields, and a rendering that leaves the private key out.
 *
 * **`console.log(keys)` used to print the spending key**, and so did `JSON.stringify` on any log
 * line a keypair was attached to. The key is still an ordinary enumerable field - signing reads
 * it, and `{ ...keys }` must still carry it, or a copied keypair would fail to sign with an error
 * about the wrong thing - but `toJSON`, `toString` and Node's inspector now render it redacted.
 * They are non-enumerable, so `Object.keys(keys)` names exactly the three fields.
 *
 * A browser console still shows the object live: that is the holder's own devtools and nothing
 * this file can or should hide from them.
 */
function withRedaction(keys) {
  const shown = () => ({ address: keys.address, publicKeyHex: keys.publicKeyHex, privateKeyHex: REDACTED });
  const hidden = (value) => ({ value, enumerable: false, writable: false, configurable: false });
  return Object.defineProperties(keys, {
    toJSON: hidden(shown),
    toString: hidden(() => `Keypair(${keys.address}, privateKeyHex ${REDACTED})`),
    [Symbol.for('nodejs.util.inspect.custom')]: hidden(() => shown()),
  });
}

export async function keypairFromPrivate(privateKeyHex) {
  const publicKeyHex = await publicKeyHexFromPrivate(privateKeyHex);
  return withRedaction({ address: await deriveAddress(publicKeyHex), publicKeyHex, privateKeyHex });
}

/**
 * The genesis-style derivation: `sha256("strzk13-seed:" + seed)` is the private key.
 *
 * Reproducible by anyone holding the seed string, which is the point of it and also its whole
 * limitation - the chain refuses a production genesis built from these.
 */
export async function deriveKeypairFromSeed(seed) {
  return keypairFromPrivate(await sha256Hex(`strzk13-seed:${seed}`));
}

// ---------------------------------------------------------------------------
// BIP-39
// ---------------------------------------------------------------------------

/**
 * Characters removed outright before anything else: zero-width and byte-order marks.
 *
 * Named explicitly rather than left to each runtime's idea of whitespace. JavaScript strips U+FEFF
 * with `trim()` and Python's `str.split()` does not, so the same pasted phrase was accepted by one
 * implementation and refused by another. A pasted phrase carrying an invisible character is an
 * ordinary user path, not an attack, and it must behave the same everywhere.
 */
const PHRASE_INVISIBLE = /[​-‍﻿⁠]/g;

/**
 * Characters treated as a word separator, named for the same reason.
 *
 * Python's `str.split()` separates on U+001C-U+001F and U+0085; JavaScript's `\s` does not. The
 * union is taken so that every implementation accepts the same input, rather than each inheriting
 * its own language's answer.
 */
const PHRASE_SEPARATOR = /[\s\x1c-\x1f\x85]+/g;

export function normalizeMnemonic(phrase) {
  return String(phrase ?? '')
    .normalize('NFKD')
    .replace(PHRASE_INVISIBLE, '')
    .replace(PHRASE_SEPARATOR, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Whether a normalised phrase is in the language every implementation accepts.
 *
 * NFKD tables move with the Unicode version - 83 codepoints were measured normalising differently
 * between Node 22 and CPython 3.13 - so asserting the RESULT is ASCII words separated by single
 * spaces makes the accepted language provably identical in every language, and costs nothing:
 * every BIP-39 English word is ASCII by construction.
 */
export function isNormalisedPhraseShape(normalised) {
  return /^[a-z]+( [a-z]+)*$/.test(normalised);
}

export async function mnemonicToEntropy(phrase) {
  const normalised = normalizeMnemonic(phrase);
  if (normalised !== '' && !isNormalisedPhraseShape(normalised)) {
    throw new MnemonicError(
      'a recovery phrase is lowercase English words separated by single spaces. After stripping '
      + 'formatting this one still holds something else - most often a zero-width or non-breaking '
      + 'character pasted in from a document. Retype it rather than pasting it.',
    );
  }
  const words = normalised === '' ? [] : normalised.split(' ');
  const entropyBits = SIZES.get(words.length);
  if (entropyBits === undefined) {
    throw new MnemonicError(
      `a recovery phrase is 12, 15, 18, 21 or 24 words; this one is ${words.length}. Count them `
      + 'again before assuming any word is wrong: a missing or duplicated word is the common cause '
      + 'and it is not the word that looks unfamiliar.',
    );
  }

  let bits = '';
  for (let position = 0; position < words.length; position += 1) {
    const index = WORD_INDEX.get(words[position]);
    if (index === undefined) {
      // The position and never the word: a mistyped word of a recovery phrase is a fragment of the
      // secret, and this message is the text that reaches a log. It was quoted until 2026-12-01.
      throw new MnemonicError(
        `word ${position + 1} of ${words.length} is not in the BIP-39 English wordlist. Every word `
        + 'in a valid phrase is one of 2048, and each is decided by its first four letters - so a '
        + 'word close to a real one is still not that word.',
      );
    }
    bits += index.toString(2).padStart(11, '0');
  }

  const entropy = new Uint8Array(entropyBits / 8);
  for (let index = 0; index < entropy.length; index += 1) {
    entropy[index] = parseInt(bits.slice(index * 8, index * 8 + 8), 2);
  }
  let expected = '';
  for (const byte of await sha256(entropy)) expected += byte.toString(2).padStart(8, '0');
  if (bits.slice(entropyBits) !== expected.slice(0, entropyBits / 32)) {
    throw new MnemonicError(
      'the checksum does not match, so at least one word is wrong or two are swapped. Every word '
      + 'is spelled correctly and in the list, which means the fault is in WHICH words or in what '
      + 'order - check for a transposed pair before re-reading the whole phrase.',
    );
  }
  return entropy;
}

export async function entropyToMnemonic(entropy) {
  const valid = new Set([16, 20, 24, 28, 32]);
  if (!valid.has(entropy.length)) {
    throw new MnemonicError(
      `entropy must be 16, 20, 24, 28 or 32 bytes; received ${entropy.length}. BIP-39 admits five `
      + 'sizes and no others, and a sixth would not be readable by any other wallet.',
    );
  }
  let bits = '';
  for (const byte of entropy) bits += byte.toString(2).padStart(8, '0');
  let checksum = '';
  for (const byte of await sha256(entropy)) checksum += byte.toString(2).padStart(8, '0');
  bits += checksum.slice(0, (entropy.length * 8) / 32);
  const words = [];
  for (let index = 0; index < bits.length; index += 11) {
    words.push(WORDLIST[parseInt(bits.slice(index, index + 11), 2)]);
  }
  return words.join(' ');
}

export async function isValidMnemonic(phrase) {
  try {
    await mnemonicToEntropy(phrase);
    return true;
  } catch {
    // Catches everything and answers false, matching the Python port: a non-string argument
    // raised out of the normaliser in one language and returned false in the other, so the same
    // call answered differently in the two.
    return false;
  }
}

/**
 * A fresh phrase from the platform CSPRNG. 24 words by default.
 *
 * Not because 128 bits is breakable - it is not - but because this phrase is the only thing that
 * reaches a wallet made from one, and there is no escrow behind it. The cost of the larger size is
 * twelve more words on a piece of paper.
 */
export async function generateMnemonic(entropyBits = 256) {
  if (![128, 160, 192, 224, 256].includes(entropyBits)) {
    throw new MnemonicError('entropy must be one of 128, 160, 192, 224 or 256 bits');
  }
  const entropy = new Uint8Array(entropyBits / 8);
  globalThis.crypto.getRandomValues(entropy);
  return entropyToMnemonic(entropy);
}

/**
 * BIP-39: PBKDF2-HMAC-SHA512, 2048 iterations, salt `"mnemonic" + passphrase`.
 *
 * The passphrase is not a password on the phrase: there is no wrong one. Every passphrase produces
 * a valid seed and therefore a different wallet, so a typo does not fail - it silently opens an
 * empty one. That property is BIP-39's, and it is why this is not offered casually.
 */
export async function mnemonicToSeed(phrase, passphrase = '') {
  const normalised = normalizeMnemonic(phrase);
  await mnemonicToEntropy(normalised);
  const subtle = subtleOf();
  const base = await subtle.importKey('raw', buf(utf8(normalised)), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({
    name: 'PBKDF2',
    hash: 'SHA-512',
    salt: buf(utf8((BIP39_SALT_PREFIX + passphrase).normalize('NFKD'))),
    iterations: BIP39_ITERATIONS,
  }, base, 512);
  return new Uint8Array(bits);
}

async function hkdf(seed, info) {
  const subtle = subtleOf();
  const base = await subtle.importKey('raw', buf(seed), 'HKDF', false, ['deriveBits']);
  const bits = await subtle.deriveBits({
    name: 'HKDF', hash: 'SHA-256', salt: buf(utf8(HKDF_SALT)), info: buf(utf8(info)),
  }, base, 256);
  return toHex(new Uint8Array(bits));
}

/**
 * The account key a phrase reaches. This is the identity: lose it and everything is gone.
 *
 * HKDF rather than BIP-32, and not under a SLIP-0044 coin type, because this chain has no
 * registration and deriving under one belonging to somebody else is the exact failure a standard
 * exists to prevent. The consequence is stated rather than hidden: a BIP-32 hardware wallet
 * cannot derive these keys, though it can hold the phrase.
 *
 * `account` selects one of many independent accounts the same words reach; omitted it is 0, the
 * derivation unchanged. See `accountInfoFor`.
 */
export async function accountKeypairFromMnemonic(phrase, passphrase = '', account = 0) {
  const info = accountInfoFor(account);
  return keypairFromPrivate(await hkdf(await mnemonicToSeed(phrase, passphrase), info));
}

/** The highest account index, bounded for the reason `MAX_VAULT_ROTATION` is. */
export const MAX_ACCOUNT_INDEX = 4_294_967_295;

/**
 * The HKDF `info` for account `account` of a phrase.
 *
 * Account 0 is the bare label every phrase has always used, so it reaches the key it always
 * reached. Accounts 1 and up append `/<index>` in plain decimal; `/0` is never produced.
 */
export function accountInfoFor(account) {
  if (!Number.isSafeInteger(account) || account < 0 || account > MAX_ACCOUNT_INDEX) {
    throw new Error(
      `an account index is a whole number from 0 to ${MAX_ACCOUNT_INDEX}; received ${account}`,
    );
  }
  return account === 0 ? ACCOUNT_INFO : `${ACCOUNT_INFO}/${account}`;
}

/**
 * The vault key for rotation `n`, from the same phrase. Numbered from ONE.
 *
 * Zero is refused because it already means *never rotated* in the wallet file, where the vault
 * opens under the account key. The ceiling exists for a cross-language reason: the index is
 * stringified into the HKDF `info`, and JavaScript renders 1e21 as `"1e+21"` where Python renders
 * it in full, so bounding it to 32 bits makes the decimal rendering identical everywhere.
 */
export async function vaultKeypairFromMnemonic(phrase, rotation, passphrase = '') {
  if (!Number.isSafeInteger(rotation) || rotation < 1 || rotation > MAX_VAULT_ROTATION) {
    throw new Error(
      `a rotation index is a whole number from 1 to ${MAX_VAULT_ROTATION}; received ${rotation}`,
    );
  }
  const seed = await mnemonicToSeed(phrase, passphrase);
  return keypairFromPrivate(await hkdf(seed, `${VAULT_INFO}/${rotation}`));
}

// ---------------------------------------------------------------------------
// Canonical encoding and signing
// ---------------------------------------------------------------------------

/**
 * `src/core/canonical.ts`'s encoder, ported.
 *
 * Three properties, all load-bearing because this string is what gets signed: keys sorted by BYTE
 * order (never `localeCompare`, whose answer depends on the runtime's ICU build), bigints as
 * decimal STRINGS, and an explicit refusal for anything JSON would quietly mangle.
 *
 * `undefined` is DROPPED and `null` is KEPT, and the distinction is not cosmetic: a transaction
 * payload carries `"payloadHashHex":null` for every transfer that has no payload, and a port that
 * dropped it produced a payload one field short of the one the chain signs.
 */
export function canonicalStringify(value) {
  return JSON.stringify(normalizeCanonical(value));
}

function normalizeCanonical(value) {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`refusing to encode a non-finite number: ${value}`);
    }
    return value;
  }
  if (typeof value === 'undefined') throw new Error('refusing to encode undefined');
  if (typeof value === 'function' || typeof value === 'symbol') {
    throw new Error(`refusing to encode a ${typeof value}`);
  }
  if (Array.isArray(value)) return value.map(normalizeCanonical);
  if (value && typeof value === 'object') {
    const out = {};
    // Byte order, spelled out. `localeCompare` would sort these differently on some runtimes,
    // which silently changes what gets signed.
    for (const key of Object.keys(value).sort((a, b) => (a === b ? 0 : (a < b ? -1 : 1)))) {
      if (value[key] === undefined) continue;
      out[key] = normalizeCanonical(value[key]);
    }
    return out;
  }
  return value;
}

export async function signMessage(message, privateKeyHex) {
  const subtle = subtleOf();
  const key = await subtle.importKey(
    'pkcs8', buf(pkcs8From(fromHex(privateKeyHex))), { name: 'Ed25519' }, false, ['sign'],
  );
  return toHex(new Uint8Array(await subtle.sign('Ed25519', key, buf(utf8(message)))));
}

export async function verifyMessage(message, signatureHex, publicKeyHex) {
  try {
    const subtle = subtleOf();
    const key = await subtle.importKey(
      'raw', buf(fromHex(publicKeyHex)), { name: 'Ed25519' }, false, ['verify'],
    );
    return await subtle.verify('Ed25519', key, buf(fromHex(signatureHex)), buf(utf8(message)));
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

/**
 * The bytes a transfer signs over - `src/core/transaction.ts`'s payload, field for field.
 *
 * The genesis hash is in it and that is the point: a chain id is self-declared and separates
 * nothing on its own, so a transaction signed for one network must not carry to another.
 *
 * `amountMinor` and `nonce` are **bigints**. Passing a `number` is refused rather than coerced:
 * a JSON number past 2^53 is already wrong in its last digits, and an amount is money.
 */
export function transactionSigningPayload(tx, chainId, genesisHashHex) {
  if (!/^[0-9a-f]{64}$/.test(genesisHashHex ?? '')) {
    throw new Error(
      'a transaction is signed against a 64-hex genesis hash; refusing to sign without one',
    );
  }
  // Ed25519 only. A Gemini transaction's payload carries `pqSuite` and `pqPublicKeyHex` and its
  // classical half signs a composite representative rather than this payload, so producing one
  // here would need ML-DSA-65 and a different signing step. Silently dropping the fields would
  // yield an id that binds a different transaction and a signature the chain rejects while
  // blaming the signature. Refused by name instead.
  if (tx.pqSuite !== undefined || tx.pqPublicKeyHex !== undefined || tx.pqSignatureHex !== undefined) {
    throw new Error(
      'this SDK cannot build a Gemini (ed25519+ml-dsa-65) transaction payload: WebCrypto has no '
      + 'ML-DSA-65. Sign it with `signGeminiTransaction` in src/core/transaction.ts on a runtime '
      + 'that has a lattice implementation.',
    );
  }
  return canonicalStringify({
    chainId: requireNumber(chainId, 'chainId'),
    genesisHashHex,
    from: tx.from,
    to: tx.to,
    amountMinor: requireBig(tx.amountMinor, 'amountMinor'),
    tokenType: tx.tokenType ?? 'STR',
    purpose: tx.purpose ?? 'transfer',
    nonce: requireBig(tx.nonce, 'nonce'),
    timestampMs: requireNumber(tx.timestampMs, 'timestampMs'),
    payloadHashHex: tx.payloadHashHex ?? null,
    publicKeyHex: tx.publicKeyHex,
  });
}

/**
 * A chain integer, or a refusal naming the field.
 *
 * `bigint` and never `number`, and coercion is deliberately NOT offered. JavaScript's two integer
 * types are the whole reason the canonical encoder has two branches: `canonicalStringify` renders
 * a bigint as `"5"` and a number as `5`, so accepting a number here would produce a payload that
 * differs from the chain's in the one field that carries money - and a caller who passed
 * `1e21` would have signed a rounded amount.
 */
function requireBig(value, field) {
  if (typeof value === 'bigint') {
    // An amount and a nonce are counts. A negative one was signed until 2026-12-01: a valid
    // signature over a record the chain refuses.
    if (value < 0n) throw new Error(`${field} cannot be negative, and ${value} is. Nothing was signed`);
    return value;
  }
  throw new Error(
    `${field} must be a bigint - write it as ${typeof value === 'number' ? `${value}n` : "BigInt(x)"}. `
    + 'A JSON number past 2^53 is already wrong in its last digits, and this field is exact.',
  );
}

/** `chainId` and `timestampMs` are the two the protocol signs as JSON NUMBERS. */
function requireNumber(value, field) {
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  throw new Error(`${field} must be a whole number inside 2^53; received ${String(value)}`);
}

/**
 * Signs a transfer, returning the object this chain's RPC door accepts.
 *
 * Two checks before anything is folded, and both are the TypeScript signer's own, because the
 * failure each catches is silent in the worst direction: a record signed with a key that does not
 * match the declared public key verifies as Ed25519 against nothing, and a record whose declared
 * key does not derive `from` is a valid signature over somebody else's transfer.
 *
 * `payloadHashHex` is carried onto the record only when it is SET. The payload folds `?? null`
 * either way, and the node re-derives the payload from the record - so a key present in the
 * payload and absent from the record produces "invalid signature" about a transaction signed
 * correctly.
 */
export async function signTransaction(tx, privateKeyHex, chainId, genesisHashHex) {
  if ((await deriveAddress(tx.publicKeyHex)) !== tx.from) {
    throw new Error(
      'declared public key does not derive the sender address. Nothing was signed: a signature '
      + `over this payload would be valid and would not be about ${tx.from}.`,
    );
  }
  if ((await publicKeyHexFromPrivate(privateKeyHex)) !== tx.publicKeyHex) {
    throw new Error(
      'signing key does not match the declared public key. Nothing was signed, because the node '
      + "would answer 'invalid signature' and the signature is not the thing that is wrong.",
    );
  }
  const payload = transactionSigningPayload(tx, chainId, genesisHashHex);
  const record = {
    id: await sha256Hex(payload),
    from: tx.from,
    to: tx.to,
    // Decimal strings, because JSON carries no bigint and a client posting `1e21` for an amount
    // is a rounding error with a currency attached.
    amountMinor: tx.amountMinor.toString(),
    tokenType: tx.tokenType ?? 'STR',
    purpose: tx.purpose ?? 'transfer',
    nonce: tx.nonce.toString(),
    timestampMs: tx.timestampMs,
    publicKeyHex: tx.publicKeyHex,
    signatureHex: await signMessage(payload, privateKeyHex),
  };
  if (tx.payloadHashHex !== undefined && tx.payloadHashHex !== null) {
    record.payloadHashHex = tx.payloadHashHex;
  }
  return record;
}

/** The id a node computes for the same transaction, so `transaction(txId)` is answerable. */
export async function transactionId(tx, chainId, genesisHashHex) {
  return sha256Hex(transactionSigningPayload(tx, chainId, genesisHashHex));
}

// ---------------------------------------------------------------------------
// Inclusion proofs (proof of existence)
// ---------------------------------------------------------------------------

/** `src/core/blockchain.ts`'s tree separators, or a leaf hashes to a node and the root moves. */
const TX_MERKLE_LEAF = 'str-tx-leaf-v1|';
const TX_MERKLE_NODE = 'str-tx-node-v1|';

/**
 * Whether `txId` is in the block whose transaction root is `rootHex`, given the sibling path.
 *
 * This is the verifier `src/core/rpc.ts` says belongs here: the node serves `transactionProof`
 * but a `verify` call back to that same node proves nothing, because the whole point of an
 * inclusion proof is that the holder checks it against a root IT ALREADY TRUSTS. So `rootHex`
 * must be the `txRootHex` from a header this client reached by following the chain (and whose
 * producer it verified), NEVER the `txRootHex` the same `transactionProof` call handed back -
 * that would only ever return the answer the node being audited wanted to give.
 *
 * It takes the id, not the transaction, for the reason the chain's own `verifyTxMerkleProof`
 * does: a caller that has bound the id to a transaction's contents has done the harder half, and
 * one that has not must not be handed a transaction object to trust. For proof of existence the
 * binding is one line the caller runs first - `sha256Hex(documentBytes)` must equal the
 * transaction's `payloadHashHex`, which is folded into the id the chain signs - and then this
 * confirms that id is in a block, with `producedAtMs` from the trusted header as the timestamp.
 *
 * `ceil(log2(n))` hashes for an n-transaction block, and asynchronous because WebCrypto is.
 */
export async function verifyTxMerkleProof(txId, steps, rootHex) {
  let digest = await sha256Hex(`${TX_MERKLE_LEAF}${txId}`);
  for (const step of steps) {
    digest = step.siblingIsRight
      ? await sha256Hex(`${TX_MERKLE_NODE}${digest}${step.siblingHex}`)
      : await sha256Hex(`${TX_MERKLE_NODE}${step.siblingHex}${digest}`);
  }
  return digest === rootHex;
}

/**
 * A block's hash, computed HERE from what arrived rather than read off the node's `hashHex`.
 *
 * `src/core/blockchain.ts` `computeBlockHash`, ported: sha256 of the canonical
 * `{ header, txs, allocations, registrations }`, an absent record array being an empty one. The
 * door serialises every bigint as a decimal string and the canonical encoder renders a bigint as
 * exactly that string, so the wire JSON reproduces the chain's bytes with no promotion step.
 * MEASURED 2026-11-15 against rpc.xplstr.org: 250 of 250 blocks reproduced, 99 of them carrying
 * transfers or domain records.
 *
 * Proof of existence rests on this: {@link verifyTxMerkleProof} is only worth anything against a
 * root from a header the caller trusts, and a header is only the one the chain linked if its hash
 * is recomputed rather than taken from the node being checked.
 */
export async function computeBlockHash(block) {
  return sha256Hex(canonicalStringify({
    header: block.header,
    txs: block.transactions ?? [],
    allocations: block.allocations ?? [],
    registrations: block.registrations ?? [],
  }));
}
