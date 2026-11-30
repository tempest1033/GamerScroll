'use strict';
const { t: tt } = require('../i18n');
/**
 * 순위 통계 데이터 계층
 * history/*.json(일별 매출 순위) + data/games.json 을 한 번 읽어 순위 허브·월간·글로벌·역대·게임 요약에
 * 필요한 집계 함수를 제공한다. mockups/build.js 의 데이터 부분을 사이트용으로 옮긴 것.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
// Labels are resolved at read time so the cached statistics can serve every edition.
const labelMap = (entries) => Object.defineProperties({}, Object.fromEntries(entries.map(([code, key]) => [code, { enumerable: true, get: () => tt(key) }])));
const COUNTRIES = labelMap([['kr', 'stats.korea'], ['jp', 'stats.japan'], ['us', 'stats.united_states'], ['cn', 'stats.china'], ['tw', 'stats.taiwan']]);
const STORES = labelMap([['ios', 'stats.app_store'], ['android', 'stats.google_play']]);
const { currentEdition, formatDateTime, formatTime } = require('../i18n');

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
// A name without its glosses in Latin script ("雀魂麻将(MahjongSoul)" → "雀魂麻将").
const withoutLatinGloss = (name) => name.replace(/\s*[(（][^()（）]*[)）]/g, (gloss) => (CJK.test(gloss) ? gloss : '')).trim() || name;
const nums = (arr) => arr.filter((x) => x != null);
const min = (arr) => (nums(arr).length ? Math.min(...nums(arr)) : null);
const avg = (arr) => (nums(arr).length ? nums(arr).reduce((x, y) => x + y, 0) / nums(arr).length : null);
const std = (arr) => { const v = nums(arr); if (v.length < 2) return null; const m = avg(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length); };
const fmt1 = (n) => (n == null || Number.isNaN(n) ? '-' : Number(n).toFixed(1));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// 개발사 이름 정규화 (스토어·games.json 표기 차이 흡수): 법인 접미어 제거, 기호 제거, 소문자
const pubKey = (name) => String(name || '').toLowerCase().replace(/\b(corp|corporation|co|ltd|inc|pte|limited|company|llc|gmbh|sa|ag)\b\.?/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// 수집 시각은 KST 로 고정 표기 (CI 는 UTC)
const tsText = (ts) => formatDateTime(ts);
const tsTime = (ts) => formatTime(ts);

const MONTH_PAGE_MIN_DAYS = 7;
let cached = null;

const { HANGUL, KANA, KANA_LETTER, CJK, HAN, fitsEdition, ownLanguage, toSimplified } = require('./name-script');
const { keyLatinName } = require('../build/game-slug');

function loadRankStats(options = {}) {
  if (cached && !options.force) return cached;
  const historyDir = options.historyDir || path.join(ROOT, 'history');
  const gamesPath = options.gamesPath || path.join(ROOT, 'data', 'games.json');

  // ---------- 게임 사전 ----------
  const gamesObj = readJson(gamesPath).games || {};
  const games = Object.entries(gamesObj).map(([key, g]) => ({ key, ...g }));
  const byApp = new Map();
  const bySlug = new Map();
  const byTitle = new Map(); // 초기 포맷(앱 ID 없음) 행을 제목으로 게임에 연결
  for (const g of games) {
    if (g.slug) bySlug.set(g.slug, g);
    for (const old of g.legacySlugs || []) if (!bySlug.has(old)) bySlug.set(old, g);
    for (const t of [g.key, ...(g.aliases || [])]) if (!g.disableTitleFallback && t && !byTitle.has(t)) byTitle.set(t, g);
    if (!g.appIds) continue;
    if (g.appIds.ios) byApp.set('ios:' + g.appIds.ios, g);
    if (g.appIds.android) byApp.set('android:' + g.appIds.android, g);
    for (const c of Object.keys(COUNTRIES)) {
      if (g.appIds[`ios_${c}`]) byApp.set('ios:' + g.appIds[`ios_${c}`], g);
      if (g.appIds[`android_${c}`]) byApp.set('android:' + g.appIds[`android_${c}`], g);
    }
  }
  const taxonomy = require('./genres').loadGenres();
  const isSub = g => taxonomy.matches(g, 'subculture');

  // ---------- 일별 이력 ----------
  const files = fs.existsSync(historyDir) ? fs.readdirSync(historyDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort() : [];
  const days = [];
  for (const f of files) {
    try {
      const h = readJson(path.join(historyDir, f));
      const g = h.rankings && h.rankings.grossing;
      if (!g) continue;
      const parse = (chart) => {
        const idx = {}; const rows = {};
        for (const c of Object.keys(COUNTRIES)) {
          idx[c] = {}; rows[c] = {};
          for (const s of Object.keys(STORES)) {
            const arr = ((chart && chart[c] && chart[c][s]) || []).map((r) => {
              // 2025-12 초기 포맷: appId 가 비어 있고 제목만 있음 → games.json 으로 ID·아이콘·개발사 보강
              if (!r || r.appId || !r.title) return r;
              const gm = byTitle.get(r.title);
              return gm && gm.appIds && gm.appIds[s] ? { ...r, appId: String(gm.appIds[s]), icon: r.icon || gm.icon, developer: r.developer || gm.developer } : r;
            });
            const m = new Map();
            arr.forEach((r, i) => { if (r && r.appId) m.set(String(r.appId), i + 1); });
            idx[c][s] = m; rows[c][s] = arr;
          }
        }
        return { idx, rows };
      };
      const gr = parse(g);
      const fr = parse(h.rankings.free);
      // idx/rows = 매출(grossing), idxFree/rowsFree = 인기(무료)
      days.push({ date: f.slice(0, 10), ts: h.timestamp, idx: gr.idx, rows: gr.rows, idxFree: fr.idx, rowsFree: fr.rows });
    } catch {}
  }
  if (days.length < 2) throw new Error(tt('stats.ranking_statistics_cannot_be_built'));
  const today = days[days.length - 1];
  const yday = days[days.length - 2];
  const rankOf = (d, c, s, appId) => (d && appId ? d.idx[c][s].get(String(appId)) : undefined) ?? null;
  const seriesOf = (c, s, appId) => days.map((d) => rankOf(d, c, s, appId));
  // 인기(무료) 차트
  const freeRankOf = (d, c, s, appId) => (d && appId ? d.idxFree[c][s].get(String(appId)) : undefined) ?? null;
  const freeSeriesOf = (c, s, appId) => days.map((d) => freeRankOf(d, c, s, appId));
  const gameOf = (s, r) => (r ? byApp.get(s + ':' + r.appId) : undefined);
  const keyOf = (s, r) => { const g = gameOf(s, r); return g ? g.slug || g.key : s + ':' + r.appId; };
  // Edition-local game name: names[edition] → title of the game's row in the edition's home-country chart → DB name.
  const homeTitles = new Map();
  const homeTitleOf = (g, country) => {
    if (!homeTitles.has(country)) {
      const titles = new Map();
      for (const s of Object.keys(STORES)) {
        for (const r of (today.rows[country] && today.rows[country][s]) || []) {
          const gm = r && r.title ? gameOf(s, r) : null;
          if (gm && !titles.has(gm)) titles.set(gm, r.title);
        }
      }
      homeTitles.set(country, titles);
    }
    return homeTitles.get(country).get(g) || null;
  };
  // Store titles of games without a localized version come back in the original script (Hangul, kana, Simplified Chinese),
  // so a candidate is usable in an edition only when its script belongs there. Order of preference: the market's own store
  // name → an alias or the DB key verifiably in the edition's own language (name-script.js ownLanguage) → on zh-cn and zh-tw, a
  // Chinese name in either script (on zh-tw before a Latin store name) → English store name → another
  // edition's Latin name → an alias in the edition's script or Latin → the DB key
  // without its " (developer)" disambiguator → the Latin name written in that key ("Name (다른 문자 이름)"), for the
  // editions the key's own script does not belong in. When nothing fits, the first candidate stands (no localized name exists).
  const displayName = (g, fallback) => {
    if (!g) return fallback;
    const edition = currentEdition();
    const code = edition.code;
    const names = g.names || {};
    const notJa = (n) => !(code === 'zh-tw' && names.ja && n === names.ja && n !== names['zh-tw'] && n !== names['zh-cn'] && n !== names.ko);
    const nativeAlias = (g.aliases || []).find((a) => notJa(a) && (code === 'ja' ? KANA.test(a) : code.startsWith('zh') ? /[\u3400-\u9FFF]/.test(a) && !(code === 'zh-cn' ? KANA_LETTER : KANA).test(a) && !HANGUL.test(a) : code === 'ko' && HANGUL.test(a)) && fitsEdition(a, code));
    const latin = (x) => x && !CJK.test(x);
    const developerSuffix = g.developer ? ` (${g.developer})` : null;
    const key = developerSuffix && g.key.endsWith(developerSuffix) ? g.key.slice(0, -developerSuffix.length) : g.key;
    // The Chinese editions read a Chinese name in either script before an English one (zh-cn shows it converted). zh-tw reads
    // one before a Latin store name too, and a Simplified one (without a Latin gloss) where it has no Traditional one.
    const chineseNames = code.startsWith('zh') ? [names['zh-tw'], names['zh-cn'], ...(g.aliases || []), key].filter((n) => n && notJa(n) && HAN.test(n) && !KANA_LETTER.test(n) && !HANGUL.test(n)) : [];
    const chinese = chineseNames.find((n) => fitsEdition(n, code));
    const simplified = code === 'zh-tw' && !chinese && chineseNames.length ? withoutLatinGloss(chineseNames[0]) : null;
    const store = [names[code], homeTitleOf(g, edition.country)];
    const own = [...(g.aliases || []), key].find((a) => notJa(a) && ownLanguage(a, code));
    const candidates = [
      ...(code === 'zh-tw' ? [...store.filter((n) => n && CJK.test(n)), own, chinese, simplified] : []),
      ...store, own, chinese, names.en,
      Object.values(names).find(latin), nativeAlias, (g.aliases || []).find(latin), key, keyLatinName(g.key, g.developer),
    ].filter(Boolean);
    const chosen = candidates.find((c) => fitsEdition(c, code) || c === simplified) || candidates[0];
    // The Simplified edition never shows a Traditional or mixed-form Chinese name: the chosen one is converted.
    return code === 'zh-cn' && HAN.test(chosen) && fitsEdition(chosen, code) ? toSimplified(chosen) : chosen;
  };
  const nameOf = (s, r) => { const g = gameOf(s, r); return g ? displayName(g) : r.title; };
  const months = [...new Set(days.map((d) => d.date.slice(0, 7)))];
  const daysIn = (mo) => days.filter((d) => d.date.startsWith(mo));
  // 최신 "완성" 월: 15일 이상 집계된 마지막 달 (월초에는 전월)
  const fullMonths = months.filter((mo) => daysIn(mo).length >= 15);
  // Months that get a /rankings/monthly/<month>/ page; every link to a monthly page must use this list.
  const builtMonths = months.filter((mo) => daysIn(mo).length >= MONTH_PAGE_MIN_DAYS);
  // Built months of one market: its monthly page needs ranked games in that month.
  const builtMonthsFor = (country) => builtMonths.filter((mo) => { const ms = monthStats(mo, country); return ms && ms.list.length > 0; });
  const latestMonth = fullMonths[fullMonths.length - 1] || builtMonths[builtMonths.length - 1] || months[months.length - 1];

  // ---------- 시간별 순위 (가장 최근 날) ----------
  // 오늘·어제는 아직 CSV(snapshots/rankings)로만 있고 압축 아카이브는 며칠 뒤에 생긴다: CSV 가 있는 날은 CSV 에서 읽는다.
  // 선 하나를 그리려면 수집 시각이 둘은 있어야 하므로, 그날 첫 수집만 있는 동안은 전날을 보여 준다.
  let hourly = null;
  try {
    const arch = require(path.join(ROOT, 'scripts', 'lib', 'snapshot-archive.js'));
    const csvDays = new Set(arch.listCsvDays());
    const readHourly = (date) => (csvDays.has(date) ? arch.buildDay(date).archive : arch.readDay(date));
    const times = (data) => Math.max(0, ...Object.values(data.lists).map((list) => list.times.length));
    for (const date of [...new Set([...csvDays, ...arch.listArchivedDays()])].sort().reverse()) {
      const data = readHourly(date);
      if (times(data) >= 2) { hourly = { date, data }; break; }
    }
  } catch {}
  function hourlyRanks(store, country, appId) {
    if (!hourly || !appId) return null;
    const archiveStore = store === 'android' ? 'aos' : store;
    const list = hourly.data.lists[`${archiveStore}_${country}_grossing`];
    if (!list) return null;
    const idxs = new Set(); hourly.data.ids.forEach((id, i) => { if (String(id) === String(appId)) idxs.add(i); });
    if (!idxs.size) return null;
    return list.times.map((time, t) => { const arr = list.ranks[t] || []; const r = arr.findIndex((x) => idxs.has(x)); return { time, rank: r >= 0 ? r + 1 : null }; });
  }

  // ---------- 공용 집계 ----------
  function allTimeBest(c, s, appId, until = days.length - 1) {
    let b = null;
    for (let i = 0; i <= until; i++) { const r = rankOf(days[i], c, s, appId); if (r != null && (b == null || r < b)) b = r; }
    return b;
  }
  function daysOnChart(c, s, appId) { let n = 0; for (const d of days) if (rankOf(d, c, s, appId) != null) n++; return n; }
  function streakAtOne(c, s, appId) { let n = 0; for (let i = days.length - 1; i >= 0; i--) { if (rankOf(days[i], c, s, appId) === 1) n++; else break; } return n; }
  function freeStreakAtOne(c, s, appId) { let n = 0; for (let i = days.length - 1; i >= 0; i--) { if (freeRankOf(days[i], c, s, appId) === 1) n++; else break; } return n; }
  function firstSeen(c, s, appId) { for (const d of days) if (rankOf(d, c, s, appId) != null) return d.date; return null; }
  // 게임 단위 첫 등장일: 같은 게임의 다른 스토어 기록까지 본다 (한 스토어에서만 늦게 잡힌 오래된 게임을 신작으로 오판하지 않도록)
  function gameFirstSeen(c, s, r) {
    const g = gameOf(s, r);
    const ids = [[s, r.appId], ...Object.keys(STORES).filter((o) => o !== s && g && g.appIds).map((o) => [o, g.appIds[`${o}_${c}`] || g.appIds[o]]).filter(([, id]) => id)];
    return ids.map(([st, id]) => firstSeen(c, st, id)).filter(Boolean).sort()[0] || null;
  }

  // 급등·급락·신규·역대 최고 경신 (전일 대비). chart='free' 면 인기 차트 기준 (역대 최고 경신은 매출만)
  function movers(country, s, chart = 'grossing') {
    const rows = chart === 'free' ? today.rowsFree : today.rows;
    const ydayRows = (chart === 'free' ? yday.rowsFree : yday.rows)[country][s] || [];
    const rk = chart === 'free' ? freeRankOf : rankOf;
    const list = rows[country][s].slice(0, 200).map((r, i) => ({ r, rank: i + 1, prev: rk(yday, country, s, r.appId) }));
    const up = list.filter((x) => x.prev != null && x.prev - x.rank >= 5 && x.rank <= 100).sort((a, b) => (b.prev - b.rank) - (a.prev - a.rank)).slice(0, 3);
    const down = list.filter((x) => x.prev != null && x.rank - x.prev >= 5 && x.prev <= 100).sort((a, b) => (b.rank - b.prev) - (a.rank - a.prev)).slice(0, 3);
    const ydayTop200 = new Set(ydayRows.slice(0, 200).filter((r) => r && r.appId).map((r) => String(r.appId)));
    const freshAll = list.filter((x) => !x.r || !x.r.appId || !ydayTop200.has(String(x.r.appId)));
    const fresh = freshAll.filter((x) => x.rank <= 100).slice(0, 3);
    const record = chart === 'free' ? [] : list.filter((x) => { const b = allTimeBest(country, s, x.r.appId, days.length - 2); return x.rank <= 100 && b != null && x.rank < b && daysOnChart(country, s, x.r.appId) > 7; }).slice(0, 3);
    return { up, down, fresh, freshCount: freshAll.length, freshTop: freshAll[0] || null, record };
  }

  // 신작 성적표: 최근 45일 내 첫 진입
  function debutRows(country, s = 'ios') {
    if (days.length < 8) return [];
    const cutoff = new Date(days[7].date);
    return today.rows[country][s].slice(0, 200).map((r) => {
      if (!r || !r.appId) return null;
      const seen = gameFirstSeen(country, s, r);
      if (!seen || new Date(seen) < cutoff) return null;
      const age = Math.round((new Date(today.date) - new Date(seen)) / 864e5);
      if (age > 45) return null;
      const debut = rankOf(days.find((d) => d.date === seen), country, s, r.appId);
      const series = seriesOf(country, s, r.appId);
      const best = min(series);
      return { r, seen, age, debut, best, cur: rankOf(today, country, s, r.appId), peakDay: days[series.indexOf(best)].date };
    }).filter(Boolean).sort((a, b) => a.cur - b.cur).slice(0, 8);
  }

  // 월간 통합: 두 스토어 일 평균 순위 합산 (차트 밖은 201위)
  function monthStats(month, country) {
    const md = daysIn(month);
    if (!md.length) return null;
    const acc = new Map();
    for (const d of md) for (const s of Object.keys(STORES)) d.rows[country][s].forEach((r, i) => {
      if (!r || !r.appId) return;
      const key = keyOf(s, r);
      let a = acc.get(key);
      if (!a) { a = { key, ios: [], android: [], row: r, store: s, game: gameOf(s, r), best: 999, ones: 0 }; acc.set(key, a); }
      a[s].push(i + 1); a.best = Math.min(a.best, i + 1); if (i === 0) a.ones++;
    });
    const n = md.length;
    const list = [...acc.values()];
    for (const a of list) {
      const pad = (arr) => (arr.reduce((x, y) => x + y, 0) + (n - arr.length) * 201) / n;
      a.score = (pad(a.ios) + pad(a.android)) / 2;
      a.days = Math.max(a.ios.length, a.android.length);
      a.vol = std(a.ios.length >= a.android.length ? a.ios : a.android);
    }
    list.sort((x, y) => x.score - y.score);
    list.forEach((a, i) => (a.rank = i + 1));
    return { list, n, month };
  }
  const monthlyAvg = (country, appId, s) => months.map((mo) => avg(daysIn(mo).map((d) => rankOf(d, country, s, appId))));

  // 글로벌 차트 지수: 중국 Android를 제외한 9개 차트의 TOP 200.
  function aggregateGlobal(d) {
    const m = new Map();
    for (const c of Object.keys(COUNTRIES)) for (const s of Object.keys(STORES)) {
      if (c === 'cn' && s === 'android') continue;
      d.rows[c][s].slice(0, 200).forEach((r, i) => {
      if (!r || !r.appId) return;
      const k = keyOf(s, r);
      let a = m.get(k);
      if (!a) { a = { key: k, row: r, store: s, game: gameOf(s, r), pts: 0, ranks: {}, countries: new Set() }; m.set(k, a); }
      if (a.ranks[`${c}_${s}`] != null) return;
      a.pts += 200 - i; a.ranks[`${c}_${s}`] = i + 1; a.countries.add(c);
    });
    }
    const list = [...m.values()].sort((x, y) => y.pts - x.pts);
    list.forEach((a, i) => (a.rank = i + 1));
    return { map: m, list };
  }

  // 역대 기록 (한 나라 · 앱스토어)
  function allTimeStats(country, s = 'ios') {
    const stat = new Map();
    const get = (r) => { let a = stat.get(String(r.appId)); if (!a) { a = { row: r, ones: 0, days: 0, pts: 0, streak: 0, bestStreak: 0, bestStreakEnd: null, debut: null, debutDay: null, bestJump: 0, bestJumpDay: null, ranks: [] }; stat.set(String(r.appId), a); } return a; };
    days.forEach((d, di) => {
      const seenToday = new Set();
      d.rows[country][s].forEach((r, i) => {
        if (!r || !r.appId) return;
        const a = get(r); const rank = i + 1; seenToday.add(String(r.appId));
        if (r.icon && !a.row.icon) a.row = r;
        a.days++; a.pts += 201 - rank; a.ranks.push(rank);
        if (di > 0 && a.debut == null && rankOf(days[di - 1], country, s, r.appId) == null && di >= 7) { a.debut = rank; a.debutDay = d.date; }
        if (rank === 1) { a.streak++; if (a.streak > a.bestStreak) { a.bestStreak = a.streak; a.bestStreakEnd = d.date; } a.ones++; }
        const p = di > 0 ? rankOf(days[di - 1], country, s, r.appId) : null;
        if (p != null && p - rank > a.bestJump) { a.bestJump = p - rank; a.bestJumpDay = d.date; a.bestJumpFrom = p; a.bestJumpTo = rank; }
      });
      for (const a of stat.values()) if (!seenToday.has(String(a.row.appId))) a.streak = 0;
    });
    const all = [...stat.values()];
    const crown = months.map((mo) => {
      const cnt = new Map();
      for (const d of daysIn(mo)) { const r = d.rows[country][s][0]; if (!r || !r.appId) continue; const k = String(r.appId); const e = cnt.get(k) || { row: r, n: 0 }; e.n++; if (r.icon && !e.row.icon) e.row = r; cnt.set(k, e); }
      const top = [...cnt.values()].sort((x, y) => y.n - x.n);
      return { mo, top: top[0], second: top[1], n: daysIn(mo).length };
    });
    return { all, crown };
  }

  const singleStoreCountries = Object.keys(COUNTRIES).filter((c) => !((today.rows[c] || {}).android || []).length);

  cached = {
    COUNTRIES, STORES, singleStoreCountries, games, byApp, bySlug, byTitle, isSub,
    days, today, yday, months, builtMonths, builtMonthsFor, latestMonth, daysIn, hourly, hourlyRanks,
    rankOf, seriesOf, freeRankOf, freeSeriesOf, gameOf, keyOf, nameOf, displayName,
    allTimeBest, daysOnChart, streakAtOne, freeStreakAtOne, firstSeen, gameFirstSeen,
    movers, debutRows, monthStats, monthlyAvg, aggregateGlobal, allTimeStats,
    util: { nums, min, avg, std, fmt1, esc, tsText, tsTime, pubKey },
  };
  return cached;
}

module.exports = { loadRankStats, COUNTRIES, STORES, util: { nums, min, avg, std, fmt1, esc, tsText, tsTime, pubKey } };
