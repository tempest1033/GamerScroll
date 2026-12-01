/**
 * 헤더 컴포넌트 (로고)
 */

const { t } = require('../../i18n');
const { renderEditionSelector, editionSelectorStyle } = require('./edition-selector');
const { navItems, navIdOf, navBadge } = require('./nav');

// 상단 바 오른쪽 상태 문구 (마지막 수집 시각). 빌드 스크립트가 데이터 로드 후 넣는다.
let headerStatus = '';
function setHeaderStatus(text) { headerStatus = String(text || ''); }

// 로고 글자를 도형으로 고정해 웹폰트 로딩 전후에도 모양이 바뀌지 않는다.
// 모든 페이지에 두 번(헤더·모바일 검색바) 들어가므로 좌표를 소수 첫째 자리로 줄인다: 11.9KB → 3.9KB, 오차 0.02px 미만.
const LOGO_SVG = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../../assets/logo-wordmark-outlined.svg'), 'utf8')
  .replace(/-?\d+\.\d{2,}/g, (n) => String(+Number(n).toFixed(1)));

function generateHeader(currentPage = 'home', pagePath = '/', alternateEditions = null) {
  const activeId = navIdOf(currentPage);
  return `
  <style>
    .gs-header { padding: 0 !important; position: sticky; top: 0; z-index: 100000; background: var(--gs-header-bg); -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px); border-bottom: 1px solid var(--border); }
    .gs-header-inner {
      display: flex !important;
      align-items: center;
      justify-content: flex-start !important;
      max-width: var(--site-max-width, 1240px);
      height: 68px;
      margin: 0 auto;
      padding: 0 var(--site-gutter, 40px) !important;
      gap: 32px;
    }
    .gs-logo { flex-shrink: 0; color: var(--text); }
    .gs-logo .logo-svg { height: 18px; width: 165px; display: block; }
    .gs-nav { display: flex; gap: 26px; }
    .gs-nav a { font-size: 15px; font-weight: 600; color: var(--text-muted); text-decoration: none; white-space: nowrap; padding: 4px 0; position: relative; }
    .gs-nav a:hover, .gs-nav a.active { color: var(--primary); }
    .gs-nav a.active::after { content: ""; position: absolute; left: 0; right: 0; bottom: -23px; height: 3px; border-radius: 3px 3px 0 0; background: var(--primary); }
    .gs-nav-new { display: inline-block; vertical-align: 1px; font-style: normal; font-size: 9.5px; font-weight: 800; line-height: 15px; color: #fff; background: #d92d20; border-radius: 4px; padding: 0 4px; margin-left: 4px; }
    .nav-item.gs-nav-badged { flex-direction: row; flex-wrap: nowrap; }
    /* 모바일 내비는 5칸 균등: 배지는 칸을 넓히지 않고 글자 오른쪽 위에 얹는다. */
    @media (max-width: 768px) {
      body .nav .nav-inner .nav-item.gs-nav-badged { position: relative; overflow: visible; }
      .nav-item .gs-nav-new { position: absolute; top: 4px; right: 0; margin: 0; font-size: 8px; line-height: 12px; padding: 0 3px; }
    }
    .gs-status { margin-left: 0; font-size: 11px; color: var(--text-muted); white-space: nowrap; }
    @media (max-width: 1120px) { .gs-status { display: none; } .gs-header-inner { gap: 22px; } .gs-nav { gap: 18px; } }
    /* 로고·메뉴·나라 버튼은 줄지 않으므로, 폭이 모자라면 검색창이 줄어 헤더가 화면 밖으로 밀리지 않게 한다. */
    .gs-search { position: relative; flex: 0 1 240px; min-width: 0; margin-left: auto; }
    .gs-search .search-box {
      display: flex;
      align-items: center;
      height: 36px;
      background: var(--bg);
      border: 1px solid transparent;
      border-radius: 10px;
      padding: 0 12px;
      transition: border-color 0.15s;
    }
    .gs-search .search-box:focus-within { border-color: var(--primary); background: var(--card); }
    .gs-search .search-input {
      flex: 1;
      min-width: 0;
      background: transparent;
      border: none;
      outline: none;
      color: var(--text);
      font-size: 14px;
    }
    .gs-search .search-input::placeholder { color: var(--text-muted); }
    .gs-search .search-btn {
      background: transparent;
      border: none;
      padding: 4px;
      cursor: pointer;
      color: var(--text-muted);
      display: flex;
      align-items: center;
    }
    .gs-search .search-btn svg { width: 18px; height: 18px; }
    .gs-search .search-dropdown {
      position: absolute !important;
      top: calc(100% + 4px) !important;
      left: 0 !important;
      right: 0 !important;
      transform: none !important;
      width: 100% !important;
      max-width: none !important;
      background: var(--card) !important;
      border: 1px solid var(--border) !important;
      border-radius: 12px !important;
      display: none;
      z-index: 99999 !important;
      max-height: 400px !important;
      overflow-y: auto;
      box-shadow: var(--shadow-lg) !important;
      margin-top: 0 !important;
    }
    .gs-search .search-dropdown.active { display: block; }
    /* PC에서 별도 search-container 숨김 (헤더 내장으로 대체) */
    @media (min-width: 769px) {
      body:not(.detail-page) > .search-container { display: none !important; }
    }
    @media (max-width: 768px) {
      .gs-header { display: none !important; }
    }${editionSelectorStyle}
  </style>
  <header class="header gs-header">
    <div class="header-inner gs-header-inner">
      <div class="header-title gs-logo">
        <a href="/">
          <span class="visually-hidden">${t('head.gamerscroll')}</span>
          ${LOGO_SVG}
        </a>
      </div>
      <nav class="gs-nav" aria-label="${t('header.main_menu')}">${navItems.map((it) => `<a class="${it.id === activeId ? 'active' : ''}" href="${it.href}">${it.label}${navBadge(it)}</a>`).join('')}</nav>
      <div class="gs-search">
        <div class="search-box">
          <input type="text" class="search-input" aria-label="${t('header.search_games')}" placeholder="${t('header.search_games')}" autocomplete="off">
          <button class="search-btn" type="button" aria-label="${t('layout.search')}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
            </svg>
          </button>
        </div>
        <div class="search-dropdown"></div>
      </div>
      ${headerStatus ? `<span class="gs-status">${headerStatus}</span>` : ''}
      ${renderEditionSelector({ path: pagePath, editions: alternateEditions })}
    </div>
  </header>`;
}

module.exports = { generateHeader, setHeaderStatus, LOGO_SVG };
