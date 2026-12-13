# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""SourceLess client SDK for Python.

The modules, and the split is the boundary this SDK keeps:

* :mod:`sourceless.crypto` derives keys and signs. **It has no network call in it**, and must
  never gain one: a crypto module that also talked to a node would be one refactor away from
  being a crypto module that sends a key to a node.
* :mod:`sourceless.records` folds the payloads for the record kinds that are not a transfer -
  a domain claim, a domain proof, a key rotation, a delegation, a contract authorization.
* :mod:`sourceless.client` is the JSON-RPC door, and every write on it signs locally.
* :mod:`sourceless.follower` is the block-following loop an indexer would otherwise write itself,
  wrongly, six ways.
* :mod:`sourceless.verified_fetch` reads a public free hostless space and returns it only when every
  chunk verified against a root from the caller or two chain doors, never from the keeper that served
  it. :mod:`sourceless.hostless` holds the ports it is made of.

Nothing here is inside the state transition, the block validation path or the mempool. A client
library cannot make a consensus rule wrong; it can only be wrong about what the consensus rule
already decided, which is what ``spec/conformance-vectors.json`` exists to prevent.
"""

from . import crypto, follower, hostless, records, verified_fetch  # noqa: F401
from .client import (  # noqa: F401
    Client,
    MethodNotFound,
    NonceConflict,
    NotDelivered,
    OutcomeUnknown,
    RecordsRootMismatch,
    RpcError,
)
from .crypto import Big, Keypair, MnemonicError  # noqa: F401
from .follower import (  # noqa: F401
    BlockFollower,
    BlockHashMismatch,
    BlockOutOfSequence,
    ReorganisationDetected,
)
from .verified_fetch import VerifiedFetchError  # noqa: F401

__all__ = (
    "Big",
    "BlockFollower",
    "BlockHashMismatch",
    "BlockOutOfSequence",
    "ReorganisationDetected",
    "Client",
    "Keypair",
    "MethodNotFound",
    "MnemonicError",
    "NonceConflict",
    "NotDelivered",
    "OutcomeUnknown",
    "RecordsRootMismatch",
    "RpcError",
    "VerifiedFetchError",
    "crypto",
    "follower",
    "hostless",
    "records",
    "verified_fetch",
)
