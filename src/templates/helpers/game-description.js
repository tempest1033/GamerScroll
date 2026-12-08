'use strict';

/**
 * Short natural-language overview of a game page (2-4 sentences) derived from the per-game data
 * (docs/games-data/<slug>.json). Pure: runs in Node and in the Cloudflare Workers runtime.
 * Every sentence is skipped when its data is missing; wording varies with the actual values.
 */
const { t, has, formatDay, formatNumber, currentEdition } = require('../../i18n');
const { expand, pickCountry } = require('./game-rank-summary');
const { width, MAX_WIDTH } = require('./fit-description');

const COUNTRIES = ['kr', 'jp', 'us', 'cn', 'tw'];
const COUNTRY_KEYS = { kr: 'stats.korea', jp: 'stats.japan', us: 'stats.united_states', cn: 'stats.china', tw: 'stats.taiwan' };
const STORE_KEYS = { ios: 'stats.app_store', android: 'stats.google_play' };

const present = (a) => a.filter((x) => x != null);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const rankText = (n) => t('game.desc_rank', { n });

function peakAndTrend(rank, meta, home) {
  const days = meta.days, L = days.length;
  if (!rank || !L) return {};
  const baseCountry = pickCountry(rank, home, L);
  let best = null;
  for (const cc of [baseCountry, ...COUNTRIES.filter((c) => c !== baseCountry)]) {
    for (const store of ['ios', 'android']) {
      const s = expand(rank.s[cc] && rank.s[cc][store], L);
      const v = present(s);
      if (!v.length) continue;
      const m = Math.min(...v);
      if (!best || m < best.rank) best = { rank: m, country: cc, store, date: days[s.indexOf(m)], days: v.length };
    }
  }
  if (!best) return {};

  const ios = expand(rank.s[baseCountry] && rank.s[baseCountry].ios, L), android = expand(rank.s[baseCountry] && rank.s[baseCountry].android, L);
  const useIos = baseCountry === 'cn' || present(ios).length >= present(android).length;
  const base = useIos ? ios : android, store = useIos ? 'ios' : 'android';
  const basePresent = present(base);
  const basePeakRank = basePresent.length ? Math.min(...basePresent) : null;
  const baseBest = basePeakRank != null ? { rank: basePeakRank, date: days[base.indexOf(basePeakRank)] } : null;
  const cur = base[L - 1];
  const lastIdx = base.reduce((acc, x, i) => (x != null ? i : acc), -1);
  const week = present(base.slice(-7)), before = present(base.slice(-14, -7));
  let trend = null;
  if (week.length && before.length) {
    const now = mean(week), prev = mean(before);
    const delta = prev - now;
    const kind = Math.abs(delta) < Math.max(1, prev * 0.1) ? 'flat' : delta > 0 ? 'up' : 'down';
    trend = { kind, now: Math.round(now), prev: Math.round(prev) };
  }
  const marketsNow = COUNTRIES.filter((cc) => ['ios', 'android'].some((s) => {
    const e = rank.s[cc] && rank.s[cc][s];
    return e && expand(e, L)[L - 1] != null;
  }));
  return { best, baseBest, baseCountry, store, cur, trend, lastDate: lastIdx >= 0 ? days[lastIdx] : null, marketsNow };
}

function steamSummaryParts(steam = {}) {
  const parts = [];
  if (steam.rank > 0) parts.push(t('game.desc_steam_ccu', { rank: rankText(steam.rank) }));
  if (steam.salesRank > 0) parts.push(t('game.desc_steam_sales', { rank: rankText(steam.salesRank) }));
  if (steam.currentPlayers > 0) parts.push(t('game.desc_steam_players', { n: formatNumber(steam.currentPlayers) }));
  return parts;
}

