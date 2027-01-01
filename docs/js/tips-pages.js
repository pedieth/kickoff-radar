// Crawlable /tips pages, rendered by the Pages worker (docs/_worker.js) from the published combo files.
// Pure string templates: no fetching here, no combo building. The worker fetches at most two small JSON
// files per request (the day and index.json) and caches the HTML at the edge.
import { comboDay, dayLabel, tierResult, TIERS, FIRST_DAY, isLive, dayTitleLabel, rangeText } from './combo-lib.js?v=23';
// v2 (2026-12-28): the record starts at Day 1 (FIRST_DAY); days before it are never listed; leg reason and odds source

export const HOST = 'https://kickoff-radar.pages.dev';
export const INDEXNOW_KEY = '5c1f2e8a9b7d4630a1e4f08d6b2c9e71';
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REPO_COMBOS = 'https://github.com/pedieth/kickoff-radar/tree/main/docs/data/combos';
const CSS_V = 21;

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fx = (x) => Number(x).toFixed(2);
const pct = (x) => (x == null ? 'n/a' : `${Math.round(x * 100)}%`);
const ldJson = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
const fmt = (ms, o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(ms);
export const koUtc = (ms) => `${fmt(ms, { weekday: 'short' })} ${fmt(ms, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })} UTC`;

/** A real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function validDate(id) {
  if (!DATE_RE.test(id || '')) return false;
  const t = Date.parse(`${id}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === id;
}

const MARK = { won: '✓', lost: '✗', void: '↺', pending: '·' };
const WORD = { won: 'Won', lost: 'Lost', void: 'Void', pending: 'Pending' };
const SPORT = { football: 'Football', basketball: 'Basketball', tennis: 'Tennis' };
const sportOfLeg = (l) => (SPORT[l.sport] ? l.sport : 'football');

export const GUIDES = [
  {
    slug: 'how-we-pick',
    title: 'How we pick daily accumulator tips (and why market odds beat models)',
    desc: 'How Kickoff Radar builds four daily accumulators from sharp market prices, why we trust the market over our own model, and how every pick is graded in public.',
    match: () => true,
    body: `<p>Every day at 09:30 UTC a script publishes four accumulators: Double, Medium, Hard and Extreme. From 2 January 2027 each tier is exactly three legs from three different matches (two legs before), with total odds of about 1.90 to 2.20 for Double, 2.60 to 3.50 for Medium, 4 to 6 for Hard and 7 to 10 for Extreme. Bigger leagues with deep markets are used first.</p>
<p>Picks are mixed across markets: at most one both-teams-to-score leg a day, no market type on more than 3 of the 12 legs, and at least one match-result or double-chance leg whenever one qualifies. Picks priced at or above their fair chance, with the stats model and recent form agreeing, always come first. A postponed match is void and the rest of the accumulator stands. When no set passes every check, the tier takes the best-supported picks left (for example a price within the normal bookmaker margin) and says it relaxed; a pick with clear evidence against it is never used.</p>
<h2>Where the chance of each pick comes from</h2>
<p>The chance we show is the price of a sharp market with the bookmaker margin taken out: Betfair Exchange or the average of many bookmakers where we have it, else Polymarket, Bet365 or DraftKings. Small nudges are added for Premier League injuries, line moves and weather. We then pick the most likely pair that lands in each tier's range, one pick per match.</p>
<h2>Why market odds beat our model</h2>
<p>We also run a stats model (expected goals from team ratings). When we tested both on past seasons, mixing the model into the market price lowered the hit rate on held-out data, so the model weight is now zero. Big liquid markets already price in team news, form and money from sharp bettors. A home-made model mostly adds noise on top.</p>
<h2>Graded in public, every day</h2>
<p>Each day's picks are committed to a public GitHub repository before kickoff, then graded automatically from ESPN final scores. Nothing is deleted or edited after the fact, so the <a href="/tips/record">track record</a> includes every losing day.</p>
<h2>What this is not</h2>
<p>An accumulator multiplies risk: even three 80% legs land only about half the time. Treat these as information, not advice, and never stake money you cannot afford to lose.</p>`,
  },
  {
    slug: 'both-teams-to-score',
    title: 'Both teams to score tips today (BTTS)',
    desc: 'Today\'s both teams to score picks from the Kickoff Radar daily combo, with the market chance behind each one and an honest look at when BTTS works.',
    match: (l) => /^BTTS:/.test(l.key || ''),
    body: `<p>Both teams to score (BTTS) wins when each side scores at least once, whatever the final result. It usually prices between 1.50 and 2.00, which is why BTTS picks mostly appear in our Medium and Hard tiers.</p>
<h2>What makes a good BTTS pick</h2>
<p>Two teams that both create chances and both concede: open, attacking sides with weak defences. Recent form helps tell the story (we show how many of each team's last five games had both teams scoring), but the price we trust is the sharp market's. If the market says 62%, that is our number.</p>
<h2>When to avoid it</h2>
<p>Cup games with heavy rotation, one-sided matches where the favourite rarely concedes, and late-season games with nothing at stake. A single goalless half from one side ends the bet, so no BTTS pick is ever safe.</p>`,
  },
  {
    slug: 'over-1-5-goals',
    title: 'Over 1.5 goals tips today',
    desc: 'Today\'s over 1.5 goals picks from the Kickoff Radar daily combo, plus why over 1.5 is a common accumulator leg and what can still go wrong.',
    match: (l) => /^(H1)?OU:/.test(l.key || '') && /:O$/.test(l.key || ''),
    body: `<p>Over 1.5 goals wins when the match has two or more goals. In most leagues that happens in roughly three games out of four, so it is a common leg in lower-odds accumulators. Related lines such as over 0.5 goals or first-half over 0.5 can also appear below.</p>
<h2>How we choose them</h2>
<p>We take the sharp market's over/under price, remove the margin, and keep the legs whose chance fits a tier's odds band. Team scoring averages are shown for context, but they do not override the market.</p>
<h2>The catch</h2>
<p>Short odds do not mean no risk. A 1.40 leg still loses about one time in four, and stacking several of them adds up fast. Check the <a href="/tips/record">record</a> to see how these legs have really done.</p>`,
  },
  {
    slug: 'tennis-favourites',
    title: 'Tennis favourite tips today',
    desc: 'Today\'s tennis match winner picks from the Kickoff Radar daily combo, how favourites are chosen from market prices, and how retirements are graded.',
    match: (l) => l.sport === 'tennis' || /^TML:/.test(l.key || ''),
    body: `<p>Tennis match winner picks join the daily combo in the Double, Medium and Hard tiers, but only when the price is no worse than the fair chance, neither player retired or gave a walkover in the last two weeks, and the pair is clearly safer than the best football pair. That mix was tested on past seasons of tennis odds before it went live.</p>
<h2>How favourites are chosen</h2>
<p>The chance comes from the market price with the margin removed. Heavy favourites in early rounds often fit the Double band; closer matches can fit Hard or Extreme. There is no tennis pick on days when no match fits a band.</p>
<h2>Retirements and walkovers</h2>
<p>If a player retires or the match is a walkover, the leg is graded void and the rest of the combo stands. Results come from ESPN final scores, graded automatically.</p>`,
  },
];

/* ---------- shell ---------- */

function page({ title, desc, path, canonical, ogImage, ogType = 'website', ld, body, noindex = false }) {
  const url = `${HOST}${canonical || path}`;
  const img = ogImage || `${HOST}/img/embed.png`;
  const big = /\/tips\/img\//.test(img);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0b0f14">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
${noindex ? '<meta name="robots" content="noindex">\n' : ''}<link rel="canonical" href="${esc(url)}">
<meta property="og:site_name" content="Kickoff Radar">
<meta property="og:type" content="${ogType}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="${big ? 630 : 800}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${esc(img)}">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>⚽</text></svg>">
<script>try{var t=localStorage.getItem('theme');if(!t)t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';document.documentElement.dataset.theme=t;}catch(e){}</script>
<link rel="stylesheet" href="/css/style.css?v=${CSS_V}">
${ld ? `<script type="application/ld+json">${ldJson(ld)}</script>\n` : ''}</head>
<body class="tp-body">
<header class="tp-top">
<a class="brand tp-brand" href="/" aria-label="Kickoff Radar home"><svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13" /><circle cx="16" cy="16" r="8.5" /><circle cx="16" cy="16" r="4" /><path d="M16 16 L25 7" /><circle class="blip" cx="21.5" cy="9.8" r="1.9" /></svg><span>Kickoff Radar</span></a>
<nav class="tp-nav" aria-label="Tips"><a href="/tips/today">Today</a><a href="/tips/record">Record</a><a href="/tips/how-we-pick">How we pick</a><a class="tp-app" href="/#combo">Open app</a></nav>
</header>
<main class="tp">
${body}
</main>
<footer class="foot">
<p><a href="/tips/today">Today's tips</a><span class="dot">·</span><a href="/tips/record">Track record</a><span class="dot">·</span>${GUIDES.slice(1).map((g) => `<a href="/tips/${g.slug}">${esc(g.title.replace(/ tips today.*$/i, '').replace(/favourite$/, 'favourites'))}</a>`).join('<span class="dot">·</span>')}</p>
<p class="fine">18+. For info only, not betting advice. No bookmaker links, no affiliates. Gamble responsibly: <a href="https://www.begambleaware.org/" rel="noopener nofollow">BeGambleAware</a>.</p>
</footer>
</body>
</html>
`;
}

/* ---------- pieces ---------- */

const nonEmpty = (day) => (day?.tiers || []).filter((t) => t.legs?.length);

function legLi(l, graded) {
  const r = graded ? (l.result || 'pending') : 'pending';
  const sp = sportOfLeg(l);
  const res = r !== 'pending' ? `<span class="cb-st r-${r}">${MARK[r]} ${WORD[r]}${r === 'void' && l.voidReason ? ` · ${esc(l.voidReason)}` : ''}</span>` : `<time class="cb-ko" datetime="${new Date(l.kickoff).toISOString()}">${esc(koUtc(l.kickoff))}</time>`;
  return `<li class="cb-leg r-${esc(r)}">
<div class="cb-lmain"><span class="cb-meta"><span>${SPORT[sp]}</span>${l.league ? `<span class="cb-lg">${esc(l.league)}</span>` : ''}${l.score ? `<span class="cb-ft">FT ${esc(l.score)}</span>` : ''}</span>
<span class="cb-match">${esc(l.home)} <i>v</i> ${esc(l.away)}</span>
<span class="cb-pick">${esc(l.pick)}</span>${legWhy(l)}</div>
<div class="cb-lside"><span class="cb-odds">${fx(l.odds)}</span>${res}</div>
</li>`;
}

/** One short muted line: why, the chance and where the odds come from. */
function legWhy(l) {
  const why = String(l.reason || '').split(' · ').filter((b) => !/^market \d/.test(b)).slice(0, 2).join(', ');
  const chance = Number.isFinite(l.prob) ? `chance ${Math.round(l.prob * 100)}%${l.basis ? ` (${l.basis})` : ''}` : '';
  const odds = l.src ? `odds ${l.src}` : '';
  const s = [why, chance, odds].filter(Boolean).join(' · ');
  return s ? `<span class="cb-why">${esc(s)}</span>` : '';
}

function tierSection(t, graded) {
  const res = graded ? (t.result || tierResult(t.legs)) : 'pending';
  const chance = t.prob > 0 && t.prob <= 1 ? `<span class="cb-chance"><small>Chance</small><b>${pct(t.prob)}</b></span>` : '';
  const head = `<h2 class="tp-th">${esc(t.name)} accumulator${t.legs.length ? `: odds ${fx(t.total)}` : ''}</h2>`;
  if (!t.legs.length) return `<section class="cb-panel tp-tier t-${esc(t.id)}">${head}${t.revised ? `<p class="cb-rev muted small">${esc(t.revised)}</p>` : ''}<p class="cb-none">No picks passed the checks that day.</p></section>`;
  return `<section class="cb-panel tp-tier t-${esc(t.id)}">${head}
<div class="cb-sum"><span class="cb-total"><small>Total odds</small><b>${fx(t.total)}</b></span>${chance}${res !== 'pending' ? `<span class="cb-tres r-${res}">${MARK[res]} ${WORD[res]}</span>` : ''}</div>
<p class="cb-range"><span>${esc(t.range === 'total' ? rangeText(t, fx, ' to ') : `${rangeText(t, fx, ' to ')}, ${t.legs.length} pick${t.legs.length === 1 ? '' : 's'}`)}</span></p>
${t.revised ? `<p class="cb-rev muted small">${esc(t.revised)}</p>\n` : ''}${t.relaxed ? `<p class="cb-rev cb-relaxed muted small">${esc(t.relaxed)}</p>\n` : ''}<ol class="cb-legs">${[...t.legs].sort((a, b) => (a.kickoff || 0) - (b.kickoff || 0)).map((l) => legLi(l, graded)).join('')}</ol>
</section>`;
}

function recordLine(rec, label) {
  if (!rec?.legs) return `<p class="cb-rec">${esc(label)}: no graded picks yet. Every pick is graded automatically after full time.</p>`;
  return `<p class="cb-rec"><b>${esc(label)}:</b> ${pct(rec.legRate)} of legs hit (${rec.legsWon}/${rec.legs}), ${pct(rec.comboRate)} of combos hit (${rec.combosWon}/${rec.combos}) over ${rec.days} day${rec.days === 1 ? '' : 's'}.</p>`;
}

export function dayTitle(day) {
  const ts = nonEmpty(day);
  const label = day.label || dayLabel(day.date);
  if (!ts.length) return `Football accumulator tips for ${label}`;
  const tot = ts.map((t) => t.total);
  return `Football accumulator tips for ${label}: ${ts.length} combo${ts.length === 1 ? '' : 's'}, odds ${fx(Math.min(...tot))} to ${fx(Math.max(...tot))}`;
}

function dayDesc(day, graded) {
  const ts = nonEmpty(day);
  const label = day.label || dayLabel(day.date);
  const parts = ts.map((t) => (graded && t.result && t.result !== 'pending' ? `${t.name} ${WORD[t.result].toLowerCase()}` : `${t.name} ${fx(t.total)}`));
  const leagues = [...new Set(ts.flatMap((t) => t.legs.map((l) => l.league)).filter(Boolean))].slice(0, 3);
  const head = `${graded ? 'Results' : 'Accumulator tips'} for ${label}: ${parts.join(', ')}.`;
  for (let n = leagues.length; n >= 0; n--) {
    const s = `${head}${n ? ` ${leagues.slice(0, n).join(', ')}.` : ''} Auto-graded public record.`;
    if (s.length <= 160) return s;
  }
  return head.slice(0, 160);
}

function matchEvents(day) {
  const seen = new Map();
  for (const t of day.tiers || []) for (const l of t.legs || []) {
    const k = String(l.matchId || `${l.home}|${l.away}`);
    if (seen.has(k) || !l.home || !l.away || !Number.isFinite(l.kickoff)) continue;
    const sp = sportOfLeg(l);
    const ev = { '@type': 'SportsEvent', name: `${l.home} v ${l.away}`, startDate: new Date(l.kickoff).toISOString(), sport: SPORT[sp], eventStatus: `https://schema.org/${l.voidReason === 'postponed' ? 'EventPostponed' : l.voidReason === 'cancelled' ? 'EventCancelled' : 'EventScheduled'}` };
    if (sp === 'tennis') ev.competitor = [{ '@type': 'Person', name: l.home }, { '@type': 'Person', name: l.away }];
    else { ev.homeTeam = { '@type': 'SportsTeam', name: l.home }; ev.awayTeam = { '@type': 'SportsTeam', name: l.away }; }
    if (l.league) ev.superEvent = { '@type': 'SportsEvent', name: l.league };
    seen.set(k, ev);
  }
  return [...seen.values()];
}

/** Neighbouring published days from index.json (days are newest first). */
function neighbours(index, id) {
  const ids = (index?.days || []).map((d) => d.date).filter((d) => validDate(d) && isLive(d)).sort();
  const i = ids.indexOf(id);
  return { prev: i > 0 ? ids[i - 1] : ids.filter((x) => x < id).pop() || null, next: i >= 0 && i < ids.length - 1 ? ids[i + 1] : ids.find((x) => x > id) || null };
}

export const shareImageUrl = (id) => `${HOST}/tips/img/${id}.png`;

/* ---------- pages ---------- */

/** /tips/YYYY-MM-DD (and /tips/today, which renders the same day with a canonical to the dated URL). */
export function renderDay(day, index, { now = Date.now(), today = false } = {}) {
  const id = day.date;
  const label = dayTitleLabel(id, day.label);
  const graded = day.tiers.some((t) => t.legs.some((l) => l.result && l.result !== 'pending'));
  const isCurrent = id === comboDay(now).id;
  const title = dayTitle(day);
  const desc = dayDesc(day, graded && !isCurrent);
  const path = `/tips/${id}`;
  const { prev, next } = neighbours(index, id);
  const rec = index?.record;
  const pub = Number.isFinite(day.publishedAt) ? new Date(day.publishedAt).toISOString() : `${id}T09:30:00Z`;
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', '@id': `${HOST}${path}`, url: `${HOST}${path}`, name: title, description: desc, datePublished: pub, dateModified: new Date(index?.updatedAt || day.publishedAt || now).toISOString(), inLanguage: 'en', isPartOf: { '@type': 'WebSite', name: 'Kickoff Radar', url: `${HOST}/` }, primaryImageOfPage: shareImageUrl(id), breadcrumb: { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Tips', item: `${HOST}/tips/today` }, { '@type': 'ListItem', position: 2, name: label, item: `${HOST}${path}` }] } },
      ...matchEvents(day),
    ],
  };
  const sports = new Set(day.tiers.flatMap((t) => t.legs.map(sportOfLeg)));
  const mix = sports.size > 1 ? ` mixing ${[...sports].map((s) => SPORT[s].toLowerCase()).join(', ')}` : '';
  const intro = isCurrent
    ? `<p class="tp-lead">${nonEmpty(day).length} accumulators for ${esc(label)}${esc(mix)}, from Double to Extreme. Each pick's chance is the sharp market price with the margin removed. Published at 09:30 UTC, fixed for 24 hours, graded automatically after full time. Kickoff times are UTC.</p>`
    : `<p class="tp-lead">The accumulators published on ${esc(label)} and how they finished, graded from ESPN final scores. Nothing was changed after publishing.</p>`;
  const body = `<nav class="tp-crumb" aria-label="Breadcrumb"><a href="/tips/today">Tips</a> / <span>${esc(label)}</span></nav>
<h1 class="tp-h1">${esc(title)}</h1>
${intro}
${recordLine(rec?.all, 'Running record')}
${day.tiers.map((t) => tierSection(t, graded)).join('\n')}
<p class="tp-cta"><a class="tp-btn" href="/#combo">Open in the app</a> <a href="/tips/record">Full track record</a></p>
<nav class="tp-pn" aria-label="Other days">${prev ? `<a rel="prev" href="/tips/${prev}">← ${esc(dayTitleLabel(prev))}</a>` : '<span></span>'}${next ? `<a rel="next" href="/tips/${next}">${esc(dayTitleLabel(next))} →</a>` : '<span></span>'}</nav>
<p class="muted small">Read <a href="/tips/how-we-pick">how we pick</a>. For info only. 18+.</p>`;
  return page({ title, desc, path: today ? '/tips/today' : path, canonical: path, ogImage: shareImageUrl(id), ogType: 'article', ld, body });
}

