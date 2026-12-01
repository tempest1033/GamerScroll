// 런타임 상태와 빌드 후 생성되는 화면의 CSS 보존 계약.
module.exports = {
  standard: [
    'active', 'loaded', 'open', 'hidden', 'expanded', 'collapsed',
    'fonts-loaded', 'nav-ready', 'thumb-fallback', 'search-hidden',
    'feed-top-spacer', 'ad-card', 'ad-card-scroll', 'adsbygoogle',
    'ads-disabled', 'deferred-css-pending', 'realtime', 'rk',
    // body class is built as `page-${currentPage}` for game pages (rendered on request) and analysis pages (built in gamerscroll-forecast), so the literals never appear in scanned sources
    'page-game', 'page-analysis',
  ],
  // rv-: revenue estimate section of the game pages (rendered on request, src/templates/components/revenue-section.js)
  deep: [/^search-/, /^is-/, /^has-/, /^apexcharts-/, /^ad-/, /^rk-/, /^rv-/],
  greedy: [/^gs-ad-/, /^rk-/, /^rv-/],
  // Declared in the core bundle but read by the game bundle or by inline styles (--store-*: home chart lines and legend dots), so PurgeCSS sees no use.
  variables: [/^--font-/, /^--data-/, /^--line$/, /^--line-strong$/, /^--store-/, /^--chip-bg$/, /^--fs-/, /^--fw-/],
};
