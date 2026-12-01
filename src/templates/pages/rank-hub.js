'use strict';
const { t: tt, formatDay, formatMonthDay, formatYearMonth } = require('../../i18n');
/**
 * 순위 허브 페이지 템플릿 (정적 HTML)
 *   /rankings/                 실시간 매출 순위 (한국) · /rankings/{jp,us,cn,tw}/ 국가별
 *   /rankings/monthly/YYYY-MM/ 월간 통합 순위
 *   /rankings/global/          5개국 합산 글로벌 종합
 *   /rankings/records/         역대 기록
 *   게임 페이지용 순위 요약 카드 (renderGameRankSummary)
 * 순위 표·요약문을 빌드 시 HTML 에 넣어 검색엔진이 그대로 읽게 한다. 스타일은 src/styles/60-rank-chart.css (.rk-*).
 */
const { wrapWithLayout, AD_SLOTS, generateHomeAdPairSlot } = require('../layout');
const { renderInPageAdSlot } = require('../components/ads');
const { interactiveRankChart, deferredRankChartsScript } = require('../components/interactive-rank-chart');
const { rankPicks, periodPick, categoryPicks } = require('../helpers/rank-picks');
const { CARD_WIDTH, CARD_SIZES, SHARE_WIDTH, SHARE_HEIGHT, SHARE_ROWS, cardHeight, renderRankCardSvg, renderRankShareSvg } = require('../helpers/rank-card');
const { resizeIcon } = require('../../utils/resize-icon');
const { loadRankStats, COUNTRIES, STORES, util } = require('../../rank/stats');
const { publisherMark } = require('../components/publisher-mark');
const { analysisSlug } = require('../../build/analysis-pages');
const { createSlug } = require('../../build/game-data');
const { chartKey } = require('../../build/rank-history-data');
const { datasetNode, datasetStores } = require('../helpers/site-schema');

const siteBaseUrl = 'https://gamerscroll.com';
const { nums, min, avg, std, fmt1, esc, tsText, pubKey } = util;