/** /tips/today before the day's file lands (09:30 UTC plus a few minutes). Not indexed. */
export function renderNotYet(index, now = Date.now()) {
  const latest = (index?.days || []).map((d) => d.date).filter((d) => validDate(d) && isLive(d)).sort().pop();
  const cur = comboDay(now).id;
  const lead = isLive(cur)
    ? `A new combo is published every day at 09:30 UTC. Today's file for ${esc(dayTitleLabel(cur))} is not out yet.`
    : `Day 1 of the public record is published on ${esc(dayLabel(FIRST_DAY))} at 09:30 UTC, then a new combo every day at the same time.`;
  const body = `<h1 class="tp-h1">Today's accumulator tips are on the way</h1>
<p class="tp-lead">${lead}</p>
${latest ? `<p><a class="tp-btn" href="/tips/${latest}">See the latest tips: ${esc(dayTitleLabel(latest))}</a></p>` : ''}
${recordLine(index?.record?.all, 'Running record')}`;
  return page({ title: 'Football accumulator tips today | Kickoff Radar', desc: 'Four daily football accumulators from sharp market prices, published at 09:30 UTC and graded in public.', path: '/tips/today', body, noindex: true });
}

/** Hit rates per tier from index.json day summaries (void legs ignored, as in trackRecord). */
export function tierRecord(index) {
  return TIERS.map((def) => {
    let combos = 0, combosWon = 0, legs = 0, legsWon = 0;
    for (const d of index?.days || []) {
      if (!isLive(d?.date)) continue;
      const t = (d.tiers || []).find((x) => x.id === def.id);
      if (!t) continue;
      legs += (t.won || 0) + (t.lost || 0); legsWon += t.won || 0;
      if (t.result === 'won' || t.result === 'lost') { combos++; if (t.result === 'won') combosWon++; }
    }
    return { id: def.id, name: def.name, lo: def.lo, hi: def.hi, combos, combosWon, comboRate: combos ? combosWon / combos : null, legs, legsWon, legRate: legs ? legsWon / legs : null };
  });
}

