import json,collections,math,os
OUT=os.environ.get('WIDE_OUT','scripts/backtest/wide/out')
D=[m for m in json.load(open(OUT+'/all.json')) if m['s']!='2223']
F=json.load(open(OUT+'/feat.json'))
def grp(k):
  if k in('1X2:H','DC:1X'): return 'home'
  if k in('1X2:A','DC:X2'): return 'away'
  if k=='1X2:D': return 'draw'
  if k.endswith(':O') or k=='BTTS:Y': return 'goals+'
  if k.endswith(':U') or k=='BTTS:N': return 'goals-'
  return None
conds={
 'restH<4':lambda f:f['restH'] is not None and f['restH']<4,
 'restA<4':lambda f:f['restA'] is not None and f['restA']<4,
 'restDiff>=3 (home fresher)':lambda f:f['restH'] and f['restA'] and f['restH']-f['restA']>=3,
 'restDiff<=-3 (away fresher)':lambda f:f['restH'] and f['restA'] and f['restA']-f['restH']>=3,
 'early (<15%)':lambda f:f['stage'] is not None and f['stage']<0.15,
 'late (>80%)':lambda f:f['stage'] is not None and f['stage']>0.8,
 'noStakeH (late)':lambda f:f['stakeH']==0,
 'noStakeA (late)':lambda f:f['stakeA']==0,
 'both no stake':lambda f:f['stakeH']==0 and f['stakeA']==0,
 'hform>=2.2':lambda f:f['hform'] is not None and f['hform']>=2.2,
 'hform<=0.8':lambda f:f['hform'] is not None and f['hform']<=0.8,
 'aform>=2.0':lambda f:f['aform'] is not None and f['aform']>=2.0,
 'aform<=0.6':lambda f:f['aform'] is not None and f['aform']<=0.6,
 'gap>0.45':lambda f:f['gap']>0.45,
 'gap<0.1':lambda f:f['gap']<0.1,
 'top3 vs bottom3':lambda f:(f['posH']<=3 and f['posA']>f['nt']-3) or (f['posA']<=3 and f['posH']>f['nt']-3),
}
acc=collections.defaultdict(lambda:[0,0.0,0.0])
for m in D:
  f=F[m['id']]; part='held' if m['s'] in ('2526','2627') else 'train'
  for k,l in m['legs'].items():
    g=grp(k)
    if not g or not (0.26<l['p']<0.77): continue
    for c,fn in conds.items():
      try: ok=fn(f)
      except Exception: ok=False
      if ok:
        a=acc[(c,g,part)];a[0]+=1;a[1]+=l['w']-l['p'];a[2]+=l['p']*(1-l['p'])
print('cond group | train n res z | held n res z')
for c in conds:
  for g in ['home','away','draw','goals+','goals-']:
    r=[]
    for part in('train','held'):
      n,res,v=acc[(c,g,part)]
      r.append((n,100*res/n if n else 0,res/math.sqrt(v) if v else 0))
    flag='  <== consistent' if r[0][2]*r[1][2]>0 and abs(r[0][2])>=2 and abs(r[1][2])>=1.5 else ''
    print(f"{c:28s} {g:7s} | {r[0][0]:6d} {r[0][1]:+5.1f} {r[0][2]:+4.1f} | {r[1][0]:6d} {r[1][1]:+5.1f} {r[1][2]:+4.1f}{flag}")