// ---------- 공용 렌더 조각 ----------
const trendColor = (arr) => { const v = nums(arr); if (v.length < 2) return 'var(--rk-dim)'; const d = v[0] - v[v.length - 1]; return d > 0 ? 'var(--rk-up)' : d < 0 ? 'var(--rk-down)' : 'var(--rk-dim)'; };
function sparkline(arr, { w = 72, h = 22, color = 'var(--rk-text)', cap = 100 } = {}) {
  const v = arr.map((x) => (x == null || x > cap ? null : x));
  const present = nums(v);
  if (present.length < 2) return `<svg class="rk-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><text x="0" y="15" font-size="10" fill="var(--rk-dim)">-</text></svg>`;
  const lo = Math.min(...present), hi = Math.max(...present);
  const y = (r) => (hi === lo ? h / 2 : 2 + ((r - lo) / (hi - lo)) * (h - 4));
  const x = (i) => (i / (v.length - 1)) * (w - 2) + 1;
  let d = ''; let open = false;
  v.forEach((r, i) => { if (r == null) { open = false; return; } d += (open ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(r).toFixed(1) + ' '; open = true; });
  const last = v[v.length - 1];
  return `<svg class="rk-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.25" stroke-linejoin="round" opacity=".8"/>${last != null ? `<circle cx="${x(v.length - 1)}" cy="${y(last)}" r="2" fill="${color}"/>` : ''}</svg>`;
}
function chg(rank, prev) {
  if (prev == null) return '<span class="rk-chg new">NEW</span>';
  const d = prev - rank;
  if (d > 0) return `<span class="rk-chg up">▲${d}</span>`;
  if (d < 0) return `<span class="rk-chg down">▼${-d}</span>`;
  return '<span class="rk-chg same">=</span>';
}
const dirText = (rank, prev) => (prev == null || rank == null ? '' : prev - rank > 0 ? `▲${prev - rank}` : prev - rank < 0 ? `▼${rank - prev}` : '=');

function makeCtx(S) {
  const iconOf = (r, g) => { const src = (r && r.icon) || (g && g.icon) || ''; return src ? resizeIcon(src) : ''; };
  // A game's page, only where it is indexable in this edition (editionHasPage, src/build/editions.js); otherwise the row is plain text.
  const i18n = require('../../i18n');
  // A record without a slug has its page under the generated one (scripts/generate-game-pages.js).
  const hrefOf = (g) => { const slug = g && (g.slug || createSlug(g.key, g.appIds)); return slug && i18n.editionHasPage(i18n.currentEdition().code, `/games/${slug}/`) ? `/games/${slug}/` : null; };
  const nameLink = (s, r, cls = '') => { const g = S.gameOf(s, r); const name = esc(S.nameOf(s, r)); const href = hrefOf(g); return href ? `<a class="${cls}" data-name href="${href}">${name}</a>` : `<span class="${cls}" data-name>${name}</span>`; };
  const appCell = (r, s, extra = '') => { const g = S.gameOf(s, r); return `<div class="rk-app"><img src="${esc(iconOf(r, g))}" alt="" width="44" height="44" loading="lazy" decoding="async"><div><div class="t">${nameLink(s, r)}${extra}</div><div class="d" data-name>${esc(r.developer || (g && g.developer) || '')}</div></div></div>`; };
  const tick = (label, r, s, val, g) => (r ? `<a href="${hrefOf(g || S.gameOf(s, r)) || '#rk-list'}"><span class="tl">${label}</span><img src="${esc(iconOf(r, g || S.gameOf(s, r)))}" alt="" width="22" height="22" loading="lazy" decoding="async"><span class="tn" data-name>${esc(S.nameOf(s, r))}</span>${val}</a>` : `<a><span class="tl">${label}</span><span class="tn dim">-</span></a>`);
  return { iconOf, hrefOf, nameLink, appCell, tick };
}

// 한국 매출 순위는 /rankings/, 다른 국가는 /rankings/{cc}/. 홈(/)은 별도 요약 페이지(home.js).
// Each edition's home country (en→us, ja→jp, zh-cn→cn, ko→kr, zh-tw→tw) owns /rankings/; the others stay on /rankings/{cc}/ (kr included).
const homeCountry = () => require('../../i18n').currentEdition().country;
const STORE_SLUGS = { ios: 'app-store', android: 'google-play' };
const CHART_SLUGS = { grossing: 'top-grossing', free: 'top-free' };
const storeChartHref = (c, store, chart = 'grossing') => `/rankings/${c}/${STORE_SLUGS[store]}/${CHART_SLUGS[chart]}/`;
const hasAndroidStore = (c, chart = 'grossing', S = loadRankStats()) => (((chart === 'free' ? S.today.rowsFree : S.today.rows)[c] || {}).android || []).length > 0;
const countryHref = (c, chart = 'grossing') => {
  if (c === homeCountry()) return chart === 'free' ? '/rankings/free/' : '/rankings/';
  if (!hasAndroidStore(c, chart)) return storeChartHref(c, 'ios', chart);
  return chart === 'free' ? `/rankings/free/${c}/` : `/rankings/${c}/`;
};
const canonicalStoreHref = (c, store, chart = 'grossing') => (c === homeCountry() && !hasAndroidStore(c, chart) ? (chart === 'free' ? '/rankings/free/' : '/rankings/') : storeChartHref(c, store, chart));
function storeChartSpecs(S = loadRankStats()) {
  const out = [];
  for (const country of Object.keys(COUNTRIES)) {
    for (const store of ['ios', 'android']) {
      for (const chart of ['grossing', 'free']) {
        const rows = ((chart === 'free' ? S.today.rowsFree : S.today.rows)[country] || {})[store] || [];
        if (!rows.length) continue;
        const storeSlug = STORE_SLUGS[store];
        const chartSlug = CHART_SLUGS[chart];
        out.push({ country, store, chart, storeSlug, chartSlug, rel: `${country}/${storeSlug}/${chartSlug}`, href: storeChartHref(country, store, chart) });
      }
    }
  }
  return out;
}
// Home country first, then the rest in the fixed order.
const orderedCountries = () => Object.keys(COUNTRIES).sort((a, b) => (b === homeCountry()) - (a === homeCountry()));
// 한 줄 가로 스크롤 메뉴(.rk-hscroll) 바로 뒤에 붙이는 스크립트: 선택한 항목이 가려져 있을 때만 필요한 만큼 스크롤하고,
// 양 끝 도달 여부(rk-scroll-start / rk-scroll-end)로 가장자리 흐림을 켜고 끈다.
const HSCROLL_SCRIPT = `<script>(function(){var n=document.currentScript.previousElementSibling,a=n.querySelector('.active');function e(){n.classList.toggle('rk-scroll-start',n.scrollLeft<=2);n.classList.toggle('rk-scroll-end',n.scrollLeft+n.clientWidth>=n.scrollWidth-2);}var r=a?a.offsetLeft+a.offsetWidth-n.clientWidth+40:0;if(r>0)n.scrollLeft=r;e();n.addEventListener('scroll',e,{passive:true});window.addEventListener('resize',e);})();</script>`;
// 순위 종류: 한 줄 칩 메뉴.
// '산출 방법'은 순위 종류가 아니라 설명 페이지라 메뉴에서 뺐다 (2026-09-28). 푸터·사이트 소개에서 연결된다.
function subnav(S, active) {
  const i18n = require('../../i18n');
  const item = (id, href, label) => !i18n.editionHasPage(i18n.currentEdition().code, href) ? '' : `<a class="${active === id ? 'active' : ''}"${active === id ? ' aria-current="page"' : ''} href="${href}">${label}</a>`;
  return `<nav class="rk-subnav rk-kinds rk-hscroll" aria-label="${tt('rank.ranking_types')}">${item('rank', '/rankings/', tt('est.revenue'))}${item('free', '/rankings/free/', tt('layout.popular_free'))}${item('genres', '/rankings/genres/', tt('layout.rankings_by_genre'))}${item('monthly', `/rankings/monthly/${S.latestMonth}/`, tt('rank.monthly'))}${item('global', '/rankings/global/', tt('layout.global'))}${item('records', '/rankings/records/', tt('layout.annual_records'))}${item('pub', '/rankings/publishers/', tt('layout.publishers'))}</nav>
${HSCROLL_SCRIPT}`;
}
// 개발사 이름 정규화는 src/rank/stats.js util.pubKey (게임 상세 '같은 개발사의 다른 게임'과 공유)
const pubSlug = (name) => String(name || '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase();
// 오늘 한국 두 스토어 TOP 200 을 개발사별로 묶는다
function publisherIndex(S, country = 'kr') {
  const { today, yday, rankOf } = S;
  const map = new Map();
  for (const s of Object.keys(STORES)) (today.rows[country][s] || []).forEach((r, i) => {
    if (!r || !r.appId) return;
    const g = S.gameOf(s, r);
    const raw = (g && g.developer) || r.developer || '';
    const key = pubKey(raw);
    if (!key) return;
    let p = map.get(key);
    if (!p) { p = { key, names: new Map(), games: new Map(), pts: 0, best: 999, top10: 0 }; map.set(key, p); }
    p.names.set(raw, (p.names.get(raw) || 0) + (g && g.developer === raw ? 2 : 1));
    const gk = S.keyOf(s, r);
    let e = p.games.get(gk);
    if (!e) { e = { key: gk, row: r, store: s, g, ranks: {}, prev: {} }; p.games.set(gk, e); }
    if (r.icon && !e.row.icon) e.row = r;
    e.ranks[s] = i + 1; e.prev[s] = rankOf(yday, country, s, r.appId);
    p.pts += 200 - i; p.best = Math.min(p.best, i + 1); if (i < 10) p.top10++;
  });
  const list = [...map.values()].map((p) => {
    p.name = [...p.names.entries()].sort((a, b) => b[1] - a[1])[0][0];
    p.slug = pubSlug(p.name);
    p.gameList = [...p.games.values()].sort((a, b) => Math.min(a.ranks.ios || 999, a.ranks.android || 999) - Math.min(b.ranks.ios || 999, b.ranks.android || 999));
    return p;
  }).filter((p) => p.slug).sort((a, b) => b.pts - a.pts);
  // 슬러그 충돌 시 뒤쪽에 번호
  const seen = new Map();
  for (const p of list) { const n = seen.get(p.slug) || 0; seen.set(p.slug, n + 1); if (n) p.slug = `${p.slug}-${n + 1}`; }
  list.forEach((p, i) => (p.rank = i + 1));
  return list;
}
const countryTabs = (active, chart = 'grossing') => `<div class="rk-tabs rk-country-tabs" role="navigation" aria-label="${tt('rank.country')}">${orderedCountries().map((c) => `<a class="${c === active ? 'active' : ''}" href="${countryHref(c, chart)}">${COUNTRIES[c]}</a>`).join('')}</div>`;

// Metrics ("지표 분석") page of a game in the current edition, or null when that edition has none (a home detail panel button).
// Ranking rows do not link it: metrics pages are noindex. Link prefixing is done by localizeHtml.
const metricsHref = (g) => { const slug = analysisSlug(g, require('../../i18n').currentEdition().code); return slug ? `/analysis/${encodeURIComponent(slug)}/` : null; };

// 두 스토어 리스트 한 열 (매출/인기 공용). 최대 200위까지 접지 않고 표시한다.
function storeList(S, C, country, s, chart = 'grossing', { filter = null, limit = 200, withinCategory = false, listClass = '', podium = false } = {}) {
  const { today, yday, days } = S;
  const isFree = chart === 'free';
  const rows = (isFree ? today.rowsFree : today.rows)[country][s] || [];
  const rk = isFree ? S.freeRankOf : S.rankOf;
  const items = rows.slice(0, limit).map((r, i) => ({ r, i })).filter(({ r }) => r && (!filter || filter(r, S.gameOf(s, r))));
  const li = ({ r, i }, categoryIndex) => {
    const rank = i + 1; const prev = rk(yday, country, s, r.appId);
    const week = days.slice(-7).map((d) => rk(d, country, s, r.appId));
    let extra = '';
    if (!isFree) {
      const streak = rank === 1 ? S.streakAtOne(country, s, r.appId) : 0;
      const seen = S.firstSeen(country, s, r.appId);
      const isNew30 = seen && days.length > 30 && (new Date(today.date) - new Date(seen)) / 864e5 <= 30;
      extra = (streak > 1 ? `<span class="rk-streak">${tt('rank.1_for_days_2', { streak })}</span>` : '') + (isNew30 ? tt('rank.new_2') : '');
    }
    const g = S.gameOf(s, r);
    const name = C.nameLink(s, r);
    const displayRank = withinCategory ? categoryIndex + 1 : rank;
    return `<li${podium && displayRank <= 3 ? ` class="rk-pod rk-pod${displayRank}"` : ''}><span class="rk-rk ${displayRank <= 3 ? 'top' : ''}">${displayRank}</span><img src="${esc(C.iconOf(r, g))}" alt="" width="56" height="56" loading="lazy" decoding="async"><div class="nm">${name}<span class="dv">${withinCategory ? `<span class="rk-genre-overall">${tt('rank.overall_2', { rank })}</span> · ` : ''}<span data-name>${esc(r.developer || (g && g.developer) || '')}</span>${extra}</span></div><div class="rt">${chg(rank, prev)}</div>${sparkline(week, { color: trendColor(week) })}</li>`;
  };
  return `<ol class="rk-list${podium ? ' rk-pods' : ''}${listClass ? ` ${esc(listClass)}` : ''}">${items.map(li).join('') || tt('rank.no_matching_games')}</ol>`;
}
const storeCols = (S, C, country, chart, opts, stores) => {
  const hasAnd = stores.includes('android');
  const limit = opts && opts.limit ? opts.limit : 200;
  const linkHeaders = Boolean(opts && opts.linkStoreHeaders);
  const colH = (s, n) => {
    const target = canonicalStoreHref(country, s, chart);
    const linked = linkHeaders && target !== countryHref(country, chart);
    return `<div class="rk-colh"><h2>${linked ? `<a href="${target}">${STORES[s]}</a>` : STORES[s]}</h2><small>${tt('rank.top_vs_previous_day', { p0: chart === 'free' ? tt('layout.popular_free') : tt('est.revenue'), n })}</small></div>`;
  };
  return `${hasAnd ? tt('rank.google_play_app_store') : ''}
<div class="rk-cols${hasAnd ? '' : ' single'}" id="rk-list">${stores.map((s) => `<div class="rk-col ${s === 'ios' ? 'ios' : 'and'}">${colH(s, Math.min(limit, ((chart === 'free' ? S.today.rowsFree : S.today.rows)[country][s] || []).length))}${storeList(S, C, country, s, chart, opts)}</div>`).join('')}</div>`;
};

// dataset: { country, description, dateModified? } of the data the page shows (Dataset JSON-LD named after the page,
// src/templates/helpers/site-schema.js), or null. adAtEnd: the banner follows the content as an in-page slot instead of heading it.
// shareImage: absolute URL of the page's share picture (renderRankShareSvg), its og:image.
function shell(S, { body, title, brand = true, description, canonical, crumbs, keywords, dataset = null, noindex = false, adAtEnd = false, shareImage = '' }) {
  const content = `
    <section class="section active" id="rankings">
      ${adAtEnd ? '' : generateHomeAdPairSlot(AD_SLOTS.PCHome001, AD_SLOTS.Mobile001)}
      <div class="page-container rk">${body}${adAtEnd ? renderInPageAdSlot(AD_SLOTS.PCHome001, AD_SLOTS.Mobile001) : ''}
      </div>
    </section>`;
  return wrapWithLayout(content, {
    currentPage: 'rankings',
    title, brand, description, keywords, canonical, noindex,
    ...(shareImage ? { ogImage: shareImage, ogImageWidth: SHARE_WIDTH, ogImageHeight: SHARE_HEIGHT } : {}),
    breadcrumbs: [{ name: tt('about.home'), url: `${siteBaseUrl}/` }, { name: tt('rank.mobile_rankings'), url: `${siteBaseUrl}/rankings/` }, ...(crumbs || [])].filter((c, i, a) => a.findIndex((d) => d.url === c.url) === i),
    jsonLd: dataset ? [datasetNode({ name: title, url: pageUrl(canonical), ...dataset }, S)] : null,
  });
}
// The edition's absolute URL of a page given by its unprefixed canonical (https://gamerscroll.com/<path>).
const pageUrl = (canonical) => { const i18n = require('../../i18n'); return i18n.absoluteUrl(i18n.currentEdition().code, new URL(canonical).pathname); };
// Under a chart's H1: the day its data is from, and the same chart on the day before (/rankings/history/).
const updatedLine = (S, country, store, chart) => `<span class="rk-sub">${tt('rank.updated_on', { date: `<time datetime="${esc(S.today.date)}">${esc(formatDay(S.today.date))}</time>` })} · <a href="/rankings/history/?chart=${chartKey(country, store, chart)}&amp;date=${S.yday.date}">${tt('rank.history_link')}</a></span>`;

// ---------- 1. 실시간 순위 (국가별) ----------
function renderRankingsHub(country = homeCountry(), chart = 'grossing') {
  const S = loadRankStats();
  const { today, yday, rankOf } = S;
  const C = makeCtx(S);
  const cname = COUNTRIES[country];
  const isFree = chart === 'free';
  const rows = (s) => (isFree ? today.rowsFree : today.rows)[country][s] || [];
  const hasAnd = rows('android').length > 0;
  const stores = hasAnd ? ['android', 'ios'] : ['ios'];
  const rk = isFree ? S.freeRankOf : rankOf;
  const chartName = isFree ? tt('sidebar.popular') : tt('est.revenue');

  const ios = rows('ios'); const and = rows('android');
  const mvI = S.movers(country, 'ios', chart);
  const top1 = (s) => { const r = rows(s)[0]; if (!r) return ''; const v = isFree ? chg(1, rk(yday, country, s, r.appId)) : `<span class="rk-chg same">${tt('rank.days_9', { p0: S.streakAtOne(country, s, r.appId) })}</span>`; return C.tick(`${tt('rank.1_2', { p0: STORES[s] })}`, r, s, v); };
  const ticker = `<div class="rk-ticker">${hasAnd ? top1('android') : ''}${top1('ios')}${C.tick(tt('rank.rises'), mvI.up[0] && mvI.up[0].r, 'ios', mvI.up[0] ? `<span class="rk-chg up">▲${mvI.up[0].prev - mvI.up[0].rank}</span>` : '')}${C.tick(tt('rank.falls'), mvI.down[0] && mvI.down[0].r, 'ios', mvI.down[0] ? `<span class="rk-chg down">▼${mvI.down[0].rank - mvI.down[0].prev}</span>` : '')}${C.tick(tt('rank.new_entries'), mvI.fresh[0] && mvI.fresh[0].r, 'ios', '<span class="rk-chg new">NEW</span>')}${isFree ? '' : C.tick(tt('rank.all_time_best'), mvI.record[0] && mvI.record[0].r, 'ios', mvI.record[0] ? `<span class="rk-chg gold">${tt('rank.record_rank_star', { rank: mvI.record[0].rank })}</span>` : '')}</div>`;

  const mv = stores.map((s) => ({ s, m: S.movers(country, s, chart) }));
  const pickMv = (kind, score) => mv.map(({ s, m }) => ({ s, x: m[kind][0] })).filter((o) => o.x).sort((a, b) => score(b.x) - score(a.x))[0];
  const hlCard = (label, o, val) => { if (!o) return ''; const g = S.gameOf(o.s, o.x.r); const href = C.hrefOf(g); const tag = href ? 'a' : 'div';
    return `<${tag} class="rk-hl-card"${href ? ` href="${href}"` : ''}><img src="${esc(C.iconOf(o.x.r, g))}" alt="" width="40" height="40" loading="lazy" decoding="async"><div class="tx"><span class="lb">${label} · ${STORES[o.s]}</span><span class="nm" data-name>${esc(S.nameOf(o.s, o.x.r))}</span></div><div class="vl">${val(o.x)}</div></${tag}>`; };
  const upO = pickMv('up', (x) => x.prev - x.rank), frO = pickMv('fresh', (x) => -x.rank), rcO = isFree ? null : pickMv('record', (x) => -x.rank);
  // 항상 3장(같은 크기): 급등 · 신규 진입 · 역대 최고가 없으면 급락, 스토어별 1위 순으로 채운다
  const dnO = pickMv('down', (x) => x.rank - x.prev);
  const oneCard = (st) => { const r = rows(st)[0]; if (!r) return ''; const n = isFree ? 0 : S.streakAtOne(country, st, r.appId);
    return hlCard(tt('trend.rank_one'), { s: st, x: { r, rank: 1 } }, () => (n > 1 ? `<b>${tt('rank.days_9', { p0: n })}</b>` : '<b>1</b>')); };
  const highlights = [hlCard(tt('rank.rises'), upO, (x) => `<b>${x.prev} → ${x.rank}</b><span class="rk-chg up">▲${x.prev - x.rank}</span>`),
    hlCard(tt('rank.new_entries'), frO, (x) => `<b>${x.rank}</b><span class="rk-chg new">NEW</span>`),
    hlCard(tt('rank.all_time_best'), rcO, (x) => `<b>${x.rank}</b>${chg(x.rank, x.prev)}`),
    hlCard(tt('rank.falls'), dnO, (x) => `<b>${x.prev} → ${x.rank}</b><span class="rk-chg down">▼${x.rank - x.prev}</span>`),
    ...stores.map(oneCard)].filter(Boolean).slice(0, 3).join('');
  const hl = highlights ? `<div class="rk-hl">${highlights}</div>` : '';
  const top3 = ios.slice(0, 3).map((r) => S.nameOf('ios', r));
  const lead = `${tt('rank.app_store_1_2_3', { cname, chartName, p2: top3[0] || '-', p3: top3[1] || '-', p4: top3[2] || '-', p5: hasAnd && and[0] ? `${tt('genres.google_play_1', { p0: S.nameOf('android', and[0]) })}` : '', p6: tsText(today.ts) })}`;
  const cols = storeCols(S, C, country, chart, { podium: true, linkStoreHeaders: true }, stores);
  const currentHref = countryHref(country, chart);
  const updated = updatedLine(S, country, stores[0], chart);
  const storeLinks = `<div class="rk-toolbar rk-store-bar"><div class="rk-tabs rk-store-links" role="navigation" aria-label="${tt('rank.store_chart_nav')}">${['grossing', 'free'].flatMap((ch) => stores.filter((s) => ((ch === 'free' ? today.rowsFree : today.rows)[country][s] || []).length > 0).map((s) => { const href = canonicalStoreHref(country, s, ch); const active = href === currentHref; return `<a${active ? ' class="active" aria-current="page"' : ''} href="${href}">${tt(ch === 'free' ? 'rank.store_tab_free' : 'rank.store_tab_grossing', { store: STORES[s] })}</a>`; })).join('')}</div></div>`;

  if (isFree) {
    const i18n = require('../../i18n');
    const built = (href) => i18n.editionHasPage(i18n.currentEdition().code, href);
    const related = (href, html) => (built(href) ? `<a href="${href}">${html}</a>` : '');
    const links = `<div class="rk-card"><h2>${tt('rank.related_rankings')}</h2><div class="rk-links"><a href="${countryHref(country)}">${tt('rank.revenue_rankings', { cname })} <span>${tt('rank.app_store_and_google_play')}</span></a>${related('/rankings/genres/subculture/', `${tt('rank.subculture_game_rankings')} <span>${tt('rank.collectible_anime_style_and_anime')}</span>`)}${related(`/rankings/monthly/${S.latestMonth}/`, `${tt('rank.monthly_revenue_rankings', { latestMonth: formatYearMonth(S.latestMonth) })} <span>${tt('rank.combined_ranking_based_on_the')}</span>`)}</div></div>`;
    // 화면 h1은 '모바일'을 뺀다 — 상단 탭이 이미 '모바일'이라 중복 (2026-09-09). <title>·메타·키워드는 검색 유입용으로 유지.
    const body = `<div class="rk-head"><h1>${tt('rank.game_popularity_rankings', { cname })}</h1>${updated}</div>
${subnav(S, 'free')}
<div class="rk-toolbar">${countryTabs(country, 'free')}</div>
${storeLinks}
${hl}
${cols}
${links}`;
    const canonical = `${siteBaseUrl}${countryHref(country, 'free')}`;
    return shell(S, {
      body,
      title: `${tt('rank.mobile_game_popularity_rankings_top', { p0: country === homeCountry() ? '' : `${cname} `, date: formatDay(today.date) })}`,
      description: lead,
      keywords: `${tt('rank.mobile_game_popularity_rankings_app', { cname })}`,
      canonical,
      crumbs: [{ name: tt('layout.popular_free'), url: `${siteBaseUrl}/rankings/free/` }, ...(country === homeCountry() ? [] : [{ name: cname, url: canonical }])],
    });
  }

  // The stores the page's charts come from: China has no Google Play chart.
  const twoStores = stores.includes('android');
  const where = tt(`rank.where_${country}`);
  const body = `<div class="rk-head"><h1>${country === homeCountry() ? tt('rank.game_revenue_rankings_4') : `${tt('rank.game_revenue_rankings_3', { where })}`}</h1>${updated}</div>
${subnav(S, 'rank')}
<div class="rk-toolbar">${countryTabs(country)}</div>
${storeLinks}
${hl}
${cols}${require('../components/revenue-reference').renderBandTable(country)}`;
  const canonical = `${siteBaseUrl}${countryHref(country)}`;
  return shell(S, {
    body,
    // Search wording ("top-grossing mobile games"), no date: the URL always shows today's chart. The home market's page names no country.
    title: tt(country === homeCountry() ? 'rank.mobile_game_revenue_rankings_top_2' : 'rank.title_country', { where, stores: tt(twoStores ? 'rank.stores_both' : 'rank.stores_ios') }),
    description: lead,
    keywords: `${tt('rank.mobile_game_revenue_rankings_app', { cname })}`,
    canonical,
    crumbs: country === homeCountry() ? [] : [{ name: cname, url: canonical }],
    dataset: country === homeCountry() ? { country, description: tt('rank.dataset_grossing', { country: cname, stores: datasetStores(S, country) }) } : null,
  });
}

// ---------- 1b. 국가 × 스토어 × 차트 전용 페이지 (/rankings/{cc}/{store}/{chart}/) ----------
function renderStoreChart(country, store, chart = 'grossing') {
  const S = loadRankStats();
  const { today } = S;
  const isFree = chart === 'free';
  const rows = ((isFree ? today.rowsFree : today.rows)[country] || {})[store] || [];
  if (!rows.length) return null;

  const C = makeCtx(S);
  const cname = COUNTRIES[country];
  const shortCountry = tt(`rank.short_${country}`);
  const storeName = STORES[store];
  const hasAnd = ((isFree ? today.rowsFree : today.rows)[country].android || []).length > 0;
  const stores = hasAnd ? ['android', 'ios'] : ['ios'];
  const dateText = formatDay(today.date);
  const mv = S.movers(country, store, chart);

  const top = rows[0];
  const streak = top ? (isFree ? S.freeStreakAtOne(country, store, top.appId) : S.streakAtOne(country, store, top.appId)) : 0;
  const summaryParts = [];
  if (top) {
    const topName = esc(S.nameOf(store, top));
    summaryParts.push(streak > 1 ? tt('rank.summary_leader_streak', { name: topName, days: streak }) : tt('rank.summary_leader_one', { name: topName }));
  }
  if (mv.up[0]) summaryParts.push(tt('rank.summary_mover_up', { name: esc(S.nameOf(store, mv.up[0].r)), jump: mv.up[0].prev - mv.up[0].rank, rank: mv.up[0].rank }));
  if (mv.freshCount > 0 && mv.freshTop) {
    summaryParts.push(mv.freshCount === 1
      ? tt('rank.summary_new_entries_one', { name: esc(S.nameOf(store, mv.freshTop.r)), rank: mv.freshTop.rank })
      : tt('rank.summary_new_entries', { count: mv.freshCount, name: esc(S.nameOf(store, mv.freshTop.r)), rank: mv.freshTop.rank }));
  }
  const summary = summaryParts.length ? `<p class="rk-lead">${summaryParts.join(' ')}</p>` : '';

  const hlCard = (label, x, val) => {
    if (!x) return '';
    const g = S.gameOf(store, x.r);
    const href = C.hrefOf(g);
    const tag = href ? 'a' : 'div';
    return `<${tag} class="rk-hl-card"${href ? ` href="${href}"` : ''}><img src="${esc(C.iconOf(x.r, g))}" alt="" width="40" height="40" loading="lazy" decoding="async"><div class="tx"><span class="lb">${label} · ${storeName}</span><span class="nm" data-name>${esc(S.nameOf(store, x.r))}</span></div><div class="vl">${val(x)}</div></${tag}>`;
  };
  const oneCard = top ? hlCard(tt('trend.rank_one'), { r: top, rank: 1 }, () => (streak > 1 ? `<b>${tt('rank.days_9', { p0: streak })}</b>` : '<b>1</b>')) : '';
  const highlights = [
    hlCard(tt('rank.rises'), mv.up[0], (x) => `<b>${x.prev} → ${x.rank}</b><span class="rk-chg up">▲${x.prev - x.rank}</span>`),
    hlCard(tt('rank.new_entries'), mv.fresh[0], (x) => `<b>${x.rank}</b><span class="rk-chg new">NEW</span>`),
    isFree ? '' : hlCard(tt('rank.all_time_best'), mv.record[0], (x) => `<b>${x.rank}</b>${chg(x.rank, x.prev)}`),
    hlCard(tt('rank.falls'), mv.down[0], (x) => `<b>${x.prev} → ${x.rank}</b><span class="rk-chg down">▼${x.rank - x.prev}</span>`),
    oneCard,
  ].filter(Boolean).slice(0, 3).join('');
  const hl = highlights ? `<div class="rk-hl">${highlights}</div>` : '';

  const overviewCanonical = hasAnd;
  const storeTabs = `<div class="rk-tabs rk-store-links" role="navigation" aria-label="${tt('rank.store_chart_nav')}">${overviewCanonical ? `<a href="${countryHref(country, chart)}">${tt('rank.overview_tab', { country: shortCountry })}</a>` : ''}${['grossing', 'free'].flatMap((ch) => stores.filter((s) => ((ch === 'free' ? today.rowsFree : today.rows)[country][s] || []).length > 0).map((s) => `<a class="${s === store && ch === chart ? 'active' : ''}"${s === store && ch === chart ? ' aria-current="page"' : ''} href="${canonicalStoreHref(country, s, ch)}">${tt(ch === 'free' ? 'rank.store_tab_free' : 'rank.store_tab_grossing', { store: STORES[s] })}</a>`)).join('')}</div>`;
  const siblingCountryTabs = `<div class="rk-tabs" role="navigation" aria-label="${tt('rank.country')}">${orderedCountries().filter((c) => (((isFree ? today.rowsFree : today.rows)[c] || {})[store] || []).length > 0).map((c) => `<a class="${c === country ? 'active' : ''}"${c === country ? ' aria-current="page"' : ''} href="${canonicalStoreHref(c, store, chart)}">${COUNTRIES[c]}</a>`).join('')}</div>`;

  const cols = storeCols(S, C, country, chart, { podium: true }, [store]);
  const otherStore = store === 'ios' ? 'android' : 'ios';
  const otherChart = isFree ? 'grossing' : 'free';
  const siblingLinks = [];
  if (((isFree ? today.rowsFree : today.rows)[country][otherStore] || []).length > 0) {
    siblingLinks.push(`<a href="${canonicalStoreHref(country, otherStore, chart)}">${tt(isFree ? 'rank.store_h1_free' : 'rank.store_h1_grossing', { country: shortCountry, store: STORES[otherStore] })}</a>`);
  }
  if (((otherChart === 'free' ? today.rowsFree : today.rows)[country][store] || []).length > 0) {
    siblingLinks.push(`<a href="${canonicalStoreHref(country, store, otherChart)}">${tt(otherChart === 'free' ? 'rank.store_h1_free' : 'rank.store_h1_grossing', { country: shortCountry, store: storeName })}</a>`);
  }
  if (overviewCanonical) siblingLinks.push(`<a href="${countryHref(country, chart)}">${tt('rank.overview_tab', { country: shortCountry })}</a>`);
  if (store === 'android' && (((isFree ? today.rowsFree : today.rows).cn || {}).ios || []).length > 0) {
    siblingLinks.push(`<a href="${canonicalStoreHref('cn', 'ios', chart)}">${tt(isFree ? 'rank.store_h1_free' : 'rank.store_h1_grossing', { country: tt('rank.short_cn'), store: STORES.ios })}</a>`);
  }
  siblingLinks.push(`<a href="/steam/most-played/">${tt('steam.most_played_h1')}</a>`);
  siblingLinks.push(`<a href="/rankings/global/">${tt('layout.global')}</a>`);
  const bottomNav = `<div class="rk-card"><h2>${tt('rank.sibling_charts')}</h2><div class="rk-links-row">${siblingLinks.join('')}</div></div>`;

  const title = tt(isFree ? 'rank.store_title_free' : 'rank.store_title_grossing', { country: shortCountry, store: storeName });
  const h1 = tt(isFree ? 'rank.store_h1_free' : 'rank.store_h1_grossing', { country: shortCountry, store: storeName });
  const top3 = rows.slice(0, 3).map((r) => S.nameOf(store, r));
  const description = tt(isFree ? 'rank.store_desc_free' : 'rank.store_desc_grossing', { country: shortCountry, store: storeName, n1: top3[0] || '-', n2: top3[1] || '-', n3: top3[2] || '-', date: dateText });
  const keywords = tt(isFree ? 'rank.store_keywords_free' : 'rank.store_keywords_grossing', { country: shortCountry, store: storeName });
  const canonical = `${siteBaseUrl}${canonicalStoreHref(country, store, chart)}`;
  const body = `<div class="rk-head"><h1>${h1}</h1>${updatedLine(S, country, store, chart)}</div>
${subnav(S, isFree ? 'free' : 'rank')}
${summary}
<div class="rk-toolbar">${siblingCountryTabs}</div>
<div class="rk-toolbar rk-store-bar">${storeTabs}</div>
${hl}
${cols}
${bottomNav}`;
  const crumbs = [
    ...(isFree ? [{ name: tt('layout.popular_free'), url: `${siteBaseUrl}/rankings/free/` }] : []),
    ...(overviewCanonical && country !== homeCountry() ? [{ name: cname, url: `${siteBaseUrl}${countryHref(country, chart)}` }] : []),
    { name: `${shortCountry} ${storeName} ${tt(isFree ? 'rank.chart_label_free' : 'rank.chart_label_grossing')}`, url: canonical },
  ];
  return shell(S, {
    body,
    title,
    description,
    keywords,
    canonical,
    crumbs,
    dataset: isFree ? null : { country, description: tt('rank.dataset_grossing', { country: cname, stores: storeName }) },
  });
}

// ---------- 2. 월간 통합 ----------
// ---------- 1c. 지난 날짜 차트 (/rankings/history/?chart=<country>_<store>_<chart>&date=YYYY-MM-DD) ----------
// One page for every chart and day: the browser reads the day's file (docs/rankings-data/, src/build/rank-history-data.js).
// noindex: what it shows depends on the query, and each day is a near-copy of the chart pages.
function initRankHistory() {
  const root = document.currentScript.previousElementSibling;
  const cfg = JSON.parse(root.querySelector('[type="application/json"]').textContent);
  const select = root.querySelector('select'), input = root.querySelector('input'), list = root.querySelector('ol');
  const heading = root.querySelector('h2'), status = root.querySelector('[role="status"]');
  const steps = [...root.querySelectorAll('[data-step]')];
  const prefix = location.pathname.replace(/\/rankings\/history\/.*$/, '');
  const query = new URLSearchParams(location.search);
  const dayText = new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'long', timeZone: 'UTC' });
  // The latest chart day on or before the asked one (a day without a collection has no file), else the first.
  const dayAt = (value) => cfg.dates.reduce((found, d) => (d <= value ? d : found), cfg.dates[0]);
  let chart = cfg.charts[query.get('chart')] ? query.get('chart') : cfg.chart;
  let date = dayAt(query.get('date') || cfg.dates[cfg.dates.length - 1]);
  let turn = 0;
  const files = new Map();
  const file = (name) => {
    if (!files.has(name)) files.set(name, fetch(`/rankings-data/${name}.json`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }));
    return files.get(name);
  };
  // A day's lists index into the apps of its month.
  const load = (d) => Promise.all([file(d), file(`apps-${d.slice(0, 7)}`)]).then(([day, apps]) => ({ lists: day.lists, apps }));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const draw = (day, before) => {
    const prev = new Map();
    if (before) (before.lists[chart] || []).forEach((i, n) => { if (i >= 0) prev.set(before.apps[i][0], n + 1); });
    list.replaceChildren(...(day.lists[chart] || []).map((i, n) => {
      if (i < 0) return null;
      const [id, title, developer, icon, slug] = day.apps[i];
      const rank = n + 1;
      const li = el('li');
      const img = el('img');
      if (icon) img.src = icon;
      img.alt = ''; img.width = 56; img.height = 56; img.loading = 'lazy'; img.decoding = 'async';
      const name = el(slug ? 'a' : 'span', '', title);
      if (slug) name.href = `${prefix}/games/${encodeURI(slug)}/`;
      const nm = el('div', 'nm');
      nm.append(name, el('span', 'dv', developer));
      const rt = el('div', 'rt');
      if (before && id) {
        const p = prev.get(id);
        rt.append(p == null ? el('span', 'rk-chg new', 'NEW') : p > rank ? el('span', 'rk-chg up', `▲${p - rank}`) : p < rank ? el('span', 'rk-chg down', `▼${rank - p}`) : el('span', 'rk-chg same', '='));
      }
      li.append(el('span', `rk-rk${rank <= 3 ? ' top' : ''}`, rank), img, nm, rt);
      return li;
    }).filter(Boolean));
  };
  const show = () => {
    const at = cfg.dates.indexOf(date), mine = ++turn;
    select.value = chart; input.value = date;
    steps.forEach((b) => { const to = at + Number(b.dataset.step); b.disabled = to < 0 || to >= cfg.dates.length; });
    heading.textContent = `${cfg.charts[chart]} — ${dayText.format(new Date(date))}`;
    history.replaceState(null, '', `?chart=${chart}&date=${date}`);
    Promise.all([load(date), at > 0 ? load(cfg.dates[at - 1]) : null]).then(([day, before]) => {
      if (mine !== turn) return;
      draw(day, before);
      status.textContent = (day.lists[chart] || []).length ? '' : cfg.text.none;
    }, () => {
      if (mine !== turn) return;
      list.replaceChildren();
      status.textContent = cfg.text.failed;
    });
  };
  select.addEventListener('change', () => { chart = select.value; show(); });
  input.addEventListener('change', () => { if (input.value) { date = dayAt(input.value); show(); } });
  steps.forEach((b) => b.addEventListener('click', () => { date = cfg.dates[cfg.dates.indexOf(date) + Number(b.dataset.step)]; show(); }));
  show();
}
function renderHistory() {
  const S = loadRankStats();
  const specs = storeChartSpecs(S);
  const label = (sp) => tt(sp.chart === 'free' ? 'rank.store_h1_free' : 'rank.store_h1_grossing', { country: tt(`rank.short_${sp.country}`), store: STORES[sp.store] });
  const home = specs.find((sp) => sp.country === homeCountry() && sp.chart === 'grossing') || specs[0];
  const dates = S.days.map((d) => d.date);
  const config = {
    charts: Object.fromEntries(specs.map((sp) => [chartKey(sp.country, sp.store, sp.chart), label(sp)])),
    chart: chartKey(home.country, home.store, home.chart),
    dates,
    text: { none: tt('rank.history_none'), failed: tt('rank.history_failed') },
  };
  const options = orderedCountries().flatMap((c) => specs.filter((sp) => sp.country === c)).map((sp) => `<option value="${chartKey(sp.country, sp.store, sp.chart)}">${esc(label(sp))}</option>`).join('');
  const body = `<div class="rk-head"><h1>${tt('rank.history_title')}</h1><span class="rk-sub">${tt('rank.history_desc')}</span></div>
${subnav(S, '')}
<div class="rk-card rk-history"><div class="rk-history-bar"><select aria-label="${tt('rank.store_chart_nav')}">${options}</select><span class="rk-history-days"><button type="button" data-step="-1" aria-label="${tt('rank.history_prev')}">‹</button><input type="date" min="${dates[0]}" max="${dates[dates.length - 1]}" aria-label="${tt('rank.date')}"><button type="button" data-step="1" aria-label="${tt('rank.history_next')}">›</button></span></div><h2></h2><p class="rk-note" role="status" aria-live="polite"></p><ol class="rk-list"></ol><script type="application/json">${JSON.stringify(config).replace(/</g, '\\u003c')}</script></div><script>(${initRankHistory.toString()})();</script>`;
  const canonical = `${siteBaseUrl}/rankings/history/`;
  return shell(S, { body, title: tt('rank.history_title'), description: tt('rank.history_desc'), canonical, crumbs: [{ name: tt('rank.history_title'), url: canonical }], noindex: true });
}