export function renderRecord(index, now = Date.now()) {
  const days = [...(index?.days || [])].filter((d) => validDate(d.date) && isLive(d.date)).sort((a, b) => (a.date < b.date ? 1 : -1));
  const tr = tierRecord(index);
  const title = 'Accumulator tips track record: every pick, auto-graded | Kickoff Radar';
  const all = index?.record?.all;
  const desc = all?.legs
    ? `Public record of every Kickoff Radar accumulator: ${pct(all.legRate)} of legs and ${pct(all.comboRate)} of combos hit over ${all.days} days. Graded automatically, nothing deleted.`
    : 'Public record of every Kickoff Radar accumulator, graded automatically from final scores. Nothing deleted, losing days included.';
  const rows = tr.map((t) => `<tr class="t-${t.id}"><th scope="row"><span class="tp-dot"></span>${esc(t.name)}<small>3 legs (2 before 2 Jan 2027), total ${fx(t.lo)} to ${fx(t.hi)}</small></th><td>${t.combos ? `${pct(t.comboRate)} <small>(${t.combosWon}/${t.combos})</small>` : 'n/a'}</td><td>${t.legs ? `${pct(t.legRate)} <small>(${t.legsWon}/${t.legs})</small>` : 'n/a'}</td></tr>`).join('');
  const list = days.map((d) => `<li><a href="/tips/${d.date}">${esc(dayTitleLabel(d.date, d.label))}</a><span class="cb-chips tp-chips">${(d.tiers || []).map((t) => { const r = t.result || 'pending'; return `<span class="cb-chip t-${esc(t.id)} r-${esc(r)}"><span><i></i>${esc(t.name)}</span> <b>${t.legs ? (r === 'pending' ? fx(t.total) : MARK[r]) : '–'}</b></span>`; }).join('')}</span></li>`).join('');
  const ld = { '@context': 'https://schema.org', '@type': 'WebPage', url: `${HOST}/tips/record`, name: title, description: desc, dateModified: new Date(index?.updatedAt || now).toISOString(), isPartOf: { '@type': 'WebSite', name: 'Kickoff Radar', url: `${HOST}/` } };
  const body = `<h1 class="tp-h1">Track record</h1>
<p class="tp-lead">Most tip sites show a record you cannot check. Ours is built by a script: each day's picks are committed to a <a href="${REPO_COMBOS}" rel="noopener">public GitHub folder</a> before kickoff and graded automatically from ESPN final scores. Losing days stay. Void legs (postponed games, tennis retirements) are left out of the rates. The record starts with Day 1, ${esc(dayLabel(FIRST_DAY))}.</p>
${recordLine(index?.record?.last30, 'Last 30 days')}
${recordLine(all, 'All time')}
<h2 class="tp-h2">By tier</h2>
<table class="tp-table"><thead><tr><th scope="col">Tier</th><th scope="col">Combos hit</th><th scope="col">Legs hit</th></tr></thead><tbody>${rows}</tbody></table>
<h2 class="tp-h2">Every day</h2>
${days.length ? `<ul class="tp-days">${list}</ul>` : `<p class="muted">No days published yet. Day 1 lands on ${esc(dayLabel(FIRST_DAY))} at 09:30 UTC.</p>`}
<p class="tp-cta"><a class="tp-btn" href="/tips/today">Today's tips</a> <a href="/tips/how-we-pick">How we pick</a></p>`;
  return page({ title, desc, path: '/tips/record', ld, body });
}

