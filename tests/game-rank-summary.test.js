'use strict';
// The game page's grossing analysis: the record table of each market and the banner under the trend chart.
const test = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../src/i18n');
const { renderGameRankSummary } = require('../src/templates/helpers/game-rank-summary');
const { generateGamePage } = require('../src/templates/pages/game');

// 90 consecutive days, 2026-09-02 to 2026-11-30.
const DAYS = Array.from({ length: 90 }, (_, i) => new Date(Date.UTC(2026, 8, 2) + i * 86400000).toISOString().slice(0, 10));
const META = { days: DAYS, hourlyDate: '' };
// Korea, App Store: 20th through the 30 days before the last 30 (3rd on 2026-10-17), then 10th, and 7th today.
// Korea, Google Play: 50th and 60th on 2026-11-21 and 22, off the chart since. Japan, App Store: the last five days.
const RANK = {
  s: {
    kr: {
      ios: { o: 30, v: [...Array.from({ length: 30 }, (_, i) => (i === 15 ? 3 : 20)), ...Array.from({ length: 30 }, (_, i) => (i === 29 ? 7 : 10))] },
      android: { o: 80, v: [50, 60] },
    },
    jp: { ios: { o: 85, v: [30, 25, 20, 15, 12] } },
  },
  h: {},
};

const inEdition = (code, fn) => { const before = i18n.currentEdition().code; i18n.setEdition(code); try { return fn(); } finally { i18n.setEdition(before); } };
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('the market table gives each charted market and store its rank now, best rank and day, days in the TOP 10 and 30-day average', () => inEdition('ko', () => {
  const html = renderGameRankSummary(RANK, META, 'Sample', 'kr').html;
  const body = html.match(/<div class="rk-card rk-market">[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/)[1];
  const rows = [...body.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((row) => [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((cell) => text(cell[1])));
  const day = i18n.formatDay;
  assert.deepEqual(rows, [
    // Charted days only: (29 × 10 + 7) / 30 = 9.9 against (29 × 20 + 3) / 30 = 19.4 the 30 days before.
    ['한국 앱스토어', '7위', `3위 ${day('2026-10-17')}`, '31일', '9.9위 ▲9.5'],
    ['한국 구글플레이', '순위 밖', `50위 ${day('2026-11-21')}`, '-', '55.0위'],
    ['일본 앱스토어', '12위', `12위 ${day('2026-11-30')}`, '-', '20.4위'],
  ]);
}));

test('the banner sits under the trend chart, not above the game\'s title', () => inEdition('ko', () => {
  const html = generateGamePage({ name: 'Sample', slug: 'sample', platforms: ['ios'], names: {}, rank: RANK }, META);
  const at = (marker) => { const i = html.indexOf(marker); assert.ok(i > 0, marker); return i; };
  const banner = at('class="ad-card');
  assert.ok(banner > at('<h1'), 'no banner above the title');
  assert.ok(banner > at('rk-game-trend'), 'the first banner follows the trend chart');
  assert.ok(banner < at('rk-game-months'), 'ahead of the rest of the analysis');
}));
