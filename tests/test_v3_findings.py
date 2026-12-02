"""
Executable reproductions of v3 (contracts/GenBonds.py) defects, run against the
real source with the stub runtime (tests/harness.py).

Each test PASSES when the defect is PRESENT. They are evidence for
docs/V3_V4_GAP_ANALYSIS.md, not endorsements. v3 is frozen; the v4 contract has
its own tests (tests/test_v4_*.py) asserting the opposite behaviour.
Scope: logic only. These do not prove anything about deployed bytecode.
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import harness as h  # noqa: E402

m = h.load("GenBonds", "contracts/GenBonds.py")
E = 10**18
OWNER, UW1, UW2, AGENT, PRIN = (h.addr(i) for i in (1, 2, 3, 4, 5))
CRIT = "Return structured JSON for all 50 URLs. Every row must carry price and availability."


def fresh(risk=100, verdict="honored"):
    ch = h.Chain(m.GenBonds, "https://artifacts.example", sender=OWNER)
    ch.c._assess_difficulty = lambda c, d: risk
    ch.c._observe_clock = lambda: ch.now
    ch.c._adjudicate = lambda u, c: json.dumps(
        {"verdict": verdict, "note": "x", "observed_at": ch.now}
    )
    return ch


def fund(ch, who, amt):
    ch.call("deposit", sender=who, value=amt)


def test_V3_01_header_is_runtime_declaration_after_fix():
    first = (Path(__file__).parents[1] / "contracts/GenBonds.py").read_text().splitlines()[0]
    # Defect (baseline 47e7028 had `# v0.3.0` on line 1) was fixed on this branch.
    assert first.startswith("# { \"Depends\"")


def test_V3_02_version_label_disagrees_with_header():
    ch = fresh()
    assert ch.call("version") == "genbonds-flat-storage-v4"  # header says v0.3.0
    src = (Path(__file__).parents[1] / "contracts/GenBonds.py").read_text()
    assert "v0.3.0" in src  # two labels, neither proves deployed bytecode


def test_V3_03_self_dealing_drains_the_pool():
    """Obligor names its own second address as principal, never delivers, and
    collects face value; the pool pays the uncollateralised part."""
    ch = fresh()
    fund(ch, UW1, 100 * E)
    ch.call("stake", str(100 * E), sender=UW1)
    fund(ch, AGENT, 10 * E)
    bid = ch.call("bind", str(PRIN), str(10 * E), 24, 1, CRIT, sender=AGENT)  # deadline in the past
    ch.call("settle", bid, sender=AGENT)  # nothing delivered -> BREACHED
    payout = int(ch.call("balance_of", str(PRIN)))
    spent = 10 * E - int(ch.call("balance_of", str(AGENT)))
    assert payout == 10 * E and spent < payout  # attacker nets a profit
    assert int(json.loads(ch.call("pool"))["capital"]) < 100 * E + spent


def test_V3_04_loss_not_allocated_to_underwriters_last_out_bears_it():
    ch = fresh()
    for u in (UW1, UW2):
        fund(ch, u, 100 * E)
        ch.call("stake", str(100 * E), sender=u)
    fund(ch, AGENT, 10 * E)
    bid = ch.call("bind", str(PRIN), str(10 * E), 24, 1, CRIT, sender=AGENT)
    ch.call("settle", bid, sender=AGENT)
    cap = int(json.loads(ch.call("pool"))["capital"])
    assert cap < 200 * E  # pool lost money
    ch.call("unstake", str(100 * E), sender=UW1)  # first out is made whole
    try:
        ch.call("unstake", str(100 * E), sender=UW2)
        raise AssertionError("expected last underwriter to be unable to exit")
    except Exception as e:
        assert "capital" in str(e) or "backing" in str(e)


def test_V3_05_premiums_never_reach_underwriters():
    ch = fresh()
    fund(ch, UW1, 100 * E)
    ch.call("stake", str(100 * E), sender=UW1)
    fund(ch, AGENT, 10 * E)
    bid = ch.call("bind", str(PRIN), str(10 * E), 24, 10**12, CRIT, sender=AGENT)
    ch.now = 10**12 + 10
    ch.call("submit_delivery", bid, "https://artifacts.example/x", sender=AGENT)
    ch.call("settle", bid, sender=PRIN)
    assert int(json.loads(ch.call("pool"))["premiums_earned"]) > 0
    # stake ledger is unchanged: unstake is capped by principal, earned premium is stuck
    try:
        ch.call("unstake", str(100 * E + 1), sender=UW1)
        raise AssertionError("premium was withdrawable")
    except Exception as e:
        assert "exceeds stake" in str(e)


def test_V3_06_no_withdrawal_path_to_host_chain():
    names = [n for n in dir(m.GenBonds) if "withdraw" in n.lower()]
    assert names == []
    src = (Path(__file__).parents[1] / "contracts/GenBonds.py").read_text()
    assert "emit_transfer" not in src


def test_V3_07_trusted_host_prefix_bypass():
    ch = fresh()
    fund(ch, UW1, 100 * E)
    ch.call("stake", str(100 * E), sender=UW1)
    fund(ch, AGENT, 10 * E)
    bid = ch.call("bind", str(PRIN), str(E), 24, 10**12, CRIT, sender=AGENT)
    ch.call("submit_delivery", bid, "https://artifacts.example.evil.test/x", sender=AGENT)
    assert json.loads(ch.call("get_bond", bid))["artifact_url"].endswith("evil.test/x")


def test_V3_08_premium_can_exceed_collateral_at_higher_difficulty():
    # test_pricing only checks risk_mult=100; quotes at 4.00x are bindable.
    loss, dur, conc, mult = 300, 0, 600, 300
    p = m.premium_bps(loss, dur, conc, mult)
    c = m.collateral_bps(loss)
    assert p < m.PREMIUM_CAP_BPS and p > c


def test_V3_09_principal_never_consents_and_deadline_unchecked():
    ch = fresh()
    fund(ch, UW1, 100 * E)
    ch.call("stake", str(100 * E), sender=UW1)
    fund(ch, AGENT, 10 * E)
    bid = ch.call("bind", str(h.addr(999)), str(E), 24, 1, CRIT, sender=AGENT)
    b = json.loads(ch.call("get_bond", bid))
    assert b["principal"].endswith("3e7") and b["state"] == m.BOUND and b["deadline"] == 1


def test_V3_10_dispute_resolved_by_single_owner_key():
    ch = fresh(verdict="indeterminate")
    fund(ch, UW1, 100 * E)
    ch.call("stake", str(100 * E), sender=UW1)
    fund(ch, AGENT, 10 * E)
    bid = ch.call("bind", str(PRIN), str(E), 24, 10**12, CRIT, sender=AGENT)
    ch.call("submit_delivery", bid, "https://artifacts.example/x", sender=AGENT)
    ch.call("settle", bid, sender=PRIN)
    ch.call("resolve_dispute", bid, False, "owner says breach", sender=OWNER)
    assert json.loads(ch.call("get_bond", bid))["state"] == m.BREACHED


if __name__ == "__main__":
    fails = 0
    for n, f in sorted(globals().items()):
        if n.startswith("test_"):
            try:
                f()
                print("  ok   ", n)
            except Exception as e:  # noqa: BLE001
                fails += 1
                print("  FAIL ", n, type(e).__name__, e)
    print(f"{fails} failed")
    sys.exit(1 if fails else 0)
