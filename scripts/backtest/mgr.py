import csv,glob,datetime as dt,collections,difflib
def pdt(s):
    try:return dt.datetime.strptime(s,"%Y-%m-%d").date()
    except:return None
starts=collections.defaultdict(list)
for r in csv.DictReader(open('mgr.csv')):
    d=pdt(r['StartDate']) if r['StartDate'] else None
    if d and d>=dt.date(2023,5,1): starts[r['Club']].append(d)
names=list(starts)
cache={}
def m(t):
    if t in cache:return cache[t]
    best=None
    for n in names:
        a=t.lower().replace("'","");b=n.lower()
        if a in b or b in a or b.startswith(a.split()[0]) and (len(a.split())==1 or a.split()[1][:3] in b):
            best=n;break
    if not best:
        c=difflib.get_close_matches(t,names,1,0.6);best=c[0] if c else None
    cache[t]=best;return best
rows=[]
for f in sorted(glob.glob('bt-data/*-E[0-3].csv')):
    for r in csv.DictReader(open(f,encoding='latin1')):
        try:
            d=dt.datetime.strptime(r['Date'],'%d/%m/%Y').date()
            h,a,x=float(r['AvgH']),float(r['AvgD']),float(r['AvgA']);o,u=float(r['Avg>2.5']),float(r['Avg<2.5'])
            hg,ag=int(r['FTHG']),int(r['FTAG'])
        except:continue
        s=1/h+1/x+1/a;ph,pd_,pa=1/h/s,1/x/s,1/a/s;po=(1/o)/(1/o+1/u)
        for t,p,win in((r['HomeTeam'],ph,hg>ag),(r['AwayTeam'],pa,ag>hg)):
            n=m(t)
            if not n:continue
            ss=[q for q in starts[n] if q<=d]
            if not ss:continue
            rows.append(((d-max(ss)).days,t,p,win,pd_,hg==ag,po,hg+ag>2.5,d))
print(len(rows),[k for k,v in cache.items() if not v][:20])
def rep(lab,sel):
    n=len(sel)
    if n<30:print(lab,n);return
    f=lambda i,j:round(100*(sum(r[i] for r in sel)-sum(r[j] for r in sel))/n,1)
    print(lab,n,'win',f(3,2),'draw',f(5,4),'over',f(7,6))
for lo,hi in((0,30),(0,60),(0,90),(90,400)):
    sel=[r for r in rows if lo<=r[0]<hi]
    rep(('all',lo,hi),sel)
    rep(('train<2025-07',lo,hi),[r for r in sel if r[8]<dt.date(2025,7,1)])
    rep(('held>=2025-07',lo,hi),[r for r in sel if r[8]>=dt.date(2025,7,1)])
