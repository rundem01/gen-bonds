"""
In-memory runner for contracts/*.py against the stub runtime.

This executes the REAL contract source (not a re-implementation) with plain-dict
storage and monkeypatchable non-deterministic hooks. It proves logic, state
machines and accounting. It does NOT prove GenVM behaviour: storage encoding,
consensus, web/LLM calls and native value transfer must be verified on a node.
"""
import importlib.util
import sys
import typing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests" / "stubs"))

import genlayer as gl  # noqa: E402
from genlayer.storage import TreeMap  # noqa: E402
from genlayer.types import Address, u256  # noqa: E402


def load(name: str, relpath: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / relpath)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def addr(n) -> Address:
    return Address("0x" + format(n, "040x"))


h_contract = Address("0x" + "c0" * 20)


class Chain:
    """One deployed contract plus a sender/value/clock context."""

    def __init__(self, cls, *args, sender=addr(1), now=1_000_000):
        self.c = cls.__new__(cls)
        self.now = now
        ann = {}
        for k in reversed(cls.__mro__):
            ann.update(getattr(k, "__annotations__", {}))
        for name, t in ann.items():
            if name.startswith("TreeMap") or "TreeMap" in str(t):
                setattr(self.c, name, TreeMap())
            elif t is str or str(t) == "str":
                setattr(self.c, name, "")
            elif t is bool or str(t) == "bool":
                setattr(self.c, name, False)
            elif t is Address or str(t) == "Address":
                setattr(self.c, name, Address("0x0"))
            else:
                setattr(self.c, name, u256(0))
        self.c.balance = 0
        self.transfers = gl._runtime.transfers
        self.transfers.clear()
        self.call("__init__", *args, sender=sender)

    def call(self, method, *args, sender=addr(1), value=0, **kw):
        gl.message.sender_address = sender
        gl.message.contract_address = h_contract
        gl.message.chain_id = 61999
        gl.message.value = u256(value)
        gl._runtime.current = self.c
        snapshot = self._snap()  # before value is credited, so a revert refunds it
        self.c.balance = int(self.c.balance) + value
        try:
            return getattr(self.c, method)(*args, **kw)
        except BaseException:
            self._restore(snapshot)  # failed tx reverts state and value
            raise

    # Atomic revert: deep-copy storage maps and scalars.
    def _snap(self):
        import copy

        return copy.deepcopy(self.c.__dict__)

    def _restore(self, snap):
        self.c.__dict__.clear()
        self.c.__dict__.update(snap)
