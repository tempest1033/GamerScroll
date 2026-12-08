'use strict';

// Regression tests for mobile short title fallback and data-backed game meta descriptions.
const assert = require('node:assert/strict');
const { EDITIONS, setEdition, t } = require('../src/i18n');
const { gameTitle } = require('../src/templates/pages/game');
const { describeGame, describeGameMeta } = require('../src/templates/helpers/game-description');
const { width, MAX_WIDTH, MAX_TITLE_WIDTH } = require('../src/templates/helpers/fit-description');

const meta = {
  days: ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05'],
  hourlyDate: '2026-10-05',
};

// 1. Long mobile titles use seo_title_mobile_short instead of dropping all rank keywords.
setEdition('ja');
const jaLongTitle = gameTitle('e新世紀エヴァンゲリオン ～はじまりの記憶～', ['ios', 'android']);
assert.ok(jaLongTitle.includes('セルラン'), `ja short title keeps セルラン: ${jaLongTitle}`);
assert.ok(width(jaLongTitle) <= MAX_TITLE_WIDTH, `ja short title fits budget: ${width(jaLongTitle)}`);

setEdition('ko');
const koLongTitle = gameTitle('프로젝트 세카이 컬러풀 스테이지! feat.하츠네 미쿠', ['ios', 'android']);
assert.ok(koLongTitle.includes('매출 순위'), `ko short title keeps 매출 순위: ${koLongTitle}`);
assert.ok(width(koLongTitle) <= MAX_TITLE_WIDTH, `ko short title fits budget: ${width(koLongTitle)}`);

setEdition('en');
const enLongTitle = gameTitle('Warhammer 40,000: Tacticus Strategy RPG', ['ios', 'android']);
assert.ok(enLongTitle.includes('Revenue Rank'), `en short title keeps Revenue Rank: ${enLongTitle}`);
assert.ok(width(enLongTitle) <= MAX_TITLE_WIDTH, `en short title fits budget: ${width(enLongTitle)}`);

// 2. When overview[0] + overview[1] overflows MAX_WIDTH, describeGameMeta keeps rank data from the same store.
const crossMarketGame = {
  name: 'Age of Empires Mobile',
  names: {
    en: 'Age of Empires Mobile',
    ko: '에이지 오브 엠파이어 모바일',
    ja: 'エイジ・オブ・エンパイア モバイル',
    'zh-cn': '帝国时代手游',
    'zh-tw': '帝國時代手遊',
  },
  developer: 'Level Infinite Entertainment Limited',
  genres: ['strategy', 'rpg'],
  platforms: ['ios', 'android'],
  rank: {
    s: {
      us: { ios: { o: 0, v: [12, 18, 25, 30, 45] } },
      kr: { ios: { o: 0, v: [1, 2, 3, 4, 5] } },
    },
  },
};

for (const ed of EDITIONS) {
  setEdition(ed.code);
  const ov = describeGame(crossMarketGame, meta, ed.country);
  const desc = describeGameMeta(crossMarketGame, meta, ed.country, ov, t('head.daily_records_and_analysis_of'));
  assert.ok(width(desc) <= MAX_WIDTH, `${ed.code} meta width <= ${MAX_WIDTH}: ${width(desc)} (${desc})`);
  assert.notEqual(desc, ov[0], `${ed.code} meta is not identity-only stub: ${desc}`);
}

// Verify same-store consistency for US (baseCountry=us, peak=#12 not KR #1).
setEdition('en');
const usOv = describeGame(crossMarketGame, meta, 'us');
const usDesc = describeGameMeta(crossMarketGame, meta, 'us', usOv, t('head.daily_records_and_analysis_of'));
assert.ok(usDesc.includes('#45') && usDesc.includes('#12'), `en meta uses US current (#45) and US peak (#12): ${usDesc}`);
assert.ok(!usDesc.includes('#1,'), `en meta does not mix KR #1 into US store line: ${usDesc}`);

