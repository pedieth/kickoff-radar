import json, math, collections, sys
M = json.load(open('matches.json'))
TIERS = [('Easy', 1.10, 1.30, 3), ('Medium', 1.40, 1.60, 3), ('Hard', 1.70, 1.90, 3), ('Extreme', 2.00, 2.40, 2)]
TRAIN = {'2223', '2324', '2425'}
TEST = {'2526', '2627'}

def legs_of(m):
    h, a = m['h'], m['a']
    bH, bD, bA = m['b365']
    q = [1 / bH, 1 / bD, 1 / bA]
    out = []
    def add(key, odds, pm, pd, won):
        if odds and odds > 1 and pm is not None:
            out.append(dict(key=key, mt=key.split(':')[0] if not key.startswith('DC') else 'DC', odds=round(odds, 2), pm=pm, pd=pd, won=won))
    mk, md = m['mk'], m['md']
    add('1X2:H', bH, mk['home'], md['home'], h > a)
    add('1X2:D', bD, mk['draw'], md['draw'], h == a)
    add('1X2:A', bA, mk['away'], md['away'], a > h)
    add('DC:1X', 1 / (q[0] + q[1]), mk['dc1x'], md['dc1x'], h >= a)
    add('DC:X2', 1 / (q[1] + q[2]), mk['dcx2'], md['dcx2'], a >= h)
    add('DC:12', 1 / (q[0] + q[2]), mk['dc12'], md['dc12'], h != a)
    o, u = m['bou']
    if o and u:
        add('OU:2.5:O', o, mk['o25'], md['o25'], h + a > 2.5)
        add('OU:2.5:U', u, 1 - mk['o25'], 1 - md['o25'], h + a < 2.5)
    for l in out:
        l['mt2'] = l['key'] if l['mt'] != 'DC' else 'DC'
    return out

for m in M:
    m['legs'] = legs_of(m)

def tier_of(o):
    for name, lo, hi, n in TIERS:
        if lo - 1e-9 <= o <= hi + 1e-9: return name
    return None

def ll(p, y):
    p = min(max(p, 1e-6), 1 - 1e-6); return -(math.log(p) if y else math.log(1 - p))
