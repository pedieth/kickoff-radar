// v23 backtest (2027-01-01, owner): 3-leg tiers (TIERS3) and the market mix (at most 1 BTTS leg a day, no family
// above 3 of 12 legs / 2 of 8, at least one 1X2 / DC leg when one qualifies), with 1X2 / DC priced at Polymarket.
// Same wide pool and splits as v17.mjs / v22.mjs: train 2023-24 + 2024-25, held = held out 2025-07..2026-08 + real
// Polymarket prices Aug-Dec 2026. Run (repo root): WIDE_OUT=<dir with all.json> node scripts/backtest/v23.mjs [names]
const S = await import('./wide/sim.mjs');
const L = S.L;
const parts = ['train', 'held', 'pm'];
export function runSel(sel, { pmMl = false, tiers = L.TIERS, perTier = 2 } = {}) {
  const res = {};
  for (const [id, ms] of S.days) {
    const part = S.partOf(id); if (!parts.includes(part)) continue;
    const keys = [part, ...(part !== 'train' ? ['heldall'] : [])];
    const won = new Map(ms.flatMap((m) => Object.entries(m.legs).map(([k, l]) => [`${m.id}|${k}`, l.w])));
    const out = L.selectCombo(S.analyses(ms, { pm: 'synth', pmMl }), { seed: id, support: () => true, tiers, perTier, ...sel });
    const fams = new Map();
    for (const t of out) for (const l of t.legs) fams.set(L.fam(l.key), (fams.get(L.fam(l.key)) || 0) + 1);
    for (const pk of keys) {
      res[pk] ||= { tiers: tiers.map((t) => ({ name: t.name, days: 0, n: 0, w: 0, odds: 0, ret: 0, lw: 0, ln: 0 })), fam: {}, days: 0, mixDays: 0, fam4: 0, btts2: 0 };
      const R = res[pk]; R.days++;
      if (fams.get('1X2') || fams.get('DC')) R.mixDays++;
      if (fams.size >= 4) R.fam4++;
      if ((fams.get('BTTS') || 0) > 1) R.btts2++;
      for (const [f, c] of fams) R.fam[f] = (R.fam[f] || 0) + c;
      out.forEach((t, i) => {
        const a = R.tiers[i]; a.days++;
        if (!t.legs.length || t.short) return;
        const w = t.legs.map((l) => won.get(`${l.matchId}|${l.key}`));
        a.n++; a.odds += t.total; if (w.every(Boolean)) { a.w++; a.ret += t.total; }
        a.ln += w.length; a.lw += w.filter(Boolean).length;
      });
    }
  }
  return res;
}
const f1 = (x) => x.toFixed(1);
export const fmtT = (a) => `${a.name} ${a.n ? f1(100 * a.w / a.n) : '-'}% @${a.n ? (a.odds / a.n).toFixed(2) : '-'} (${a.n}/${a.days}) legs ${a.ln ? f1(100 * a.lw / a.ln) : '-'}%`;
const pctOf = (R) => Object.fromEntries(Object.entries(R.fam).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, Math.round(1000 * v / Object.values(R.fam).reduce((s, x) => s + x, 0)) / 10]));
export const V = {
  'v22 2-leg (production before)': [{}, {}],
  '2-leg + PM 1X2/DC': [{}, { pmMl: true }],
  '2-leg + PM 1X2/DC + mix (BTTS 1, fam 2 of 8)': [{ famCaps: { BTTS: 1, '*': 2 }, mixNeed: L.MIX_NEED }, { pmMl: true }],
  '3-leg, no mix, Bet365 1X2/DC': [{}, { tiers: L.TIERS3, perTier: 3 }],
  '3-leg + PM 1X2/DC, no caps': [{}, { pmMl: true, tiers: L.TIERS3, perTier: 3 }],
  '3-leg + PM 1X2/DC + mix, BTTS slot free': [{ famCaps: L.FAM_CAPS, mixNeed: L.MIX_NEED }, { pmMl: true, tiers: L.TIERS3, perTier: 3 }],
  '3-leg + PM 1X2/DC + mix, BTTS slot in Hard (v23 production)': [{ famCaps: L.FAM_CAPS, mixNeed: L.MIX_NEED, famTiers: L.FAM_TIERS }, { pmMl: true, tiers: L.TIERS3, perTier: 3 }],
  '3-leg ... BTTS slot in Extreme': [{ famCaps: L.FAM_CAPS, mixNeed: L.MIX_NEED, famTiers: { BTTS: ['wild'] } }, { pmMl: true, tiers: L.TIERS3, perTier: 3 }],
  '3-leg ... BTTS slot in Medium or Hard': [{ famCaps: L.FAM_CAPS, mixNeed: L.MIX_NEED, famTiers: { BTTS: ['value', 'bold'] } }, { pmMl: true, tiers: L.TIERS3, perTier: 3 }],
};
if (import.meta.url === `file://${process.argv[1]}`) {
  const only = process.argv.slice(2);
  for (const [name, [sel, o]] of Object.entries(V)) {
    if (only.length && !only.some((x) => name.includes(x))) continue;
    const t0 = Date.now();
    const r = runSel(sel, o);
    console.log(`\n${name}  (${Math.round((Date.now() - t0) / 1000)}s)`);
    for (const p of ['train', 'heldall']) {
      const R = r[p];
      console.log(`  ${p.padEnd(7)} ${R.tiers.map(fmtT).join(' | ')}`);
      console.log(`          days with 1X2/DC ${f1(100 * R.mixDays / R.days)}% · >=4 families ${f1(100 * R.fam4 / R.days)}% · >1 BTTS ${f1(100 * R.btts2 / R.days)}% · share ${JSON.stringify(pctOf(R))}`);
    }
  }
}
