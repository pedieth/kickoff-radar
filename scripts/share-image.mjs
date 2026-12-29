// Daily share image (1200x630 PNG) for the current combo day: the four tiers (picks + total odds) and the
// previous day's results with the running hit rate. Runs in the daily GitHub Action after the combo is
// published (and again after the 03:00 UTC grading), never in the worker. Written next to the day's JSON as
// docs/data/combos/YYYY-MM-DD.png; the worker serves it at /tips/img/YYYY-MM-DD.png as og:image.
//
// Fail-safe by design: a missing renderer (@resvg/resvg-js is installed only in the Action), a missing file
// or any other error logs one line and exits 0, so it can never break the daily publish.
// Run: node scripts/share-image.mjs [--dir docs/data/combos] [--date YYYY-MM-DD]
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comboDay, dayLabel, tierResult, isLive, dayTitleLabel, dayNumber as dayNumberOf } from '../docs/js/combo-lib.js';

const W = 1200, H = 630;
const C = { bg: '#090c10', card: '#10161d', card2: '#141b24', line: '#1c2530', text: '#e8eef4', muted: '#7f8c9a', title: '#c9d3dd', accent: '#3ddc97', bad: '#ff6b6b' };
const TC = { banker: '#3ddc97', value: '#5aaeff', bold: '#f5b84a', wild: '#ff7a7a' };
const MARK = { won: '✓', lost: '✗', void: '↺' };
const FONT = 'DejaVu Sans, Liberation Sans, Arial, sans-serif';

const x = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cut = (s, n) => { s = String(s ?? ''); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };
const fx = (v) => Number(v).toFixed(2);
const pct = (v) => `${Math.round(v * 100)}%`;
const txt = (tx, ty, s, { size = 16, fill = C.text, weight = 400, anchor = 'start' } = {}) =>
  `<text x="${tx}" y="${ty}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${x(s)}</text>`;
// shorter pick wording so a pick fits a quarter of the card
const shortPick = (p) => String(p ?? '').replace(/^Both teams to score: /i, 'BTTS: ').replace(/^1st half /i, '1H ');
const fitPick = (p) => { const s = shortPick(p); return s.length > 22 ? s.replace(/ goals$/i, '') : s; };
const resColor = (r) => (r === 'won' ? C.accent : r === 'lost' ? C.bad : C.muted);

