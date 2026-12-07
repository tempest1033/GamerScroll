/**
 * 게임 상세 페이지 템플릿 (/games/<slug>/ 와 에디션 접두사 아래의 같은 경로)
 *
 * 요청 시 Cloudflare Pages Functions 에서 렌더링한다 (functions/_lib/game-route.js). fs/path 를 쓰지 않는 순수 함수라
 * Node 와 Workers 런타임에서 똑같이 동작한다. 입력은 docs/games-data/<slug>.json 한 개와 공용 _meta.json 이다.
 */

const { t, has, currentEdition, formatNumber, href, formatDay, formatMonthDay } = require('../../i18n');
const { wrapWithLayout, AD_SLOTS } = require('../layout');
const { renderInPageAdSlot } = require('../components/ads');
const { resizeIcon } = require('../../utils/resize-icon');
const { interactiveRankChart } = require('../components/interactive-rank-chart');
const { describeGame, trimDescription, cleanDescription } = require('../helpers/game-description');
const { renderGameRankSummary, summaryDays, indexableEditionCodes, COUNTRY_KEYS, STORE_KEYS } = require('../helpers/game-rank-summary');
const { fitSentences, fitTitle, nameAlone, width, MAX_WIDTH } = require('../helpers/fit-description');
const { renderRevenueSection } = require('../components/revenue-section');
const { renderSteamRecord, steamPills, steamStoreLink, isSmallSteamCapsule } = require('../helpers/steam-game');
const { renderGameBadge, embedSnippets } = require('../helpers/rank-badge');

const siteBaseUrl = 'https://gamerscroll.com';
const REVENUE_SLOT = '<rv-slot></rv-slot>';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// 인라인 <script> 안에 안전하게 넣는 JSON
const jsonForScript = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '');

// 분석 카드 아래: 가로 배너 1개 + 관련 게임 카드 (순위가 비슷한 게임 · 같은 개발사의 다른 게임).
// 배너는 본문 중간 광고 자리(ads.js renderInPageAdSlot). 관련 게임 데이터(related)는 scripts/generate-game-pages.js 가 에디션별로 만든다.
// 링크는 localizeHtml 이 같은 에디션 경로로 바꾼다.
// 본문 중간 광고 1개 (관련 게임 위, 지표 분석 탭의 패널 아래). extraClass: 지표 분석은 ga-ad.
function renderInPageAd(extraClass = '') {
  return renderInPageAdSlot(AD_SLOTS.ResponsivePC001, AD_SLOTS.RectanglePC001, extraClass);
}

// "순위 기록 | 지표 분석" tab bar of the public page. `analysis` (games-data/<slug>.json) lists the editions that have a metrics
// page for this game (scripts/fetch-analysis-pages.js from the metrics page list); no entry for the page's edition → no bar.
// `analysisSlug` is the metrics page's slug when it differs from the game's (the metrics Worker still uses a retired slug).
function renderGameTabs(analysis, slug, code, analysisSlug = slug) {
  if (!Array.isArray(analysis) || !analysis.includes(code)) return '';
  return `<nav class="game-tabs grid-full" aria-label="${esc(t('game.tabs_label'))}"><a href="/games/${encodeURIComponent(slug)}/" aria-current="page">${esc(t('game.tab_rank'))}</a><a href="/analysis/${encodeURIComponent(analysisSlug)}/">${esc(t('game.tab_analysis'))}<i class="game-tabs-new">NEW</i></a></nav>`;
}

function renderRelated(related, code, developer) {
  const ad = renderInPageAd();
  const mine = related && related.e && related.e[code];
  if (!mine) return ad;
  // o.x: the editions where that game's page is indexable; elsewhere the entry is plain text.
  const row = ([index, store, rank]) => {
    const o = related.g[index];
    const rankText = rank ? `${t(store === 'ios' ? 'stats.app_store' : 'stats.google_play')} ${t('rank.rank_number', { p0: rank })}` : '';
    const linked = o.x.includes(code);
    return `<li><${linked ? `a class="rk-rel-item" href="/games/${encodeURIComponent(o.s)}/"` : 'span class="rk-rel-item"'}><span class="rk-rel-ic">${o.i ? `<img src="${esc(resizeIcon(o.i))}" alt="" width="40" height="40" loading="lazy" decoding="async" data-img-fallback="hide">` : ''}</span><span class="rk-rel-tx"><span class="t" data-name>${esc((o.n && o.n[code]) || o.k)}</span>${o.d ? `<span class="d" data-name>${esc(o.d)}</span>` : ''}</span>${rankText ? `<span class="rk-rel-rank">${rankText}</span>` : ''}</${linked ? 'a' : 'span'}></li>`;
  };
  const near = mine.n && mine.n.length
    ? `<div class="rk-card rk-rel-near"><h2>${t(mine.k === 'genre' ? 'game.related_genre_title' : 'game.related_rank_title')}</h2><ul class="rk-rel-list rk-rel-cols" style="--rk-rel-rows:${Math.ceil(mine.n.length / 2)}">${mine.n.map(row).join('')}</ul></div>`
    : '';
  const dev = mine.d && mine.d.length && developer
    ? `<div class="rk-card rk-rel-dev"><h2>${t('game.related_dev_title', { dev: `<span data-name>${esc(developer)}</span>` })}</h2><ul class="rk-rel-list">${mine.d.map(row).join('')}</ul></div>`
    : '';
  return ad + (near || dev ? `<div class="rk rk-related grid-full${near && dev ? '' : ' rk-related-single'}">${near}${dev}</div>` : '');
}

