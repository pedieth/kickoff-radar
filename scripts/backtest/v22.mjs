// v22 backtest (2027-01-01): market-family cap across the day's legs (MAX_MARKET_LEGS), v21 selection otherwise.
// Same wide pool and splits as v17.mjs (train 23-25, held 25-07..26-08, real PM prices Aug-Dec 26).
// Run (repo root): WIDE_OUT=<dir with all.json> node scripts/backtest/v22.mjs
const { runV, fmtRow } = await import('./v17.mjs');
const V = {
  'before (no market cap)': { marketCap: 0 },
  'cap 2 per family, all tiers': { marketCap: 2, capSkip: [] },
  'cap 3 per family, all tiers': { marketCap: 3, capSkip: [] },
  'cap 2, Extreme exempt': { marketCap: 2, capSkip: ['wild'] },
  'cap 3, Extreme exempt': { marketCap: 3, capSkip: ['wild'] },
  'cap 2 on BTTS only': { marketCap: 2, capSkip: [], capFams: ['BTTS'] },
  'cap 2 on BTTS only, Extreme exempt': { marketCap: 2, capSkip: ['wild'], capFams: ['BTTS'] },
};
for (const [name, sel] of Object.entries(V)) {
  const r = runV(sel);
  console.log(`\n${name}`);
  for (const p of ['train', 'heldall']) console.log(`  ${p.padEnd(7)} ${r[p].map(fmtRow).join(' | ')}`);
}
