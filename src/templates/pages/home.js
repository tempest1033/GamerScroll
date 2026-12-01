'use strict';
const { t: tt } = require('../../i18n');
/**
 * 홈 (/) — 오늘의 게임 순위.
 * 플랫폼별 1위 띠 → 일간 순위(스토어 탭·국가 버튼 + 선택한 게임 상세) → 오늘의 변동 → 주간 상승세 → 월간 분석.
 * 순위가 먼저 보이도록 긴 설명 문장은 두지 않는다 (2026-09-28).
 * 순위 표 전체는 /rankings/ 와 /steam/ 이 소유하고, 여기서는 TOP 10 · TOP 5 조각과 이동 링크만 둔다.
 * 스타일은 78-home.css(hm-*). 월간 분석 카드만 .rk-* 공용 규칙을 쓴다.
 */
const { wrapWithLayout, AD_SLOTS, generateHomeAdPairSlot } = require('../layout');
const { listLink } = require('../components/list-actions');
const { loadRankStats, STORES, COUNTRIES, util } = require('../../rank/stats');
const { clientTranslator, currentEdition, formatDay, formatYearMonth, editionHasPage } = require('../../i18n');
const { loadSteamStats } = require('../../rank/steam-stats');
const { makeCtx, countryHref, homeCountry, orderedCountries, metricsHref } = require('./rank-hub');
const { steamHref } = require('./steam-hub');

const siteBaseUrl = 'https://gamerscroll.com';
const { esc, tsText, tsTime, avg, fmt1 } = util;
const fmt = (n) => Math.round(n || 0).toLocaleString(currentEdition().intl);
const rankCell = (rank) => `<td class="rk-rank ${rank <= 3 ? 'top' : ''}">${rank}</td>`;
const EMPTY = tt('home.no_data');
// Store colour tokens (--store-aos / --store-ios, 02-shell-v2.css).
const STORE_KEY = { android: 'aos', ios: 'ios' };

// 전일 대비: 오르면 빨강 ▲, 내리면 회색 ▼, 같으면 –, 전일 차트 밖이면 NEW.
function mark(rank, prev) {
  if (prev == null) return '<span class="hm-chg new">NEW</span>';
  const d = prev - rank;
  if (d > 0) return `<span class="hm-chg up">▲${d}</span>`;
  return `<span class="hm-chg">${d < 0 ? `▼${-d}` : '–'}</span>`;
}

// 순위 스파크라인 (1위가 위). 차트 밖(null)은 선을 끊는다.
function spark(series) {
  const present = series.filter((v) => v != null);
  if (present.length < 2) return '<span class="hm-spark"></span>';
  const w = 72; const h = 22;
  const lo = Math.min(...present); const hi = Math.max(...present);
  const x = (i) => 1 + (i / (series.length - 1)) * (w - 2);
  const y = (v) => (hi === lo ? h / 2 : 2 + ((v - lo) / (hi - lo)) * (h - 4));
  let d = ''; let open = false;
  series.forEach((v, i) => { if (v == null) { open = false; return; } d += `${open ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`; open = true; });
  return `<svg class="hm-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
}

// 상세 칸의 최근 30일 차트: 순위는 로그 눈금(1위가 위), 동접은 0부터. 선 끝에 마지막 값을 적는다.
// panelHtml 과 함께 브라우저에 소스 그대로 넣으므로 esc · fmt · tt · currentEdition 밖의 이름을 쓰지 않는다.
function dpChart(series, dates, ranked) {
  const W = 360; const H = 150; const L = 40; const R = 46; const T = 10; const B = 24;
  const all = [];
  series.forEach((se) => se.values.forEach((v) => { if (v != null) all.push(v); }));
  if (all.length < 2) return tt('home.not_enough_records_to_show');
  const top = Math.max(...all);
  let max; let ticks; let Y;
  if (ranked) {
    max = [5, 10, 20, 50, 100, 200].find((v) => v >= top) || 200;
    ticks = [1, 5, 10, 20, 50, 100, 200].filter((t) => t <= max);
    Y = (v) => T + (Math.log(v) / Math.log(max)) * (H - T - B);
  } else {
    const e = Math.pow(10, Math.floor(Math.log10(top)));
    max = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((f) => f * e).find((v) => v >= top);
    ticks = [0, max / 2, max];
    Y = (v) => T + (1 - v / max) * (H - T - B);
  }
  const label = (v) => (ranked ? tt('home.axis_rank', { t: v }) : v >= 10000 ? tt('home.0k', { p0: Math.round(v / 10000) }) : fmt(v));
  const n = dates.length;
  const X = (i) => L + (i / Math.max(1, n - 1)) * (W - L - R);
  const day = (i) => new Intl.DateTimeFormat(currentEdition().intl, { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${dates[i]}T00:00:00Z`));
  let s = '';
  ticks.forEach((t) => { const y = Y(t); s += `<line class="g" x1="${L}" x2="${W - R}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/><text x="${L - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${label(t)}</text>`; });
  [0, Math.round((n - 1) / 2), n - 1].forEach((i, k) => { s += `<text x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="${k === 0 ? 'start' : k === 2 ? 'end' : 'middle'}">${day(i)}</text>`; });
  const ends = [];
  series.forEach((se) => {
    let d = ''; let open = false; let last = -1;
    se.values.forEach((v, i) => { if (v == null) { open = false; return; } d += `${open ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`; open = true; last = i; });
    if (!d) return;
    s += `<path d="${d}" style="fill:none;stroke:${se.color};stroke-width:2;stroke-linejoin:round;stroke-linecap:round"/><circle cx="${X(last).toFixed(1)}" cy="${Y(se.values[last]).toFixed(1)}" r="3.5" style="fill:${se.color};stroke:#fff;stroke-width:1.5"/>`;
    ends.push({ x: X(last), y: Y(se.values[last]), v: se.values[last], color: se.color });
  });
  // 끝 값 글자가 겹치지 않게 아래로 민다.
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
  ends.forEach((e) => { s += `<text class="e" x="${(e.x + 8).toFixed(1)}" y="${(e.y + 4).toFixed(1)}" style="fill:${e.color}">${label(e.v)}</text>`; });
  return `<svg class="hm-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(tt('home.last_days_trend', { length: n, p1: ranked ? tt('layout.rankings') : tt('home.concurrent_players') }))}">${s}</svg>`;
}

