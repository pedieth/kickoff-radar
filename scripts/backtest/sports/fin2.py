exec(open("/workspace/work/kickoff/bt/sports/fin.py").read().split("V=[")[0])
V=[('A ten E/H/X',{'tennis'},pm,tiers_ok(ALL-{'Medium'},set())),
   ('B ten E/H/X + nba ML E/X',{'tennis','nba'},pm,tiers_ok(ALL-{'Medium'},{'Easy','Extreme'})),
   ('C ten E/H/X + nba ML X',{'tennis','nba'},pm,tiers_ok(ALL-{'Medium'},{'Extreme'})),
   ('D nba ML E/X only',{'nba'},pm,tiers_ok(set(),{'Easy','Extreme'}))]
for S,ss in [('TE',TE),('TR',TR)]:
    base=per_day(build_days(set()),pm,ss)
    for lab,sp,pr,ok in V:
        r=per_day(build_days(sp),pr,ss,ok); show(f'{lab} {S}', matched(base,r))
        # all-days per tier
        print('     all-days', ' '.join(f"{n[:4]} {sum(v[0] for k,v in r.items() if k[2]==n)/max(1,sum(1 for k in r if k[2]==n)):.3f}({sum(1 for k in r if k[2]==n)})" for n,*_ in TIERS))
    print('     football all-days', ' '.join(f"{n[:4]} {sum(v[0] for k,v in base.items() if k[2]==n)/max(1,sum(1 for k in base if k[2]==n)):.3f}" for n,*_ in TIERS))
