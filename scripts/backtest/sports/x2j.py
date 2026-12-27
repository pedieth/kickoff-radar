import openpyxl, json, glob, datetime
out=[]
for f in sorted(glob.glob('20*_20*.xlsx')):
    tour='WTA' if 'w_' in f else 'ATP'
    ws=openpyxl.load_workbook(f,read_only=True,data_only=True).active
    rows=ws.iter_rows(values_only=True); head=[str(h).strip() if h else '' for h in next(rows)]
    for r in rows:
        d=dict(zip(head,r))
        if not d.get('Winner') or not isinstance(d.get('Date'),datetime.datetime): continue
        g=lambda k: (float(d[k]) if isinstance(d.get(k),(int,float)) else None)
        out.append(dict(tour=tour,loc=d.get('Location'),tn=d.get('Tournament'),date=d['Date'].strftime('%Y-%m-%d'),series=d.get('Series') or d.get('Tier'),court=d.get('Court'),surf=d.get('Surface'),rnd=d.get('Round'),bo=d.get('Best of'),w=d['Winner'],l=d['Loser'],wr=g('WRank'),lr=g('LRank'),cm=d.get('Comment'),b365=[g('B365W'),g('B365L')],ps=[g('PSW'),g('PSL')],avg=[g('AvgW'),g('AvgL')],mx=[g('MaxW'),g('MaxL')],ws=g('Wsets'),ls=g('Lsets'),
          games=[g(k) for k in ['W1','L1','W2','L2','W3','L3','W4','L4','W5','L5']]))
json.dump(out,open('tennis.json','w'))
import collections
print(len(out), collections.Counter((m['tour'],m['date'][:4]) for m in out), collections.Counter(m['cm'] for m in out), min(m['date'] for m in out), max(m['date'] for m in out))
print(sum(1 for m in out if m['ps'][0]), sum(1 for m in out if m['b365'][0]))