// A regional version's name with its market (src/build/regional-versions.js qualifier q).
function regionalName(name, q) {
  const market = [q.m === 'steam' ? t('layout.steam') : q.m === 'global' ? t('game.regional_global') : t(COUNTRY_KEYS[q.m]), q.st && t(STORE_KEYS[q.st]), q.d].filter(Boolean).join(t('game.regional_sep'));
  return t('game.regional_name', { name, market });
}

// A regional version's labels (fitTitle): its full label, then the one with the developer without its company form (q.ds).
const labelsOf = (q) => q && [q, ...(q.ds ? [{ ...q, d: q.ds }] : [])].map((label) => (n) => regionalName(n, label));

// A game page's title in the current edition: the title template of its platforms, within the title budget (fitTitle), with
// the label of a regional version (qualifier q).
function gameTitle(plainName, platforms, q) {
  const mobile = platforms.some((p) => p === 'ios' || p === 'android');
  return fitTitle(plainName, (name) => (mobile ? ['game.seo_title_mobile'] : ['game.seo_title_steam', 'game.seo_title_steam_short']).map((k) => t(k, { name })), labelsOf(q));
}

// The other pages of the edition under the same name (game.regional[<edition>].o), each with its market.
function renderRegional(regional) {
  if (!regional || !regional.o) return '';
  const items = regional.o.map((o) => `<li><a href="/games/${encodeURIComponent(o.s)}/" data-name>${esc(regionalName(o.n, o.q))}</a></li>`).join('');
  return `<div class="home-card grid-full game-regional"><div class="home-card-header"><h2 class="home-card-title">${t('game.regional_title')}</h2></div><div class="home-card-body"><ul class="game-regional-list">${items}</ul></div></div>`;
}

// "Share" chip in the hero's tag row, opening the embed codes of the rank badge, on indexable pages whose game holds a current rank.
function renderEmbedBadge({ slug, pageName, canonicalUrl, game, meta, edition }) {
  if (!slug) return '';
  const badge = renderGameBadge(game, meta, edition.code);
  if (badge.resolved.status !== 'ranked') return '';
  const altText = t('game.embed_alt', { name: pageName });
  const snippets = embedSnippets({ slug, editionCode: edition.code, pageUrl: canonicalUrl, altText });
  const copyText = esc(t('game.embed_copy'));
  const copiedText = esc(t('game.embed_copied'));
  const htmlLabel = esc(t('game.embed_html'));
  const mdLabel = esc(t('game.embed_markdown'));
  return `<details class="game-embed-badge">`
    + `<summary class="game-platform-badge">${esc(t('game.share'))}</summary>`
    + `<div class="game-embed-panel">`
    + `<div class="game-embed-top">`
    + `<div><b class="game-embed-title">${esc(t('game.embed_title'))}</b><p class="game-embed-desc">${esc(t('game.embed_desc'))}</p></div>`
    + `<div class="game-embed-preview"><img class="game-embed-preview-img" src="${esc(snippets.previewUrl)}" alt="${esc(altText)}" width="${badge.width}" height="${badge.height}" loading="lazy" decoding="async"></div>`
    + `</div>`
    + `<div class="game-embed-rows">`
    + `<div class="game-embed-row"><span class="game-embed-label">${htmlLabel}</span><input type="text" class="game-embed-code" readonly value="${esc(snippets.html)}" aria-label="${htmlLabel}"><button type="button" class="game-embed-copy" data-embed-copy data-copy-label="${copyText}" data-copied-label="${copiedText}">${copyText}</button></div>`
    + `<div class="game-embed-row"><span class="game-embed-label">${mdLabel}</span><input type="text" class="game-embed-code" readonly value="${esc(snippets.markdown)}" aria-label="${mdLabel}"><button type="button" class="game-embed-copy" data-embed-copy data-copy-label="${copyText}" data-copied-label="${copiedText}">${copyText}</button></div>`
    + `</div>`
    + `</div>`
    + `</details>`;
}

