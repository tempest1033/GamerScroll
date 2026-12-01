'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../src/i18n');
const { loadRankStats } = require('../src/rank/stats');
const hub = require('../src/templates/pages/rank-hub');
const marketPlan = require('../functions/_lib/market-plan');
const { redirectsText } = require('../src/build/routing');

const HOME = { en: 'us', ja: 'jp', 'zh-cn': 'cn', ko: 'kr', 'zh-tw': 'tw' };

function withPlans(fn) {
  const S = loadRankStats();
  const plans = {};
  for (const e of i18n.EDITIONS) { i18n.setEdition(e.code); plans[e.code] = hub.marketPages(S, e.country); }
  i18n.setPageAvailability(hub.marketAvailability(plans));
  try { return fn(S, plans); } finally { i18n.setPageAvailability(null); i18n.setEdition('en'); }
}

test('each edition builds its market pages from its home market', () => {
  for (const e of i18n.EDITIONS) assert.equal(e.country, HOME[e.code]);
  withPlans((S) => {
    for (const e of i18n.EDITIONS) {
      i18n.setEdition(e.code);
      const month = S.latestMonth;
      assert.ok(hub.renderMonthly(month, e.country).includes(S.COUNTRIES[e.country]), `${e.code} monthly names ${e.country}`);
      assert.ok(hub.renderPublishers(e.country).includes(S.COUNTRIES[e.country]), `${e.code} publishers names ${e.country}`);
      assert.ok(hub.renderRecords(e.country).includes(S.COUNTRIES[e.country]), `${e.code} records names ${e.country}`);
      assert.ok(hub.renderGenre('all', e.country).includes(S.COUNTRIES[e.country]), `${e.code} genres names ${e.country}`);
    }
  });
});

test('availability only names pages the market has; hreflang and links follow it', () => {
  withPlans((S, plans) => {
    const missing = [];
    for (const id of plans.ja.genres) if (!plans['zh-cn'].genres.has(id)) missing.push(id);
    assert.ok(missing.length, 'fixture: a genre that jp has and cn lacks');
    const path = `/rankings/genres/${missing[0]}/`;
    assert.equal(i18n.editionHasPage('zh-cn', path), false);
    assert.equal(i18n.editionHasPage('ja', path), true);
    i18n.setEdition('ja');
    const html = hub.renderGenre(missing[0], 'jp');
    assert.ok(!html.includes('<link rel="alternate" hreflang="zh-CN"'), 'no hreflang to the edition without the page');
    assert.ok(html.includes('<link rel="alternate" hreflang="ja"'));
    // genre tabs of a market link only genres that market built
    i18n.setEdition('zh-cn');
    const tabs = [...hub.renderGenre('all', 'cn').matchAll(/href="\/zh-cn\/rankings\/genres\/([^/"]+)\/"/g)].map((m) => m[1]);
    for (const id of tabs) assert.ok(plans['zh-cn'].genres.has(id), `cn genre tab ${id}`);
    // publisher hub links only built publisher pages
    const pubs = [...hub.renderPublishers('cn').matchAll(/href="\/zh-cn\/rankings\/publishers\/([^/"]+)\/"/g)].map((m) => decodeURIComponent(m[1]));
    for (const slug of pubs) assert.ok(plans['zh-cn'].publishers.has(slug), `cn publisher link ${slug}`);
  });
});

test('a genre page without market rows is not built', () => {
  withPlans((S, plans) => {
    const missing = [...plans.ja.genres].find((id) => !plans['zh-cn'].genres.has(id));
    i18n.setEdition('zh-cn');
    assert.equal(hub.renderGenre(missing, 'cn'), null);
  });
});

