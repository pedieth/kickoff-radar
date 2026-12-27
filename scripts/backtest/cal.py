exec(open('an.py').read())
import itertools
# 1) calibration per tier band x market type (all seasons) : n, hit, implied(1/odds), market prob
agg = collections.defaultdict(lambda: [0,0,0.0,0.0,0.0])
for m in M:
    for l in m['legs']:
        t = tier_of(l['odds'])
        if not t: continue
        for k in [(t,l['mt2']), (t,'ALL')]:
            a = agg[k]; a[0]+=1; a[1]+=l['won']; a[2]+=1/l['odds']; a[3]+=l['pm']; a[4]+=0.7*l['pm']+0.3*l['pd']
print('tier market n hit implied mkt blend')
for k in sorted(agg):
    n,w,i,p,b = agg[k]
    print(k, n, f"{w/n:.3f} {i/n:.3f} {p/n:.3f} {b/n:.3f}")
# 2) log loss of sharp sources on 1X2 (matches with all three), train+test
def lls(src):
    s=0;n=0
    for m in M:
        x=m['sh'][src]
        if not x or not m['sh']['bfe'] or not m['sh']['avg'] or not m['sh']['ps']: continue
        y=0 if m['h']>m['a'] else 1 if m['h']==m['a'] else 2
        s+=-math.log(x[y]); n+=1
    return s/n, n
for src in ['bfe','avg','ps']: print('1X2 logloss', src, lls(src))
def llou(src):
    s=0;n=0
    for m in M:
        if m['sh']['bfeOu'] is None or m['sh']['avgOu'] is None or m['sh']['psOu'] is None: continue
        s+=ll(m['sh'][src], m['h']+m['a']>2.5); n+=1
    return s/n,n
for src in ['bfeOu','avgOu','psOu']: print('OU logloss', src, llou(src))
# 3) blend weight by log loss, all legs keys (1X2 three-way + OU), train vs test
for w in [1.0,0.95,0.9,0.85,0.8,0.7,0.6,0.5]:
    r={}
    for S in ['train','test']:
        ss = TRAIN if S=='train' else TEST
        s=0;n=0
        for m in M:
            if m['season'] not in ss or m['season']=='2223' and S=='train' and False: continue
            for l in m['legs']:
                if l['mt']=='DC': continue
                s+=ll(w*l['pm']+(1-w)*l['pd'], l['won']); n+=1
        r[S]=s/n
    print('w_market',w, {k:round(v,5) for k,v in r.items()})