/**
 * @param {object} game  games-data 한 건: { name, names, slug, platforms, developer, icon, ranked, steam, steamHistory, rank, revenue?, regional? }
 * @param {object} meta  { days, hourlyDate }
 */
function generateGamePage(game, meta = { days: [], hourlyDate: '' }, preview = {}) {
  const { slug = '', platforms = [], developer = '', icon = null, ranked = false, steamHistory = [], steam = null, rank = null } = game;
  const edition = currentEdition();
  const plainName = (game.names && game.names[edition.code]) || game.name;
  // One name per edition (rank/stats.js displayName); the DB name is never appended in parentheses.
  const name = esc(plainName);
  // A page sharing its name with other indexable pages of the edition names its market in the title, H1 and schema name.
  const regional = game.regional && game.regional[edition.code];
  const q = regional && regional.q;
  const pageName = q ? regionalName(plainName, q) : plainName;

  // 플랫폼 체크
  const hasMobilePlatform = platforms.some(p => p === 'ios' || p === 'android');
  const hasPcPlatform = platforms.includes('pc') || platforms.includes('steam');
  // 스팀 데이터 표시: PC 플랫폼이 있거나, 모바일 플랫폼이 없으면서 스팀 데이터가 있는 경우
  const hasSteamData = (hasPcPlatform || !hasMobilePlatform) && steam && (steam.currentPlayers || steam.rank || steam.salesRank);
  const isSteamOnly = !ranked && hasSteamData;
  // 모바일 순위 섹션 표시 여부 (모바일 플랫폼이 있거나 모바일 순위 데이터가 있을 때)
  const showMobileRanking = hasMobilePlatform || ranked;

  // The banner that used to head the page follows its first chart: the rank trend, or the Steam charts on Steam-only pages.
  const chartAd = renderInPageAdSlot(AD_SLOTS.PCHome001, AD_SLOTS.Mobile001);
  const summary = renderGameRankSummary(rank, meta, plainName, edition.country, { ad: chartAd });
  // Metrics renderers live outside this repository and are supplied only by the local preview server, never by the public Worker.
  const previewEnabled = preview.localPreview === true && Boolean(game.revenue) && Boolean(preview.generateAnalysisTabs);
  const analysisPage = previewEnabled && preview.active === 'analysis';
  if (preview.active === 'analysis' && !analysisPage) return null;
  // Indexable editions: the sitemaps, games hub and game links follow the same rule (src/build/game-pages.js): the page's own
  // (indexableEditionCodes) less those where a same-name twin with a longer chart history is indexed instead (regional x).
  const indexableEditions = indexableEditionCodes(rank, game.steamDays || 0, meta).filter((code) => !(game.regional && game.regional[code] && game.regional[code].x));
  const indexable = indexableEditions.includes(edition.code);
  const canonicalUrl = `${siteBaseUrl}${href(analysisPage ? `/analysis/${encodeURIComponent(slug)}/` : `/games/${encodeURIComponent(slug)}/`)}`;
  const embedBadgeHtml = indexable && !analysisPage ? renderEmbedBadge({ slug, pageName, canonicalUrl, game, meta, edition }) : '';
  const revenueSection = previewEnabled ? '' : renderRevenueSection(game.revenue, { slug });
  const overview = describeGame(game, meta, edition.country);
  const overviewHtml = overview.length
    ? `<div class="home-card grid-full game-overview">
          <div class="home-card-header"><h2 class="home-card-title">${t('game.desc_title')}</h2></div>
          <div class="home-card-body"><p>${esc(overview.join(t('game.desc_join')))}</p></div>
        </div>`
    : '';

  // 플랫폼 배지
  const platformBadges = platforms.map(p => {
    const labels = { ios: 'iOS', android: 'Android', pc: 'PC', ps5: 'PlayStation', xbox: 'Xbox', switch: 'Switch' };
    return `<span class="game-platform-badge">${labels[p] || p}</span>`;
  }).join('');

  // 게임 아이콘: 첫 화면에 보이는 이미지라 지연 로딩하지 않는다 (크기는 CSS 72px 기준)
  const iconHtml = icon
    ? `<img class="game-hero-icon" src="${esc(resizeIcon(icon))}" alt="${name}" width="72" height="72" fetchpriority="high" decoding="async" data-img-fallback="hide">`
    : '';

  // Developer and genres link to this edition's publisher and genre ranking pages where they are built
  // (game.links[<edition>], scripts/generate-game-pages.js); otherwise they are plain text.
  const editionLinks = (game.links && game.links[edition.code]) || {};
  const developerHtml = developer
    ? (editionLinks.p ? `<a href="/rankings/publishers/${encodeURIComponent(editionLinks.p)}/" data-name>${esc(developer)}</a>` : `<span data-name>${esc(developer)}</span>`)
    : '';
  const genreIds = (Array.isArray(game.genres) ? game.genres : []).filter((id) => has(`genre.${id}`));
  const genreLabel = (id) => t(`genre.${id}`);
  const genreBadges = genreIds.map((id) => ((editionLinks.g || []).includes(id)
    ? `<a class="game-platform-badge game-genre-badge" href="/rankings/genres/${encodeURIComponent(id)}/">${esc(genreLabel(id))}</a>`
    : `<span class="game-platform-badge game-genre-badge">${esc(genreLabel(id))}</span>`)).join('');

  // Official store pages (game.storeUrls): one link per store; of an App Store's regional pages, the edition's own
  // country, else the storefront-neutral one.
  const storeUrls = Array.isArray(game.storeUrls) ? game.storeUrls : [];
  const appStoreUrls = storeUrls.filter((u) => u.startsWith('https://apps.apple.com/'));
  const storeLinks = [
    [t('stats.app_store'), appStoreUrls.find((u) => u.includes(`/${edition.country}/app/`)) || appStoreUrls.find((u) => u.includes('.com/app/')) || appStoreUrls[0]],
    [t('stats.google_play'), storeUrls.find((u) => u.startsWith('https://play.google.com/'))],
    [t('layout.steam'), storeUrls.find((u) => u.startsWith('https://store.steampowered.com/'))],
  ].filter(([, url]) => url).map(([label, url]) => `<a class="game-platform-badge game-store-link" href="${esc(url)}" target="_blank" rel="noopener">${esc(label)} ↗</a>`).join('');

  // 스팀 차트 섹션 생성 (type: 'ccu' 또는 'sales')
  function generateSteamChartSection(type) {
    if (!steamHistory || steamHistory.length === 0) {
      return `<div class="game-empty">${t('game.no_data')}</div>`;
    }

    const width = 400;
    const height = 200;
    const padding = { top: 18, right: 12, bottom: 28, left: 36 };
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;
    const rankKey = type === 'ccu' ? 'ccuRank' : 'salesRank';
    const color = type === 'ccu' ? '#FF4757' : '#3B82F6';
    const sectionId = 'steam-' + type + '-section';
    const seriesName = type === 'ccu' ? t('game.stat_ccu_rank') : t('game.stat_sales_rank');

    // 일간 데이터
    function generateDailyData() {
      const sorted = [...steamHistory].sort((a, b) => a.date.localeCompare(b.date));
      if (sorted.length === 0) return [];
      const byDate = new Map();
      for (const item of sorted) {
        if (!byDate.has(item.date)) byDate.set(item.date, []);
        byDate.get(item.date).push(item);
      }
      const result = [];
      for (const [date, items] of byDate) {
        const ranks = items.map(d => d[rankKey]).filter(v => v);
        if (ranks.length > 0) result.push({ date, rank: Math.min(...ranks) });
      }
      return result.slice(-7);
    }

    // 주간 데이터
    function generateWeeklyData() {
      const sorted = [...steamHistory].sort((a, b) => a.date.localeCompare(b.date));
      if (sorted.length === 0) return [];
      const result = [];
      const latest = new Date(sorted[sorted.length - 1].date + 'T12:00:00');
      for (let w = 6; w >= 0; w--) {
        const weekEnd = new Date(latest);
        weekEnd.setDate(weekEnd.getDate() - (w * 7));
        const weekStart = new Date(weekEnd);
        weekStart.setDate(weekStart.getDate() - 6);
        const weekData = sorted.filter(d => d.date >= weekStart.toISOString().slice(0,10) && d.date <= weekEnd.toISOString().slice(0,10));
        if (weekData.length === 0) continue;
        const ranks = weekData.map(d => d[rankKey]).filter(v => v);
        if (ranks.length > 0) result.push({ date: weekEnd.toISOString().slice(0,10), rank: Math.min(...ranks) });
      }
      return result;
    }

    // 월간 데이터
    function generateMonthlyData() {
      const sorted = [...steamHistory].sort((a, b) => a.date.localeCompare(b.date));
      if (sorted.length === 0) return [];
      const result = [];
      const latest = new Date(sorted[sorted.length - 1].date + 'T12:00:00');
      for (let m = 6; m >= 0; m--) {
        const targetDate = new Date(latest);
        targetDate.setMonth(targetDate.getMonth() - m);
        const monthStart = new Date(targetDate.getFullYear(), targetDate.getMonth(), 1).toISOString().slice(0,10);
        const monthEnd = new Date(targetDate.getFullYear(), targetDate.getMonth() + 1, 0).toISOString().slice(0,10);
        const monthData = sorted.filter(d => d.date >= monthStart && d.date <= monthEnd);
        if (monthData.length === 0) continue;
        const ranks = monthData.map(d => d[rankKey]).filter(v => v);
        if (ranks.length > 0) result.push({ date: monthEnd, rank: Math.min(...ranks) });
      }
      return result;
    }

    const periods = [
      { id: 'daily', label: t('game.period_day'), data: generateDailyData() },
      { id: 'weekly', label: t('game.period_week'), data: generateWeeklyData() },
      { id: 'monthly', label: t('game.period_month'), data: generateMonthlyData() }
    ];

    // 차트 생성 함수
    function createChart(data) {
      if (data.length === 0) return `<div class="game-empty">${t('game.no_data_short')}</div>`;
      let minRank = Infinity, maxRank = 0;
      data.forEach(d => {
        if (d.rank < minRank) minRank = d.rank;
        if (d.rank > maxRank) maxRank = d.rank;
      });
      if (minRank === Infinity) return `<div class="game-empty">${t('game.no_data_short')}</div>`;

      const rangePadding = Math.max(5, Math.ceil((maxRank - minRank) * 0.15));
      const yMin = Math.max(1, minRank - rangePadding);
      const yMax = maxRank + rangePadding;
      const yRange = yMax - yMin || 1;

      const xLabelPadding = 16; // X축 라벨 영역 안쪽 여백
      const xLabelWidth = chartWidth - xLabelPadding * 2;
      const points = data.map((d, i) => ({
        x: padding.left + xLabelPadding + (i / Math.max(1, data.length - 1)) * xLabelWidth,
        y: padding.top + ((d.rank - yMin) / yRange) * chartHeight,
        rank: d.rank,
        date: d.date
      }));

      let svg = '<svg viewBox="0 0 ' + width + ' ' + height + '" class="game-chart-svg">';
      // 그리드
      const gridCount = 4;
      const gridStep = yRange / gridCount;
      for (let i = 0; i <= gridCount; i++) {
        const val = Math.round(yMin + i * gridStep);
        const y = padding.top + ((val - yMin) / yRange) * chartHeight;
        svg += '<line class="chart-grid" x1="' + padding.left + '" y1="' + y + '" x2="' + (width - padding.right) + '" y2="' + y + '" stroke-dasharray="2,2"/>';
        svg += '<text class="chart-ylabel" x="' + (padding.left - 6) + '" y="' + (y + 4) + '" font-size="10" text-anchor="end">' + val + '</text>';
      }
      // X축 라벨
      data.forEach((d, i) => {
        const x = padding.left + xLabelPadding + (i / Math.max(1, data.length - 1)) * xLabelWidth;
        svg += '<text class="chart-xlabel" x="' + x + '" y="' + (height - 6) + '" text-anchor="middle">' + formatMonthDay(d.date) + '</text>';
      });
      // 라인
      if (points.length > 1) {
        const pathD = points.map((p, i) => (i === 0 ? 'M' : 'L') + p.x + ',' + p.y).join(' ');
        svg += '<path data-rank-series="0" d="' + pathD + '" fill="none" stroke="' + color + '" stroke-width="2"/>';
      }
      // 점 먼저 그리기
      points.forEach(p => {
        svg += '<circle data-rank-series="0" cx="' + p.x + '" cy="' + p.y + '" r="4" fill="' + color + '"/>';
      });
      // 라벨은 나중에 그려서 항상 앞에 표시
      points.forEach(p => {
        const labelY = p.y < 20 ? p.y + 16 : p.y - 8;
        svg += '<text data-rank-series="0" x="' + p.x + '" y="' + labelY + '" fill="' + color + '" font-size="12" text-anchor="middle" font-weight="600">' + p.rank + '</text>';
      });
      svg += '</svg>';
      return interactiveRankChart(svg, data.map(p => p.date), [{ name: seriesName, color, values: data.map(p => p.rank) }], points.map(p => p.x), data.map(p => formatDay(p.date)));
    }

    // 기간별 컨텐츠 생성
    let chartContents = '';
    periods.forEach((period, i) => {
      chartContents += '<div class="trend-content' + (i === 0 ? ' active' : '') + '" data-period="' + period.id + '">' + createChart(period.data) + '</div>';
    });

    return '<div class="rank-trend-section ' + sectionId + '">' +
      '<div class="trend-tab-row"><div class="tab-group trend-tabs-right">' +
      periods.map((p, i) => '<button class="tab-btn' + (i === 0 ? ' active' : '') + '" data-trend-period="' + p.id + '">' + p.label + '</button>').join('') +
      '</div></div><div class="trend-charts">' + chartContents + '</div><p class="game-chart-note">' + t('game.chart_note') + '</p></div>' +
      '<script>(function(){var s=document.querySelector(".' + sectionId + '");if(!s)return;var ap="daily";' +
      's.querySelectorAll("[data-trend-period]").forEach(function(b){b.addEventListener("click",function(){' +
      's.querySelectorAll("[data-trend-period]").forEach(function(x){x.classList.remove("active")});' +
      'b.classList.add("active");ap=b.dataset.trendPeriod;' +
      's.querySelectorAll(".trend-content").forEach(function(c){c.classList.toggle("active",c.dataset.period===ap)});' +
      '});});})();</script>';
  }

  const players = steam && steam.currentPlayers ? formatNumber(steam.currentPlayers) : '-';

  let content = `
    <section class="section active" id="game">
      <div class="page-container game-page-grid">
        <!-- 게임 히어로 -->
        <div class="home-card game-hero grid-full">
          <div class="game-crumb"><a href="/games/">${t('game.games_db')}</a><span>›</span><span data-name>${esc(plainName)}</span></div>
          <div class="game-hero-content">
            ${iconHtml}
            <div class="game-hero-info">
              <h1 class="game-hero-title" data-name>${esc(pageName)}</h1>
              ${developer ? `<div class="game-hero-developer">${developerHtml}</div>` : ''}
              ${platformBadges || genreBadges || storeLinks || embedBadgeHtml ? `<div class="game-hero-platforms">${platformBadges}${genreBadges}${storeLinks}${embedBadgeHtml}</div>` : ''}
            </div>
            ${summary && summary.hero ? summary.hero : ''}
          </div>
        </div>
        ${previewEnabled ? preview.generateAnalysisTabs(game, { lang: edition.code, active: analysisPage ? 'analysis' : 'rank' }) : renderGameTabs(game.analysis, slug, edition.code, game.analysisSlug || slug)}
        <!-- rank-content-start -->
        ${overviewHtml}
        ${renderRegional(regional)}
            ${isSteamOnly && steam ? `
        <div class="home-card grid-full game-steam-summary">
          <div class="home-card-header"><h2 class="home-card-title">${t('game.steam_analysis')}</h2></div>
            <div class="game-hero-stats">
              <div class="game-hero-stat stat-ccu">
                <span class="game-hero-stat-label">${t('game.stat_ccu_rank')}</span>
                <span class="game-hero-stat-value">${steam.rank || '-'}</span>
              </div>
              <div class="game-hero-stat stat-sales">
                <span class="game-hero-stat-label">${t('game.stat_sales_rank')}</span>
                <span class="game-hero-stat-value">${steam.salesRank || '-'}</span>
              </div>
              <div class="game-hero-stat stat-players">
                <span class="game-hero-stat-label">${t('game.stat_current_players')}</span>
                <span class="game-hero-stat-value">${players}</span>
              </div>
            </div>
        </div>
            ` : ''}

        ${isSteamOnly ? `
        <!-- 스팀 게임 순위 -->
        <div class="home-card game-steam-chart">
          <div class="home-card-header">
            <h2 class="home-card-title">${t('game.stat_ccu_rank')}</h2>
          </div>
          <div class="home-card-body">${generateSteamChartSection('ccu')}</div>
        </div>
        <!-- 스팀 게임 순위 히스토리 -->
        <div class="home-card game-steam-chart">
          <div class="home-card-header">
            <h2 class="home-card-title">${t('game.stat_sales_rank')}</h2>
          </div>
          <div class="home-card-body">${generateSteamChartSection('sales')}</div>
        </div>
        ${chartAd}
        ` : showMobileRanking ? `
        <!-- 이력이 부족해도 동일한 상세 레이아웃을 유지한다. -->
        <div class="home-card grid-full">
          <div class="home-card-header">
            <h2 class="home-card-title">${t('game.revenue_analysis')}</h2>
          </div>
          <div class="home-card-body">${summary ? summary.html : `<div class="game-empty">${t('game.no_analysis_records')}</div>`}</div>
        </div>
        ${summary ? '' : chartAd}
        ` : ''}
        ${game.steamRecord ? `
        <!-- Steam record (the former /steam/<appid>/ page) -->
        <div class="home-card grid-full game-steam-record">
          <div class="home-card-header"><h2 class="home-card-title">${t('layout.steam')}</h2></div>
          <div class="home-card-body"><div class="rk rk-game"><div class="rk-hero">${steamPills(game.steamRecord)}<div class="actions">${steamStoreLink(game.steamRecord)}</div></div>${renderSteamRecord(game.steamRecord)}</div></div>
        </div>
        ` : ''}
        ${renderRelated(game.related, edition.code, developer)}${revenueSection ? REVENUE_SLOT : ''}

      </div>
    </section>
  `;

  if (analysisPage) {
    content = content.slice(0, content.indexOf('<!-- rank-content-start -->')) +
      preview.generateAnalysisContent(game, { lang: edition.code, genreName: require('../components/revenue-charts').subgenreName, ad: () => renderInPageAd('ga-ad'),
        lock: preview.lock || null }) + '</div></section>';
    content = content.replace(`<span data-name>${esc(plainName)}</span></div>`,
      `<a href="${href(`/games/${encodeURIComponent(slug)}/`)}" data-name>${esc(plainName)}</a><span>›</span><span>${esc(preview.analysisText(edition.code).tabAnalysis)}</span></div>`);
  }

  // 최근 본 게임 저장 + 임베드 배지 복사
  const embedCopyScript = embedBadgeHtml ? `
    (function() {
      var root = document.querySelector('.game-embed-badge');
      if (!root) return;
      root.querySelectorAll('.game-embed-code').forEach(function(input) {
        input.addEventListener('focus', function() { input.select(); });
      });
      root.querySelectorAll('[data-embed-copy]').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var row = btn.closest('.game-embed-row');
          var input = row && row.querySelector('.game-embed-code');
          if (!input) return;
          var text = input.value;
          var done = function() {
            btn.textContent = btn.dataset.copiedLabel || 'Copied';
            btn.classList.add('is-copied');
            clearTimeout(btn._t);
            btn._t = setTimeout(function() {
              btn.textContent = btn.dataset.copyLabel || 'Copy';
              btn.classList.remove('is-copied');
            }, 1800);
          };
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, function() {
              input.focus();
              input.select();
              try { document.execCommand('copy'); } catch (e) {}
              done();
            });
          } else {
            input.focus();
            input.select();
            try { document.execCommand('copy'); } catch (e) {}
            done();
          }
        });
      });
    })();` : '';
  const pageScripts = `<script>
    (function() {
      const RECENT_KEY = 'gamerscroll_recent_searches';
      const MAX_RECENT = 8;
      const gameInfo = ${jsonForScript({ name: plainName, slug, icon: icon || '' })};
      try {
        let recent = JSON.parse(localStorage.getItem(RECENT_KEY)) || [];
        recent = recent.filter(g => g.slug !== gameInfo.slug);
        recent.unshift(gameInfo);
        recent = recent.slice(0, MAX_RECENT);
        localStorage.setItem(RECENT_KEY, JSON.stringify(recent));
      } catch (e) {}
    })();${embedCopyScript}
  </script>`;

  const seoTitle = gameTitle(plainName, platforms, q);
  // The data-derived overview replaces the formulaic rank-summary / generic description.
  // Short complete sentence used when the data-derived text does not fit the meta budget (a name-free site line if the name makes even this too long).
  const nameDescription = t(hasMobilePlatform ? 'game.seo_desc_mobile' : 'game.seo_desc_steam', { name: plainName });
  const fallbackDescription = width(nameDescription) <= MAX_WIDTH ? nameDescription : t('head.daily_records_and_analysis_of');
  const seoDescription = overview.length
    ? trimDescription(overview, t('game.desc_join'), fallbackDescription)
    : summary && summary.text
    ? fitSentences(summary.text, fallbackDescription)
    : fallbackDescription;
  const seoKeywords = t(hasMobilePlatform ? 'game.seo_keywords_mobile' : 'game.seo_keywords_steam', { name: plainName });

  // 플랫폼에 따른 운영체제·게임 플랫폼 목록 생성
  const osMap = { ios: 'iOS', android: 'Android', pc: 'Windows', steam: 'Windows', ps5: 'PlayStation 5', xbox: 'Xbox', switch: 'Nintendo Switch' };
  const operatingSystems = [...new Set(platforms.map(p => osMap[p]).filter(Boolean))];
  const operatingSystem = operatingSystems.length > 0 ? operatingSystems.join(', ') : null;
  const platformMap = { ios: 'iOS', android: 'Android', pc: 'PC', steam: 'Steam', ps5: 'PlayStation 5', xbox: 'Xbox', switch: 'Nintendo Switch' };
  const gamePlatforms = [...new Set([
    ...platforms.map(p => platformMap[p]).filter(Boolean),
    ...(storeUrls.some(u => u.startsWith('https://store.steampowered.com/')) ? ['Steam'] : [])
  ])];
  const alternateNames = [...new Set(
    [game.name, ...(game.names ? Object.values(game.names) : [])]
      .map(v => String(v || '').trim())
      .filter(v => v && v !== pageName)
  )];
  const latestMetaDate = meta && Array.isArray(meta.days) && meta.days.length ? meta.days[meta.days.length - 1] : '';
  const latestSteamDate = steamHistory.reduce((max, h) => (h && h.date && h.date > max ? h.date : max), '');
  const schemaDateModified = [latestMetaDate, latestSteamDate].filter(Boolean).sort().pop() || null;
  const schemaDescription = overview.length
    ? overview.join(t('game.desc_join'))
    : cleanDescription(seoDescription, overview, t('game.desc_join'));

  // 게임별 OG 이미지: iOS/Android 아이콘은 512px로 정규화하고, 최소 규격 미달 Steam 소형 캡슐은 기본 OG로 폴백한다.
  const ogMeta = (() => {
    if (typeof icon !== 'string' || !/^https?:\/\//.test(icon) || isSmallSteamCapsule(icon)) {
      return { ogImage: '', ogImageWidth: null, ogImageHeight: null };
    }
    if (icon.includes('mzstatic.com/')) {
      return { ogImage: icon.replace(/\/\d+x\d+bb\.[a-z]+/i, '/512x512bb.jpg'), ogImageWidth: 512, ogImageHeight: 512 };
    }
    if (icon.includes('googleusercontent.com/')) {
      return { ogImage: `${icon.split('=')[0]}=s512`, ogImageWidth: 512, ogImageHeight: 512 };
    }
    return { ogImage: icon, ogImageWidth: null, ogImageHeight: null };
  })();

  const html = wrapWithLayout(content, {
    currentPage: 'game',
    title: seoTitle,
    brand: !nameAlone(plainName, labelsOf(q)).includes(seoTitle),
    description: seoDescription,
    keywords: seoKeywords,
    canonical: canonicalUrl,
    pageScripts,
    noindex: previewEnabled || !indexable,
    alternateEditions: indexableEditions,
    ...ogMeta,
    breadcrumbs: [
      { name: t('game.home'), url: `${siteBaseUrl}${href('/')}` },
      { name: t('game.games_db'), url: `${siteBaseUrl}${href('/games/')}` },
      { name: plainName, url: canonicalUrl }
    ],
    // noindex 페이지는 스키마 생략. genre: 히어로에 보이는 장르, sameAs: 공식 스토어 페이지 (game.storeUrls)
    softwareSchema: indexable ? {
      name: pageName,
      ...(alternateNames.length ? { alternateName: alternateNames } : {}),
      description: schemaDescription,
      url: canonicalUrl,
      inLanguage: edition.hreflang,
      image: ogMeta.ogImage || icon || null,
      ...(developer ? { author: developer, publisher: developer } : {}),
      operatingSystem,
      ...(gamePlatforms.length ? { gamePlatform: gamePlatforms } : {}),
      genre: genreIds.map(genreLabel),
      ...(schemaDateModified ? { dateModified: schemaDateModified } : {}),
      sameAs: Array.isArray(game.storeUrls) ? game.storeUrls : []
    } : null
  });
  // The revenue section (no links, images or names to post-process; its charts and tables render in the browser) joins
  // after the layout's whole-page passes, which would otherwise rescan it within the Workers CPU budget.
  return revenueSection ? html.replace(REVENUE_SLOT, () => revenueSection) : html;
}

module.exports = { generateGamePage, summaryDays, renderInPageAd, regionalName, gameTitle };
