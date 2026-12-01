/**
 * 네비게이션 컴포넌트
 */

// 순위 데이터 사이트 내비: 모바일 · 지표 분석 · 트렌딩 · 스팀 · 게임 DB. 홈(/)은 로고로 간다.
// 지표 분석(/analysis/)은 별도 Worker가 모든 에디션 경로로 내려주는 페이지다.
const { t: tt } = require('../../i18n');
const navItems = [
  { id: 'rankings', label: tt('nav.mobile'), href: '/rankings/' },
  { id: 'analysis', label: tt('nav.metrics'), href: '/analysis/', badge: 'NEW' },
  { id: 'trending', label: tt('nav.trending'), href: '/trending/' },
  { id: 'steam', label: tt('layout.steam'), href: '/steam/' },
  { id: 'games', label: tt('layout.game_db'), href: '/games/' }
];
// 새 메뉴 표시 배지 (스타일: header.js .gs-nav-new)
const navBadge = (item) => (item.badge ? `<i class="gs-nav-new">${item.badge}</i>` : '');
// 페이지 ID → 내비 항목 (게임 상세는 게임 DB를 활성화. 홈은 활성 항목 없음)
const NAV_ALIAS = { game: 'games' };
const navIdOf = (currentPage) => NAV_ALIAS[currentPage] || currentPage;

function generateNav(currentPage = 'home') {
  const activeId = navIdOf(currentPage);

  return `
  <nav class="nav">
    <div class="nav-inner">
      ${navItems.map(item => `
      <a class="nav-item${item.id === activeId ? ' active' : ''}${item.badge ? ' gs-nav-badged' : ''}" href="${item.href}">${item.label}${navBadge(item)}</a>`).join('')}
    </div>
  </nav>`;
}

module.exports = { generateNav, navItems, navIdOf, navBadge };
