import os,sys
os.chdir('/workspace/work/kickoff/bt')
exec(open('sim.py').read().split("if __name__")[0])
O=json.load(open('sports/other.json'))
FT_DAYS={k:list(v) for k,v in days.items()}
def day_of(m):
    s=(m['t']-9.5*3600e3)//DAY; start=s*DAY+9.5*3600e3
    return int(s) if m['t']<start+17*3600e3 else None
def build_days(sports):
    D={k:list(v) for k,v in FT_DAYS.items()}
    for m in O:
        if m['sport'] not in sports: continue
        s=day_of(m)
        if s is None: continue
        D.setdefault((m['season'],s),[]).append(m)
    return D
def evalD(D, prob, seasons, ok=lambda m,l:True):
    st={t[0]:[0,0,0,0,collections.Counter()] for t in TIERS}
    for (s,d),ms in D.items():
        if s not in seasons: continue
        picks=select(ms, prob, ok)
        for (name,lo,hi,n),pk in zip(TIERS,picks):
            if len(pk)<n: continue
            a=st[name]; res=[x[4]['won'] for x in pk]
            nv=[r for r in res if r is not None]
            a[0]+=len(nv); a[1]+=sum(nv); a[2]+=1; a[3]+=all(nv)
            for x in pk: a[4][x[5].get('sport','football')]+=1
    return st
def fmt(st): return ' | '.join(f"{k[:4]} {a[1]/max(a[0],1):.3f}/{a[3]/max(a[2],1):.3f} ({a[2]})" for k,a in st.items())
TR={'2324','2425'}; TE={'2526','2627'}
pm=lambda m,l: l['pm']
if __name__=='__main__':
    for lab,sp in [('football',set()),('+tennis',{'tennis'}),('+nba',{'nba'}),('+both',{'tennis','nba'})]:
        D=build_days(sp)
        for S,ss in [('TR',TR),('TE',TE)]:
            st=evalD(D,pm,ss); print(lab,S,fmt(st)); 
            if sp: print('   mix', {k:dict(a[4]) for k,a in st.items()})
