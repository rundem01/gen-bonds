ETH=10**18
print("="*76)
print("CONCERN 2 — does invariant I1 double-count unpaid claims?")
print("="*76)
print("I1 as written in V4_TECHNICAL_SPEC rev2 §1.1a:")
print("  native_balance >= sum(ledger) + locked_collateral + pool_capital")
print("                                                    + unpaid_claims\n")
print("Walk a BREACHED settlement where the payout is credited to the ledger:\n")
native=20*ETH; ledger={"principal":0,"obligor":0}; locked=3*ETH
pool_capital=10*ETH; unpaid=0
print(f" before settle: native {native/ETH:.0f} | ledger {sum(ledger.values())/ETH:.0f}"
      f" | locked {locked/ETH:.0f} | pool {pool_capital/ETH:.0f} | unpaid {unpaid/ETH:.0f}")
print(f"   I1 RHS = {(sum(ledger.values())+locked+pool_capital+unpaid)/ETH:.0f}  (native {native/ETH:.0f}) OK\n")
# breach: seize collateral, pay principal face = collateral + pool_exposure
face=10*ETH; pool_exposure=face-locked
ledger["principal"] += face          # credited, withdrawable
unpaid += face                       # ALSO counted as unpaid claim
locked = 0
pool_capital -= pool_exposure
print(f" after settle:  native {native/ETH:.0f} | ledger {sum(ledger.values())/ETH:.0f}"
      f" | locked {locked/ETH:.0f} | pool {pool_capital/ETH:.0f} | unpaid {unpaid/ETH:.0f}")
rhs=sum(ledger.values())+locked+pool_capital+unpaid
print(f"   I1 RHS = {rhs/ETH:.0f}  (native {native/ETH:.0f})  -> "
      f"{'HOLDS' if native>=rhs else 'FAILS'}")
print(f"\n >>> The 10 ETH payout is counted TWICE: once in sum(ledger), once in")
print(f"     unpaid_claims. I1 now demands {rhs/ETH:.0f} ETH of backing for a")
print(f"     {(rhs-face)/ETH:.0f} ETH obligation. A solvent contract is reported")
print(f"     insolvent, and settle() would revert on a correct state.")
print(f" >>> MY OWN INVARIANT IS WRONG. unpaid_claims and sum(ledger) are the")
print(f"     same money when payout credits the ledger.\n")

print("="*76)
print("CONCERN 1 — where does premium live between bind and settle?")
print("="*76)
print("v3 line 547: self._debit(obligor, premium + collateral)")
print("v3 line 784: premiums_earned += premium   (only at _resolve)\n")
native=20*ETH; ledger_total=10*ETH; locked=0; pool_capital=10*ETH; unpaid=0
prem=1*ETH; coll=3*ETH
print(f" before bind: native {native/ETH:.0f} | ledger {ledger_total/ETH:.0f}"
      f" | locked {locked/ETH:.0f} | pool {pool_capital/ETH:.0f}")
ledger_total -= (prem+coll)     # debited from obligor
locked += coll                  # collateral tracked
# premium: tracked NOWHERE until settle
print(f" after bind:  native {native/ETH:.0f} | ledger {ledger_total/ETH:.0f}"
      f" | locked {locked/ETH:.0f} | pool {pool_capital/ETH:.0f}")
rhs=ledger_total+locked+pool_capital+unpaid
print(f"   I1 RHS = {rhs/ETH:.0f}  (native {native/ETH:.0f})  -> holds, but...")
print(f"   {prem/ETH:.0f} ETH of premium is in native_balance and in NO liability line.")
print(f"\n >>> Premium between bind and settle is UNEARNED and UNTRACKED.")
print(f"     I1 is an inequality so it does not catch this, but the contract")
print(f"     cannot answer 'what do we owe?' during a bond's life, and cannot")
print(f"     refund on early termination because it never recorded the amount.\n")

