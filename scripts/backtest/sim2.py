exec(open('sim.py').read().split("if __name__")[0])
def tot(st):
    L=sum(a[0] for a in st.values()); W=sum(a[1] for a in st.values()); C=sum(a[2] for a in st.values()); CW=sum(a[3] for a in st.values())
    return f"legs {L} hit {W/L:.4f} | combos {C} won {CW} rate {CW/C:.3f} | per-tier leg " + ' '.join(f"{k[:2]}{a[1]/max(a[0],1):.3f}/{a[3]/max(a[2],1):.3f}" for k,a in st.items())
TR=TRAIN-{'2223'}
for w in [1.0,0.95,0.9,0.8,0.7]:
    for S,ss in [('TR',TR),('TE',TEST)]:
        print('w',w,S, tot(evaluate(lambda m,l,w=w: w*l['pm']+(1-w)*l['pd'], ss, verbose=False)))
for ev in [-1, -0.10,-0.05,-0.02, 0.0]:
    for S,ss in [('TR',TR),('TE',TEST)]:
        print('mkt only minEV',ev,S, tot(evaluate(lambda m,l: l['pm'], ss, verbose=False, min_ev=ev)))
# calibration table on train: per market type (1X2 fav side H/A, D, DC, OU O/U) x 0.05 bin of pm -> realized
def mclass(l): return {'1X2:H':'1X2','1X2:A':'1X2','1X2:D':'D','DC':'DC','OU:2.5:O':'OU','OU:2.5:U':'OU'}[l['mt2']]
cal=collections.defaultdict(lambda:[0,0,0.0])
for m in M:
    if m['season'] not in TRAIN: continue
    for l in m['legs']:
        b=min(19,int(l['pm']*20)); a=cal[(mclass(l),b)]; a[0]+=1; a[1]+=l['won']; a[2]+=l['pm']
def pcal(m,l):
    a=cal.get((mclass(l),min(19,int(l['pm']*20))))
    if not a or a[0]<200: return l['pm']
    return l['pm'] + (a[1]-a[2])/(a[0]+200)*a[0]/a[0]  # shrunk residual
print('cal residuals (train):')
for k in sorted(cal):
    n,w,p=cal[k]
    if n>300: print(' ',k, n, f"{(w-p)/n:+.3f}")
for S,ss in [('TR',TR),('TE',TEST)]:
    print('calibrated mkt',S, tot(evaluate(pcal, ss, verbose=False)))
