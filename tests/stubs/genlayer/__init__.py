"""
Minimal stand-in for the GenLayer runtime (test fixture, not a simulator).

Mirrors the import surface contracts/GenBonds.py actually uses:
    import genlayer as gl            -> gl.contract.Contract, gl.public, gl.message,
                                        gl.nondet, gl.eq_principle, gl.vm
    from genlayer.types import *     -> Address, u256, ...
    from genlayer.storage import TreeMap

Anything touching consensus, web access or models raises, so a unit test cannot
silently pass through a non-deterministic path.
"""

from __future__ import annotations

from types import SimpleNamespace

from .types import Address, u256


def _passthrough(fn):
    return fn


class _Write:
    def __call__(self, fn):
        return fn

    payable = staticmethod(_passthrough)


public = SimpleNamespace(view=_passthrough, write=_Write())


class _Message:
    """Real MessageType fields only: a wrong attribute fails here, not on deploy."""

    contract_address = None
    sender_address = None
    origin_address = None
    value = 0
    chain_id = 0


message = _Message()


def _unavailable(what):
    def fn(*a, **k):
        raise RuntimeError(what + " is unavailable in unit tests")

    return fn


class UserError(Exception):
    pass


class Contract:
    """Harness sets `balance` on instances; emit_transfer debits it."""

    balance = 0


contract = SimpleNamespace(Contract=Contract)
Contract_ = Contract

_runtime = SimpleNamespace(current=None, transfers=[])


class _ContractAt:
    def __init__(self, addr):
        self.addr = addr

    def emit_transfer(self, value=0):
        cur = _runtime.current
        value = int(value)
        if cur is None or value > int(cur.balance):
            raise UserError("transfer exceeds contract balance")
        cur.balance = int(cur.balance) - value
        _runtime.transfers.append((str(self.addr), value))


def get_contract_at(addr):
    return _ContractAt(addr)

nondet = SimpleNamespace(
    exec_prompt=_unavailable("model access"),
    web=SimpleNamespace(render=_unavailable("web access")),
)
eq_principle = SimpleNamespace(
    prompt_comparative=_unavailable("consensus"),
    prompt_non_comparative=_unavailable("consensus"),
    strict_eq=_unavailable("consensus"),
)
vm = SimpleNamespace(run_nondet=_unavailable("consensus"), UserError=UserError)
