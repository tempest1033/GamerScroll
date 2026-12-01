'use strict';
const { t, formatDate, currentEdition, editionHasPage } = require('../../i18n');
const { loadGenres } = require('../../rank/genres');

// Filter buttons above a ranking (period · genre · theme). Each opens a menu of plain links, so crawlers still reach
// every page from here.
const CARET = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5 6 7.5 9 4.5"/></svg>';
// A click outside an open menu (opening another one included) closes it; Esc closes it and returns focus to its button.
const PICKS_SCRIPT = `<script>(function(){var p=[].slice.call(document.currentScript.previousElementSibling.querySelectorAll('details'));document.addEventListener('click',function(e){p.forEach(function(d){if(d.open&&!d.contains(e.target))d.open=false;});});document.addEventListener('keydown',function(e){if(e.key==='Escape')p.forEach(function(d){if(d.open){d.open=false;d.querySelector('summary').focus();}});});})();</script>`;
const option = (o) => `<a href="${o.href}"${o.active ? ' class="active" aria-current="page"' : ''}>${o.label}</a>`;
// picks: [{ name, label, value?, groups: [{ heading?, options: [{ href, label, active }] }] }]. While the current page is in
// a pick's menu, its button reads "label value" (value defaults to that option's label); a pick without options is left out.
function rankPicks(picks) {
  const shown = picks.filter((p) => p.groups.some((g) => g.options.length));
  if (!shown.length) return '';
  return `<div class="rk-picks">${shown.map((p) => {
    const current = p.groups.flatMap((g) => g.options).find((o) => o.active);
    const text = current ? `<span class="k">${p.label}</span> ${p.value || current.label}` : p.label;
    const menu = p.groups.filter((g) => g.options.length).map((g) => `${g.heading ? `<p class="rk-pick-h">${g.heading}</p>` : ''}<div class="rk-pick-opts">${g.options.map(option).join('')}</div>`).join('');
    return `<details class="rk-pick rk-pick-${p.name}"><summary>${text}${CARET}</summary><div class="rk-pick-menu">${menu}</div></details>`;
  }).join('')}</div>${PICKS_SCRIPT}`;
}
// months: ascending 'YYYY-MM'; a group per year, newest year first.
function periodPick(months, current, hrefOf) {
  const years = [...new Set(months.map((mo) => mo.slice(0, 4)))].reverse();
  return {
    name: 'period',
    label: t('rank.period'),
    value: formatDate(`${current}-01`, { year: 'numeric', month: 'short' }),
    groups: years.map((y) => ({
      heading: formatDate(`${y}-01-01`, { year: 'numeric' }),
      options: months.filter((mo) => mo.startsWith(y)).map((mo) => ({ href: hrefOf(mo), label: formatDate(`${mo}-01`, { month: 'short' }), active: mo === current })),
    })),
  };
}
// The genre button ("All" at allHref, then the genres) and the theme button, over the categories whose page hrefOf(id) the
// edition builds (or `has` accepts). active: the page's category id, 'all' for the "All" page.
function categoryPicks({ allHref, hrefOf, active, has = (id) => editionHasPage(currentEdition().code, hrefOf(id)) }) {
  const { categories } = loadGenres();
  const options = (kind) => categories.filter((c) => c.kind === kind && has(c.id)).map((c) => ({ href: hrefOf(c.id), label: c.label, active: c.id === active }));
  const genres = options('genre'), themes = options('tag');
  if (!genres.length && !themes.length) return [];
  return [
    { name: 'genre', label: t('genres.genre'), groups: [{ options: [{ href: allHref, label: t('genres.all'), active: active === 'all' }, ...genres] }] },
    { name: 'theme', label: t('genres.theme'), groups: [{ options: themes }] },
  ];
}
module.exports = { rankPicks, periodPick, categoryPicks };
