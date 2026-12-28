import { run, fmt, L } from './sim.mjs';
import { fitCal } from './calfit.mjs';
const pmCal = fitCal(['2324', '2425', '2526', '2627'], { prior: 100, cap: 0.05, minN: 100 });
const P = ['train', 'held', 'pm', 'heldall', 's2324', 's2425', 's2526', 's2627'];
const before = L.TIERS.map((t) => ({ ...t, fairPm: 0 }));
for (const [n, tiers] of [['before (v8)', before], ['after (v9)', L.TIERS]]) {
  console.log(n, '- Bet365 only (old backtest pool)'); console.log(fmt(run({ pm: 'none' }, { tiers, season: true }), ['train', 'heldall']));
  console.log(n, '- wide pool (live markets)'); console.log(fmt(run({ pm: 'synth', pmCal }, { tiers, season: true }), P));
}
