exec(open('an.py').read())
import hashlib
DAY=86400000
def direct(m, l):
    x = m['cur']['x12']; ou = m['cur']['ou']; k = l['key']
    d = {'1X2:H':x[0],'1X2:D':x[1],'1X2:A':x[2],'DC:1X':x[0]+x[1],'DC:X2':x[1]+x[2],'DC:12':x[0]+x[2]}
    if k in d: return d[k]
    if ou is None: return l['pm']
    return ou if k.endswith(':O') else 1-ou
for m in M:
    for l in m['legs']: l['pdir'] = direct(m, l)
# group into combo days: window 09:30 UTC .. 02:30 UTC next day
days = collections.defaultdict(list)
for i,m in enumerate(M):
    s = (m['t'] - 9.5*3600e3)//DAY
    start = s*DAY + 9.5*3600e3
    if m['t'] < start + 17*3600e3: days[(m['season'], int(s))].append(m)
LORD = {l:i for i,l in enumerate(['E0','SP1','I1','D1','F1','E1','N1','P1','B1','T1','SC0','I2','D2','SP2','F2','E2','E3','SC1','G1'])}
def select(ms, prob, ok=lambda m,l: True, min_ev=-0.05):
    pools=[]
    for name,lo,hi,n in TIERS:
        c=[]
        for m in ms:
            for l in m['legs']:
                if not (lo-1e-9<=l['odds']<=hi+1e-9) or not ok(m,l): continue
                p=prob(m,l)
                if p*l['odds']-1 < min_ev: continue
                c.append((p, p*l['odds']-1, LORD.get(m['lg'],99), id(m), l, m))
        c.sort(key=lambda x:(-round(x[0]/0.005), -x[1], x[2], x[3]))
        pools.append(c)
    used=set(); picks=[[] for _ in TIERS]
    for r in range(3):
        for i,(name,lo,hi,n) in enumerate(TIERS):
            if len(picks[i])>=n: continue
            lgs={x[5]['lg'] for x in picks[i]}; mine={x[3] for x in picks[i]}
            free=[x for x in pools[i] if x[3] not in used]
            reuse=[x for x in pools[i] if x[3] in used and x[3] not in mine]
            pk = next((x for x in free if x[5]['lg'] not in lgs), None) or (free[0] if free else None) or next((x for x in reuse if x[5]['lg'] not in lgs), None) or (reuse[0] if reuse else None)
            if not pk: continue
            used.add(pk[3]); picks[i].append(pk)
    return picks
def evaluate(prob, seasons, ok=lambda m,l: True, label='', verbose=True, min_ev=-0.05):
    st={t[0]:[0,0,0,0,0,collections.Counter()] for t in TIERS}
    for (s,d),ms in days.items():
        if s not in seasons: continue
        picks=select(ms, prob, ok, min_ev)
        for (name,lo,hi,n),pk in zip(TIERS,picks):
            if not pk: continue
            a=st[name]; a[0]+=len(pk); a[1]+=sum(x[4]['won'] for x in pk)
            if len(pk)==n: a[2]+=1; a[3]+=all(x[4]['won'] for x in pk)
            for x in pk: a[5][x[4]['mt2']]+=1
    if verbose:
        print(label)
        for k,a in st.items():
            print(f"  {k:8s} legs {a[0]:5d} leg-hit {a[1]/max(a[0],1):.3f}  combos {a[2]:4d} combo-hit {a[3]/max(a[2],1):.3f}  mix {dict(a[5].most_common(4))}")
    return st
cur = lambda m,l: 0.7*l['pm']+0.3*l['pd']
if __name__=='__main__':
    for S,ss in [('TRAIN',TRAIN-{'2223'}),('TEST',TEST)]:
        evaluate(cur, ss, label=S+' current 0.7 grid-market + 0.3 Elo')
        evaluate(lambda m,l: l['pm'], ss, label=S+' grid market only')
        evaluate(lambda m,l: l['pdir'], ss, label=S+' direct de-vig market only')
        evaluate(lambda m,l: 0.9*l['pdir']+0.1*l['pd'], ss, label=S+' 0.9 direct + 0.1 Elo')