const prevMonthOf = (month) => { const [y, m] = month.split('-').map(Number); return `${m === 1 ? y - 1 : y}-${String(m === 1 ? 12 : m - 1).padStart(2, '0')}`; };
// One game of a monthly list. rank: its place in the list; prev: its place in the same list the month before (none: new);
// overall: its place in the month's combined ranking, shown when the list is a genre's.
function monthItem(S, C, country, a, rank, prev, overall = null) {
  const trend = S.monthlyAvg(country, a.row.appId, a.store); const g = a.game;
  return `<li${rank <= 3 ? ` class="rk-pod rk-pod${rank}"` : ''}><span class="rk-rk ${rank <= 3 ? 'top' : ''}">${rank}</span><img src="${esc(C.iconOf(a.row, g))}" alt="" width="56" height="56" loading="lazy" decoding="async"><div class="nm">${C.nameLink(a.store, a.row)}<span class="dv">${overall ? `<span class="rk-genre-overall">${tt('rank.overall_2', { rank: overall })}</span> · ` : ''}<span data-name>${esc(a.row.developer || (g && g.developer) || '')}</span>${a.ones ? `<span class="rk-streak">${tt('rank.1_for_days', { ones: a.ones })}</span>` : ''}</span></div><span class="num"><b>${fmt1(avg(a.android))}</b><i>${tt('genres.google_play_average')}</i></span><span class="num"><b>${fmt1(avg(a.ios))}</b><i>${tt('genres.app_store_average')}</i></span><div class="rt">${chg(rank, prev)}<span class="sub">${prev ? `${tt('rank.prev_month_3', { p: prev })}` : tt('rank.new')}</span></div>${sparkline(trend, { cap: 200, color: trendColor(trend) })}</li>`;
}

