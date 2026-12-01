'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../src/i18n');
const { analysisSlug } = require('../src/build/analysis-pages');
const { renderHome, panelHtml } = require('../src/templates/pages/home');

const dates = ['2026-11-01', '2026-11-02'];
const mobile = { name: 'Game', icon: '', developer: 'Dev', stores: [{ k: 'aos', label: 'Google Play', title: '구글플레이 매출', rank: 3, change: '', values: [3, 2], best: 2, mean: 2.5, count: 2 }], table: null };
const links = (html) => [...html.matchAll(/<a class="([^"]+)" href="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`);

test('home detail panel links the title and the rank history / metrics buttons, with fallbacks', () => {
  i18n.setEdition('ko');
  try {
    const full = panelHtml({ ...mobile, href: '/games/g/', metrics: '/analysis/g/' }, dates);
    assert.deepEqual(links(full), ['hm-dp-title /games/g/', 'hm-btn primary /games/g/', 'hm-btn /analysis/g/']);
    assert.match(full, /지표 분석 <span class="hm-new">NEW<\/span>/);

    const noMetrics = panelHtml({ ...mobile, href: '/games/g/', metrics: null }, dates);
    assert.deepEqual(links(noMetrics), ['hm-dp-title /games/g/', 'hm-btn primary /games/g/']);
    assert.match(noMetrics, /<span class="hm-btn off">지표 분석 없음<\/span>/);

    const steam = panelHtml({ steam: true, name: 'Game', icon: '', developer: 'Dev', value: 3, values: [3, 2], best: 3, mean: 2.5, count: 2, href: '/steam/730/' }, dates);
    assert.deepEqual(links(steam), ['hm-dp-title /steam/730/', 'hm-btn primary /steam/730/']);
    assert.match(steam, /<span class="hm-btn off" title="모바일 게임만 지표 분석을 제공합니다">지표 분석 미제공<\/span>/);

    const noPage = panelHtml({ ...mobile, href: null, list: '/rankings/jp/', country: '일본' }, dates);
    assert.deepEqual(links(noPage), ['hm-btn /rankings/jp/']);
    assert.match(noPage, /<div class="hm-dp-title">/);
    assert.match(noPage, /일본 매출 TOP 200.*<span class="hm-btn off">상세 기록 없음<\/span>/);
  } finally { i18n.setEdition('en'); }
});

test('home rows only select; every metrics action targets a page of the current edition', () => {
  i18n.setEdition('ko');
  try {
    const html = renderHome();
    const rows = html.split('<div class="hm-lists">')[1].split('<aside class="hm-dp"')[0].match(/<li[\s>][\s\S]*?<\/li>/g);
    assert.ok(rows.length >= 10);
    assert.deepEqual(rows.filter((row) => row.includes('<a ')), [], 'rows carry no links of their own');
    const { items } = JSON.parse(html.match(/id="rkHomeDeferredData">([\s\S]*?)<\/script>/)[1])[0];
    const mobile = Object.values(items).filter((e) => !e.steam && e.href);
    assert.ok(mobile.length > 0);
    const { bySlug } = require('../src/rank/stats').loadRankStats();
    for (const e of mobile) {
      const slug = analysisSlug(bySlug.get(decodeURIComponent(e.href.match(/^\/ko\/games\/([^/]+)\/$/)[1])), 'ko');
      assert.equal(e.metrics || null, slug ? `/ko/analysis/${encodeURIComponent(slug)}/` : null, e.href);
    }
    for (const e of Object.values(items).filter((x) => !x.href)) assert.match(e.list, /^\/ko\/rankings\//);
  } finally { i18n.setEdition('en'); }
});
