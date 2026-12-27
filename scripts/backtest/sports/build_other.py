# Builds tennis + NBA candidate legs in the football backtest's shape, with pre-match factors.
import json, math, collections, datetime
DAY=86400000
def season_of(ms):
    d=datetime.datetime.utcfromtimestamp(ms/1000); y=d.year if d.month>=7 else d.year-1
    return f"{y%100:02d}{(y+1)%100:02d}"
def devig(a,b):
    if not a or not b or a<=1 or b<=1: return None
    x,y=1/a,1/b; return x/(x+y)
FAR_EAST={'Brisbane','Adelaide','Melbourne','Auckland','Hobart','Sydney','Perth','Tokyo','Beijing','Shanghai','Chengdu','Zhuhai','Hangzhou','Seoul','Hong Kong','Wuhan','Ningbo','Guangzhou','Osaka','Singapore','Jiujiang','Pune','Chennai','Bengaluru','Mumbai','Monastir','Jiangxi','Kaohsiung','Nanchang','Tianjin','Zhengzhou','Hua Hin','Bangkok','Almaty','Astana','Dubai','Doha','Abu Dhabi','Riyadh','Jeddah'}
# Gulf venues play into evening ~UTC+4, mostly inside the window; keep them
FAR_EAST-= {'Dubai','Doha','Abu Dhabi','Riyadh','Jeddah'}
T=json.load(open('tennis.json'))
T=[m for m in T if m['date']<'2027']
T.sort(key=lambda m:(m['date']))
hist=collections.defaultdict(list)   # player -> [(dayms, won, p_market, surf, opp, retired_flag)]
out=[]
for m in T:
    t=int(datetime.datetime.strptime(m['date'],'%Y-%m-%d').replace(tzinfo=datetime.timezone.utc).timestamp()*1000)+12*3600e3
    pW=devig(*m['ps']) or devig(*m['avg'])
    src='PS' if devig(*m['ps']) else 'AVG'
    void = m['cm'] in ('Retired','Walkover','Awarded')
    def feats(p, opp):
        H=[h for h in hist[p] if h[0] < t-6*3600e3]
        last10=H[-10:]
        f={}
        f['form']=sum(h[1]-h[2] for h in last10)/len(last10) if len(last10)>=5 else 0.0
        f['rest']=(t-H[-1][0])/DAY if H else 30.0
        f['load7']=sum(1 for h in H if t-h[0]<=7*DAY)
        f['load14']=sum(1 for h in H if t-h[0]<=14*DAY)
        S=[h for h in H if h[3]==m['surf'] and t-h[0]<=730*DAY][-30:]
        f['surf']=sum(h[1]-h[2] for h in S)/(len(S)+10)
        hh=[h for h in H if h[4]==opp]
        f['h2h']=sum(1 if h[1] else -1 for h in hh)
        f['ret']=1 if any(h[5] and t-h[0]<=14*DAY for h in H) else 0
        return f
    fW,fL=feats(m['w'],m['l']),feats(m['l'],m['w'])
    if pW is not None and m['loc'] not in FAR_EAST:
        legs=[]
        for side,(odds,p,won,fa,fb,name,opp) in {'W':(m['b365'][0],pW,True,fW,fL,m['w'],m['l']),'L':(m['b365'][1],1-pW,False,fL,fW,m['l'],m['w'])}.items():
            if odds and odds>1:
                legs.append(dict(key='ML', mt2='TEN:ML', odds=round(odds,2), pm=p, won=None if void else won, f={k:fa[k]-fb[k] for k in fa}, fa=fa, fb=fb))
        out.append(dict(sport='tennis', season=season_of(t), lg=m['tour'], t=t, legs=legs, surf=m['surf'], src=src))
    if pW is not None:
        for p,o,won,pp in ((m['w'],m['l'],1,pW),(m['l'],m['w'],0,1-pW)):
            retired = (m['cm']=='Retired' and won==0) or (m['cm']=='Walkover' and won==0)
            hist[p].append((t,won,pp,m['surf'],o,retired))
# ---------- NBA ----------
G=[]
for f in ['nba2425.json','nba2526.json','nba2627.json']: G+=json.load(open(f))
G=[g for g in G if g.get('hml') is not None]
G.sort(key=lambda g:g['date'])
last=collections.defaultdict(list)
def amer(v):
    try: v=float(v)
    except: return None
    if abs(v)<100: return None
    return 1+v/100 if v>0 else 1+100/-v
for g in G:
    t=int(datetime.datetime.fromisoformat(g['date'].replace('Z','+00:00')).timestamp()*1000)
    def rest(team):
        L=last[team]; return (t-L[-1])/DAY if L else 5.0
    rh,ra=rest(g['home']),rest(g['away'])
    b2bh,b2ba=(1 if rh<1.6 else 0),(1 if ra<1.6 else 0)
    last[g['home']].append(t); last[g['away']].append(t)
    if g.get('season') not in ('regular-season','post-season'): pass
    legs=[]
    hs,as_=g['hs'],g['as']
    oh,oa=amer(g['hml']),amer(g['aml'])
    ph=devig(oh,oa)
    if ph is not None:
        legs.append(dict(key='ML:H',mt2='NBA:ML',odds=round(oh,2),pm=ph,won=hs>as_,f={'b2b':b2ba-b2bh}))
        legs.append(dict(key='ML:A',mt2='NBA:ML',odds=round(oa,2),pm=1-ph,won=as_>hs,f={'b2b':b2bh-b2ba}))
    sp=g.get('spread'); sh,sa=amer(g.get('hso')),amer(g.get('aso'))
    ps=devig(sh,sa)
    if sp is not None and ps is not None:
        mg=hs-as_+sp
        legs.append(dict(key='SP:H',mt2='NBA:SP',odds=round(sh,2),pm=ps,won=None if mg==0 else mg>0,f={'b2b':b2ba-b2bh},line=sp))
        legs.append(dict(key='SP:A',mt2='NBA:SP',odds=round(sa,2),pm=1-ps,won=None if mg==0 else mg<0,f={'b2b':b2bh-b2ba},line=-sp))
    tot=g.get('total'); oo,uo=amer(g.get('overOdds')),amer(g.get('underOdds'))
    po=devig(oo,uo)
    if tot is not None and po is not None:
        s=hs+as_
        legs.append(dict(key='OU:O',mt2='NBA:OU',odds=round(oo,2),pm=po,won=None if s==tot else s>tot,f={'b2b':0}))
        legs.append(dict(key='OU:U',mt2='NBA:OU',odds=round(uo,2),pm=1-po,won=None if s==tot else s<tot,f={'b2b':0}))
    out.append(dict(sport='nba',season=season_of(t),lg='NBA',t=t,legs=legs,spread=sp,total=tot,hs=hs,as_=as_,b2b=(b2bh,b2ba),ot=g.get('ot')))
json.dump(out,open('other.json','w'))
c=collections.Counter((m['sport'],m['season']) for m in out); print(c)
