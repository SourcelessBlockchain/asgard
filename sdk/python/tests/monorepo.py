# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""The files outside ``sdk/python`` some tests are held to, and what happens when they are absent.

Most of this suite needs nothing but the package. A few tests hold the client to the chain's own
files - ``spec/conformance-vectors.json``, ``src/network/iris.ts``, ``src/wallet/gna-fate.ts``,
``src/identity/str-domain.ts`` - because a client checked only against itself agrees with its own
bugs. Those files are not in the package.

So there are two ways to run the suite, and they differ on purpose:

* **in the repository**, through ``npm run sdk:python`` (``sdk/python/run-tests.mjs``), which sets
  ``SOURCELESS_SDK_IN_REPOSITORY=1``: a missing file is a FAILURE. The repository always has them,
  so one going missing is a moved file that would otherwise turn the contract tests into skips
  while the run stayed green;
* **anywhere else** - a copy of ``sdk/python`` alone, an unpacked sdist - the tests that need those
  files are SKIPPED with the file named, and the rest run.

Found by an independent review on 2026-12-01: a copy of ``sdk/python`` alone gave 8 errors (no
``spec/``), and with ``spec/`` 2 more (no ``src/wallet/gna-fate.ts``).
"""

from __future__ import annotations

import os
import pathlib
import unittest

#: ``sdk/python/tests`` -> ``sdk/python`` -> ``sdk`` -> repository root.
ROOT = pathlib.Path(__file__).resolve().parents[3]

#: Set by ``sdk/python/run-tests.mjs``. In the repository, absent means broken, never skipped.
IN_REPOSITORY = os.environ.get("SOURCELESS_SDK_IN_REPOSITORY") == "1"


def why_absent(*parts: str) -> str:
    shown = "/".join(parts)
    return (
        f"{shown} is not beside this package, so the test that holds the client to it cannot run "
        "here. Run the suite from the repository (npm run sdk:python) to check it"
    )


def beside(test: unittest.TestCase, *parts: str) -> pathlib.Path:
    """The repository file ``parts`` names; the test is skipped outside the repository without it."""
    path = ROOT.joinpath(*parts)
    if not path.exists():
        if IN_REPOSITORY:
            test.fail(f"{'/'.join(parts)} is missing from the repository this suite was run in")
        test.skipTest(why_absent(*parts))
    return path