// cur: the month's stats (null without data), list: its combined list; prevRank: game key → its rank the month before.
function monthRanking(S, month, country) {
  const cur = S.monthStats(month, country), prev = S.monthStats(prevMonthOf(month), country);
  return { cur, list: cur ? cur.list : [], prevRank: new Map((prev ? prev.list : []).map((a) => [a.key, a.rank])) };
}
function renderMonthly(month, country = 'kr') {
  const S = loadRankStats();
  const C = makeCtx(S);
  const { cur, prevRank } = monthRanking(S, month, country);
  if (!cur || !cur.list.length) return null;
  const [y, m] = month.split('-').map(Number);
  const nameA = (a) => esc(S.nameOf(a.store, a.row));
  const nameSpan = (a) => `<span data-name>${nameA(a)}</span>`;
  const withPrev = cur.list.filter((a) => prevRank.has(a.key));
  const riser = withPrev.filter((a) => a.rank <= 100).sort((a, b) => (prevRank.get(b.key) - b.rank) - (prevRank.get(a.key) - a.rank)).slice(0, 3);
  const faller = withPrev.filter((a) => prevRank.get(a.key) <= 100).sort((a, b) => (b.rank - prevRank.get(b.key)) - (a.rank - prevRank.get(a.key))).slice(0, 3);
  const entrants = cur.list.filter((a) => a.rank <= 100 && !prevRank.has(a.key)).slice(0, 3);
  const ones = cur.list.filter((a) => a.ones > 0).sort((a, b) => b.ones - a.ones).slice(0, 3);
  const tk = (label, a, val) => C.tick(label, a && a.row, a && a.store, a ? val(a) : '', a && a.game);
  const ticker = `<div class="rk-ticker">${tk(tt('rank.biggest_gains_this_month'), riser[0], (a) => `<span class="rk-chg up">▲${prevRank.get(a.key) - a.rank}</span>`)}${tk(tt('rank.biggest_drops_this_month'), faller[0], (a) => `<span class="rk-chg down">▼${a.rank - prevRank.get(a.key)}</span>`)}${tk(tt('rank.new_entries'), entrants[0], () => '<span class="rk-chg new">NEW</span>')}${tk(tt('rank.days_at_1'), ones[0], (a) => `<span class="rk-chg same">${tt('rank.days_8', { ones: a.ones })}</span>`)}</div>`;

  const monthList = `<ol class="rk-list wide rk-pods">${cur.list.slice(0, 100).map((a) => monthItem(S, C, country, a, a.rank, prevRank.get(a.key))).join('')}</ol>`;

  const pub = new Map();
  for (const a of cur.list.slice(0, 100)) { const d = a.row.developer || (a.game && a.game.developer) || tt('rank.other'); const p = pub.get(d) || { n: 0, best: 999 }; p.n++; p.best = Math.min(p.best, a.rank); pub.set(d, p); }
  const pubTop = [...pub.entries()].sort((a, b) => b[1].n - a[1].n || a[1].best - b[1].best).slice(0, 10);
  const pubCard = `<div class="rk-card rk-month-publishers"><h2>${tt('rank.totals_by_publisher')} <small>${tt('rank.based_on_top_100')}</small></h2><table class="rk-table"><thead><tr><th class="rank">#</th><th>${tt('layout.publishers')}</th><th class="c">${tt('rank.games')}</th><th class="c">${tt('home.best_rank')}</th></tr></thead><tbody>${pubTop.map(([d, p], i) => `<tr><td class="rk-rank">${i + 1}</td><td>${publisherMark(d)}</td><td class="c">${p.n}</td><td class="c">${tt('rank.best_rank_number', { best: p.best })}</td></tr>`).join('')}</tbody></table></div>`;

  const top = cur.list[0];
  const faq = `<aside class="rk-card rk-month-brief"><h2>${tt('rank.monthly_ranking_summary', { m })} <small>${tt('rank.days_counted', { n: cur.n })}</small></h2><dl>
<div><dt>${tt('rank.monthly_combined_1')}</dt><dd><strong data-name>${nameA(top)}</strong><span>${tt('rank.app_store_avg_google_play', { p0: fmt1(avg(top.ios)), p1: fmt1(avg(top.android)) })}</span></dd></div>
<div><dt>${tt('rank.biggest_rise_vs_previous_month')}</dt><dd>${riser[0] ? `<strong data-name>${nameA(riser[0])}</strong><span>${tt('rank.prev_month_2', { p0: prevRank.get(riser[0].key), rank: riser[0].rank })}</span>` : tt('rank.no_comparison_data')}</dd></div>
<div><dt>${tt('rank.new_top_100_entries')}</dt><dd>${entrants.length ? entrants.map((a) => `<span>${nameSpan(a)} <b>${tt('genres.rank_number', { rank: a.rank })}</b></span>`).join('') : tt('rank.none')}</dd></div>
<div><dt>${tt('rank.most_days_at_1_on')}</dt><dd>${ones[0] ? `<strong data-name>${nameA(ones[0])}</strong><span>${tt('rank.days_8', { ones: ones[0].ones })}</span>` : tt('rank.no_record_at_1')}</dd></div>
</dl></aside>`;

  const monthLinks = S.builtMonths.filter((mo) => require('../../i18n').editionHasPage(require('../../i18n').currentEdition().code, `/rankings/monthly/${mo}/`));
  const lead = `${tt('rank.monthly_combined_ranking_for_in', { y, m, p2: COUNTRIES[country], p3: nameA(top), p4: cur.list[1] ? nameA(cur.list[1]) : '-', p5: cur.list[2] ? nameA(cur.list[2]) : '-', n: cur.n, length: cur.list.filter((a) => a.rank <= 100 && !prevRank.has(a.key)).length })}`;
  const body = `<div class="rk-head"><h1>${tt('rank.game_revenue_rankings_2', { month: formatYearMonth(month) })}</h1></div>
${subnav(S, 'monthly')}
${monthPicks(monthLinks, month, (mo) => `/rankings/monthly/${mo}/`, 'all')}
<div class="rk-colh rk-listh"><h2>${tt('rank.monthly_combined_top_100')}</h2><small>${tt('rank.daily_average_of_two_stores')}</small></div>
${monthList}
<div class="rk-note">${tt('rank.days_outside_the_chart_beyond')}</div>
<div class="rk-grid2 rk-month-summary">${pubCard}${faq}</div>`;
  const canonical = `${siteBaseUrl}/rankings/monthly/${month}/`;
  return shell(S, {
    body,
    title: tt('rank.mobile_game_revenue_rankings_top', { month: formatYearMonth(month) }),
    description: lead,
    keywords: `${tt('rank.mobile_game_revenue_rankings_game', { y, m, m2: m })}`,
    shareImage: shareImageUrl(month, 'all'),
    canonical,
    crumbs: [{ name: `${tt('rank.year_month', { y, m })}`, url: canonical }],
    // A completed month's data ends on its last day (the sitemap's lastmod too, src/build/editions.js).
    dataset: { country, description: tt('rank.dataset_monthly', { country: COUNTRIES[country], stores: datasetStores(S, country) }), dateModified: S.daysIn(month).at(-1).date },
  });
}

