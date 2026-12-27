exec(open('sim.py').read().split("if __name__")[0])
import random
def perday(prob, seasons):
    out={}
    for (s,d),ms in days.items():
        if s not in seasons: continue
        pk=select(ms, prob)
        out[(s,d)]=[(sum(x[4]['won'] for x in p), len(p), int(len(p)==n and all(x[4]['won'] for x in p)), int(len(p)==n)) for (name,lo,hi,n),p in zip(TIERS,pk)]
    return out
A=perday(lambda m,l:0.7*l['pm']+0.3*l['pd'], TEST); B=perday(lambda m,l:l['pm'], TEST)
keys=list(A); random.seed(1); diffs=[]
for _ in range(1000):
    smp=[random.choice(keys) for _ in keys]
    def rate(X): w=sum(sum(t[0] for t in X[k]) for k in smp); n=sum(sum(t[1] for t in X[k]) for k in smp); return w/n
    def crate(X): w=sum(sum(t[2] for t in X[k]) for k in smp); n=sum(sum(t[3] for t in X[k]) for k in smp); return w/n
    diffs.append((rate(B)-rate(A), crate(B)-crate(A)))
for j,nm in enumerate(['leg','combo']):
    d=sorted(x[j] for x in diffs); print(nm,'diff median',round(d[500],4),'90%CI',round(d[50],4),round(d[950],4),'P>0',sum(x>0 for x in d)/1000)
# per league residual hit - pm (legs in any tier band)
res=collections.defaultdict(lambda:{'TR':[0,0.0],'TE':[0,0.0]})
for m in M:
    S='TR' if m['season'] in TRAIN else 'TE'
    for l in m['legs']:
        if tier_of(l['odds']): r=res[m['lg']][S]; r[0]+=1; r[1]+=l['won']-l['pm']
for lg,v in sorted(res.items()): print(lg, ' '.join(f"{S} n{a[0]} {a[1]/a[0]:+.3f}" for S,a in v.items()))
