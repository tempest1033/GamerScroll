'use strict';

/**
 * Past-day charts for /rankings/history/ (src/templates/pages/rank-hub.js renderHistory):
 *   docs/rankings-data/<YYYY-MM-DD>.json   = { date, lists: { <chart key>: [app index, ...] } }, one per chart day
 *   docs/rankings-data/apps-<YYYY-MM>.json = [[appId, title, developer, icon, slug], ...], the apps of that month's days
 *   chart key = <country>_<store>_<chart> (kr_ios_grossing); a list's position is the rank; an index points into the
 *   day's month file (-1 = empty position); slug is '' for a game without a page.
 * The page reads these in the browser: a static page per day, chart and edition would be tens of thousands of files.
 * Apps live in the month file because their icon URLs make up most of the bytes and repeat every day; a month's apps
 * are numbered in day order, so a finished month's files stay byte-identical from build to build.
 */
const fs = require('fs');
const path = require('path');
const { resizeIcon } = require('../utils/resize-icon');
const { createSlug } = require('./game-data');

const CHARTS = ['grossing', 'free'];
const chartKey = (country, store, chart) => `${country}_${store}_${chart}`;

// The day's lists, numbering its apps into the month's `apps` (index: app key → position, shared by the month's days).
function dayLists(S, day, pageSlugs, apps, index) {
  const lists = {};
  for (const country of Object.keys(S.COUNTRIES)) {
    for (const store of Object.keys(S.STORES)) {
      for (const chart of CHARTS) {
        const rows = ((chart === 'free' ? day.rowsFree : day.rows)[country] || {})[store] || [];
        if (!rows.length) continue;
        lists[chartKey(country, store, chart)] = rows.map((r) => {
          if (!r) return -1;
          const key = `${store}\0${r.appId || ''}\0${r.title || ''}`;
          if (!index.has(key)) {
            const g = S.gameOf(store, r);
            const slug = g && (g.slug || createSlug(g.key, g.appIds));
            index.set(key, apps.length);
            apps.push([String(r.appId || ''), r.title || '', r.developer || (g && g.developer) || '', resizeIcon(r.icon || (g && g.icon) || ''), slug && pageSlugs.has(slug) ? slug : '']);
          }
          return index.get(key);
        });
      }
    }
  }
  return lists;
}

// → { days: [{ date, lists }], months: { <YYYY-MM>: apps } }
function rankHistory(S, pageSlugs) {
  const months = {};
  const indexes = {};
  const days = S.days.map((day) => {
    const month = day.date.slice(0, 7);
    if (!months[month]) { months[month] = []; indexes[month] = new Map(); }
    return { date: day.date, lists: dayLists(S, day, pageSlugs, months[month], indexes[month]) };
  });
  return { days, months };
}

function writeRankHistory(docsDir, S, pageSlugs) {
  const dir = path.join(docsDir, 'rankings-data');
  fs.mkdirSync(dir, { recursive: true });
  const { days, months } = rankHistory(S, pageSlugs);
  for (const day of days) fs.writeFileSync(path.join(dir, `${day.date}.json`), JSON.stringify(day), 'utf8');
  for (const [month, apps] of Object.entries(months)) fs.writeFileSync(path.join(dir, `apps-${month}.json`), JSON.stringify(apps), 'utf8');
}

module.exports = { chartKey, rankHistory, writeRankHistory };