// 선택한 게임 상세 칸. 첫 화면(서버)과 선택 변경(브라우저)이 같은 함수를 쓴다.
// Links: href = the game's rank history (Steam record page for Steam games), metrics = its metrics page in this edition.
// A game without a page links to its country's TOP 200 list (list, country) instead.
function panelHtml(e, dates) {
  const rankUnit = tt('chart.rank_unit');
  const players = tt('home.players');
  const off = `<span class="hm-dp-off">${tt('home.dp_off_chart')}</span>`;
  const stat = (rows) => `<dl class="hm-dp-st">${rows.map((r) => `<div><dt>${r[0]}</dt><dd>${r[1]}</dd></div>`).join('')}</dl>`;
  const title = `<img src="${esc(e.icon)}" alt=""${e.steam ? ' class="wide" width="120" height="45"' : ' width="56" height="56"'}><span><b data-name>${esc(e.name)}</b><span data-name>${esc(e.developer)}</span></span>`;
  const head = `<div class="hm-dp-hd">${e.href ? `<a class="hm-dp-title" href="${esc(e.href)}">${title}</a>` : `<div class="hm-dp-title">${title}</div>`}<button type="button" class="hm-dp-back" data-hm-back><span aria-hidden="true">↑</span> ${tt('home.back_to_list')}</button></div>`;
  let cells; let legend = ''; let series;
  if (e.steam) {
    cells = `<div class="hm-dp-store"><span class="hm-dp-lab">${tt('home.steam_concurrent_players_2')}</span><span class="hm-dp-v">${e.value == null ? `<b>–</b>${off}` : `<b>${fmt(e.value)}<small>${players}</small></b>`}</span>${stat([[tt('home.dp_best_30'), e.best == null ? '–' : fmt(e.best) + players], [tt('home.dp_avg_30'), e.mean == null ? '–' : fmt(e.mean) + players], [tt('home.dp_days_recorded'), tt('home.dp_day_count', { n: e.count })]])}</div>`;
    series = [{ color: 'var(--primary)', values: e.values }];
  } else {
    cells = e.stores.map((st) => `<div class="hm-dp-store"><span class="hm-dp-lab"><i style="background:var(--store-${st.k})"></i>${esc(st.title)}</span><span class="hm-dp-v">${st.rank == null ? `<b>–</b>${off}` : `<b>${st.rank}<small>${rankUnit}</small></b>${st.change}`}</span>${stat([[tt('home.dp_best_30'), st.best == null ? '–' : st.best + rankUnit], [tt('home.dp_avg_30'), st.mean == null ? '–' : fmt1(st.mean) + rankUnit], [tt('home.dp_days_30'), tt('home.dp_day_count', { n: st.count })]])}</div>`).join('');
    if (e.stores.length > 1) legend = `<span class="hm-legend">${e.stores.map((st) => `<span><i style="background:var(--store-${st.k})"></i>${esc(st.label)}</span>`).join('')}</span>`;
    series = e.stores.map((st) => ({ color: `var(--store-${st.k})`, values: st.values }));
  }
  const chart = `<div class="hm-dp-sec"><div class="hm-dp-sec-hd"><span>${e.steam ? tt('home.dp_ccu_trend_30') : tt('home.dp_trend_30')}</span>${legend}</div>${dpChart(series, dates, !e.steam)}</div>`;
  const table = e.table ? `<table class="hm-dp-tbl"><thead><tr><th scope="col">${tt('home.dp_today_by_country')}</th>${e.table.cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${e.table.rows.map((r) => `<tr><th scope="row">${esc(r[0])}</th>${r[1].map((v) => (v == null ? '<td class="na">–</td>' : `<td>${v}</td>`)).join('')}</tr>`).join('')}</tbody></table>` : '';
  const offBtn = (text, hint) => `<span class="hm-btn off"${hint ? ` title="${esc(hint)}"` : ''}>${text}</span>`;
  const btns = !e.href
    ? `<a class="hm-btn" href="${esc(e.list)}">${tt('home.revenue_top_200', { p0: esc(e.country) })}</a>${offBtn(tt('home.no_detail_records'))}`
    : `<a class="hm-btn primary" href="${esc(e.href)}">${tt('game.tab_rank')}</a>${e.steam ? offBtn(tt('home.metrics_not_offered'), tt('home.metrics_mobile_only')) : e.metrics ? `<a class="hm-btn" href="${esc(e.metrics)}">${tt('game.tab_analysis')} <span class="hm-new">NEW</span></a>` : offBtn(tt('home.no_metrics_page'))}`;
  return `${head}<div class="hm-dp-stores${e.steam ? ' one' : ''}">${cells}</div>${chart}${table}<div class="hm-dp-btns">${btns}</div>`;
}

