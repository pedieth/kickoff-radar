exec(open("/workspace/work/kickoff/bt/sports/mix2.py").read().rsplit("if __name__=='__main__'",1)[0])
B=0.0251
def nud(m,l):
    if m.get('sport')!='tennis': return 0
    v=max(-5,min(5,l['f']['load7']))/5; return max(-0.02,min(0.02,B*v))
pl=lambda m,l: l['pm']+nud(m,l)
noret=lambda m,l: m.get('sport')!='tennis' or (l['fa']['ret']==0 and l['fb']['ret']==0)
def tiers_ok(ten, nba):
    def ok(m,l):
        sp=m.get('sport','football')
        if sp=='football': return True
        t=tier_of(l['odds'])
        if sp=='tennis': return t in ten and noret(m,l)
        if sp=='nba': return t in nba and l['mt2']=='NBA:ML'
    return ok
ALL={'Easy','Medium','Hard','Extreme'}
V=[('ten all mkt',{'tennis'},pm,tiers_ok(ALL,set())),
   ('ten all load7',{'tennis'},pl,tiers_ok(ALL,set())),
   ('ten noMed load7',{'tennis'},pl,tiers_ok(ALL-{'Medium'},set())),
   ('ten all load7 + nba ML Easy',{'tennis','nba'},pl,tiers_ok(ALL,{'Easy'})),
   ('ten noMed load7 + nba ML Easy',{'tennis','nba'},pl,tiers_ok(ALL-{'Medium'},{'Easy'})),
   ('ten noMed load7 + nba ML Easy+Ext',{'tennis','nba'},pl,tiers_ok(ALL-{'Medium'},{'Easy','Extreme'})),
]
for S,ss in [('TE',TE),('TR',TR)]:
    base=per_day(build_days(set()),pm,ss)
    tot=lambda r: (sum(v[0] for v in r.values()), len(r))
    print(S,'football-only combos won/total',tot(base))
    for lab,sp,pr,ok in V:
        r=per_day(build_days(sp),pr,ss,ok); show(f'{lab} {S}', matched(base,r)); print('     all days won/total',tot(r))
