'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rankHistory, chartKey } = require('../src/build/rank-history-data');

const row = (appId, title) => ({ appId, title, developer: 'Dev', icon: '' });
const day = (date, krIos, krIosFree = []) => ({
  date,
  rows: { kr: { ios: krIos, android: [] } },
  rowsFree: { kr: { ios: krIosFree, android: [] } },
});
const S = {
  COUNTRIES: { kr: 'Korea' },
  STORES: { ios: 'App Store', android: 'Google Play' },
  gameOf: (store, r) => (r.appId === '1' ? { key: 'Alpha', slug: 'alpha' } : r.appId === '2' ? { key: 'Beta', slug: 'beta' } : undefined),
  days: [
    day('2026-01-30', [row('1', 'Alpha'), row('2', 'Beta')]),
    day('2026-01-31', [row('2', 'Beta'), row('3', 'Gamma')], [row('3', 'Gamma')]),
    day('2026-02-01', [row('3', 'Gamma'), null, row('1', 'Alpha')]),
  ],
};

test('a past day lists its apps in rank order through its month\'s app file', () => {
  const { days, months } = rankHistory(S, new Set(['alpha']));
  const titles = (date, key) => days.find((d) => d.date === date).lists[key].map((i) => (i < 0 ? null : months[date.slice(0, 7)][i][1]));
  assert.deepEqual(titles('2026-01-30', chartKey('kr', 'ios', 'grossing')), ['Alpha', 'Beta']);
  assert.deepEqual(titles('2026-01-31', chartKey('kr', 'ios', 'grossing')), ['Beta', 'Gamma']);
  assert.deepEqual(titles('2026-01-31', chartKey('kr', 'ios', 'free')), ['Gamma']);
  assert.deepEqual(titles('2026-02-01', chartKey('kr', 'ios', 'grossing')), ['Gamma', null, 'Alpha'], 'an empty position keeps the ranks below it');
  assert.equal(Object.keys(days[0].lists).includes(chartKey('kr', 'android', 'grossing')), false, 'a chart without rows that day is left out');
});

test('only a game with a page carries a slug', () => {
  const { months } = rankHistory(S, new Set(['alpha']));
  const slugs = Object.fromEntries(months['2026-01'].map((app) => [app[1], app[4]]));
  assert.deepEqual(slugs, { Alpha: 'alpha', Beta: '', Gamma: '' });
});