print("="*76)
print("CONCERN 4 — dynamic exposure across repeated lifecycles")
print("="*76)
BPS=10_000
def conc_load(ea,pc):
    if pc<=0: return 600
    return min((ea*2_000)//pc, 600)
print("concentration_load_bps is priced at BIND time against pool_capital then.")
print("It is never repriced. Across a sequence, exposure stacks:\n")
pool=100*ETH; live=0
print(f" {'bond':>5} {'pool_capital':>13} {'live_exposure':>14} {'conc_load_bps':>14}")
for i in range(1,7):
    cl=conc_load(live,pool)
    print(f" {i:>5} {pool/ETH:>12.1f}  {live/ETH:>13.1f}  {cl:>14}")
    live += 7*ETH                 # each bond adds 7 ETH exposure
print(f"\n Now the pool takes a loss while those bonds are still live:")
pool -= 40*ETH
cl=conc_load(live,pool)
print(f"   pool_capital {pool/ETH:.1f}, live_exposure {live/ETH:.1f}, conc_load now {cl} (capped)")
print(f"   utilisation = {100*live/pool:.0f}% of REMAINING capital")
print(f"\n >>> Bonds priced when the pool was healthy stay priced that way.")
print(f"     A static per-bond cap does not bound AGGREGATE utilisation after")
print(f"     capital falls. Need a live check at fund time:")
print(f"       pool_allocated + new_exposure <= pool_capital * MAX_UTIL_BPS / 10000")
ETH=10**18
print("="*76)
print("CONCERN 3 — do share mechanics need epochs? (late-staker free ride)")
print("="*76)
print("Shares socialise losses across CURRENT holders at settlement time.")
print("But exposure was underwritten at BIND time. Walk the gap:\n")
pool=100*ETH; shares=100*ETH
print(f" t0  A stakes 100 -> pool {pool/ETH:.0f}, shares {shares/ETH:.0f}, price 1.000")
print(f" t1  bond binds, 50 ETH pool exposure allocated. A alone underwrites it.")
alloc=50*ETH
# B stakes AFTER the bond is bound but BEFORE it settles
b_val=100*ETH
minted=b_val*shares//pool
pool+=b_val; shares+=minted
print(f" t2  B stakes 100 -> mints {minted/ETH:.0f} shares, pool {pool/ETH:.0f},"
      f" shares {shares/ETH:.0f}, price {pool/shares:.3f}")
print(f"     B is now backing exposure it did not underwrite.")
pool-=alloc
print(f" t3  bond BREACHES, pool pays {alloc/ETH:.0f} -> pool {pool/ETH:.0f},"
      f" price {pool/shares:.3f}")
a_out=(100*ETH)*pool//shares; b_out=minted*pool//shares
print(f"\n     A redeems: {a_out/ETH:>6.1f} ETH (staked 100, loss {100-a_out/ETH:>5.1f})")
print(f"     B redeems: {b_out/ETH:>6.1f} ETH (staked 100, loss {100-b_out/ETH:>5.1f})")
print(f"\n >>> B bears HALF a loss from a bond bound before it arrived. Mirror")
print(f"     case: a staker exits before settlement and escapes a loss from")
print(f"     exposure it DID underwrite. Both are real.")
print(f"\n Two possible fixes:")
print(f"   (a) full epoch accounting — snapshot share ownership per bond")
print(f"       cost: per-bond ownership map, unbounded storage, complex")
print(f"   (b) lock-up: shares staked while pool_allocated > 0 cannot unstake")
print(f"       until allocation drains below their entry watermark")
print(f"   (c) accept it, and DISCLOSE it — pooled underwriting is mutualised")
print(f"       by nature; this is how a mutual insurer works")
print(f"\n Recommendation: (c) + disclosure for the pilot, (b) if the pilot shows")
print(f" stakers timing entry around known settlements. (a) is over-engineering")
print(f" at pilot scale and adds unbounded storage per bond.\n")

print("="*76)
print("CONCERN 7 — appeal bond accessibility")
print("="*76)
print("A 10% appeal bond is a right only if you can afford it.\n")
print(f" {'face':>8} {'10% bond':>10} {'who is priced out'}")
for f_eth in (0.5,1,10,100,1000):
    face=f_eth*ETH; ab=face//10
    note = "small agents with thin working capital" if f_eth>=100 else ""
    print(f" {f_eth:>7} E {ab/ETH:>9.2f} E  {note}")
print("\n >>> A party that cannot post the bond has no appeal right at all,")
print("     which converts D4's protection into a privilege of the")
print("     well-capitalised. The losing party is often the one short of cash.")
print("\n Mitigations:")
print("   - bond = min(10% of face, ABSOLUTE_CAP) so large bonds stay appealable")
print("   - refund the bond in full on a SUCCESSFUL appeal (already specified)")
print("   - waive the bond for the FIRST appeal on an INDETERMINATE verdict,")
print("     where neither party is at fault and griefing incentive is lowest")
print("   - bond scales with face but floors at zero for face < MIN_BONDED_FACE\n")

print("="*76)
print("CONCERN 8 — safe resumption after a pause")
print("="*76)
print("Pause auto-expires after PAUSE_MAX_DURATION. What is stale on resume?\n")
rows=[
 ("PROPOSED bonds",     "quote may be far out of date",
  "expire all PROPOSED on pause; require re-propose"),
 ("ACCEPTED, unfunded", "price agreed pre-pause, risk changed",
  "fund() re-derives price; reverts past tolerance (already specified)"),
 ("agent reputation",   "settlements during pause changed loss rates",
  "no action - priced at fund time, which is post-resume"),
 ("pool_capital",       "may have fallen via settlements during pause",
  "utilisation check at fund time catches it (CONCERN 4 fix)"),
 ("deadlines",          "a deadline may have PASSED during the pause",
  "KEY RISK - see below"),
]
print(f" {'what':<22} {'staleness':<42} mitigation")
for a,b,c in rows: print(f" {a:<22} {b:<42} {c}")
print("\n >>> Deadline risk: pause does NOT stop submit_delivery (by design), so")
print("     an obligor can still deliver. But if pause blocked funding and a")
print("     bond never became BOUND, its deadline may lapse while paused.")
print("     Fix: ACCEPTED bonds whose deadline passes during a pause resolve")
print("     EXPIRED with no penalty to either party - no collateral was taken.")
print("\n >>> Resumption must be GRADUAL, not instant: on unpause, apply a")
print("     reduced MAX_UTIL_BPS for a cooldown window so the pool does not")
print("     immediately re-expose all free capital before anyone reviews why")
print("     the pause happened.")
BPS=10_000; SCALE=1_000
PRIOR_F=3*SCALE; PRIOR_T=30*SCALE
def loss_rate(wf,wh): return ((wf+PRIOR_F)*BPS)//(wf+wh+PRIOR_T)
def coll_bps(lr): return max(2_000,min(8_000,2_000+lr))
def prem_bps(lr,dl,cl,rm): return max(25,min(5_000,(((lr+dl+cl)*rm)//100)+50))
ETH=10**18

print("="*72)
print("CONCERN 9 GAP — evidence AVAILABILITY at settlement is unspecified")
print("="*72)
print("Spec §4 re-fetches at settle. It does not say what happens when the")
print("re-fetch simply FAILS (host down, DNS gone, 404, timeout).\n")

face=10*ETH
lr=loss_rate(0,0); cb=coll_bps(lr); coll=(face*cb)//BPS; pex=face-coll
pb=prem_bps(lr,96,120,100); prem=(face*pb)//BPS
print(f" bond: face {face//ETH} ETH, collateral {coll/ETH:.2f}, premium {prem/ETH:.4f}\n")

print(" Three candidate rules, and who can game each:\n")
rules=[
 ("revert / retry forever","obligor","takes host down -> settle() never completes -> capital locked forever. DoS on the pool."),
 ("treat as BREACHED","principal","DoSes the obligor's host -> free breach verdict -> principal collects face it did not earn."),
 ("treat as INDETERMINATE","obligor","takes own host down -> 50/50 split instead of full breach"),
]
for rule,who,how in rules:
    print(f"  {rule:<24} gamed by {who:<10} {how}")

print("\n Economics of the INDETERMINATE route for a failing obligor:")
print(f"   honest breach          loses collateral {coll/ETH:.2f} + premium {prem/ETH:.4f} = {(coll+prem)/ETH:.4f}")
print(f"   kill own host          loses {coll/ETH/2:.2f} (half collateral) + premium {prem/ETH:.4f} = {(coll/2+prem)/ETH:.4f}")
print(f"   SAVING by DoSing itself: {coll/ETH/2:.4f} ETH\n")
print(" -> D3's 50/50 split is re-exploitable through availability unless")
print("    the committed hash is treated as the evidence of record.\n")

print(" FIX: the artifact_hash committed at submit_delivery IS the evidence.")
print("      Availability at settle is an obligor duty, already discharged at")
print("      delivery. Therefore:")
print("        re-fetch succeeds + hash matches  -> adjudicate normally")
print("        re-fetch succeeds + hash differs  -> BREACHED (mutated)")
print("        re-fetch FAILS                    -> adjudicate the content")
print("                                             fetched AT DELIVERY")
print("      Nothing is left to chance, and neither party gains by")
print("      interfering with the host after delivery.")
print()
print(" This requires storing the delivered content (or a bounded digest of")
print(" it) at submit_delivery, not just its hash. Storage cost is the")
print(" trade-off, and it is the right one: it removes two attack routes.")