test('a month\'s genre page is built exactly where the plan lists it, and every link to one reaches a built page', () => {
  withPlans((S, plans) => {
    const { categories } = require('../src/rank/genres').loadGenres();
    const LINK = /href="(\/(?:ja|ko|zh-cn|zh-tw))?\/rankings\/monthly\/(\d{4}-\d{2})\/([^/"]+)\/"/g;
    // zh-tw builds some genres in some months only; zh-cn builds none.
    for (const code of ['zh-tw', 'zh-cn']) {
      const { country } = i18n.EDITIONS.find((e) => e.code === code);
      const plan = plans[code];
      i18n.setEdition(code);
      const pages = [...plan.genres].map((id) => hub.renderGenre(id, country));
      for (const mo of S.builtMonthsFor(country)) {
        pages.push(hub.renderMonthly(mo, country));
        for (const { id } of categories) {
          const html = hub.renderMonthlyGenre(mo, id, country);
          assert.equal(html !== null, plan.monthlyGenres.has(`${mo}/${id}`), `${code} ${mo}/${id}`);
          pages.push(html);
        }
      }
      const links = pages.filter(Boolean).flatMap((html) => [...html.matchAll(LINK)]);
      for (const [, prefix, mo, id] of links) {
        const target = prefix ? prefix.slice(1) : 'en';
        assert.ok(plans[target].monthlyGenres.has(`${mo}/${id}`), `${code} page links ${target} ${mo}/${id}`);
      }
      assert.equal(links.length > 0, plan.monthlyGenres.size > 0, `${code}: its genre months are linked`);
    }
  });
});

test('a month\'s genre page is served where it is built and sent to its month where it is not', () => {
  withPlans((S, plans) => {
    const page = (key) => `/rankings/monthly/${key}/`;
    const monthPage = (plan, key) => { const mo = key.split('/')[0]; return plan.monthly.has(mo) ? `/rankings/monthly/${mo}/` : '/rankings/monthly/'; };
    // Localized editions: static redirects, within the Pages rule budget (redirectsText throws beyond it).
    const rules = redirectsText(plans, Object.fromEntries(i18n.EDITIONS.map((e) => [e.code, e.prefix]))).split('\n');
    const cnLacks = [...plans.ko.monthlyGenres].find((key) => !plans['zh-cn'].monthlyGenres.has(key));
    assert.ok(cnLacks, 'fixture: a genre month that kr has and cn lacks');
    assert.ok(rules.includes(`/zh-cn${page(cnLacks)} /zh-cn${monthPage(plans['zh-cn'], cnLacks)} 301`));
    assert.ok(!rules.some((rule) => rule.startsWith(`/ko${page(cnLacks)} `)), 'a built page is not redirected');
    // The unprefixed edition: the middleware decides from the serialized plan (docs/games-data/_pages.json).
    const served = JSON.parse(JSON.stringify(marketPlan.serialize(plans.en)));
    const enBuilt = [...plans.en.monthlyGenres][0];
    const enLacks = [...plans.ko.monthlyGenres].find((key) => !plans.en.monthlyGenres.has(key));
    assert.ok(enBuilt && enLacks, 'fixture: genre months that us has and lacks');
    assert.equal(marketPlan.available(served, page(enBuilt)), true);
    assert.equal(marketPlan.isMarketPath(page(enLacks)), true);
    assert.equal(marketPlan.nearestBuilt(served, page(enLacks)), monthPage(plans.en, enLacks));
  });
});

test('a month\'s page shares its own picture: a PNG in its edition, declared at the size the picture is drawn', () => {
  withPlans((S, plans) => {
    const meta = (html, prop) => html.match(new RegExp(`<meta property="${prop}" content="([^"]+)"`))[1];
    for (const code of ['ko', 'en']) {
      const { country, prefix } = i18n.EDITIONS.find((e) => e.code === code);
      const [mo, id] = [...plans[code].monthlyGenres][0].split('/');
      i18n.setEdition(code);
      for (const [html, picture] of [[hub.renderMonthly(mo, country), hub.monthlyShareCard(mo, 'all', country)], [hub.renderMonthlyGenre(mo, id, country), hub.monthlyShareCard(mo, id, country)]]) {
        const image = new URL(meta(html, 'og:image'));
        assert.equal(image.origin, new URL(meta(html, 'og:url')).origin);
        assert.ok(image.pathname.startsWith(`${prefix}/badge/`) && image.pathname.endsWith('.png'), `${code}: ${image.pathname}`);
        const [, width, height] = picture.match(/^<svg [^>]*width="(\d+)" height="(\d+)"/);
        assert.deepEqual([meta(html, 'og:image:width'), meta(html, 'og:image:height')], [width, height], `${code}: declared size`);
      }
    }
  });
});

