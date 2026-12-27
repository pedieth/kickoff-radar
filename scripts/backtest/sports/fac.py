exec(open("/workspace/work/kickoff/bt/sports/mix2.py").read().rsplit("if __name__=='__main__'",1)[0])
import math
def L(seasons, sport):
    return [(m,l) for m in O if m['sport']==sport and m['season'] in seasons for l in m['legs'] if l['won'] is not None]
def ll(p,y): p=min(max(p,1e-6),1-1e-6); return -(math.log(p) if y else math.log(1-p))
def tf(f,k):
    v=f[k]
    if k=='rest': return max(-14,min(14,v))/7
    if k in('load7','load14','h2h'): return max(-5,min(5,v))/5
    return v
res={}
for sport,ks in [('tennis',['form','rest','load7','load14','surf','h2h','ret']),('nba',['b2b'])]:
    tr,te=L(TR,sport),L(TE,sport)
    base_te=sum(ll(l['pm'],l['won']) for m,l in te)/len(te)
    for k in ks:
        xs=[tf(l['f'],k) for m,l in tr]; ys=[l['won']-l['pm'] for m,l in tr]
        sxx=sum(x*x for x in xs); b=sum(x*y for x,y in zip(xs,ys))/(sxx+50) if sxx else 0
        cap=0.02
        nud=lambda l: max(-cap,min(cap,b*tf(l['f'],k)))
        tr_ll=sum(ll(l['pm']+nud(l),l['won'])-ll(l['pm'],l['won']) for m,l in tr)/len(tr)
        te_ll=sum(ll(l['pm']+nud(l),l['won'])-ll(l['pm'],l['won']) for m,l in te)/len(te)
        res[(sport,k)]=b
        print(f"{sport:6s} {k:7s} coef {b:+.4f}  dLL train {tr_ll*1e4:+.2f}e-4  test {te_ll*1e4:+.2f}e-4  (neg=better)  nonzero {sum(1 for m,l in te if abs(nud(l))>1e-4)}/{len(te)}")
    if sport=='tennis':
        # skip players with a recent retirement/walkover: how do they do vs market?
        rr=[(m,l) for m,l in tr+te if l['fa']['ret']==1]
        print('  recent-ret legs',len(rr),'real',sum(l['won'] for m,l in rr)/max(len(rr),1),'mkt',sum(l['pm'] for m,l in rr)/max(len(rr),1))
        rv=[ (m,l) for m in O if m['sport']=='tennis' for l in m['legs'] if l['fa']['ret']==1]
        print('  recent-ret legs void rate', sum(1 for m,l in rv if l['won'] is None)/max(len(rv),1), 'vs all', sum(1 for m in O if m['sport']=='tennis' for l in m['legs'] if l['won'] is None)/sum(len(m['legs']) for m in O if m['sport']=='tennis'))
json.dump({f"{a}|{b}":c for (a,b),c in res.items()},open('sports/coef.json','w'))