// 3. Off-chart mobile games use meta_rank_peak (multi-day) and meta_rank_peak_one (1-day, avoiding "1 tracked days").
const oneDayPeakGame = {
  name: 'Ace Fishing: Wild Catch',
  names: { en: 'Ace Fishing: Wild Catch', ko: '낚시의 신' },
  developer: 'Com2uS Corp. International',
  genres: ['sports', 'simulation'],
  platforms: ['ios', 'android'],
  rank: {
    s: {
      kr: { ios: { o: 0, v: [221, null, null, null, null] } },
    },
  },
};
setEdition('en');
const oneDayOv = describeGame(oneDayPeakGame, meta, 'us');
const oneDayDesc = describeGameMeta(oneDayPeakGame, meta, 'us', oneDayOv, t('head.daily_records_and_analysis_of'));
assert.ok(oneDayDesc.includes('#221') && !oneDayDesc.includes('1 tracked days'), `1-day peak avoids plural typo: ${oneDayDesc}`);
assert.ok(width(oneDayDesc) <= MAX_WIDTH, `1-day peak fits budget: ${width(oneDayDesc)}`);

const multiDayPeakGame = {
  ...oneDayPeakGame,
  rank: {
    s: {
      kr: { ios: { o: 0, v: [120, 95, 110, null, null] } },
    },
  },
};
const multiDayOv = describeGame(multiDayPeakGame, meta, 'us');
const multiDayDesc = describeGameMeta(multiDayPeakGame, meta, 'us', multiDayOv, t('head.daily_records_and_analysis_of'));
assert.ok(multiDayDesc.includes('#95') && multiDayDesc.includes('3 tracked days'), `multi-day peak includes count: ${multiDayDesc}`);
assert.ok(width(multiDayDesc) <= MAX_WIDTH, `multi-day peak fits budget: ${width(multiDayDesc)}`);

// 4. Steam-only games with overflowing overview use meta_steam_now + Steam tail.
const steamGame = {
  name: 'Monster Hunter Wilds Deluxe Edition',
  names: { en: 'Monster Hunter Wilds Deluxe Edition' },
  developer: 'CAPCOM Co., Ltd. Global Publishing',
  genres: ['action', 'rpg'],
  platforms: ['pc', 'steam'],
  steam: { rank: 7, salesRank: 3, currentPlayers: 142500 },
};
setEdition('en');
const steamOv = describeGame(steamGame, meta, 'us');
const steamDesc = describeGameMeta(steamGame, meta, 'us', steamOv, t('head.daily_records_and_analysis_of'));
assert.ok(steamDesc.includes('#7') && steamDesc.includes('142,500'), `steam meta keeps live stats: ${steamDesc}`);
assert.ok(width(steamDesc) <= MAX_WIDTH, `steam meta fits budget: ${width(steamDesc)}`);

// 5. Overlong lead sentence falls back cleanly instead of exceeding MAX_WIDTH.
const overlongGame = {
  name: 'Super Ultra Mega Chronically Overly Long Mobile Strategy RPG Adventure Title Edition 2026',
  platforms: ['ios', 'android'],
  rank: { s: { us: { ios: { o: 0, v: [1, 2, 3, 4, 5] } } } },
};
const fallback = t('head.daily_records_and_analysis_of');
const overlongDesc = describeGameMeta(overlongGame, meta, 'us', [], fallback);
assert.equal(overlongDesc, fallback, `overlong lead uses fallback: ${overlongDesc}`);

// 6. Identity-only free-chart game appends mobile rank tail instead of staying an identity-only stub.
const freeOnlyGame = {
  name: 'Block Blast',
  names: { en: 'Block Blast' },
  developer: 'Hungry Studio',
  genres: ['casual'],
  platforms: ['ios', 'android'],
  rank: { s: {}, f: { us: { ios: { o: 0, v: [1, 1, 1, 1, 1] } } } },
};
setEdition('en');
const freeOv = describeGame(freeOnlyGame, meta, 'us');
const freeDesc = describeGameMeta(freeOnlyGame, meta, 'us', freeOv, t('head.daily_records_and_analysis_of'));
assert.ok(freeDesc.includes('App Store and Google Play rank history'), `free-only meta includes rank tail: ${freeDesc}`);
assert.ok(width(freeDesc) <= MAX_WIDTH, `free-only meta fits budget: ${width(freeDesc)}`);

console.log('game seo meta ok: title short fallbacks + 5-edition meta descriptions');
