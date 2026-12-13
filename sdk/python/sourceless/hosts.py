# SourceLess Chain — Intellectual property of Alexandru Marius Stratulat and the SourceLess Team.
# GitHub: alexccoin · Email: alex@sourceless.net · All rights reserved. No use without written consent. See LICENSE.

"""Hosts, as ``verified_fetch`` counts and guards them. The twin of ``sdk/js/src/hosts.js``.

**One host is one witness.** Two chain doors are two only when their hosts differ, so a host is compared with its
case folded and a trailing dot dropped, and without its scheme or port: ``https://door.example`` and
``http://DOOR.example.:8443`` are one door. An IP literal is its own host, in the form a browser's URL parser
writes it (``0x7f.1`` is ``127.0.0.1``, ``[0:0::1]`` is ``[::1]``). Whether two different hosts are run by
different people is the caller's choice, and nothing here can see it.

**Private, loopback and link-local** are judged from the address as written, never from DNS, as the JavaScript
twin must in a browser: a public name pointed at a private address is not caught here. The guard is for URLs a
caller chose, not a filter for URLs a stranger typed.
"""

from __future__ import annotations

import ipaddress
import re
import urllib.parse
from typing import Sequence

_PRIVATE_V4 = tuple(ipaddress.ip_network(net) for net in (
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16",
))
_PRIVATE_V6 = tuple(ipaddress.ip_network(net) for net in ("::/128", "::1/128", "fc00::/7", "fe80::/10"))
_HEX = re.compile(r"0[xX][0-9a-fA-F]*")
_OCTAL = re.compile(r"0[0-7]+")
_DECIMAL = re.compile(r"[0-9]+")


def _number(part: str) -> int | None:
    if _HEX.fullmatch(part):
        return int(part[2:] or "0", 16)
    if _OCTAL.fullmatch(part):
        return int(part, 8)
    if _DECIMAL.fullmatch(part):
        return int(part, 10)
    return None


def _legacy_v4(host: str) -> ipaddress.IPv4Address | None:
    """An IPv4 address in any form a browser's URL parser reads one (``0x7f.1``, ``2130706433``), or None."""
    parts = host.split(".")
    if len(parts) > 1 and parts[-1] == "":
        parts = parts[:-1]
    numbers = [_number(part) for part in parts]
    if not 1 <= len(parts) <= 4 or any(number is None for number in numbers):
        return None
    *head, last = numbers
    if any(number > 255 for number in head) or last >= 256 ** (5 - len(numbers)):
        return None
    value = last
    for position, number in enumerate(head):
        value += number << (8 * (3 - position))
    return ipaddress.IPv4Address(value)


def _host_of(raw: str) -> str:
    """The host of a URL, lower case and without a trailing dot; ``ValueError`` for a URL with none or a bad port."""
    parts = urllib.parse.urlsplit(raw)
    parts.port  # noqa: B018 - read for the ValueError a port that is not one raises
    if not parts.hostname:
        raise ValueError("no host")
    return parts.hostname.lower().rstrip(".")


def _canonical(host: str) -> str:
    """An IP literal written as a browser writes it; a name as it was given."""
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        legacy = _legacy_v4(host)
        return str(legacy) if legacy is not None else host
    return f"[{address.compressed}]" if address.version == 6 else str(address)


def normal_host(raw: str) -> str:
    """A URL's host as one witness: lower case, no trailing dot, no scheme, no port. ``ValueError`` for no URL."""
    return _canonical(_host_of(raw))


def _v4_private(address: ipaddress.IPv4Address) -> bool:
    return any(address in network for network in _PRIVATE_V4)


def is_private_host(hostname: str) -> bool:
    """Whether a host, as a URL writes it, is a private, loopback, link-local or unspecified address, or localhost."""
    host = str(hostname).lower().rstrip(".")
    if host == "localhost" or host.endswith(".localhost"):
        return True
    bracketed = host.startswith("[") and host.endswith("]")
    try:
        address = ipaddress.ip_address(host[1:-1] if bracketed else host)
    except ValueError:
        if bracketed:
            return True  # Not a literal a parser writes: refused rather than guessed at.
        legacy = _legacy_v4(host)
        return legacy is not None and _v4_private(legacy)
    if address.version == 4:
        return _v4_private(address)
    if address.ipv4_mapped is not None:
        return _v4_private(address.ipv4_mapped)
    return any(address in network for network in _PRIVATE_V6)


def url_host_is_private(raw: str) -> bool:
    """:func:`is_private_host` of a URL's host, read as :func:`normal_host` reads it."""
    return is_private_host(normal_host(raw))


__all__: Sequence[str] = ("is_private_host", "normal_host", "url_host_is_private")
