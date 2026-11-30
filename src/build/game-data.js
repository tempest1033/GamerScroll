'use strict';

/**
 * Build-time extraction of the compact per-game rank data consumed by
 * src/templates/helpers/game-rank-summary.js (see that file for the shape).
 * Needs the rank statistics (src/rank/stats.js), so it is never part of the Workers bundle.
 */

const fs = require('fs');
const path = require('path');

const STORES = ['ios', 'android'];

const idFor = (appIds, store, country) => appIds[`${store}_${country}`] || appIds[store];

// The game's app on a country's chart: the country's own slot or the base ID; a game recorded only under another
// country's slot (one app sold in several countries) is the app of those that charts here.
function chartIdFor(S, appIds, store, country, seriesOf = S.seriesOf) {
  const own = idFor(appIds, store, country);
  if (own) return own;
  const others = Object.entries(appIds).filter(([key]) => key.startsWith(`${store}_`)).map(([, id]) => id);
  return others.find((id) => seriesOf(country, store, id).some((r) => r != null)) || null;
}

// {o, v}: first..last charted day only, so games with a short chart history stay tiny
function trim(series) {
  const first = series.findIndex((x) => x != null);
  if (first < 0) return null;
  let end = series.length;
  while (series[end - 1] == null) end--;
  return { o: first, v: series.slice(first, end) };
}

// Daily rank series per country and store ({country: {store: {o, v}}}); {} without app IDs.
// seriesOf: S.seriesOf (grossing chart, the default) or S.freeSeriesOf (free chart).
function rankSeries(S, appIds, seriesOf = S.seriesOf) {
  const s = {};
  if (!appIds) return s;
  for (const country of Object.keys(S.COUNTRIES)) {
    for (const store of STORES) {
      const id = chartIdFor(S, appIds, store, country, seriesOf);
      if (!id) continue;
      const series = trim(seriesOf(country, store, id));
      if (series) (s[country] = s[country] || {})[store] = series;
    }
  }
  return s;
}

// null without any App Store / Google Play ID; regional slots (ios_jp, android_tw, ...) count like the base ones.
function collectRankData(S, appIds) {
  if (!appIds || !Object.keys(appIds).some((key) => STORES.includes(key.split('_')[0]))) return null;
  const h = {};
  for (const country of Object.keys(S.COUNTRIES)) {
    for (const store of STORES) {
      const id = chartIdFor(S, appIds, store, country);
      if (!id) continue;
      const hourly = S.hourlyRanks(store, country, id);
      if (hourly && hourly.some((x) => x.rank != null)) (h[country] = h[country] || {})[store] = hourly.map((x) => [x.time, x.rank]);
    }
  }
  return { s: rankSeries(S, appIds), f: rankSeries(S, appIds, S.freeSeriesOf), h };
}

const normalizeName = (name) => name.toLowerCase().trim().replace(/\s+/g, ' ');

// Steam most-played / top-sellers lists of the newest history day that has any.
function loadLatestSteam(historyDir) {
  const files = fs.readdirSync(historyDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse();
  for (const file of files) {
    let steam;
    try { steam = JSON.parse(fs.readFileSync(path.join(historyDir, file), 'utf8').replace(/^\uFEFF/, '')).steam; } catch { continue; }
    if (steam) return { mostPlayed: steam.mostPlayed || [], topSellers: steam.topSellers || [] };
  }
  return { mostPlayed: [], topSellers: [] };
}

function steamLists(latest) {
  const byId = (items) => new Map(items.filter((i) => i.appid).map((i) => [String(i.appid), i]));
  const byName = (items) => new Map(items.filter((i) => i.name).map((i) => [normalizeName(i.name), i]));
  return { mpById: byId(latest.mostPlayed), mpByName: byName(latest.mostPlayed), tsById: byId(latest.topSellers), tsByName: byName(latest.topSellers) };
}

// The game's entries in the Steam lists: by Steam app ID, else by name or alias.
function steamMatch(g, lists) {
  const steamId = steamIdOf(g);
  const names =[g.key, ...(g.aliases || [])].map(normalizeName);
  const pick = (idMap, nameMap) => (steamId && idMap.get(String(steamId))) || names.map((n) => nameMap.get(n)).find(Boolean) || null;
  return { mp: pick(lists.mpById, lists.mpByName), ts: pick(lists.tsById, lists.tsByName) };
}

const steamIdOf = (g) => { const appIds = g.appIds || {}; const id = appIds['steam:global'] || appIds.steam; return id ? String(id) : null; };

// Steam app ID → slug of the game page that carries the app's Steam record, for every app in `pageIds` (steam-stats pageApps)
// that a game record names. Slugs resolve as in scripts/generate-game-pages.js: the first game with a slug owns its page.
function steamPageSlugs(games, pageIds) {
  const taken = new Set();
  const out = new Map();
  for (const g of games) {
    const slug = g.slug || createSlug(g.key, g.appIds);
    if (taken.has(slug)) continue;
    taken.add(slug);
    const id = steamIdOf(g);
    if (id && pageIds.has(id) && !out.has(id)) out.set(id, slug);
  }
  return out;
}

// Whether the game is on any tracked chart in the latest data: the daily revenue or free chart of any country and store, or a Steam list.
function chartingNow(S, g, lists) {
  const { mp, ts } = steamMatch(g, lists);
  if (mp || ts) return true;
  if (!g.appIds) return false;
  for (const country of Object.keys(S.COUNTRIES)) {
    for (const store of STORES) {
      const id = idFor(g.appIds, store, country);
      if (id && (S.rankOf(S.today, country, store, id) != null || S.freeRankOf(S.today, country, store, id) != null)) return true;
    }
  }
  return false;
}

// Shared by every game: the chart days, archived hourly day, built months and single-store markets.
function summaryMeta(S) {
  return {
    days: S.days.map((d) => d.date),
    hourlyDate: S.hourly ? S.hourly.date : '',
    builtMonthsByEdition: Object.fromEntries(require('../i18n').EDITIONS.map((e) => [e.code, S.builtMonthsFor(e.country)])),
    singleStoreCountries: Array.isArray(S.singleStoreCountries) ? S.singleStoreCountries : [],
  };
}

// Sitemap <lastmod> of a game: its newest data date. A game that is charting but has no dated series (e.g. only on the free-popularity
// chart or a Steam list) is in the latest chart day's data. null when there is nothing truthful to say.
function gameLastmod(dataDates, charting, latestChartDay) {
  const dates = dataDates.filter(Boolean).sort();
  if (dates.length) return dates[dates.length - 1];
  return charting ? latestChartDay : null;
}

function createSlug(name, appIds = null) {
  if (appIds) {
    if (appIds.android) return String(appIds.android).toLowerCase().replace(/\./g, '-');
    if (appIds.ios && String(appIds.ios).startsWith('com.')) return String(appIds.ios).toLowerCase().replace(/\./g, '-');
  }
  let slug = name.toLowerCase().replace(/[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/g, '')
    .replace(/[^a-z0-9가-힣]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  if (slug.length < 2) {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = (((hash << 5) - hash) + name.charCodeAt(i)) & 0xffffffff;
    slug = 'game-' + Math.abs(hash).toString(36);
  }
  return slug;
}
module.exports = { gameLastmod, collectRankData, rankSeries, summaryMeta, idFor, createSlug, loadLatestSteam, steamLists, steamMatch, chartingNow, steamIdOf, steamPageSlugs };
