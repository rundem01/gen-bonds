"""
JSON-lines bridge: lets the TypeScript SDK tests drive the REAL v4 contract
source through the stub runtime. stdin: {"op","method","args","sender","value","now"}
stdout: {"ok":true,"result":...} | {"ok":false,"error":"..."}
Test-only; proves SDK<->contract call shapes, not on-chain behaviour.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import harness as h  # noqa: E402

m = h.load("GenBondsV4", "contracts/GenBondsV4.py")
HOST = "https://artifacts.example"
ch = None
env = {"risk": 100, "verdict": ["honored", "none"]}


def setup(owner, guardian):
    global ch
    ch = h.Chain(m.GenBonds, HOST, guardian, sender=owner)
    ch.c._observe_clock = lambda: ch.now
    ch.c._assess_difficulty = lambda c, d: env["risk"]
    ch.c._adjudicate = lambda u, c, hh: json.dumps(
        {"verdict": env["verdict"][0], "cause": env["verdict"][1], "note": "bridge"}
    )


for line in sys.stdin:
    req = json.loads(line)
    try:
        op = req["op"]
        if op == "setup":
            setup(h.Address(req["owner"]), req["guardian"])
            out = None
        elif op == "env":
            env.update(req["env"])
            out = None
        elif op == "time":
            ch.now += req["advance"]
            out = ch.now
        elif op == "now":
            out = ch.now
        elif op == "transfers":
            out = ch.transfers
        elif op == "call":
            out = ch.call(
                req["method"], *req["args"], sender=h.Address(req["sender"]), value=int(req.get("value", 0))
            )
        else:
            raise Exception("bad op")
        print(json.dumps({"ok": True, "result": out}), flush=True)
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(e)}), flush=True)
