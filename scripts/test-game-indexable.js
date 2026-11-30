'use strict';

/** A game page is indexable in an edition while the game was on that edition's market revenue chart (TOP 200) within the last 30 chart days, on its free chart on 14+ of them, or has 14+ days in Steam's concurrent-player TOP 100 (isIndexableGame). Run: node scripts/test-game-indexable.js */
const assert = require('node:assert/strict');
const { isIndexableGame, indexableEditionCodes, INDEXABLE_RANK, INDEXABLE_WINDOW, STEAM_INDEXABLE_DAYS } = require('../src/templates/helpers/game-rank-summary');

const meta = { days: Array.from({ length: 200 }, (_, i) => `d${i}`) };
// n chart days at `rank` in Korea's App Store chart, ending `gap` days before the latest day
const rankWith = (n, rank, gap = 0) => ({ s: { kr: { ios: { o: 200 - gap - n, v: Array(n).fill(rank) } } } });

assert.equal(isIndexableGame(rankWith(1, INDEXABLE_RANK), 0, meta, 'kr'), true, 'last on the market chart today');
assert.equal(isIndexableGame(rankWith(1, 1, INDEXABLE_WINDOW - 1), 0, meta, 'kr'), true, 'on the chart on the oldest day of the window: days off the chart do not drop the page');
assert.equal(isIndexableGame(rankWith(60, 1, INDEXABLE_WINDOW), 0, meta, 'kr'), false, 'off the chart for the whole window');
assert.equal(isIndexableGame(rankWith(190, INDEXABLE_RANK + 1), 0, meta, 'kr'), false, 'below the chart depth the site shows');
assert.equal(isIndexableGame(rankWith(90, 1), 0, meta, 'jp'), false, 'another market\'s game stays out of this edition');
assert.equal(isIndexableGame(null, STEAM_INDEXABLE_DAYS, meta, 'us'), true, 'no mobile rank data but a Steam record');
assert.equal(isIndexableGame(null, STEAM_INDEXABLE_DAYS - 1, meta, 'us'), false, 'a few days on a Steam list is not enough');
assert.equal(isIndexableGame(null, 0, meta, 'us'), false, 'neither');
// n chart days on Korea's App Store free chart, ending today
const freeWith = (n) => ({ s: {}, f: { kr: { ios: { o: 200 - n, v: Array(n).fill(50) } } } });
assert.equal(isIndexableGame(freeWith(14), 0, meta, 'kr'), true, 'two weeks on the market\'s free chart');
assert.equal(isIndexableGame(freeWith(13), 0, meta, 'kr'), false, 'a free-chart game that only passed through');
assert.equal(isIndexableGame(freeWith(60), 0, meta, 'jp'), false, 'another market\'s free chart');

const jpOnly = { s: { jp: { ios: { o: 199, v: [1] } } } };
assert.deepEqual(indexableEditionCodes(jpOnly, 0, meta), ['ja'], 'a Japan-only game: its own edition only, not the English one');
assert.deepEqual(indexableEditionCodes(rankWith(3, 1), 0, meta), ['ko'], 'a Korea-only game');
assert.deepEqual(indexableEditionCodes(null, STEAM_INDEXABLE_DAYS, meta), ['en', 'ja', 'zh-cn', 'ko', 'zh-tw'], 'a Steam game: every edition');
assert.deepEqual(indexableEditionCodes(rankWith(60, 1, INDEXABLE_WINDOW), 0, meta), [], 'indexable nowhere');
console.log('ok - isIndexableGame');