// ---------- 2b. 월간 장르 순위 (/rankings/monthly/YYYY-MM/<genre>/) ----------
// A genre's games in the month's combined ranking, in that order. A month gets a page for each genre with at least
// MONTH_GENRE_MIN of them: a shorter list says little that the month's combined page does not.
const MONTH_GENRE_MIN = 10;
const MONTH_GENRE_COLORS = ['#0071e3', '#d43e42', '#159668', '#b45309', '#7c5cd6'];
// list: the genre's games of the month; prevRank: game key → its place in the genre's list the month before.
function monthGenreRanking(S, month, id, country) {
  const { matches } = require('../../rank/genres').loadGenres();
  const ofMonth = (mo) => (S.monthStats(mo, country) || { list: [] }).list.filter((a) => matches(a.game, id));
  return { list: ofMonth(month), prevRank: new Map(ofMonth(prevMonthOf(month)).map((a, i) => [a.key, i + 1])) };
}
// '<month>/<genre id>' of every genre page of the market's built months (the plan's monthlyGenres).
function monthlyGenreKeys(S, country) {
  const { categories, matches } = require('../../rank/genres').loadGenres();
  return S.builtMonthsFor(country).flatMap((mo) => {
    const { list } = S.monthStats(mo, country);
    return categories.filter((c) => list.filter((a) => matches(a.game, c.id)).length >= MONTH_GENRE_MIN).map((c) => `${mo}/${c.id}`);
  });
}
// Period, genre and theme buttons of a month's pages: months are the ones whose page hrefOf(month) is built, the genre
// menus the month's combined page ("All") and its genre pages. active: the page's genre id, 'all' on the combined page.
function monthPicks(months, month, hrefOf, active) {
  return rankPicks([periodPick(months, month, hrefOf), ...categoryPicks({ allHref: `/rankings/monthly/${month}/`, hrefOf: (id) => `/rankings/monthly/${month}/${id}/`, active })]);
}
// Opening sentences from the data: the month's #1 and its place the month before, the biggest climb into the genre's top 10,
// and how many of the genre's games charted. name(a) renders a game's name (escaped; marked up on the page).
function monthGenreLead(S, month, id, { list, prevRank }, name) {
  const label = tt(`genre_noun.${id}`);
  const top = list[0], topPrev = prevRank.get(top.key);
  const riser = list.slice(0, 10).map((a, i) => ({ a, rank: i + 1, from: prevRank.get(a.key) })).filter((r) => r.a !== top && r.from > r.rank).sort((x, y) => (y.from - y.rank) - (x.from - x.rank))[0];
  return [
    tt('rank.mg_lead_top', { month: formatYearMonth(month), label, name: name(top) }),
    topPrev === 1 ? tt('rank.mg_lead_kept') : topPrev ? tt('rank.mg_lead_prev', { p: topPrev }) : '',
    riser ? tt('rank.mg_lead_riser', { name: name(riser.a), from: riser.from, to: riser.rank }) : '',
    tt('rank.mg_lead_count', { label, n: list.length }),
  ].filter(Boolean).join(tt('game.desc_join'));
}
// Daily ranks of the genre's top 5 through the month on one store (the App Store where the market has no Google Play chart),
// drawn like the game page's trend chart: a desktop and a mobile SVG, one shown by width (.rk-chart-dual).
function monthGenreChart(S, month, country, games) {
  const store = S.singleStoreCountries.includes(country) ? 'ios' : 'android';
  const days = S.daysIn(month), labels = days.map((d) => d.date), last = labels.length - 1;
  const series = games.map((a, i) => ({ name: S.nameOf(a.store, a.row), color: MONTH_GENRE_COLORS[i], values: days.map((d) => { const at = (d.rows[country][store] || []).findIndex((r) => r && r.appId && S.keyOf(store, r) === a.key); return at < 0 ? null : at + 1; }) }));
  const most = Math.max(5, ...series.flatMap((s) => s.values).filter((v) => v != null));
  const yMax = most <= 10 ? 10 : most <= 25 ? 25 : most <= 50 ? 50 : most <= 100 ? 100 : 200;
  const yTicks = { 10: [1, 3, 5, 10], 25: [1, 5, 10, 25], 50: [1, 10, 25, 50], 100: [1, 10, 25, 50, 100], 200: [1, 50, 100, 150, 200] }[yMax];
  const aria = `${tt('rank.mg_chart_title')} · ${STORES[store]}`;
  const draw = ({ W, H, left, fs, mobile = false }) => {
    const R = 12, T = 12, B = 28;
    const x = (i) => left + (i / Math.max(last, 1)) * (W - left - R);
    const y = (r) => T + ((r - 1) / (yMax - 1)) * (H - T - B);
    const grid = yTicks.map((r) => `<line x1="${left}" x2="${W - R}" y1="${y(r)}" y2="${y(r)}" stroke="var(--rk-line)"/><text x="${left - 6}" y="${y(r) + 4}" font-size="${fs}" fill="var(--rk-dim)" text-anchor="end">${r}</text>`).join('');
    const ticks = [...new Set(mobile ? [0, last] : [0, Math.floor(last / 3), Math.floor((2 * last) / 3), last])].map((i) => `<text x="${x(i)}" y="${H - 8}" font-size="${fs}" fill="var(--rk-dim)" text-anchor="${i === 0 ? 'start' : i === last ? 'end' : 'middle'}">${formatMonthDay(labels[i])}</text>`).join('');
    const lines = series.map((s, si) => {
      let d = '', open = false;
      const dots = [];
      s.values.forEach((r, i) => {
        if (r == null) { open = false; return; }
        d += `${open ? 'L' : 'M'}${x(i).toFixed(1)} ${y(r).toFixed(1)} `; open = true;
        if ((i === 0 || s.values[i - 1] == null) && (i === last || s.values[i + 1] == null)) dots.push(`<circle data-rank-series="${si}" cx="${x(i).toFixed(1)}" cy="${y(r).toFixed(1)}" r="4" fill="${s.color}"/>`);
      });
      return (d ? `<path data-rank-series="${si}" d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>` : '') + dots.join('');
    }).join('');
    return interactiveRankChart(`<svg class="rk-chartsvg${mobile ? ' rk-chartsvg-m' : ''}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">${grid}${ticks}${lines}</svg>`, labels, series, labels.map((_, i) => x(i)), labels.map((d) => formatDay(d)), true);
  };
  return { store, html: `<div class="rk-chart rk-chart-dual"><div class="rk-chart-d">${draw({ W: 1040, H: 260, left: 36, fs: 11 })}</div><div class="rk-chart-m">${draw({ W: 360, H: 220, left: 34, fs: 12, mobile: true })}</div>${deferredRankChartsScript()}</div>` };
}
// A card image's path below the edition prefix; the build writes the cards there next to the game badges (src/build/editions.js).
const monthlyCardPath = (month, id, n) => `/badge/monthly/${month}/${id}-top${n}.svg`;
// A month's page picture (og:image) beside the cards, id 'all' for the combined page; the build writes it as PNG.
const monthlySharePath = (month, id) => `/badge/monthly/${month}/${id}-share.png`;
const shareImageUrl = (month, id) => { const i18n = require('../../i18n'); return `${i18n.SITE_ORIGIN}${i18n.currentEdition().prefix}${monthlySharePath(month, id)}`; };
// The share dialog's behaviour: size switch, copy of the HTML, and a PNG download drawn from the SVG card (twice its size).
const MCARD_SCRIPT = `(function(){var d=document.currentScript.previousElementSibling,c=JSON.parse(d.querySelector('script[type="application/json"]').textContent),img=d.querySelector('.rk-mcard-preview img'),code=d.querySelector('.rk-mcard-code'),copy=d.querySelector('[data-mcard-copy]'),label=copy.textContent;function cur(){return c[d.querySelector('input[name="rk-mcard-n"]:checked').value];}document.querySelectorAll('[data-mcard-open]').forEach(function(b){b.addEventListener('click',function(){d.showModal();});});d.querySelector('[data-mcard-close]').addEventListener('click',function(){d.close();});d.addEventListener('click',function(e){if(e.target===d)d.close();});d.querySelectorAll('input[name="rk-mcard-n"]').forEach(function(r){r.addEventListener('change',function(){var x=cur();img.src=x.src;img.height=x.h;img.alt=x.alt;code.value=x.html;});});code.addEventListener('focus',function(){code.select();});copy.addEventListener('click',function(){var done=function(){copy.textContent=copy.dataset.copied;setTimeout(function(){copy.textContent=label;},1800);};var fallback=function(){code.select();document.execCommand('copy');done();};if(navigator.clipboard)navigator.clipboard.writeText(code.value).then(done,fallback);else fallback();});d.querySelector('[data-mcard-save]').addEventListener('click',function(){var x=cur();fetch(x.src).then(function(r){return r.text();}).then(function(svg){var u=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'})),im=new Image();im.onload=function(){var cv=document.createElement('canvas');cv.width=im.width*2;cv.height=im.height*2;var g=cv.getContext('2d');g.scale(2,2);g.drawImage(im,0,0);URL.revokeObjectURL(u);cv.toBlob(function(b){var a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=x.file;a.click();},'image/png');};im.src=u;});});})();`;
// The "embed" button and dialog: the TOP 5 / TOP 10 card images with the HTML that links them back to the page.
function monthGenreShare(month, id, title, pageUrl) {
  const i18n = require('../../i18n');
  const prefix = i18n.currentEdition().prefix;
  const cards = Object.fromEntries(CARD_SIZES.map((n) => {
    const src = `${prefix}${monthlyCardPath(month, id, n)}`;
    const alt = tt('rank.mcard_alt', { title, n });
    return [n, { src, h: cardHeight(n), alt, file: `gamerscroll-${month}-${id}-top${n}.png`, html: `<a href="${pageUrl}"><img src="${i18n.SITE_ORIGIN}${src}" alt="${esc(alt)}" width="${CARD_WIDTH}" height="${cardHeight(n)}"></a>` }];
  }));
  const first = cards[CARD_SIZES[0]];
  return {
    button: `<button type="button" class="rk-mcard-open" data-mcard-open aria-haspopup="dialog">${tt('rank.mcard_button')}</button>`,
    dialog: `<dialog class="rk-mcard" aria-labelledby="rk-mcard-title"><div class="rk-mcard-head"><h2 id="rk-mcard-title">${tt('rank.mcard_title')}</h2><button type="button" class="rk-mcard-close" data-mcard-close aria-label="${tt('rank.mcard_close')}">×</button></div><p class="rk-mcard-desc">${tt('rank.mcard_desc')}</p><div class="rk-mcard-sizes" role="radiogroup" aria-label="${tt('rank.mcard_size')}">${CARD_SIZES.map((n, i) => `<label><input type="radio" name="rk-mcard-n" value="${n}"${i ? '' : ' checked'}><span>TOP ${n}</span></label>`).join('')}</div><div class="rk-mcard-preview"><img src="${first.src}" alt="${esc(first.alt)}" width="${CARD_WIDTH}" height="${first.h}" loading="lazy" decoding="async"></div><textarea class="rk-mcard-code" readonly rows="4" aria-label="HTML">${esc(first.html)}</textarea><div class="rk-mcard-actions"><button type="button" data-mcard-save>${tt('rank.mcard_save')}</button><button type="button" class="rk-mcard-copy" data-mcard-copy data-copied="${tt('rank.mcard_copied')}">${tt('rank.mcard_copy')}</button></div><script type="application/json">${JSON.stringify(cards).replace(/</g, '\\u003c')}</script></dialog><script>${MCARD_SCRIPT}</script>`,
  };
}
function renderMonthlyGenre(month, id, country = 'kr') {
  const S = loadRankStats();
  const C = makeCtx(S);
  const i18n = require('../../i18n');
  const category = require('../../rank/genres').loadGenres().categories.find((c) => c.id === id);
  if (!category) throw new Error(`Unknown genre: ${id}`);
  const ranking = monthGenreRanking(S, month, id, country);
  const { list, prevRank } = ranking;
  if (list.length < MONTH_GENRE_MIN) return null;
  const [y, m] = month.split('-').map(Number);
  const label = tt(`genre_noun.${id}`);
  const title = tt('rank.mg_h1', { month: formatYearMonth(month), label });
  const path = `/rankings/monthly/${month}/${id}/`;
  const canonical = `${siteBaseUrl}${path}`;
  const code = i18n.currentEdition().code;
  const months = S.builtMonths.filter((mo) => i18n.editionHasPage(code, `/rankings/monthly/${mo}/${id}/`));
  const share = monthGenreShare(month, id, title, i18n.absoluteUrl(code, path));
  const chart = monthGenreChart(S, month, country, list.slice(0, 5));
  const body = `<div class="rk-head"><h1>${title}</h1></div>
${subnav(S, 'monthly')}
${monthPicks(months, month, (mo) => `/rankings/monthly/${mo}/${id}/`, id)}
<p class="rk-lead">${monthGenreLead(S, month, id, ranking, (a) => `<span data-name>${esc(S.nameOf(a.store, a.row))}</span>`)}</p>
<div class="rk-colh rk-listh rk-mg-listh"><h2>${tt('rank.mg_list_title', { label })}</h2><small>${tt('rank.daily_average_of_two_stores')} · ${tt('rank.days_counted', { n: S.daysIn(month).length })}</small>${share.button}</div>
<ol class="rk-list wide rk-pods">${list.slice(0, 100).map((a, i) => monthItem(S, C, country, a, i + 1, prevRank.get(a.key), a.rank)).join('')}</ol>
<div class="rk-note">${tt('rank.days_outside_the_chart_beyond')}</div>
<div class="rk-card rk-mg-chart"><h2>${tt('rank.mg_chart_title')} <small>${STORES[chart.store]} · ${formatYearMonth(month)}</small></h2>${chart.html}</div>
${share.dialog}`;
  return shell(S, {
    body,
    title: tt('rank.mg_title', { month: formatYearMonth(month), label }),
    description: monthGenreLead(S, month, id, ranking, (a) => esc(S.nameOf(a.store, a.row))),
    shareImage: shareImageUrl(month, id),
    canonical,
    crumbs: [{ name: tt('rank.year_month', { y, m }), url: `${siteBaseUrl}/rankings/monthly/${month}/` }, { name: category.label, url: canonical }],
    // A completed month's data ends on its last day (the sitemap's lastmod too, src/build/editions.js).
    dataset: { country, description: tt('rank.dataset_monthly_genre', { country: COUNTRIES[country], genre: label, stores: datasetStores(S, country) }), dateModified: S.daysIn(month).at(-1).date },
    adAtEnd: true,
  });
}
// A month's card content: the top n of its combined list (id 'all') or of a genre's, each game with its move in that list
// from the month before.
function monthlyCardData(month, id, country, n) {
  const S = loadRankStats();
  const { list, prevRank } = id === 'all' ? monthRanking(S, month, country) : monthGenreRanking(S, month, id, country);
  return {
    title: id === 'all' ? tt('rank.game_revenue_rankings_2', { month: formatYearMonth(month) }) : tt('rank.mg_h1', { month: formatYearMonth(month), label: tt(`genre_noun.${id}`) }),
    subtitle: `${COUNTRIES[country]} · ${tt('rank.daily_average_of_two_stores')}`,
    rows: list.slice(0, n).map((a, i) => {
      const rank = i + 1, p = prevRank.get(a.key);
      return { rank, name: S.nameOf(a.store, a.row), change: p == null ? { dir: 'new', text: tt('rank.new') } : p > rank ? { dir: 'up', text: `▲${p - rank}` } : p < rank ? { dir: 'down', text: `▼${rank - p}` } : { dir: 'same', text: '=' } };
    }),
  };
}
const monthlyGenreCard = (month, id, country, n) => renderRankCardSvg(monthlyCardData(month, id, country, n));
const monthlyShareCard = (month, id, country) => renderRankShareSvg(monthlyCardData(month, id, country, SHARE_ROWS), require('../../i18n').currentEdition().code);

