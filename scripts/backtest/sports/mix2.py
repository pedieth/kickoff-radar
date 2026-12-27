exec(open("/workspace/work/kickoff/bt/sports/mix.py").read().split("if __name__=='__main__'")[0])
def per_day(D, prob, seasons, ok=lambda m,l:True):
    r={}
    for (s,d),ms in D.items():
        if s not in seasons: continue
        picks=select(ms, prob, ok)
        for (name,lo,hi,n),pk in zip(TIERS,picks):
            if len(pk)<n: continue
            nv=[x[4]['won'] for x in pk if x[4]['won'] is not None]
            r[(s,d,name)]=(all(nv), sum(nv), len(nv))
    return r
def matched(base, new):
    out={}
    for name,*_ in TIERS:
        ks=[k for k in base if k[2]==name and k in new]
        b=sum(base[k][0] for k in ks); n=sum(new[k][0] for k in ks)
        extra=[k for k in new if k[2]==name and k not in base]
        out[name]=(len(ks), b/max(len(ks),1), n/max(len(ks),1), len(extra), sum(new[k][0] for k in extra)/max(len(extra),1))
    return out
def show(lab, m): print(lab, ' | '.join(f"{k[:4]} n{v[0]} {v[1]:.3f}->{v[2]:.3f} (+{v[3]} new days {v[4]:.3f})" for k,v in m.items()))
# calibration by sport x tier on train and test
def calib(seasons):
    c=collections.defaultdict(lambda:[0,0,0.0])
    for m in O:
        if m['season'] not in seasons: continue
        for l in m['legs']:
            if l['won'] is None: continue
            t=tier_of(l['odds'])
            if not t: continue
            a=c[(l['mt2'],t)]; a[0]+=1; a[1]+=l['won']; a[2]+=l['pm']
    for k in sorted(c):
        n,w,p=c[k]; print('  ',k,n,f"real {w/n:.3f} mkt {p/n:.3f} diff {(w-p)/n:+.3f}")
if __name__=='__main__':
    print('calib train'); calib(TR); print('calib test'); calib(TE)
    for S,ss in [('TR',TR),('TE',TE)]:
        base=per_day(build_days(set()),pm,ss)
        for lab,sp,ok in [('+tennis',{'tennis'},lambda m,l:True),('+nba',{'nba'},lambda m,l:True),('+nba ML only',{'nba'},lambda m,l:m.get('sport')!='nba' or l['mt2']=='NBA:ML'),('+both',{'tennis','nba'},lambda m,l:True)]:
            show(f'{lab} {S}', matched(base, per_day(build_days(sp),pm,ss,ok)))