export function renderGuide(slug, today, now = Date.now()) {
  const g = GUIDES.find((x) => x.slug === slug);
  if (!g) return null;
  const legs = [];
  const seen = new Set();
  for (const t of today?.tiers || []) for (const l of t.legs || []) {
    const k = `${l.matchId}|${l.key}`;
    if (g.match(l) && !seen.has(k)) { seen.add(k); legs.push({ ...l, tier: t.name }); }
  }
  const tid = today?.date;
  const todayBlock = slug === 'how-we-pick'
    ? `<p class="tp-cta"><a class="tp-btn" href="/tips/today">See today's tips</a> <a href="/tips/record">Track record</a></p>`
    : `<h2 class="tp-h2">${tid ? `In today's combo (${esc(dayLabel(tid))})` : 'In today\'s combo'}</h2>
${legs.length ? `<ol class="cb-legs tp-glegs">${legs.map((l) => legLi(l, false).replace('<span class="cb-pick">', `<span class="cb-pick">${esc(l.tier)}: `)).join('')}</ol>` : `<p class="muted">No pick of this kind in today's combo${tid ? '' : ' yet'}. See <a href="/tips/today">all of today's tips</a>.</p>`}
<p class="tp-cta"><a class="tp-btn" href="/tips/today">All of today's tips</a> <a href="/tips/record">Track record</a></p>`;
  const ld = { '@context': 'https://schema.org', '@type': 'Article', headline: g.title, description: g.desc, url: `${HOST}/tips/${slug}`, mainEntityOfPage: `${HOST}/tips/${slug}`, image: `${HOST}/img/embed.png`, datePublished: `${FIRST_DAY}T09:30:00Z`, dateModified: new Date(today?.publishedAt || now).toISOString(), author: { '@type': 'Organization', name: 'Kickoff Radar', url: `${HOST}/` }, publisher: { '@type': 'Organization', name: 'Kickoff Radar', logo: { '@type': 'ImageObject', url: `${HOST}/img/icon.png` } } };
  const body = `<article class="tp-guide">
<h1 class="tp-h1">${esc(g.title)}</h1>
${g.body}
${todayBlock}
<p class="muted small">For info only, not betting advice. 18+.</p>
</article>`;
  return page({ title: `${g.title} | Kickoff Radar`, desc: g.desc, path: `/tips/${slug}`, ogType: 'article', ld, body });
}

