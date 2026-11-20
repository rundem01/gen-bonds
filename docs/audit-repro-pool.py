# Underwriter share accounting, exactly as stake/unstake/_resolve implement it.
ETH=10**18
pool_capital=0; pool_allocated=0; stake={}
def do_stake(who,v):
    global pool_capital
    stake[who]=stake.get(who,0)+v; pool_capital+=v
def do_unstake(who,v):
    global pool_capital
    if v>stake.get(who,0): return "amount exceeds stake"
    free=pool_capital-pool_allocated
    if v>free: return "capital is backing live bonds"
    stake[who]-=v; pool_capital-=v; return "ok"

do_stake("A",60*ETH); do_stake("B",60*ETH)
print(f"A and B each stake 60 ETH -> pool_capital {pool_capital/ETH:.0f}, "
      f"sum(stake) {sum(stake.values())/ETH:.0f}")

# a bond breaches; pool absorbs 20 ETH of exposure (premium ignored for clarity)
pool_capital-=20*ETH
print(f"\nOne bond breaches, pool absorbs 20 ETH loss:")
print(f"  pool_capital {pool_capital/ETH:.0f}  BUT sum(stake) still "
      f"{sum(stake.values())/ETH:.0f}  <-- books no longer balance")

print(f"\n  A unstakes 60: {do_unstake('A',60*ETH)}  -> A recovers 60 ETH, loses nothing")
print(f"  pool_capital now {pool_capital/ETH:.0f}, B's recorded stake {stake['B']/ETH:.0f}")
print(f"  B unstakes 60: {do_unstake('B',60*ETH)}")
print(f"  B unstakes 40: {do_unstake('B',40*ETH)}  -> B eats the ENTIRE 20 ETH loss")
print(f"\n  Residual phantom stake for B: {stake['B']/ETH:.0f} ETH against "
      f"{pool_capital/ETH:.0f} ETH of real capital.")