function renderHome() {
  const S = loadRankStats();
  const C = makeCtx(S);
  const { today, yday, days, rankOf } = S;
  const country = homeCountry();
  // Country buttons: the edition's home country first. China has no Google Play chart, so its home list defaults to the App Store.
  const HOME_COUNTRIES = Object.fromEntries(orderedCountries().map((c) => [c, COUNTRIES[c]]));
  const hasAndroid = (c) => (today.rows[c].android || []).length > 0;
  const tabStores = hasAndroid(country) ? ['android', 'ios'] : ['ios', 'android'];
  const stores = hasAndroid(country) ? ['android', 'ios'] : ['ios'];
  const storeLabel = (s) => (stores.length > 1 ? `${STORES[s]} ` : '');
  let ST = null;
  try { ST = loadSteamStats(); } catch {}

  // ---------- 오늘의 변동 · 주간 상승세 공용: 한국 두 스토어 매출 TOP 200 ----------
  // 같은 게임이 두 스토어에 모두 있으면 정렬 기준에서 앞선 쪽 하나만 남긴다. 전일 200위 밖은 차트 밖(신규·재진입)으로 본다.
  const todayRows = stores.flatMap((s) => today.rows[country][s].slice(0, 200).map((r, i) => ({ r, s, rank: i + 1 })))
    .filter((x) => x.r && x.r.appId)
    .map((x) => { const prev = rankOf(yday, country, x.s, x.r.appId); return { ...x, prev: prev != null && prev <= 200 ? prev : null, g: S.gameOf(x.s, x.r), key: S.keyOf(x.s, x.r) }; });
  const uniq = (list) => { const seen = new Set(); return list.filter((x) => !seen.has(x.key) && seen.add(x.key)); };
  const MOVE = 10; // 오늘의 변동에 넣는 최소 순위 변화
  const up = uniq(todayRows.filter((x) => x.prev != null && x.prev - x.rank >= MOVE).sort((a, b) => (b.prev - b.rank) - (a.prev - a.rank)));
  const down = uniq(todayRows.filter((x) => x.prev != null && x.rank - x.prev >= MOVE).sort((a, b) => (b.rank - b.prev) - (a.rank - a.prev)));
  const fresh = uniq(todayRows.filter((x) => x.prev == null).sort((a, b) => a.rank - b.rank));
  // 주간 상승세: 최근 3일 평균 순위와 1주 전 3일 평균 순위의 비율. 1주 전 차트 밖이었던 날은 201위로 계산한다.
  const flow = days.length < 10 ? [] : uniq(todayRows.filter((x) => x.rank <= 100).map((x) => {
    const series = S.seriesOf(country, x.s, x.r.appId).slice(-10);
    const base = series.slice(0, 3); const cur = series.slice(-3);
    if (cur.some((v) => v == null) || base.every((v) => v == null)) return null;
    const from = avg(base.map((v) => v ?? 201)); const to = avg(cur);
    return from - to >= 3 && from / to >= 1.2 ? { ...x, series, from, to } : null;
  }).filter(Boolean).sort((a, b) => b.from / b.to - a.from / a.to)).slice(0, 10);
  const rowName = (x) => S.nameOf(x.s, x.r);
  const rowHref = (x) => C.hrefOf(x.g) || countryHref(country);

  // ---------- 1. 플랫폼별 1위 띠 ----------
  // 스팀 동접은 하루 한 번 수집한 순간 값이라 수집 시각이 다른 날끼리 증감을 비교하지 않는다.
  // Steam images are wide capsules: shown at their own ratio rather than cropped to a square.
  const top = (label, href, icon, name, sub, { wide = false, streak = false } = {}) => `<a class="hm-top" href="${href}"><img src="${esc(icon)}" alt=""${wide ? ' class="wide" width="64" height="24"' : ' width="44" height="44"'} loading="lazy" decoding="async"><span class="hm-top-txt"><span class="hm-top-lab">${label}</span><b class="hm-top-name" data-name>${esc(name)}</b><span class="hm-top-sub${streak ? ' new' : ''}">${sub}</span></span></a>`;
  const storeTop = (s) => {
    const r = today.rows[country][s][0];
    if (!r) return '';
    const g = S.gameOf(s, r);
    const streak = S.streakAtOne(country, s, r.appId);
    return top(tt('home.revenue_1', { p0: STORES[s] }), C.hrefOf(g) || countryHref(country), C.iconOf(r, g), S.nameOf(s, r), streak > 1 ? tt('home.1_for_days_in_a', { streak }) : tt('home.1_today'), { streak: streak > 1 });
  };
  const steamTop = (label, r, sub) => { if (!r) return ''; const m = ST.info(r.appid); return top(label, steamHref(m.appid) || '/steam/', m.img, m.name, sub, { wide: true }); };
  const ccu1 = ST && ST.today.mp[0];
  const sell1 = ST && ST.today.sellers[0];
  const strip = `<div class="hm-strip">${stores.map(storeTop).join('')}${ccu1 ? steamTop(tt('home.steam_concurrent_players_1_2'), ccu1, tt('home.players_collected', { p0: fmt(ccu1.ccu), p1: tsTime(ST.today.ts) })) : ''}${sell1 ? steamTop(tt('home.steam_sales_1'), sell1, esc([sell1.price, sell1.discount].filter(Boolean).join(' · ') || tt('home.korea_store'))) : ''}</div>`;

  // ---------- 2. 일간 순위: 스토어 탭 × 국가 버튼 + 선택한 게임 상세 ----------
  // 상세 칸은 숫자 데이터만 JSON으로 보내고 HTML은 panelHtml 로 그린다 (첫 화면만 서버에서).
  // 모바일 게임 상세는 (국가, 게임)마다 하나: 두 스토어 순위·30일 기록과 오늘 국가별 순위를 담는다.
  const items = {};
  const last30 = days.slice(-30);
  // The game's app id in a store and market (country-specific ids first); a row without a DB record knows only its own store.
  const idIn = (g, r, rowStore, s, c) => (g && g.appIds ? g.appIds[`${s}_${c}`] || g.appIds[s] : null) || (s === rowStore ? r.appId : null);
  const sum = (values) => { const v = values.filter((x) => x != null); return { best: v.length ? Math.min(...v) : null, mean: v.length ? avg(v) : null, count: v.length }; };
  const mobileItem = (c, s, r) => {
    const g = S.gameOf(s, r);
    const key = `${c}:${S.keyOf(s, r)}`;
    if (items[key]) return key;
    const href = C.hrefOf(g);
    items[key] = {
      d: 'm', name: S.nameOf(s, r), icon: C.iconOf(r, g), developer: r.developer || (g && g.developer) || '',
      ...(href ? { href, metrics: metricsHref(g) } : { href: null, list: countryHref(c), country: HOME_COUNTRIES[c] }),
      stores: (hasAndroid(c) ? ['android', 'ios'] : ['ios']).map((st) => {
        const id = idIn(g, r, s, st, c);
        const values = last30.map((d) => (id ? rankOf(d, c, st, id) : null));
        const rank = id ? rankOf(today, c, st, id) : null;
        return { k: STORE_KEY[st], label: STORES[st], title: tt('home.dp_store_revenue', { store: STORES[st] }), rank, change: rank == null ? '' : mark(rank, rankOf(yday, c, st, id)), values, ...sum(values) };
      }),
      table: {
        cols: Object.values(HOME_COUNTRIES),
        rows: ['android', 'ios'].map((st) => [STORES[st], Object.keys(HOME_COUNTRIES).map((cc) => { const id = idIn(g, r, s, st, cc); return id ? rankOf(today, cc, st, id) : null; })]),
      },
    };
    return key;
  };
  const steamItem = (appid) => {
    const key = `steam:${appid}`;
    if (items[key]) return key;
    const m = ST.info(appid);
    const values = ST.series(appid).slice(-30);
    const v = values.filter((x) => x != null);
    items[key] = { d: 's', steam: true, name: m.name, icon: m.img, developer: m.developer || '', href: steamHref(m.appid) || '/steam/', value: ST.ccuOf(ST.today, appid), values, best: v.length ? Math.max(...v) : null, mean: v.length ? avg(v) : null, count: v.length };
    return key;
  };

  // The list shown first (home country, first store tab) has its top row selected.
  const first = (today.rows[country][tabStores[0]] || []).find((r) => r && r.appId) || null;
  const row = (key, sel, cells, cls = '') => `<li><button type="button" class="hm-row${cls}" data-hm-key="${esc(key)}" aria-pressed="${sel}" aria-controls="hm-detail">${cells}</button></li>`;
  const week = days.slice(-7);
  const mobileRow = (c, s, r, i) => {
    const rank = i + 1;
    const g = S.gameOf(s, r);
    const streak = rank === 1 ? S.streakAtOne(c, s, r.appId) : 0;
    const seen = S.firstSeen(c, s, r.appId);
    const isNew = seen && days.length > 30 && (new Date(today.date) - new Date(seen)) / 864e5 <= 30;
    const chips = (streak > 1 ? `<i class="hm-chip">${tt('rank.1_for_days_2', { streak })}</i>` : '') + (isNew ? `<i class="hm-chip new">${tt('home.chip_new')}</i>` : '');
    return row(mobileItem(c, s, r), c === country && s === tabStores[0] && r === first,
      `<span class="hm-rk">${rank}</span><img src="${esc(C.iconOf(r, g))}" alt="" width="40" height="40" loading="lazy" decoding="async"><span class="hm-nm"><b data-name>${esc(S.nameOf(s, r))}</b><span><span class="hm-dev" data-name>${esc(r.developer || (g && g.developer) || '')}</span>${chips}</span></span>${spark(week.map((d) => rankOf(d, c, s, r.appId)))}${mark(rank, rankOf(yday, c, s, r.appId))}`);
  };
  const countryList = (c, s) => {
    const rows = (today.rows[c][s] || []).slice(0, 10).map((r, i) => ({ r, i })).filter(({ r }) => r && r.appId);
    if (!rows.length) return `<p class="hm-empty hm-cn hm-cn-${c}">${tt('home.no_chart_for_store')}</p>`;
    return `<div class="hm-cn hm-cn-${c}"><ol class="hm-list">${rows.map(({ r, i }) => mobileRow(c, s, r, i)).join('')}</ol><a class="hm-more" href="${countryHref(c)}">${tt('home.view_full_revenue_top_200', { p0: HOME_COUNTRIES[c], p1: STORES[s] })}</a></div>`;
  };
  const panels = tabStores.map((s) => ({ id: s === 'android' ? 'and' : 'ios', label: STORES[s], body: Object.keys(HOME_COUNTRIES).map((c) => countryList(c, s)).join('') }));
  if (ST) {
    const T = ST.today; const Y = ST.yday;
    const steamRow = (r, val, prev) => {
      const m = ST.info(r.appid);
      return row(steamItem(r.appid), false, `<span class="hm-rk">${r.rank}</span><img class="wide" src="${esc(m.img)}" alt="" width="64" height="30" loading="lazy" decoding="async"><span class="hm-nm"><b data-name>${esc(m.name)}</b><span><span class="hm-dev" data-name>${esc(m.developer)}</span></span></span><span class="hm-val">${val}</span>${mark(r.rank, prev)}`, ' hm-srow');
    };
    const ccu = T.mp.slice(0, 10).map((r) => steamRow(r, tt('home.concurrent', { p0: fmt(r.ccu) }), ST.rankOf(Y, r.appid))).join('');
    const sell = T.sellers.slice(0, 10).map((r) => steamRow(r, esc([r.price, r.discount].filter(Boolean).join(' · ')), ST.sellOf(Y, r.appid))).join('');
    panels.push({ id: 'ccu', label: tt('home.steam_concurrent_players'), body: `<ol class="hm-list">${ccu}</ol><a class="hm-more" href="/steam/">${tt('home.view_full_steam_concurrent_players')}</a>` });
    panels.push({ id: 'sell', label: tt('home.steam_sales'), body: `<ol class="hm-list">${sell}</ol><a class="hm-more" href="/steam/#sell">${tt('home.view_full_steam_sales_top')}</a>` });
  }
  const dates = { m: last30.map((d) => d.date), s: ST ? ST.days.slice(-30).map((d) => d.date) : [] };
  const initialKey = first ? mobileItem(country, tabStores[0], first) : '';
  const initial = items[initialKey];
  // Hidden radios drive the tabs with CSS (78-home.css); they precede the tab row and the lists they control.
  const daily = `<section class="hm-sec hm-daily">
<div class="hm-sec-hd"><h2>${tt('home.daily_game_rankings')}</h2><span class="hm-meta">${tt('home.updated', { p0: tsText(today.ts) })}</span></div>
${panels.map((p, i) => `<input type="radio" name="hm-store" id="hms-${p.id}" class="hm-ctl"${i === 0 ? ' checked' : ''}>`).join('')}${Object.keys(HOME_COUNTRIES).map((c, i) => `<input type="radio" name="hm-country" id="hmc-${c}" class="hm-ctl"${i === 0 ? ' checked' : ''}>`).join('')}
<div class="hm-tabrow"><div class="hm-tabs">${panels.map((p) => `<label for="hms-${p.id}">${p.label}</label>`).join('')}</div><div class="hm-pills">${Object.entries(HOME_COUNTRIES).map(([c, n]) => `<label for="hmc-${c}">${n}</label>`).join('')}</div></div>
<div class="hm-body"><div class="hm-lists">${panels.map((p) => `<div class="hm-panel ${p.id}">${p.body}</div>`).join('')}</div><aside class="hm-dp" id="hm-detail" aria-label="${tt('home.selected_game_analysis')}" aria-live="polite">${initial ? panelHtml(initial, dates[initial.d]) : tt('home.no_ranking_records_to_display')}</aside></div>
</section>`;
  // 상세 데이터는 홈 HTML의 큰 부분이라 첫 다운로드에서 뺀다: id가 *DeferredData이고 배열이면
  // 빌드(externalizeDeferredJsonFromHtml)가 /assets/feed/ 파일로 옮기고 data-src를 남긴다.
  // 페이지 load 뒤 미리 받아 두고, 그 전에 누르면 그때 받는다.
  const pageScripts = `<script type="application/json" id="rkHomeDeferredData">${JSON.stringify([{ dates, items }]).replace(/</g, '\\u003c')}</script>
<script>
(function() {
  const LOCALE = ${JSON.stringify(currentEdition().intl)};
  ${clientTranslator([dpChart, panelHtml], 'tt')}
  const currentEdition = () => ({ intl: LOCALE });
  const esc = ${esc};
  const fmt = ${fmt};
  const fmt1 = ${fmt1};
  ${dpChart}
  ${panelHtml}
  const source = document.getElementById('rkHomeDeferredData');
  const panel = document.getElementById('hm-detail');
  const daily = document.querySelector('.hm-daily');
  const reduced = function() { return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'; };
  let loading = null;
  function loadData() {
    if (!loading) {
      const url = source.getAttribute('data-src');
      loading = (url
        ? fetch(url).then(function(response) { if (!response.ok) throw new Error(String(response.status)); return response.json(); })
        : Promise.resolve(JSON.parse(source.textContent)))
        .then(function(list) { return list[0]; })
        .catch(function() { loading = null; return null; });
    }
    return loading;
  }
  window.addEventListener('load', function() { loadData(); });
  let selected = null;
  function select(row, announce) {
    if (!row) return;
    selected = row;
    daily.querySelectorAll('[data-hm-key]').forEach(function(b) { b.setAttribute('aria-pressed', String(b === row)); });
    loadData().then(function(data) {
      const item = data && data.items[row.dataset.hmKey];
      if (!item || selected !== row) return;
      panel.innerHTML = panelHtml(item, data.dates[item.d]);
      if (announce && window.matchMedia('(max-width: 900px)').matches) panel.scrollIntoView({ behavior: reduced(), block: 'start' });
    });
  }
  // 탭·국가를 바꾸면 지금 보이는 목록의 첫 게임을 고른다.
  function visibleFirst() {
    const list = Array.prototype.find.call(daily.querySelectorAll('.hm-list'), function(l) { return l.offsetParent !== null; });
    return list && list.querySelector('[data-hm-key]');
  }
  // Narrow screens: the detail sits under the list; '↑ List' goes back to the selected row, keeping keyboard focus on it.
  panel.addEventListener('click', function(event) {
    if (!event.target.closest('[data-hm-back]')) return;
    const pressed = daily.querySelector('[data-hm-key][aria-pressed="true"]');
    if (!pressed) return;
    pressed.focus({ preventScroll: true });
    pressed.scrollIntoView({ behavior: reduced(), block: 'center' });
  });
  daily.addEventListener('click', function(event) {
    const row = event.target.closest('[data-hm-key]');
    if (row) select(row, true);
  });
  daily.addEventListener('change', function(event) {
    if (event.target.name === 'hm-store' || event.target.name === 'hm-country') select(visibleFirst(), false);
  });

  // 옆으로 넘기는 카드: 한 장씩 이동하고, 현재 위치(1 / 3)를 표시하며, 양 끝에서는 버튼을 비활성화한다.
  document.querySelectorAll('.rk-carousel-nav').forEach(function(nav) {
    const buttons = nav.querySelectorAll('[data-rk-scroll]');
    const counter = nav.querySelector('.c');
    const track = document.getElementById(buttons[0].dataset.rkScroll);
    if (!track) return;
    function step() {
      const card = track.firstElementChild;
      return card ? card.getBoundingClientRect().width + parseFloat(getComputedStyle(track).columnGap || 0) : track.clientWidth;
    }
    function update() {
      const max = track.scrollWidth - track.clientWidth;
      buttons[0].disabled = track.scrollLeft <= 1;
      buttons[1].disabled = track.scrollLeft >= max - 1;
      counter.textContent = Math.min(track.children.length, Math.round(track.scrollLeft / step()) + 1) + ' / ' + track.children.length;
    }
    buttons.forEach(function(button) {
      button.addEventListener('click', function() {
        track.scrollBy({ left: step() * Number(button.dataset.dir), behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      });
    });
    track.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
  });
})();
</script>`;

  // ---------- 3. 오늘의 변동: 급상승 · 급하락 · 신규·재진입 ----------
  // 넓은 화면은 세 열, 좁은 화면은 탭(숨긴 라디오)으로 한 열씩 본다.
  const isFirstEver = (x) => S.gameFirstSeen(country, x.s, x.r) === today.date;
  const mvRow = (x, val, i) => `<li><a class="hm-mv" href="${rowHref(x)}"><span class="i">${i + 1}</span><img src="${esc(C.iconOf(x.r, x.g))}" alt="" width="32" height="32" loading="lazy" decoding="async"><span class="hm-nm"><b data-name>${esc(rowName(x))}</b><span>${tt('home.mini_row_rank', { p0: storeLabel(x.s), rank: x.rank })}</span></span>${val}</a></li>`;
  const mvCol = (id, title, list, val) => `<div class="hm-mcol ${id}"><h3>${title}</h3>${list.length ? `<ol>${list.slice(0, 5).map((x, i) => mvRow(x, val(x), i)).join('')}</ol>` : `<p class="hm-empty">${tt('home.no_matching_games')}</p>`}</div>`;
  const moverTabs = [['up', tt('home.biggest_gains')], ['down', tt('home.biggest_drops')], ['new', tt('home.new_re_entry')]];
  const moversSec = `<section class="hm-sec hm-movers-sec">
<div class="hm-sec-hd"><h2>${tt('home.today_s_movers')}</h2><span class="hm-meta">${tt('home.korea_revenue_moved_ranks_vs', { MOVE, country: COUNTRIES[country] })}</span></div>
${moverTabs.map(([id], i) => `<input type="radio" name="hm-mv" id="hmv-${id}" class="hm-ctl"${i === 0 ? ' checked' : ''}>`).join('')}
<div class="hm-mv-tabs">${moverTabs.map(([id, label]) => `<label for="hmv-${id}">${label}</label>`).join('')}</div>
<div class="hm-movers">${mvCol('up', moverTabs[0][1], up, (x) => `<span class="hm-chg up">▲${x.prev - x.rank}</span>`)}${mvCol('down', moverTabs[1][1], down, (x) => `<span class="hm-chg">▼${x.rank - x.prev}</span>`)}${mvCol('new', moverTabs[2][1], fresh, (x) => `<span class="hm-chip-new">${isFirstEver(x) ? 'NEW' : tt('home.re_entry')}</span>`)}</div>
</section>`;

  // ---------- 4. 주간 상승세 TOP 10 ----------
  const wkRow = (x, i) => `<li><a class="hm-wk-row" href="${rowHref(x)}"><span class="hm-rk">${i + 1}</span><img src="${esc(C.iconOf(x.r, x.g))}" alt="" width="40" height="40" loading="lazy" decoding="async"><span class="hm-nm"><b data-name>${esc(rowName(x))}</b><span>${tt('home.today', { p0: storeLabel(x.s), rank: x.rank })}</span></span>${spark(x.series)}<span class="hm-delta"><b>▲${Math.round(x.from) - Math.round(x.to)}</b><span>${tt('home.rank_change', { p0: Math.round(x.from), p1: Math.round(x.to) })}</span></span></a></li>`;
  const flowSec = flow.length ? `<section class="hm-sec"><div class="hm-sec-hd"><h2>${tt('home.weekly_risers_top', { length: flow.length })}</h2><span class="hm-meta">${tt('home.korea_revenue_vs_1_week', { country: COUNTRIES[country] })}</span></div><ol class="hm-wk">${flow.map(wkRow).join('')}</ol></section>` : '';

  // ---------- 5. 월간 순위 분석: 월간 TOP 3 포디움 · 스팀 월간 5 · 최근 진입 5 ----------
  const ms = S.monthStats(S.latestMonth, country);
  // Direct links only to pages this edition builds: its newest monthly page (the latest month until it is long enough
  // to get a page is not one) and the genres hub.
  const built = (path) => editionHasPage(currentEdition().code, path);
  const latestMonthPage = [...S.builtMonths].reverse().map((mo) => `/rankings/monthly/${mo}/`).find(built) || null;
  const genresHub = built('/rankings/genres/') ? '/rankings/genres/' : null;
  const podium = ms ? `<div class="rk-podium">${ms.list.slice(0, 3).map((a, i) => `<a class="p${i + 1}" href="${C.hrefOf(a.game) || latestMonthPage || '/rankings/'}"><img src="${esc(C.iconOf(a.row, a.game))}" alt="" width="44" height="44" loading="lazy" decoding="async"><b>${i + 1}</b><span class="n" data-name>${esc(S.nameOf(a.store, a.row))}</span><span class="s">${tt('home.avg_rank', { p0: a.score.toFixed(1) })}</span></a>`).join('')}</div>` : '';
  // 스팀 월간 동접 TOP 5: 이 줄에서만 볼 수 있는 스팀 월간 데이터 (2026-09-09, 이전엔 '이달의 상승 게임' — 주요 순위 변동과 성격이 겹쳐 교체)
  const steamMonthRows = ST ? ST.monthlyTop(ST.latestMonth, 5).map((a) => { const m = ST.info(a.appid); return `<tr>${rankCell(a.rank)}<td><div class="rk-app cap"><img src="${esc(m.img)}" alt="" width="28" height="28" loading="lazy" decoding="async"><div><div class="t">${steamHref(m.appid) ? `<a data-name href="${steamHref(m.appid)}">${esc(m.name)}</a>` : `<span data-name>${esc(m.name)}</span>`}</div><div class="d" data-name>${esc(m.developer)}</div></div></div></td><td class="v">${fmt(a.avg)}<small>${tt('home.monthly_avg_concurrent_players')}</small></td></tr>`; }).join('') : '';
  const steamMonthSub = tt('home.daily_average');
  const debuts = S.debutRows(country, 'ios').slice(0, 5).map((x) => `<tr>${rankCell(x.cur)}<td>${C.appCell(x.r, 'ios')}</td><td class="v">${tt('home.day', { age: x.age })}<small>${tt('home.best', { best: x.best })}</small></td></tr>`).join('');
  const mini = (title, sub, rows, href, label) => `<div class="rk-card"><h2>${title} <small>${sub}</small></h2><table class="rk-table"><tbody>${rows || EMPTY}</tbody></table><div class="rk-note">${listLink(href, label)}</div></div>`;
  // 모바일에서 옆으로 넘기는 카드 묶음의 이전·다음 버튼 (PC에서는 숨김)
  const carouselNav = (id, label) => `<div class="rk-carousel-nav" role="group" aria-label="${tt('home.skip', { label })}"><button type="button" data-rk-scroll="${id}" data-dir="-1" aria-controls="${id}" aria-label="${tt('home.previous', { label })}" disabled>‹</button><span class="c" aria-live="polite"></span><button type="button" data-rk-scroll="${id}" data-dir="1" aria-controls="${id}" aria-label="${tt('home.next', { label })}">›</button></div>`;
  const monthSec = `<section class="rk-section rk-home-sec rk-month-section"><h2>${tt('home.monthly_ranking_analysis')} <small>${formatYearMonth(S.latestMonth)}</small></h2>${carouselNav('rk-hmonth', tt('home.monthly_analysis'))}
<div class="rk-hmonth rk-carousel" id="rk-hmonth">${ms ? `<div class="rk-card"><h2>${tt('home.monthly_combined_top_3')} <small>${tt('home.average_of_two_stores')}</small></h2>${podium}${latestMonthPage ? `<div class="rk-note">${listLink(latestMonthPage, tt('home.view_all_monthly_rankings'))}</div>` : ''}</div>` : ''}${mini(tt('home.steam_monthly_concurrent_players_top'), steamMonthSub, steamMonthRows, '/steam/#monthly', tt('home.view_steam_monthly_rankings'))}${mini(tt('home.recent_entrants'), tt('home.last_45_days'), debuts, '/games/', tt('home.view_game_db'))}</div></section>`;

  const shortcutLinks = [
    genresHub ? `<a href="${genresHub}">${tt('layout.rankings_by_genre')}</a>` : '',
    latestMonthPage ? `<a href="${latestMonthPage}">${tt('rank.monthly_rankings', { latestMonth: formatYearMonth(latestMonthPage.slice(-8, -1)) })}</a>` : '',
  ].filter(Boolean).join('');
  const shortcuts = shortcutLinks ? `<nav class="rk-links rk-links-row rk-home-shortcuts" aria-label="${tt('rank.ranking_types')}">${shortcutLinks}</nav>` : '';

  const nameOf = (s) => (today.rows[country][s][0] ? S.nameOf(s, today.rows[country][s][0]) : '-');
  const steamLead = ST && ST.today.mp[0] ? tt('home.steam_concurrent_players_1', { name: ST.info(ST.today.mp[0].appid).name }) : '';
  const lead = stores.includes('android')
    ? tt('home.korea_google_play_revenue_1', { date: formatDay(today.date), country: COUNTRIES[country], p1: nameOf('android'), p2: nameOf('ios'), p3: steamLead })
    : tt('home.lead_ios_only', { date: formatDay(today.date), country: COUNTRIES[country], p2: nameOf('ios'), p3: steamLead });
  const content = `
    <section class="section active" id="home">
      <div class="page-container rk rk-home">
<div class="rk-home-ad">${generateHomeAdPairSlot(AD_SLOTS.PCHome001, AD_SLOTS.Mobile001)}</div>
<div class="hm-intro"><h1>${tt('home.game_rankings_market_analysis')}</h1><p><time datetime="${today.date}">${formatDay(today.date)}</time> ${tt('home.as_of_mobile_revenue_rankings')}</p></div>
${strip}
${daily}
${moversSec}
${flowSec}
${monthSec}
${shortcuts}
      </div>
    </section>`;
  return wrapWithLayout(content, {
    currentPage: 'home',
    pageScripts,
    title: tt('home.game_ranking_data_analysis_mobile'),
    description: lead,
    keywords: tt('home.mobile_game_rankings_game_revenue'),
    canonical: `${siteBaseUrl}/`,
    breadcrumbs: null,
  });
}

module.exports = { renderHome, panelHtml };
