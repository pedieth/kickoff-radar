// v24 (2027-01-02, Pedi: remove what lowers accuracy, raise what helps): train-fitted draw calibration (DRAW_CAL) on a
// football-data basis; everything else unchanged (scripts/backtest/README.md "v24 ablation").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../docs/js/combo-lib.js';
import { marketsFromXg } from '../docs/js/model.js';

test('drawCal shifts only the draw, only on a football-data basis, by the fitted bucket', () => {
  assert.equal(L.drawCal('1X2:D', 0.27, 'Betfair Exchange'), 0.27 + L.DRAW_CAL[5]);
  assert.equal(L.drawCal('1X2:D', 0.27, 'market average'), 0.27 + L.DRAW_CAL[5]);
  assert.equal(L.drawCal('1X2:D', 0.27, 'Polymarket'), 0.27);
  assert.equal(L.drawCal('1X2:H', 0.27, 'Betfair Exchange'), 0.27);
  assert.equal(L.drawCal('DC:1X', 0.6, 'Betfair Exchange'), 0.6);
  assert.equal(L.drawCal('1X2:D', 0.02, 'Betfair Exchange'), 0.02); // no cell: unchanged
  assert.equal(L.drawCal('1X2:D', null, 'Betfair Exchange'), null);
  for (const v of Object.values(L.DRAW_CAL)) assert.ok(Math.abs(v) <= 0.03, 'each shift small and capped');
});

test('analyseMatch: draw leg market and final chance both carry the calibration, other legs untouched', () => {
  const match = { id: 'm1', league: { id: 'E1', name: 'Championship', order: 5 }, kickoff: Date.UTC(2027, 0, 2, 15), home: { name: 'Home FC', short: 'HOM' }, away: { name: 'Away FC', short: 'AWA' } };
  const x12 = [0.42, 0.28, 0.30];
  const offers = [{ key: '1X2:D', odds: 3.4, src: 'Polymarket' }, { key: '1X2:H', odds: 2.3, src: 'Polymarket' }];
  const a = L.analyseMatch({ match, summary: null, sharp: { x12, over25: 0.5, x12Src: 'Betfair Exchange' }, pm: { offers, x12: null, over25: null } });
  const fit = L.fitXg(x12, 0.5, 2.6); const mk = marketsFromXg(fit.lambda, fit.mu);
  const d = a.legs.find((l) => l.key === '1X2:D'), h = a.legs.find((l) => l.key === '1X2:H');
  const raw = L.legProb('1X2:D', mk);
  assert.ok(Math.abs(d.market - L.drawCal('1X2:D', raw, 'Betfair Exchange')) < 1e-9);
  assert.ok(d.market < raw, 'grid draw chance lowered');
  assert.ok(Math.abs(d.prob - d.market) < 1e-9);
  assert.ok(Math.abs(h.market - L.legProb('1X2:H', mk)) < 1e-9);
});
