import json,collections,math,os
OUT=os.environ.get('WIDE_OUT','scripts/backtest/wide/out')
D=json.load(open(OUT+'/all.json'))
D.sort(key=lambda m:m['t'])
# chronological features per (season, league)
st=collections.defaultdict(lambda:{'last':{},'pts':collections.defaultdict(int),'gp':collections.defaultdict(int),'home':collections.defaultdict(list),'away':collections.defaultdict(list),'teams':set()})
nteams=collections.defaultdict(set)
for m in D: nteams[(m['s'],m['lg'])].update([m['home'],m['away']])
F={}
for m in D:
  S=st[(m['s'],m['lg'])]; H,A=m['home'],m['away']; t=m['t']
  nt=len(nteams[(m['s'],m['lg'])]); total=2*(nt-1)
  rest=lambda x: (t-S['last'][x])/86400e3 if x in S['last'] else None
  gp=(S['gp'][H]+S['gp'][A])/2
  # table
  tab=sorted(nteams[(m['s'],m['lg'])],key=lambda x:-S['pts'][x])
  pos={x:i+1 for i,x in enumerate(tab)}
  rem=lambda x: total-S['gp'][x]
  def stake(x):
    # no stake: >3 pts per remaining game*... simple: distance to relegation zone (bottom 3) and to top 4 both > 3*remaining
    p=S['pts'][x]; r=rem(x)
    if r<=0: return 0
    rel=sorted(S['pts'][y] for y in tab)[2] if len(tab)>3 else 0
    top=sorted((S['pts'][y] for y in tab),reverse=True)[3] if len(tab)>4 else 0
    safe=p-rel>3*r; outtop=top-p>3*r
    return 0 if (safe and outtop) else 1
  hf=S['home'][H][-5:]; af=S['away'][A][-5:]
  F[m['id']]={'restH':rest(H),'restA':rest(A),'stage':gp/total if total else None,'posH':pos[H],'posA':pos[A],'nt':nt,
    'stakeH':stake(H) if gp>=total*0.6 else 1,'stakeA':stake(A) if gp>=total*0.6 else 1,
    'hform':sum(hf)/len(hf) if len(hf)>=3 else None,'aform':sum(af)/len(af) if len(af)>=3 else None,
    'gap':abs(m['x12'][0]-m['x12'][2])}
  # update
  h,a=m['h'],m['a']
  ph=3 if h>a else 1 if h==a else 0; pa=3 if a>h else 1 if h==a else 0
  S['pts'][H]+=ph;S['pts'][A]+=pa;S['gp'][H]+=1;S['gp'][A]+=1;S['last'][H]=t;S['last'][A]=t
  S['home'][H].append(ph);S['away'][A].append(pa)
json.dump(F,open(OUT+'/feat.json','w'))
print(len(F))
