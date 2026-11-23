BPS=10_000; SCALE=1_000
PRIOR_FAILURES=3*SCALE; PRIOR_TASKS=30*SCALE
DUR_PH=4; DUR_CAP=400; CONC_CAP=600; EXPENSE=50
FLOOR=25; CAP=5_000; MINC=2_000; MAXC=8_000
ETH=10**18

def loss_rate(wf,wh): return ((wf+PRIOR_FAILURES)*BPS)//(wf+wh+PRIOR_TASKS)
def dur_load(h): return min(h*DUR_PH, DUR_CAP)
def conc_load(ea,pc):
    if pc<=0: return CONC_CAP
    return min((ea*2_000)//pc, CONC_CAP)
def coll_bps(lr): return max(MINC,min(MAXC,MINC+lr))
def prem_bps(lr,dl,cl,rm): return max(FLOOR,min(CAP,(((lr+dl+cl)*rm)//100)+EXPENSE))

print("="*74)
print("D1 TEST A — is a COLLATERAL-ONLY bond self-dealing-proof by construction?")
print("="*74)
print("Collateral-only means collateral == face, so pool_exposure == 0.\n")
for face_eth in (1,10,100):
    face=face_eth*ETH
    lr=loss_rate(0,0)
    # collateral-only: contract forces collateral = face
    collateral=face
    pool_exposure=face-collateral
    pb=prem_bps(lr,dur_load(24),conc_load(pool_exposure,100*ETH),100)
    premium=(face*pb)//BPS
    # attacker controls both legs, breaches deliberately
    net=face-(premium+collateral)
    print(f" face {face_eth:>4} ETH | collateral {collateral/ETH:7.2f} | premium {premium/ETH:7.4f}"
          f" | pool pays {pool_exposure/ETH:.2f} | NET {net/ETH:+8.4f} ETH")
print("\n  Attacker ALWAYS loses exactly the premium. No admission control needed.")
print("  -> collateral-only bonds are safe for OPEN admission. This is a real")
print("     product tier, not a fallback.\n")

print("="*74)
print("D1 TEST B — does an allowlist actually stop collusion?")
print("="*74)
print("Two separately-onboarded, genuinely distinct legal entities that")
print("privately agree to split proceeds. Allowlist admits both.\n")
pool=100*ETH
face=20*ETH
lr=loss_rate(0,0); cb=coll_bps(lr); coll=(face*cb)//BPS
pex=face-coll
pb=prem_bps(lr,dur_load(24),conc_load(pex,pool),100); prem=(face*pb)//BPS
joint=face-(prem+coll)
print(f" face {face/ETH} ETH, collateral {coll/ETH}, premium {prem/ETH:.4f}")
print(f" joint profit to the colluding PAIR: {joint/ETH:+.4f} ETH per cycle")
print(f"\n  Allowlisting does NOT make this unprofitable. It only makes it")
print(f"  ATTRIBUTABLE and RATE-LIMITED. That is a real mitigation, but it is")
print(f"  legal/operational, not cryptographic. Spec must say so plainly.\n")
print(" Per-counterparty exposure cap is what bounds the loss:")
for cap_pct in (5,10,25):
    cap_eth=pool*cap_pct//100
    cycles_to_drain=pool//max(1,min(pex,cap_eth))
    print(f"   cap {cap_pct:>2}% of pool ({cap_eth/ETH:>5.1f} ETH) -> max loss per bond"
          f" {min(pex,cap_eth)/ETH:>5.2f} ETH, {cycles_to_drain} bonds to drain pool")

print()
print("="*74)
print("D2 TEST — division-by-zero in the share math I proposed in V4_TECHNICAL_SPEC")
print("="*74)
print("Spec §1.2: minted = v * total_shares // pool_capital\n")
total_shares=120*ETH; pool_capital=120*ETH
print(f" start: shares {total_shares/ETH:.0f}, capital {pool_capital/ETH:.0f}")
pool_capital -= 120*ETH   # catastrophic loss wipes capital, shares remain
print(f" after total loss: shares {total_shares/ETH:.0f}, capital {pool_capital/ETH:.0f}")
try:
    minted = (10*ETH * total_shares)//pool_capital
    print(f" new staker mints {minted}")
except ZeroDivisionError as e:
    print(f" >>> ZeroDivisionError: {e}")
    print(" >>> MY OWN SPEC IS BUGGY. pool_capital==0 with total_shares>0 is")
    print("     reachable on a full loss, and bricks staking permanently.")
print("\n Also the inverse: unstake value = s * pool_capital // total_shares")
print(f"   -> with capital 0, every share redeems 0. Shares are worthless but")
print(f"      still block new deposits via the division. Pool is bricked.\n")

print("="*74)
print("D3 TEST — does returning collateral on INDETERMINATE create a free option?")
print("="*74)
face=10*ETH; lr=loss_rate(0,0); cb=coll_bps(lr); coll=(face*cb)//BPS
pex=face-coll
pb=prem_bps(lr,dur_load(24),conc_load(pex,100*ETH),100); prem=(face*pb)//BPS
print(f" face {face/ETH}, collateral {coll/ETH}, premium {prem/ETH:.4f}, pool exposure {pex/ETH}\n")
print(" Obligor takes a job it expects to fail. Three strategies:")
print(f"   honest breach        -> loses collateral {coll/ETH:.2f} + premium {prem/ETH:.4f} = {(coll+prem)/ETH:.4f}")
print(f"   deliberate ambiguity -> if INDETERMINATE returns collateral in full,")
print(f"                           loses only premium {prem/ETH:.4f}")
print(f"   SAVING from gaming adjudication: {coll/ETH:.4f} ETH ({100*coll/(coll+prem):.0f}% of its downside)")
print("\n  -> INDETERMINATE must NOT return collateral in full, or every obligor")
print("     heading for a breach will aim for ambiguity instead.")
ETH=10**18
print("="*74)
print("D4 TEST — appeal windows vs pool capital efficiency and griefing")
print("="*74)
print("Capital backing a bond is ALLOCATED (unavailable to underwrite) for the")
print("whole lifecycle. Appeals extend that window.\n")
base_h=24
scenarios=[
 ("v3 today (no appeal)",            base_h, 0, 0),
 ("D4: one 72h appeal window",       base_h, 72, 0),
 ("D4 + appeal used, re-adjudicate", base_h, 72, 72),
 ("D3+D4 worst case (both appeal)",  base_h, 72, 144),
]
print(f" {'scenario':<34} {'locked':>8} {'vs base':>9} {'turns/yr':>9} {'util loss':>10}")
for name,task,ap,extra in scenarios:
    total=task+ap+extra
    turns=8760/total
    base_turns=8760/base_h
    print(f" {name:<34} {total:>6}h {total/base_h:>8.1f}x {turns:>9.0f} {100*(1-turns/base_turns):>9.0f}%")
print("\n  Pool revenue per unit capital scales with turns/year. A 72h appeal")
print("  window on a 24h task cuts underwriter throughput by ~75%.")
print("  Premiums must rise, or underwriter yield falls, to pay for appeal time.")
print("  This is a REAL economic cost of D4, not a rounding error.\n")

print(" Griefing: what does a free appeal cost the loser?")
face=10*ETH
print(f"   Bond face {face/ETH} ETH. Losing party appeals purely to delay.")
print(f"   Cost to appellant with no appeal bond: 0 (just gas)")
print(f"   Cost to pool: {72}h of allocated capital, every time")
print("   -> appeals MUST be bonded or they are a free denial-of-settlement.")
appeal_bond_pct=[5,10,20]
for p in appeal_bond_pct:
    ab=face*p//100
    print(f"     appeal bond {p:>2}% of face = {ab/ETH:>5.2f} ETH forfeited if appeal fails")

print()
print("="*74)
print("D6 TEST — pause scope: what must KEEP working while paused?")
print("="*74)
rows=[
 ("bind / propose new bonds", "MUST PAUSE",   "this is the new-exposure tap"),
 ("fund an accepted bond",    "MUST PAUSE",   "funding creates new exposure"),
 ("submit_delivery",          "MUST CONTINUE","obligor is mid-obligation; blocking forces a breach it cannot avoid"),
 ("settle",                   "MUST CONTINUE","principal is owed; pausing converts protection into expropriation"),
 ("appeal / resolve dispute", "MUST CONTINUE","otherwise pause freezes disputed funds indefinitely"),
 ("unstake free capital",     "MUST CONTINUE","else pause traps underwriter capital = hostage risk"),
 ("withdraw ledger balance",  "MUST CONTINUE","same"),
 ("deposit / stake",          "may pause",    "no safety need either way"),
]
print(f" {'action':<26} {'under pause':<14} rationale")
for a,s,r in rows:
    print(f" {a:<26} {s:<14} {r}")
print("\n  A pause that stops settlement is not a safety control, it is a freeze.")
print("  The pauser could then withhold payment from a principal who is owed —")
print("  exactly the 'unrestricted control over claims or funds' D6 forbids.\n")
print(" Pause-key DoS: if a single key can pause indefinitely and unstaking were")
print(" also blocked, a stolen key locks the pool forever. Mitigations:")
print("   - pause auto-expires (proposed 14 days) unless renewed")
print("   - unstake/withdraw NEVER pausable")
print("   - pause cannot be re-armed more than N times without a second signer")
ETH=10**18
print("="*74)
print("D2 — does adding 'reserves' as a separate line double-count?")
print("="*74)
print("D2 lists: locked collateral, premiums, pool assets, reserves,")
print("unpaid claims, underwriter shares.\n")
print("Walk one live bond and see which lines are independent:\n")
face, coll, prem = 10*ETH, 3*ETH, 1*ETH
pex = face-coll
print(f" bond: face {face/ETH}, collateral {coll/ETH} (from obligor),")
print(f"       premium {prem/ETH} (from obligor), pool_exposure {pex/ETH}\n")
print(" Candidate lines:")
print(f"   locked_collateral   = {coll/ETH:>5.1f}   held FROM obligor, owed back if honored")
print(f"   pool_allocated      = {pex/ETH:>5.1f}   pool capital RESERVED against this bond")
print(f"   'reserves'          =   ???   <-- what is this, if not pool_allocated?")
print()
print("  pool_allocated ALREADY IS the reserve against live bonds.")
print("  A second 'reserves' line tracking the same obligation is exactly the")
print("  double-count D2 is trying to prevent. KEEP ONE NAME.\n")

print(" Proposed minimal, non-overlapping balance sheet:\n")
print("   ASSETS (what the contract actually holds)")
print("     native_balance                       <- the only real number")
print()
print("   LIABILITIES (claims on that balance)")
print("     sum(ledger)          user withdrawable credits")
print("     locked_collateral    obligor collateral held against live bonds")
print("     pool_capital         underwriter capital (redeemable via shares)")
print("     unpaid_claims        settled-but-not-yet-withdrawn payouts")
print()
print("   MEMO (derived, NOT separate assets — never summed into the identity)")
print("     pool_allocated       portion of pool_capital reserved; <= pool_capital")
print("     total_shares         denominator for pool_capital only")
print()
print(" INVARIANT:")
print("   native_balance >= sum(ledger) + locked_collateral + pool_capital")
print("                                                     + unpaid_claims")
print("   AND pool_allocated <= pool_capital")
print("   AND (total_shares == 0) == (pool_capital == 0)   <- fixes the brick\n")

print(" Check the v3 contract against this: is collateral even tracked separately?")