export function renderNotFound() {
  return page({ title: 'Page not found | Kickoff Radar', desc: 'This tips page does not exist.', path: '/tips/today', noindex: true, body: '<h1 class="tp-h1">No tips page here</h1><p class="tp-lead">That date has no published combo, or the link is wrong.</p><p class="tp-cta"><a class="tp-btn" href="/tips/today">Today\'s tips</a> <a href="/tips/record">Every past day</a></p>' });
}

export function renderSitemap(index, now = Date.now()) {
  const d10 = (ms) => new Date(ms).toISOString().slice(0, 10);
  const upd = d10(index?.updatedAt || now);
  const urls = [
    { loc: `${HOST}/`, lastmod: upd, freq: 'daily', pri: '1.0' },
    { loc: `${HOST}/tips/record`, lastmod: upd, freq: 'daily', pri: '0.9' },
    ...GUIDES.map((g) => ({ loc: `${HOST}/tips/${g.slug}`, lastmod: upd, freq: 'daily', pri: '0.7' })),
    ...[...(index?.days || [])].map((d) => d.date).filter((d) => validDate(d) && isLive(d)).sort().reverse()
      .map((id, i) => ({ loc: `${HOST}/tips/${id}`, lastmod: i < 2 ? upd : id, freq: i < 2 ? 'daily' : 'monthly', pri: i < 2 ? '0.8' : '0.5' })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `<url><loc>${esc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><changefreq>${u.freq}</changefreq><priority>${u.pri}</priority></url>`).join('\n')}
</urlset>
`;
}

export const robotsTxt = () => `User-agent: *
Allow: /
Disallow: /api/
Disallow: /pm/

Sitemap: ${HOST}/sitemap.xml
`;