// ---------- 3. 글로벌 종합 ----------
function renderGlobal() {
  const S = loadRankStats();
  const C = makeCtx(S);
  const { today, yday } = S;
  const cur = S.aggregateGlobal(today), prev = S.aggregateGlobal(yday);
  const prevRank = new Map(prev.list.map((a) => [a.key, a.rank]));
  const prevPts = new Map(prev.list.map((a) => [a.key, a.pts]));
  const cell = (a, c) => { const i = a.ranks[`${c}_ios`], g = a.ranks[`${c}_android`]; const f = (v) => (v == null ? '<span class="rk-dim">·</span>' : v <= 10 ? `<b class="rk-gold">${v}</b>` : v); return `<td class="c">${f(i)}<span class="rk-dim"> / </span>${f(g)}</td>`; };
  const rows = cur.list.slice(0, 200).map((a) => { const dp = a.pts - (prevPts.get(a.key) || 0); return `<tr><td class="rk-rank ${a.rank <= 3 ? 'top' : ''}">${a.rank}</td><td>${C.appCell(a.row, a.store)}</td><td class="c">${chg(a.rank, prevRank.get(a.key))}</td><td class="r"><b>${a.pts.toLocaleString(require('../../i18n').currentEdition().intl)}</b><br><span class="sm ${dp >= 0 ? 'rk-upc' : 'rk-downc'}">${dp >= 0 ? '+' : ''}${dp}</span></td><td class="c">${a.countries.size}</td>${Object.keys(COUNTRIES).map((c) => cell(a, c)).join('')}</tr>`; }).join('');
  const lead = `${tt('rank.global_chart_index_summing_the', { p0: tsText(today.ts) })}`;
  const body = `<div class="rk-head"><h1>${tt('rank.global_chart_index')}</h1></div>
${subnav(S, 'global')}
<section class="rk-card rk-global-index" aria-label="${tt('rank.global_chart_index_top_200')}">
<div class="rk-colh rk-listh"><h2>${tt('rank.global_chart_index_top_200')}</h2></div>
<div class="rk-scroll"><table class="rk-table rk-mh-5 rk-mh-from6"><thead><tr><th class="rank">#</th><th>${tt('est.game')}</th><th class="c">${tt('rank.change')}</th><th class="r">${tt('rank.points')}</th><th class="c">${tt('rank.countries')}</th>${Object.entries(COUNTRIES).map(([c, n]) => `<th class="c"><a href="${countryHref(c)}">${n}</a></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
</section>${require('../../rank/monthly-estimates').renderMonthlyEstimates()}`;
  const canonical = `${siteBaseUrl}/rankings/global/`;
  return shell(S, {
    body,
    title: tt('rank.global_chart_index_korea_japan'),
    description: lead,
    keywords: tt('rank.global_mobile_game_revenue_rankings'),
    canonical,
    crumbs: [{ name: tt('rank.global_chart_index'), url: canonical }],
  });
}

// ---------- 4. 역대 기록 ----------
// Completed years with records in the market. The running year is /rankings/records/; each completed year keeps its
// own /rankings/records/<year>/, so a year's records stay published after the calendar moves on.
function pastRecordYears(S, country) {
  const current = S.today.date.slice(0, 4);
  const { annualRecords } = require('../../rank/annual-records');
  return [...new Set(S.days.map((d) => d.date.slice(0, 4)))].filter((y) => y < current && annualRecords(S.days, country, 'ios', y).all.length > 0).sort();
}
function renderRecords(country = 'kr', pastYear = null) {
  const S = loadRankStats();
  const C = makeCtx(S);
  const { today } = S;
  const year = pastYear || today.date.slice(0, 4);
  const { annualRecords } = require('../../rank/annual-records');
  const { all, crown, days } = annualRecords(S.days, country, 'ios', year);
  const cname = COUNTRIES[country];
  // mh: 모바일에서 숨길 보조 열 (예: 'rk-mh-5') — 표가 화면 폭을 넘지 않게 한다
  const t = (title, sub, head, body, mh = '') => `<div class="rk-card"><h2>${title} <small>${sub}</small></h2><table class="rk-table ${mh}"><thead><tr><th class="rank">#</th><th>${tt('est.game')}</th>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  const ones = all.filter((a) => a.ones).sort((x, y) => y.ones - x.ones).slice(0, 10);
  const onesT = t(tt('rank.cumulative_days_at_1'), `${tt('rank.app_store_of_days', { cname, length: days.length })}`, tt('rank.days_at_1_longest_streak'), ones.map((a, i) => `<tr><td class="rk-rank">${i + 1}</td><td>${C.appCell(a.row, 'ios')}</td><td class="c"><b>${a.ones}</b>${tt('rank.days')}</td><td class="c">${tt('rank.days_7', { bestStreak: a.bestStreak })} <span class="rk-dim sm">~${formatMonthDay(a.bestStreakEnd || '')}</span></td><td class="c">${Math.round((a.ones / days.length) * 100)}%</td></tr>`).join(''), 'rk-mh-5 rk-ones');
  const pts = all.slice().sort((x, y) => y.pts - x.pts).slice(0, 10);
  const ptsT = t(tt('rank.cumulative_rank_points'), tt('rank.sum_of_daily_201_rank'), tt('rank.points_days_on_chart_avg'), pts.map((a, i) => `<tr><td class="rk-rank">${i + 1}</td><td>${C.appCell(a.row, 'ios')}</td><td class="r"><b>${a.pts.toLocaleString(require('../../i18n').currentEdition().intl)}</b></td><td class="c">${tt('rank.days_6', { days: a.days })}</td><td class="c">${tt('rank.rank_number', { p0: fmt1(avg(a.ranks)) })}</td></tr>`).join(''), 'rk-mh-4');
  const top10Tables = ['ios', 'android'].filter(s => country !== 'cn' || s === 'ios').map(s => {
    const records = (s === 'ios' ? all : annualRecords(S.days, country, s, year).all).filter(a => a.bestTop10).sort((a, b) => b.bestTop10 - a.bestTop10 || b.pts - a.pts).slice(0, 10);
    return t(tt('rank.longest_top_10_streak'), STORES[s], tt('rank.streak_period'), records.map((a, i) => `<tr><td class="rk-rank">${i + 1}</td><td>${C.appCell(a.row, s)}</td><td class="c"><b>${tt('rank.days_5', { bestTop10: a.bestTop10 })}</b></td><td class="c">${formatMonthDay(a.bestTop10Start, true)}<br>~${formatMonthDay(a.bestTop10End, true)}</td></tr>`).join('') || tt('rank.no_records_were_collected_2'));
  }).join('');
  const debuts = all.filter((a) => a.debut != null).sort((x, y) => x.debut - y.debut).slice(0, 8);
  const debutsT = debuts.length ? t(tt('rank.first_recorded_rank_this_year'), tt('rank.app_store_based_on_first'), tt('rank.first_rank_first_recorded_current'), debuts.map((a, i) => `<tr><td class="rk-rank">${i + 1}</td><td>${C.appCell(a.row, 'ios')}</td><td class="c"><b>${tt('rank.debut_rank_number', { debut: a.debut })}</b></td><td class="c">${formatDay(a.debutDay)}</td><td class="c">${S.rankOf(today, country, 'ios', a.row.appId) ?? tt('rank.out_of_chart')}</td></tr>`).join(''), 'rk-mh-4') : '';
  const crownT = `<div class="rk-card"><h2>${tt('rank.monthly_top_3')} <small>${tt('rank.app_store_cumulative_points')}</small></h2><div class="rk-record-scroll"><table class="rk-table rk-month-top3"><thead><tr><th>${tt('rank.month')}</th><th>${tt('rank.1')}</th><th>${tt('rank.2')}</th><th>${tt('rank.3')}</th></tr></thead><tbody>${crown.slice().reverse().map(mo => `<tr><td>${S.builtMonths.includes(mo.mo) && require('../../i18n').editionHasPage(require('../../i18n').currentEdition().code, `/rankings/monthly/${mo.mo}/`) ? `<a href="/rankings/monthly/${mo.mo}/">${formatYearMonth(mo.mo)}</a>` : formatYearMonth(mo.mo)}</td>${[0, 1, 2].map(i => `<td>${mo.top[i] ? `${C.appCell(mo.top[i].row, 'ios')}<small class="rk-dim">${tt('rank.pts', { p0: mo.top[i].pts.toLocaleString(require('../../i18n').currentEdition().intl) })}</small>` : tt('chart.no_record')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  const longest = all.slice().sort((x, y) => y.bestStreak - x.bestStreak)[0];
  const rec = (label, a, val) => (a ? C.tick(label, a.row, 'ios', val) : '');
  const ticker = `<div class="rk-ticker">${rec(tt('rank.most_days_at_1'), ones[0], `<span class="rk-chg same">${tt('rank.days_4', { p0: ones[0] ? ones[0].ones : 0 })}</span>`)}${rec(tt('rank.longest_1_streak'), longest, `<span class="rk-chg same">${tt('rank.days_4', { p0: longest ? longest.bestStreak : 0 })}</span>`)}${rec(tt('rank.most_cumulative_points'), pts[0], `<span class="rk-chg same">${pts[0] ? pts[0].pts.toLocaleString(require('../../i18n').currentEdition().intl) : ''}</span>`)}</div>`;
  const lead = `${tt('rank.mobile_game_revenue_ranking_records', { year, cname, p2: formatDay(days[0]?.date || `${year}-01-01`), date: formatDay(days[days.length - 1]?.date || today.date), length: days.length })}`;
  const current = today.date.slice(0, 4);
  const yearHref = (y) => (y === current ? '/rankings/records/' : `/rankings/records/${y}/`);
  const years = [...pastRecordYears(S, country), current];
  const yearNav = years.length > 1 ? `<p class="rk-note">${years.map((y) => (y === year ? `<b>${y}</b>` : `<a href="${yearHref(y)}">${y}</a>`)).join(' · ')}</p>` : '';
  const body = `<div class="rk-head"><h1>${tt('rank.game_revenue_ranking_annual_records', { year })}</h1></div>
${subnav(S, 'records')}
${yearNav}
<div class="rk-grid2">${onesT}${ptsT}</div>
<div class="rk-grid2">${top10Tables}</div>
${crownT}
${debutsT}`;
  const hubUrl = `${siteBaseUrl}/rankings/records/`;
  const canonical = `${siteBaseUrl}${yearHref(year)}`;
  return shell(S, {
    body,
    title: `${tt('rank.mobile_game_annual_records_days', { year })}`,
    description: lead,
    keywords: tt('rank.mobile_game_annual_records_longest'),
    canonical,
    crumbs: [{ name: tt('layout.annual_records'), url: hubUrl }, ...(canonical === hubUrl ? [] : [{ name: year, url: canonical }])],
    dataset: { country, description: tt('rank.dataset_records', { country: cname, stores: datasetStores(S, country) }) },
  });
}

// ---------- 4b. 개발사 순위 ----------
// 상세 페이지를 만드는 개발사: TOP 200 에 게임 2개 이상, 포인트순 최대 80개 (허브 링크와 생성이 같은 기준을 쓴다)
const PUB_PAGE_MIN_GAMES = 2;
const PUB_PAGE_MAX = 80;
function publisherPages(list) { return list.filter((p) => p.games.size >= PUB_PAGE_MIN_GAMES).slice(0, PUB_PAGE_MAX); }
// What a market can publish: the genre/publisher/monthly/records pages that have data for it (the build's single plan).
const marketPlan = require('../../../functions/_lib/market-plan');
function marketPages(S, country) {
  const pubList = publisherIndex(S, country);
  const year = S.today.date.slice(0, 4);
  return {
    genres: new Set(require('./genres').genreIdsWithData(country, S)),
    publisherHub: pubList.length > 0,
    publishers: new Set(publisherPages(pubList).map((p) => p.slug)),
    monthly: new Set(S.builtMonthsFor(country)),
    monthlyGenres: new Set(monthlyGenreKeys(S, country)),
    records: require('../../rank/annual-records').annualRecords(S.days, country, 'ios', year).all.length > 0,
    recordYears: new Set(pastRecordYears(S, country)),
  };
}
// i18n page-availability predicate over the plans { <edition code>: marketPages } (shared with the Pages middleware).
const marketAvailability = (plans) => (code, p) => marketPlan.available(plans[code], p);
function publisherPageSet(list) { return new Set(publisherPages(list).map((p) => p.slug)); }
function renderPublishers(country = 'kr') {
  const S = loadRankStats();
  const C = makeCtx(S);
  const { today } = S;
  const list = publisherIndex(S, country);
  const cname = COUNTRIES[country];
  const paged = publisherPageSet(list);
  const rows = list.slice(0, 100).map((p) => `<tr><td class="rk-rank ${p.rank <= 3 ? 'top' : ''}">${p.rank}</td><td>${paged.has(p.slug) ? `<a class="rk-pubname" data-name href="/rankings/publishers/${encodeURIComponent(p.slug)}/">${esc(p.name)}</a>` : `<span class="rk-pubname" data-name>${esc(p.name)}</span>`}<div class="rk-pubicons">${p.gameList.slice(0, 4).map((e) => `<img src="${esc(C.iconOf(e.row, e.g))}" data-name alt="${esc(S.nameOf(e.store, e.row))}" title="${esc(S.nameOf(e.store, e.row))}" width="24" height="24" loading="lazy" decoding="async">`).join('')}</div></td><td class="c"><b>${p.games.size}</b></td><td class="c">${tt('rank.best_rank_number', { best: p.best })}</td><td class="c">${p.top10 || '-'}</td><td class="r"><b>${p.pts.toLocaleString(require('../../i18n').currentEdition().intl)}</b></td></tr>`).join('');
  const lead = `${tt('rank.ranking_of_games_in_the', { cname, p1: list[0] ? `${tt('rank.games_2', { name: list[0].name, size: list[0].games.size })}` : '-', p2: list[1] ? list[1].name : '-', p3: list[2] ? list[2].name : '-', p4: tsText(today.ts) })}`;
  const body = `<div class="rk-head"><h1>${tt('rank.game_publisher_rankings')}</h1></div>
${subnav(S, 'pub')}
<div class="rk-card"><div class="rk-colh rk-listh"><h2>${tt('rank.publisher_top', { p0: Math.min(100, list.length) })}</h2><small>${tt('rank.based_on_revenue_top_200', { cname })}</small></div><table class="rk-table rk-pubtable rk-mh-5"><thead><tr><th class="rank">#</th><th>${tt('layout.publishers')}</th><th class="c">${tt('rank.games')}</th><th class="c">${tt('home.best_rank')}</th><th class="c">TOP 10</th><th class="r">${tt('rank.points')}</th></tr></thead><tbody>${rows}</tbody></table>
</div>`;
  const canonical = `${siteBaseUrl}/rankings/publishers/`;
  return shell(S, {
    body,
    title: `${tt('rank.mobile_game_publisher_rankings_top', { p0: Math.min(100, list.length), date: formatDay(today.date) })}`,
    description: lead,
    keywords: tt('rank.game_publisher_rankings_game_publisher'),
    canonical,
    crumbs: [{ name: tt('layout.publishers'), url: canonical }],
  });
}
function renderPublisher(pub, country = 'kr') {
  const S = loadRankStats();
  const C = makeCtx(S);
  const { today, days, rankOf, seriesOf } = S;
  const cname = COUNTRIES[country];
  const cell = (e, s) => { const v = e.ranks[s]; if (v == null) return '<td class="c"><span class="rk-dim">·</span></td><td class="c"></td>'; return `<td class="c"><b>${v}</b></td><td class="c">${chg(v, e.prev[s])}</td>`; };
  const rows = pub.gameList.map((e) => { const s = e.ranks.ios ? 'ios' : 'android'; const id = e.row.appId; const ser = seriesOf(country, s, id); return `<tr><td>${C.appCell(e.row, e.store)}</td>${cell(e, 'ios')}${cell(e, 'android')}<td class="spk">${sparkline(ser.slice(-30), { cap: 200, color: trendColor(ser.slice(-30)) })}</td><td class="c rk-m-hide">${S.util.min(ser) ?? '-'}</td><td class="c">${tt('rank.days_4', { p0: S.daysOnChart(country, s, id) })}</td></tr>`; }).join('');
  // 30일 추이: 두 스토어 TOP 200 내 게임 수 · 포인트
  const hist = days.slice(-30).map((d) => { let n = 0, pts = 0; for (const s of Object.keys(STORES)) (d.rows[country][s] || []).forEach((r, i) => { const g = S.gameOf(s, r); if (pubKey((g && g.developer) || r.developer) === pub.key) { n++; pts += 200 - i; } }); return { n, pts }; });
  const kpi = `<div class="rk-stats">
<div class="rk-stat"><div class="l">${tt('rank.games_in_the_revenue_top')}</div><div class="v">${pub.games.size}<small>${tt('rank.count_unit')}</small></div><div class="s">${tt('rank.app_store_google_play_2', { length: pub.gameList.filter((e) => e.ranks.ios).length, length2: pub.gameList.filter((e) => e.ranks.android).length })}</div>${sparkline(hist.map((h) => h.n), { w: 100, h: 30, cap: 999, color: 'var(--rk-accent)' })}</div>
<div class="rk-stat"><div class="l">${tt('home.best_rank')}</div><div class="v">${pub.best}<small>${tt('chart.rank_unit')}</small></div><div class="s" data-name>${pub.gameList[0] ? esc(S.nameOf(pub.gameList[0].store, pub.gameList[0].row)) : ''}</div></div>
<div class="rk-stat"><div class="l">${tt('rank.top_10_games')}</div><div class="v">${pub.top10}<small>${tt('rank.count_unit')}</small></div><div class="s">${tt('rank.both_stores_combined')}</div></div>
<div class="rk-stat"><div class="l">${tt('rank.points')}</div><div class="v">${pub.pts.toLocaleString(require('../../i18n').currentEdition().intl)}</div><div class="s">${tt('rank.publisher_rank_30_day_trend', { rank: pub.rank })}</div>${sparkline(hist.map((h) => h.pts), { w: 100, h: 30, cap: 1e9, color: 'var(--rk-accent)' })}</div>
</div>`;
  const lead = `${tt('rank.s_mobile_game_revenue_rankings', { name: pub.name, date: formatDay(today.date), cname, size: pub.games.size, best: pub.best, p5: pub.gameList[0] ? `(${S.nameOf(pub.gameList[0].store, pub.gameList[0].row)})` : '', rank: pub.rank })}`;
  const body = `<div class="rk-head"><h1>${tt('rank.game_revenue_rankings', { p0: `<span data-name>${esc(pub.name)}</span>` })}</h1></div>
${subnav(S, 'pub')}
${kpi}
<div class="rk-card"><h2>${tt('rank.today_s_ranking')} <small>${tt('rank.app_store_google_play')}</small></h2><div class="rk-scroll"><table class="rk-table rk-mh-spk rk-mh-last"><thead><tr><th>${tt('est.game')}</th><th class="c" colspan="2">${tt('stats.app_store')}</th><th class="c" colspan="2">${tt('stats.google_play')}</th><th class="spk">${tt('rank.30_days')}</th><th class="c rk-m-hide">${tt('rank.all_time_best')}</th><th class="c">${tt('rank.time_in_chart')}</th></tr></thead><tbody>${rows}</tbody></table></div></div>
<div class="rk-links rk-links-row"><a href="/rankings/publishers/">${tt('rank.all_publisher_rankings')}</a><a href="${countryHref(country)}">${tt('rank.revenue_rankings_top_200', { cname })}</a><a href="/rankings/monthly/${S.latestMonth}/">${tt('rank.monthly_rankings', { latestMonth: formatYearMonth(S.latestMonth) })}</a></div>`;
  const canonical = `${siteBaseUrl}/rankings/publishers/${encodeURIComponent(pub.slug)}/`;
  const pubTitle = require('../helpers/fit-description').fitTitle(pub.name, (name) => [tt('rank.game_revenue_rankings_in_the', { name, size: pub.games.size })]);
  return shell(S, {
    body,
    // 상세 페이지는 날짜를 빼고 짧게 (개발사명이 길어 70자를 넘던 페이지 19개)
    title: pubTitle,
    brand: pubTitle !== pub.name,
    description: lead,
    keywords: `${tt('rank.game_rankings_revenue_rankings_mobile', { name: pub.name, name2: pub.name, name3: pub.name, name4: pub.name })}`,
    canonical,
    crumbs: [{ name: tt('layout.publishers'), url: `${siteBaseUrl}/rankings/publishers/` }, { name: pub.name, url: canonical }],
  });
}

// ---------- 4c. 산출 방법 ----------
// ---------- 트렌딩 (/trending/ · /trending/{cc}/ · /trending/global/) ----------
// 일주일 전과 오늘을 비교한다. view = 나라 코드 또는 'global'(5개국 통합).
// 모든 내용을 빌드 시 HTML 로 넣는다(검색엔진이 그대로 읽는다). 스토어 전환은 라디오 버튼 + CSS.
const trendHref = (v) => (v === 'global' ? '/trending/global/' : v === homeCountry() ? '/trending/' : `/trending/${v}/`);
function renderTrending(view = homeCountry()) {
  const S = loadRankStats();
  const { today, days, rankOf } = S;
  const C = makeCtx(S);
  if (days.length < 8) return null;
  const week = days[days.length - 8];
  const isGlobal = view === 'global';
  const countries = isGlobal ? orderedCountries() : [view];
  const label = isGlobal ? tt('trend.global') : COUNTRIES[view];
  const OUT = 201;
  const storesOf = (c) => Object.keys(STORES).filter((s) => ((today.rows[c] || {})[s] || []).length);
  const rowsOf = (d, c, s) => ((d.rows[c] || {})[s] || []).slice(0, 200);
  const uniq = (list) => { const seen = new Set(); return list.filter((x) => !seen.has(x.key) && seen.add(x.key)); };
  const entry = (c, s, r, rank) => ({ c, s, r, rank, g: S.gameOf(s, r), key: S.keyOf(s, r) });
  const none = `<p class="rk-empty">${tt('trend.none')}</p>`;
  const rankText = (n) => (n == null || n >= OUT ? tt('trend.out') : tt('rank.rank_number', { p0: n }));
  const where = (x) => (isGlobal ? `${COUNTRIES[x.c]} · ${STORES[x.s]}` : STORES[x.s]);
  const nameOf = (x) => esc(S.nameOf(x.s, x.r));
  const iconOf = (x) => esc(C.iconOf(x.r, x.g));
  const linkOpen = (x, cls) => { const href = C.hrefOf(x.g); return href ? `<a class="${cls}" href="${href}">` : `<div class="${cls}">`; };
  const linkClose = (x) => (C.hrefOf(x.g) ? '</a>' : '</div>');
  // 14일 순위 면 그래프 (차트 밖은 201위로 보고 바닥에 그린다)
  const area = (series, h) => { const v = series.map((r) => (r == null || r > 200 ? OUT : r)), w = 100; if (v.length < 2) return '';
    const lo = Math.min(...v), hi = Math.max(...v), sp = Math.log(hi) - Math.log(lo) || 1;
    const pts = v.map((r, i) => `${(i * w / (v.length - 1)).toFixed(1)},${(hi === lo ? h / 2 : 4 + ((Math.log(r) - Math.log(lo)) / sp) * (h - 8)).toFixed(1)}`).join('L');
    return `<svg class="rk-tr-area" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="M${pts}L${w},${h}L0,${h}Z" fill="var(--rk-up)" opacity=".12"/><path d="M${pts}" fill="none" stroke="var(--rk-up)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/></svg>`; };

  // 급상승: 오늘 TOP 100 중 일주일 전보다 10계단 넘게 오른 게임 (같은 게임은 가장 많이 오른 곳 하나)
  const risers = uniq(countries.flatMap((c) => storesOf(c).flatMap((s) => rowsOf(today, c, s).slice(0, 100).map((r, i) => {
    if (!r || !r.appId) return null;
    const from = rankOf(week, c, s, r.appId) ?? OUT;
    return from - (i + 1) >= 10 ? { ...entry(c, s, r, i + 1), from } : null;
  }).filter(Boolean))).sort((a, b) => (b.from - b.rank) - (a.from - a.rank))).slice(0, 5);
  const gainTag = (x) => (x.from >= OUT ? '<span class="rk-chg new">NEW</span>' : `<span class="rk-chg up">▲${x.from - x.rank}</span>`);
  const riserCards = risers.length ? `<div class="rk-tr-rise">${risers.map((x, i) => `${linkOpen(x, 'rk-tr-card')}<span class="top"><img src="${iconOf(x)}" alt="" width="56" height="56" loading="lazy" decoding="async"><span class="no${i === 0 ? ' first' : ''}">${i + 1}</span></span><span class="nm" data-name>${nameOf(x)}</span><span class="dv">${where(x)}</span>${area(S.seriesOf(x.c, x.s, x.r.appId).slice(-14), 56)}<span class="v"><b>${rankText(x.from)} → ${rankText(x.rank)}</b>${gainTag(x)}</span>${linkClose(x)}`).join('')}</div>` : none;

  // TOP 10 변화 (나라 보기에서만): 오늘 TOP 10 한 줄, 새로 들어온 게임 강조, 밀려난 게임
  let top10Sec = '', enteredAll = [];
  if (!isGlobal) {
    const c = view, stores = storesOf(c);
    const panel = (s) => {
      const now = rowsOf(today, c, s).slice(0, 10).filter((r) => r && r.appId).map((r, i) => ({ ...entry(c, s, r, i + 1), from: rankOf(week, c, s, r.appId) }));
      const outs = rowsOf(week, c, s).slice(0, 10).filter((r) => r && r.appId).map((r, i) => ({ ...entry(c, s, r, rankOf(today, c, s, r.appId)), from: i + 1 })).filter((x) => x.rank == null || x.rank > 10);
      now.filter((x) => x.from == null || x.from > 10).forEach((x) => enteredAll.push(x));
      const cell = (x) => { const inn = x.from == null || x.from > 10;
        return `${linkOpen(x, `rk-tr-t${inn ? ' in' : ''}`)}${inn ? `<span class="tag">${tt('trend.entered')}</span>` : ''}<span class="no">${x.rank}</span><img src="${iconOf(x)}" alt="" width="52" height="52" loading="lazy" decoding="async"><span class="nm" data-name>${nameOf(x)}</span>${chg(x.rank, x.from)}${linkClose(x)}`; };
      const out = outs.length ? `<div class="rk-tr-outs"><span class="l">${tt('trend.left')}</span>${outs.map((x) => `${linkOpen(x, 'o')}<img src="${iconOf(x)}" alt="" width="26" height="26" loading="lazy" decoding="async"><span data-name>${nameOf(x)}</span><span class="rk-chg down">${x.from} → ${x.rank == null ? tt('trend.out') : x.rank}</span>${linkClose(x)}`).join('')}</div>` : '';
      return `<div class="rk-tr-panel rk-tr-p-${s}"><div class="rk-tr-t10">${now.map(cell).join('')}</div>${out}</div>`;
    };
    const panels = stores.map(panel).join('');
    const toggle = stores.length > 1 ? `${stores.map((s, i) => `<input type="radio" name="rk-tr-s" id="rk-tr-s-${s}" class="rk-tr-input"${i === 0 ? ' checked' : ''}>`).join('')}<div class="rk-tr-seg" role="group" aria-label="${tt('rank.store')}">${stores.map((s) => `<label for="rk-tr-s-${s}">${STORES[s]}</label>`).join('')}</div>` : '';
    top10Sec = `<section class="rk-section"><h2>${tt('trend.top10')} <small>${tt('trend.top10_sub')}</small></h2><div class="rk-tr-stores">${toggle}${panels}</div></section>`;
    enteredAll = uniq(enteredAll);
  }

  // 글로벌 급상승 게임: 2개국 이상에서 10계단 넘게 오른 게임 (나라마다 더 많이 오른 스토어 하나)
  const cross = new Map();
  for (const c of orderedCountries()) for (const s of Object.keys(STORES)) rowsOf(today, c, s).slice(0, 100).forEach((r, i) => {
    if (!r || !r.appId) return;
    const g = S.gameOf(s, r); if (!g || !g.slug) return;
    const from = rankOf(week, c, s, r.appId) ?? OUT, gain = from - (i + 1);
    if (gain < 10) return;
    let e = cross.get(g.slug); if (!e) { e = { g, r, s, m: {} }; cross.set(g.slug, e); }
    if (!e.m[c] || gain > e.m[c].gain) e.m[c] = { rank: i + 1, from, gain };
  });
  const crossAll = [...cross.values()].filter((e) => Object.keys(e.m).length >= 2)
    .sort((a, b) => Object.keys(b.m).length - Object.keys(a.m).length || Object.values(b.m).reduce((x, y) => x + y.gain, 0) - Object.values(a.m).reduce((x, y) => x + y.gain, 0));
  const crossList = crossAll.slice(0, isGlobal ? 12 : 6);
  const cols = isGlobal ? orderedCountries() : [view, ...orderedCountries().filter((c) => c !== view)];
  const crossCell = (m) => (m ? `<span class="rk-tr-cell${m.gain >= 80 ? ' l' : ''}"><b>${m.rank}</b>${m.from >= OUT ? '<span class="rk-chg new">NEW</span>' : `<span class="rk-chg up">▲${m.gain}</span>`}</span>` : '<span class="rk-chg same">-</span>');
  const crossTable = crossList.length ? `<div class="rk-scroll"><table class="rk-table rk-tr-cross"><thead><tr><th></th>${cols.map((c) => `<th class="c"><span class="f">${COUNTRIES[c]}</span><span class="s" aria-hidden="true">${c.toUpperCase()}</span></th>`).join('')}</tr></thead><tbody>${crossList.map((e) => `<tr><td>${C.appCell(e.r, e.s)}</td>${cols.map((c) => `<td class="c">${crossCell(e.m[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : none;

  // 신작: 첫 진입 45일 이내
  const debuts = uniq(countries.flatMap((c) => storesOf(c).flatMap((s) => S.debutRows(c, s).map((x) => ({ ...x, ...entry(c, s, x.r, x.cur) }))))).sort((a, b) => a.cur - b.cur).slice(0, 8);
  const debutCards = debuts.length ? `<div class="rk-tr-new">${debuts.map((x) => `${linkOpen(x, 'rk-tr-nc')}<img src="${iconOf(x)}" alt="" width="48" height="48" loading="lazy" decoding="async"><span class="tx"><span class="nm" data-name>${nameOf(x)}</span><span class="dv">${where(x)}</span></span><span class="d"><b>${rankText(x.cur)}</b><i>${tt('home.day', { age: x.age })}</i></span>${linkClose(x)}`).join('')}</div>` : none;

  // 요약 카드 4장
  const kpi = (l, v, x, nm) => `<div class="rk-tr-kpi"><span class="l">${l}</span><b>${v}</b>${x ? `<span class="g"><img src="${esc(x.icon)}" alt="" width="24" height="24" loading="lazy" decoding="async"><span data-name>${nm}</span></span>` : ''}</div>`;
  const pick = (x) => (x ? { icon: C.iconOf(x.r, x.g) } : null);
  const kpis = `<div class="rk-tr-kpis">${kpi(tt('trend.kpi_top'), risers[0] ? (risers[0].from >= OUT ? 'NEW' : `▲${risers[0].from - risers[0].rank}`) : '-', pick(risers[0]), risers[0] ? nameOf(risers[0]) : '')}${
    isGlobal ? kpi(tt('home.biggest_gains'), tt('trend.count', { n: risers.length }), pick(risers[1]), risers[1] ? nameOf(risers[1]) : '') : kpi(tt('trend.kpi_in'), tt('trend.count', { n: enteredAll.length }), pick(enteredAll[0]), enteredAll[0] ? nameOf(enteredAll[0]) : '')}${
    kpi(tt('trend.cross'), tt('trend.count', { n: crossAll.length }), crossAll[0] ? { icon: C.iconOf(crossAll[0].r, crossAll[0].g) } : null, crossAll[0] ? esc(S.nameOf(crossAll[0].s, crossAll[0].r)) : '')}${
    kpi(tt('trend.new'), tt('trend.count', { n: debuts.length }), pick(debuts[0]), debuts[0] ? nameOf(debuts[0]) : '')}</div>`;

  const tabs = `<div class="rk-tabs rk-country-tabs" role="navigation" aria-label="${tt('rank.country')}">${[...orderedCountries(), 'global'].map((v) => `<a class="${v === view ? 'active' : ''}"${v === view ? ' aria-current="page"' : ''} href="${trendHref(v)}">${v === 'global' ? tt('trend.global') : COUNTRIES[v]}</a>`).join('')}</div>`;
  const section = (title, sub, body) => `<section class="rk-section"><h2>${title} <small>${sub}</small></h2>${body}</section>`;
  const isHome = view === homeCountry();
  const body = `<div class="rk-head"><h1>${tt('trend.title')}${isHome ? '' : ` · ${label}`}</h1></div>
<div class="rk-toolbar">${tabs}</div>
${kpis}
${section(tt('home.biggest_gains'), `${isGlobal ? tt('trend.risers_all') : tt('trend.risers_sub')} · ${formatDay(today.date)}`, riserCards)}
${top10Sec}
${section(tt('trend.cross'), tt('trend.cross_sub'), crossTable)}
${section(tt('trend.new'), tt('trend.new_sub'), debutCards)}`;
  const content = `
    <section class="section active" id="trending">
      ${generateHomeAdPairSlot(AD_SLOTS.PCHome001, AD_SLOTS.Mobile001)}
      <div class="page-container rk rk-trend">${body}
      </div>
    </section>`;
  const canonical = `${siteBaseUrl}${trendHref(view)}`;
  return wrapWithLayout(content, {
    currentPage: 'trending',
    title: `${isHome ? '' : `${label} `}${tt('trend.meta_title', { date: formatDay(today.date) })}`,
    description: tt('trend.lead', { date: formatDay(today.date), country: label, p1: risers[0] ? ` (${S.nameOf(risers[0].s, risers[0].r)})` : '' }),
    keywords: tt('trend.keywords'),
    canonical,
    breadcrumbs: [{ name: tt('about.home'), url: `${siteBaseUrl}/` }, { name: tt('nav.trending'), url: `${siteBaseUrl}/trending/` }, ...(isHome ? [] : [{ name: label, url: canonical }])],
  });
}

function renderAbout() {
  const S = loadRankStats();
  const { days, today } = S;
  const body = `<div class="rk-head"><h1>${tt('about.how_the_ranking_data_is')}</h1></div>
${subnav(S, '')}
<div class="rk-card"><h2>${tt('rank.data_sources_and_collection')}</h2><div class="rk-faq">
<p><b>${tt('rank.collection_scope')}</b> ${tt('rank.we_collect_the_public_game')}</p>
<p><b>${tt('rank.collection_schedule')}</b> ${tt('rank.data_is_collected_several_times')}</p>
<p><b>${tt('rank.linking_to_game_pages')}</b> ${tt('rank.app_ids_in_the_charts')}</p>
</div></div>
<div class="rk-card"><h2>${tt('rank.how_each_ranking_is_calculated')}</h2><div class="rk-faq">
<p><b>${tt('rank.daily_revenue_and_popularity_rankings')}</b> ${tt('rank.latest_ranks_from_the_store')}</p>
<p><b>${tt('rank.monthly_combined')}</b> ${tt('rank.each_day_s_rank_in')}</p>
<p><b>${tt('rank.global_chart_index')}</b> ${tt('rank.from_9_charts_china_includes')}</p>
<p><b>${tt('layout.annual_records')}</b> ${tt('rank.only_records_for_the_year')}</p>
<p><b>${tt('rank.publisher_ranking')}</b> ${tt('rank.games_in_today_s_korea')}</p>
<p><b>${tt('rank.subculture')}</b> ${tt('rank.only_games_on_the_subculture')}</p>
</div></div>
<div class="rk-card"><h2>${tt('rank.notes_on_interpretation')}</h2><div class="rk-faq">
<p><b>${tt('rank.rankings_vs_actual_revenue')}</b> ${tt('rank.mobile_rankings_and_points_are')}</p>
<p><b>${tt('rank.historical_data_adjustments')}</b> ${tt('rank.early_december_2025_history_was')}</p>
<p><b>${tt('rank.corrections')}</b> ${tt('rank.if_a_game_is_linked')}</p>
</div></div>`;
  const canonical = `${siteBaseUrl}/rankings/about/`;
  return shell(S, {
    body,
    title: tt('rank.mobile_game_ranking_methodology_data'),
    description: tt('rank.explains_the_data_sources_of'),
    keywords: tt('rank.game_ranking_methodology_app_store'),
    canonical,
    crumbs: [{ name: tt('layout.methodology'), url: canonical }],
  });
}

// ---------- 5. 게임 페이지 순위 요약 (정적 카드) ----------
// 렌더링은 Workers 에서도 도는 순수 함수(helpers/game-rank-summary.js)가 하고, 여기서는 통계에서 게임별 데이터를 뽑아 넘긴다.
function renderGameRankSummary(gameInfo, slug) {
  const { collectRankData, summaryMeta } = require('../../build/game-data');
  const S = loadRankStats();
  const rank = collectRankData(S, gameInfo.appIds);
  if (!rank) return null;
  return require('../helpers/game-rank-summary').renderGameRankSummary(rank, summaryMeta(S), gameInfo.key || gameInfo.name || slug, homeCountry());
}

module.exports = { renderHistory, metricsHref, renderTrending, renderRankingsHub, renderStoreChart, storeChartSpecs, storeChartHref, STORE_SLUGS, CHART_SLUGS, renderGenre: (id, country = 'kr') => require('./genres').renderGenre(id, country), marketPages, marketAvailability, renderMonthly, renderMonthlyGenre, monthlyGenreCard, monthlyCardPath, monthlyShareCard, monthlySharePath, renderGlobal, renderRecords, renderPublishers, renderPublisher, renderAbout, renderGameRankSummary, publisherIndex, publisherPages, countryHref, homeCountry, orderedCountries, makeCtx, storeList, subnav, chg, sparkline, trendColor };