// Returns the sentences (array of plain strings), possibly empty.
function describeGame(game, meta, home) {
  const name = (game.names && game.names[currentEdition().code]) || game.name;
  const out = [];
  const genres = (game.genres || []).filter((id) => has(`genre.${id}`)).slice(0, 2).map((id) => t(`genre.${id}`));
  const genre = genres.join(' / ');
  const dev = game.developer || '';
  if (genre && dev) out.push(t('game.desc_id_gd', { name, genre, dev }));
  else if (genre) out.push(t('game.desc_id_g', { name, genre }));
  else if (dev) out.push(t('game.desc_id_d', { name, dev }));

  const r = peakAndTrend(game.rank, meta, home);
  const storeName = (s) => t(STORE_KEYS[s]);
  if (r.best) {
    const p = { rank: rankText(r.best.rank), c: t(COUNTRY_KEYS[r.best.country]), store: storeName(r.best.store), date: formatDay(r.best.date), days: r.best.days };
    const atPeak = r.cur != null && r.cur === r.best.rank && r.best.country === r.baseCountry && r.best.store === r.store;
    if (atPeak) out.push(t('game.desc_peak_now', p));
    else out.push(t(r.best.rank === 1 ? 'game.desc_peak_top' : 'game.desc_peak', p));

    const c = t(COUNTRY_KEYS[r.baseCountry]);
    if (r.cur != null && !atPeak) {
      const tr = r.trend;
      out.push(t(tr ? `game.desc_cur_${tr.kind}` : 'game.desc_cur_none', { c, store: storeName(r.store), cur: rankText(r.cur), now: tr ? rankText(tr.now) : '', prev: tr ? rankText(tr.prev) : '' }));
    } else if (r.cur == null && r.lastDate) {
      out.push(t('game.desc_off', { c, store: storeName(r.store), date: formatDay(r.lastDate) }));
    }
  }

  const steam = game.steam || {};
  const history = (game.steamHistory || []).filter((h) => h && h.ccuRank > 0);
  if (!r.best && history.length) {
    const top = history.reduce((a, h) => (h.ccuRank < a.ccuRank ? h : a));
    out.push(t('game.desc_steam_peak', { rank: rankText(top.ccuRank), date: formatDay(top.date) }));
  }
  const parts = steamSummaryParts(steam);
  if (parts.length) out.push(t('game.desc_steam', { list: parts.join(t('game.desc_sep')) }));
  else if (r.marketsNow && r.marketsNow.length > 1) out.push(t('game.desc_markets', { n: r.marketsNow.length, list: r.marketsNow.map((cc) => t(COUNTRY_KEYS[cc])).join(t('game.desc_sep')) }));

  // A data value (e.g. "Co., Ltd.") may already end with the sentence's full stop: never print it twice.
  return out.slice(0, 4).map((s) => s.replace(/([.。])[.。]+$/, '$1'));
}

// Meta description: keep leading overview sentences when they fit with at least one data sentence;
// otherwise lead with compact rank/Steam data so SERP snippets never drop down to an identity-only stub.
function describeGameMeta(game, meta, home, overview, fallback) {
  const joiner = t('game.desc_join');
  if (overview.length >= 2) {
    const trimmed = trimDescription(overview, joiner, '');
    if (trimmed.length > overview[0].length) return trimmed;
  }

  const name = (game.names && game.names[currentEdition().code]) || game.name;
  const r = peakAndTrend(game.rank, meta, home);
  if (r.best) {
    const lead = r.cur != null && r.baseBest
      ? t('game.meta_rank_cur', { name, c: t(COUNTRY_KEYS[r.baseCountry]), store: t(STORE_KEYS[r.store]), cur: rankText(r.cur), rank: rankText(r.baseBest.rank), date: formatDay(r.baseBest.date) })
      : r.best.days > 1
      ? t('game.meta_rank_peak', { name, c: t(COUNTRY_KEYS[r.best.country]), store: t(STORE_KEYS[r.best.store]), rank: rankText(r.best.rank), date: formatDay(r.best.date), days: r.best.days })
      : t('game.meta_rank_peak_one', { name, c: t(COUNTRY_KEYS[r.best.country]), store: t(STORE_KEYS[r.best.store]), rank: rankText(r.best.rank), date: formatDay(r.best.date) });
    return trimDescription([lead, t('game.meta_tail_mobile')], joiner, fallback);
  }

  const parts = steamSummaryParts(game.steam || {});
  if (parts.length) {
    const lead = t('game.meta_steam_now', { name, list: parts.join(t('game.desc_sep')) });
    return trimDescription([lead, t('game.meta_tail_steam')], joiner, fallback);
  }

  const hasMobile = (game.platforms || []).some((p) => p === 'ios' || p === 'android');
  const tail = t(hasMobile ? 'game.meta_tail_mobile' : 'game.meta_tail_steam');
  if (overview.length) return trimDescription([overview[0], tail], joiner, fallback);
  return fallback;
}

// Meta description: the leading sentences that fit the width budget (helpers/fit-description.js). If the first sentence alone is
// over budget, `fallback` (a short complete sentence) replaces it; without one the first sentence stays whole.
function trimDescription(sentences, joiner, fallback) {
  let text = '';
  for (const s of sentences) {
    const next = text ? text + joiner + s : s;
    if (width(next) > MAX_WIDTH) {
      if (!text && fallback) text = fallback;
      break;
    }
    text = next;
  }
  return text || (sentences[0] || '');
}
// JSON-LD description: never cut with an ellipsis. Text that was cut becomes whole sentences (a first sentence over the limit stays whole;
// the meta description tag is trimmed separately by components/head.js).
function cleanDescription(text, sentences, joiner) {
  if (!/(…|\.\.\.)$/.test(text)) return text;
  const whole = sentences && sentences.length ? trimDescription(sentences, joiner) : '';
  if (whole) return whole;
  const body = text.replace(/(…|\.\.\.)$/, '').trimEnd();
  const cut = body.match(/^[\s\S]*[.!?。！？]/);
  return cut ? cut[0] : body;
}

module.exports = { describeGame, describeGameMeta, trimDescription, cleanDescription };
