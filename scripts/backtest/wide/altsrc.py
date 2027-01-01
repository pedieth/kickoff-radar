# v24 ablation: de-vigged 1X2 / OU 2.5 from Pinnacle, market average, Bet365, Max, Betfair Exchange per match (alt.json)
# and their log loss / Brier vs the goal grid, train 2023-25 vs held 2025-27. Env: WIDE_OUT, FD_DIR, V24_POOLS.
import csv,json,math,glob,collections,os
D=json.load(open(os.environ.get('WIDE_OUT','scripts/backtest/wide/out')+'/all.json'))
D=[m for m in D if m['s']!='2223']
rows={}
for f in glob.glob(os.environ.get('FD_DIR','scripts/backtest/data')+'/*.csv'):
  s,lg=os.path.basename(f)[:-4].split('-')
  for r in csv.DictReader(open(f,encoding='latin1')):
    r={k.lstrip('\ufeff'):v for k,v in r.items()}
    if not r.get('HomeTeam'): continue
    rows[f"{lg}|{r['Date']}|{r['HomeTeam']}|{r['AwayTeam']}"]=r
def num(r,k):
  try: v=float(r.get(k) or 'x'); return v if v>1 else None
  except: return None
def dv(r,ks):
  o=[num(r,k) for k in ks]
  if any(x is None for x in o): return None
  q=[1/x for x in o]; s=sum(q); return [x/s for x in q]
alt={}
for m in D:
  r=rows.get(m['id'])
  if not r: continue
  a={}
  for nm,ks in [('PS',['PSH','PSD','PSA']),('Avg',['AvgH','AvgD','AvgA']),('B365',['B365H','B365D','B365A']),('Max',['MaxH','MaxD','MaxA']),('BFE',['BFEH','BFED','BFEA'])]:
    v=dv(r,ks); 
    if v: a['x12_'+nm]=v
  for nm,ks in [('PS',['P>2.5','P<2.5']),('Avg',['Avg>2.5','Avg<2.5']),('B365',['B365>2.5','B365<2.5']),('BFE',['BFE>2.5','BFE<2.5'])]:
    v=dv(r,ks)
    if v: a['o25_'+nm]=v[0]
  alt[m['id']]=a
json.dump(alt,open(os.environ['V24_POOLS']+'/alt.json','w'))
part=lambda m: 'train' if m['s'] in('2324','2425') else 'held'
res=collections.defaultdict(lambda:[0,0.0,0.0])
for m in D:
  a=alt.get(m['id'],{}); res_i=0 if m['h']>m['a'] else 1 if m['h']==m['a'] else 2
  srcs={'grid':[m['legs']['1X2:H']['p'],m['legs']['1X2:D']['p'],m['legs']['1X2:A']['p']]}
  for k,v in a.items():
    if k.startswith('x12_'): srcs[k[4:]]=v
  # only matches where all sources exist, for fair comparison
  if not all(x in srcs for x in ['grid','PS','Avg','B365','BFE']): continue
  for nm,v in srcs.items():
    R=res[(part(m),'1X2',nm)]; R[0]+=1; R[1]+=-math.log(max(1e-6,v[res_i])); R[2]+=sum((v[i]-(i==res_i))**2 for i in range(3))
  o=1 if m['h']+m['a']>2 else 0
  so={'grid':m['legs']['OU:2.5:O']['p']}
  for k,v in a.items():
    if k.startswith('o25_'): so[k[4:]]=v
  if not all(x in so for x in ['grid','PS','Avg','B365','BFE']): continue
  for nm,v in so.items():
    R=res[(part(m),'OU2.5',nm)]; R[0]+=1; R[1]+=-(o*math.log(v)+(1-o)*math.log(1-v)); R[2]+=(v-o)**2
for k in sorted(res): n,ll,b=res[k]; print(k,n,round(ll/n,5),round(b/n,5))
