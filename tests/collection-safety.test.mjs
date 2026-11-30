// A store that returns nothing must not blank a published chart, and a stopped pipeline must be noticed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { problems } from '../scripts/watchdog.mjs';

const require = createRequire(import.meta.url);
const { carryForwardEmptyCharts, chartKeyPath } = require('../src/crawlers/chart-carry');

const chart = (...ids) => ids.map((appId) => ({ appId, title: appId }));
const rankingsOf = (fill) => Object.fromEntries(['grossing', 'free'].map((cat) => [cat, Object.fromEntries(['kr', 'jp', 'us', 'cn', 'tw'].map((c) => [c, { ios: fill(cat, c, 'ios'), android: c === 'cn' ? [] : fill(cat, c, 'android') }]))]));

test('an empty chart keeps the previous list and remembers since when; charts that came back are untouched', () => {
  const previous = { timestamp: '2026-12-01T00:00:00Z', rankings: rankingsOf(() => chart('old')), steam: { mostPlayed: chart('cs2'), topSellers: chart('x') } };
  const rankings = rankingsOf((cat, c, store) => (cat === 'grossing' && c === 'kr' && store === 'android' ? [] : chart('new')));
  const steam = { mostPlayed: [], topSellers: chart('y') };
  const stale = carryForwardEmptyCharts(rankings, steam, previous);
  assert.deepEqual(stale, { aos_kr_grossing: '2026-12-01T00:00:00Z', steam_mostplayed: '2026-12-01T00:00:00Z' });
  assert.deepEqual(rankings.grossing.kr.android, chart('old'));
  assert.deepEqual(rankings.grossing.kr.ios, chart('new'));
  assert.deepEqual(rankings.grossing.cn.android, [], 'a chart that never existed is not a failure');
  assert.deepEqual(steam, { mostPlayed: chart('cs2'), topSellers: chart('y') });
  // Still empty on the next run: the original time is kept, so a long outage is measurable.
  const again = carryForwardEmptyCharts(rankingsOf((cat, c, store) => (cat === 'grossing' && c === 'kr' && store === 'android' ? [] : chart('newer'))), { mostPlayed: chart('cs2'), topSellers: chart('y') }, { timestamp: '2026-12-01T02:00:00Z', rankings, steam, chartStale: stale });
  assert.deepEqual(again, { aos_kr_grossing: '2026-12-01T00:00:00Z' });
  assert.deepEqual(chartKeyPath('aos_kr_grossing'), { cat: 'grossing', country: 'kr', store: 'android' });
  assert.deepEqual(chartKeyPath('steam_topsellers'), { steam: 'topSellers' });
});

test('the watchdog reports a stopped collection, a deploy that never reached the site, a long-empty chart and the file limit', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  const fresh = { now, lastCollect: '2026-12-01T10:30:00Z', lastDeploy: '2026-12-01T09:00:00Z', live: { time: '2026-12-01T09:00:00Z', files: 13000 }, chartStale: { ios_kr_free: '2026-12-01T08:00:00Z' } };
  assert.deepEqual(problems(fresh), []);
  assert.match(problems({ ...fresh, lastCollect: '2026-12-01T06:00:00Z' })[0], /^collection stopped/);
  assert.match(problems({ ...fresh, lastDeploy: '2026-12-01T02:00:00Z' })[0], /^deploy branch not updated/);
  // The branch was pushed but Cloudflare still serves an old build.
  assert.match(problems({ ...fresh, live: { time: '2026-11-30T20:00:00Z', files: 13000 } })[0], /^live site not updated/);
  assert.match(problems({ ...fresh, live: null })[0], /build\.json not readable/);
  assert.match(problems({ ...fresh, live: { time: '2026-12-01T09:00:00Z', files: 18501 } })[0], /^published files: 18501/);
  assert.match(problems({ ...fresh, chartStale: { aos_jp_grossing: '2026-11-30T20:00:00Z' } })[0], /^chart aos_jp_grossing/);
});
