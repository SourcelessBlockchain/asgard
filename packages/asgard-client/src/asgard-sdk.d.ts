// SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
// GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

// The pinned SDK is plain JavaScript with no declarations; this states the one export used here.
declare module '@sourceless/sdk/crypto' {
  export function isValidAddress(address: string): Promise<boolean>;
}
