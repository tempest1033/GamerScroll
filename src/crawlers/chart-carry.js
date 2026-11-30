'use strict';

// Chart keys, as in the collection summary and the CSV snapshot names: ios_kr_grossing, aos_tw_free, steam_mostplayed, steam_topsellers.
const STEAM_CHART_FIELDS = { steam_mostplayed: 'mostPlayed', steam_topsellers: 'topSellers' };
function chartKeyPath(key) {
  if (STEAM_CHART_FIELDS[key]) return { steam: STEAM_CHART_FIELDS[key] };
  const [label, country, cat] = key.split('_');
  return { cat, country, store: label === 'aos' ? 'android' : 'ios' };
}

// A chart a store did not return in this run (empty) keeps the previous run's list, so an empty chart is never published.
// → { <chart key>: when that list was last really collected }. generate-html-report.js keeps a carried chart out of the
// hour's snapshot and the day's record and counts it as missing; scripts/watchdog.mjs reports one carried for too long.
function carryForwardEmptyCharts(rankings, steam, previous) {
  const stale = {};
  const since = (key) => (previous.chartStale && previous.chartStale[key]) || previous.timestamp;
  for (const cat of ['grossing', 'free']) {
    for (const country of ['kr', 'jp', 'us', 'cn', 'tw']) {
      for (const [label, store] of [['ios', 'ios'], ['aos', 'android']]) {
        if (country === 'cn' && store === 'android') continue;
        const before = previous.rankings?.[cat]?.[country]?.[store];
        if (rankings[cat][country][store].length || !before?.length) continue;
        const key = `${label}_${country}_${cat}`;
        rankings[cat][country][store] = before;
        stale[key] = since(key);
      }
    }
  }
  for (const [key, field] of Object.entries(STEAM_CHART_FIELDS)) {
    if (steam[field].length || !previous.steam?.[field]?.length) continue;
    steam[field] = previous.steam[field];
    stale[key] = since(key);
  }
  return stale;
}

module.exports = { STEAM_CHART_FIELDS, chartKeyPath, carryForwardEmptyCharts };