/** The image as an SVG string. Pure: tested without the renderer. */
export function shareSvg(day, prev = null, record = null) {
  const graded = day.tiers.some((t) => t.legs.some((l) => l.result && l.result !== 'pending'));
  const label = dayTitleLabel(day.date, day.label);
  const out = [];
  out.push(`<rect width="${W}" height="${H}" fill="${C.bg}"/>`);
  // header: radar mark, name, date
  out.push(`<g fill="none" stroke="${C.accent}" stroke-width="2.4" stroke-linecap="round"><circle cx="62" cy="60" r="19"/><circle cx="62" cy="60" r="12"/><circle cx="62" cy="60" r="5"/><path d="M62 60 L75 47"/></g><circle cx="70" cy="50" r="3" fill="${C.accent}"/>`);
  out.push(txt(96, 71, 'Kickoff Radar', { size: 30, weight: 700 }));
  out.push(txt(W - 40, 62, `${graded ? 'Results' : 'Daily combo'} · ${label}`, { size: 24, weight: 700, fill: C.title, anchor: 'end' }));
  out.push(txt(W - 40, 88, 'Football accumulators, no forced picks', { size: 16, fill: C.muted, anchor: 'end' }));
  // four tier cards
  const cw = 266, gap = 18, top = 112, ch = 330;
  day.tiers.slice(0, 4).forEach((t, i) => {
    const cx = 40 + i * (cw + gap), col = TC[t.id] || C.accent;
    const res = graded ? (t.result || tierResult(t.legs)) : 'pending';
    out.push(`<rect x="${cx}" y="${top}" width="${cw}" height="${ch}" rx="18" fill="${C.card}" stroke="${C.line}" stroke-width="2"/>`);
    out.push(`<rect x="${cx + 20}" y="${top}" width="${cw - 40}" height="4" rx="2" fill="${col}"/>`);
    out.push(txt(cx + 20, top + 40, t.name, { size: 22, weight: 700, fill: col }));
    if (MARK[res]) out.push(txt(cx + cw - 20, top + 40, `${MARK[res]} ${res === 'won' ? 'Won' : res === 'lost' ? 'Lost' : 'Void'}`, { size: 18, weight: 700, fill: resColor(res), anchor: 'end' }));
    if (!t.legs.length) { out.push(txt(cx + 20, top + 100, 'No picks today', { size: 18, fill: C.muted })); return; }
    out.push(txt(cx + 20, top + 92, fx(t.total), { size: 44, weight: 800 }));
    out.push(txt(cx + 20, top + 116, `total odds${t.prob > 0 && t.prob <= 1 ? ` · ${pct(t.prob)} chance` : ''}`, { size: 15, fill: C.muted }));
    t.legs.slice(0, 3).forEach((l, j) => {
      const ly = top + 138 + j * 62, r = graded ? (l.result || 'pending') : 'pending';
      out.push(`<rect x="${cx + 12}" y="${ly}" width="${cw - 24}" height="54" rx="10" fill="${C.card2}" stroke="${r === 'won' ? '#2a6b52' : r === 'lost' ? '#7a3a3a' : C.line}" stroke-width="1.5"/>`);
      out.push(txt(cx + 24, ly + 22, cut(`${l.homeShort || l.home} v ${l.awayShort || l.away}`, 18), { size: 15, weight: 700 }));
      out.push(txt(cx + 24, ly + 43, cut(fitPick(l.pick), 22), { size: 14, weight: 600, fill: col }));
      out.push(txt(cx + cw - 24, ly + 22, fx(l.odds), { size: 15, weight: 700, anchor: 'end' }));
      if (MARK[r]) out.push(txt(cx + cw - 24, ly + 44, MARK[r], { size: 17, weight: 700, fill: resColor(r), anchor: 'end' }));
    });
  });
  // bottom strip: previous day's results + running record
  const by = 462;
  out.push(`<rect x="40" y="${by}" width="${W - 80}" height="104" rx="18" fill="${C.card}" stroke="${C.line}" stroke-width="2"/>`);
  if (prev?.tiers?.length && isLive(prev.date)) {
    out.push(txt(64, by + 40, `${prev.label || dayLabel(prev.date)}:`, { size: 19, weight: 700, fill: C.title }));
    let px = 64 + 24 + (prev.label || dayLabel(prev.date)).length * 12;
    for (const t of prev.tiers.slice(0, 4)) {
      const r = t.result || 'pending', s = `${t.name} ${MARK[r] || '·'}`;
      out.push(`<circle cx="${px + 6}" cy="${by + 33}" r="5" fill="${TC[t.id] || C.accent}"/>`);
      out.push(txt(px + 18, by + 40, s, { size: 19, weight: 700, fill: resColor(r) }));
      px += 18 + s.length * 12 + 30;
    }
  } else {
    out.push(txt(64, by + 40, dayNumberOf(day.date) === 1 ? 'Day 1 of the public record: every pick is graded automatically' : 'Every pick is published before kickoff and graded automatically', { size: 19, weight: 600, fill: C.title }));
  }
  const rec = record?.legs ? `Last 30 days: ${pct(record.legRate)} of legs hit (${record.legsWon}/${record.legs}) · ${pct(record.comboRate)} of combos` : 'Public, auto-graded track record';
  out.push(txt(64, by + 78, rec, { size: 18, fill: C.text }));
  out.push(txt(W - 64, by + 78, 'kickoff-radar.pages.dev/tips', { size: 18, weight: 700, fill: C.accent, anchor: 'end' }));
  out.push(txt(W / 2, H - 22, '18+ · For info only, not betting advice · Odds from sharp markets', { size: 14, fill: C.muted, anchor: 'middle' }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">${out.join('')}</svg>`;
}

const readJson = async (f) => JSON.parse(await readFile(f, 'utf8'));

/** Builds the PNG for `date` (default: the current combo day) in `dir`. Returns the path, or null when skipped. */
export async function writeShareImage({ dir, date = comboDay(Date.now()).id, render } = {}) {
  if (!isLive(date)) { console.log(`share image: ${date} is before Day 1, skipped`); return null; }
  const f = join(dir, `${date}.json`);
  if (!existsSync(f)) { console.log(`share image: no ${date}.json, skipped`); return null; }
  const day = await readJson(f);
  let index = null;
  try { index = await readJson(join(dir, 'index.json')); } catch { /* optional */ }
  const prevId = (index?.days || []).map((d) => d.date).filter((d) => d < date && isLive(d)).sort().pop();
  let prev = null;
  if (prevId) { try { prev = await readJson(join(dir, `${prevId}.json`)); } catch { prev = (index.days || []).find((d) => d.date === prevId) || null; } }
  const svg = shareSvg(day, prev, index?.record?.last30 || null);
  const png = await (render || renderPng)(svg);
  const out = join(dir, `${date}.png`);
  await writeFile(out, png);
  console.log(`share image: wrote ${out} (${png.length} bytes)`);
  return out;
}

async function renderPng(svg) {
  const { Resvg } = await import('@resvg/resvg-js');
  const fontFiles = ['/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'].filter((p) => existsSync(p));
  const r = new Resvg(svg, { fitTo: { mode: 'width', value: W }, font: { loadSystemFonts: true, fontFiles, defaultFontFamily: 'DejaVu Sans' } });
  return r.render().asPng();
}

/** Days to draw when no --date is given: the current combo day and the newest published day in `dir`. An early run
 *  (AHEAD_MIN, before 09:30 UTC) publishes the coming day while comboDay(now) is still the day before, so the
 *  newest file is drawn too (2026-12-29: that day's image was missing). */
export async function defaultDates(dir, now = Date.now()) {
  const { readdir } = await import('node:fs/promises');
  let newest = null;
  try { newest = (await readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).filter(isLive).sort().pop() || null; } catch { /* none */ }
  return [...new Set([comboDay(now).id, newest].filter(Boolean))];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  const dir = arg('--dir') || fileURLToPath(new URL('../docs/data/combos', import.meta.url));
  const dates = arg('--date') ? [arg('--date')] : await defaultDates(dir);
  for (const date of dates) {
    try { await writeShareImage({ dir, date }); } catch (e) { console.log(`share image ${date} skipped: ${e?.message || e}`); }
  }
  process.exitCode = 0;
}
